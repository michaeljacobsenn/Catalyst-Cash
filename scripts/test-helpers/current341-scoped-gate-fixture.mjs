// Fixed source-only TEST preparation. Import authority/allocator producers only after the child's authenticated data hook.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { types } from "node:util";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const fail = code => { throw new Error("current341 source gate: " + code); };
function snapshot(value) {
  const visit = item => {
    if (item === null || ["string", "number", "boolean", "undefined"].includes(typeof item)) return;
    if (typeof item !== "object" || types.isProxy(item)
      || ![Object.prototype, Array.prototype].includes(Object.getPrototypeOf(item))) fail("OWN_DATA_REQUIRED");
    for (const key of Reflect.ownKeys(item)) {
      const descriptor = Object.getOwnPropertyDescriptor(item, key);
      if (typeof key !== "string" || !Object.hasOwn(descriptor, "value")) fail("OWN_DATA_REQUIRED");
      visit(descriptor.value);
    }
  };
  visit(value); return structuredClone(value);
}
const same = (a, b) => hash(Buffer.from(JSON.stringify(a))) === hash(Buffer.from(JSON.stringify(b)));
function privateFile(root, file) {
  if (typeof file !== "string" || !file.startsWith(root + path.sep) || path.resolve(file) !== file
    || fs.realpathSync(file) !== file) fail("PRIVATE_PATH_REFUSED");
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.nlink !== 1 || stat.uid !== process.getuid() || (stat.mode & 0o077)) fail("PRIVATE_FILE_REFUSED");
  return fs.readFileSync(file);
}
function fixed(c) {
  if (c.implementationRoot !== ROOT || typeof c.root !== "string" || path.resolve(c.root) !== c.root
    || !path.basename(c.root).startsWith("bounded-offline-current884-") || c.gate?.type !== "current341-fixed-source-gate"
    || c.gate.stageDirectory !== path.join(c.root, "inactive-stage")
    || c.gate.runtimeRoot !== path.join(c.root, "inactive-stage", "runtime")
    || c.gate.manifestFile !== path.join(c.root, "manifest.json")
    || c.gate.basisManifestFile !== path.join(c.root, "gate-basis-manifest.json")
    || c.gate.basisTupleFile !== path.join(c.root, "gate-basis-tuple.json")) fail("FIXED_INPUTS_REQUIRED");
}
export function verifyCurrent341ScopedGateArtifactBytes(input) {
  const c = snapshot(input); fixed(c);
  for (const [field, file] of Object.entries({ manifestSha256: c.gate.manifestFile,
    basisManifestSha256: c.gate.basisManifestFile, basisTupleSha256: c.gate.basisTupleFile,
    boundedPlistSha256: path.join(c.gate.stageDirectory, "bounded-disabled.plist") })) {
    if (hash(privateFile(c.root, file)) !== c.gate[field]) fail("ARTIFACT_BYTES_CHANGED");
  }
}
export async function authenticateCurrent341ScopedGate(input) {
  const c = snapshot(input); fixed(c); verifyCurrent341ScopedGateArtifactBytes(c);
  const { verifyExactTuple } = await import("../freshness-exact-tuple.mjs");
  const { buildCurrent341TestDerivative, authenticateCurrent341TestDerivative } = await import("./current341-test-derivative.mjs");
  const { buildDisposableSelector, buildDisposableContract, canonicalHash } = await import("../disposable-governed-tuple.mjs");
  verifyExactTuple({ tuple: c.tuple, applicationRoot: c.applicationRoot, implementationRoot: ROOT, runtimeRoot: c.candidateRoot });
  const options = { applicationRoot: c.applicationRoot, implementationRoot: ROOT, candidateRoot: c.candidateRoot,
    basisManifestFile: c.gate.basisManifestFile, basisTupleFile: c.gate.basisTupleFile,
    root: c.root, at: c.data.descriptor.fixtureAt, exactTuple: c.tuple };
  const rebuilt = await buildCurrent341TestDerivative(options);
  if (!rebuilt.bytes.equals(privateFile(c.root, c.gate.manifestFile))
    || canonicalHash(rebuilt.data) !== canonicalHash(c.data)) fail("COMPLETE_DERIVATIVE_REQUIRED");
  const capability = await authenticateCurrent341TestDerivative(rebuilt.bytes, options);
  const selector = buildDisposableSelector({ source: path.join(ROOT, "scripts/option-b-protected-selection.mjs"),
    rootHash: c.productionRuntimeRootHash, manifestDigest: rebuilt.manifest.manifestDigest,
    exactTuple: c.tuple, current341TestCapability: capability, current341ScopedTestProfile: "OPAQUE_POSTSTAGE_GATE_ONLY" });
  const contract = buildDisposableContract({ source: path.join(ROOT, "scripts/option-b-installation-contract.mjs"),
    rootHash: c.productionRuntimeRootHash, manifestDigest: rebuilt.manifest.manifestDigest, exactTuple: c.tuple });
  for (const [name, expected] of [["scripts/disposable-option-b-protected-selection.mjs", selector.content],
    ["scripts/disposable-option-b-installation-contract.mjs", contract.content]]) {
    if (!fs.readFileSync(path.join(ROOT, name)).equals(Buffer.from(expected))) fail("GENERATED_SOURCE_CHANGED");
  }
  const module = await import(pathToFileURL(path.join(ROOT, "scripts/disposable-option-b-protected-selection.mjs")).href);
  const stage = await module.verifyExecutableSelection(c.gate.stageDirectory);
  if (stage.selectionHash !== c.gate.selectionHash || stage.manifestDigest !== rebuilt.manifest.manifestDigest
    || stage.candidate.rootHash !== c.productionRuntimeRootHash) fail("STAGE_RECONSTRUCTION_REQUIRED");
  return { stage, manifest: rebuilt.manifest, options };
}
export async function prepareCurrent341ScopedGateFixture(input) {
  const options = snapshot(input);
  if (!options || Object.keys(options).sort().join() !== "applicationRoot,evidenceRoot,implementationCommit,priorRuntime,root")
    fail("EXACT_OPTIONS_REQUIRED");
  const { root, applicationRoot, priorRuntime, evidenceRoot, implementationCommit } = options;
  const { createExactTuple } = await import("../freshness-exact-tuple.mjs");
  const { prepareFreshnessRuntime } = await import("../prepare-freshness-runtime.mjs");
  const boundary = await import("./current884-runtime-context.mjs");
  const tuple = createExactTuple({ applicationRoot, implementationRoot: ROOT, implementationCommit,
    applicationCommit: boundary.RUNTIME_TEST_APPLICATION });
  const output = path.join(root, "candidate");
  await prepareFreshnessRuntime({ source: priorRuntime, output, exactTuple: tuple, applicationRoot, nodeModules: path.join(ROOT, "node_modules") });
  const prepared = await boundary.prepareCurrent884RuntimeContext({ root, applicationRoot,
    candidateRoot: path.join(output, "runtime"), implementationCommit });
  // A real current-time TEST window accommodates the unchanged issuer's -30s/+25m core.
  const { buildCurrent884TestData, CURRENT884_TEST_DATA_PINS } = await import("./current884-test-data.mjs");
  const at = new Date(Date.now() - 60000).toISOString(), sources = Object.fromEntries(Object.keys(CURRENT884_TEST_DATA_PINS)
    .map(name => [name, fs.readFileSync(path.join(ROOT, name))]));
  const data = buildCurrent884TestData({ sources, ledgerBytes: fs.readFileSync(path.join(root, "full884-seed.jsonl")), root, at });
  for (const [name, source] of [["gate-basis-manifest.json", "manifest.json"], ["gate-basis-tuple.json", "exact-local-tuple.json"]]) {
    fs.writeFileSync(path.join(root, name), fs.readFileSync(path.join(evidenceRoot, "current341-reconciled-0b15faef-C231", source)), { flag: "wx", mode: 0o600 });
  }
  const derivative = await import("./current341-test-derivative.mjs");
  const derivativeOptions = { applicationRoot, implementationRoot: ROOT, candidateRoot: prepared.context.candidateRoot,
    exactTuple: tuple, root, at, basisManifestFile: path.join(root, "gate-basis-manifest.json"), basisTupleFile: path.join(root, "gate-basis-tuple.json") };
  const built = await derivative.buildCurrent341TestDerivative(derivativeOptions);
  fs.writeFileSync(path.join(root, "manifest.json"), built.bytes, { flag: "wx", mode: 0o600 });
  const capability = await derivative.authenticateCurrent341TestDerivative(built.bytes, derivativeOptions);
  const { buildDisposableSelector, buildDisposableContract, executableInputSourceBytes, EXECUTABLE_INPUTS, canonicalHash } = await import("../disposable-governed-tuple.mjs");
  const selector = buildDisposableSelector({ source: path.join(ROOT, "scripts/option-b-protected-selection.mjs"),
    rootHash: prepared.context.productionRuntimeRootHash, manifestDigest: built.manifest.manifestDigest, exactTuple: tuple,
    current341TestCapability: capability, current341ScopedTestProfile: "OPAQUE_POSTSTAGE_GATE_ONLY" });
  const contract = buildDisposableContract({ source: path.join(ROOT, "scripts/option-b-installation-contract.mjs"),
    rootHash: prepared.context.productionRuntimeRootHash, manifestDigest: built.manifest.manifestDigest, exactTuple: tuple });
  const { scanGeneratedContent } = await import("../scan-generated-content.mjs");
  for (const [name, text] of [["scripts/disposable-option-b-protected-selection.mjs", selector.content],
    ["scripts/disposable-option-b-installation-contract.mjs", contract.content]]) {
    scanGeneratedContent(name, text); fs.writeFileSync(path.join(ROOT, name), text, { flag: "wx", mode: 0o600 });
  }
  const generated = await import(pathToFileURL(path.join(ROOT, "scripts/disposable-option-b-protected-selection.mjs")).href);
  const stage = await generated.stageExecutableSelection({ output: path.join(root, "inactive-stage"), candidateRoot: prepared.context.candidateRoot,
    manifestFile: path.join(root, "manifest.json"), frozenApp: applicationRoot, priorRuntime,
    fullPlist: path.join(ROOT, "scripts/test-fixtures/qualified-full.plist") });
  const { contextDigest: _old, ...body } = prepared.context;
  body.data = data; body.entry = boundary.CURRENT341_SCOPED_GATE_ENTRY;
  body.runtimeOverlay = Object.fromEntries(Object.entries(EXECUTABLE_INPUTS).filter(([, source]) => Object.hasOwn(data.modules, source))
    .map(([runtime, source]) => [runtime, { source, originalSha256: hash(executableInputSourceBytes(runtime, sources[source])),
      executingTestSha256: hash(executableInputSourceBytes(runtime, Buffer.from(data.modules[source]))) }]));
  body.gate = { type: "current341-fixed-source-gate", stageDirectory: stage.directory, runtimeRoot: path.join(stage.directory, "runtime"),
    selectionHash: stage.selectionHash, manifestFile: path.join(root, "manifest.json"), manifestSha256: hash(built.bytes),
    basisManifestFile: derivativeOptions.basisManifestFile, basisTupleFile: derivativeOptions.basisTupleFile,
    basisManifestSha256: hash(fs.readFileSync(derivativeOptions.basisManifestFile)), basisTupleSha256: hash(fs.readFileSync(derivativeOptions.basisTupleFile)),
    boundedPlistSha256: hash(fs.readFileSync(path.join(stage.directory, "bounded-disabled.plist"))),
    nullSinkIdentity: boundary.authenticateCurrent884AnchorNullSink() };
  body.gate.profileSha256 = hash(Buffer.from(boundary.current341ScopedGateSandboxProfile(body, "scoped-gate")));
  const context = { ...body, contextDigest: canonicalHash(body) };
  scanGeneratedContent("runtime-context.json", JSON.stringify(context));
  fs.writeFileSync(prepared.contextPath, JSON.stringify(context, null, 2) + "\n");
  await authenticateCurrent341ScopedGate(context);
  return { context, contextPath: prepared.contextPath };
}

