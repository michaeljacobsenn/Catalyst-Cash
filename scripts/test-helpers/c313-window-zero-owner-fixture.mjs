// Network-denied TEST composition of the production owner and native child.
// Admission is explicitly substituted because no current production permit exists.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";
import { readAcquisitionLedger } from "../acquisition-grant-ledger.mjs";
import { runWindowZeroAnchorCapture } from "../freshness-pilot-window-zero-anchor.mjs";

const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const replace = (text, before, after) => {
  assert.equal(text.split(before).length, 2);
  return text.replace(before, after);
};

export async function runWindowZeroOwnerFixture({ root, native, packaged, records, ledgerPath, observedPages, recordedWindow,
  renewal, stageDirectory, config, registeredRoot }) {
  assert.ok(root.startsWith(fs.realpathSync(process.env.TMPDIR || "/tmp") + path.sep));
  assert.match(path.basename(root), /^prospective-integration-TEST-C285-/);
  assert.equal(recordedWindow.window.windowIndex, 0);
  const journalPath = path.join(root, "TEST-integration-attempts.jsonl");
  const ledgerBefore = fs.readFileSync(ledgerPath), journalBefore = fs.readFileSync(journalPath);
  const proofRoot = path.join(native.stateRoot, "pilot-anchor-renewal", "capture-proofs");
  fs.mkdirSync(proofRoot, { recursive: true, mode: 0o700 });
  const sourceUrls = registeredRoot.selected.map(row => ({ sourceId: row.sourceId, url: row.sourceUrls[0] }))
    .sort((a, b) => a.sourceId.localeCompare(b.sourceId));
  const at = new Date().toISOString().replaceAll(":", "");
  const request = Object.freeze({ schemaVersion: 1, domain: "ORIGINAL_FULL_PRODUCTION_OBSERVATION_V1",
    runtimeRoot: packaged.runtimeRoot, runtimeRootHash: packaged.runtimeRootHash, stateRoot: native.stateRoot, ledgerPath,
    proofPath: path.join(proofRoot, "accounting-proof-" + at + "-" + crypto.randomBytes(4).toString("hex") + ".json"),
    sourceIds: sourceUrls.map(row => row.sourceId), sourceUrls,
    nonce: crypto.randomBytes(32).toString("hex"), openingStarts: readAcquisitionLedger(ledgerPath).starts,
    observationProtocolHash: packaged.observationProtocolHash });
  const outcomeDirectory = path.join(root, "TEST-window-zero-owner");
  fs.mkdirSync(outcomeDirectory, { mode: 0o700 });
  const childFixture = path.join(root, "C313-child-transport.json");
  const networkLog = path.join(root, "C313-TEST-offline-requests.jsonl");
  fs.writeFileSync(childFixture, JSON.stringify({ root, records, packaged, ledgerPath, pages: observedPages, networkLog,
    testClockOffsetMs: Number(process.env.C291_TEST_CLOCK_OFFSET_MS ?? 0),
    substitutionsFile: path.join(root, "C313-child-source-substitutions.json") }), { mode: 0o600, flag: "wx" });
  const symbol = Symbol.for("CatalystCash.C313.TEST_WINDOW_ZERO_GATE");
  let claimed = false, settled = false, childPid;
  globalThis[symbol] = async input => {
    assert.deepEqual(input, { root: renewal, stageDirectory });
    assert.equal(claimed, false, "C313_TEST_PRIOR_INTENT");
    claimed = true;
    return { request, config, expectedRoot: registeredRoot.logicalStateSha256, ledgerSha256: hash(ledgerBefore),
      journalSha256: hash(journalBefore), startedAt: new Date().toISOString(), recordedWindow, outcomeDirectory,
      childClaim: "EXPLICIT_OFFLINE_TEST_ADMISSION",
      verifyBeforeDispatch() {
        assert.deepEqual(fs.readFileSync(ledgerPath), ledgerBefore);
        assert.deepEqual(fs.readFileSync(journalPath), journalBefore);
      },
      assertChildPid(pid) { assert.ok(Number.isSafeInteger(pid) && pid > 0); childPid ??= pid; assert.equal(pid, childPid); },
      finish(outcome) {
        assert.equal(settled, false);
        settled = true;
        fs.writeFileSync(path.join(outcomeDirectory, "anchor.outcome.json"), JSON.stringify(outcome), { mode: 0o600, flag: "wx" });
      } };
  };
  const ownerUrl = new URL("../freshness-pilot-window-zero-anchor.mjs", import.meta.url);
  const launcherUrl = new URL("../freshness-anchor-launcher.mjs", import.meta.url);
  const originalOwner = fs.readFileSync(ownerUrl, "utf8");
  const originalLauncher = fs.readFileSync(launcherUrl, "utf8");
  const admittedOwner = replace(originalOwner,
    'import { claimWindowZeroAnchorCapture } from "./freshness-pilot-window-zero-permit.mjs";',
    'const claimWindowZeroAnchorCapture = globalThis[Symbol.for("CatalystCash.C313.TEST_WINDOW_ZERO_GATE")];');
  const owner = replace(admittedOwner, 'fileSnapshot(request.ledgerPath + ".prospective-integration-attempts.jsonl")',
    "fileSnapshot(" + JSON.stringify(journalPath) + ")");
  const launcher = replace(originalLauncher,
    'if (production) owner.assertPilotK1OriginalFullProductionLaunch(request);\n    const child = spawn(execPath, nodeArgs, { cwd, env, stdio: ["ignore", "pipe", "pipe", "ipc"] });',
    'if (production) owner.assertPilotK1OriginalFullProductionLaunch(request);\n    const child = spawn(execPath, ["--import", ' + JSON.stringify(fileURLToPath(new URL("./c285-finite-full-preload.mjs", import.meta.url)))
      + ', ...nodeArgs], { cwd, env: { ...env, HOME: ' + JSON.stringify(root) + ', TMPDIR: ' + JSON.stringify(path.dirname(root))
      + ', C285_FINITE_FULL_DESCRIPTOR: '
      + JSON.stringify(childFixture) + ' }, stdio: ["ignore", "pipe", "pipe", "ipc"] });');
  const testOwner = ownerUrl.href + "?explicit-c313-test", testLauncher = launcherUrl.href + "?explicit-c313-test";
  const overlays = new Map([[testOwner, owner], [testLauncher, launcher]]);
  // Use a separate owner URL and redirect only the launcher's private return to it.
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      const resolved = next(specifier, context);
      if (context.parentURL === testLauncher && resolved.url === ownerUrl.href) return { ...resolved, url: testOwner };
      if (context.parentURL === testOwner && resolved.url === launcherUrl.href) return { ...resolved, url: testLauncher };
      return resolved;
    },
    load(url, context, next) {
      const loaded = next(url, context), replacement = overlays.get(url);
      return replacement ? { ...loaded, source: replacement } : loaded;
    },
  });
  try {
    // This unchanged production entry must hold before any fixture path I/O.
    await assert.rejects(runWindowZeroAnchorCapture({ root: "/unconfigured", stageDirectory: "/unconfigured" }), /WINDOW_ZERO_PERMIT_NOT_ADOPTED/);
    const { runWindowZeroAnchorCapture: run } = await import(testOwner);
    const result = await run({ root: renewal, stageDirectory });
    assert.equal(result.state, "CAPTURE_COMPARED");
    assert.equal(result.comparedTables, 23); assert.equal(result.comparedArtifacts, 8);
    assert.equal(result.starts, 2); assert.equal(result.counted, false); assert.equal(settled, true);
    const captured = fs.readFileSync(ledgerPath);
    assert.deepEqual(captured.subarray(0, ledgerBefore.length), ledgerBefore);
    const network = fs.readFileSync(networkLog, "utf8").trim().split("\n").map(JSON.parse);
    assert.deepEqual(network.map(row => [row.type, row.starts]), [["DNS", 1368], ["HTTPS", 1368], ["DNS", 1369], ["HTTPS", 1369]]);
    await assert.rejects(run({ root: renewal, stageDirectory }), /C313_TEST_PRIOR_INTENT/);
    assert.deepEqual(fs.readFileSync(ledgerPath), captured);
    console.log("C313_WINDOW_ZERO_OWNER_CAPTURE_COMPARED " + JSON.stringify({ ...result, actualNetworkCalls: 0,
      authoritySubstitution: true, originalOwnerPhases: true, protectedDailyClaim: false, replayRefused: true,
      ownerSourceSha256: hash(originalOwner), launcherSourceSha256: hash(originalLauncher), counted: false }));
    return result;
  } finally { hooks.deregister(); delete globalThis[symbol]; }
}
