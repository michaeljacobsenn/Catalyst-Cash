import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  buildDisposableContract,
  buildDisposableSelector,
  canonicalHash,
  deriveDisposableManifest, reviewedSyntheticRecordBindings,
  sha256,
  verifyReviewedCandidate,
  writeDisposableSelector,
} from "../disposable-governed-tuple.mjs";
import { createExactTuple, exactTupleReference, verifyExactTuple } from "../freshness-exact-tuple.mjs";
import { verifyRuntime } from "../option-b-installation-contract.mjs";

const COMPLETE_431_LEDGER_HASH = "8e92a932c4e795b78884d17fd7dd6f99404d07cf1f020bc2d9f1ca5ff8794519";
const PRIOR_ROOT = "d0c8354fb7a991b9a787d44b4b906db0f30c8308f5738f6c10f3e2e7d05a7a32";
const FULL_PLIST_HASH = "3feced17b11e9a011ea9ed8400463b9fd938d27ebd527059ea7c1e9669a3d5fd";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const BASELINE_LEDGER = path.join(ROOT, "scripts/test-fixtures/approved-ledger-prefix-431.jsonl");

function fail(message) {
  throw new Error(`disposable r4 fixture: ${message}`);
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function writePrivate(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, content, { mode: 0o600 });
}

export function verifyComplete431Ledger(ledgerPath) {
  ledgerPath = fs.realpathSync(ledgerPath);
  const bytes = fs.readFileSync(ledgerPath);
  if (bytes.toString("utf8").trimEnd().split("\n").length !== 431) fail("COMPLETE_431_LEDGER_ROW_COUNT_MISMATCH");
  if (sha256(bytes) !== COMPLETE_431_LEDGER_HASH) fail("COMPLETE_431_LEDGER_HASH_MISMATCH");
  return ledgerPath;
}

export function verifyFixtureTuple({ applicationCommit, implementationCommit, candidateTuple, frozenApp, implementationRoot, candidateRoot }) {
  if (![applicationCommit, implementationCommit].every(commit => /^[a-f0-9]{40}$/.test(String(commit)))) fail("EXPECTED_COMMITS_REQUIRED");
  const expectedExactTuple = createExactTuple({ applicationRoot: frozenApp, implementationRoot, applicationCommit, implementationCommit });
  verifyExactTuple({ tuple: expectedExactTuple, applicationRoot: frozenApp, implementationRoot });
  if (canonicalHash(expectedExactTuple) !== canonicalHash(candidateTuple)) fail("CROSS_TUPLE_REFUSED");
  verifyExactTuple({ tuple: candidateTuple, applicationRoot: frozenApp, implementationRoot, runtimeRoot: candidateRoot });
  return Object.freeze({ applicationCommit, implementationCommit, digest: expectedExactTuple.digest, expectedExactTuple });
}

function rewriteExact(source, from, to, label) {
  if (!source.includes(from) || source.indexOf(from) !== source.lastIndexOf(from)) fail(`ambiguous ${label} rewrite`);
  return source.replace(from, to);
}

function matchedTransformation(source, expression, to, label) {
  const matches = source.match(expression) || [];
  if (matches.length !== 1) fail(`ambiguous ${label} constructor transformation`);
  return Object.freeze({ label, from: matches[0], to });
}

function applyApprovedTransformations(original, transformations, label) {
  return transformations.reduce((content, transformation) => rewriteExact(content, transformation.from, transformation.to,
    `${label}:${transformation.label}`), original);
}

function verifyApprovedGeneratedBytes({ original, generated, transformations, label }) {
  const expected = applyApprovedTransformations(original, transformations, label);
  if (generated !== expected) fail(`UNEXPLAINED_GENERATED_BYTES:${label}`);
  return Object.freeze(transformations.map(transformation => Object.freeze({ ...transformation })));
}

