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
  const overlays = new Map(Object.entries(rebuilt.modules)
    .map(([name, code]) => [pathToFileURL(path.join(ROOT, name)).href, { original: sources[name], code }]));
  const { executableInputSourceBytes } = await import("../executable-runtime-inputs.mjs");
  for (const [runtime, pins] of Object.entries(c.runtimeOverlay)) {
    if (!Object.hasOwn(rebuilt.modules, pins.source)) fail("CUTOVER_TEST_OVERLAY_CHANGED");
    const original = executableInputSourceBytes(runtime, sources[pins.source]);
    const code = executableInputSourceBytes(runtime, Buffer.from(rebuilt.modules[pins.source]));
    if (hash(original) !== pins.originalSha256 || hash(code) !== pins.executingTestSha256)
      fail("CUTOVER_TEST_OVERLAY_CHANGED");
    const url = pathToFileURL(path.join(c.gate.runtimeRoot, runtime)).href;
    overlays.set(url, { original, code });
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

async function preparePreclaimInputs({ c, stage, manifest, native, policy, owner }) {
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
  const testWindow = await prepareCurrent341PreclaimWindowForTest(c.root, c.data.descriptor.fixtureAt);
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
    || typeof nativePreclaim !== "boolean") fail("FIXED_NODE_TEST_REQUIRED");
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
  const root = c.root, now = new Date(), manifest = verified.manifest, stage = verified.stage, capacity = c.data.descriptor.testCapacity;
  for (const name of ["protected-selector", "maintenance", "scoped-admission-state", "scoped-execution-state", "gate-bundle"])
    fs.mkdirSync(path.join(root, name), { mode: 0o700 });
  const native = nativePreclaim ? await prepareNativePreclaimFixture({ c, stage, manifest }) : null;
  const releaseBundle = native?.governed.bundle ?? path.join(root, "gate-bundle");
  const releaseBinding = native?.governed.binding ?? path.join(root, "gate-binding.json");
  if (!native) fs.writeFileSync(releaseBinding, "{\"syntheticGateOnly\":true}\n", { flag: "wx", mode: 0o600 });
  const releaseBindingHash = hash(fs.readFileSync(releaseBinding)), prefix = fs.readFileSync(capacity.ledgerPath);
  const allocation = { schemaVersion: 3, type: "a6-pilot-start-allocation", allocationId: "test-scoped-gate-allocation",
    appSnapshotCommit: c.tuple.application.commit, manifestDigest: manifest.manifestDigest, runtimeRootHash: c.productionRuntimeRootHash,
    selectionHash: stage.selectionHash, sourceGroupsHash: sha256Canonical(manifest.sourceGroups), releaseBindingHash,
    ledgerPath: capacity.ledgerPath, ledgerPrefixSha256: hash(prefix), ledgerPrefixRecords: 884, ledgerPrefixStarts: 884,
    globalConsumedStarts: 884, pilotConsumedStarts: 0, groupConsumedStarts: [0, 0], futurePilotStarts: 4, futureGroupStarts: [2, 2],
    choiceARemainingStarts: 263, reserveStarts: 31, globalCeiling: 1250, capacity };
  const scope = a6PilotScopeNameForRecords(manifest.selectedRecords.map(row => row.recordId));
  const validFrom = new Date(now.getTime() - 30000).toISOString(), validUntil = new Date(now.getTime() + 25 * 60000).toISOString();
  const key = async keyId => {
    const pair = await crypto.webcrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
    const secret = Buffer.from(await crypto.webcrypto.subtle.exportKey("pkcs8", pair.privateKey)).toString("base64url");
    const publicKey = Buffer.from(await crypto.webcrypto.subtle.exportKey("spki", pair.publicKey)).toString("base64url");
    return { keyId, publicKey,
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
    ledgerPath: capacity.ledgerPath, stateRoot: native?.native.stateRoot ?? path.join(root, "scoped-admission-state"),
    releaseBundle, releaseBinding, roles, roleKeys,
    watcherEnvironment, allocation, standingPolicy: { pending: true },
    budget: { baselineStarts: 884, choiceARemainingStarts: 263, globalCeiling: 1250, pilotMaxStarts: 4, sourceGroupMaxStarts: 2, reserveStarts: 31 },
    validity: { authorityMaxSeconds: 3600, clockSkewSeconds: 300, judgeMaxSeconds: 1800, reviewerMaxSeconds: 3600 } };
  policy.standingPolicy = await signTestStandingPolicy(policy, { owner: "scoped-test-owner", now, windowStart: capacity.effectiveFrom,
    windowEnd: capacity.expiresAt, maxRenewals: 1 });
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
  const bootstrap = await bootstrapScopedQualification(pins);
  const admission = await a.sign(request), execution = await b.sign({ ...request, mode: "OFFLINE_QUALIFICATION",
    stateRoot: path.join(root, "scoped-execution-state"), roles: { ...roles, appSignerKeyId: b.keyId },
    offlineTransport: owner.offlineTransport, qualificationPublicKey: b.publicKey });
  for (const [file, value] of [["scoped-admission.json", admission], ["scoped-execution.json", execution], ["scoped-policy.json", policy]])
    fs.writeFileSync(path.join(root, file), JSON.stringify(value), { flag: "wx", mode: 0o600 });
  for (const authority of [admission, execution]) await initializeA6AuthorityRevocationFloor({
    root: path.join(authority.stateRoot, "a6-authority-revocations"), authority });
  initializeCalendar(path.join(root, "maintenance"), { owner: owner.owner, now: now.toISOString() });
  initializeScopedOccurrenceState(path.join(root, "maintenance"), { owner: owner.owner, now: now.toISOString() });
  if (!same(fs.readFileSync(capacity.ledgerPath), prefix)) fail("UNEXPECTED_SOURCE_START");
  const result = { bootstrap, pins, owner, admission, execution, policy, prefix, signExecution: b.sign };
  if (!confinedCutover) return result;
  const { a6UnsignedAuthorityHash, a6AuthorityControlHash, verifySignedA6AuthorityControl } = await import("../../shared/a6AuthorityRevocation.js");
  const floorRoot = path.join(execution.stateRoot, "a6-authority-revocations");
  const { verifyA6RuntimeRevocationFloor } = await import(pathToFileURL(path.join(c.gate.runtimeRoot,
    "lib/a6-authority-revocation-floor.mjs")).href);
  let used = false;
  const makeSuccessor = async () => {
    if (used || !process.env.NODE_TEST_CONTEXT || !same(fs.readFileSync(capacity.ledgerPath), prefix)) fail("CUTOVER_TEST_SUCCESSOR_REFUSED");
    used = true;
    const at = new Date(), admissionHash = await a6UnsignedAuthorityHash(admission), executionHash = await a6UnsignedAuthorityHash(execution);
    const unsigned = await newAuthority(at, { authorityEpoch: 2, predecessorUnsignedAuthorityHash: admissionHash });
    const nextAdmission = await a.sign(unsigned);
    const nextExecution = await b.sign({ ...unsigned, mode: "OFFLINE_QUALIFICATION",
      supersedes: { ...unsigned.supersedes, unsignedAuthorityHash: executionHash },
      stateRoot: execution.stateRoot, roles: execution.roles, offlineTransport: owner.offlineTransport, qualificationPublicKey: b.publicKey });
    const prior = { authorityId: admission.authorityId, authorityEpoch: 1, unsignedAuthorityHash: admissionHash };
    const control = await buildA6AuthorityControlRequest({ policy, authority: admission,
      successorAuthority: nextAdmission, floor: { sequence: 0, controlHash: null, active: prior },
      action: "SUPERSEDE", pinnedKeys: owner.admissionKeys, now: at });
    const admissionControl = await a.sign(control);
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
  const preclaim = native ? await preparePreclaimInputs({ c, stage, manifest, native, policy, owner }) : null;
  return Object.freeze({ bootstrap, pins, owner, admission, execution, policy, prefix, makeSuccessor,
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
