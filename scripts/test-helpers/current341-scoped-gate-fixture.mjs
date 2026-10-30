// Fixed source-only TEST preparation. Import authority/allocator producers only after the child's authenticated data hook.
import fs from "node:fs";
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
  for (const [name, source] of [["gate-basis-manifest.json", "manifest.json"], ["gate-basis-tuple.json", "local-maintenance-inputs.json"]]) {
    fs.writeFileSync(path.join(root, name), fs.readFileSync(path.join(evidenceRoot, "current341-reconciled-8dfe771b-C230", source)), { flag: "wx", mode: 0o600 });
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
  const verified = await authenticateCurrent341ScopedGate(c);
  const { sha256Canonical } = await import("../catalog-maintenance-adapter-contracts.mjs");
  const { signCatalogEnvelope } = await import("../../shared/catalogEnvelopeSignature.js");
  const { a6PilotScopeNameForRecords } = await import("../../shared/a6PilotScopes.js");
  const { buildA6AuthorityCore, createA6RolePacket, assembleA6AuthorityRequest } = await import("../a6-authority-issuance.mjs");
  const { signTestStandingPolicy } = await import("./a6-standing-test-signer.mjs");
  const { createOfflineRoleAuthority } = await import("./bounded-offline.mjs");
  const { initializeA6AuthorityRevocationFloor } = await import("../a6-authority-revocation-floor.mjs");
  const { initializeCalendar } = await import("../freshness-calendar-owner.mjs");
  const { initializeScopedOccurrenceState } = await import("../freshness-scoped-occurrence.mjs");
  const root = c.root, now = new Date(), manifest = verified.manifest, stage = verified.stage, capacity = c.data.descriptor.testCapacity;
  for (const name of ["protected-selector", "maintenance", "scoped-admission-state", "scoped-execution-state", "gate-bundle"])
    fs.mkdirSync(path.join(root, name), { mode: 0o700 });
  const releaseBundle = path.join(root, "gate-bundle"), releaseBinding = path.join(root, "gate-binding.json");
  fs.writeFileSync(releaseBinding, "{\"syntheticGateOnly\":true}\n", { flag: "wx", mode: 0o600 });
  const releaseBindingHash = hash(fs.readFileSync(releaseBinding)), prefix = fs.readFileSync(capacity.ledgerPath);
  const allocation = { schemaVersion: 3, type: "a6-pilot-start-allocation", allocationId: "test-scoped-gate-allocation",
    appSnapshotCommit: c.tuple.application.commit, manifestDigest: manifest.manifestDigest, runtimeRootHash: c.productionRuntimeRootHash,
    selectionHash: stage.selectionHash, sourceGroupsHash: sha256Canonical(manifest.sourceGroups), releaseBindingHash,
    ledgerPath: capacity.ledgerPath, ledgerPrefixSha256: hash(prefix), ledgerPrefixRecords: 884, ledgerPrefixStarts: 884,
    globalConsumedStarts: 884, pilotConsumedStarts: 0, groupConsumedStarts: [0, 0], futurePilotStarts: 4, futureGroupStarts: [2, 2],
    choiceARemainingStarts: 263, reserveStarts: 31, globalCeiling: 1250, capacity };
  const scope = a6PilotScopeNameForRecords(manifest.selectedRecords.map(row => row.recordId));
  const validFrom = new Date(now.getTime() - 30000).toISOString(), validUntil = new Date(now.getTime() + 25 * 60000).toISOString();
  const role = await createOfflineRoleAuthority(root, { ...allocation, scope, lifecycleId: "a6-" + releaseBindingHash,
    authorityId: "a6-" + releaseBindingHash + "-e1", authorityEpoch: 1, validFrom, validUntil, releaseBundle, releaseBinding });
  const roles = { ...role.roles, appSignerKeyId: "catalog-p256-2026-07-30",
    revocationAuthorityId: "test-revocation-authority", watcherPrincipalId: "test-gate-watcher" };
  const roleKeys = Object.fromEntries(Object.entries(role.standingRoleKeys).map(([name, key]) =>
    [name, { credentialId: key.credentialId, principalId: key.principalId, publicKeySpkiBase64: key.publicKeySpkiBase64,
      trustStoreSha256: role.trustStoreCanonicalHash, validFrom: key.validFrom, validUntil: key.validUntil }]));
  const watcherEnvironment = { CATALOG_OFFICIAL_HOST_TRUST_STORE_PATH: role.trustStorePath,
    CATALOG_OFFICIAL_HOST_TRUST_STORE_SHA256: role.trustStoreCanonicalHash,
    CATALOG_WATCHER_TRANSPORT_SIGNING_KEY_PATH: path.join(root, "unused-test-watcher-key"),
    CATALOG_WATCHER_TRANSPORT_TRUST_STORE_PATH: path.join(root, "unused-test-watcher-trust"),
    CATALOG_WATCHER_TRANSPORT_TRUST_STORE_SHA256: "8".repeat(64) };
  const policy = { schemaVersion: 2, type: "a6-bounded-pilot-issuance-policy", scope,
    appSnapshotCommit: allocation.appSnapshotCommit, manifestDigest: allocation.manifestDigest, runtimeRootHash: allocation.runtimeRootHash,
    selectionHash: allocation.selectionHash, sourceGroupsHash: allocation.sourceGroupsHash, releaseBindingHash,
    releaseBindingReceiptCanonicalHash: "5".repeat(64), watcherTrustHash: "6".repeat(64), watcherPrincipalId: roles.watcherPrincipalId,
    ledgerPath: capacity.ledgerPath, stateRoot: path.join(root, "scoped-admission-state"), releaseBundle, releaseBinding, roles, roleKeys,
    watcherEnvironment, allocation, standingPolicy: { pending: true },
    budget: { baselineStarts: 884, choiceARemainingStarts: 263, globalCeiling: 1250, pilotMaxStarts: 4, sourceGroupMaxStarts: 2, reserveStarts: 31 },
    validity: { authorityMaxSeconds: 3600, clockSkewSeconds: 300, judgeMaxSeconds: 1800, reviewerMaxSeconds: 3600 } };
  policy.standingPolicy = await signTestStandingPolicy(policy, { owner: "scoped-test-owner", now, windowStart: capacity.effectiveFrom,
    windowEnd: capacity.expiresAt, maxRenewals: 1 });
  const core = buildA6AuthorityCore(policy, { now });
  const contextFor = name => ({ privateKey: role.standingSigners[name], trustedKey: { ...role.standingRoleKeys[name],
    publicKey: crypto.createPublicKey({ key: Buffer.from(roleKeys[name].publicKeySpkiBase64, "base64"), format: "der", type: "spki" }),
    validFromMs: Date.parse(roleKeys[name].validFrom), validUntilMs: Date.parse(roleKeys[name].validUntil) },
    trustStore: { canonicalHash: role.trustStoreCanonicalHash } });
  const reviewerPacket = await createA6RolePacket({ policy, authorityCore: core, role: "reviewer", context: contextFor("reviewer"), now });
  const judgePacket = await createA6RolePacket({ policy, authorityCore: core, role: "judge", context: contextFor("judge"), reviewerPacket, now });
  const request = await assembleA6AuthorityRequest({ policy, authorityCore: core, reviewerPacket, judgePacket, now });
  const key = async keyId => {
    const pair = await crypto.webcrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
    const secret = Buffer.from(await crypto.webcrypto.subtle.exportKey("pkcs8", pair.privateKey)).toString("base64url");
    const publicKey = Buffer.from(await crypto.webcrypto.subtle.exportKey("spki", pair.publicKey)).toString("base64url");
    return { keyId, publicKey, sign: value => signCatalogEnvelope(value, { keyId, privateKeyPkcs8: secret }) };
  };
  const a = await key("catalog-p256-2026-07-30"), b = await key("test-scoped-gate");
  const owner = { admissionKeys: { [a.keyId]: a.publicKey }, executionKeyId: b.keyId, executionPublicKey: b.publicKey,
    offlineTransport: { bodies: Object.fromEntries(manifest.sourceGroups.map(row => [row.sourceUrl, "TEST gate body; never transported"])),
      log: path.join(root, "scoped-dispatches.jsonl") }, owner: "scoped-test-owner", ownerEpoch: 1,
    cohort: manifest.selectedRecords.map(row => row.recordId).sort() };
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
  return { bootstrap, pins, owner, admission, execution, policy, prefix, signExecution: b.sign };
}
