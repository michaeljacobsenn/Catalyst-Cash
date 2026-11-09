#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { verifyExactTuple } from "./freshness-exact-tuple.mjs";
import { scanGeneratedContent } from "./scan-generated-content.mjs";
import { applyRecordProofRenderedPatch } from "./runtime-patches/record-proof-rendered.mjs";
import { applySourceVisibleHtmlLayer } from "./runtime-patches/source-visible-html-layer.mjs";
import { applyPilotAnchorCapturePatch } from './runtime-patches/pilot-anchor-capture.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BASE_HASH = "d0c8354fb7a991b9a787d44b4b906db0f30c8308f5738f6c10f3e2e7d05a7a32";
const VERIFIER_HASH = "7332985025c7a528a2c1aa70cdc4927f10a7eabab61560818039c04f4e9e97bd";
const MANIFEST = "runtime-package-manifest-v19.1.json";
const BOUNDED_PATCH = "bounded-pilot.patch";
const hash = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
const executableInputDigest = (bytes) => Object.freeze({ algorithm: "sha256", encoding: "hex", digest: hash(bytes) });
function fail(message) { throw new Error("runtime candidate: " + message); }
function requirePins(root, pins, phase) {
  for (const [relative, pin] of Object.entries(pins)) {
    const file = path.join(root, relative);
    const expected = pin[phase];
    if (expected === null ? fs.existsSync(file) : !fs.existsSync(file)
      || hash(fs.readFileSync(file)) !== expected) fail("PIN_MISMATCH:" + phase + ":" + relative);
  }
}
function canonicalDirectory(directory) {
  const resolved = path.resolve(directory);
  if (fs.realpathSync(resolved) !== resolved || !fs.lstatSync(resolved).isDirectory()) fail("UNSAFE_DIRECTORY");
  return resolved;
}

