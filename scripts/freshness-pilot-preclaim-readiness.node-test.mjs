import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pilotInvocationCivilEligibility, inspectPilotPreclaimReadiness, pilotPreclaimCLI } from "./freshness-pilot-preclaim-readiness.mjs";
import { runPilotDailyCycleCommand } from "./freshness-pilot-daily-cycle.mjs";
import { civilDateOf, renewConfiguredPilotAnchor, runConfiguredRenewalCommand } from "./freshness-pilot-anchor-renewal.mjs";

function fixture(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pilot-preclaim-")));
  fs.chmodSync(root, 0o700);
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const ledgerPath = path.join(root, "ledger.jsonl");
  fs.writeFileSync(ledgerPath, fs.readFileSync(new URL("./test-fixtures/approved-ledger-prefix-429.jsonl", import.meta.url)), { mode: 0o600 });
  const config = { schemaVersion: 1, type: "pilot-anchor-renewal", activation: "ACTIVE",
    signingPath: "K1_SUPERVISED", stateRoot: root, ledgerPath,
    appSnapshotCommit: "b".repeat(40), ownerPrincipalId: "test-preclaim-owner", ownerEpoch: 1,
    expectedHosts: ["www.paypal.com", "www.onepay.com"], expectedSourceCount: 2, maximumStarts: 4,
    environmentModule: path.join(root, "must-not-import.mjs"), environmentModuleSha256: "c".repeat(64),
    delegation: null, revocation: null };
  const configBytes = JSON.stringify(config, null, 2) + "\n";
  fs.writeFileSync(path.join(root, "pilot-anchor-renewal.json"), configBytes, { mode: 0o600 });
  fs.writeFileSync(config.environmentModule, 'throw new Error("PRODUCTION_MODULE_IMPORTED");\n', { mode: 0o600 });
  return { root, config: { ...config, configSha256: crypto.createHash("sha256").update(configBytes).digest("hex") } };
}
function tree(root) {
  return fs.readdirSync(root, { recursive: true }).sort().map(name => {
    const file = path.join(root, name);
    return [name, fs.statSync(file).isFile() ? fs.readFileSync(file).toString("base64") : null];
  });
}
test("civil eligibility is today-only across EST and EDT and refuses before09", () => {
  for (const [instant, eligibleToday] of [
    ["2026-01-12T13:59:59.000Z", false], ["2026-01-12T14:00:00.000Z", true],
    ["2026-07-12T12:59:59.000Z", false], ["2026-07-12T13:00:00.000Z", true],
    ["2026-07-13T03:59:59.000Z", true], ["2026-07-13T04:00:00.000Z", false],
  ]) {
    const result = pilotInvocationCivilEligibility(new Date(instant));
    assert.equal(result.eligibleToday, eligibleToday);
    assert.equal(result.civilDate, civilDateOf(new Date(instant)));
  }
  assert.throws(() => pilotInvocationCivilEligibility(new Date(NaN)), /CLOCK_INVALID/);
});
test("expired grant diagnostic creates no claim, lapse witness or file change", t => {
  const { root, config } = fixture(t), before = tree(root);
  const result = inspectPilotPreclaimReadiness(config);
  assert.equal(result.status, "HOLD");
  assert.equal(result.qualification, "NOT_OPERATIONAL_QUALIFICATION");
  assert.equal(result.launchAllowed, false);
  assert.equal(result.grant.status, "EXPIRED");
  assert.equal(result.grant.executionAuthority, false);
  assert.equal(result.grant.lapseWitnessWritten, false);
  assert.equal(result.presence, "UNAVAILABLE_NAME_IS_NOT_PRESENCE");
  assert.equal(result.scopedAuthorityAndFloor, "NOT_QUALIFIED");
  assert.deepEqual(tree(root), before);
});
test("direct production command refuses before import and claim even with supervisor name", async t => {
  const { root } = fixture(t), before = tree(root);
  const receipt = await runPilotDailyCycleCommand({ root, supervisor: "test-preclaim-owner" });
  assert.equal(receipt.code, 78); assert.equal(receipt.counted, false);
  assert.equal(receipt.stoppedAt, "PILOT_PRODUCTION_ROOT_ONLY");
  assert.deepEqual(receipt.completedSteps, []);
  assert.deepEqual(tree(root), before);
});
test("diagnostic retains live/completed-or-ambiguous recovery decisions without changing claim", t => {
  const { root, config } = fixture(t);
  const directory = path.join(root, "pilot-anchor-renewal", "cycle-days");
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const claim = { schemaVersion: 1, type: "pilot-cycle-day-claim", civilDate: civilDateOf(new Date()),
    configSha256: config.configSha256, appSnapshotCommit: config.appSnapshotCommit,
    ownerPrincipalId: config.ownerPrincipalId, ownerEpoch: 1, pid: process.pid };
  const file = path.join(directory, claim.civilDate + ".claim.json");
  fs.writeFileSync(file, JSON.stringify(claim), { mode: 0o600 });
  const before = tree(root), result = inspectPilotPreclaimReadiness(config);
  assert.equal(result.stoppedAt, "PILOT_DAY_IN_PROGRESS");
  assert.deepEqual(tree(root), before);
});
test("unsafe or malformed ledger remains unknown and never becomes zero allowance", t => {
  const { root, config } = fixture(t);
  fs.writeFileSync(config.ledgerPath, "{torn");
  const before = tree(root), result = inspectPilotPreclaimReadiness(config);
  assert.equal(result.grant.status, "UNREADABLE_OR_UNQUALIFIED");
  assert.equal(result.grant.starts, undefined);
  assert.equal(result.launchAllowed, false); assert.deepEqual(tree(root), before);
});
test("diagnostic CLI rejects presence, clock, qualification and execution flags", () => {
  for (const flag of ["--now", "--supervised-by", "--present", "--qualification", "--launch"])
    assert.throws(() => pilotPreclaimCLI([flag, "true"]), /USAGE_ROOT_ONLY/);
});