/** Fixed child only. Fresh keys never leave memory; no issuer HTTP and no capture/START. */
export async function produceCurrent341ScopedGatePair(input) {
  const c = snapshot(input); fixed(c);
  const boundary = globalThis[Symbol.for("CatalystCash.current884.runtimeTest")];
  if (boundary?.role !== "scoped-gate" || boundary.contextDigest !== c.contextDigest
    || boundary.operationalAuthorization !== false || boundary.authorizedStarts !== 0) fail("FIXED_CHILD_REQUIRED");
  return produceGatePair(c);
}

// This import-only bootstrap runs before the Node test's static imports. The stage
// remains intact. Use the same three pinned data transforms as the existing SOURCE gate.
const cutoverTestRoot = process.env.C341_CUTOVER_TEST_ROOT;
const finiteMode = process.env.C341_FINITE_PRECLAIM_TEST === "1";
let finiteArchive = null;
let finiteCapacitySource = null;
if (cutoverTestRoot && process.env.NODE_TEST_CONTEXT) {
  const c = JSON.parse(privateFile(cutoverTestRoot, path.join(cutoverTestRoot, "runtime-context.json")));
  fixed(c);
  const { contextDigest, ...body } = c;
  const { sha256Canonical } = await import("../catalog-maintenance-adapter-contracts.mjs");
  if (c.root !== cutoverTestRoot || c.operationalAuthorization !== false || c.authorizedStarts !== 0
    || c.counted !== false || contextDigest !== sha256Canonical(body)) fail("CUTOVER_TEST_CONTEXT_CHANGED");
  const { buildCurrent884TestData, CURRENT884_TEST_DATA_PINS } = await import("./current884-test-data.mjs");
  const sources = Object.fromEntries(Object.keys(CURRENT884_TEST_DATA_PINS)
    .map(name => [name, fs.readFileSync(path.join(ROOT, name))]));
  const rebuilt = buildCurrent884TestData({ root: c.root, sources, at: c.data.descriptor.fixtureAt,
    ledgerBytes: fs.readFileSync(path.join(c.root, "full884-seed.jsonl")) });
  if (sha256Canonical(rebuilt) !== sha256Canonical(c.data)) fail("CUTOVER_TEST_CONTEXT_CHANGED");
  if (finiteMode) {
    const { prepareCurrent341FiniteArchiveForTest, current341FiniteArchiveInputsForTest } =
      await import("./current341-preclaim-window.mjs");
    finiteArchive = await prepareCurrent341FiniteArchiveForTest(path.dirname(c.root), process.env.C341_TEST_EVIDENCE_ROOT);
    const { ledgerPath } = current341FiniteArchiveInputsForTest(finiteArchive);
    const original = sources["shared/a6FreshnessCapacity.js"].toString("utf8");
    const pathInitializer = /("ledgerPath": )"[^"\n]+"/gu;
    if ([...original.matchAll(pathInitializer)].length !== 1) fail("FINITE_TEST_CAPACITY_INITIALIZER_REQUIRED");
    finiteCapacitySource = original.replace(pathInitializer, (_match, key) => key + JSON.stringify(ledgerPath));
  }
  const overlaySource = (name, code) => name === "shared/a6FreshnessCapacity.js" && finiteCapacitySource ? finiteCapacitySource : code;
  const overlays = new Map(Object.entries(rebuilt.modules)
    .map(([name, code]) => [pathToFileURL(path.join(ROOT, name)).href, { original: sources[name], code: overlaySource(name, code) }]));
  const { executableInputSourceBytes } = await import("../executable-runtime-inputs.mjs");
  for (const [runtime, pins] of Object.entries(c.runtimeOverlay)) {
    if (!Object.hasOwn(rebuilt.modules, pins.source)) fail("CUTOVER_TEST_OVERLAY_CHANGED");
    const original = executableInputSourceBytes(runtime, sources[pins.source]);
    const code = executableInputSourceBytes(runtime, Buffer.from(rebuilt.modules[pins.source]));
    if (hash(original) !== pins.originalSha256 || hash(code) !== pins.executingTestSha256)
      fail("CUTOVER_TEST_OVERLAY_CHANGED");
    const url = pathToFileURL(path.join(c.gate.runtimeRoot, runtime)).href;
    overlays.set(url, { original, code: executableInputSourceBytes(runtime,
      Buffer.from(overlaySource(pins.source, rebuilt.modules[pins.source]))) });
  }
  const { registerHooks } = await import("node:module");
  registerHooks({ load(url, context, next) {
    const result = next(url, context), overlay = overlays.get(url);
    if (!overlay) return result;
    if (!process.env.NODE_TEST_CONTEXT || !Buffer.from(result.source).equals(overlay.original))
      fail("CUTOVER_TEST_OVERLAY_CHANGED");
    return { ...result, source: overlay.code, shortCircuit: true };
  } });
}

async function prepareNativePreclaimFixture({ c, manifest, stage }) {
  const { createDisposableNativeRewards, prepareDisposableNativeRegistry, completeDisposableNativeRelease } =
    await import("./disposable-native-rewards.mjs");
  const { buildGovernedPilotRelease } = await import("./governed-pilot-release.mjs");
  const { inspectPilotReadonlySelectedContext } = await import("../freshness-pilot-readonly-selected-context.mjs");
  const at = new Date(Date.now() - 15000).toISOString();
  const cohort = manifest.selectedRecords.map(row => row.recordId).sort();
  const native = await createDisposableNativeRewards({ now: at, snapshot: c.tuple.application.commit,
    parent: path.join(c.root, "scoped-admission-state"), selected: cohort, watcherRuntimePackageRootHash: stage.candidate.rootHash });
  try {
    const authority = await prepareDisposableNativeRegistry(native, at);
    const governed = await buildGovernedPilotRelease({ root: path.join(c.root, "gate-governed"),
      snapshot: c.tuple.application.commit, now: at, runtime: c.gate.runtimeRoot });
    const governance = await native.native("lib/governed-release.mjs");
    const bundle = governance.readGovernedReleaseBundle({ bundleRoot: governed.bundle, bindingReceiptPath: governed.binding,
      expectedAppCommit: c.tuple.application.commit, trustedNow: new Date(), maxBundleAgeMs: 600000 });
    native.manifest = { ...governance.buildGovernedWatcherManifest(bundle).manifest, sources: native.sources };
    native.ledger.syncManifest(native.manifest);
    governance.registerGovernedRelease(native.ledger, bundle);
    const release = await completeDisposableNativeRelease(native, { now: at, snapshot: c.tuple.application.commit, authority });
    const recordControl = await native.native("lib/record-control.mjs");
    recordControl.registerCatalogRecordRelease({ ledger: native.ledger, directory: release.directory,
      expectedAppCommit: c.tuple.application.commit, now: new Date() });
    const transport = native.transport.context;
    const publicTrust = { officialHostTrustPolicy: native.trust.trustPolicy,
      watcherTransportTrustPolicy: { trustStorePath: transport.trustStore.trustStorePath,
        expectedTrustStoreHash: transport.trustStore.canonicalHash } };
    const observation = await inspectPilotReadonlySelectedContext({ stateRoot: native.stateRoot,
      nativeRuntimeRoot: path.join(stage.directory, "native-verifier"), watcherRuntimePackageRootHash: stage.candidate.rootHash, ...publicTrust });
    if (observation.registration.recordDenominator !== 341
      || !same(observation.selected.map(record => record.recordId).sort(), cohort)) fail("CUTOVER_TEST_NATIVE_REGISTRATION_REQUIRED");
    const watcherEnvironment = {
      CATALOG_OFFICIAL_HOST_TRUST_STORE_PATH: native.trust.trustPolicy.trustStorePath,
      CATALOG_OFFICIAL_HOST_TRUST_STORE_SHA256: native.trust.trustPolicy.expectedTrustStoreHash,
      CATALOG_WATCHER_TRANSPORT_SIGNING_KEY_PATH: transport.signingCredential.signingKeyPath,
      CATALOG_WATCHER_TRANSPORT_TRUST_STORE_PATH: transport.trustStore.trustStorePath,
      CATALOG_WATCHER_TRANSPORT_TRUST_STORE_SHA256: transport.trustStore.canonicalHash,
    };
    return { native, governed, releaseDirectory: release.directory, observation, watcherEnvironment };
  } catch (error) {
    native.ledger.close();
    throw error;
  }
}

