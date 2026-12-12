// Fixed local TEST bootstrap. Only the qualification owner supplies pins; never request JSON.
import fs from "node:fs";
import path from "node:path";
import { types } from "node:util";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildDisposableContract, buildDisposableSelector, canonicalHash, deriveDisposableManifest,
  sha256, verifyReviewedCandidate } from "../disposable-governed-tuple.mjs";
import { verifyExactTuple } from "../freshness-exact-tuple.mjs";
import { buildCurrent341TestDerivative, authenticateCurrent341TestDerivative } from "./current341-test-derivative.mjs";

import { authenticateScopedAuthorityPair } from "./scoped-authority-pair.mjs";
import { admitAuthenticatedScopedOccurrence } from "../freshness-scoped-admission.mjs";
import { scopedOccurrenceStatus } from "../freshness-scoped-occurrence.mjs";
import { calendarStatus, verifyLocalOwnerClaim } from "../freshness-calendar-owner.mjs";
import { scopedClaimAuthorityEvidence } from "../freshness-scoped-authority-evidence.mjs";
import { verifyCatalogEnvelopeSignature } from "../../shared/catalogEnvelopeSignature.js";
import { a6UnsignedAuthorityHash, verifySignedA6Authority } from "../../shared/a6AuthorityRevocation.js";
import { pilotInventoryContract } from "../../shared/a6PilotInventory.js";
import { validCurrentScopedInventoryBinding } from "../../shared/a6ScopedInventoryBinding.js";
import { isC341FinitePilotWindow } from "../../shared/a6FreshnessCapacity.js";

const capabilities = new WeakMap(), executionCapabilities = new WeakMap(), consumedClaims = new Set();
const HELPER = "scripts/test-helpers/scoped-qualification-bootstrap.mjs";
const PROFILE = "OPAQUE_POSTSTAGE_GATE_ONLY", RUNTIME_PROFILE = "OPAQUE_POSTSTAGE_SCOPED_RUNTIME_ONLY";
const scopedSources = [HELPER, "scripts/test-helpers/scoped-authority-pair.mjs",
  "scripts/freshness-scoped-admission.mjs", "scripts/freshness-scoped-occurrence.mjs",
  "scripts/freshness-scoped-authority-evidence.mjs", "scripts/freshness-calendar-owner.mjs",
  "scripts/a6-authority-revocation-floor.mjs", "scripts/runtime-patches/bounded-executable/revocation-floor.mjs"];