function contractConstructorTransformations(original, { rootHash, exactTuple, manifestDigest }) {
  const transformations = [
    matchedTransformation(original, /candidateRootHash: '[a-f0-9]{64}',/, `candidateRootHash: '${rootHash}',`, "candidateRootHash"),
  ];
  if (exactTuple) transformations.push(
    matchedTransformation(original, /pilotSnapshot: '[a-f0-9]{40}',/, `pilotSnapshot: '${exactTuple.application.commit}',`, "pilotSnapshot"),
    matchedTransformation(original, /acceptedCommit: '[a-f0-9]{40}',/, `acceptedCommit: '${exactTuple.implementation.commit}',`, "acceptedCommit"),
    matchedTransformation(original, /manifestDigest: '[a-f0-9]{64}',/, `manifestDigest: '${manifestDigest}',`, "manifestDigest"),
  );
  return transformations;
}

function selectorConstructorTransformations(original, { rootHash, manifestDigest, exactTuple }) {
  const transformations = [
    matchedTransformation(original, /export const QUALIFIED_CANDIDATE_ROOT = '[a-f0-9]{64}';/, `export const QUALIFIED_CANDIDATE_ROOT = '${rootHash}';`, "qualifiedCandidateRoot"),
    matchedTransformation(original, /export const QUALIFIED_MANIFEST_DIGEST = '[a-f0-9]{64}';/, `export const QUALIFIED_MANIFEST_DIGEST = '${manifestDigest}';`, "qualifiedManifestDigest"),
    Object.freeze({ label: "contractImport", from: "from './option-b-installation-contract.mjs';", to: "from './disposable-option-b-installation-contract.mjs';" }),
  ];
  if (exactTuple) transformations.push(
    Object.freeze({ label: "tupleVerifierImport", from: "#!/usr/bin/env node\n", to: "#!/usr/bin/env node\nimport { verifyExactTuple } from \"./freshness-exact-tuple.mjs\";\n" }),
    Object.freeze({ label: "dependencyClosure", from: "const dependencies = Object.fromEntries([", to: "const dependencies = Object.fromEntries(['scripts/disposable-option-b-installation-contract.mjs', 'scripts/disposable-option-b-protected-selection.mjs', 'scripts/freshness-maintenance-bridge.mjs', 'scripts/freshness-exact-tuple.mjs', " }),
    Object.freeze({ label: "stageTupleVerification", from: "  const app = verifyFrozenPilotApplication", to: `  verifyExactTuple({ tuple: manifest.localMaintenanceTuple, applicationRoot: frozenApp, implementationRoot: REPOSITORY, runtimeRoot: candidateRoot });\n  if (manifest.localMaintenanceTuple.digest !== "${exactTuple.digest}") fail("EXACT_TUPLE_PIN_MISMATCH");\n  const app = verifyFrozenPilotApplication` }),
    Object.freeze({ label: "verifyTupleVerification", from: "  return { ...doc, directory };", to: `  verifyExactTuple({ tuple: manifest.localMaintenanceTuple, applicationRoot: body.app.checkout, implementationRoot: REPOSITORY, runtimeRoot: candidateRoot });\n  if (manifest.localMaintenanceTuple.digest !== "${exactTuple.digest}") fail("EXACT_TUPLE_PIN_MISMATCH");\n  return { ...doc, directory };` }),
  );
  return transformations;
}

function expectedFixtureManifest(original, reviewed, exactTuple, ledgerPath, ledgerBytes) {
  const { manifestDigest: _ignored, ...body } = structuredClone(original);
  body.selectedRecords = reviewedSyntheticRecordBindings(original, exactTuple);
  body.applicationSnapshotCommit = exactTuple.application.commit;
  const overlayFiles = Object.fromEntries(Object.keys(body.applicationSnapshot.overlayFiles).map(name => {
    const entry = exactTuple.application.files[name];
    if (!entry) fail(`MANIFEST_OVERLAY_INPUT_OMITTED:${name}`);
    return [name, entry.sha256];
  }));
  body.applicationSnapshot = { baseCommit: body.applicationSnapshotCommit, overlayFiles,
    overlayDigest: canonicalHash({ baseCommit: body.applicationSnapshotCommit, overlayFiles }) };
  body.localMaintenanceTuple = exactTupleReference(exactTuple);
  body.inputs.executableWatcherPatchSha256 = reviewed.executablePatchHash;
  body.inputs.executableWatcherInputs = reviewed.executableWatcherInputs;
  body.accounting.ledgerPath = ledgerPath;
  body.accounting.baselineLedgerHash = sha256(ledgerBytes);
  return { ...body, manifestDigest: canonicalHash(body) };
}