test("direct anchor production HOLD precedes environment getters and journal writes", async t => {
  const { root } = fixture(t), before = tree(root);
  let reads = 0;
  const environment = new Proxy({}, { get() { reads += 1; throw new Error("ENVIRONMENT_READ"); } });
  const receipt = await renewConfiguredPilotAnchor({ root, environment, supervisor: "test-preclaim-owner" });
  assert.equal(receipt.code, 78); assert.equal(receipt.status, "REFUSED");
  assert.equal(receipt.preclaim.launchAllowed, false);
  assert.equal(receipt.preclaim.claimCreated, false);
  assert.equal(reads, 0); assert.deepEqual(tree(root), before);
});
test("standalone renewal HOLD uses protected config despite copied digest and caller fields", async t => {
  const { root, config } = fixture(t), before = tree(root);
  const caller = { ...config, activation: "INACTIVE", ledgerPath: path.join(root, "must-not-read.jsonl"),
    environmentModule: path.join(root, "must-not-import-caller.mjs") };
  const receipt = await runConfiguredRenewalCommand({ root, config: caller, supervisor: "test-preclaim-owner" });
  assert.equal(receipt.code, 78); assert.equal(receipt.status, "REFUSED");
  assert.equal(receipt.preclaim.grant.status, "EXPIRED");
  assert.equal(receipt.preclaim.claimCreated, false); assert.deepEqual(tree(root), before);
});
test("standalone renewal stale configuration refuses before diagnostic or environment", async t => {
  const { root, config } = fixture(t), before = tree(root);
  await assert.rejects(runConfiguredRenewalCommand({ root, config: { ...config, configSha256: "0".repeat(64) },
    supervisor: "test-preclaim-owner" }), error => error.code === "RENEWAL_CONFIGURATION_CHANGED");
  assert.deepEqual(tree(root), before);
});