const SELECTOR = "scripts/disposable-option-b-protected-selection.mjs";
const CONTRACT = "scripts/disposable-option-b-installation-contract.mjs";
const LOCAL = path.resolve(fileURLToPath(new URL("../../", import.meta.url)));
const fail = code => { throw new Error(code); };
function directory(root) {
  if (typeof root !== "string" || path.resolve(root) !== root || fs.realpathSync(root) !== root
    || !fs.lstatSync(root).isDirectory()) fail("SCOPED_QUALIFICATION_PATH_ESCAPE");
}
function regular(root, name) {
  if (typeof name !== "string" || path.isAbsolute(name) || name.split(path.sep).includes("..")) fail("SCOPED_QUALIFICATION_PATH_ESCAPE");
  const file = path.join(root, name);
  if (!file.startsWith(root + path.sep) || fs.realpathSync(file) !== file) fail("SCOPED_QUALIFICATION_PATH_ESCAPE");
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.nlink !== 1 || stat.uid !== process.getuid()) fail("SCOPED_QUALIFICATION_UNSAFE_FILE");
  return fs.readFileSync(file);
}
export async function bootstrapScopedQualification(pins, { moduleURL, finiteArchive = null } = {}) {
  // Clone before any await. Neither adjacent receipts nor module exports establish trust.
  const pinned = ownData(pins);
  const { implementationRoot, applicationRoot, candidateRoot, runtimeRootHash, manifestDigest,
    originalManifest, manifestFile, exactTuple, ledgerPath = null, current341Test = null, scopedTestOwner = null } = pinned ?? {};
  if (!exactTuple || !/^[a-f0-9]{64}$/.test(exactTuple.digest)
    || !/^[a-f0-9]{64}$/.test(runtimeRootHash) || !/^[a-f0-9]{64}$/.test(manifestDigest)) fail("SCOPED_QUALIFICATION_INDEPENDENT_PINS_REQUIRED");
  if (scopedTestOwner !== null) {
    if (!current341Test || implementationRoot !== LOCAL || import.meta.url !== pathToFileURL(path.join(LOCAL, HELPER)).href)
      fail("SCOPED_TEST_CANONICAL_HELPER_REQUIRED");
    validateOwner(scopedTestOwner, current341Test.root);
  }
  const readFiniteLedger = finiteArchive === null ? null : async () => {
    if (!process.env.NODE_TEST_CONTEXT || !scopedTestOwner?.nativePreclaimStateRoot) fail("SCOPED_TEST_FINITE_ARCHIVE_REQUIRED");
    const { current341FiniteArchiveInputsForTest } = await import("./current341-preclaim-window.mjs");
    const ledger = current341FiniteArchiveInputsForTest(finiteArchive);
    if (ledger.ledgerPath !== path.join(path.dirname(current341Test.root), "finite-c328-TEST", "TEST-acquisition-ledger.jsonl"))
      fail("SCOPED_TEST_FINITE_ARCHIVE_REQUIRED");
    return ledger;
  };
  await readFiniteLedger?.();
  for (const root of [implementationRoot, applicationRoot, candidateRoot]) directory(root);
  const expectedURL = pathToFileURL(path.join(implementationRoot, SELECTOR)).href;
  if (moduleURL !== undefined && moduleURL !== expectedURL) fail("SCOPED_QUALIFICATION_MODULE_SUBSTITUTED");
  const verify = async () => {
    for (const root of [implementationRoot, applicationRoot, candidateRoot]) directory(root);
    // Reconstruction uses these trusted local functions, not executable code from
    // an unverified module. Refuse a stale qualification of their dependencies.
    for (const name of ["scripts/disposable-governed-tuple.mjs", "scripts/freshness-exact-tuple.mjs",
      "scripts/catalog-maintenance-adapter-contracts.mjs", ...(scopedTestOwner ? scopedSources : []), ...(current341Test ? [
        "scripts/test-helpers/current341-test-derivative.mjs", "scripts/test-helpers/current884-test-data.mjs"] : [])]) {
      if (!regular(implementationRoot, name).equals(fs.readFileSync(path.join(LOCAL, name)))) fail("SCOPED_QUALIFICATION_BOOTSTRAP_SOURCE_CHANGED");
    }
    verifyExactTuple({ tuple: exactTuple, applicationRoot, implementationRoot, runtimeRoot: candidateRoot });
    const reviewed = await verifyReviewedCandidate({ candidateRoot, implementationRoot, applicationRoot, exactTuple });
    if (reviewed.rootHash !== runtimeRootHash) fail("SCOPED_QUALIFICATION_RUNTIME_CHANGED");
    const testOptions = current341Test === null ? null : { ...current341Test, applicationRoot,
      implementationRoot, candidateRoot, exactTuple };
    const runtime = globalThis[Symbol.for("CatalystCash.current884.runtimeTest")];
    const originalFullContext = testOptions && runtime?.anchor?.originalFullRegistrationTest === true
      && runtime.root === testOptions.root && runtime.candidateRoot === candidateRoot
      && runtime.implementationRoot === implementationRoot && runtime.tuple?.digest === exactTuple.digest ? runtime : null;
    const built = testOptions ? await buildCurrent341TestDerivative(testOptions, originalFullContext) : null;
    const manifest = built ? built.manifest : deriveDisposableManifest(originalManifest, reviewed, { ledgerPath });
    const current341TestCapability = built ? await authenticateCurrent341TestDerivative(built.bytes, testOptions, originalFullContext) : null;
    if (manifest.manifestDigest !== manifestDigest || typeof manifestFile !== "string"
      || path.resolve(manifestFile) !== manifestFile) fail("SCOPED_QUALIFICATION_MANIFEST_CHANGED");
    const manifestBytes = regular(path.dirname(manifestFile), path.basename(manifestFile));
    if (canonicalHash(JSON.parse(manifestBytes)) !== canonicalHash(manifest)) fail("SCOPED_QUALIFICATION_MANIFEST_CHANGED");
    const selector = buildDisposableSelector({ source: path.join(implementationRoot, "scripts/option-b-protected-selection.mjs"),
      rootHash: runtimeRootHash, manifestDigest, exactTuple, current341TestCapability,
      current341ScopedTestProfile: scopedTestOwner ? (scopedTestOwner.profile || PROFILE) : null });
    const contract = buildDisposableContract({ source: path.join(implementationRoot, "scripts/option-b-installation-contract.mjs"),
      rootHash: runtimeRootHash, manifestDigest, exactTuple });
    // Generated files are intentionally excluded from the exact tracked inventory.
    if (!regular(implementationRoot, SELECTOR).equals(Buffer.from(selector.content))) fail("SCOPED_QUALIFICATION_SELECTOR_CHANGED");
    if (!regular(implementationRoot, CONTRACT).equals(Buffer.from(contract.content))) fail("SCOPED_QUALIFICATION_CONTRACT_CHANGED");
    return { selectorHash: selector.generatedHash, contractHash: contract.generatedHash,
      runtimeRootHash, manifestDigest, manifestFileHash: sha256(manifestBytes), tupleDigest: exactTuple.digest };
  };
  const evidence = await verify();
  // No data URL: preserve the qualified implementation's relative dependency graph.
  const selector = await import(expectedURL);
  await verify();
  const capability = Object.freeze({ evidence: Object.freeze(evidence) });
  capabilities.set(capability, { selector, verify, pins: pinned, execution: null, issuing: false, readFiniteLedger });
  return capability;
}
export async function verifiedScopedQualification(capability) {
  const value = capabilities.get(capability);
  if (!value) fail("SCOPED_QUALIFICATION_BOOTSTRAP_REQUIRED");
  await value.verify();
  const name = "scripts/freshness-maintenance-bridge.mjs";
  // The bridge's ROOT must be the qualification implementation, not this checkout.
  // A retained older bridge cannot claim the current SCOPED behavior.
  if (!regular(value.pins.implementationRoot, name).equals(fs.readFileSync(path.join(LOCAL, name)))) fail("SCOPED_QUALIFICATION_BRIDGE_STALE");
  const { simulatedMaintenanceBridge } = await import(pathToFileURL(path.join(value.pins.implementationRoot, name)).href);
  await value.verify();
  return { selector: value.pins.scopedTestOwner ? facade(value) : value.selector, simulatedMaintenanceBridge };
}
export async function stageScopedQualification(capability, options) {
  options = ownData(options);
  const { selector } = await verifiedScopedQualification(capability);
  const { candidateRoot, manifestFile, applicationRoot } = capabilities.get(capability).pins;
  for (const [key, expected] of Object.entries({ candidateRoot, manifestFile, frozenApp: applicationRoot })) {
    if (Object.hasOwn(options, key) && options[key] !== expected) fail("SCOPED_QUALIFICATION_STAGE_SUBSTITUTED");
  }
  return selector.stageExecutableSelection({ ...options, candidateRoot, manifestFile, frozenApp: applicationRoot });
}

