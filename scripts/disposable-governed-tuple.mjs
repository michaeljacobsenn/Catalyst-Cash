import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { verifyExactTuple, exactTupleReference } from "./freshness-exact-tuple.mjs";
import { a6PilotScope, a6PilotScopeNameForRecords } from "../shared/a6PilotScopes.js";
import { pilotInventoryContract } from "../shared/a6PilotInventory.js";
import { current341TestDerivativeBinding } from "./test-helpers/current341-test-derivative.mjs";

const RUNTIME_VERIFIER_HASH = "7332985025c7a528a2c1aa70cdc4927f10a7eabab61560818039c04f4e9e97bd";
const CANONICAL_SELECTOR_ROOT = "87da665dec699110a3f417ff30f8aa65f5dc623a8203e20723781237ea9ceb35";
export const EXECUTABLE_INPUTS = Object.freeze({
  "lib/bounded-campaign.mjs": "scripts/runtime-patches/bounded-executable/campaign.mjs",
  "lib/bounded-pilot-authorization.mjs": "scripts/runtime-patches/bounded-executable/authorization.mjs",
  "lib/a6-authority-revocation-floor.mjs": "scripts/runtime-patches/bounded-executable/revocation-floor.mjs",
  "lib/catalog-envelope-signature.mjs": "shared/catalogEnvelopeSignature.js",
  "lib/catalog-signing-keys.mjs": "shared/catalogSigningKeys.js",
  "lib/acquisition-grant-ledger.mjs": "scripts/acquisition-grant-ledger.mjs",
  "lib/acquisition-approved-extension.mjs": "scripts/acquisition-approved-extension.mjs",
  "lib/catalog-refresh-grant-policy.mjs": "scripts/catalog-refresh-grant-policy.mjs",
  "lib/a6-pilot-allocation.mjs": "shared/a6PilotAllocation.js",
  "lib/a6-freshness-capacity.mjs": "shared/a6FreshnessCapacity.js",
  "lib/acquisition-freshness-reservation.mjs": "scripts/acquisition-freshness-reservation.mjs",
  "lib/a6-pilot-scopes.mjs": "shared/a6PilotScopes.js",
  "lib/a6-pilot-inventory.mjs": "shared/a6PilotInventory.js",
  "lib/rewards-record-inventory-contracts.mjs": "shared/rewardsRecordInventoryContracts.js",
  "lib/a6-bounded-watcher-admission.mjs": "scripts/a6-bounded-watcher-admission.mjs",
  "lib/a6-capture-standing-policy.mjs": "shared/a6CaptureStandingPolicy.js",
  "test/fixtures/bounded-offline-network.mjs": "scripts/runtime-patches/bounded-executable/offline-network.mjs",
});

export function sha256(bytes) {
  return crypto.createHash("sha256").update(bytes).digest("hex");
}

export function executableInputSourceBytes(runtimeFile, sourceBytes) {
  if (!Object.hasOwn(EXECUTABLE_INPUTS, runtimeFile)) fail(`unknown executable runtime input: ${runtimeFile}`);
  if (["lib/acquisition-grant-ledger.mjs", "lib/a6-bounded-watcher-admission.mjs"].includes(runtimeFile)) {
    return Buffer.from(sourceBytes.toString("utf8").replace("../shared/a6PilotAllocation.js", "./a6-pilot-allocation.mjs")
      .replace("../shared/a6PilotScopes.js", "./a6-pilot-scopes.mjs"));
  }
  if (runtimeFile === "lib/acquisition-freshness-reservation.mjs") {
    return Buffer.from(sourceBytes.toString("utf8").replace("../shared/a6FreshnessCapacity.js", "./a6-freshness-capacity.mjs")
      .replace("../shared/a6PilotScopes.js", "./a6-pilot-scopes.mjs"));
  }
  if (runtimeFile === "lib/a6-pilot-allocation.mjs") {
    return Buffer.from(sourceBytes.toString("utf8").replace("./a6PilotScopes.js", "./a6-pilot-scopes.mjs")
      .replace("./a6FreshnessCapacity.js", "./a6-freshness-capacity.mjs"));
  }
  if (runtimeFile === "lib/a6-pilot-inventory.mjs") {
    return Buffer.from(sourceBytes.toString("utf8").replace("./a6PilotScopes.js", "./a6-pilot-scopes.mjs")
      .replace("./rewardsRecordInventoryContracts.js", "./rewards-record-inventory-contracts.mjs"));
  }
  return sourceBytes;
}

