import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { CYCLE_STEPS } from "./freshness-daily-cycle.mjs";
import { civilDateOf, RENEWAL_JOURNAL_DIRECTORY } from "./freshness-pilot-anchor-renewal.mjs";
import { readPilotDayState, runRecordedPilotDay } from "./freshness-pilot-day-state.mjs";

function fixture(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "freshness-day-")));
  fs.chmodSync(root, 0o700);
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const config = { stateRoot: root, configSha256: "a".repeat(64), appSnapshotCommit: "b".repeat(40),
    ownerPrincipalId: "test-day-owner", ownerEpoch: 1 };
  const day = civilDateOf(new Date());
  const journal = path.join(root, RENEWAL_JOURNAL_DIRECTORY);
  const cycles = path.join(journal, "cycle-days");
  const base = path.join(cycles, day);
  return { root, config, day, journal, cycles, base };
}
function write(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + "\n", { mode: 0o600 });
}
function claim(f, pid = 2147483647) {
  return { schemaVersion: 1, type: "pilot-cycle-day-claim", civilDate: f.day, configSha256: f.config.configSha256,
    appSnapshotCommit: f.config.appSnapshotCommit, ownerPrincipalId: f.config.ownerPrincipalId,
    ownerEpoch: 1, pid, claimedAt: new Date().toISOString() };
}
const digest = value => crypto.createHash("sha256").update(JSON.stringify(value, null, 2) + "\n").digest("hex");
function progress(f, name) {
  return { ...claim(f), type: "pilot-cycle-progress", claimSha256: digest(claim(f)), step: name, evidence: { status: 0 } };
}
function receipt(f, counted = false) {
  return { schemaVersion: 1, type: "scoped-pilot-daily-cycle-receipt", completedSteps: [...CYCLE_STEPS],
    stoppedAt: null, counted, code: counted ? 0 : 78, ledgerPrefixSha256: "c".repeat(64),
    anchorReceipt: { attempt: "test-anchor" }, runReceipt: { attempt: "test-scoped" },
    verdict: { counted, civilDate: f.day } };
}
async function complete(f, context, counted = false) {
  const saved = receipt(f, counted);
  const evidence = [{ ledgerPrefixSha256: saved.ledgerPrefixSha256 }, { anchorReceipt: saved.anchorReceipt },
    { status: 0, anchorReceipt: saved.anchorReceipt }, { runReceipt: saved.runReceipt }, { verdict: saved.verdict }];
  for (const [index, step] of CYCLE_STEPS.entries()) await context.recordProgress({ step, evidence: evidence[index] });
  return saved;
}

test("a new day preserves exclusive claim, each actual step, and the composed receipt", async t => {
  const f = fixture(t);
  assert.equal(readPilotDayState(f.config).state, "NEW");
  let invoked = 0;
  const result = await runRecordedPilotDay({ config: f.config, execute: async context => {
    invoked += 1; return complete(f, context);
  } });
  assert.equal(invoked, 1);
  assert.equal(result.counted, false);
  assert.equal(readPilotDayState(f.config).state, "REVIEW_REQUIRED");
  assert.equal(fs.statSync(f.base + ".outcome.json").mode & 0o777, 0o600);
  const again = await runRecordedPilotDay({ config: f.config, execute: () => { invoked += 1; } });
  assert.equal(again.code, 78);
  assert.equal(invoked, 1);
});

test("only consistent counted evidence becomes completed; duplicate invocation gets no new credit", async t => {
  const f = fixture(t);
  const first = await runRecordedPilotDay({ config: f.config, execute: context => complete(f, context, true) });
  assert.equal(first.counted, true);
  assert.equal(readPilotDayState(f.config).state, "COMPLETED");
  const duplicate = await runRecordedPilotDay({ config: f.config, execute: () => assert.fail("no second capture") });
  assert.equal(duplicate.counted, false);
  assert.equal(duplicate.stoppedAt, "PILOT_DAY_COMPLETED");
});

test("concurrent invocation never dispatches a second executor", async t => {
  const f = fixture(t);
  let release, invoked = 0;
  const gate = new Promise(resolve => { release = resolve; });
  const first = runRecordedPilotDay({ config: f.config, execute: async context => {
    invoked += 1; await gate; return complete(f, context);
  } });
  assert.equal(readPilotDayState(f.config).state, "IN_PROGRESS");
  const second = await runRecordedPilotDay({ config: f.config, execute: () => { invoked += 1; } });
  assert.equal(second.stoppedAt, "PILOT_DAY_IN_PROGRESS");
  release();
  await first;
  assert.equal(invoked, 1);
});

test("anchor renewal predating composed-day receipts requires a decision and is never repeated", async t => {
  const f = fixture(t);
  const anchors = path.join(f.journal, "anchor-days");
  write(path.join(anchors, f.day + ".claim.json"), { type: "pilot-anchor-day-claim", civilDate: f.day, pid: 2147483647 });
  write(path.join(anchors, f.day + ".outcome.json"), { status: "RENEWED", civilDate: f.day });
  assert.equal(readPilotDayState(f.config).state, "REVIEW_REQUIRED");
  const result = await runRecordedPilotDay({ config: f.config, execute: () => assert.fail("no renewal or registration") });
  assert.equal(result.code, 78);
  assert.equal(fs.existsSync(f.base + ".claim.json"), false);
});