test("standalone renewal falsy qualification retains production HOLD before binding", async t => {
  const { root, config } = fixture(t), before = tree(root);
  for (const qualification of [false, 0, ""]) {
    const caller = { ...config, activation: "INACTIVE", ledgerPath: path.join(root, "must-not-read.jsonl"),
      environmentModule: path.join(root, "must-not-import-caller.mjs") };
    const receipt = await runConfiguredRenewalCommand({ root, config: caller, qualification });
    assert.equal(receipt.code, 78); assert.equal(receipt.status, "REFUSED");
    assert.equal(receipt.preclaim.grant.status, "EXPIRED");
    assert.equal(receipt.preclaim.claimCreated, false); assert.deepEqual(tree(root), before);
    await assert.rejects(runConfiguredRenewalCommand({ root, qualification,
      config: { ...caller, configSha256: "0".repeat(64) } }),
    error => error.code === "RENEWAL_CONFIGURATION_CHANGED");
    assert.deepEqual(tree(root), before);
  }
});


test("daily falsy qualification retains root-only HOLD before module binding or day claim", async t => {
  const { root, config } = fixture(t);
  const file = path.join(root, "pilot-anchor-renewal.json");
  for (const activation of ["ACTIVE", "INACTIVE"]) {
    fs.writeFileSync(file, JSON.stringify({ ...config, activation, configSha256: undefined }, null, 2) + "\n",
      { mode: 0o600 });
    const before = tree(root);
    for (const qualification of [false, 0, "", NaN]) {
      const receipt = await runPilotDailyCycleCommand({ root, qualification, supervisor: "test-preclaim-owner" });
      assert.equal(receipt.code, 78); assert.equal(receipt.counted, false);
      if (activation === "ACTIVE") {
        assert.equal(receipt.stoppedAt, "PILOT_PRODUCTION_ROOT_ONLY");
        assert.deepEqual(receipt.completedSteps, []);
      } else assert.equal(receipt.stoppedAt, "RENEWAL_CONFIGURATION_INACTIVE");
      assert.deepEqual(tree(root), before);
    }
  }
});

test("qualified daily confinement refuses an unsafe ledger before loading its poisonous environment", async t => {
  const { root } = fixture(t);
  const file = path.join(root, "pilot-anchor-renewal.json"), selected = JSON.parse(fs.readFileSync(file));
  selected.activation = "INACTIVE";
  fs.writeFileSync(file, JSON.stringify(selected), { mode: 0o600 });
  fs.chmodSync(selected.ledgerPath, 0o644);
  const before = tree(root);
  await assert.rejects(runPilotDailyCycleCommand({ root, qualification: {}, supervisor: "TEST-only" }), /DAY_TEST_LEDGER_UNSAFE/);
  assert.deepEqual(tree(root), before);
});

for (const kind of ["ACTIVE-with-copied-INACTIVE", "public-ledger", "outside-TEMP"]) {
  test("standalone TEST confinement rejects " + kind + " before importing its poisonous environment", async t => {
    const { root } = fixture(t), file = path.join(root, "pilot-anchor-renewal.json");
    const selected = JSON.parse(fs.readFileSync(file));
    if (kind !== "ACTIVE-with-copied-INACTIVE") selected.activation = "INACTIVE";
    if (kind === "outside-TEMP") selected.stateRoot = "/Users/TEST-do-not-create-canonical-day";
    if (kind === "public-ledger") fs.chmodSync(selected.ledgerPath, 0o644);
    const bytes = JSON.stringify(selected);
    fs.writeFileSync(file, bytes, { mode: 0o600 });
    const caller = { ...selected, activation: "INACTIVE", configSha256: crypto.createHash("sha256").update(bytes).digest("hex") };
    const before = tree(root);
    const expected = kind === "ACTIVE-with-copied-INACTIVE" ? /DAY_TEST_OWNERSHIP_REQUIRED/
      : kind === "public-ledger" ? /DAY_TEST_LEDGER_UNSAFE/ : /QUALIFICATION_OUTSIDE_DISPOSABLE_ROOT/;
    await assert.rejects(runConfiguredRenewalCommand({ root, config: caller, qualification: {}, supervisor: "TEST-only" }), expected);
    assert.deepEqual(tree(root), before);
  });
}