export function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

export function canonicalHash(value) {
  return sha256(Buffer.from(canonicalJson(value)));
}

function fail(message) {
  throw new Error(`disposable governed tuple: ${message}`);
}

function executableInputHash(value) {
  if (typeof value === "string" && /^[a-f0-9]{64}$/.test(value)) return value;
  if (!value || typeof value !== "object" || Array.isArray(value)
    || JSON.stringify(Object.keys(value).sort()) !== JSON.stringify(["algorithm", "digest", "encoding"])
    || value.algorithm !== "sha256" || value.encoding !== "hex"
    || !/^[a-f0-9]{64}$/.test(String(value.digest || ""))) return null;
  return value.digest;
}

export async function verifyReviewedCandidate({ candidateRoot, implementationRoot, applicationRoot = null, exactTuple = null }) {
  const metadataPath = path.join(path.dirname(candidateRoot), "candidate.json");
  const metadata = JSON.parse(fs.readFileSync(metadataPath, "utf8"));
  const verifierBytes = fs.readFileSync(path.join(candidateRoot, "lib/runtime-package-integrity.mjs"));
  if (sha256(verifierBytes) !== RUNTIME_VERIFIER_HASH) fail("untrusted runtime verifier");
  const verifier = await import(`data:text/javascript;base64,${verifierBytes.toString("base64")}`);
  const integrity = verifier.verifyRuntimePackageIntegrity({ root: candidateRoot });
  if (integrity.rootHash !== metadata.outputRootHash || metadata.status !== "INACTIVE"
    || metadata.installed !== false || metadata.scheduled !== false) {
    fail("candidate integrity or inactive metadata mismatch");
  }
  if (exactTuple) {
    verifyExactTuple({ tuple: exactTuple, applicationRoot, implementationRoot, runtimeRoot: candidateRoot });
    if (metadata.localMaintenanceTupleDigest !== exactTuple.digest || metadata.sourceCommit !== exactTuple.implementation.commit || metadata.applicationSnapshotCommit !== exactTuple.application.commit) fail("candidate exact tuple mismatch");
    for (const [field, file] of Object.entries({ patchHash: "diagnostic-bounds.patch", boundedPatchHash: "bounded-pilot.patch", patchPinsHash: "diagnostic-bounds.pins.json" })) {
      if (metadata[field] !== sha256(fs.readFileSync(path.join(implementationRoot, "scripts/runtime-patches", file)))) fail("runtime patch input mismatch");
    }
  }
  const executablePatchHash = sha256(fs.readFileSync(path.join(implementationRoot, "scripts/runtime-patches/bounded-executable.patch")));
  if (executablePatchHash !== metadata.executablePatchHash) fail("reviewed executable patch mismatch");
  const executableWatcherInputs = {};
  for (const [runtimeFile, sourceFile] of Object.entries(EXECUTABLE_INPUTS)) {
    const sourceBytes = executableInputSourceBytes(runtimeFile, fs.readFileSync(path.join(implementationRoot, sourceFile)));
    const sourceHash = sha256(sourceBytes);
    if (executableInputHash(metadata.executableInputHashes?.[runtimeFile]) !== sourceHash) {
      fail(`reviewed executable input mismatch: ${runtimeFile}`);
    }
    if (sha256(fs.readFileSync(path.join(candidateRoot, runtimeFile))) !== sourceHash) {
      fail(`reviewed executable runtime input mismatch: ${runtimeFile}`);
    }
    executableWatcherInputs[sourceFile] = sourceHash;
  }
  return Object.freeze({
    ...(exactTuple ? { exactTuple } : {}),
    rootHash: integrity.rootHash,
    fileCount: integrity.fileCount,
    executablePatchHash,
    executableWatcherInputs: Object.freeze(executableWatcherInputs),
  });
}

