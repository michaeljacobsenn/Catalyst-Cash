// Exact fixed probe roles only; no real watcher CLI, G3, signer or compiler vector is admitted.
import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import https from "node:https";
import crypto from "node:crypto";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";
import { current884RuntimeNodeArgs, current884RuntimeEnvironment, RUNTIME_TEST_ROOT } from "./test-helpers/current884-runtime-context.mjs";
import { verifyCurrent884TestLedgerContinuity } from "./test-helpers/current884-test-ledger-continuity.mjs";

const c = globalThis[Symbol.for("CatalystCash.current884.runtimeTest")];
if (!c || c.operationalAuthorization !== false || c.counted !== false) throw new Error("RUNTIME_TEST_BOUNDARY_REQUIRED");
const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
if (c.role === "preflight") {
  const fd = fs.openSync(path.join(c.root, "runtime-preflight-fsync.txt"), "wx", 0o600);
  try { fs.writeSync(fd, "TEST"); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  const dir = fs.openSync(c.root, "r"); try { fs.fsyncSync(dir); } finally { fs.closeSync(dir); }
  await new Promise((resolve, reject) => {
    const socket = net.connect({ host: "127.0.0.1", port: 9 });
    const timer = setTimeout(() => { socket.destroy(); reject(new Error("OS_NETWORK_DENIAL_NOT_PROVEN")); }, 2000);
    socket.once("connect", () => { clearTimeout(timer); socket.destroy(); reject(new Error("OS_NETWORK_DENIAL_NOT_PROVEN")); });
    socket.once("error", error => { clearTimeout(timer); socket.destroy();
      if (["EPERM", "EACCES", "EAFNOSUPPORT"].includes(error.code)) resolve(); else reject(error); });
  });
  console.log("CURRENT884_RUNTIME_PREFLIGHT " + JSON.stringify({ realFsync: true, OSNetworkDenied: true, outsideWriteDenied: true,
    protectedReadDenied: true, authorizedStarts: 0, counted: false }));
} else if (["general-source", "general-runtime"].includes(c.role)) {
  const runtime = c.role === "general-runtime";
  const module = await import(pathToFileURL(path.join(runtime ? c.candidateRoot : RUNTIME_TEST_ROOT,
    runtime ? "lib/acquisition-grant-ledger.mjs" : "scripts/acquisition-grant-ledger.mjs")).href);
  const ledgerPath = c.descriptor.ledgerPath, before = fs.readFileSync(ledgerPath);
  const opening = verifyCurrent884TestLedgerContinuity({ root: c.root, fixtureAt: c.descriptor.fixtureAt }).starts;
  const code = expected => error => error.code === expected, attemptId = "b".repeat(32);
  const settings = runtime ? { ledgerPath, campaign: "pilot-record-anchor-capture", qualification: true }
    : { ledgerPath, campaign: "pilot-real-page-registration-" + attemptId, attemptId, maximumStarts: 2, qualification: true };
  const create = runtime ? module.installAcquisitionAccounting : module.createAccountedRequestScheduler;
  assert.throws(() => create({ ...settings, qualification: false }), code("RUNTIME_TEST_GENERAL_ADMISSION_REFUSED"));
  assert.throws(() => create({ ...settings, ledgerPath: "/never-open-this/general-ledger" }), code("RUNTIME_TEST_GENERAL_LEDGER_REFUSED"));
  assert.throws(() => create({ ...settings, grant: true }), code("RUNTIME_TEST_GENERAL_OPTIONS_REFUSED"));
  assert.throws(() => create({ ...settings, campaign: "unrepresented" }), code("RUNTIME_TEST_GENERAL_CAMPAIGN_REFUSED"));
  assert.throws(() => module.readAcquisitionLedger("/never-open-this/general-ledger"), code("RUNTIME_TEST_GENERAL_LEDGER_REFUSED"));
  assert.throws(() => module.acquisitionState("/never-open-this/general-ledger"), code("RUNTIME_TEST_GENERAL_LEDGER_REFUSED"));
  assert.throws(() => module.reconcileAccountedCaptures({ ledgerPath: "/never-open-this/general-ledger", qualification: true, attempts: [] }),
    code("RUNTIME_TEST_GENERAL_LEDGER_REFUSED"));
  let accessorCalls = 0;
  for (const field of Object.keys(settings)) {
    const accessor = { ...settings };
    Object.defineProperty(accessor, field, { enumerable: true, get() { accessorCalls += 1; return settings[field]; } });
    assert.throws(() => create(accessor), code("RUNTIME_TEST_GENERAL_OPTIONS_REFUSED"));
  }
  const reconciliation = { ledgerPath, qualification: true, attempts: [] };
  Object.defineProperty(reconciliation, "ledgerPath", { enumerable: true, get() { accessorCalls += 1; return "/never-open-this"; } });
  assert.throws(() => module.reconcileAccountedCaptures(reconciliation), code("RUNTIME_TEST_GENERAL_OPTIONS_REFUSED"));
  assert.equal(accessorCalls, 0);
  assert.deepEqual(fs.readFileSync(ledgerPath), before);
  // Original registration scheduler records before each offline callback; failures still consume a slot.
  if (!runtime) {
    let coerced = 0;
    for (const attempt of [{ toString() { coerced += 1; return attemptId; } },
      { [Symbol.toPrimitive]() { coerced += 1; return attemptId; } }, [attemptId]]) {
      assert.throws(() => create({ ...settings, attemptId: attempt }), code("RUNTIME_TEST_GENERAL_CAMPAIGN_REFUSED"));
    }
    assert.equal(coerced, 0); assert.deepEqual(fs.readFileSync(ledgerPath), before);
    const scheduler = create(settings); let callbacks = 0;
    try {
      assert.throws(() => scheduler("evil.example", () => { callbacks += 1; }), code("RUNTIME_TEST_GENERAL_HOST_REFUSED"));
      assert.deepEqual(fs.readFileSync(ledgerPath), before);
      await scheduler("www.onepay.com", () => {
        callbacks += 1;
        assert.equal(module.readAcquisitionLedger(ledgerPath).starts, opening + 1);
      });
      await assert.rejects(scheduler("www.paypal.com", () => {
        callbacks += 1;
        assert.equal(module.readAcquisitionLedger(ledgerPath).starts, opening + 2);
        throw new Error("TEST_OFFLINE_ATTEMPT_FAILURE");
      }), /TEST_OFFLINE_ATTEMPT_FAILURE/);
      await assert.rejects(scheduler("www.onepay.com", () => { callbacks += 1; }), /allowance.*spent/);
      assert.equal(callbacks, 2);
    } finally { scheduler.close(); }
  } else {
    const installation = create(settings);
    try {
      assert.throws(() => https.request("https://evil.example/"), code("RUNTIME_TEST_GENERAL_HOST_REFUSED"));
      const spoof = { hostname: "evil.example", toString() { accessorCalls += 1; return "https://www.onepay.com/"; } };
      const targetAccessor = {};
      Object.defineProperty(targetAccessor, "hostname", { enumerable: true, get() { accessorCalls += 1; return "www.onepay.com"; } });
      for (const method of ["request", "get"]) {
        assert.throws(() => https[method]({ hostname: "www.onepay.com" }, { hostname: "evil.example" }),
          code("RUNTIME_TEST_GENERAL_OPTIONS_REFUSED"));
        assert.throws(() => https[method]("https://www.onepay.com/", { hostname: "evil.example" }),
          code("RUNTIME_TEST_GENERAL_OPTIONS_REFUSED"));
        assert.throws(() => https[method](spoof), code("RUNTIME_TEST_GENERAL_OPTIONS_REFUSED"));
        assert.throws(() => https[method](targetAccessor), code("RUNTIME_TEST_GENERAL_OPTIONS_REFUSED"));
        assert.throws(() => https[method]({ hostname: "www.onepay.com", servername: "evil.example" }),
          code("RUNTIME_TEST_GENERAL_HOST_REFUSED"));
        assert.throws(() => https[method]({ hostname: "www.onepay.com", socketPath: "/never-open-this/socket" }),
          code("RUNTIME_TEST_GENERAL_OPTIONS_REFUSED"));
      }
      assert.equal(accessorCalls, 0);
      assert.throws(() => installation.recordReportedBrowserSeconds(0), code("RUNTIME_TEST_GENERAL_TRANSPORT_REFUSED"));
      assert.deepEqual(fs.readFileSync(ledgerPath), before);
      // The fixed denied transport is reached only after the original durable START append.
      await new Promise(resolve => setTimeout(resolve, 600));
      assert.throws(() => https.request({ hostname: "www.onepay.com", protocol: "https:", port: 443, path: "/credit", method: "GET", servername: "www.onepay.com" }, () => {}), code("RUNTIME_TEST_TRANSPORT_REFUSED"));
      assert.equal(installation.state().starts, opening + 1);
      await new Promise(resolve => setTimeout(resolve, 600));
      assert.throws(() => https.get(new URL("https://www.paypal.com/us/digital-wallet/manage-money/paypal-cashback-mastercard")),
        code("RUNTIME_TEST_TRANSPORT_REFUSED"));
      assert.equal(installation.state().starts, opening + 2);
    } finally { installation.restore(); }
  }
  const after = fs.readFileSync(ledgerPath);
  assert.deepEqual(after.subarray(0, before.length), before);
  const continuity = verifyCurrent884TestLedgerContinuity({ root: c.root, fixtureAt: c.descriptor.fixtureAt });
  assert.equal(continuity.starts, opening + 2);
  console.log("CURRENT884_GENERAL_PROBE " + JSON.stringify({ role: c.role, beforeStarts: opening,
    afterStarts: continuity.starts, descriptorDigest: c.descriptor.descriptorDigest,
    productionRuntimeRootHash: c.productionRuntimeRootHash, actualTransportCalls: 0, authorizedStarts: 0, counted: false }));
  if (!runtime) {
    const child = spawnSync(process.execPath, current884RuntimeNodeArgs("general-runtime"),
      { cwd: RUNTIME_TEST_ROOT, env: current884RuntimeEnvironment(c.root), encoding: "utf8", timeout: 30000 });
    assert.equal(child.status, 0, child.stdout + child.stderr); process.stdout.write(child.stdout);
  }
} else {
  const runtime = c.role === "runtime" || c.role === "expiry";
  const module = await import(pathToFileURL(path.join(runtime ? c.candidateRoot : RUNTIME_TEST_ROOT,
    runtime ? "lib/acquisition-grant-ledger.mjs" : "scripts/acquisition-grant-ledger.mjs")).href);
  const capacityModule = await import(pathToFileURL(path.join(runtime ? c.candidateRoot : RUNTIME_TEST_ROOT,
    runtime ? "lib/a6-freshness-capacity.mjs" : "shared/a6FreshnessCapacity.js")).href);
  const ledgerPath = c.descriptor.ledgerPath, before = fs.readFileSync(ledgerPath);
  const records = module.readAcquisitionLedger(ledgerPath).records;
  const prefix = "approved-option-b-two-record-pilot-20260929-group-";
  const groups = [0, 1].map(index => records.filter(row => row.campaign === prefix + index).length);
  const allocation = { schemaVersion: 3, type: "a6-pilot-start-allocation", allocationId: "TEST-current884-runtime-probe",
    appSnapshotCommit: c.tuple.application.commit, manifestDigest: c.contextDigest, runtimeRootHash: c.productionRuntimeRootHash,
    selectionHash: "d".repeat(64), sourceGroupsHash: "e".repeat(64), releaseBindingHash: "f".repeat(64), ledgerPath,
    ledgerPrefixRecords: records.length, ledgerPrefixStarts: records.length, globalConsumedStarts: records.length,
    ledgerPrefixSha256: hash(before), pilotConsumedStarts: groups.reduce((a, b) => a + b, 0), groupConsumedStarts: groups,
    globalCeiling: 1250, futurePilotStarts: 10, futureGroupStarts: [5, 5],
    choiceARemainingStarts: 1250 - records.length - 72 - 31, reserveStarts: 31,
    capacity: capacityModule.A6_FRESHNESS_CAPACITY };
  const groupIndex = c.role === "source" ? 0 : 1;
  const input = { ledgerPath, qualification: true, scope: "EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY", groupIndex, allocation,
    request: { requestId: crypto.randomUUID(), manifestDigest: allocation.manifestDigest,
      appSnapshotCommit: allocation.appSnapshotCommit, sourceId: "TEST-probe-" + groupIndex, attemptId: "TEST-offline-only",
      url: ["https://www.onepay.com/credit", "https://www.paypal.com/us/digital-wallet/manage-money/paypal-cashback-mastercard"][groupIndex] } };
  const code = expected => error => error.code === expected;
  assert.throws(() => module.admitBoundedWatcherStart({ ...input, qualification: false }), code("RUNTIME_TEST_ADMISSION_REFUSED"));
  assert.throws(() => module.admitBoundedWatcherStart({ ...input, ledgerPath: "/never-open-this/ledger" }), code("RUNTIME_TEST_ADMISSION_REFUSED"));
  assert.throws(() => spawnSync(process.execPath, ["-e", "process.exit(0)"]), code("RUNTIME_TEST_CHILD_REFUSED"));
  assert.throws(() => spawnSync(process.execPath, [path.join(c.candidateRoot, "run.mjs")]), code("RUNTIME_TEST_CHILD_REFUSED"));
  assert.throws(() => fetch("https://www.paypal.com"), code("RUNTIME_TEST_TRANSPORT_REFUSED"));
  if (c.role === "expiry") {
    assert.ok(Date.parse(allocation.capacity.expiresAt) < Date.now());
    assert.throws(() => module.admitBoundedWatcherStart(input), error => /^ACQUISITION_/.test(error.code || ""));
    assert.deepEqual(fs.readFileSync(ledgerPath), before);
    console.log("CURRENT884_RUNTIME_EXPIRY_REFUSAL " + JSON.stringify({ starts: records.length, noSTART: true, authorizedStarts: 0 }));
  } else {
    module.admitBoundedWatcherStart(input);
    const after = fs.readFileSync(ledgerPath);
    assert.deepEqual(after.subarray(0, before.length), before);
    const continuity = verifyCurrent884TestLedgerContinuity({ root: c.root, fixtureAt: c.descriptor.fixtureAt });
    assert.equal(continuity.starts, records.length + 1);
    console.log("CURRENT884_RUNTIME_PROBE " + JSON.stringify({ role: c.role, contextDigest: c.contextDigest,
      beforeStarts: records.length, afterStarts: continuity.starts, productionRuntimeRootHash: c.productionRuntimeRootHash,
      runtimeOverlay: c.runtimeOverlay, actualTransportCalls: 0, authorizedStarts: 0, counted: false }));
    if (c.role === "source") {
      const child = spawnSync(process.execPath, current884RuntimeNodeArgs("runtime"),
        { cwd: RUNTIME_TEST_ROOT, env: current884RuntimeEnvironment(c.root), encoding: "utf8", timeout: 30000 });
      assert.equal(child.status, 0, child.stdout + child.stderr); process.stdout.write(child.stdout);
    }
  }
}
