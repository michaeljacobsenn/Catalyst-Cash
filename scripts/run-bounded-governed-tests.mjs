#!/usr/bin/env node
// Offline qualification for one sealed candidate tuple; canonical production pins stay unchanged.
import fs from "node:fs";
import { createHash } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isQualifiedHistoricalManifest } from "./test-helpers/historical-pilot-admission.mjs";
import { createExactTuple, verifyExactLauncher, linkExistingTestDependencies } from "./freshness-exact-tuple.mjs";


const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FULL_PLIST_HASH = "3feced17b11e9a011ea9ed8400463b9fd938d27ebd527059ea7c1e9669a3d5fd";
const LEDGER_PREFIX_HASH = "7595f1ca65b4f5dbbc4b2576e4810d4e0146f2b634264f5e70f1471efcf87525";
const LEDGER_BASELINE_HASH = "8e92a932c4e795b78884d17fd7dd6f99404d07cf1f020bc2d9f1ca5ff8794519";
// The two-record successor manifest's baseline: the approved ledger at 453 starts (after Stage A).
const SUCCESSOR_LEDGER_BASELINE_HASH = "3600cc290dba6567dfcb4d2eec27c7c2366201f3279eed7dbaa5f849b7683134";
const CANONICAL_CANDIDATE_ROOT = "/private/var/folders/nd/tmqtrvx55mzcf7qdk9th9q100000gn/T/opencode/option-b-runtime-20260917-corrected/runtime";
const CANONICAL_PRIOR_RUNTIME = "/Users/michaeljacobsen/.codex/automations/catalyst-cash-catalog-refresh/source-watcher-v19";
const CANONICAL_CONTRACT_COMMIT = "0bac3b8bdcc3418fae68d577be6f82af00a38914";
const CANONICAL_SELECTOR_ROOT = "87da665dec699110a3f417ff30f8aa65f5dc623a8203e20723781237ea9ceb35";
const NODE_TESTS = [
  "scripts/bounded-entry.test.mjs",
  "scripts/bounded-executable.test.mjs",
  "scripts/bounded-native-intake.test.mjs",
  "scripts/bounded-offline-role.test.mjs",
  "scripts/bounded-selection.test.mjs",
];

function requiredDirectory(name, fallback) {
  const value = process.env[name] || fallback;
  if (!value || !fs.existsSync(value) || !fs.statSync(value).isDirectory()) {
    throw new Error(`missing governed test input: ${name}`);
  }
  return fs.realpathSync(value);
}

function requiredFile(name) {
  const value = process.env[name];
  if (!value || !fs.existsSync(value) || !fs.statSync(value).isFile()) {
    throw new Error(`missing governed test input: ${name}`);
  }
  return fs.realpathSync(value);
}

function run(label, executable, args, env, cwd = ROOT) {
  const child = spawnSync(executable, args, { cwd, env, stdio: "inherit" });
  if (child.error) throw child.error;
  if (child.status !== 0) throw new Error(`${label} failed with exit ${child.status}`);
}

async function expectRefusal(action, pattern, label) {
  try {
    await action();
  } catch (error) {
    if (pattern.test(String(error))) return;
    throw error;
  }
  throw new Error(`disposable governed tuple: ${label} unexpectedly succeeded`);
}