// Current source facts are admitted only for inactive synthetic qualification. Historical
// production manifests and retained proofs remain untouched; the real plan projection still
// verifies every rebound assertion against the exact checkout.
export function reviewedSyntheticRecordBindings(original, exactTuple) {
  if (original.manifestDigest !== "3114a59c881d37cdc1ac5c80d6d3889d026c71f3befd2be1c29cd64fe6f01fe7") {
    return structuredClone(original.selectedRecords);
  }
  if (!exactTuple || exactTuple.mode !== "LOCAL_SYNTHETIC_PREP" || exactTuple.enabled !== false
    || exactTuple.transport !== "SYNTHETIC_ONLY" || exactTuple.runtimeAI !== 0) {
    fail("reviewed record binding requires inactive synthetic tuple");
  }
  const bytes = fs.readFileSync(new URL("./test-fixtures/current-ten-record-qualification-v46.json", import.meta.url));
  if (sha256(bytes) !== "1a953faa342365b3fda9dbeeb4d20cc9fcba5bcc899ccfb4ec876b0c098ee9c4") fail("reviewed record fixture changed");
  const fixture = JSON.parse(bytes);
  if (fixture.rows.length !== original.selectedRecords.length) fail("reviewed record roster changed");
  return original.selectedRecords.map((row, index) => {
    const binding = fixture.rows[index];
    if (binding.recordId !== row.recordId || canonicalHash(row) !== binding.beforeRowHash) fail("reviewed historical record changed");
    return { ...structuredClone(row), ...structuredClone(binding.fields) };
  });
}

export function deriveDisposableManifest(original, tuple, { ledgerPath = null } = {}) {
  const { manifestDigest: originalDigest, ...body } = structuredClone(original);
  // The roster is exactly one approved scope. A historical manifest is the ten-record scope at the 431 baseline; a
  // successor manifest names its scope and an explicit baseline its own validator checks against the ledger.
  const scopeName = a6PilotScopeNameForRecords(body.selectedRecords?.map((record) => record.recordId));
  const size = scopeName === null ? null : a6PilotScope(scopeName).recordIds.length;
  const successor = body.preparationQualification?.builder !== undefined;
  let inventory;
  try { inventory = pilotInventoryContract(body); } catch { fail("canonical inventory policy drifted"); }
  if (canonicalHash(body) !== originalDigest || scopeName === null || body.sourceGroups?.length !== size
    || body.policy?.globalRecordDenominator !== inventory.recordDenominator || body.policy?.selectedTargetCount !== size
    || (successor ? body.preparationQualification.pilotScope !== scopeName || !Number.isSafeInteger(body.accounting?.baselineStarts)
      : scopeName !== "EXACT_TEN_RECORD_CAPTURE" || body.accounting?.baselineStarts !== 431)
    || body.accounting?.maximumPilotStarts !== 5 * size
    || body.operationallyReady !== false) {
    fail("canonical roster, limits, policy, baseline, or inactive state drifted");
  }
  // A successor manifest's executable pins are never rewritten: its builder computed them from these same files, so they
  // must already equal the tuple's. (A committed manifest cannot name the commit that contains it, so its application
  // snapshot is rebound to the tuple exactly as a historical manifest's is; the successor's validator rebuilds from it.)
  if (successor && (!tuple.exactTuple || body.inputs?.executableWatcherPatchSha256 !== tuple.executablePatchHash
    || canonicalJson(body.inputs?.executableWatcherInputs) !== canonicalJson(tuple.executableWatcherInputs))) {
    fail("successor manifest executable pins differ from this exact tuple");
  }
  if (tuple.exactTuple) {
    if (!successor) body.selectedRecords = reviewedSyntheticRecordBindings(original, tuple.exactTuple);
    body.applicationSnapshotCommit = tuple.exactTuple.application.commit;
    const overlayFiles = Object.fromEntries(Object.keys(body.applicationSnapshot.overlayFiles).map(name => {
      const entry = tuple.exactTuple.application.files[name];
      if (!entry) fail("application input omitted");
      return [name, entry.sha256];
    }));
    body.applicationSnapshot = { baseCommit: body.applicationSnapshotCommit, overlayFiles, overlayDigest: canonicalHash({ baseCommit: body.applicationSnapshotCommit, overlayFiles }) };
    body.localMaintenanceTuple = exactTupleReference(tuple.exactTuple);
  }
  if (!successor) {
    body.inputs.executableWatcherPatchSha256 = tuple.executablePatchHash;
    body.inputs.executableWatcherInputs = tuple.executableWatcherInputs;
  }
  if (ledgerPath !== null) {
    // Rebind only an inactive exact qualification's read-only accounting source,
    // authenticated against the original approved baseline. Production pins stay untouched.
    if (!tuple.exactTuple || tuple.exactTuple.mode !== "LOCAL_SYNTHETIC_PREP"
      || tuple.exactTuple.enabled !== false || tuple.exactTuple.transport !== "SYNTHETIC_ONLY"
      || typeof ledgerPath !== "string" || !path.isAbsolute(ledgerPath)
      || fs.realpathSync(ledgerPath) !== ledgerPath || !fs.lstatSync(ledgerPath).isFile()
      || sha256(fs.readFileSync(ledgerPath)) !== body.accounting.baselineLedgerHash) {
      fail("disposable ledger differs from authenticated inactive baseline");
    }
    body.accounting.ledgerPath = ledgerPath;
  }
  return Object.freeze({ ...body, manifestDigest: canonicalHash(body) });
}

