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
import { launchC339ScopedTestStatus, launchCurrent884NativeRenewal, prepareCurrent884RuntimeContext,
  RUNTIME_TEST_APPLICATION, RUNTIME_TEST_ROOT } from "./test-helpers/current884-runtime-context.mjs";
import { configureC339K2TestFixture, runC339K2NativeDriver } from "./test-helpers/c339-k2-full-test-fixture.mjs";
import { C339_K2_SCOPED_TEST_SCENARIO } from "./test-helpers/c339-k2-scoped-test-profile.mjs";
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

const applicationRoot = process.env.CURRENT884_RUNTIME_APPLICATION_ROOT;
const priorRuntime = process.env.CURRENT884_RUNTIME_PRIOR_RUNTIME;
const evidenceRoot = process.env.CURRENT884_ANCHOR_EVIDENCE_ROOT;
const mounted = process.platform === "darwin" && applicationRoot && priorRuntime && evidenceRoot;
const mode = process.env.C339_FIXED_TEST_CASE || "REGISTER";
test("C339 registered native TEST FULL boundary " + mode, { skip: !mounted, timeout: 360000 }, async () => {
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
  });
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
      if (mode === C339_K2_SCOPED_TEST_SCENARIO && result.status === 0) recovery = launchC339ScopedTestStatus(c339);
    } finally { fs.unlinkSync(canary); }
    console.log(result.stdout);
    const duringSigning = ["SECOND_SIGNER_FLOOR_CHANGED", "SECOND_ACK_DELEGATION_CHANGED"].includes(mode);
    if (mode !== "REGISTER" && mode !== C339_K2_SCOPED_TEST_SCENARIO && !duringSigning) {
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
    if (mode === C339_K2_SCOPED_TEST_SCENARIO) {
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