function contractPinTransformations(manifestBytes) {
  const fixture = Buffer.from(manifestBytes).toString("base64");
  return Object.freeze([
    Object.freeze({ label: "fixtureManifest", from: "const expected = acceptedBytes(relative);", to: `const expected = relative === "catalog/option-b-pilot-manifest.json"
      ? Buffer.from("${fixture}", "base64") : acceptedBytes(relative);` }),
    Object.freeze({ label: "accountingLinkage", from: `['lib/acquisition-grant-ledger.mjs', ['admitBoundedWatcherStart', 'ACQUISITION_CEILING_REACHED',
    'ACQUISITION_PILOT_CEILING_REACHED', 'ACQUISITION_SOURCE_CEILING_REACHED']],`, to: `['lib/acquisition-grant-ledger.mjs', ['admitBoundedWatcherStart', 'ACQUISITION_CEILING_REACHED']],
  ['lib/a6-bounded-watcher-admission.mjs', ['admitBoundedWatcherStart', 'ACQUISITION_PILOT_CEILING_REACHED', 'ACQUISITION_SOURCE_CEILING_REACHED']],` }),
    Object.freeze({ label: "ledgerExtension", from: "from './acquisition-approved-extension.mjs';", to: "from './disposable-acquisition-approved-extension.mjs';" }),
    Object.freeze({ label: "packageCli", from: "scripts/option-b-installation-package.mjs", to: "scripts/disposable-option-b-installation-package.mjs" }),
  ]);
}

function requirePackageGenerated(original, generated) {
  const expected = original.replaceAll("./option-b-installation-contract.mjs", "./disposable-option-b-installation-contract.mjs")
    .replace("scripts/option-b-installation-package.mjs", "scripts/disposable-option-b-installation-package.mjs");
  if (generated !== expected) fail("UNEXPLAINED_GENERATED_BYTES:packageConstructor");
  return Object.freeze({ contractImport: "all canonical occurrences -> disposable", packageCli: "disposable" });
}

function requireA6Generated(original, generated) {
  const expected = rewriteExact(original, "./option-b-installation-contract.mjs", "./disposable-option-b-installation-contract.mjs", "a6 contract import");
  if (generated !== expected) fail("UNEXPLAINED_GENERATED_BYTES:a6Constructor");
  return Object.freeze({ contractImport: "disposable", canonicalRollbackReference: "retained" });
}

function buildDisposableFixturePackage(source) {
  const original = fs.readFileSync(source, "utf8");
  const content = original.replaceAll("./option-b-installation-contract.mjs", "./disposable-option-b-installation-contract.mjs")
    .replace("scripts/option-b-installation-package.mjs", "scripts/disposable-option-b-installation-package.mjs");
  if (content === original || content.includes("./option-b-installation-contract.mjs")) fail("incomplete package import closure");
  return Object.freeze({ content, originalHash: sha256(Buffer.from(original)), generatedHash: sha256(Buffer.from(content)),
    delta: Object.freeze({ contractImport: "disposable", packageCli: "disposable" }) });
}

function buildDisposableFixtureA6Producer(source) {
  const original = fs.readFileSync(source, "utf8");
  const content = original.replace("./option-b-installation-contract.mjs", "./disposable-option-b-installation-contract.mjs");
  if (content === original || !content.includes("scripts/option-b-installation-contract.mjs")) fail("A6 canonical rollback reference lost");
  return Object.freeze({ content, originalHash: sha256(Buffer.from(original)), generatedHash: sha256(Buffer.from(content)),
    delta: Object.freeze({ contractImport: "disposable", canonicalRollbackReference: "retained" }) });
}

