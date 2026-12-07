// Mounted, kernel-confined C339 TEST boundary. No live source, role, Worker or registration state.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createExactTuple } from "./freshness-exact-tuple.mjs";
import { prepareFreshnessRuntime } from "./prepare-freshness-runtime.mjs";
import { prepareCurrent884AnchorFixture } from "./test-helpers/current884-anchor-fixture.mjs";
import { launchC339RetainedNativeRenewal, launchC339ScopedTestStatus, launchCurrent884NativeRenewal, prepareCurrent884RuntimeContext,
  RUNTIME_TEST_APPLICATION, RUNTIME_TEST_ROOT } from "./test-helpers/current884-runtime-context.mjs";
import { configureC339K2TestFixture, runC339K2NativeDriver } from "./test-helpers/c339-k2-full-test-fixture.mjs";
import { C339_K2_SCOPED_TEST_SCENARIO } from "./test-helpers/c339-k2-scoped-test-profile.mjs";
import { C339_RETAINED_TEST_SCENARIO, c339RetainedPairCommonMatches, c339ScopedExecutionPath, makeC339RetainedTestCalendar, verifyC339RetainedTestCalendar, makeC339RetainedFirstOccurrenceEvidence }
  from "./test-helpers/c339-k2-retained-test-recovery.mjs";
import { C339_K2_SCOPED_SETTLEMENT, createC339K2ScopedSettlementBarrier } from "./test-helpers/c339-k2-scoped-test-observer.mjs";

const settlementNonce = "a".repeat(64);
const terminalSha256 = "b".repeat(64);
const nativeClose = { pid: 391, code: 0, signal: null, terminalSha256 };
const compared = { type: C339_K2_SCOPED_SETTLEMENT, nonce: settlementNonce, wrapperPid: 390,
  nativePid: 391, terminalSha256, compared: true };
const barrier = timeoutMs => createC339K2ScopedSettlementBarrier({ nonce: settlementNonce, wrapperPid: 390, timeoutMs });

test("C339 TEST native exit zero waits for matched comparison before wrapper success", async () => {
  const settlement = barrier(1000);
  let finished = false;
  const completion = settlement.finish().then(result => { finished = true; return result; });
  assert.equal(settlement.nativeClosed(nativeClose), true);
  await Promise.resolve();
  assert.equal(finished, false);
  assert.equal(settlement.compared(compared), true);
  assert.deepEqual(await completion, { code: 0, stoppedAt: null });
  assert.equal((await settlement.finish()).code, 78);
  assert.equal(settlement.releaseCode, 0);
  assert.equal(settlement.compared(compared), false);
  assert.equal(settlement.releaseCode, 78);
});

test("C339 TEST settlement refuses early, mismatched, failed and repeated messages", async () => {
  const early = barrier(1000);
  assert.equal(early.compared(compared), false);
  assert.equal((await early.finish()).stoppedAt, "C339_TEST_SETTLEMENT_ORDER_REFUSED");
  for (const changed of [{ nonce: "c".repeat(64) }, { nativePid: 392 }, { wrapperPid: 389 },
    { terminalSha256: "c".repeat(64) }, { compared: false }]) {
    const settlement = barrier(1000);
    assert.equal(settlement.nativeClosed(nativeClose), true);
    assert.equal(settlement.compared({ ...compared, ...changed }), false);
    assert.equal((await settlement.finish()).stoppedAt, "C339_TEST_SETTLEMENT_COMPARISON_REFUSED");
  }
  const failed = barrier(1000);
  assert.equal(failed.nativeClosed({ ...nativeClose, code: 1 }), false);
  assert.equal((await failed.finish()).stoppedAt, "C339_TEST_NATIVE_CLOSE_REFUSED");
  const repeated = barrier(1000);
  assert.equal(repeated.nativeClosed(nativeClose), true);
  assert.equal(repeated.compared(compared), true);
  assert.equal(repeated.compared(compared), false);
  assert.equal((await repeated.finish()).stoppedAt, "C339_TEST_SETTLEMENT_ORDER_REFUSED");
});

test("C339 TEST wrapper refuses a missing comparison or closed parent channel", async () => {
  const timeout = barrier(10);
  assert.equal(timeout.nativeClosed(nativeClose), true);
  assert.equal((await timeout.finish()).stoppedAt, "C339_TEST_SETTLEMENT_TIMEOUT");
  const channel = barrier(1000);
  assert.equal(channel.nativeClosed(nativeClose), true);
  assert.equal(channel.discontinuity(), false);
  assert.equal((await channel.finish()).stoppedAt, "C339_TEST_SETTLEMENT_CHANNEL_LOST");
});