/** Builds an inactive artifact only; never installs dependencies or changes the installed runtime. */
// `nodeModules` is the lockfile install the parser closure is copied from (each file is checked
// against the pinned closure). An exact run passes its launcher's install: the disposable
// implementation checkout it imports this module from has none while the runtime is prepared.
export async function prepareFreshnessRuntime({ source, output, exactTuple = null, applicationRoot = null, nodeModules = null }) {
  if (exactTuple) verifyExactTuple({ tuple: exactTuple, applicationRoot, implementationRoot: ROOT });
  const sourceRoot = canonicalDirectory(source);
  const outputRoot = path.resolve(output);
  canonicalDirectory(path.dirname(outputRoot));
  if (outputRoot.split(path.sep).includes("Prompts")
    || outputRoot === sourceRoot || outputRoot.startsWith(sourceRoot + path.sep)
    || fs.existsSync(outputRoot)) fail("OUTPUT_MUST_BE_NEW_AND_OUTSIDE_SOURCE_AND_PROMPTS");
  const verifierPath = path.join(sourceRoot, "lib/runtime-package-integrity.mjs");
  const verifierBytes = fs.readFileSync(verifierPath);
  if (fs.lstatSync(verifierPath).isSymbolicLink()
    || hash(verifierBytes) !== VERIFIER_HASH) fail("UNTRUSTED_VERIFIER");
  const verifier = await import('data:text/javascript;base64,' + verifierBytes.toString('base64'));
  const input = verifier.verifyRuntimePackageIntegrity({ root: sourceRoot });
  if (input.rootHash !== BASE_HASH) fail("UNPINNED_BASE_PACKAGE");
  const patchPath = path.join(ROOT, "scripts/runtime-patches/diagnostic-bounds.patch");
  const boundedPatchPath = path.join(ROOT, "scripts/runtime-patches", BOUNDED_PATCH);
  const pinPath = path.join(ROOT, "scripts/runtime-patches/diagnostic-bounds.pins.json");
  const patchBytes = fs.readFileSync(patchPath);
  const boundedPatchBytes = fs.readFileSync(boundedPatchPath);
  const executablePatchBytes = fs.readFileSync(path.join(ROOT, 'scripts/runtime-patches/bounded-executable.patch'));
  const executableInputs = {
    'lib/bounded-campaign.mjs': 'scripts/runtime-patches/bounded-executable/campaign.mjs',
    'lib/bounded-pilot-authorization.mjs': 'scripts/runtime-patches/bounded-executable/authorization.mjs',
    'lib/a6-authority-revocation-floor.mjs': 'scripts/runtime-patches/bounded-executable/revocation-floor.mjs',
    'lib/catalog-envelope-signature.mjs': 'shared/catalogEnvelopeSignature.js',
    'lib/catalog-signing-keys.mjs': 'shared/catalogSigningKeys.js',
    'lib/acquisition-grant-ledger.mjs': 'scripts/acquisition-grant-ledger.mjs',
    'lib/acquisition-approved-extension.mjs': 'scripts/acquisition-approved-extension.mjs',
    'lib/catalog-refresh-grant-policy.mjs': 'scripts/catalog-refresh-grant-policy.mjs',
    'lib/a6-pilot-allocation.mjs': 'shared/a6PilotAllocation.js',
    'lib/a6-freshness-capacity.mjs': 'shared/a6FreshnessCapacity.js',
    'lib/catalog-value-hash.mjs': 'shared/catalogValueHash.js',
    'lib/acquisition-freshness-reservation.mjs': 'scripts/acquisition-freshness-reservation.mjs',
    'lib/a6-pilot-scopes.mjs': 'shared/a6PilotScopes.js',
    'lib/a6-pilot-inventory.mjs': 'shared/a6PilotInventory.js',
    'lib/rewards-record-inventory-contracts.mjs': 'shared/rewardsRecordInventoryContracts.js',
    'lib/a6-bounded-watcher-admission.mjs': 'scripts/a6-bounded-watcher-admission.mjs',
    'lib/a6-capture-standing-policy.mjs': 'shared/a6CaptureStandingPolicy.js',
    'test/fixtures/bounded-offline-network.mjs': 'scripts/runtime-patches/bounded-executable/offline-network.mjs',
  };
  const executableBytes = Object.fromEntries(Object.entries(executableInputs).map(([name, source]) => {
    const bytes = fs.readFileSync(path.join(ROOT, source));
    return [name, ['lib/acquisition-grant-ledger.mjs', 'lib/a6-bounded-watcher-admission.mjs'].includes(name)
      ? Buffer.from(bytes.toString('utf8').replace('../shared/a6PilotAllocation.js', './a6-pilot-allocation.mjs')
        .replace('../shared/a6PilotScopes.js', './a6-pilot-scopes.mjs'))
      : name === 'lib/acquisition-freshness-reservation.mjs'
        ? Buffer.from(bytes.toString('utf8').replace('../shared/a6FreshnessCapacity.js', './a6-freshness-capacity.mjs')
          .replace('../shared/a6PilotScopes.js', './a6-pilot-scopes.mjs'))
      : name === 'lib/a6-pilot-allocation.mjs'
        ? Buffer.from(bytes.toString('utf8').replace('./a6PilotScopes.js', './a6-pilot-scopes.mjs')
          .replace('./a6FreshnessCapacity.js', './a6-freshness-capacity.mjs'))
      : name === 'lib/a6-freshness-capacity.mjs'
        ? Buffer.from(bytes.toString('utf8').replace('./catalogValueHash.js', './catalog-value-hash.mjs'))
      : name === 'lib/catalog-value-hash.mjs'
        ? Buffer.from(bytes.toString('utf8').replace('./catalogEnvelopeSignature.js', './catalog-envelope-signature.mjs'))
      : name === 'lib/a6-pilot-inventory.mjs'
        ? Buffer.from(bytes.toString('utf8').replace('./a6PilotScopes.js', './a6-pilot-scopes.mjs')
          .replace('./rewardsRecordInventoryContracts.js', './rewards-record-inventory-contracts.mjs')) : bytes];
  }));
  const pinBytes = fs.readFileSync(pinPath);
  const pins = JSON.parse(pinBytes);
  requirePins(sourceRoot, pins, "before");
  const manifest = JSON.parse(fs.readFileSync(path.join(sourceRoot, MANIFEST)));
  fs.mkdirSync(outputRoot, { mode: 0o700 });
  const candidateRoot = path.join(outputRoot, "runtime");
  fs.mkdirSync(candidateRoot, { mode: 0o700 });
  // Exclusive output retains a partial candidate on failure, never overwrites another run.
  fs.writeFileSync(path.join(outputRoot, "status.json"),
    JSON.stringify({ status: "PREPARING", active: false, inputRootHash: input.rootHash }) + "\n", { flag: "wx" });
  for (const entry of manifest.files) {
    const destination = path.join(candidateRoot, entry.path);
    fs.mkdirSync(path.dirname(destination), { recursive: true, mode: 0o700 });
    const bytes = fs.readFileSync(path.join(sourceRoot, entry.path));
    if (bytes.length !== entry.byteLength || hash(bytes) !== entry.sha256) fail("INPUT_CHANGED:" + entry.path);
    fs.writeFileSync(destination, bytes, { flag: "wx", mode: 0o600 });
  }
  fs.writeFileSync(path.join(candidateRoot, MANIFEST), fs.readFileSync(path.join(sourceRoot, MANIFEST)),
    { flag: "wx", mode: 0o400 });
  if (verifier.verifyRuntimePackageIntegrity({ root: candidateRoot }).rootHash !== BASE_HASH) fail("COPY_DRIFT");
  // Apply the already pinned patch bytes, not a path that could change after it was read.
  execFileSync("git", ["apply", "-p1", "-"], { cwd: candidateRoot, input: patchBytes, stdio: ["pipe", "pipe", "pipe"] });
  requirePins(candidateRoot, pins, "after");
  execFileSync("git", ["apply", "-p1", "-"], { cwd: candidateRoot, input: boundedPatchBytes, stdio: ["pipe", "pipe", "pipe"] });
  execFileSync('git', ['apply', '-p1', '-'], { cwd: candidateRoot, input: executablePatchBytes, stdio: ['pipe', 'pipe', 'pipe'] });
  for (const [name, bytes] of Object.entries(executableBytes)) {
    fs.writeFileSync(path.join(candidateRoot, name), bytes, { flag: 'wx', mode: 0o600 });
  }
  // Rendered record-proof locators: the reader reads issuer pages as issued (pinned both sides).
  const recordProof = applyRecordProofRenderedPatch(candidateRoot);
  // Every daily capture is then read through the one shared HTML5 interpretation (S3b).
  const sourceVisibleHtml = await applySourceVisibleHtmlLayer(candidateRoot, nodeModules === null ? undefined : { nodeModules });
  // The isolated pilot root's bounded anchor capture and cohort-only registry (G3, Option A).
  const pilotAnchorCapture = applyPilotAnchorCapturePatch(candidateRoot);
  if (exactTuple) {
    verifyExactTuple({ tuple: exactTuple, applicationRoot, implementationRoot: ROOT });
    const content = JSON.stringify(exactTuple, null, 2) + "\n";
    scanGeneratedContent("lib/local-maintenance-inputs.json", content);
    fs.writeFileSync(path.join(candidateRoot, "lib/local-maintenance-inputs.json"), content, { flag: "wx", mode: 0o600 });
    execFileSync("trestle", ["scan", path.join(candidateRoot, "lib/local-maintenance-inputs.json")], { stdio: "pipe" });
  }
  const outputManifest = verifier.buildRuntimePackageManifest(candidateRoot);
  fs.chmodSync(path.join(candidateRoot, MANIFEST), 0o600);
  fs.writeFileSync(path.join(candidateRoot, MANIFEST), JSON.stringify(outputManifest, null, 2) + "\n");
  for (const entry of outputManifest.files) fs.chmodSync(path.join(candidateRoot, entry.path), 0o400);
  fs.chmodSync(path.join(candidateRoot, MANIFEST), 0o400);
  const verified = verifier.verifyRuntimePackageIntegrity({ root: candidateRoot });
  if (verifier.verifyRuntimePackageIntegrity({ root: sourceRoot }).rootHash !== BASE_HASH) fail("SOURCE_CHANGED");
  const result = {
    schemaVersion: 1, type: "inactive-freshness-runtime-candidate", status: "INACTIVE",
    sourceRoot, candidateRoot, inputRootHash: input.rootHash, outputRootHash: verified.rootHash,
    inputFileCount: input.fileCount, outputFileCount: verified.fileCount,
    patchHash: hash(patchBytes), boundedPatchHash: hash(boundedPatchBytes), patchPinsHash: hash(pinBytes), verifierHash: VERIFIER_HASH,
    executablePatchHash: hash(executablePatchBytes),
    recordProofPatchHash: recordProof.patchHash, recordProofPinsHash: recordProof.pinsHash,
    pilotAnchorCapturePatchHash: pilotAnchorCapture.patchHash, pilotAnchorCapturePinsHash: pilotAnchorCapture.pinsHash,
    pilotCohortManifestHash: pilotAnchorCapture.libraryHash,
    sourceVisibleHtmlPinsHash: sourceVisibleHtml.pinsSha256, sourceVisibleHtmlParserClosure: sourceVisibleHtml.closureSha256, executableInputHashes: Object.fromEntries(Object.entries(executableBytes).map(([name, bytes]) => [name, executableInputDigest(bytes)])),
    installed: false, scheduled: false, paidExecution: false,
    ...(exactTuple ? { localMaintenanceTupleDigest: exactTuple.digest, sourceCommit: exactTuple.implementation.commit, applicationSnapshotCommit: exactTuple.application.commit } : {}),
    qualification: "SHARED_ADMISSION_RETENTION_ACCOUNTING_GATED_PUBLICATION_ADMITTED_INDEX_DISCOVERY_AND_INACTIVE_BOUNDED_PILOT_ENTRY; aggregate daily/monthly budgets, due scheduling, live acquisition and record-level source qualification remain unqualified",
    validationCommands: [
      "node tools/verify-syntax.mjs",
      // CC_REPO must name the app checkout that provides the release builder;
      // the governed entry tests skip themselves when it is absent.
      "CC_REPO=<app-checkout> node --test test/diagnostic-entry.test.mjs test/discovery-entry.test.mjs"
        + " test/full-admission-entry.test.mjs test/full-governed-entry.test.mjs"
        + " test/governed-release.test.mjs test/official-index-discovery.test.mjs"
        + " test/retention-inflight-accounting.test.mjs test/retention.test.mjs test/retention-health.test.mjs"
        + " test/startup-recovery.test.mjs test/run-capture.test.mjs test/runtime-package-manifest.test.mjs"
        + " test/secure-transport.test.mjs test/transport-cache.test.mjs",
    ],
    cutover: "Requires explicit installation authority, qualified normal path and exact candidate hash. Preserve installed package; select candidate through protected configuration only after authorization.",
    rollback: "Keep the pinned input package intact; reverse the authorized configuration selection. Never restore operational ledgers from this package.",
  };
  fs.writeFileSync(path.join(outputRoot, "candidate.json"), JSON.stringify(result, null, 2) + "\n", { flag: "wx" });
  fs.writeFileSync(path.join(outputRoot, "status.json"), JSON.stringify({ status: "INACTIVE", active: false }) + "\n");
  return result;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args.length !== 4 || args[0] !== "--source" || args[2] !== "--output") {
    throw new Error("Usage: prepare-freshness-runtime.mjs --source PINNED_PACKAGE --output NEW_DIRECTORY");
  }
  console.log(JSON.stringify(await prepareFreshnessRuntime({ source: args[1], output: args[3] }), null, 2));
}