// No getters, proxy traps, custom prototypes or caller callbacks before the first await.
function ownData(value) {
  const walk = item => {
    if (item === null || ["string", "number", "boolean", "undefined"].includes(typeof item)) return;
    if (typeof item !== "object" || types.isProxy(item)
      || ![Object.prototype, Array.prototype].includes(Object.getPrototypeOf(item))) fail("SCOPED_TEST_OWN_DATA_REQUIRED");
    for (const key of Reflect.ownKeys(item)) {
      const descriptor = Object.getOwnPropertyDescriptor(item, key);
      if (typeof key !== "string" || !Object.hasOwn(descriptor, "value")) fail("SCOPED_TEST_OWN_DATA_REQUIRED");
      walk(descriptor.value);
    }
  };
  walk(value);
  return structuredClone(value);
}
function exact(value, keys) {
  return value && Object.keys(value).sort().join() === [...keys].sort().join();
}
function validateOwner(owner, root) {
  const keys = ["admissionKeys", "executionKeyId", "executionPublicKey", "offlineTransport", "owner", "ownerEpoch", "cohort"];
  const nativeState = owner?.nativePreclaimStateRoot;
  if (!exact(owner, owner?.profile === RUNTIME_PROFILE ? [...keys, "profile"]
    : nativeState === undefined ? keys : [...keys, "nativePreclaimStateRoot"])
    || typeof root !== "string" || !path.basename(root).startsWith("bounded-offline-current884-")
    || path.resolve(root) !== root || !exact(owner.admissionKeys, ["catalog-p256-2026-07-30"])
    || typeof owner.admissionKeys["catalog-p256-2026-07-30"] !== "string"
    || !/^test-[A-Za-z0-9._-]+$/.test(owner.executionKeyId || "") || typeof owner.executionPublicKey !== "string"
    || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/.test(owner.owner || "")
    || !Number.isSafeInteger(owner.ownerEpoch) || owner.ownerEpoch < 1
    || !Array.isArray(owner.cohort) || owner.cohort.length !== 2 || new Set(owner.cohort).size !== 2
    || !exact(owner.offlineTransport, ["bodies", "log"])
    || owner.offlineTransport.log !== path.join(root, "scoped-dispatches.jsonl")) fail("SCOPED_TEST_FIXED_OWNER_REQUIRED");
  if (nativeState !== undefined && (!process.env.NODE_TEST_CONTEXT || owner.profile !== undefined
    || typeof nativeState !== "string" || path.dirname(path.dirname(nativeState)) !== path.join(root, "scoped-admission-state")
    || path.basename(nativeState) !== "state" || !/^option-b-native-proof-[A-Za-z0-9]+$/u.test(path.basename(path.dirname(nativeState))))) {
    fail("SCOPED_TEST_NATIVE_PRECLAIM_PATH_REQUIRED");
  }
}
function locations(value) {
  const root = value.pins.current341Test.root, runtime = value.pins.scopedTestOwner?.profile === RUNTIME_PROFILE;
  if (runtime && !value.runtimeBinding) fail("SCOPED_TEST_NATIVE_BINDING_REQUIRED");
  return { root, stage: path.join(root, runtime ? "anchor-stage" : "inactive-stage"), protected: path.join(root, "protected-selector"),
    maintenance: path.join(root, "maintenance"), admission: path.join(root, "scoped-admission.json"),
    execution: path.join(root, "scoped-execution.json"), policy: path.join(root, "scoped-policy.json"),
    admissionState: value.pins.scopedTestOwner.nativePreclaimStateRoot ?? path.join(root, "scoped-admission-state"),
    executionState: runtime ? value.runtimeBinding.stateRoot : path.join(root, "scoped-execution-state") };
}
function privatePath(root, file, isDirectory) {
  if (typeof file !== "string" || path.resolve(file) !== file || !file.startsWith(root + path.sep)
    || fs.realpathSync(file) !== file) fail("SCOPED_TEST_PRIVATE_PATH_REQUIRED");
  const stat = fs.lstatSync(file);
  if (stat.uid !== process.getuid() || (stat.mode & 0o077)
    || (isDirectory ? !stat.isDirectory() : !stat.isFile() || stat.nlink !== 1)) fail("SCOPED_TEST_PRIVATE_PATH_REQUIRED");
}
function privateJson(root, file) {
  privatePath(root, file, false);
  return JSON.parse(regular(path.dirname(file), path.basename(file)));
}
function facade(value) {
  return Object.freeze({ ...value.selector,
    cutoverExecutableSelection: input => value.selector.cutoverExecutableSelection(ownData(input), value.execution),
    supervisedExecutableSelection: (root, options) => value.selector.supervisedExecutableSelection(root, ownData(options), value.execution) });
}
function testAuthorityCommon(authority) {
  const { signature: _signature, mode: _mode, offlineTransport: _transport, qualificationPublicKey: _key,
    stateRoot: _state, supersedes, roles, ...subject } = authority;
  const { appSignerKeyId: _signer, ...roleBindings } = roles;
  return { ...subject, roles: roleBindings, supersedes: { authorityId: supersedes.authorityId, authorityEpoch: supersedes.authorityEpoch } };
}