function pinFixtureManifest(contract, manifestBytes) {
  const expected = "const expected = acceptedBytes(relative);";
  if (contract.content.split(expected).length !== 2) fail("ambiguous manifest dependency pin");
  const fixture = Buffer.from(manifestBytes).toString("base64");
  let content = contract.content.replace(expected, `const expected = relative === "catalog/option-b-pilot-manifest.json"
      ? Buffer.from("${fixture}", "base64") : acceptedBytes(relative);`);
  const staleLink = "['lib/acquisition-grant-ledger.mjs', ['admitBoundedWatcherStart', 'ACQUISITION_CEILING_REACHED',\n    'ACQUISITION_PILOT_CEILING_REACHED', 'ACQUISITION_SOURCE_CEILING_REACHED']],";
  const r4Link = "['lib/acquisition-grant-ledger.mjs', ['admitBoundedWatcherStart', 'ACQUISITION_CEILING_REACHED']],\n  ['lib/a6-bounded-watcher-admission.mjs', ['admitBoundedWatcherStart', 'ACQUISITION_PILOT_CEILING_REACHED', 'ACQUISITION_SOURCE_CEILING_REACHED']],";
  if (content.split(staleLink).length !== 2) fail("ambiguous r4 accounting linkage pin");
  content = content.replace(staleLink, r4Link);
  const canonicalExtension = "from './acquisition-approved-extension.mjs';";
  if (content.split(canonicalExtension).length !== 2) fail("ambiguous disposable ledger extension import");
  content = content.replace(canonicalExtension, "from './disposable-acquisition-approved-extension.mjs';");
  const canonicalCli = "scripts/option-b-installation-package.mjs";
  if (content.split(canonicalCli).length !== 2) fail("ambiguous disposable package CLI import");
  content = content.replace(canonicalCli, "scripts/disposable-option-b-installation-package.mjs");
  return Object.freeze({
    content,
    originalHash: contract.originalHash,
    generatedHash: sha256(Buffer.from(content)),
    fixtureManifestHash: sha256(manifestBytes),
    delta: Object.freeze({ ...contract.delta, fixtureManifest: "pinned-exact-bytes", accountingLinkage: "r4-runtime-modules", ledgerExtension: "disposable", packageCli: "disposable" }),
  });
}

export function verifyEmittedFixtureArtifacts({ repository, emitted }) {
  for (const [relative, artifact] of Object.entries(emitted)) {
    if (!artifact || typeof artifact !== "object" || !/^[a-f0-9]{64}$/.test(artifact.generatedHash)
      || !/^[a-f0-9]{64}$/.test(artifact.originalHash) || !artifact.delta || typeof artifact.delta !== "object") {
      fail(`GENERATED_ARTIFACT_RECORD_INVALID:${relative}`);
    }
    if (sha256(fs.readFileSync(path.join(repository, relative))) !== artifact.generatedHash) fail(`GENERATED_BYTES_MISMATCH:${relative}`);
  }
  return Object.freeze({ ...emitted });
}

function buildFixtureExtension(ledgerPath, ledgerBytes) {
  return [
    'import crypto from "node:crypto";',
    'import fs from "node:fs";',
    `export const APPROVED_ACQUISITION_LEDGER = ${JSON.stringify(ledgerPath)};`,
    'export const ORIGINAL_ACQUISITION_CEILINGS = Object.freeze({ requestStarts: 300, browserSeconds: 1800 });',
    `const FIXTURE_HASH = ${JSON.stringify(sha256(ledgerBytes))};`,
    'export function acquisitionCeilingsForLedger(ledgerPath) {',
    '  const canonical = fs.realpathSync(ledgerPath);',
    '  if (canonical !== APPROVED_ACQUISITION_LEDGER) return ORIGINAL_ACQUISITION_CEILINGS;',
    '  if (crypto.createHash("sha256").update(fs.readFileSync(canonical)).digest("hex") !== FIXTURE_HASH) throw new Error("disposable fixture ledger drift");',
    '  return Object.freeze({ requestStarts: 600, browserSeconds: 1800 });',
    '}',
    '',
  ].join("\n");
}

function fixtureTestSource(name) {
  const source = fs.readFileSync(path.join(ROOT, "scripts", name), "utf8");
  if (name !== "a6-offline-readiness-package.test.mjs") return source;
  const exactCases = source.indexOf("const hasFixtures =");
  const importsEnd = source.indexOf("const hash =");
  if (exactCases < 0 || importsEnd < 0) fail("missing exact A6 case boundary");
  return source.slice(0, importsEnd) + source.slice(exactCases);
}