async function preparePreclaimInputs({ c, stage, manifest, native, policy, owner, finite = null }) {
  const root = path.dirname(c.root);
  if (!path.basename(root).startsWith("preclaim-context-TEST-") || path.dirname(ROOT) !== root
    || !c.applicationRoot.startsWith(root + path.sep)) fail("CUTOVER_TEST_NATIVE_PRECLAIM_ROOT_REQUIRED");
  const { captureExactInputs } = await import("../freshness-exact-tuple.mjs");
  const { pilotGuidance } = await import("../freshness-pilot-bootstrap.mjs");
  const { readPilotEnvironmentDescriptor } = await import("../freshness-pilot-environment.mjs");
  const { readAnchorRenewalConfiguration } = await import("../freshness-pilot-anchor-renewal.mjs");
  const { scopedRunConfiguration } = await import("../freshness-maintenance-bridge.mjs");
  const { prepareCurrent341PreclaimWindowForTest } = await import("./current341-preclaim-window.mjs");
  const implementation = captureExactInputs(ROOT, c.tuple.implementation.commit, { generated: true });
  const hosts = [...new Set(native.observation.selected.flatMap(record => record.approvedHosts))].sort();
  const proofSpecFile = path.join(ROOT, "catalog/pilot-record-proof-spec.json");
  const maintenanceRoot = path.join(ROOT, "tmp", "native-preclaim-TEST"), selectionRoot = path.join(c.root, "protected-selector");
  fs.mkdirSync(path.dirname(maintenanceRoot), { recursive: true, mode: 0o700 });
  fs.mkdirSync(maintenanceRoot, { mode: 0o700 });
  const config = { schemaVersion: 2, type: "pilot-anchor-renewal", activation: "INACTIVE", signingPath: "K1_SUPERVISED",
    stateRoot: policy.stateRoot, ledgerPath: policy.ledgerPath, appSnapshotCommit: policy.appSnapshotCommit,
    implementationCommit: implementation.commit, implementationInputDigest: implementation.digest,
    ownerPrincipalId: owner.owner, ownerEpoch: owner.ownerEpoch, expectedHosts: hosts, expectedSourceCount: 2,
    maximumStarts: 4, environmentModule: null, environmentModuleSha256: null, delegation: null, revocation: null };
  const descriptor = { schemaVersion: 1, type: "pilot-environment", stateRoot: policy.stateRoot,
    appSnapshotCommit: policy.appSnapshotCommit,
    runtime: { root: c.gate.runtimeRoot, rootHash: stage.candidate.rootHash, applicationCheckout: c.applicationRoot },
    governedRelease: { binding: policy.releaseBinding, bundle: policy.releaseBundle, maxBundleAgeSeconds: 600 },
    watcherEnvironment: policy.watcherEnvironment, cohort: { hosts, recordIds: owner.cohort },
    recordJudge: { credentialId: policy.roleKeys.judge.credentialId, credentialRef: "file:/TEST-unavailable",
      principalId: policy.roleKeys.judge.principalId },
    anchors: { currentDirectory: path.join(policy.stateRoot, "anchors/current"),
      stagingDirectory: path.join(policy.stateRoot, "anchors/staged"), maxRecordReleaseAgeSeconds: 600 },
    guidance: pilotGuidance(native.native.control.hashJson),
    proofSpec: { file: proofSpecFile, sha256: hash(fs.readFileSync(proofSpecFile)) },
    capture: { boundedPilotDigest: manifest.manifestDigest, boundedPilotManifest: c.gate.manifestFile, timeoutMs: 1000 },
    scopedRun: { selectionRoot, selectorModule: path.join(ROOT, "scripts/option-b-protected-selection.mjs"), timeoutMs: 1000 },
    acceptance: { anchorDayGrant: 4, scopedDayGrant: 4, eligibleRecordCoverageFloor: 2, scope: policy.scope } };
  const scoped = { schemaVersion: 2, type: "production-scoped-run", maintenanceRoot, owner: owner.owner,
    epoch: owner.ownerEpoch, policyFile: path.join(c.root, "scoped-policy.json"), nativeReleaseDirectory: native.releaseDirectory,
    endpoint: "https://api.catalystcash.test", reportCredentialRef: "keychain:TEST-report",
    statusCredentialRef: "keychain:TEST-status", timeoutMs: 1000 };
  for (const [file, value] of [[path.join(root, "pilot-anchor-renewal.json"), config],
    [path.join(root, "pilot-environment.json"), descriptor], [path.join(selectionRoot, "scoped-run.json"), scoped]]) {
    fs.writeFileSync(file, JSON.stringify(value) + "\n", { flag: "wx", mode: 0o600 });
  }
  const renewal = readAnchorRenewalConfiguration(root), environment = readPilotEnvironmentDescriptor(root);
  const inspected = scopedRunConfiguration(selectionRoot);
  const testWindow = finite?.window ?? await prepareCurrent341PreclaimWindowForTest(c.root, c.data.descriptor.fixtureAt);
  return { input: { root, implementationRoot: ROOT, nativeRuntimeRoot: path.join(stage.directory, "native-verifier"), workerAnchorFile: null },
    renewal, environment, scoped: inspected, testWindow };
}

/** One qualification pair sequence, confined to the genuine Node TEST process and authenticated generated stage. */
export async function produceCurrent341CutoverPairForTest(input, { nativePreclaim = false } = {}) {
  const c = snapshot(input); fixed(c);
  const root = fs.lstatSync(c.root);
  if (!process.env.NODE_TEST_CONTEXT || c.operationalAuthorization !== false || c.counted !== false || c.authorizedStarts !== 0
    || !c.root.startsWith(fs.realpathSync(os.tmpdir()) + path.sep) || fs.realpathSync(c.root) !== c.root
    || !root.isDirectory() || root.uid !== process.getuid() || (root.mode & 0o777) !== 0o700
    || c.tuple.application.commit !== "0b15faef8fe9005d46d1fe034dc7ddc481ba1d17"
    || typeof nativePreclaim !== "boolean" || (finiteMode && (!nativePreclaim || !finiteArchive))) fail("FIXED_NODE_TEST_REQUIRED");
  return produceGatePair(c, true, nativePreclaim);
}