async function verifyRenewedQualificationPair({ prior, admission, execution, policy, owner, files, now }) {
  const matchesPrevious = (authority, previous, previousHash) => authority.authorityEpoch === 2
    && authority.supersedes?.authorityEpoch === 1 && authority.supersedes?.authorityId === previous.authorityId
    && authority.supersedes?.unsignedAuthorityHash === previousHash;
  if (!process.env.NODE_TEST_CONTEXT || !prior
    || !matchesPrevious(admission, prior.admission, prior.evidence.admissionCanonicalHash)
    || !matchesPrevious(execution, prior.execution, prior.evidence.executionCanonicalHash)
    || canonicalHash(policy) !== canonicalHash(prior.policy)
    || admission.mode !== "SUPERVISED" || admission.offlineTransport !== null || admission.qualificationPublicKey !== null
    || execution.mode !== "OFFLINE_QUALIFICATION" || execution.roles?.appSignerKeyId !== owner.executionKeyId
    || execution.signature?.keyId !== owner.executionKeyId || execution.qualificationPublicKey !== owner.executionPublicKey
    || canonicalHash(execution.offlineTransport) !== canonicalHash(owner.offlineTransport)
    || canonicalHash(testAuthorityCommon(execution)) !== canonicalHash(testAuthorityCommon(admission))) {
    fail("SCOPED_TEST_RENEWAL_PREDECESSOR_REQUIRED");
  }
  await verifySignedA6Authority(admission, policy, { now, pinnedKeys: owner.admissionKeys });
  const signed = await verifyCatalogEnvelopeSignature(execution, { pinnedKeys: { [owner.executionKeyId]: owner.executionPublicKey } });
  if (!signed.valid) fail("SCOPED_PAIR_EXECUTION_SIGNATURE_INVALID");
  const { verifyBoundedPilotAuthorization } = await import(pathToFileURL(path.join(files.stage, "runtime/lib/bounded-pilot-authorization.mjs")).href);
  await verifyBoundedPilotAuthorization(execution, { offline: true, now });
  return { admissionHash: await a6UnsignedAuthorityHash(admission), executionHash: await a6UnsignedAuthorityHash(execution) };
}

async function verifyExecution(value, previous = null) {
  await value.verify();
  const owner = value.pins.scopedTestOwner, files = locations(value), now = new Date();
  validateOwner(owner, files.root);
  for (const file of [files.stage, files.protected, files.maintenance, files.admissionState, files.executionState])
    privatePath(files.root, file, true);
  const admission = privateJson(files.root, files.admission), execution = privateJson(files.root, files.execution),
    policy = privateJson(files.root, files.policy);
  const finite = await value.readFiniteLedger?.();
  if (finite && (!isC341FinitePilotWindow(admission.allocation?.acquisitionWindow)
    || admission.allocation.ledgerPrefixSha256 !== finite.ledgerSha256 || admission.allocation.ledgerPrefixStarts !== 1618
    || canonicalHash(admission.allocation) !== canonicalHash(execution.allocation))) fail("SCOPED_TEST_FINITE_ALLOCATION_REQUIRED");
  if (admission.stateRoot !== files.admissionState || execution.stateRoot !== files.executionState
    || admission.ledgerPath !== (finite?.ledgerPath ?? path.join(files.root, "shared-acquisition-ledger.jsonl"))
    || execution.ledgerPath !== admission.ledgerPath || now.getTime() < Date.parse(execution.validFrom)
    || now.getTime() >= Date.parse(execution.validUntil)) fail("SCOPED_TEST_FIXED_PAIR_REQUIRED");
  if (value.runtimeBinding) {
    const { authenticateCurrent884ScopedRuntime } = await import("./current884-anchor-fixture.mjs");
    const binding = await authenticateCurrent884ScopedRuntime(files.root);
    if (canonicalHash(binding) !== canonicalHash(value.runtimeBinding)
      || execution.stateRoot !== binding.stateRoot || execution.releaseBundle !== binding.releaseBundle
      || execution.releaseBinding !== binding.releaseBinding
      || canonicalHash(execution.watcherEnvironment) !== canonicalHash(binding.watcherEnvironment))
      fail("SCOPED_TEST_NATIVE_BINDING_CHANGED");
  }
  const stage = await value.selector.verifyExecutableSelection(files.stage);
  if (stage.selectionHash !== admission.selectionHash || stage.selectionHash !== execution.selectionHash
    || stage.manifestDigest !== admission.manifestDigest || stage.candidate.rootHash !== admission.runtimeRootHash)
    fail("SCOPED_TEST_STAGE_PAIR_MISMATCH");
  const manifest = JSON.parse(regular(path.dirname(stage.manifestFile), path.basename(stage.manifestFile)));
  if (canonicalHash(owner.cohort.slice().sort()) !== canonicalHash(manifest.selectedRecords.map(row => row.recordId).sort())
    || !exact(owner.offlineTransport.bodies, manifest.sourceGroups.map(row => row.sourceUrl))
    || Object.values(owner.offlineTransport.bodies).some(body => typeof body !== "string"))
    fail("SCOPED_TEST_COHORT_TRANSPORT_REQUIRED");
  const pair = previous ? await verifyRenewedQualificationPair({ prior: previous, admission, execution, policy, owner, files, now })
    : await authenticateScopedAuthorityPair({ admission, execution, policy, admissionKeys: owner.admissionKeys,
      executionKeyId: owner.executionKeyId, executionPublicKey: owner.executionPublicKey,
      offlineTransport: owner.offlineTransport, harnessRoot: files.root, now });
  const admitted = await admitAuthenticatedScopedOccurrence({ assignment: { selectionHash: stage.selectionHash, cohort: owner.cohort },
    owner: owner.owner, ownerEpoch: owner.ownerEpoch, now: now.toISOString(), trusted: { authority: admission, policy,
      pinnedKeys: owner.admissionKeys, floorRoot: path.join(files.admissionState, "a6-authority-revocations"), cohort: owner.cohort } });
  const { verifyA6RuntimeRevocationFloor } = await import(pathToFileURL(path.join(files.stage, "runtime/lib/a6-authority-revocation-floor.mjs")).href);
  verifyA6RuntimeRevocationFloor({ root: path.join(files.executionState, "a6-authority-revocations"), authority: execution });
  const evidence = { admissionCanonicalHash: pair.admissionHash, executionCanonicalHash: pair.executionHash,
    executionBytesHash: sha256(regular(files.root, path.basename(files.execution))) };
  return { files, stage, evidence, admitted, execution, admission, policy };
}
export async function issueCurrent341ScopedExecution(bootstrapCapability) {
  const value = capabilities.get(bootstrapCapability);
  if (!value?.pins.scopedTestOwner || value.issuing || value.execution) fail("SCOPED_TEST_BOOTSTRAP_REQUIRED");
  value.issuing = true;
  if (value.pins.scopedTestOwner.profile === RUNTIME_PROFILE) {
    const { authenticateCurrent884ScopedRuntime } = await import("./current884-anchor-fixture.mjs");
    value.runtimeBinding = await authenticateCurrent884ScopedRuntime(value.pins.current341Test.root);
  }
  const verified = await verifyExecution(value);
  const capability = Object.freeze({});
  executionCapabilities.set(capability, { value, verified });
  value.execution = capability;
  return capability;
}
function readQualificationPointer(files) {
  const file = path.join(files.protected, "current.json");
  privatePath(files.root, file, false);
  const bytes = regular(files.protected, "current.json");
  return { value: JSON.parse(bytes), hash: sha256(bytes) };
}