test("C339 refuses a native driver without its authenticated role and sealed preload", async () => {
  await assert.rejects(runC339K2NativeDriver({ role: "native-driver" }));
});


test("C339 retained TEST calendar fixes the next civil date across Eastern clock changes", () => {
  const cases = [
    ["2026-10-31T14:05:00.000Z", "2026-11-01", 25],
    ["2026-03-07T15:05:00.000Z", "2026-03-08", 23],
    ["2026-12-02T15:05:00.000Z", "2026-12-03", 24],
  ];
  for (const [start, next, hours] of cases) {
    const calendar = makeC339RetainedTestCalendar(start);
    assert.equal(calendar.nextCivilDate, next);
    assert.equal(calendar.offsetMs, hours * 3_600_000);
    assert.equal(Date.parse(calendar.expiresAt), Date.parse(start) + (hours + 1) * 3_600_000);
    assert.deepEqual(verifyC339RetainedTestCalendar(structuredClone(calendar), start), calendar);
    assert.throws(() => verifyC339RetainedTestCalendar({ ...calendar, offsetMs: calendar.offsetMs + 60_000 }, start),
      /C339_RETAINED_TEST_CALENDAR_REFUSED/);
  }
});

test("C339 retained TEST calendar refuses a pre-due or rollover first interval and unsealed evidence", () => {
  for (const invalid of ["2026-12-02T13:59:59.999Z", "2026-12-03T04:55:00.000Z", "2026-12-02"]) {
    assert.throws(() => makeC339RetainedTestCalendar(invalid), /C339_RETAINED_TEST_CALENDAR_REFUSED/);
  }
  assert.throws(() => makeC339RetainedFirstOccurrenceEvidence(Object.freeze({ role: "scoped-status" }), {}),
    /C339_RETAINED_TEST_HISTORICAL_WITNESS_REFUSED/);
});

test("C339 retained pair projection refuses unsealed use even with matching common fields", async () => {
  const first = { authorityEpoch: 1, supersedes: null };
  const second = { authorityEpoch: 2, supersedes: { authorityEpoch: 1 } };
  for (const pair of [first, second]) {
    await assert.rejects(c339RetainedPairCommonMatches(pair, pair, pair, pair),
      /C339_RETAINED_TEST_HISTORICAL_WITNESS_REFUSED/u);
  }
});

test("C339 retained TEST execution authority shares the ledger root while keeping the first file distinct", () => {
  const root = path.join(os.tmpdir(), "bounded-offline-current884-path-only");
  const fixtureAt = "2026-12-02T15:05:00.000Z";
  const context = { root, retainedPhase: "SECOND", mode: "OFFLINE_QUALIFICATION", operationalAuthorization: false,
    authorizedStarts: 0, counted: false, data: { descriptor: { fixtureAt, retainedK2Calendar: makeC339RetainedTestCalendar(fixtureAt) } },
    anchor: { k2RetainedTestProfile: C339_RETAINED_TEST_SCENARIO,
      k2ObservedFullRegistration: true, k2TestScenario: C339_K2_SCOPED_TEST_SCENARIO } };
  assert.equal(c339ScopedExecutionPath({ root }), path.join(root, "scoped-execution.json"));
  assert.equal(c339ScopedExecutionPath(context), path.join(root, "scoped-execution-epoch-2.json"));
  for (const changed of [{ mode: "SUPERVISED" }, { operationalAuthorization: true }, { authorizedStarts: 1 },
    { counted: true }, { retainedPhase: "THIRD" }, { anchor: {} }]) {
    assert.throws(() => c339ScopedExecutionPath({ ...context, ...changed }), /C339_RETAINED_TEST_HISTORICAL_WITNESS_REFUSED/);
  }
});