async function produceGatePair(c, confinedCutover = false, nativePreclaim = false) {
  const verified = await authenticateCurrent341ScopedGate(c);
  const { sha256Canonical } = await import("../catalog-maintenance-adapter-contracts.mjs");
  const { signCatalogEnvelope } = await import("../../shared/catalogEnvelopeSignature.js");
  const { a6PilotScopeNameForRecords } = await import("../../shared/a6PilotScopes.js");
  const { buildA6AuthorityCore, createA6RolePacket, assembleA6AuthorityRequest, buildA6AuthorityControlRequest } = await import("../a6-authority-issuance.mjs");
  const { signTestStandingPolicy } = await import("./a6-standing-test-signer.mjs");
  const { createOfflineRoleAuthority } = await import("./bounded-offline.mjs");
  const { applyA6AuthorityControl, initializeA6AuthorityRevocationFloor } = await import("../a6-authority-revocation-floor.mjs");
  const { initializeCalendar } = await import("../freshness-calendar-owner.mjs");
  const { initializeScopedOccurrenceState } = await import("../freshness-scoped-occurrence.mjs");
  const root = c.root, manifest = verified.manifest, stage = verified.stage, capacity = c.data.descriptor.testCapacity;
  const finite = finiteArchive ? await prepareFiniteProgramme(c) : null;
  for (const name of ["protected-selector", "maintenance", "scoped-admission-state", "scoped-execution-state", "gate-bundle"])
    fs.mkdirSync(path.join(root, name), { mode: 0o700 });
  const native = nativePreclaim ? await prepareNativePreclaimFixture({ c, stage, manifest }) : null;
  const releaseBundle = native?.governed.bundle ?? path.join(root, "gate-bundle");
  const releaseBinding = native?.governed.binding ?? path.join(root, "gate-binding.json");
  if (!native) fs.writeFileSync(releaseBinding, "{\"syntheticGateOnly\":true}\n", { flag: "wx", mode: 0o600 });
  const now = new Date();
  const releaseBindingHash = hash(fs.readFileSync(releaseBinding)), prefix = fs.readFileSync(finite?.allocation.ledgerPath ?? capacity.ledgerPath);
  const allocation = { schemaVersion: 3, type: "a6-pilot-start-allocation", allocationId: "test-scoped-gate-allocation",
    appSnapshotCommit: c.tuple.application.commit, manifestDigest: manifest.manifestDigest, runtimeRootHash: c.productionRuntimeRootHash,
    selectionHash: stage.selectionHash, sourceGroupsHash: sha256Canonical(manifest.sourceGroups), releaseBindingHash,
    ledgerPath: capacity.ledgerPath, ledgerPrefixSha256: hash(prefix), ledgerPrefixRecords: 884, ledgerPrefixStarts: 884,
    globalConsumedStarts: 884, pilotConsumedStarts: 0, groupConsumedStarts: [0, 0], futurePilotStarts: 4, futureGroupStarts: [2, 2],
    choiceARemainingStarts: 263, reserveStarts: 31, globalCeiling: 1250, capacity, ...finite?.allocation };
  const scope = a6PilotScopeNameForRecords(manifest.selectedRecords.map(row => row.recordId));
  const validFrom = new Date(now.getTime() - 30000).toISOString(), validUntil = new Date(now.getTime() + 25 * 60000).toISOString();
  const key = async keyId => {
    const pair = await crypto.webcrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
    const secret = Buffer.from(await crypto.webcrypto.subtle.exportKey("pkcs8", pair.privateKey)).toString("base64url");
    const publicKey = Buffer.from(await crypto.webcrypto.subtle.exportKey("spki", pair.publicKey)).toString("base64url");
    return { keyId, publicKey, privateKeyPkcs8: secret,
      sign: value => signCatalogEnvelope(value, { keyId, privateKeyPkcs8: secret }) };
  };
  const a = await key("catalog-p256-2026-07-30"), b = await key("test-scoped-gate");
  if (confinedCutover) {
    // Use the stock verifiers at their authenticated staged URLs, with only the
    // disposable public pin changed in memory before either verifier loads.
    const file = path.join(c.gate.runtimeRoot, "lib/catalog-signing-keys.mjs");
    const url = pathToFileURL(file).href, original = fs.readFileSync(file);
    const { PINNED_CATALOG_PUBLIC_KEYS } = await import("../../shared/catalogSigningKeys.js");
    const stock = PINNED_CATALOG_PUBLIC_KEYS[a.keyId];
    const source = original.toString("utf8");
    if (!stock || source.split(stock).length !== 2 || source.includes(a.publicKey)) fail("CUTOVER_TEST_NATIVE_PIN_REQUIRED");
    const replacement = source.replace(stock, a.publicKey);
    const { registerHooks } = await import("node:module");
    registerHooks({ load(actual, context, next) {
      const loaded = next(actual, context);
      if (actual !== url) return loaded;
      if (!process.env.NODE_TEST_CONTEXT || !Buffer.from(loaded.source).equals(original)
        || !fs.readFileSync(file).equals(original)) fail("CUTOVER_TEST_NATIVE_PIN_CHANGED");
      return { ...loaded, source: replacement, shortCircuit: true };
    } });
    const executing = await import(url);
    if (executing.PINNED_CATALOG_PUBLIC_KEYS[a.keyId] !== a.publicKey) fail("CUTOVER_TEST_NATIVE_PIN_NOT_ACTIVE");
    console.log("C341_CONFINED_NATIVE_PIN", JSON.stringify({ atRestSha256: hash(original),
      executingSha256: hash(Buffer.from(replacement)), counted: false }));
  }
  const role = await createOfflineRoleAuthority(root, { ...allocation, scope, lifecycleId: "a6-" + releaseBindingHash,
    authorityId: "a6-" + releaseBindingHash + "-e1", authorityEpoch: 1, validFrom,
    validUntil: confinedCutover ? new Date(Date.parse(capacity.expiresAt) - 60000).toISOString() : validUntil,
    releaseBundle, releaseBinding }, native ? { hostTrust: native.native.trust } : {});
  const roles = { ...role.roles, appSignerKeyId: "catalog-p256-2026-07-30",
    revocationAuthorityId: "test-revocation-authority", watcherPrincipalId: "test-gate-watcher" };
  const roleKeys = Object.fromEntries(Object.entries(role.standingRoleKeys).map(([name, key]) =>
    [name, { credentialId: key.credentialId, principalId: key.principalId, publicKeySpkiBase64: key.publicKeySpkiBase64,
      trustStoreSha256: role.trustStoreCanonicalHash, validFrom: key.validFrom, validUntil: key.validUntil }]));
  const watcherEnvironment = native?.watcherEnvironment ?? { CATALOG_OFFICIAL_HOST_TRUST_STORE_PATH: role.trustStorePath,
    CATALOG_OFFICIAL_HOST_TRUST_STORE_SHA256: role.trustStoreCanonicalHash,
    CATALOG_WATCHER_TRANSPORT_SIGNING_KEY_PATH: path.join(root, "unused-test-watcher-key"),
    CATALOG_WATCHER_TRANSPORT_TRUST_STORE_PATH: path.join(root, "unused-test-watcher-trust"),
    CATALOG_WATCHER_TRANSPORT_TRUST_STORE_SHA256: "8".repeat(64) };
  const policy = { schemaVersion: 2, type: "a6-bounded-pilot-issuance-policy", scope,
    appSnapshotCommit: allocation.appSnapshotCommit, manifestDigest: allocation.manifestDigest, runtimeRootHash: allocation.runtimeRootHash,
    selectionHash: allocation.selectionHash, sourceGroupsHash: allocation.sourceGroupsHash, releaseBindingHash,
    releaseBindingReceiptCanonicalHash: native?.governed.bindingReceipt.receiptCanonicalHash ?? "5".repeat(64),
    watcherTrustHash: native?.watcherEnvironment.CATALOG_WATCHER_TRANSPORT_TRUST_STORE_SHA256 ?? "6".repeat(64),
    watcherPrincipalId: roles.watcherPrincipalId,
    ledgerPath: allocation.ledgerPath, stateRoot: native?.native.stateRoot ?? path.join(root, "scoped-admission-state"),
    releaseBundle, releaseBinding, roles, roleKeys,
    watcherEnvironment, allocation, standingPolicy: { pending: true },
    budget: { baselineStarts: allocation.globalConsumedStarts, choiceARemainingStarts: allocation.choiceARemainingStarts,
      globalCeiling: allocation.globalCeiling, pilotMaxStarts: allocation.futurePilotStarts,
      sourceGroupMaxStarts: Math.max(...allocation.futureGroupStarts), reserveStarts: allocation.reserveStarts },
    validity: { authorityMaxSeconds: 3600, clockSkewSeconds: 300, judgeMaxSeconds: 1800, reviewerMaxSeconds: 3600 } };
  policy.standingPolicy = await signTestStandingPolicy(policy, { owner: "scoped-test-owner", now, windowStart: capacity.effectiveFrom,
    windowEnd: finite ? finite.windows.at(-1).expiresAt : capacity.expiresAt,
    ...(finite && { now: new Date(finite.windows[0].effectiveFrom), windowStart: finite.windows[0].effectiveFrom }),
    maxRenewals: finite ? 7 : 1 });
  const contextFor = name => ({ privateKey: role.standingSigners[name], trustedKey: { ...role.standingRoleKeys[name],
    publicKey: crypto.createPublicKey({ key: Buffer.from(roleKeys[name].publicKeySpkiBase64, "base64"), format: "der", type: "spki" }),
    validFromMs: Date.parse(roleKeys[name].validFrom), validUntilMs: Date.parse(roleKeys[name].validUntil) },
    trustStore: { canonicalHash: role.trustStoreCanonicalHash } });
  const newAuthority = async (at, successor = {}) => {
    const authorityCore = buildA6AuthorityCore(policy, { now: at, ...successor });
    const reviewerPacket = await createA6RolePacket({ policy, authorityCore, role: "reviewer", context: contextFor("reviewer"), now: at });
    const judgePacket = await createA6RolePacket({ policy, authorityCore, role: "judge", context: contextFor("judge"), reviewerPacket, now: at });
    return assembleA6AuthorityRequest({ policy, authorityCore, reviewerPacket, judgePacket, now: at });
  };
  const request = await newAuthority(now);
  const owner = { admissionKeys: { [a.keyId]: a.publicKey }, executionKeyId: b.keyId, executionPublicKey: b.publicKey,
    offlineTransport: { bodies: Object.fromEntries(manifest.sourceGroups.map(row => [row.sourceUrl, "TEST gate body; never transported"])),
      log: path.join(root, "scoped-dispatches.jsonl") }, owner: "scoped-test-owner", ownerEpoch: 1,
    cohort: manifest.selectedRecords.map(row => row.recordId).sort(),
    ...(native ? { nativePreclaimStateRoot: native.native.stateRoot } : {}) };
  const { bootstrapScopedQualification } = await import("./scoped-qualification-bootstrap.mjs");
  const pins = { implementationRoot: ROOT, applicationRoot: c.applicationRoot, candidateRoot: c.candidateRoot,
    runtimeRootHash: c.productionRuntimeRootHash, manifestDigest: manifest.manifestDigest, manifestFile: c.gate.manifestFile,
    exactTuple: c.tuple, current341Test: { root, at: c.data.descriptor.fixtureAt,
      basisManifestFile: c.gate.basisManifestFile, basisTupleFile: c.gate.basisTupleFile }, scopedTestOwner: owner };
  const bootstrap = await bootstrapScopedQualification(pins, { finiteArchive });
  const worker = finite ? await prepareFiniteWorker({ finite, policy, owner, native, manifest, key: a, request,
    judge: role.standingSigners.judge }) : null;
  const admission = worker ? worker.admission : await a.sign(request);
  const execution = await b.sign({ ...request, mode: "OFFLINE_QUALIFICATION",
    stateRoot: path.join(root, "scoped-execution-state"), roles: { ...roles, appSignerKeyId: b.keyId },
    offlineTransport: owner.offlineTransport, qualificationPublicKey: b.publicKey });
  for (const [file, value] of [["scoped-admission.json", admission], ["scoped-execution.json", execution], ["scoped-policy.json", policy]])
    fs.writeFileSync(path.join(root, file), JSON.stringify(value), { flag: "wx", mode: 0o600 });
  for (const authority of [admission, execution]) await initializeA6AuthorityRevocationFloor({
    root: path.join(authority.stateRoot, "a6-authority-revocations"), authority });
  initializeCalendar(path.join(root, "maintenance"), { owner: owner.owner, now: now.toISOString() });
  initializeScopedOccurrenceState(path.join(root, "maintenance"), { owner: owner.owner, now: now.toISOString() });
  if (!same(fs.readFileSync(allocation.ledgerPath), prefix)) fail("UNEXPECTED_SOURCE_START");
  const result = { bootstrap, pins, owner, admission, execution, policy, prefix, signExecution: b.sign };
  if (!confinedCutover) return result;
  const { a6UnsignedAuthorityHash, a6AuthorityControlHash, verifySignedA6AuthorityControl } = await import("../../shared/a6AuthorityRevocation.js");
  const floorRoot = path.join(execution.stateRoot, "a6-authority-revocations");
  const { verifyA6RuntimeRevocationFloor } = await import(pathToFileURL(path.join(c.gate.runtimeRoot,
    "lib/a6-authority-revocation-floor.mjs")).href);
  let used = false;
  const makeSuccessor = async () => {
    if (used || !process.env.NODE_TEST_CONTEXT || !same(fs.readFileSync(allocation.ledgerPath), prefix)) fail("CUTOVER_TEST_SUCCESSOR_REFUSED");
    used = true;
    const at = new Date(), admissionHash = await a6UnsignedAuthorityHash(admission), executionHash = await a6UnsignedAuthorityHash(execution);
    const unsigned = await newAuthority(at, { authorityEpoch: 2, predecessorUnsignedAuthorityHash: admissionHash });
    const nextExecution = await b.sign({ ...unsigned, mode: "OFFLINE_QUALIFICATION",
      supersedes: { ...unsigned.supersedes, unsignedAuthorityHash: executionHash },
      stateRoot: execution.stateRoot, roles: execution.roles, offlineTransport: owner.offlineTransport, qualificationPublicKey: b.publicKey });
    const prior = { authorityId: admission.authorityId, authorityEpoch: 1, unsignedAuthorityHash: admissionHash };
    const control = await buildA6AuthorityControlRequest({ policy, authority: admission,
      successorAuthority: unsigned, floor: { sequence: 0, controlHash: null, active: prior },
      action: "SUPERSEDE", pinnedKeys: owner.admissionKeys, now: at });
    const workerSuccessor = worker ? await worker.supersede(control, unsigned) : null;
    const nextAdmission = workerSuccessor ? workerSuccessor.admission : await a.sign(unsigned);
    const admissionControl = workerSuccessor ? workerSuccessor.control : await a.sign(control);
    const executionControl = await a.sign({ ...control, unsignedAuthorityHash: executionHash,
      successor: { ...control.successor, unsignedAuthorityHash: await a6UnsignedAuthorityHash(nextExecution) } });
    await verifySignedA6AuthorityControl(executionControl, policy, { now: at, pinnedKeys: owner.admissionKeys });
    const applyAdmission = async () => applyA6AuthorityControl({ root: path.join(admission.stateRoot, "a6-authority-revocations"),
      policy, control: admissionControl, now: at, pinnedKeys: owner.admissionKeys });
    const executionControlHash = await a6AuthorityControlHash(executionControl);
    const eventRoot = path.join(floorRoot, "events"), headFile = path.join(floorRoot, "floor.json");
    const writeDurable = (file, data) => {
      const descriptor = fs.openSync(file, "wx", 0o600);
      try { fs.writeFileSync(descriptor, JSON.stringify(data) + "\n"); fs.fsyncSync(descriptor); }
      finally { fs.closeSync(descriptor); }
    };
    const sync = directory => {
      const descriptor = fs.openSync(directory, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
      try { fs.fsyncSync(descriptor); } finally { fs.closeSync(descriptor); }
    };
    const publishExecution = () => {
      if (verifyA6RuntimeRevocationFloor({ root: floorRoot, authority: execution }).sequence !== 0)
        fail("CUTOVER_TEST_EXECUTION_GENESIS_REQUIRED");
      const lock = path.join(floorRoot, ".revocation-floor.lock"), lockOwner = path.join(lock, "owner.json");
      fs.mkdirSync(lock, { mode: 0o700 });
      writeDurable(lockOwner, { pid: process.pid, token: crypto.randomUUID() });
      sync(lock); sync(floorRoot);
      try {
        fs.mkdirSync(eventRoot, { mode: 0o700 });
        writeDurable(path.join(eventRoot, "control-000000000001.json"), executionControl);
        sync(eventRoot); sync(floorRoot);
        for (const authority of [execution, nextExecution]) {
          const error = (() => {
            try { verifyA6RuntimeRevocationFloor({ root: floorRoot, authority }); } catch (refusal) { return refusal; }
            return null;
          })();
          if (error?.code !== "ENOENT" || error.path !== headFile)
            throw new Error("current341 source gate: CUTOVER_TEST_PARTIAL_FLOOR_NOT_REFUSED", { cause: error });
        }
        const { revocationAuthorityId, lifecycleId, manifestDigest, appSnapshotCommit, releaseBindingHash, policyHash } = executionControl;
        const head = { schemaVersion: 1, type: "a6-authority-revocation-floor", sequence: 1, eventCount: 1,
          controlHash: executionControlHash, revocationAuthorityId, lifecycleId, manifestDigest, appSnapshotCommit, releaseBindingHash, policyHash };
        const temporary = path.join(lock, "floor.json");
        writeDurable(temporary, head);
        fs.linkSync(temporary, headFile); fs.unlinkSync(temporary); sync(floorRoot);
      } finally {
        if (fs.readdirSync(lock).join() === "owner.json") {
          fs.unlinkSync(lockOwner); fs.rmdirSync(lock); sync(floorRoot);
        }
      }
      if (verifyA6RuntimeRevocationFloor({ root: floorRoot, authority: nextExecution }).sequence !== 1)
        fail("CUTOVER_TEST_EXECUTION_SUCCESSOR_REQUIRED");
    };
    return Object.freeze({ nextAdmission, nextExecution, admissionControl, applyAdmission, publishExecution,
      admissionControlHash: await a6AuthorityControlHash(admissionControl), executionControlHash });
  };
  const preclaim = native ? await preparePreclaimInputs({ c, stage, manifest, native, policy, owner, finite }) : null;
  return Object.freeze({ bootstrap, pins, owner, admission, execution, policy, prefix, makeSuccessor,
    ...(worker ? { workerPreclaim: worker.readback } : {}),
    ...(native ? { nativePreclaim: Object.freeze({ ...preclaim, observation: native.observation, releaseDirectory: native.releaseDirectory,
      close: () => native.native.ledger.close() }) } : {}) });
}

export async function createC341PurposeTestFixture(t, { consumerInputs = false, windows = null, retain = false } = {}) {
  if (!process.env.NODE_TEST_CONTEXT) fail("PURPOSE_NODE_TEST_REQUIRED");
  const { execFileSync } = await import("node:child_process");
  const { canonicalCatalogJson } = await import("../../shared/catalogEnvelopeSignature.js");
  const { a6PilotScope } = await import("../../shared/a6PilotScopes.js");
  const { deriveRewardsAvailabilityRecords } = await import("../../shared/rewardsRecordIdentity.js");
  const { resolveRewardsRecordInventory } = await import("../../shared/rewardsRecordInventory.js");
  const { C341_HISTORICAL_BASIS, C341_PURPOSE_FILE, C341_SCOPE, c341GitProjection, c341PurposeCoreId } =
    await import("../freshness-k1-pilot-purpose.mjs");
  const repository = { full_name: "michaeljacobsenn/Catalyst-Cash" }, keyId = "c341-test-projection";
  const canonicalDigest = value => hash(canonicalCatalogJson(value));
  const git = (root, ...args) => execFileSync("git", args, {
    cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 10_000,
  }).trim();
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "c341-purpose-")));
  if (!retain) t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  git(root, "init", "-b", "main");
  git(root, "config", "user.name", "C341 disposable test");
  git(root, "config", "user.email", "c341-fixture@example.invalid");
  fs.writeFileSync(path.join(root, "test-marker"), "disposable");
  git(root, "add", "test-marker");
  git(root, "commit", "-m", "fixture base");
  const base = git(root, "rev-parse", "HEAD");
  git(root, "update-ref", "refs/remotes/origin/main", base);
  git(root, "switch", "-c", "fixture/pilot");
  const scope = a6PilotScope(C341_SCOPE);
  const catalogFile = "public/data/catalog.json";
  const observationsFile = "catalog/evidence/cancellation-link-observations.json";
  const consumers = { registration: "scripts/acquisition-prospective-registration.mjs",
    full: "scripts/freshness-anchor-accounting-preload.mjs", scoped: "scripts/freshness-scoped-accounting-preload.mjs" };
  const files = [catalogFile, observationsFile, "catalog/surface-contract.json", scope.manifestFile];
  if (consumerInputs) files.push(...Object.values(consumers));
  for (const file of files) {
    const destination = path.join(root, file);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.copyFileSync(path.join(ROOT, file), destination);
  }
  git(root, "add", ".");
  git(root, "commit", "-m", "fixture inventory");
  const catalogBytes = fs.readFileSync(path.join(root, catalogFile));
  const catalog = JSON.parse(catalogBytes);
  const observations = JSON.parse(fs.readFileSync(path.join(root, observationsFile)));
  const manifest = JSON.parse(fs.readFileSync(path.join(root, scope.manifestFile)));
  const project = c341GitProjection(root, git(root, "rev-parse", "HEAD"));
  const core = {
    repository: "michaeljacobsenn/catalyst-cash",
    base, scope: C341_SCOPE, recordIds: scope.recordIds, denominator: 341,
    catalogSha256: hash(catalogBytes),
    inventorySha256: canonicalDigest(resolveRewardsRecordInventory(deriveRewardsAvailabilityRecords(catalog.REWARDS_CATALOG))),
    sourceGroupsSha256: canonicalDigest(manifest.sourceGroups), cancellationUrlSetSha256: observations.cancellationLinksHash,
    history: C341_HISTORICAL_BASIS,
    windows: windows ?? Array.from({ length: 8 }, (_, index) => {
      const civilDate = "2027-01-" + (11 + index);
      return { civilDate, effectiveFrom: civilDate + "T14:00:00.000Z", expiresAt: civilDate + "T16:00:00.000Z" };
    }),
    notBefore: windows ? new Date(Date.parse(windows[0].effectiveFrom) - 60000).toISOString() : "2027-01-11T13:00:00.000Z",
    expiresAt: windows ? windows[0].expiresAt : "2027-01-11T16:00:00.000Z",
    recoveryUntil: windows ? windows.at(-1).expiresAt : "2027-01-18T18:00:00.000Z",
    publicationAllowed: false, cancellationNavigationAllowed: false,
  };
  const credentials = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const signing = { keyId, privateKeyPkcs8: credentials.privateKey.export({ format: "der", type: "pkcs8" }).toString("base64url") };
  const publicKey = credentials.publicKey.export({ format: "der", type: "spki" }).toString("base64url");
  const unsigned = {
    type: "catalystcash-c341-k1-pilot-purpose-v1", schemaVersion: 1, core,
    purposeCoreId: c341PurposeCoreId(core), gitProjectionSha256: project,
    programmeRootSha256: "4".repeat(64),
    consumerDigests: consumerInputs ? Object.fromEntries(Object.entries(consumers)
      .map(([role, file]) => [role, hash(fs.readFileSync(path.join(root, file)))]))
      : { registration: "1".repeat(64), full: "2".repeat(64), scoped: "3".repeat(64) },
    pullRequestNumber: 64,
  };
  function candidate(descriptor, alterTree) {
    fs.writeFileSync(path.join(root, C341_PURPOSE_FILE), JSON.stringify(descriptor) + "\n");
    git(root, "add", C341_PURPOSE_FILE);
    if (alterTree) {
      fs.appendFileSync(path.join(root, "test-marker"), "tampered");
      git(root, "add", "test-marker");
    }
    git(root, "commit", "-m", "fixture signed purpose");
    const head = git(root, "rev-parse", "HEAD");
    const merge = git(root, "commit-tree", git(root, "rev-parse", "HEAD^{tree}"), "-p", base, "-p", head, "-m", "fixture verified merge");
    git(root, "switch", "--detach", merge);
    const push = {
      name: "push", ref: "refs/heads/main", sha: merge,
      event: { ref: "refs/heads/main", before: base, after: merge, forced: false, repository },
    };
    const pull = {
      name: "pull_request", ref: "refs/pull/64/merge", sha: merge,
      event: { number: 64, repository, pull_request: { base: { ref: "main", sha: base, repo: repository }, head: { sha: head, repo: repository } } },
    };
    return { push, pull };
  }
  return { root, unsigned, signing, publicKey, base, candidate };
}