function matchQualificationPointer(pointer, verified) {
  const { files, stage, evidence } = verified;
  if (pointer.stageDirectory !== files.stage || pointer.selectionHash !== stage.selectionHash
    || pointer.authorityFile !== files.execution || pointer.authorityHash !== evidence.executionBytesHash
    || sha256(Buffer.from(pointer.authorityBase64, "base64")) !== evidence.executionBytesHash) {
    fail("SCOPED_TEST_POINTER_CHANGED");
  }
}

/** Only the complete original TEST capability can name a single successor CAS. */
export async function renewCurrent341ScopedExecutionForTest(previousCapability) {
  const prior = executionCapabilities.get(previousCapability);
  if (!process.env.NODE_TEST_CONTEXT || !prior || prior.renewed || prior.predecessorHash
    || prior.value.execution !== previousCapability || prior.verified.admission.authorityEpoch !== 1) {
    fail("SCOPED_TEST_RENEWAL_REQUIRED");
  }
  prior.renewed = true;
  const predecessor = readQualificationPointer(prior.verified.files);
  matchQualificationPointer(predecessor.value, prior.verified);
  const current = await verifyExecution(prior.value, prior.verified);
  if (current.stage.selectionHash !== prior.verified.stage.selectionHash
    || readQualificationPointer(current.files).hash !== predecessor.hash) fail("SCOPED_TEST_RENEWAL_PREDECESSOR_REQUIRED");
  const capability = Object.freeze(Object.create(null));
  executionCapabilities.set(capability, { value: prior.value, verified: current,
    previous: prior.verified, predecessorHash: predecessor.hash });
  prior.value.execution = capability;
  return capability;
}