const applicationRoot = process.env.CURRENT884_RUNTIME_APPLICATION_ROOT;
const priorRuntime = process.env.CURRENT884_RUNTIME_PRIOR_RUNTIME;
const evidenceRoot = process.env.CURRENT884_ANCHOR_EVIDENCE_ROOT;
const mounted = process.platform === "darwin" && applicationRoot && priorRuntime && evidenceRoot;
const mode = process.env.C339_FIXED_TEST_CASE || "REGISTER";
const retained = mode === C339_RETAINED_TEST_SCENARIO;
const connected = retained || mode === C339_K2_SCOPED_TEST_SCENARIO;
test("C339 registered native TEST FULL boundary " + mode, { skip: !mounted, timeout: retained ? 1380000 : 360000 }, async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "bounded-offline-current884-")));
  const implementationCommit = execFileSync("/usr/bin/git", ["rev-parse", "HEAD"], {
    cwd: RUNTIME_TEST_ROOT, encoding: "utf8",
  }).trim();
  console.log("C339_PRIVATE_TEST_FIXTURE " + JSON.stringify({ root, mode, implementationCommit, credentialsExportable: false }));
  const exactTuple = createExactTuple({
    applicationRoot, implementationRoot: RUNTIME_TEST_ROOT, applicationCommit: RUNTIME_TEST_APPLICATION, implementationCommit,
  });
  const output = path.join(root, "candidate");
  await prepareFreshnessRuntime({ source: priorRuntime, output, exactTuple, applicationRoot,
    nodeModules: process.env.C339_RUNTIME_NODE_MODULES || path.join(RUNTIME_TEST_ROOT, "node_modules") });
  const prepared = await prepareCurrent884RuntimeContext({
    root, applicationRoot, candidateRoot: path.join(output, "runtime"), implementationCommit,
    ...(retained ? { retainedK2Test: true } : {}),
  });
  assert.equal(Boolean(prepared.context.data.descriptor.retainedK2Calendar), retained,
    "The exact date profile must be sealed before any fixture setup runs");
  const setup = await prepareCurrent884AnchorFixture({ prepared, evidenceRoot, priorRuntime,
    profile: "OPAQUE_POSTSTAGE_SCOPED_RUNTIME_ONLY", connectedDay: true, originalFullTest: true,
    originalFullRenewalTest: true, originalFullSigningTest: true, originalFullRegistrationTest: true,
  });
  try {
    const c339 = await configureC339K2TestFixture(prepared, mode);
    const before = fs.readFileSync(c339.context.anchor.ledgerPath);
    const canary = root + "-forbidden.txt";
    fs.writeFileSync(canary, "TEST_BOUNDARY_CANARY", { flag: "wx", mode: 0o600 });
    let result, recovery;
    try {
      result = launchCurrent884NativeRenewal(c339);
      if (connected && result.status === 0) recovery = launchC339ScopedTestStatus(c339);
      if (retained && recovery?.status === 0) {
        const firstLedger = fs.readFileSync(c339.context.anchor.ledgerPath);
        assert.equal(firstLedger.toString("utf8").trimEnd().split("\n").length, 890);
        const firstReportFile = path.join(root, "c339-k2-TEST-scoped-worker-recovered.json");
        const firstReportBefore = fs.readFileSync(firstReportFile);
        const issued = launchC339RetainedNativeRenewal(c339, "ISSUE");
        console.log(issued.stdout);
        assert.equal(issued.status, 0, issued.stderr || issued.error?.message);
        assert.deepEqual(fs.readFileSync(c339.context.anchor.ledgerPath), firstLedger);
        const continued = launchC339RetainedNativeRenewal(c339, "READBACK");
        console.log(continued.stdout);
        assert.equal(continued.status, 0, continued.stderr || continued.error?.message);
        const cold = launchC339ScopedTestStatus(c339, true);
        console.log(cold.stdout);
        assert.equal(cold.status, 0, cold.stderr || cold.error?.message);
        const ledger = fs.readFileSync(c339.context.anchor.ledgerPath);
        assert.equal(ledger.toString("utf8").trimEnd().split("\n").length, 894);
        assert.deepEqual(ledger.subarray(0, firstLedger.length), firstLedger);
        assert.deepEqual(fs.readFileSync(firstReportFile), firstReportBefore);
        const phase = path.join(root, "c339-retained-second-date");
        const current = JSON.parse(fs.readFileSync(path.join(phase, "c339-k2-TEST-scoped-worker-recovered.json")));
        const previous = JSON.parse(firstReportBefore);
        assert.notEqual(current.occurrence, previous.occurrence);
        assert.notEqual(current.assignmentIdentity, previous.assignmentIdentity);
        assert.notEqual(current.attemptId, previous.attemptId);
        assert.equal(current.dispatched, 0);
        assert.equal(current.reads, 1);
        assert.equal(current.counted, false);
        const readback = JSON.parse(fs.readFileSync(path.join(phase, "scoped-paired-epoch-2-readback.json")));
        assert.notEqual(readback.issuingPid, readback.verifyingPid);
        assert.deepEqual(readback.bothSequences, [1, 1]);
        assert.equal(readback.priorFloorRefused, true);
        const pointer = JSON.parse(fs.readFileSync(path.join(root, "protected-selector", "current.json"), "utf8"));
        const priorPointer = JSON.parse(Buffer.from(pointer.previousBase64, "base64"));
        assert.equal(pointer.authorityFile, path.join(root, "scoped-execution-epoch-2.json"));
        assert.equal(priorPointer.authorityFile, path.join(root, "scoped-execution.json"));
      }
    } finally { fs.unlinkSync(canary); }
    console.log(result.stdout);
    const duringSigning = ["SECOND_SIGNER_FLOOR_CHANGED", "SECOND_ACK_DELEGATION_CHANGED"].includes(mode);
    if (mode !== "REGISTER" && !connected && !duringSigning) {
      const refusal = { WRONG_PROFILE: /C339_K2_NATIVE_DRIVER_PROFILE_REFUSED/,
        EXPIRED: /DELEGATION_UNUSABLE/, UNKNOWN_FLOOR: /DELEGATION_REVOCATION_UNKNOWN/,
        MALFORMED_FLOOR: /DELEGATION_REVOCATION_UNKNOWN/ }[mode];
      assert.equal(result.status, 1, result.stderr);
      assert.match(result.stderr, refusal);
      assert.deepEqual(fs.readFileSync(c339.context.anchor.ledgerPath), before);
      assert.equal(fs.existsSync(path.join(root, "native-release-ticket.json")), false);
      return;
    }
    assert.equal(result.status, 0, result.stderr || result.error?.message);
    const line = result.stdout.split("\n").find(row => row.startsWith("C339_K2_NATIVE_REGISTRATION "));
    assert.ok(line);
    const receipt = JSON.parse(line.slice("C339_K2_NATIVE_REGISTRATION ".length));
    if (duringSigning) {
      assert.equal(receipt.interruptedSigning, mode);
      assert.equal(receipt.replayRefused, true);
      assert.equal(receipt.terminalRegistered, false);
      assert.equal(receipt.counted, false);
      return;
    }
    if (connected) {
      const load = name => JSON.parse(fs.readFileSync(path.join(root, name), "utf8"));
      const admission = load("scoped-admission.json"), execution = load("scoped-execution.json");
      assert.equal(admission.mode, "SUPERVISED");
      assert.equal(execution.mode, "OFFLINE_QUALIFICATION");
      assert.equal(admission.standingPolicy.ownerPrincipalId, "TEST-anchor-owner");
      assert.equal(admission.allocation.globalConsumedStarts, 886);
      assert.notEqual(admission.stateRoot, execution.stateRoot);
      for (const authority of [admission, execution]) {
        const genesis = load(path.join(path.relative(root, authority.stateRoot), "a6-authority-revocations/genesis.json"));
        assert.equal(genesis.policyHash, authority.policyHash);
        assert.equal(genesis.authorityEpoch, 1);
      }
      assert.equal(receipt.scoped.reportDenominator, 341);
      assert.equal(receipt.scoped.exactNativeComparison, true);
      assert.equal(receipt.scoped.comparedTables, 23);
      assert.equal(receipt.scoped.workerReports, 1);
      assert.equal(receipt.scoped.status, "REPORT_PENDING");
      assert.equal(recovery?.status, 0, recovery?.stderr || recovery?.error?.message);
      console.log(recovery.stdout);
      const recovered = load("c339-k2-TEST-scoped-worker-recovered.json");
      assert.equal(recovered.reportSha256, receipt.scoped.reportSha256);
      assert.equal(recovered.attemptId, receipt.scoped.attemptId);
      assert.equal(recovered.status, "COMPLETED");
      assert.equal(recovered.reads, 1);
      assert.equal(recovered.postAttempts, 0);
      assert.equal(recovered.dispatched, 0);
      assert.equal(recovered.unchangedLedgerAndDatabases, true);
      assert.notEqual(recovered.claimPid, recovered.recoveryPid);
      assert.equal(recovered.counted, false);
      const monitor = load("c339-k2-TEST-scoped-worker-monitor.json");
      assert.equal(monitor.occurrence, receipt.scoped.occurrence);
      assert.equal(monitor.incidents, 1);
      assert.equal(monitor.outboxRows, 1);
      assert.equal(monitor.providerRequests, 0);
      assert.equal(monitor.counted, false);
    }
    assert.equal(receipt.registration.denominator, 341);
    assert.equal(receipt.registration.signingAcknowledgements.length, 2);
    assert.deepEqual(receipt.registration.selectedRecordIds.slice().sort(), ["rewards-card:onepay-cashrewards-world-mastercard", "rewards-card:paypal-cashback-mastercard"]);
    assert.equal(receipt.counted, false);
    assert.equal(receipt.operationalAuthorization, false);
    assert.equal(receipt.durableReadback, true);
    assert.equal(receipt.stoppedAt, "K2_TEST_FULL_REGISTERED_HOLD");
  } finally { setup.cleanupGeneratedSources?.(); }
});