async function proveReviewedRuntimeInputRefusal({ candidateRoot, implementationRoot, applicationRoot, exactTuple, runtimeFile, temporary, verifyReviewedCandidate }) {
  const directory = path.join(temporary, `self-integritied-${path.basename(runtimeFile, ".mjs")}`);
  fs.cpSync(path.dirname(candidateRoot), directory, { recursive: true });
  const root = path.join(directory, "runtime");
  const target = path.join(root, runtimeFile);
  fs.chmodSync(target, 0o600);
  fs.appendFileSync(target, "\n// disposable governed provenance tamper\n");
  const verifierBytes = fs.readFileSync(path.join(root, "lib/runtime-package-integrity.mjs"));
  const verifier = await import(`data:text/javascript;base64,${verifierBytes.toString("base64")}`);
  const manifest = verifier.buildRuntimePackageManifest(root);
  const manifestPath = path.join(root, "runtime-package-manifest-v19.1.json");
  fs.chmodSync(manifestPath, 0o600);
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
  for (const entry of manifest.files) fs.chmodSync(path.join(root, entry.path), 0o400);
  fs.chmodSync(manifestPath, 0o400);
  const metadataPath = path.join(directory, "candidate.json");
  const metadata = JSON.parse(fs.readFileSync(metadataPath, "utf8"));
  metadata.candidateRoot = root;
  metadata.outputRootHash = verifier.verifyRuntimePackageIntegrity({ root }).rootHash;
  fs.writeFileSync(metadataPath, JSON.stringify(metadata, null, 2) + "\n");
  await expectRefusal(
    () => verifyReviewedCandidate({ candidateRoot: root, implementationRoot, applicationRoot, exactTuple }),
    new RegExp(`reviewed executable runtime input mismatch: ${runtimeFile.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`),
    `${runtimeFile} must not be self-integritied independently of reviewed source`,
  );
}

const exactSnapshot = process.env.OPTION_B_EXACT_APPLICATION_COMMIT || null;
const sourceCommit = process.env.OPTION_B_EXACT_SOURCE_COMMIT || null;
const provenanceOnly = process.argv.includes("--provenance-only");
if (Boolean(exactSnapshot) !== Boolean(sourceCommit)) throw new Error("both exact commit inputs are required");
if (provenanceOnly && exactSnapshot) throw new Error("provenance-only mode accepts a current inactive candidate only");
// Bind the actual executing checkout, including the canonical selector closure,
// before importing generators or creating worktrees/candidates/output directories.
const launcherBinding = sourceCommit ? verifyExactLauncher(ROOT, sourceCommit) : null;
let candidateRoot = exactSnapshot ? null : requiredDirectory("OPTION_B_CANDIDATE_ROOT");
if (provenanceOnly) {
  const { verifyReviewedCandidate } = await import("./disposable-governed-tuple.mjs");
  const temporary = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "bounded-governed-provenance-")));
  try {
    const tuple = await verifyReviewedCandidate({ candidateRoot, implementationRoot: ROOT });
    for (const runtimeFile of ["lib/a6-bounded-watcher-admission.mjs", "lib/a6-capture-standing-policy.mjs"]) {
      await proveReviewedRuntimeInputRefusal({ candidateRoot, implementationRoot: ROOT, runtimeFile, temporary, verifyReviewedCandidate });
    }
    console.log(JSON.stringify({ status: "REVIEWED_RUNTIME_PROVENANCE_REFUSALS_VERIFIED", rootHash: tuple.rootHash,
      refusedRuntimeInputs: ["lib/a6-bounded-watcher-admission.mjs", "lib/a6-capture-standing-policy.mjs"] }));
  } finally {
    fs.rmSync(temporary, { recursive: true, force: true });
  }
  process.exit(0);
}
const priorRuntime = requiredDirectory("OPTION_B_PRIOR_RUNTIME");
const canonicalCandidateRoot = exactSnapshot ? null : requiredDirectory("OPTION_B_CANONICAL_CANDIDATE_ROOT", CANONICAL_CANDIDATE_ROOT);
const canonicalPriorRuntime = exactSnapshot ? priorRuntime : requiredDirectory("OPTION_B_CANONICAL_PRIOR_RUNTIME", CANONICAL_PRIOR_RUNTIME);
const manifestPath = requiredFile("OPTION_B_MANIFEST");
const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
const historicalManifest = isQualifiedHistoricalManifest(manifest);
if (!historicalManifest) throw new Error("no authenticated historical600 fixture for this manifest; current/schema3 authority cannot use predecessor injection");
const snapshot = exactSnapshot || manifest.applicationSnapshotCommit;
if (sourceCommit && !/^[a-f0-9]{40}$/.test(sourceCommit)) throw new Error("invalid exact source commit");
if (!/^[a-f0-9]{40}$/.test(snapshot)) throw new Error("invalid governed application snapshot commit");
execFileSync("git", ["cat-file", "-e", `${snapshot}^{commit}`], { cwd: ROOT, stdio: "ignore" });
const fullPlist = path.join(ROOT, "scripts/test-fixtures/qualified-full.plist");
const prefix429 = path.join(ROOT, "scripts/test-fixtures/approved-ledger-prefix-429.jsonl");
const baseline431 = path.join(ROOT, "scripts/test-fixtures/approved-ledger-prefix-431.jsonl");
if (sha256(fs.readFileSync(fullPlist)) !== FULL_PLIST_HASH) throw new Error("qualified FULL fixture hash mismatch");
if (sha256(fs.readFileSync(prefix429)) !== LEDGER_PREFIX_HASH) throw new Error("disposable 429-prefix hash mismatch");
if (sha256(fs.readFileSync(baseline431)) !== LEDGER_BASELINE_HASH) throw new Error("disposable 431-baseline hash mismatch");
const baseline453 = path.join(ROOT, "scripts/test-fixtures/approved-ledger-prefix-453.jsonl");
if (sha256(fs.readFileSync(baseline453)) !== SUCCESSOR_LEDGER_BASELINE_HASH) throw new Error("disposable 453-baseline hash mismatch");
// The disposable ledger opens at the supplied manifest's own baseline, pinned by its hash: the historical manifest's
// 431, or the successor two-record manifest's 453. Any other baseline has no qualified fixture.
const disposableLedger = manifest.accounting?.baselineStarts === 431 && manifest.accounting.baselineLedgerHash === LEDGER_BASELINE_HASH ? baseline431
  : manifest.accounting?.baselineStarts === 453 && manifest.accounting.baselineLedgerHash === SUCCESSOR_LEDGER_BASELINE_HASH ? baseline453
    : null;