export async function readCurrent341PreclaimPairForTest(capability) {
  const binding = executionCapabilities.get(capability);
  if (!process.env.NODE_TEST_CONTEXT || !binding || binding.value.execution !== capability) fail("SCOPED_TEST_EXECUTION_CAPABILITY_REQUIRED");
  const files = binding.verified.files;
  const admissionFloor = path.join(files.admissionState, "a6-authority-revocations");
  const executionFloor = path.join(files.executionState, "a6-authority-revocations");
  const witness = () => {
    const rows = [];
    const visit = file => {
      const stat = fs.lstatSync(file, { bigint: true });
      privatePath(files.root, file, stat.isDirectory());
      rows.push([file, ...["dev", "ino", "mode", "size", "mtimeNs", "ctimeNs"].map(key => String(stat[key])),
        stat.isDirectory() ? null : sha256(regular(path.dirname(file), path.basename(file)))]);
      if (stat.isDirectory()) for (const name of fs.readdirSync(file).sort()) visit(path.join(file, name));
      if (rows.length > 20) fail("SCOPED_TEST_PAIR_CUSTODY_REQUIRED");
    };
    for (const file of [files.admission, files.execution, admissionFloor, executionFloor]) visit(file);
    return canonicalHash(rows);
  };
  const custody = witness();
  const verified = await verifyExecution(binding.value, binding.previous);
  if (canonicalHash(verified.evidence) !== canonicalHash(binding.verified.evidence)) fail("SCOPED_TEST_PAIR_CHANGED");
  const before = readQualificationPointer(verified.files);
  matchQualificationPointer(before.value, verified);
  const selection = await binding.value.selector.readExecutableSelectionContext(files.protected);
  if (selection.pointerSha256 !== before.hash || readQualificationPointer(files).hash !== before.hash) fail("SCOPED_TEST_POINTER_CHANGED");
  const admissionBytesSha256 = sha256(regular(files.root, path.basename(files.admission)));
  const verifyCurrent = () => {
    if (binding.value.execution !== capability || readQualificationPointer(files).hash !== before.hash
      || witness() !== custody) fail("SCOPED_TEST_PAIR_CUSTODY_CHANGED");
  };
  verifyCurrent();
  return { selection, admissionFile: files.admission, admissionBytesSha256, admissionFloor, executionFloor, verifyCurrent };
}
function durableClaim(binding, claim) {
  const { value, verified } = binding, owner = value.pins.scopedTestOwner, files = locations(value);
  privatePath(files.root, files.maintenance, true);
  privatePath(files.root, path.join(files.maintenance, "scoped-occurrences.json"), false);
  privatePath(files.root, path.join(files.maintenance, "calendar.json"), false);
  const calendar = calendarStatus(files.maintenance);
  verifyLocalOwnerClaim(files.maintenance, calendar);
  const state = scopedOccurrenceStatus(files.maintenance), row = state.rows.find(item => item.id === claim?.occurrence);
  if (state.owner !== owner.owner || state.epoch !== owner.ownerEpoch || calendar.owner !== owner.owner
    || calendar.epoch !== owner.ownerEpoch || calendar.ownership !== "ACTIVE"
    || claim?.owner !== owner.owner || claim.ownerEpoch !== owner.ownerEpoch
    || row?.status !== "CLAIMED" || row.claimPid !== process.pid || row.claimToken !== claim.claimToken
    || row.owner !== claim.owner || row.epoch !== claim.ownerEpoch || row.selectionHash !== verified.stage.selectionHash
    || claim.selectionHash !== row.selectionHash || canonicalHash(row.cohort) !== canonicalHash(owner.cohort.slice().sort())
    || canonicalHash(claim.authority) !== canonicalHash(verified.admitted.authority)
    || row.authority.id !== verified.admitted.authority.id || row.authority.epoch !== verified.admitted.authority.epoch
    || row.authority.cohortHash !== verified.admitted.authority.cohortHash
    || row.admissionAuthorityHash !== verified.evidence.admissionCanonicalHash
    || row.assignmentIdentity !== sha256(Buffer.from(JSON.stringify([verified.admitted.authority.id,
      verified.admitted.authority.epoch, verified.stage.selectionHash, verified.admitted.authority.cohortHash])))
    || row.executionEvidence !== null || claim.admissionAuthorityHash !== verified.evidence.admissionCanonicalHash
    || canonicalHash(claim.authorityEvidence) !== canonicalHash(verified.evidence)
    || canonicalHash(row.claimEvidence) !== canonicalHash(scopedClaimAuthorityEvidence(claim)))
    fail("SCOPED_TEST_DURABLE_CLAIM_REQUIRED");
  return [files.maintenance, verified.stage.selectionHash, row.id, row.claimToken].join("\n");
}
export async function resolveCurrent341ScopedExecution(capability, operation, input) {
  const binding = executionCapabilities.get(capability);
  if (!binding) fail("SCOPED_TEST_EXECUTION_CAPABILITY_REQUIRED");
  const args = ownData(input), files = locations(binding.value);
  if (operation === "cutover") {
    if (args.length !== 1 || !exact(args[0], ["root", "stageDirectory", "authorityFile", "expectedCurrentHash"])
      || args[0].root !== files.protected || args[0].stageDirectory !== files.stage
      || args[0].authorityFile !== files.execution || args[0].expectedCurrentHash !== (binding.predecessorHash ?? null)
      || binding.predecessorHash && (!process.env.NODE_TEST_CONTEXT || binding.value.execution !== capability
        || readQualificationPointer(files).hash !== binding.predecessorHash)) fail("SCOPED_TEST_OPERATION_REFUSED");
  } else if (operation === "supervised") {
    if (args.length !== 2 || args[0] !== files.protected || !exact(args[1], ["claim", "authorityHash"])
      || args[1].authorityHash !== binding.verified.evidence.executionCanonicalHash) fail("SCOPED_TEST_OPERATION_REFUSED");
    // Synchronous reservation precedes the first await. Refusal/failure cannot restore a permit.
    const key = durableClaim(binding, args[1].claim);
    if (consumedClaims.has(key)) fail("SCOPED_TEST_CLAIM_ALREADY_RESERVED");
    consumedClaims.add(key);
  } else fail("SCOPED_TEST_OPERATION_REFUSED");
  const verified = await verifyExecution(binding.value, binding.previous);
  if (canonicalHash(verified.evidence) !== canonicalHash(binding.verified.evidence)
    || verified.stage.selectionHash !== binding.verified.stage.selectionHash) fail("SCOPED_TEST_PAIR_CHANGED");
  if (operation === "supervised") {
    durableClaim(binding, args[1].claim);
    const pointer = privateJson(files.root, path.join(files.protected, "current.json"));
    if (pointer.stageDirectory !== files.stage || pointer.selectionHash !== verified.stage.selectionHash
      || pointer.authorityFile !== files.execution || pointer.authorityHash !== verified.evidence.executionBytesHash)
      fail("SCOPED_TEST_POINTER_CHANGED");
  }
  return args;
}