// Same-day genesis and successor keep all native proofs inside their original stock validity.
export async function prepareFiniteProgramme(c) {
  if (!process.env.NODE_TEST_CONTEXT || !finiteArchive || !finiteCapacitySource) fail("FINITE_TEST_ARCHIVE_REQUIRED");
  fixed(c);
  const renewalRoot = path.dirname(c.root);
  const { current341FiniteArchiveInputsForTest, sealCurrent341FiniteWindowForTest } =
    await import("./current341-preclaim-window.mjs");
  const { ledgerPath, ledgerSha256, history } = current341FiniteArchiveInputsForTest(finiteArchive);
  const clock = new Date(), daily = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" });
  const civil = clockValue => daily.format(clockValue);
  const { scopedOccurrenceDeadline } = await import("../../worker/src/routes/catalogControlScopedNotice.js");
  const dayMs = 86_400_000, today = civil(clock);
  const date = offset => new Date(Date.parse(today + "T12:00:00.000Z") + offset * dayMs).toISOString().slice(0, 10);
  const ranges = Array.from({ length: 8 }, (_, index) => {
    const civilDate = date(index - 1), { dueAt } = scopedOccurrenceDeadline(civilDate);
    const effectiveFrom = index === 0 ? new Date(clock.getTime() - dayMs - 3_600_000).toISOString() : dueAt;
    const expiresAt = new Date(Date.parse(effectiveFrom) + (index === 0 ? 2 : 14) * 3_600_000).toISOString();
    if (civil(new Date(effectiveFrom)) !== civilDate || civil(new Date(Date.parse(expiresAt) - 1)) !== civilDate) {
      fail("FINITE_TEST_DATE_NOT_AVAILABLE");
    }
    return { civilDate, effectiveFrom, expiresAt };
  });
  if (clock.getTime() < Date.parse(ranges[1].effectiveFrom) + 30_000
    || clock.getTime() >= Date.parse(ranges[1].expiresAt) - 30 * 60_000) fail("FINITE_TEST_DAY_NOT_CURRENT");
  const fixture = await createC341PurposeTestFixture(null, { consumerInputs: true, windows: ranges, retain: true });
  const { A6_C341_SOURCE_HISTORY, A6_C341_FINITE_PILOT_DECISION, a6C341FiniteCapacity, a6FinitePilotProgrammeWindows } =
    await import("../../shared/a6FreshnessCapacity.js");
  const { hashCatalogValueSync } = await import("../../shared/catalogValueHash.js");
  const { signCatalogEnvelope } = await import("../../shared/catalogEnvelopeSignature.js");
  const { finitePilotWindowsForTest } = await import("./finite-pilot-window-fixture.mjs");
  const { prospectiveWindowPolicySha256 } = await import("../acquisition-prospective-transport-policy.mjs");
  const { qualifyC341ProgrammeInTest } = await import("../freshness-k1-pilot-purpose.mjs");
  const sourceBasis = { ...A6_C341_SOURCE_HISTORY, purposeCoreId: fixture.unsigned.purposeCoreId };
  const capacity = a6C341FiniteCapacity(sourceBasis);
  const basis = { baselineLines: sourceBasis.starts, baselineStarts: sourceBasis.starts, baselineSha256: sourceBasis.ledgerSha256 };
  const [programmeRoot] = finitePilotWindowsForTest({ ...basis, starts: ranges.map(day => day.effectiveFrom) });
  const windows = programmeRoot.programme.windows.map((day, index) => ({ ...day, ...ranges[index] }));
  Object.assign(programmeRoot, basis, { schemaVersion: 15, approvalDecision: A6_C341_FINITE_PILOT_DECISION,
    sourceBasis, programme: { ...programmeRoot.programme, windows }, expiresAt: windows[0].expiresAt,
    operatingCeilingBefore: capacity.operatingCeiling, operatingCeiling: sourceBasis.starts + 56,
    globalCeiling: capacity.globalCeiling, sourceRecordSha256: sourceBasis.recordSha256,
    capacityPolicySha256: hashCatalogValueSync(capacity) });
  programmeRoot.transportPolicySha256 = prospectiveWindowPolicySha256(programmeRoot);
  const records = a6FinitePilotProgrammeWindows(programmeRoot);
  if (programmeRoot.ledgerPath !== ledgerPath || ledgerSha256 !== sourceBasis.ledgerSha256) fail("FINITE_TEST_LEDGER_BINDING_CHANGED");
  const descriptor = await signCatalogEnvelope({ ...fixture.unsigned, programmeRootSha256: hashCatalogValueSync(records[0]) },
    fixture.signing);
  const { push } = fixture.candidate(descriptor);
  const adopter = c341DisposableSigner("c341-test-independent-programme");
  const signed = await adopter.sign({ schemaVersion: 1, type: "catalystcash-c341-k1-programme-adoption",
    adoptedAt: records[0].effectiveFrom, head: push.sha, renewalRoot, descriptorSha256: hashCatalogValueSync(descriptor),
    purposeCoreId: descriptor.purposeCoreId, sourceAuthoritySha256: records[0].approvalReceiptSha256,
    verification: { event: "PROTECTED_MAIN_PUSH", verify: "SUCCESS", freshnessKernelQualification: "SUCCESS",
      promptEvalSmoke: "SUCCESS", publication: "FAILURE" }, records: [...history, ...records] });
  fs.writeFileSync(path.join(renewalRoot, "c341-adopted-programme.json"), JSON.stringify(signed), { mode: 0o600, flag: "wx" });
  const programme = await qualifyC341ProgrammeInTest({ root: fixture.root, context: push, now: Date.now(),
    keyId: fixture.signing.keyId, publicKey: fixture.publicKey, renewalRoot,
    adoptionKeyId: adopter.keyId, adoptionPublicKey: adopter.publicKey });
  const window = await sealCurrent341FiniteWindowForTest(finiteArchive, programme, { renewalRoot });
  return { programme, window, descriptor, descriptorSha256: signed.descriptorSha256, renewalRoot, windows: records,
    allocation: { schemaVersion: 6, capacity, ledgerPath, ledgerPrefixSha256: ledgerSha256,
      ledgerPrefixRecords: 1618, ledgerPrefixStarts: 1618, globalConsumedStarts: 1618,
      futurePilotStarts: 20, futureGroupStarts: [10, 10], globalCeiling: capacity.globalCeiling,
      choiceARemainingStarts: capacity.globalCeiling - 1618 - capacity.programmeStarts - capacity.reserveStarts,
      acquisitionWindow: records[0] } };
}