if (disposableLedger === null) throw new Error("no qualified disposable ledger for the manifest's baseline");
const originalManifestName = path.relative(ROOT, manifestPath).split(path.sep).join("/");
if (!/^catalog\/option-b-pilot-manifest(-[a-z0-9-]+)?\.json$/.test(originalManifestName)) throw new Error("the supplied manifest is not a checkout pilot manifest");
if (process.argv.includes("--preflight-only")) {
  if (!launcherBinding) throw new Error("exact commits required for launcher preflight");
  console.log(JSON.stringify({ status: "EXACT_LAUNCHER_VERIFIED", sourceCommit, applicationSnapshotCommit: snapshot, inputDigest: launcherBinding.digest, dependentArtifactsCreated: false }));
  process.exit(0);
}
// Generator reconstruction is unnecessary for a read-only exact preflight.
// Keep it after every existing manifest/fixture prerequisite and the preflight exit.
const { buildDisposableContract, buildDisposableSelector, canonicalHash, deriveDisposableManifest, verifyReviewedCandidate, writeDisposableSelector } = await import("./disposable-governed-tuple.mjs");
const { scanGeneratedContent: scanGenerated } = await import("./scan-generated-content.mjs");
const retainedOutput = process.env.OPTION_B_QUALIFICATION_OUTPUT;
if (retainedOutput && fs.existsSync(retainedOutput)) throw new Error("qualification output must be new");
if (retainedOutput) fs.mkdirSync(retainedOutput, { mode: 0o700 });
const temporary = fs.realpathSync(retainedOutput || fs.mkdtempSync(path.join(os.tmpdir(), "bounded-governed-")));
let exactTuple = null;
const frozenApp = path.join(temporary, "frozen-app");
const implementation = path.join(temporary, "implementation");
const canonicalApp = path.join(temporary, "canonical-app");
const worktrees = [];