function runFixtureSuite(fixture, name, expectedCases) {
  const testFile = path.join(fixture.repository, "scripts", `disposable-r4-${name}`);
  writePrivate(testFile, fixtureTestSource(name));
  const child = spawnSync(process.execPath, [path.join(ROOT, "node_modules/vitest/vitest.mjs"), "run", "--reporter=dot", testFile], {
    cwd: fixture.repository,
    encoding: "utf8",
    env: {
      ...process.env,
      OPTION_B_CANDIDATE_ROOT: fixture.candidateRoot,
      OPTION_B_PRIOR_RUNTIME: fixture.priorRuntime,
      OPTION_B_FROZEN_APP: fixture.frozenApp,
      OPTION_B_FULL_PLIST: fixture.fullPlist,
      OPTION_B_DISPOSABLE_LEDGER: fixture.ledgerPath,
      OPTION_B_RUN_R4_TEST_FIXTURE: "1",
    },
  });
  const output = `${child.stdout}${child.stderr}`;
  const plain = output.replace(new RegExp(String.fromCharCode(27) + "\\[[0-?]*[ -/]*[@-~]", "g"), "");
  if (child.error || child.status !== 0) fail(`${name} failed: ${output || child.error}`);
  if (!new RegExp(`Tests\\s+${expectedCases} passed`).test(plain) || /skipped/i.test(plain)) {
    fail(`${name} did not execute exactly ${expectedCases} cases without skips: ${plain}`);
  }
  return output;
}

function removeOwnedWorktree(gitRoot, directory) {
  if (fs.existsSync(directory)) execFileSync("git", ["worktree", "remove", "--force", directory], { cwd: gitRoot, stdio: "ignore" });
}