function c341DisposableSigner(keyId) {
  const credentials = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const publicKey = credentials.publicKey.export({ format: "der", type: "spki" }).toString("base64url");
  return { keyId, publicKey, async sign(body) {
    const { signCatalogEnvelope } = await import("../../shared/catalogEnvelopeSignature.js");
    const privateKeyPkcs8 = credentials.privateKey.export({ format: "der", type: "pkcs8" }).toString("base64url");
    return signCatalogEnvelope(body, { keyId, privateKeyPkcs8 });
  } };
}

export function replaceC341TestWorkerMarker(source, purposeCoreId) {
  const marker = /^export const C341_WORKER_PURPOSE_CORE_ID = (?:null|"[a-f0-9]{64}");$/gmu;
  if (!/^[a-f0-9]{64}$/u.test(purposeCoreId) || [...source.matchAll(marker)].length !== 1) {
    fail("FINITE_TEST_WORKER_MODULE_CHANGED");
  }
  return source.replace(marker, "export const C341_WORKER_PURPOSE_CORE_ID = " + JSON.stringify(purposeCoreId) + ";");
}

async function prepareFiniteWorker({ finite, policy, owner, native, manifest, key, request, judge }) {
  const { DatabaseSync } = await import("node:sqlite");
  const { build } = await import("esbuild");
  const { hashCatalogValueSync } = await import("../../shared/catalogValueHash.js");
  const { sha256Canonical } = await import("../catalog-maintenance-adapter-contracts.mjs");
  const { a6IssuancePolicyHash, A6_AUTHORITY_PATH } = await import("../../shared/a6BoundedPilotAuthority.js");
  const { a6UnsignedAuthorityHash } = await import("../../shared/a6AuthorityRevocation.js");
  const { A6_SCOPED_CAPTURE_RELEASE_BINDING, a6ScopedCaptureReleasePin } = await import("../../shared/a6ScopedCaptureLiveness.js");
  const { CURRENT_REWARDS_RECORD_INVENTORY } = await import("../../shared/rewardsRecordInventoryContracts.js");
  const { PRECLAIM_WORKER_ADOPTION_FILE, PRECLAIM_WORKER_ADOPTION_KEY_ID } = await import("../freshness-pilot-protected-context.mjs");
  const { A6_WITNESS_PATH } = await import("../../worker/src/routes/catalogControlA6AuthorityWitnessSchema.js");
  const { scopedOccurrenceDeadline } = await import("../../worker/src/routes/catalogControlScopedNotice.js");
  const { testCaptureLivenessReport } = await import("./scoped-capture-liveness-fixture.mjs");
  const dir = path.join(ROOT, "worker/src/routes");
  const { purposeCoreId } = finite.descriptor;
  const compiled = await build({ bundle: true, write: false, platform: "node", format: "esm",
    stdin: { contents: 'export { handleCatalogControlRoute } from "./catalogControlRoutes.js";', resolveDir: dir },
    plugins: [{ name: "sealed-c341-finite-preclaim", setup(builder) {
      builder.onLoad({ filter: /catalogControlK1PilotPurpose\.js$/ }, ({ path: file }) => {
        if (file !== path.join(dir, "catalogControlK1PilotPurpose.js")) fail("FINITE_TEST_WORKER_MODULE_CHANGED");
        return { contents: replaceC341TestWorkerMarker(fs.readFileSync(file, "utf8"), purposeCoreId) };
      });
      builder.onLoad({ filter: /catalogSigningKeys\.js$/ }, ({ path: file }) => {
        if (file !== path.join(ROOT, "shared/catalogSigningKeys.js")) fail("FINITE_TEST_WORKER_PIN_CHANGED");
        const original = fs.readFileSync(file, "utf8");
        const pin = /(\[ACTIVE_CATALOG_SIGNING_KEY_ID\]:\s*)["'][A-Za-z0-9_-]+["']/gu;
        if ([...original.matchAll(pin)].length !== 1) fail("FINITE_TEST_WORKER_PIN_CHANGED");
        return { contents: original.replace(pin, (_match, prefix) => prefix + JSON.stringify(key.publicKey)) };
      });
      builder.onLoad({ filter: /a6FreshnessCapacity\.js$/ }, ({ path: file }) => {
        if (file !== path.join(ROOT, "shared/a6FreshnessCapacity.js")) fail("FINITE_TEST_WORKER_CAPACITY_CHANGED");
        return { contents: finiteCapacitySource };
      });
    }}],
  });
  const module = compiled.outputFiles[0].contents;
  const { handleCatalogControlRoute } = await import("data:text/javascript;base64," + Buffer.from(module).toString("base64"));
  const recordControl = Object.fromEntries(["releaseId", "bundleCanonicalHash", "manifestBytesHash", "planCanonicalHash",
    "controlContractHash", "enforcementBundleHash"].map(field => [field, native.observation.registration[field]]));
  const inventory = { recordInventory: CURRENT_REWARDS_RECORD_INVENTORY, manifestDigest: policy.manifestDigest,
    appSnapshotCommit: policy.appSnapshotCommit, selectionHash: policy.selectionHash, authorityId: request.authorityId,
    authorityEpoch: 1, cohortHash: hashCatalogValueSync(owner.cohort), genesisPolicyHash: await a6IssuancePolicyHash(policy),
    programmeRootSha256: finite.descriptor.programmeRootSha256 };
  const assignmentIdentity = hashCatalogValueSync([request.authorityId, 1, policy.selectionHash, inventory.cohortHash]);
  const [bootstrap, ...days] = finite.windows;
  const purpose = { purposeCoreId, descriptorSha256: finite.descriptorSha256, assignmentIdentity, lifecycleId: request.lifecycleId,
    mode: "ACTIVE", bootstrapFrom: bootstrap.effectiveFrom, bootstrapUntil: bootstrap.expiresAt,
    revokeFrom: bootstrap.effectiveFrom, revokeUntil: finite.descriptor.core.recoveryUntil,
    recoveryUntil: finite.descriptor.core.recoveryUntil,
    days: days.map(record => {
      const date = record.programme.windows[record.windowIndex].civilDate;
      return { date, from: record.effectiveFrom, until: record.expiresAt, monitorFrom: scopedOccurrenceDeadline(date).deadlineAt };
    }) };
  const assignment = { assignmentIdentity, authorityId: request.authorityId, authorityEpoch: 1,
    cohort: owner.cohort, cohortHash: inventory.cohortHash, denominator: 341, inventoryBinding: inventory,
    owner: owner.owner, selectionHash: policy.selectionHash, timeZone: "America/New_York",
    windowStart: purpose.days[0].date, windowEnd: purpose.days.at(-1).date };
  const databaseFile = path.join(finite.renewalRoot, "finite-worker-TEST.sqlite");
  fs.closeSync(fs.openSync(databaseFile, "wx", 0o600));
  const database = new DatabaseSync(databaseFile);
  const migrations = path.join(ROOT, "worker/migrations");
  for (const file of fs.readdirSync(migrations).filter(name => /^00(?:29|3[0-9])_/u.test(name)).sort()) {
    database.exec(fs.readFileSync(path.join(migrations, file), "utf8"));
  }
  database.function("strftime", { varargs: true }, (format, value) => {
    if (format !== "%Y-%m-%dT%H:%M:%fZ" || value !== "now") fail("FINITE_TEST_SQL_CLOCK_CHANGED");
    return new Date().toISOString();
  });
  const DB = { prepare(sql) {
    let args = [];
    const statement = { bind(...values) { args = values; return statement; },
      async first() { return database.prepare(sql).get(...args) ?? null; },
      async all() { return { results: database.prepare(sql).all(...args) }; },
      async run() { return { success: true, meta: { changes: Number(database.prepare(sql).run(...args).changes) } }; } };
    return statement;
  }, async batch(statements) {
    database.exec("BEGIN IMMEDIATE");
    try {
      const results = [];
      for (const statement of statements) results.push(await statement.run());
      database.exec("COMMIT");
      return results;
    } catch (error) {
      database.exec("ROLLBACK");
      throw error;
    }
  }};
  const recordEnv = { releaseId: "RELEASE_ID", bundleCanonicalHash: "BUNDLE_CANONICAL_HASH", manifestBytesHash: "MANIFEST_BYTES_HASH",
    planCanonicalHash: "PLAN_CANONICAL_HASH", controlContractHash: "CONTRACT_HASH", enforcementBundleHash: "ENFORCEMENT_BUNDLE_HASH" };
  const readinessHashes = fs.readFileSync(path.join(dir, "catalogControlSchema.js"), "utf8").matchAll(
    /\["([A-Za-z0-9]+Hash)", "(CATALOG_CONTROL_[A-Z_]+_HASH)"\]/gu,
  );
  const readiness = Object.fromEntries([...readinessHashes].map(([, field, binding]) => [binding,
    native.governed.bindingReceipt[field] ?? sha256Canonical(["disposable-readiness", field, policy.releaseBindingHash])]));
  const tokens = Object.fromEntries(["authority", "control", "heartbeat", "status", "liveness", "report"].map(role =>
    [role, crypto.randomBytes(36).toString("base64url")]));
  const env = { ...readiness, DB, CATALOG_A6_AUTHORITY_TOKEN: tokens.authority, CATALOG_A6_AUTHORITY_CONTROL_TOKEN: tokens.control,
    CATALOG_CONTROL_HEARTBEAT_TOKEN: tokens.heartbeat, CATALOG_CONTROL_STATUS_TOKEN: tokens.status,
    CATALOG_CONTROL_CAPTURE_LIVENESS_TOKEN: tokens.liveness, CATALOG_CONTROL_SCOPED_REPORT_TOKEN: tokens.report,
    CATALOG_A6_ISSUANCE_POLICY_JSON: JSON.stringify(policy),
    CATALOG_CONTROL_APP_SNAPSHOT_COMMIT: policy.appSnapshotCommit,
    CATALOG_CONTROL_RELEASE_BINDING_RECEIPT_CANONICAL_HASH: policy.releaseBindingReceiptCanonicalHash,
    CATALOG_CONTROL_RELEASE_ID: "offline-bounded-governed", CATALOG_CONTROL_RELEASE_VERIFIED_AT: bootstrap.effectiveFrom,
    CATALOG_CONTROL_ARTIFACT_COUNT: "9", CATALOG_CONTROL_SURFACE_COUNT: "1", CATALOG_CONTROL_COMPONENT_COUNT: "2",
    CATALOG_CONTROL_ADAPTER_STATUS: "FULL_PASS", CATALOG_CONTROL_ADAPTER_CURRENT: "true",
    CATALOG_CONTROL_ADAPTER_FULL_PASS_COUNT: "1", CATALOG_CONTROL_ADAPTER_BLOCKED_COUNT: "0",
    CATALOG_CONTROL_ADAPTER_MIGRATION_REQUIRED_COUNT: "0", CATALOG_CONTROL_ADAPTER_REVIEW_READY_COUNT: "0",
    CATALOG_SIGNING_KEY_ID: key.keyId, CATALOG_SIGNING_P256_PRIVATE_KEY_PKCS8_B64URL: key.privateKeyPkcs8,
    CF_VERSION_METADATA: { id: crypto.randomUUID(), tag: "C341-disposable-finite-TEST", timestamp: bootstrap.effectiveFrom },
    CATALOG_PUBLIC_SOURCE_CANONICAL_HASH: finite.descriptor.core.catalogSha256,
    DISCORD_CATALOG_CONTROL_WEBHOOK_URL: "https://discord.com/api/webhooks/123456789012345678/disposable",
    CATALOG_K1_SUPERVISED_PILOT_PURPOSE_SHA256: JSON.stringify(purpose),
    CATALOG_CONTROL_SCOPED_STANDING_CONFIG: JSON.stringify(assignment),
    [A6_SCOPED_CAPTURE_RELEASE_BINDING]: a6ScopedCaptureReleasePin(policy),
    ...Object.fromEntries(Object.entries(recordEnv).map(([name, binding]) => ["CATALOG_RECORD_CONTROL_" + binding, recordControl[name]])),
    RATE_LIMITER: { idFromName: value => value, get: () => ({ fetch: async () => Response.json({ allowed: true }) }) } };
  const endpoint = "https://api.catalystcash.test";
  const intoWorker = (incoming, working = env) =>
    handleCatalogControlRoute({ request: incoming, url: new URL(incoming.url), env: working });
  const route = async (pathname, credential, body) => {
    const incoming = new Request(endpoint + pathname, { method: body ? "POST" : "GET",
      headers: { Authorization: "Bearer " + credential, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined });
    const result = await intoWorker(incoming);
    return { status: result.status, value: await result.json() };
  };
  const witness = () => route(A6_WITNESS_PATH + "?challenge=" + crypto.randomBytes(32).toString("hex"), tokens.status);
  const RealDate = globalThis.Date, bootMs = RealDate.parse(bootstrap.effectiveFrom) + 45 * 60_000;
  const shiftedAt = RealDate.now();
  globalThis.Date = class extends RealDate {
    static now() { return bootMs + RealDate.now() - shiftedAt; }
    constructor(...args) { super(...(args.length ? args : [bootMs + RealDate.now() - shiftedAt])); }
  };
  try {
    const absent = await witness();
    if (absent.status !== 503 || absent.value.authorityState !== "ABSENT" || !same(absent.value.runtimeVersion, env.CF_VERSION_METADATA)) {
      fail("FINITE_TEST_WORKER_WINDOW_ZERO_ABSENT_REQUIRED");
    }
    const liveness = await testCaptureLivenessReport({ policy, policyHash: inventory.genesisPolicyHash,
      sourceGroups: manifest.sourceGroups, attemptId: "finite-c341-signed-window-zero-TEST",
      completedAt: new Date(bootMs - 1000).toISOString(), judge: { credentialId: policy.roleKeys.judge.credentialId, privateKey: judge } });
    const saved = await route("/api/admin/catalog-control/capture-liveness", tokens.liveness, liveness);
    if (saved.status !== 201) fail("FINITE_TEST_WORKER_LIVENESS_" + (saved.value.error ?? saved.status));
  } finally {
    globalThis.Date = RealDate;
  }
  const issued = await route(A6_AUTHORITY_PATH, tokens.authority, request);
  if (issued.status !== 201) fail("FINITE_TEST_WORKER_GENESIS_" + (issued.value.error ?? issued.status));
  const adoption = c341DisposableSigner(PRECLAIM_WORKER_ADOPTION_KEY_ID);
  let credentialReads = 0, witnessReads = 0;
  const release = { purposeCoreId, descriptorSha256: finite.descriptorSha256, assignmentSha256: sha256Canonical(assignment),
    moduleSha256: hash(module), bindingsSha256: sha256Canonical({ purpose, assignment, recordControl }),
    releaseReadbackSha256: sha256Canonical({ runtime: env.CF_VERSION_METADATA, recordControl }),
    rollbackTargetSha256: sha256Canonical({ mode: "RECOVERY_READ_ONLY", purposeCoreId, scope: "TEST_ONLY" }),
    runtimeVersionId: env.CF_VERSION_METADATA.id };
  const adoptionFile = path.join(finite.renewalRoot, PRECLAIM_WORKER_ADOPTION_FILE);
  const makePacket = async (preclaim, localAuthority) => {
    const observed = await witness(), row = observed.value;
    if (observed.status !== 503 || row.authorityState !== "ACTIVE"
      || row.authority.unsignedAuthorityHash !== await a6UnsignedAuthorityHash(localAuthority)
      || !same(row.runtimeVersion, env.CF_VERSION_METADATA) || !same(row.recordControl, recordControl)) {
      fail("FINITE_TEST_WORKER_WITNESS_ADMISSION_CHANGED");
    }
    const expected = Object.fromEntries(["runtimeVersion", "publicCatalogCanonicalHash", "recordControl", "selection",
      "authority", "floor", "policyBindings"].map(field => [field, row[field]]));
    const { input, renewal, environment } = preclaim;
    return adoption.sign({ schemaVersion: 1, type: "pilot-worker-expected-adoption",
      adoptedAt: new Date().toISOString(), expiresAt: expected.authority.validUntil,
      bindings: { renewalRoot: input.root, stateRoot: renewal.stateRoot, selectionRoot: environment.scopedRun.selectionRoot,
        ownerPrincipalId: renewal.ownerPrincipalId, ownerEpoch: renewal.ownerEpoch, scope: policy.scope,
        configSha256: renewal.configSha256, descriptorSha256: environment.descriptorSha256,
        implementationCommit: renewal.implementationCommit, implementationInputDigest: renewal.implementationInputDigest,
        appSnapshotCommit: renewal.appSnapshotCommit,
        applicationInputDigest: (await import("../freshness-exact-tuple.mjs")).captureExactInputs(
          environment.runtime.applicationCheckout, renewal.appSnapshotCommit).digest },
      expected, c341Release: release, review: { independentReviewSha256: sha256Canonical(["TEST", "review", release]),
        humanDecisionSha256: sha256Canonical(["TEST_NO_HUMAN_APPROVAL", release]) } });
  };
  const publishPacket = packet => {
    const temporary = adoptionFile + ".TEST-next";
    const fd = fs.openSync(temporary, "wx", 0o600);
    try { fs.writeFileSync(fd, JSON.stringify(packet)); fs.fsyncSync(fd); }
    finally { fs.closeSync(fd); }
    fs.renameSync(temporary, adoptionFile);
    const dirname = fs.openSync(path.dirname(adoptionFile), "r");
    try { fs.fsyncSync(dirname); } finally { fs.closeSync(dirname); }
    return hash(fs.readFileSync(adoptionFile));
  };
  const readback = Object.freeze({ makePacket, publishPacket, programme: finite.programme,
    pins: { [adoption.keyId]: adoption.publicKey }, key: { [key.keyId]: key.publicKey }, close: () => database.close(),
    counters: () => ({ credentialReads, witnessReads,
      issuances: database.prepare("SELECT COUNT(*) AS n FROM a6_authority_issuances").get().n,
      controls: database.prepare("SELECT COUNT(*) AS n FROM a6_authority_controls").get().n }),
    witnessDependencies: wrongVersion => ({ pinnedKeys: { [key.keyId]: key.publicKey }, clock: () => new Date(),
      randomBytes: crypto.randomBytes,
      readCredential(ref) {
        if (ref !== "keychain:TEST-status") fail("FINITE_TEST_STATUS_REFERENCE_REQUIRED");
        credentialReads++;
        return tokens.status;
      },
      async fetch(url, options) {
        if (new URL(url).origin !== endpoint || new URL(url).pathname !== A6_WITNESS_PATH || options.method !== "GET"
          || options.redirect !== "error") fail("FINITE_TEST_WITNESS_ROUTE_REQUIRED");
        witnessReads++;
        const actual = await intoWorker(new Request(url, options), wrongVersion
          ? { ...env, CF_VERSION_METADATA: { ...env.CF_VERSION_METADATA, id: crypto.randomUUID() } } : env);
        Object.defineProperty(actual, "url", { value: url });
        return actual;
      } }) });
  return { admission: issued.value.authority, readback, async supersede(control, unsigned) {
    const result = await route("/api/admin/catalog-control/a6-authority-control", tokens.control, { control, successorAuthority: unsigned });
    if (result.status !== 201) fail("FINITE_TEST_WORKER_SUCCESSOR_" + (result.value.error ?? result.status));
    return { control: result.value.control, admission: result.value.successorAuthority };
  } };
}