// Explicit local TEST association seam. No production loader imports this lookup.
const reportAssociations = new WeakMap(), reportReadEntries = new Map();
let reportContext = null;
function bindReportReadEntry({ root, contextDigest, stage, manifest, admission, executionHash, admissionHash }) {
  if (import.meta.url !== pathToFileURL(path.join(LOCAL, HELPER)).href
    || manifest.schemaVersion !== 2
    || admissionHash === executionHash) fail("SCOPED_TEST_REPORT_ASSOCIATION_REQUIRED");
  const { manifestDigest, ...body } = manifest;
  const cohort = manifest.selectedRecords.map(row => row.recordId).sort();
  const binding = { recordInventory: { ...pilotInventoryContract(manifest) }, manifestDigest,
    appSnapshotCommit: manifest.applicationSnapshotCommit, selectionHash: stage.selectionHash,
    authorityId: admission.authorityId, authorityEpoch: admission.authorityEpoch,
    authorityHash: admissionHash, cohortHash: canonicalHash(cohort) };
  if (manifestDigest !== canonicalHash(body) || stage.manifestDigest !== manifestDigest
    || !validCurrentScopedInventoryBinding(binding, { ...binding, cohort })
    || admission.manifestDigest !== manifestDigest || admission.appSnapshotCommit !== binding.appSnapshotCommit
    || admission.selectionHash !== binding.selectionHash) fail("SCOPED_TEST_REPORT_ASSOCIATION_REQUIRED");
  const context = canonicalHash({ root, contextDigest, stage: stage.selectionHash,
    manifestDigest, admissionHash, executionHash });
  if (reportContext !== null && reportContext !== context) fail("SCOPED_TEST_REPORT_CONTEXT_CHANGED");
  reportContext = context;
  const key = canonicalHash(binding), previous = reportReadEntries.get(key);
  if (previous && previous !== executionHash) fail("SCOPED_TEST_REPORT_CONTEXT_CHANGED");
  reportReadEntries.set(key, executionHash);
  return binding;
}
export function current341ScopedTestExecutionHash(input) {
  const binding = ownData(input);
  const keys = ["recordInventory", "manifestDigest", "appSnapshotCommit", "selectionHash",
    "authorityId", "authorityEpoch", "authorityHash", "cohortHash"];
  if (!exact(binding, keys)) fail("SCOPED_TEST_REPORT_ASSOCIATION_REQUIRED");
  const value = reportReadEntries.get(canonicalHash(binding));
  if (!value) fail("SCOPED_TEST_REPORT_ASSOCIATION_REQUIRED");
  return value;
}
export async function issueCurrent341ScopedReportAssociation(executionCapability) {
  const held = executionCapabilities.get(executionCapability);
  if (!held || held.value.pins.scopedTestOwner.profile !== RUNTIME_PROFILE)
    fail("SCOPED_TEST_EXECUTION_CAPABILITY_REQUIRED");
  const verified = await verifyExecution(held.value);
  if (canonicalHash(verified.evidence) !== canonicalHash(held.verified.evidence))
    fail("SCOPED_TEST_STAGE_PAIR_MISMATCH");
  const c = globalThis[Symbol.for("CatalystCash.current884.runtimeTest")];
  if (c?.role !== "scoped-driver" || c.root !== verified.files.root)
    fail("SCOPED_TEST_FIXED_REPORT_DRIVER_REQUIRED");
  const manifest = JSON.parse(regular(path.dirname(verified.stage.manifestFile), path.basename(verified.stage.manifestFile)));
  const admission = privateJson(verified.files.root, verified.files.admission);
  const binding = bindReportReadEntry({ root: c.root, contextDigest: c.contextDigest,
    stage: verified.stage, manifest, admission, admissionHash: verified.evidence.admissionCanonicalHash,
    executionHash: verified.evidence.executionCanonicalHash });
  const capability = Object.freeze({});
  reportAssociations.set(capability, { held, binding });
  return capability;
}
// Pure read association. Original harness/producer revalidate stage, pair and floors.
export async function resolveCurrent341ScopedReportAssociation(capability) {
  const entry = reportAssociations.get(capability);
  if (!entry) fail("SCOPED_TEST_REPORT_CAPABILITY_REQUIRED");
  if (current341ScopedTestExecutionHash(entry.binding) !== entry.held.verified.evidence.executionCanonicalHash)
    fail("SCOPED_TEST_REPORT_ASSOCIATION_REQUIRED");
  return ownData(entry.binding);
}
// Only the canonical child's already-checked source/OS boundary can set this temporary read context.
let childReadContext = null;
export function readCurrent341ScopedChildReconstructionContext({root,candidateRoot,tupleDigest}) {
  const c=childReadContext;
  return c?.anchor?.originalFullRegistrationTest===true&&c.root===root&&c.candidateRoot===candidateRoot
    &&c.implementationRoot===LOCAL&&c.tuple?.digest===tupleDigest?ownData(c):null;
}
/** Structural TEST association only; no execution capability, grant or owner is returned. */
export async function assertCurrent341ScopedChildHandoff(ticket,context) {
  ticket=ownData(ticket);
  const c=ownData(context),joined=c.anchor?.originalFullRegistrationTest===true;
  if(!exact(ticket,["admissionSha256","authoritySha256","contextDigest","contextPath","contextSha256","driverPid",
    ...(joined?["canonicalHandoffSha256"]:[])]))fail("SCOPED_TEST_REPORT_CHILD_REQUIRED");
  if(!joined)return;
  const root=c.root,bytes=regular(root,"original-full-TEST-scoped-handoff.json"),handoff=privateJson(root,path.join(root,"original-full-TEST-scoped-handoff.json"));
  const{readCurrent884OriginalFullScopedBoundary}=await import("./current884-test-ledger-continuity.mjs");
  const boundary=readCurrent884OriginalFullScopedBoundary(c);
  if(ticket.canonicalHandoffSha256!==sha256(bytes)||handoff.type!=="ORIGINAL_SCOPED_HANDOFF_CONSUMED_TEST_ONLY"
    ||handoff.contextDigest!==c.contextDigest||handoff.sourceCommit!==c.tuple.implementation.commit
    ||handoff.runtimeRootHash!==c.anchor.runtimeRootHash||handoff.selectionHash!==c.anchor.selectionHash
    ||handoff.manifestDigest!==c.anchor.manifestDigest||handoff.canonicalClaimSha256!==boundary.canonicalClaimSha256
    ||canonicalHash(handoff.fullBoundary)!==canonicalHash(boundary)
    ||handoff.scopedOwnerSha256!==sha256(Buffer.from(JSON.stringify(c.anchor.scopedOwner)))
    ||handoff.releaseDirectory!==privateJson(root,c.anchor.descriptorFile).anchors.currentDirectory
    ||handoff.canonicalOwnerClosed!==true||handoff.executionAuthority!==false||handoff.counted!==false)
    fail("SCOPED_TEST_REPORT_CHILD_REQUIRED");
}
// Each child reconstructs only read association, never driver execution capability.
export async function reconstructCurrent341ScopedChildReadAssociation() {
  if (import.meta.url !== pathToFileURL(path.join(LOCAL, HELPER)).href)
    fail("SCOPED_TEST_CANONICAL_HELPER_REQUIRED");
  const role = process.env.CC_CURRENT884_SCOPED_ROLE;
  if (!["scoped-wrapper", "scoped-run"].includes(role)) fail("SCOPED_TEST_REPORT_CHILD_REQUIRED");
  const file = process.env.CC_CURRENT884_RUNTIME_CONTEXT, root = typeof file === "string" ? path.dirname(file) : "";
  if (!path.basename(root).startsWith("bounded-offline-current884-")
    || file !== path.join(root, "runtime-context.json")) fail("SCOPED_TEST_REPORT_CHILD_REQUIRED");
  const { contextDigest, ...c } = privateJson(root, file);
  if (contextDigest !== canonicalHash(c) || c.root !== root || c.implementationRoot !== LOCAL
    || c.mode !== "OFFLINE_QUALIFICATION" || c.operationalAuthorization !== false || c.counted !== false
    || c.authorizedStarts !== 0 || c.anchor?.scopedOwner?.profile !== RUNTIME_PROFILE)
    fail("SCOPED_TEST_REPORT_CHILD_REQUIRED");
  const context = { ...c, contextDigest };
  const mark = phase => fs.appendFileSync(path.join(root, "scoped-child-association-progress.jsonl"),
    JSON.stringify({ role, phase, observedAt: new Date().toISOString() }) + "\n", { mode: 0o600 });
  mark("CONTEXT_VERIFIED");
  const { current884ScopedNodeArgs, current884ScopedEnvironment, current884ScopedSandboxProfile } =
    await import("./current884-runtime-context.mjs");
  const args = current884ScopedNodeArgs(context, role);
  if (canonicalHash(process.execArgv) !== canonicalHash(args.slice(0, 3))
    || canonicalHash(process.argv.slice(1)) !== canonicalHash(args.slice(3))
    || canonicalHash(process.env) !== canonicalHash(current884ScopedEnvironment(context, role))
    || process.cwd() !== c.anchor.runtimeRoot) fail("SCOPED_TEST_REPORT_CHILD_REQUIRED");
  current884ScopedSandboxProfile(context, role);
  let denied = false;
  try { fs.readFileSync(root + "-forbidden.txt"); } catch (error) { denied = error.code === "EPERM"; }
  if (!denied) fail("SCOPED_TEST_REPORT_CHILD_REQUIRED");
  mark("EXACT_TUPLE_BEGIN");
  verifyExactTuple({ tuple: c.tuple, applicationRoot: c.applicationRoot,
    implementationRoot: LOCAL, runtimeRoot: c.candidateRoot });
  mark("EXACT_TUPLE_DONE");
  const { verifyCurrent884AnchorArtifacts } = await import("./current884-anchor-fixture.mjs");
  verifyCurrent884AnchorArtifacts(context);
  const owner = ownData(c.anchor.scopedOwner); validateOwner(owner, root);
  const admission = privateJson(root, path.join(root, "scoped-admission.json")),
    execution = privateJson(root, path.join(root, "scoped-execution.json")),
    policy = privateJson(root, path.join(root, "scoped-policy.json")),
    ticket = privateJson(root, path.join(root, "scoped-child-ticket.json"));
  await assertCurrent341ScopedChildHandoff(ticket,context);
  if (ticket.contextDigest !== contextDigest || !Number.isSafeInteger(ticket.driverPid)
    || ticket.authoritySha256 !== sha256(regular(root, "scoped-execution.json"))
    || ticket.admissionSha256 !== sha256(regular(root, "scoped-admission.json"))
    || admission.stateRoot !== path.join(root, "scoped-admission-state") || execution.stateRoot !== c.anchor.stateRoot)
    fail("SCOPED_TEST_REPORT_CHILD_REQUIRED");
  privatePath(root, ticket.contextPath, false);
  if (ticket.contextSha256 !== sha256(regular(path.dirname(ticket.contextPath), path.basename(ticket.contextPath))))
    fail("SCOPED_TEST_REPORT_CHILD_REQUIRED");
  mark("PAIR_BEGIN");
  const pair = await authenticateScopedAuthorityPair({ admission, execution, policy, ...owner, harnessRoot: root, now: new Date() });
  mark("PAIR_DONE");
  if(childReadContext!==null)fail("SCOPED_TEST_REPORT_CHILD_REQUIRED");
  childReadContext=ownData(context);
  try {
  mark("SELECTOR_IMPORT_BEGIN");
  const selector = await import(pathToFileURL(path.join(LOCAL, SELECTOR)).href);
  mark("SELECTOR_IMPORT_DONE");
  mark("STAGE_BEGIN");
  const stage = await selector.verifyExecutableSelection(c.anchor.stageDirectory);
  mark("STAGE_DONE");
  const manifest = JSON.parse(regular(path.dirname(stage.manifestFile), path.basename(stage.manifestFile)));
  if (stage.selectionHash !== execution.selectionHash || stage.selectionHash !== c.anchor.selectionHash
    || stage.candidate.rootHash !== c.productionRuntimeRootHash
    || canonicalHash(owner.cohort) !== canonicalHash(manifest.selectedRecords.map(row => row.recordId).sort()))
    fail("SCOPED_TEST_REPORT_CHILD_REQUIRED");
  mark("ADMISSION_BEGIN");
  await admitAuthenticatedScopedOccurrence({ assignment: { selectionHash: stage.selectionHash, cohort: owner.cohort },
    owner: owner.owner, ownerEpoch: owner.ownerEpoch, now: new Date().toISOString(), trusted: { authority: admission, policy,
      pinnedKeys: owner.admissionKeys, floorRoot: path.join(admission.stateRoot, "a6-authority-revocations"), cohort: owner.cohort } });
  mark("ADMISSION_DONE");
  bindReportReadEntry({ root, contextDigest, stage, manifest, admission,
    admissionHash: pair.admissionHash, executionHash: pair.executionHash });
  mark("READ_REGISTRY_DONE");
  }finally{childReadContext=null;}
}