export async function createDisposableR4Fixture({ candidateRoot, implementationRoot, priorRuntime, fullPlist, applicationCommit, implementationCommit, injectSelectorConstructorDeviation = false } = {}) {
  if (![candidateRoot, implementationRoot, priorRuntime, fullPlist].every(value => typeof value === "string" && value)) {
    fail("explicit candidate, implementation repository, prior-runtime, and FULL fixture inputs are required");
  }
  candidateRoot = fs.realpathSync(candidateRoot);
  implementationRoot = fs.realpathSync(implementationRoot);
  priorRuntime = fs.realpathSync(priorRuntime);
  fullPlist = fs.realpathSync(fullPlist);
  const metadata = readJson(path.join(path.dirname(candidateRoot), "candidate.json"));
  const fullPlistBytes = fs.readFileSync(fullPlist);
  const exactTuple = readJson(path.join(candidateRoot, "lib/local-maintenance-inputs.json"));
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "disposable-r4-fixture-"));
  const frozenApp = path.join(root, "frozen-app");
  const repository = path.join(root, "implementation");
  let appWorktreeAdded = false;
  let implementationWorktreeAdded = false;
  try {
    execFileSync("git", ["worktree", "add", "--detach", frozenApp, applicationCommit], { cwd: implementationRoot, stdio: "ignore" });
    appWorktreeAdded = true;
    execFileSync("git", ["worktree", "add", "--detach", repository, implementationCommit], { cwd: implementationRoot, stdio: "ignore" });
    implementationWorktreeAdded = true;
    const identity = verifyFixtureTuple({ applicationCommit, implementationCommit, candidateTuple: exactTuple, frozenApp, implementationRoot: repository, candidateRoot });
    const prior = await verifyRuntime(priorRuntime, PRIOR_ROOT);
    if (sha256(fullPlistBytes) !== FULL_PLIST_HASH || metadata.sourceCommit !== identity.implementationCommit
      || metadata.applicationSnapshotCommit !== identity.applicationCommit || metadata.sourceRoot !== priorRuntime
      || metadata.inputRootHash !== prior.rootHash) fail("candidate, prior, or FULL fixture identity mismatch");
    const reviewed = await verifyReviewedCandidate({ candidateRoot, implementationRoot: repository, applicationRoot: frozenApp, exactTuple });
    if (reviewed.rootHash !== metadata.outputRootHash || reviewed.exactTuple.digest !== metadata.localMaintenanceTupleDigest) {
      fail("reviewed candidate identity mismatch");
    }
    fs.symlinkSync(path.join(ROOT, "node_modules"), path.join(repository, "node_modules"));
    const ledgerPath = verifyComplete431Ledger(BASELINE_LEDGER);
    const ledgerBytes = fs.readFileSync(ledgerPath);
    const originalManifestBytes = fs.readFileSync(path.join(repository, "catalog/option-b-pilot-manifest.json"));
    const originalManifest = JSON.parse(originalManifestBytes);
    const originalExtensionBytes = fs.readFileSync(path.join(repository, "scripts/acquisition-approved-extension.mjs"));
    const originalLedgerBytes = fs.readFileSync(path.join(repository, "scripts/acquisition-grant-ledger.mjs"));
    const derived = deriveDisposableManifest(originalManifest, reviewed);
    const manifest = expectedFixtureManifest(originalManifest, reviewed, exactTuple, ledgerPath, ledgerBytes);
    const { manifestDigest: _ignored, ...derivedBody } = structuredClone(derived);
    derivedBody.accounting.ledgerPath = ledgerPath;
    derivedBody.accounting.baselineLedgerHash = sha256(ledgerBytes);
    if (canonicalHash(manifest) !== canonicalHash({ ...derivedBody, manifestDigest: canonicalHash(derivedBody) })) {
      fail("UNEXPLAINED_GENERATED_BYTES:manifest");
    }
    const manifestBytes = Buffer.from(JSON.stringify(manifest, null, 2) + "\n");
    writePrivate(path.join(repository, "catalog/option-b-pilot-manifest.json"), manifestBytes);
    const extensionSource = buildFixtureExtension(ledgerPath, ledgerBytes);
    writePrivate(path.join(repository, "scripts/disposable-acquisition-approved-extension.mjs"), extensionSource);
    const ledgerSource = rewriteExact(
      originalLedgerBytes.toString("utf8"),
      'from "./acquisition-approved-extension.mjs"',
      'from "./disposable-acquisition-approved-extension.mjs"',
      "ledger import",
    );
    writePrivate(path.join(repository, "scripts/acquisition-grant-ledger.mjs"), ledgerSource);
    const contractSource = fs.readFileSync(path.join(repository, "scripts/option-b-installation-contract.mjs"), "utf8");
    const contract = buildDisposableContract({ source: path.join(repository, "scripts/option-b-installation-contract.mjs"),
      rootHash: reviewed.rootHash, exactTuple, manifestDigest: manifest.manifestDigest });
    const contractTransformations = contractConstructorTransformations(contractSource, {
      rootHash: reviewed.rootHash, exactTuple, manifestDigest: manifest.manifestDigest,
    });
    verifyApprovedGeneratedBytes({ original: contractSource, generated: contract.content, transformations: contractTransformations,
      label: "contractConstructor" });
    const pinnedContract = pinFixtureManifest(contract, manifestBytes);
    const contractPin = contractPinTransformations(manifestBytes);
    verifyApprovedGeneratedBytes({ original: contract.content, generated: pinnedContract.content, transformations: contractPin,
      label: "contractPin" });
    const contractPath = path.join(repository, "scripts/disposable-option-b-installation-contract.mjs");
    writePrivate(contractPath, pinnedContract.content);
    const packageSource = fs.readFileSync(path.join(repository, "scripts/option-b-installation-package.mjs"), "utf8");
    const packageFixture = buildDisposableFixturePackage(path.join(repository, "scripts/option-b-installation-package.mjs"));
    const packageTransformations = requirePackageGenerated(packageSource, packageFixture.content);
    const packagePath = path.join(repository, "scripts/disposable-option-b-installation-package.mjs");
    writePrivate(packagePath, packageFixture.content);
    const selectorSource = fs.readFileSync(path.join(repository, "scripts/option-b-protected-selection.mjs"), "utf8");
    const selector = buildDisposableSelector({ source: path.join(repository, "scripts/option-b-protected-selection.mjs"),
      rootHash: reviewed.rootHash, manifestDigest: manifest.manifestDigest, exactTuple });
    const selectorTransformations = selectorConstructorTransformations(selectorSource, {
      rootHash: reviewed.rootHash, manifestDigest: manifest.manifestDigest, exactTuple,
    });
    const selectorForVerification = injectSelectorConstructorDeviation ? { ...selector, content: selector.content + "\n" } : selector;
    verifyApprovedGeneratedBytes({ original: selectorSource, generated: selectorForVerification.content, transformations: selectorTransformations,
      label: "selectorConstructor" });
    const selectorPath = path.join(repository, "scripts/disposable-option-b-protected-selection.mjs");
    writeDisposableSelector({ target: selectorPath, selector: selectorForVerification });
    const a6Source = fs.readFileSync(path.join(repository, "scripts/a6-offline-readiness-package.mjs"), "utf8");
    const a6 = buildDisposableFixtureA6Producer(path.join(repository, "scripts/a6-offline-readiness-package.mjs"));
    const a6Transformations = requireA6Generated(a6Source, a6.content);
    const a6Path = path.join(repository, "scripts/disposable-a6-offline-readiness-package.mjs");
    writePrivate(a6Path, a6.content);
    const emitted = Object.freeze({
      "catalog/option-b-pilot-manifest.json": Object.freeze({ originalHash: sha256(originalManifestBytes), generatedHash: sha256(manifestBytes),
        delta: Object.freeze({ applicationSnapshotCommit: exactTuple.application.commit, applicationOverlayFiles: Object.keys(manifest.applicationSnapshot.overlayFiles).sort(), localMaintenanceTuple: exactTuple.digest, executableWatcherPatch: reviewed.executablePatchHash, executableWatcherInputs: "reviewed", ledgerPath: "disposable", baselineLedgerHash: COMPLETE_431_LEDGER_HASH }) }),
      "scripts/disposable-acquisition-approved-extension.mjs": Object.freeze({ originalHash: sha256(originalExtensionBytes), generatedHash: sha256(Buffer.from(extensionSource)),
        delta: Object.freeze({ ledgerPath: "disposable", fixtureLedgerHash: COMPLETE_431_LEDGER_HASH, requestStarts: [300, 600] }) }),
      "scripts/acquisition-grant-ledger.mjs": Object.freeze({ originalHash: sha256(originalLedgerBytes), generatedHash: sha256(Buffer.from(ledgerSource)),
        delta: Object.freeze({ ledgerExtensionImport: "disposable" }) }),
      "scripts/disposable-option-b-installation-contract.mjs": Object.freeze({ originalHash: pinnedContract.originalHash, generatedHash: pinnedContract.generatedHash, delta: Object.freeze({ ...pinnedContract.delta, transformations: [...contractTransformations, ...contractPin] }) }),
      "scripts/disposable-option-b-installation-package.mjs": Object.freeze({ originalHash: packageFixture.originalHash, generatedHash: packageFixture.generatedHash, delta: packageTransformations }),
      "scripts/disposable-option-b-protected-selection.mjs": Object.freeze({ originalHash: selector.originalHash, generatedHash: selector.generatedHash, delta: Object.freeze({ ...selector.delta, transformations: selectorTransformations }) }),
      "scripts/disposable-a6-offline-readiness-package.mjs": Object.freeze({ originalHash: a6.originalHash, generatedHash: a6.generatedHash, delta: a6Transformations }),
    });
    verifyEmittedFixtureArtifacts({ repository, emitted });
    return Object.freeze({
      root, repository, candidateRoot, priorRuntime, frozenApp, fullPlist, ledgerPath, manifest, manifestBytes,
      exactTuple, identity, reviewed, contract: pinnedContract, selector, emitted, imports: Object.freeze({
        contract: pathToFileURL(contractPath).href, package: pathToFileURL(packagePath).href, a6: pathToFileURL(a6Path).href,
      }),
      verifyEmitted() { return verifyEmittedFixtureArtifacts({ repository, emitted }); },
      runInstallationCases() { return runFixtureSuite(this, "option-b-installation-package.test.mjs", 22); },
      runA6Cases() { return runFixtureSuite(this, "a6-offline-readiness-package.test.mjs", 4); },
      cleanup() { removeOwnedWorktree(implementationRoot, repository); removeOwnedWorktree(implementationRoot, frozenApp); fs.rmSync(root, { recursive: true, force: true }); },
    });
  } catch (error) {
    if (implementationWorktreeAdded) removeOwnedWorktree(implementationRoot, repository);
    if (appWorktreeAdded) removeOwnedWorktree(implementationRoot, frozenApp);
    fs.rmSync(root, { recursive: true, force: true });
    throw error;
  }
}