test("dead daily claim before registration is review-only; retained registration permits reconciliation-only", t => {
  const f = fixture(t);
  const savedClaim = claim(f);
  write(f.base + ".claim.json", savedClaim);
  assert.equal(readPilotDayState(f.config).state, "REVIEW_REQUIRED");
  for (const [index, step] of CYCLE_STEPS.slice(0, 3).entries()) {
    write(f.base + ".step-" + (index + 1) + "-" + step + ".json",
      { ...progress(f, step), claimSha256: digest(savedClaim) });
  }
  const state = readPilotDayState(f.config);
  assert.equal(state.state, "RECONCILE_ONLY");
  assert.equal(state.newDayAllowed, false);
  assert.match(state.action, /must not claim a new child/);
});

test("executor interruption is durable and cannot restart the day", async t => {
  const f = fixture(t);
  const result = await runRecordedPilotDay({ config: f.config, execute: async ({ recordProgress }) => {
    await recordProgress({ step: "LEDGER_PREFIX", evidence: { ledgerPrefixSha256: "c".repeat(64) } });
    throw Object.assign(new Error("test interruption"), { code: "TEST_INTERRUPTION" });
  } });
  assert.equal(result.stoppedAt, "PILOT_DAY_EXECUTOR_FAILED");
  assert.equal(readPilotDayState(f.config).state, "REVIEW_REQUIRED");
  assert.equal((await runRecordedPilotDay({ config: f.config, execute: () => assert.fail("no restart") })).code, 78);
});

test("step evidence write failure retains the claim and cannot yield counted success", async t => {
  const f = fixture(t);
  const result = await runRecordedPilotDay({ config: f.config, execute: async context => {
    fs.mkdirSync(f.base + ".step-1-LEDGER_PREFIX.json", { mode: 0o700 });
    await context.recordProgress({ step: "LEDGER_PREFIX", evidence: {} });
    return receipt(f, true);
  } });
  assert.equal(result.code, 78);
  assert.equal(result.counted, false);
  assert.ok(fs.existsSync(f.base + ".claim.json"));
});

test("counted label without completed durable steps is refused", async t => {
  const f = fixture(t);
  const result = await runRecordedPilotDay({ config: f.config, execute: async () => receipt(f, true) });
  assert.equal(result.stoppedAt, "PILOT_DAY_EVIDENCE_FAILED");
  assert.throws(() => readPilotDayState(f.config), /DAY_RECEIPT_INVALID/);
});

test("receipt verdict cannot differ from preserved acceptance", async t => {
  const f = fixture(t);
  const result = await runRecordedPilotDay({ config: f.config, execute: async context => {
    const saved = await complete(f, context, true);
    return { ...saved, verdict: { ...saved.verdict, changed: true } };
  } });
  assert.equal(result.counted, false);
  assert.equal(result.stoppedAt, "PILOT_DAY_EVIDENCE_FAILED");
});

test("changed configuration, orphan outcomes and progress gaps fail closed", t => {
  const f = fixture(t);
  write(f.base + ".claim.json", claim(f));
  assert.throws(() => readPilotDayState({ ...f.config, ownerEpoch: 2 }), /DAY_CLAIM_BINDING_CHANGED/);
  write(f.base + ".step-3-REGISTER_ANCHOR.json", progress(f, "REGISTER_ANCHOR"));
  assert.throws(() => readPilotDayState(f.config), /DAY_PROGRESS_INVALID/);
  fs.rmSync(f.base + ".claim.json");
  assert.throws(() => readPilotDayState(f.config), /DAY_ORPHAN_EVIDENCE/);
});

test("protected directory, symlink, hardlink, loose permissions and malformed evidence refuse", t => {
  const f = fixture(t);
  write(f.base + ".claim.json", claim(f));
  const original = f.base + ".claim.json";
  const copy = path.join(f.root, "copy.json");
  fs.renameSync(original, copy);
  fs.symlinkSync(copy, original);
  assert.throws(() => readPilotDayState(f.config), /DAY_EVIDENCE_UNREADABLE/);
  fs.unlinkSync(original);
  fs.linkSync(copy, original);
  assert.throws(() => readPilotDayState(f.config), /DAY_EVIDENCE_UNSAFE/);
  fs.unlinkSync(original);
  fs.renameSync(copy, original);
  fs.chmodSync(original, 0o644);
  assert.throws(() => readPilotDayState(f.config), /DAY_EVIDENCE_UNSAFE/);
  fs.chmodSync(original, 0o600);
  fs.writeFileSync(original, "{\n");
  assert.throws(() => readPilotDayState(f.config), /DAY_EVIDENCE_INVALID/);
  fs.chmodSync(f.root, 0o755);
  assert.throws(() => readPilotDayState(f.config), /DAY_DIRECTORY_UNSAFE/);
});