try {
  const checkouts = [[frozenApp, snapshot], [implementation, sourceCommit || snapshot], ...(!exactSnapshot ? [[canonicalApp, CANONICAL_CONTRACT_COMMIT]] : [])];
  for (const [checkout, commit] of checkouts) {
    execFileSync("git", ["worktree", "add", "--detach", checkout, commit], { cwd: ROOT, stdio: "inherit" });
    worktrees.push(checkout);
  }
  if (!exactSnapshot) fs.symlinkSync(path.join(ROOT, "node_modules"), path.join(canonicalApp, "node_modules"), "dir");
  // Tooling evolves in this disposable checkout; frozen application bytes remain separate.
  if (!exactSnapshot) fs.cpSync(path.join(ROOT, "scripts"), path.join(implementation, "scripts"), { recursive: true, force: true });
  else {
    exactTuple = createExactTuple({ applicationRoot: frozenApp, implementationRoot: implementation, applicationCommit: snapshot, implementationCommit: sourceCommit });
    const builder = await import(pathToFileURL(path.join(implementation, "scripts/prepare-freshness-runtime.mjs")).href);
    verifyExactLauncher(ROOT, sourceCommit);
    // The implementation checkout has no dependencies until they are linked below; the parser
    // closure is copied from this launcher's lockfile install and checked file by file.
    const prepared = await builder.prepareFreshnessRuntime({ source: priorRuntime, output: path.join(temporary, "candidate"), exactTuple,
      applicationRoot: frozenApp, nodeModules: path.join(ROOT, "node_modules") });
    candidateRoot = prepared.candidateRoot;
    linkExistingTestDependencies(ROOT, implementation);
    linkExistingTestDependencies(ROOT, frozenApp);
    run("candidate post-write scan", "trestle", ["scan", path.dirname(candidateRoot)], process.env);
  }

  const canonicalSelector = await import(pathToFileURL(path.join(ROOT, "scripts/option-b-protected-selection.mjs")).href);
  if (canonicalSelector.QUALIFIED_CANDIDATE_ROOT !== CANONICAL_SELECTOR_ROOT) {
    throw new Error("canonical production selector pin changed");
  }
  await expectRefusal(() => canonicalSelector.stageExecutableSelection({
    output: path.join(temporary, "canonical-rejection"), candidateRoot, manifestFile: manifestPath,
    frozenApp, priorRuntime, fullPlist,
  }), /UNQUALIFIED_CANDIDATE_ROOT/, "canonical selector must reject the new tuple");

  const reviewedImplementation = exactSnapshot ? implementation : ROOT;
  const tuple = await verifyReviewedCandidate({ candidateRoot, implementationRoot: reviewedImplementation, applicationRoot: frozenApp, exactTuple });
  for (const runtimeFile of ["lib/a6-bounded-watcher-admission.mjs", "lib/a6-capture-standing-policy.mjs"]) {
    await proveReviewedRuntimeInputRefusal({ candidateRoot, implementationRoot: reviewedImplementation, applicationRoot: frozenApp, exactTuple, runtimeFile, temporary, verifyReviewedCandidate });
  }
  const disposableManifest = deriveDisposableManifest(manifest, tuple, exactSnapshot ? { ledgerPath: fs.realpathSync(disposableLedger) } : {});
  const disposableManifestPath = path.join(temporary, "disposable-option-b-pilot-manifest.json");
  const manifestBytes = JSON.stringify(disposableManifest, null, 2) + "\n";
  scanGenerated("catalog/disposable-option-b-pilot-manifest.json", manifestBytes);
  fs.writeFileSync(disposableManifestPath, manifestBytes, { mode: 0o600 });

  const contractPath = path.join(implementation, "scripts/disposable-option-b-installation-contract.mjs");
  const contract = buildDisposableContract({
    source: path.join(implementation, "scripts/option-b-installation-contract.mjs"),
    rootHash: tuple.rootHash, exactTuple, manifestDigest: disposableManifest.manifestDigest,
  });
  scanGenerated("scripts/disposable-option-b-installation-contract.mjs", contract.content);
  writeDisposableSelector({ target: contractPath, selector: contract });
  const selectorPath = path.join(implementation, "scripts/disposable-option-b-protected-selection.mjs");
  const selector = buildDisposableSelector({
    source: path.join(implementation, "scripts/option-b-protected-selection.mjs"),
    rootHash: tuple.rootHash,
    manifestDigest: disposableManifest.manifestDigest, exactTuple,
  });
  scanGenerated("scripts/disposable-option-b-protected-selection.mjs", selector.content);
  writeDisposableSelector({ target: selectorPath, selector });

  const badManifest = structuredClone(disposableManifest);
  badManifest.inputs.executableWatcherInputs["shared/catalogSigningKeys.js"] = "0".repeat(64);
  const { manifestDigest: _ignored, ...badBody } = badManifest;
  badManifest.manifestDigest = canonicalHash(badBody);
  const badManifestPath = path.join(temporary, "self-consistent-unpinned-manifest.json");
  const badManifestBytes = JSON.stringify(badManifest, null, 2) + "\n";
  scanGenerated("catalog/self-consistent-unpinned-manifest.json", badManifestBytes);
  fs.writeFileSync(badManifestPath, badManifestBytes, { mode: 0o600 });
  const mismatchSelectorPath = path.join(implementation, "scripts/disposable-mismatch-selector.mjs");
  const mismatchSelector = buildDisposableSelector({
    source: path.join(implementation, "scripts/option-b-protected-selection.mjs"),
    rootHash: tuple.rootHash,
    manifestDigest: badManifest.manifestDigest, exactTuple,
  });
  scanGenerated("scripts/disposable-mismatch-selector.mjs", mismatchSelector.content);
  writeDisposableSelector({ target: mismatchSelectorPath, selector: mismatchSelector });
  const mismatchSelectorApi = await import(pathToFileURL(mismatchSelectorPath).href);
  await expectRefusal(() => mismatchSelectorApi.stageExecutableSelection({
    output: path.join(temporary, "mismatch-stage"), candidateRoot, manifestFile: badManifestPath,
    frozenApp, priorRuntime, fullPlist,
  }), /EXECUTABLE_INPUT_MISMATCH/, "self-consistent unpinned input map");

  run("generated tuple post-write scan", "trestle", ["scan", temporary], process.env);
  console.log(JSON.stringify({ disposableTuple: {
    exactTupleDigest: exactTuple?.digest, applicationSnapshotCommit: snapshot, sourceCommit, candidateRoot, frozenApp, implementation,
    candidateRootHash: tuple.rootHash,
    executablePatchHash: tuple.executablePatchHash,
    contract: { originalHash: contract.originalHash, generatedHash: contract.generatedHash, delta: contract.delta },
    manifestOriginalHash: sha256(fs.readFileSync(manifestPath)),
    manifestGeneratedHash: sha256(Buffer.from(manifestBytes)),
    selector: { originalHash: selector.originalHash, generatedHash: selector.generatedHash, delta: selector.delta },
    fixtures: { prefix429: LEDGER_PREFIX_HASH, baseline431: LEDGER_BASELINE_HASH, disposableLedgerSha256: sha256(fs.readFileSync(disposableLedger)) },
  } }));

  if (!exactSnapshot) run("canonical installation artifact qualification", process.execPath, [
    path.join(ROOT, "node_modules/vitest/vitest.mjs"), "run", "--reporter=dot",
    "scripts/option-b-installation-package.test.mjs",
  ], {
    ...process.env,
    OPTION_B_CANDIDATE_ROOT: canonicalCandidateRoot,
    CC_WATCHER_RUNTIME: canonicalCandidateRoot,
    OPTION_B_PRIOR_RUNTIME: canonicalPriorRuntime,
    OPTION_B_DISPOSABLE_LEDGER: baseline431,
  }, canonicalApp);

  const tupleEnv = {
    ...process.env,
    CC_WATCHER_RUNTIME: candidateRoot,
    OPTION_B_CANDIDATE_ROOT: candidateRoot,
    OPTION_B_PRIOR_RUNTIME: canonicalPriorRuntime,
    OPTION_B_MANIFEST: disposableManifestPath,
    OPTION_B_FROZEN_APP: frozenApp,
    OPTION_B_FULL_PLIST: fullPlist,
    OPTION_B_SELECTION_MODULE: pathToFileURL(selectorPath).href,
    OPTION_B_DISPOSABLE_LEDGER: disposableLedger,
    // The supplied manifest's name in the checkout, from which the connected tests re-derive the disposable manifest.
    OPTION_B_ORIGINAL_MANIFEST: originalManifestName,
  };
  // Current recorded1250 policy uses its real resolver and explicit fixture time,
  // including expiry/rollback refusal; no historical grant resolver is injected.
  run("current production grant/reservation policy (real resolver; explicit fixture clock)", process.execPath, [
    path.join(ROOT, "node_modules/vitest/vitest.mjs"), "run", "--reporter=dot",
    "scripts/catalog-refresh-grant-policy.test.mjs", "scripts/acquisition-freshness-reservation.test.mjs",
    "scripts/current-bounded-grant.test.mjs", "scripts/historical-pilot-inventory.test.mjs",
  ], tupleEnv, exactSnapshot ? implementation : ROOT);
  // The canonical431/453 manifests are historical600 fixtures. This separate lane
  // regresses that predecessor with a confined constructor injection; its results
  // do not qualify the current production grant or any live acquisition authority.
  const historicalArgs = historicalManifest ? ["--experimental-test-module-mocks", "--import",
    path.join(exactSnapshot ? implementation : ROOT, "scripts/test-helpers/historical-pilot-preload.mjs")] : [];
  if (historicalManifest) tupleEnv.OPTION_B_HISTORICAL_REVIEWED_RUNTIME_ROOT_HASH = tuple.rootHash;
  if (exactSnapshot) {
    tupleEnv.OPTION_B_EXACT_TUPLE = "true";
    // The paired A/B connected proof needs this harness's exact pins; it is not a governed default test.
    const exactTests = ["scripts/freshness-exact-tuple-entry.node-test.mjs", "scripts/bounded-paired-entry.node-test.mjs",
      "scripts/freshness-pilot-environment-entry.node-test.mjs", "scripts/freshness-pilot-g3-connected.node-test.mjs",
      "scripts/a6-standing-policy-cli.node-test.mjs", "scripts/historical-pilot-authority.node-test.mjs", ...NODE_TESTS];
    run("historical600 grant and pinned339 catalog regression against exact committed tuple (injected predecessor)", process.execPath, [...historicalArgs, "--test", "--test-concurrency=1", ...exactTests], tupleEnv, implementation);
  } else run("historical600 disposable regression (injected predecessor)", process.execPath, [...historicalArgs, "--test", ...NODE_TESTS], tupleEnv);
  run("disposable pilot and authority suite", process.execPath, [
    path.join(ROOT, "node_modules/vitest/vitest.mjs"), "run", "--reporter=dot",
    "scripts/a6-authority-issuance.test.mjs",
    "scripts/option-b-pilot-package.test.mjs",
    "worker/src/routes/catalogControlA6Authority.test.js",
  ], tupleEnv, exactSnapshot ? implementation : ROOT);
} finally {
  for (const checkout of retainedOutput ? [] : worktrees.reverse()) {
    execFileSync("git", ["worktree", "remove", "--force", checkout], { cwd: ROOT, stdio: "inherit" });
  }
  if (!retainedOutput) fs.rmSync(temporary, { recursive: true, force: true });
}