export function buildDisposableContract({ source, rootHash, exactTuple = null, manifestDigest = null }) {
  const original = fs.readFileSync(source, "utf8");
  const candidateLiteral = /candidateRootHash: '[a-f0-9]{64}',/;
  if ((original.match(candidateLiteral) || []).length !== 1) fail("contract candidate pin is not singular");
  let generated = original.replace(candidateLiteral, "candidateRootHash: '" + rootHash + "',");
  if (exactTuple) {
    generated = generated.replace(/pilotSnapshot: '[a-f0-9]{40}',/, `pilotSnapshot: '${exactTuple.application.commit}',`).replace(/acceptedCommit: '[a-f0-9]{40}',/, `acceptedCommit: '${exactTuple.implementation.commit}',`).replace(/manifestDigest: '[a-f0-9]{64}',/, `manifestDigest: '${manifestDigest}',`);
  }
  if (generated === original || rootHash === CANONICAL_SELECTOR_ROOT) fail("contract specialization is not disposable");
  return Object.freeze({
    content: generated,
    originalHash: sha256(Buffer.from(original)),
    generatedHash: sha256(Buffer.from(generated)),
    delta: Object.freeze({ candidateRootHash: [CANONICAL_SELECTOR_ROOT, rootHash] }),
  });
}

