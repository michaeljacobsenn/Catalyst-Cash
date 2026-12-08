// Network-denied TEST composition of the production owner and native child.
// Admission is explicitly substituted because no current production permit exists.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";
import { readAcquisitionLedger } from "../acquisition-grant-ledger.mjs";
import { runWindowZeroAnchorCapture, runWindowZeroAnchorWorkflow } from "../freshness-pilot-window-zero-anchor.mjs";

const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const replace = (text, before, after) => {
  assert.equal(text.split(before).length, 2);
  return text.replace(before, after);
};

export async function runWindowZeroOwnerFixture({ root, native, packaged, records, ledgerPath, observedPages, recordedWindow,
  renewal, stageDirectory, config, registeredRoot, tuple, pilotFile, selectedStage, configFile, descriptorFile, watcherEnvironment, publicPin }) {
  assert.ok(root.startsWith(fs.realpathSync(process.env.TMPDIR || "/tmp") + path.sep));
  assert.match(path.basename(root), /^prospective-integration-TEST-C285-/);
  assert.equal(recordedWindow.window.windowIndex, 0);
  const journalPath = path.join(root, "TEST-integration-attempts.jsonl");
  const ledgerBefore = fs.readFileSync(ledgerPath), journalBefore = fs.readFileSync(journalPath);
  const openingStarts = readAcquisitionLedger(ledgerPath).starts;
  if (recordedWindow.window.sourceBasis?.purposeCoreId) {
    const rows = ledgerBefore.toString("utf8").trimEnd().split("\n");
    const opening = recordedWindow.window.sourceBasis.starts;
    assert.equal(openingStarts, 1620);
    assert.deepEqual(rows.slice(opening).map(line => JSON.parse(line).acquisition.phase).sort(),
      ["registrationOnePay", "registrationPayPal"]);
  } else assert.equal(openingStarts, 1367);
  const proofRoot = path.join(native.stateRoot, "pilot-anchor-renewal", "capture-proofs");
  fs.mkdirSync(proofRoot, { recursive: true, mode: 0o700 });
  const sourceUrls = registeredRoot.selected.map(row => ({ sourceId: row.sourceId, url: row.sourceUrls[0] }))
    .sort((a, b) => a.sourceId.localeCompare(b.sourceId));
  const at = new Date().toISOString().replaceAll(":", "");
  const request = Object.freeze({ schemaVersion: 1, domain: "ORIGINAL_FULL_PRODUCTION_OBSERVATION_V1",
    runtimeRoot: packaged.runtimeRoot, runtimeRootHash: packaged.runtimeRootHash, stateRoot: native.stateRoot, ledgerPath,
    proofPath: path.join(proofRoot, "accounting-proof-" + at + "-" + crypto.randomBytes(4).toString("hex") + ".json"),
    sourceIds: sourceUrls.map(row => row.sourceId), sourceUrls,
    nonce: crypto.randomBytes(32).toString("hex"), openingStarts,
    observationProtocolHash: packaged.observationProtocolHash });
  const outcomeDirectory = path.join(root, ".k1-window-zero-" + hash(renewal).slice(0, 24));
  fs.mkdirSync(outcomeDirectory, { mode: 0o700 });
  const childFixture = path.join(root, "C313-child-transport.json");
  const networkLog = path.join(root, "C313-TEST-offline-requests.jsonl");
  fs.writeFileSync(childFixture, JSON.stringify({ root, records, packaged, ledgerPath, pages: observedPages, networkLog,
    testClockOffsetMs: Number(process.env.C291_TEST_CLOCK_OFFSET_MS ?? 0),
    substitutionsFile: path.join(root, "C313-child-source-substitutions.json") }), { mode: 0o600, flag: "wx" });
  const symbol = Symbol.for("CatalystCash.C313.TEST_WINDOW_ZERO_GATE");
  const signedMode = process.env.C314_SIGNED_WINDOW_ZERO === "1", priorHome = process.env.HOME;
  const loseReadback = signedMode && process.env.C318_BOOTSTRAP_STATUS_LOSS === "1";
  let policy = null, liveness = null;
  if (signedMode) {
    process.env.HOME = root;
    const { prepareC217SingleAuthorityTestData } = await import("./c217-scoped-test-authority.mjs");
    const { prepareTestLiveness } = await import("./c215-production-continuation-driver.mjs");
    ({ policy } = await prepareC217SingleAuthorityTestData({ root, tuple, productionRuntimeRootHash: packaged.runtimeRootHash,
      currentFinite: { records, canonicalSecondDay: true }, operationalAuthorization: false, authorizedStarts: 0, counted: false, anchor: {
        stateRoot: native.stateRoot, runtimeRoot: packaged.runtimeRoot, ledgerPath, manifestFile: pilotFile,
        manifestDigest: selectedStage.manifestDigest, selectionHash: selectedStage.selectionHash, configFile, descriptorFile,
        watcherEnvironment, trustDirectory: native.trust.provisioned.directoryPath, scopedOwner: { admissionKeys: { "catalog-p256-2026-07-30": publicPin } },
      } }, { policyOnly: true }));
    const policyFile = path.join(root, "C314-TEST-standing-policy.json");
    fs.writeFileSync(policyFile, JSON.stringify(policy), { flag: "wx", mode: 0o600 });
    liveness = await prepareTestLiveness(root, policyFile);
    let firstRead = loseReadback;
    globalThis[symbol.description + ".fetch"] = async (url, init) => {
      if (init.method === "GET" && firstRead) {
        firstRead = false;
        return new Response(null, { status: 503 });
      }
      return liveness.fetch(url, init);
    };
    globalThis[symbol.description + ".reconcile"] = async input => {
      assert.equal(input, renewal);
      const read = filename => JSON.parse(fs.readFileSync(path.join(outcomeDirectory, filename), "utf8"));
      return { evidence: outcomeDirectory, report: read("anchor.liveness.report.json"), policy, capture: read("anchor.outcome.json"),
        verify() { assert.equal(settled, true); } };
    };
  }
  let claimed = false, settled = false, childPid;
  globalThis[symbol] = async (input, { requireLiveness }) => {
    assert.deepEqual(input, { root: renewal, stageDirectory });
    assert.equal(claimed, false, "C313_TEST_PRIOR_INTENT");
    claimed = true;
    const credential = requireLiveness
      ? await (await import("../freshness-pilot-day-state.mjs")).captureLivenessCredential() : null;
    const startedAt = new Date().toISOString();
    const intent = { type: "window-zero-anchor-intent", at: startedAt, parentPid: process.pid, request,
      ledgerSha256: hash(ledgerBefore), windowRecordSha256: recordedWindow.recordSha256,
      approvalReceiptSha256: recordedWindow.window.approvalReceiptSha256 };
    const intentBytes = JSON.stringify(intent) + "\n";
    fs.writeFileSync(path.join(outcomeDirectory, "anchor.intent.json"), intentBytes, { mode: 0o600, flag: "wx" });
    const savedOutcome = value => ({ ...value, type: "window-zero-anchor-outcome", claimSha256: hash(intentBytes) });
    return { request, config, basis: { policy }, credential, expectedRoot: registeredRoot.logicalStateSha256, ledgerSha256: hash(ledgerBefore),
      journalSha256: hash(journalBefore), startedAt, recordedWindow, outcomeDirectory,
      childClaim: "EXPLICIT_OFFLINE_TEST_ADMISSION",
      verifyBeforeDispatch() {
        assert.deepEqual(fs.readFileSync(ledgerPath), ledgerBefore);
        assert.deepEqual(fs.readFileSync(journalPath), journalBefore);
      },
      assertChildPid(pid) { assert.ok(Number.isSafeInteger(pid) && pid > 0); childPid ??= pid; assert.equal(pid, childPid); },
      verifyAfterCapture(outcome) {
        assert.equal(settled, true);
        assert.deepEqual(JSON.parse(fs.readFileSync(path.join(outcomeDirectory, "anchor.outcome.json"))), savedOutcome(outcome));
      },
      finish(outcome) {
        assert.equal(settled, false);
        settled = true;
        fs.writeFileSync(path.join(outcomeDirectory, "anchor.outcome.json"), JSON.stringify(savedOutcome(outcome)), { mode: 0o600, flag: "wx" });
      } };
  };
  const ownerUrl = new URL("../freshness-pilot-window-zero-anchor.mjs", import.meta.url);
  const launcherUrl = new URL("../freshness-anchor-launcher.mjs", import.meta.url);
  const viewsUrl = new URL("../freshness-k1-full-native-views.mjs", import.meta.url);
  const originalOwner = fs.readFileSync(ownerUrl, "utf8");
  const originalLauncher = fs.readFileSync(launcherUrl, "utf8");
  const admittedOwner = replace(originalOwner,
    'import { claimWindowZeroAnchorCapture, openWindowZeroLivenessReconciliation } from "./freshness-pilot-window-zero-permit.mjs";',
    'const claimWindowZeroAnchorCapture = globalThis[Symbol.for("CatalystCash.C313.TEST_WINDOW_ZERO_GATE")];'
    + 'const openWindowZeroLivenessReconciliation = globalThis["CatalystCash.C313.TEST_WINDOW_ZERO_GATE.reconcile"];');
  let owner = replace(admittedOwner, 'fileSnapshot(request.ledgerPath + ".prospective-integration-attempts.jsonl")',
    "fileSnapshot(" + JSON.stringify(journalPath) + ")");
  if (signedMode) owner = replace(owner, 'beforeDispatch: verify });',
    'beforeDispatch: verify, fetchImpl: globalThis["CatalystCash.C313.TEST_WINDOW_ZERO_GATE.fetch"] });');
  if (loseReadback) owner = replace(owner, 'reconcileScopedCaptureLivenessReport({ report, policy, token, beforeDispatch });',
    'reconcileScopedCaptureLivenessReport({ report, policy, token, beforeDispatch, fetchImpl: globalThis["CatalystCash.C313.TEST_WINDOW_ZERO_GATE.fetch"] });');
  const launcher = replace(originalLauncher,
    'if (production) owner.assertPilotK1OriginalFullProductionLaunch(request);\n    const child = spawn(execPath, nodeArgs, { cwd, env, stdio: ["ignore", "pipe", "pipe", "ipc"] });',
    'if (production) owner.assertPilotK1OriginalFullProductionLaunch(request);\n    const child = spawn(execPath, ["--import", ' + JSON.stringify(fileURLToPath(new URL("./c285-finite-full-preload.mjs", import.meta.url)))
      + ', ...nodeArgs], { cwd, env: { ...env, HOME: ' + JSON.stringify(root) + ', TMPDIR: ' + JSON.stringify(path.dirname(root))
      + ', C285_FINITE_FULL_DESCRIPTOR: '
      + JSON.stringify(childFixture) + ' }, stdio: ["ignore", "pipe", "pipe", "ipc"] });');
  const testOwner = ownerUrl.href + "?explicit-c313-test", testLauncher = launcherUrl.href + "?explicit-c313-test";
  const testViews = viewsUrl.href + "?explicit-c314-test";
  const overlays = new Map([[testOwner, owner], [testLauncher, launcher]]);
  // Use a separate owner URL and redirect only the launcher's private return to it.
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      const resolved = next(specifier, context);
      if (context.parentURL === testLauncher && resolved.url === ownerUrl.href) return { ...resolved, url: testOwner };
      if (context.parentURL === testOwner && resolved.url === launcherUrl.href) return { ...resolved, url: testLauncher };
      if (signedMode && context.parentURL === testOwner && resolved.url === viewsUrl.href) return { ...resolved, url: testViews };
      if (signedMode && context.parentURL === testViews && resolved.url === ownerUrl.href) return { ...resolved, url: testOwner };
      return resolved;
    },
    load(url, context, next) {
      const loaded = next(url, context), replacement = overlays.get(url);
      return replacement ? { ...loaded, source: replacement } : loaded;
    },
  });
  try {
    // This unchanged production entry must hold before any fixture path I/O.
    const fixed = signedMode ? runWindowZeroAnchorWorkflow : runWindowZeroAnchorCapture;
    await assert.rejects(fixed({ root: "/unconfigured", stageDirectory: "/unconfigured" }), /WINDOW_ZERO_PROGRAMME_NOT_RECORDED/);
    const overlay = await import(testOwner);
    const run = signedMode ? overlay.runWindowZeroAnchorWorkflow : overlay.runWindowZeroAnchorCapture;
    let result;
    if (loseReadback) {
      await assert.rejects(run({ root: renewal, stageDirectory }), /WINDOW_ZERO_LIVENESS_DELIVERY_HELD/);
      const captured = fs.readFileSync(ledgerPath);
      const capture = JSON.parse(fs.readFileSync(path.join(outcomeDirectory, "anchor.outcome.json"), "utf8"));
      assert.deepEqual(liveness.methods, ["POST"]);
      assert.equal(liveness.count(), 1);
      assert.equal(fs.existsSync(path.join(outcomeDirectory, "anchor.liveness.outcome.json")), false);
      const recovered = await overlay.reconcileWindowZeroAnchorLiveness(renewal);
      assert.equal(recovered.status, "MATCHED");
      assert.deepEqual(liveness.methods, ["POST", "GET"]);
      assert.equal(liveness.count(), 1);
      assert.deepEqual(fs.readFileSync(ledgerPath), captured);
      assert.equal(fs.existsSync(path.join(outcomeDirectory, "anchor.liveness.recovery.intent.json")), true);
      result = { ...capture, state: "INITIAL_LIVENESS_MATCHED", signedRecords: 2 };
      console.log("C318_INITIAL_LIVENESS_STATUS_ONLY_RECOVERED", JSON.stringify({ originalPosts: 1, reconciliationGets: 1,
        nativeCaptureRepeated: false, actualNetworkCalls: 0, counted: false }));
    } else result = await run({ root: renewal, stageDirectory });
    assert.equal(result.state, signedMode ? "INITIAL_LIVENESS_MATCHED" : "CAPTURE_COMPARED");
    assert.equal(result.comparedTables, 23); assert.equal(result.comparedArtifacts, 8);
    assert.equal(result.starts, 2); assert.equal(result.counted, false); assert.equal(settled, true);
    const captured = fs.readFileSync(ledgerPath);
    assert.deepEqual(captured.subarray(0, ledgerBefore.length), ledgerBefore);
    const network = fs.readFileSync(networkLog, "utf8").trim().split("\n").map(JSON.parse);
    assert.deepEqual(network.map(row => [row.type, row.starts]),
      [["DNS", openingStarts + 1], ["HTTPS", openingStarts + 1], ["DNS", openingStarts + 2], ["HTTPS", openingStarts + 2]]);
    await assert.rejects(run({ root: renewal, stageDirectory }), /C313_TEST_PRIOR_INTENT/);
    assert.deepEqual(fs.readFileSync(ledgerPath), captured);
    if (signedMode) {
      assert.equal(result.signedRecords, 2);
      assert.equal(liveness.count(), 1);
      assert.deepEqual(liveness.methods, ["POST", "GET"]);
      assert.equal(fs.existsSync(path.join(native.stateRoot, "pilot-anchor-renewal", "anchor-days")), false);
    }
    console.log("C313_WINDOW_ZERO_OWNER_CAPTURE_COMPARED " + JSON.stringify({ ...result, actualNetworkCalls: 0,
      authoritySubstitution: true, originalOwnerPhases: true, protectedDailyClaim: false, replayRefused: true,
      ownerSourceSha256: hash(originalOwner), launcherSourceSha256: hash(originalLauncher), counted: false }));
    return result;
  } finally {
    hooks.deregister();
    delete globalThis[symbol];
    delete globalThis[symbol.description + ".fetch"];
    delete globalThis[symbol.description + ".reconcile"];
    liveness?.close();
    if (priorHome === undefined) delete process.env.HOME;
    else process.env.HOME = priorHome;
  }
}