export function buildDisposableSelector({ source, rootHash, manifestDigest, exactTuple = null, current341TestCapability = null, current341ScopedTestProfile = null }) {
  const testBinding = current341TestCapability === null ? null : current341TestDerivativeBinding(current341TestCapability);
  if (testBinding && (!exactTuple || testBinding.runtimeRootHash !== rootHash || testBinding.manifestDigest !== manifestDigest
    || testBinding.tupleDigest !== exactTuple.digest || source !== path.join(testBinding.options.implementationRoot, "scripts/option-b-protected-selection.mjs"))) {
    fail("authenticated current341 TEST pins differ");
  }
  const original = fs.readFileSync(source, "utf8");
  const rootLiteral = /export const QUALIFIED_CANDIDATE_ROOT = '[a-f0-9]{64}';/;
  const digestLiteral = /export const QUALIFIED_MANIFEST_DIGEST = '([a-f0-9]{64})';/;
  const originalDigest = original.match(digestLiteral)?.[1];
  if ((original.match(rootLiteral) || []).length !== 1 || !originalDigest) {
    fail("selector literals are not singular");
  }
  let generated = original.replace(rootLiteral, `export const QUALIFIED_CANDIDATE_ROOT = '${rootHash}';`)
    .replace(digestLiteral, `export const QUALIFIED_MANIFEST_DIGEST = '${manifestDigest}';`)
    .replace("from './option-b-installation-contract.mjs';", "from './disposable-option-b-installation-contract.mjs';");
  const productionStage = "export async function stageK1ProductionExecutableSelection(input) {";
  if (generated.split(productionStage).length !== 2) fail("production stage entry is not singular");
  // A generated TEST selector cannot prepare or promote a production package, even with copied source bytes.
  generated = generated.replace(productionStage, productionStage + "\n  fail('DISPOSABLE_PRODUCTION_STAGE_REFUSED');");
  if (exactTuple) {
    const tupleImport = /import \{ verifyExactTuple \} from ["']\.\/freshness-exact-tuple\.mjs["'];/g;
    const imports = generated.match(tupleImport) ?? [];
    if (imports.length > 1) fail("selector tuple import is not singular");
    if (imports.length === 0) generated = generated.replace("#!/usr/bin/env node\n", "#!/usr/bin/env node\nimport { verifyExactTuple } from \"./freshness-exact-tuple.mjs\";\n");
    generated = generated.replace("const dependencies = Object.fromEntries([", "const dependencies = Object.fromEntries(['scripts/disposable-option-b-installation-contract.mjs', 'scripts/disposable-option-b-protected-selection.mjs', 'scripts/freshness-maintenance-bridge.mjs', 'scripts/freshness-exact-tuple.mjs', " );
    generated = generated.replace("  const app = verifyFrozenPilotApplication", `  verifyExactTuple({ tuple: manifest.localMaintenanceTuple, applicationRoot: frozenApp, implementationRoot: REPOSITORY, runtimeRoot: candidateRoot });
  if (manifest.localMaintenanceTuple.digest !== "${exactTuple.digest}") fail("EXACT_TUPLE_PIN_MISMATCH");
  const app = verifyFrozenPilotApplication`);
    // A successor manifest's snapshot boundary tolerates exactly the harness's own generated modules in this checkout.
    const successorCall = "try { await validateSuccessorPilotManifest(manifest); } catch";
    if (generated.split(successorCall).length !== 2) fail("selector successor validation is not singular");
    generated = generated.replace(successorCall, "try { await validateSuccessorPilotManifest(manifest, { exactHarnessGenerated: true }); } catch");
    generated = generated.replace("  return { ...doc, directory };", `  verifyExactTuple({ tuple: manifest.localMaintenanceTuple, applicationRoot: body.app.checkout, implementationRoot: REPOSITORY, runtimeRoot: candidateRoot });
  if (manifest.localMaintenanceTuple.digest !== "${exactTuple.digest}") fail("EXACT_TUPLE_PIN_MISMATCH");
  return { ...doc, directory };`);
  }
  if (current341ScopedTestProfile !== null && (!["OPAQUE_POSTSTAGE_GATE_ONLY", "OPAQUE_POSTSTAGE_SCOPED_RUNTIME_ONLY"].includes(current341ScopedTestProfile) || !testBinding)) fail("authenticated current341 TEST profile required");
  if (testBinding) generated = specializeCurrent341TestStage(generated, testBinding, current341ScopedTestProfile);
  if (generated === original || rootHash === CANONICAL_SELECTOR_ROOT) fail("selector specialization is not disposable");
  return Object.freeze({
    content: generated,
    originalHash: sha256(Buffer.from(original)),
    generatedHash: sha256(Buffer.from(generated)),
    delta: Object.freeze({
      qualifiedCandidateRoot: [CANONICAL_SELECTOR_ROOT, rootHash],
      qualifiedManifestDigest: [originalDigest, manifestDigest],
    }),
  });
}

export function writeDisposableSelector({ target, selector }) {
  fs.writeFileSync(target, selector.content, { mode: 0o600 });
  return selector;
}

function specializeCurrent341TestStage(source, binding, scopedProfile) {
  const { exactTuple: _tuple, ...context } = binding.options;
  const literal = canonicalJson(context), helper = "scripts/test-helpers/current341-test-derivative.mjs";
  const replaceOne = (before, after) => {
    if (source.split(before).length !== 2) fail("current341 TEST selector shape differs");
    source = source.replace(before, after);
  };
  replaceOne("import { verifyFrozenPilotApplication } from './frozen-pilot-application.mjs';",
    "import { verifyCurrent341TestApplication as verifyFrozenPilotApplication, validateGeneratedCurrent341TestDerivative } from './test-helpers/current341-test-derivative.mjs';");
  const successorBlock = "    requireReconciledOperationalPreparation(manifest);\n"
    + "    const { validateSuccessorPilotManifest } = await import('./option-b-pilot-package-successor.mjs');\n"
    + "    try { await validateSuccessorPilotManifest(manifest, { exactHarnessGenerated: true }); } catch (error) { fail('SUCCESSOR_MANIFEST_UNVERIFIED: ' + (error?.code || error?.message)); }";
  replaceOne(successorBlock, "    await validateGeneratedCurrent341TestDerivative(manifest, " + literal + ");");
  replaceOne("const dependencies = Object.fromEntries([", "const dependencies = Object.fromEntries(['" + helper + "', 'scripts/test-helpers/current884-test-data.mjs', ");
  replaceOne("  const parent = rootPath(path.dirname(path.resolve(output)));",
    "  if (typeof output !== 'string' || path.resolve(output) !== output || !output.startsWith("
      + JSON.stringify(context.root + path.sep) + ")) fail('TEST_STAGE_PATH_REFUSED');\n"
      + "  const parent = rootPath(path.dirname(path.resolve(output)));\n"
      + "  if (parent !== " + JSON.stringify(context.root) + ") fail('TEST_STAGE_PATH_REFUSED');");
  replaceOne("  validateBoundedPilotManifest(manifest, production ? manifest.manifestDigest : QUALIFIED_MANIFEST_DIGEST, manifest.applicationSnapshotCommit);",
    "  validateBoundedPilotManifest(manifest, production ? manifest.manifestDigest : QUALIFIED_MANIFEST_DIGEST, manifest.applicationSnapshotCommit);\n"
      + "  if (candidateRoot !== " + JSON.stringify(context.candidateRoot) + " || frozenApp !== "
      + JSON.stringify(context.applicationRoot) + ") fail('TEST_STAGE_INPUT_REFUSED');");
  replaceOne("  const manifest = JSON.parse(readRegular(body.manifestFile)); validateBoundedPilotManifest(manifest, body.manifestDigest, body.app.applicationSnapshotCommit);",
    "  const manifest = JSON.parse(readRegular(body.manifestFile)); validateBoundedPilotManifest(manifest, body.manifestDigest, body.app.applicationSnapshotCommit);\n"
      + "  await validateGeneratedCurrent341TestDerivative(manifest, " + literal + ");");
  if (scopedProfile) {
    const bootstrap = "scripts/test-helpers/scoped-qualification-bootstrap.mjs";
    replaceOne("const dependencies = Object.fromEntries([", "const dependencies = Object.fromEntries(['" + bootstrap + "', ");
    const importLine = "import { resolveCurrent341ScopedExecution } from './test-helpers/scoped-qualification-bootstrap.mjs';\n";
    const firstLine = source.startsWith("#!") ? source.indexOf("\n") + 1 : 0;
    source = source.slice(0, firstLine) + importLine + source.slice(firstLine);
    const cutover = "export async function cutoverExecutableSelection({ root, stageDirectory, authorityFile, expectedCurrentHash, fault }) {";
    replaceOne(cutover, "async function current341TestCutoverBody({ root, stageDirectory, authorityFile, expectedCurrentHash, fault }) {");
    const supervised = "export async function supervisedExecutableSelection(root, { claim = null, authorityHash = null, observedOwner = null } = {}) {";
    replaceOne(supervised, "async function current341TestSupervisedBody(root, { claim = null, authorityHash = null, observedOwner = null } = {}) {");
    // Preserve the production body. Its manifest prerequisite becomes complete TEST reconstruction
    // only in this generated profile; the wrapper remains closed before any runtime child.
    const gate = "  const current = JSON.parse(pointer(root)), stage = await verifyExecutableSelection(current.stageDirectory);\n"
      + "  requireReconciledOperationalPreparation(JSON.parse(readRegular(stage.manifestFile)));\n"
      + "  const { bytes, a } = await authorization(root, stage, current.authorityFile);";
    replaceOne(gate, gate.replace("requireReconciledOperationalPreparation(JSON.parse(readRegular(stage.manifestFile)))",
      "await validateGeneratedCurrent341TestDerivative(JSON.parse(readRegular(stage.manifestFile)), " + literal + ")"));
    source += "\nexport async function cutoverExecutableSelection(input, capability) {\n"
      + "  const args = await resolveCurrent341ScopedExecution(capability, 'cutover', [input]);\n"
      + "  return current341TestCutoverBody(args[0]);\n}\n"
      + "export async function supervisedExecutableSelection(root, options, capability) {\n"
      + "  const args = await resolveCurrent341ScopedExecution(capability, 'supervised', [root, options]);\n"
      + (scopedProfile === "OPAQUE_POSTSTAGE_SCOPED_RUNTIME_ONLY"
        ? "  return current341TestSupervisedBody(args[0], args[1]);\n}\n"
        : "  throw new Error('SCOPED_TEST_CHILD_BOUNDARY_NOT_QUALIFIED');\n}\n");
  }
  // Default staging never opens an execution entry. Gate profile opens only private cutover;
  // supervised consumes its authenticated claim then stops at the unqualified child boundary.
  for (const name of ["cutoverExecutableSelection", "rollbackExecutableSelection", "recoverExecutableSelection",
    "reconcileExecutableSelection", "supervisedExecutableSelection"]) {
    if (scopedProfile && ["cutoverExecutableSelection", "supervisedExecutableSelection"].includes(name)) continue;
    const pattern = new RegExp("export async function " + name + "\\([^\\n]+\\) \\{", "g");
    const matches = source.match(pattern);
    if (!matches || matches.length !== 1) fail("current341 TEST forbidden entry shape differs:" + name);
    replaceOne(matches[0], matches[0] + "\n  fail('CURRENT341_TEST_EXECUTION_NOT_QUALIFIED');");
  }
  return source;
}
