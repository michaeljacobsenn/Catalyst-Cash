#!/usr/bin/env node
// One immutable runtime/config selection and atomic pointer. No launchd writer.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { types } from 'node:util';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { verifyRuntime, readRegular, hash, plistBytes, parsePlist, validateFullConfiguration,
  PRIOR_ROOT, REPOSITORY } from './option-b-installation-contract.mjs';
import { verifyFrozenPilotApplication } from './frozen-pilot-application.mjs';
import { validateBoundedPilotManifest } from './bounded-pilot-entry.mjs';
import { sha256Canonical } from './catalog-maintenance-adapter-contracts.mjs';
import { C341_ISOLATED_RUNTIME_SOURCE, EXECUTABLE_INPUTS, c341IsolatedRuntimeTrust,
  executableInputSourceBytes, productionExecutableInputSourceBytes } from './executable-runtime-inputs.mjs';
import { prepareRecordProofNativeVerifier, verifyRecordProofNativeVerifier,
  QUALIFIED_RECORD_PROOF_VERIFIER_ROOT } from './record-proof-native-verifier.mjs';

import { readK1ProductionFullPackage } from './freshness-k1-production-full-package.mjs';
import { verifyExactTuple } from './freshness-exact-tuple.mjs';
import { executeVerifiedScopedSelection } from "./bounded-scoped-selector-execution.mjs";
import { a6PilotScope, a6PilotScopeNameForRecords, isExactA6PilotScope } from "../shared/a6PilotScopes.js";
import { ACTIVE_CATALOG_SIGNING_KEY_ID } from '../shared/catalogSigningKeys.js';

export { EXECUTABLE_INPUTS };

function fail(code) { throw new Error('selection: ' + code); }
export const QUALIFIED_CANDIDATE_ROOT = '87da665dec699110a3f417ff30f8aa65f5dc623a8203e20723781237ea9ceb35';
export const QUALIFIED_MANIFEST_DIGEST = '3114a59c881d37cdc1ac5c80d6d3889d026c71f3befd2be1c29cd64fe6f01fe7';
export const QUALIFIED_FULL_PLIST_HASH = '3feced17b11e9a011ea9ed8400463b9fd938d27ebd527059ea7c1e9669a3d5fd';
const json = value => JSON.stringify(value, null, 2) + '\n';
// The plist's program is this module, resolved from its own URL rather than
// named as a literal. A generated exact selector is a copy of this file under a
// different name, so a literal made every generated stage write a plist naming
// the canonical selector — which pins a different candidate root and could
// never launch the candidate that stage qualified. The program must also be one
// of the hash-pinned dependencies below, so the only executable a plist can
// name is one whose bytes this stage already covers and reverifies.
const SELECTOR_MODULE = fileURLToPath(import.meta.url);
const SELECTOR_NAME = path.relative(REPOSITORY, SELECTOR_MODULE);
function selectorProgram(dependencies) {
  if (!SELECTOR_NAME || SELECTOR_NAME.split(path.sep).includes('..') || path.isAbsolute(SELECTOR_NAME)) fail('SELECTOR_OUTSIDE_REPOSITORY');
  if (!Object.hasOwn(dependencies ?? {}, SELECTOR_NAME)) fail('SELECTOR_PROGRAM_NOT_PINNED');
  return SELECTOR_MODULE;
}
const SUCCESSOR_BUILDER = 'option-b-pilot-manifest-successor/v1';
const current341AdmissionBuilder = builder => builder === 'option-b-current-inventory-admission-preparation/v2'
  || builder === 'option-b-current-inventory-admission-preparation/v3'
  || builder === 'option-b-current-inventory-admission-preparation/c341-v1';
// Evidence a successor manifest may rest on in operation. TEST evidence (and any other label) never qualifies.
const OPERATIONAL_EVIDENCE = new Set(['ACCOUNTED_V6', 'RETAINED_V5_BASIS', 'MIXED_ACCOUNTED_V6_AND_RETAINED_V5_BASIS']);
export function requireReconciledOperationalPreparation(manifest) {
  const preparation = manifest?.preparationQualification;
  if (!preparation || preparation.currentSemanticEvidence !== 'EVIDENCE_DEBT'
    || preparation.freshRecordBoundProofRequired !== true
    || !Array.isArray(preparation.currentSemanticClaimBindingDrift)
    || preparation.currentSemanticClaimBindingDrift.length) fail('UNRESOLVED_SEMANTIC_CLAIM_BINDING');
  if (preparation.builder === undefined) {
    // A historical manifest: the ten-record builder's own shape, and nothing a successor would add.
    if (manifest.evidenceAuthority !== undefined || manifest.selectedRecords?.some((record) => record.currentSemanticEvidence !== undefined)
      || !isExactA6PilotScope('EXACT_TEN_RECORD_CAPTURE', manifest.selectedRecords?.map((record) => record.recordId))) fail('UNRESOLVED_SEMANTIC_CLAIM_BINDING');
    return;
  }
  // A current341 artifact remains inactive and grants zero STARTs. Its entire
  // fixed-foundation/current-source reconstruction is separately required by production staging.
  if (current341AdmissionBuilder(preparation.builder)) {
    if (manifest.schemaVersion !== 2 || manifest.deliveryTarget !== 'LOCAL_SUPERVISED_PILOT_ADMISSION'
      || manifest.authorityStatus !== 'INACTIVE_NO_EXECUTION_AUTHORITY' || manifest.operationallyReady !== false
      || manifest.evidenceAuthority !== 'RETAINED_V5_BASIS' || manifest.accounting?.grantedStarts !== 0
      || manifest.accounting.capacityStatus !== 'EXPIRED' || manifest.executionPreparation?.executionAuthority !== false
      || manifest.testDerivation !== undefined || preparation.authorizedStarts !== 0
      || !Array.isArray(manifest.selectedRecords) || manifest.selectedRecords.some(record => record.currentSemanticEvidence?.test !== false)
      || preparation.pilotScope !== 'EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY'
      || !isExactA6PilotScope(preparation.pilotScope, manifest.selectedRecords.map(record => record.recordId)))
      fail('CURRENT341_ADMISSION_PREPARATION_INVALID');
    return;
  }
  // A successor manifest (review PR3, TEST-acceptance defect): never TEST evidence, never a TEST delivery target, every
  // record's own evidence non-TEST, and its records exactly its named, approved scope.
  if (preparation.builder !== SUCCESSOR_BUILDER || !OPERATIONAL_EVIDENCE.has(manifest.evidenceAuthority)
    || manifest.deliveryTarget !== 'LOCAL_SUPERVISED_PILOT_ADMISSION'
    || !Array.isArray(manifest.selectedRecords) || manifest.selectedRecords.some((record) => record.currentSemanticEvidence?.test !== false)
    || !isExactA6PilotScope(preparation.pilotScope, manifest.selectedRecords.map((record) => record.recordId))) fail('SUCCESSOR_PREPARATION_NOT_OPERATIONAL');
}
// Fixed reviewed bytes, never a caller-supplied or self-derived dependency map.
const PREPARATION_CONSUMER_INPUTS = Object.freeze({
  'scripts/executable-runtime-inputs.mjs': '16cb5e4c0e715a0942d5b49b606ac995c3bcd9a8f3d48a04e486e67f0beeb743',
  'scripts/freshness-current341-preparation-consumption.mjs': 'bb421fd20830ad57025d5c01d04d32a7a9c6da13422bdf5a0d58e08b4a87cded',
  'scripts/freshness-exact-tuple.mjs': 'f69ce59819b22c8854b5d37e388102d7674ebdb169a23d4c9a48d7f15ff35d76',
  'scripts/catalog-maintenance-adapter-contracts.mjs': '6a91d3a2b2876ecf471cbd34912167f9f51a46d9a5325d9a5ec4c0336d467e73',
  'shared/a6PilotInventory.js': 'fb5c20e4b5fe8d76540efeb629cdf3c4deccaaee79114c58e2916612222fb6be',
  'shared/rewardsRecordInventoryContracts.js': '4819b2d725259f0c0ee8905beb405fc7c07922c1df3fb6e4a20d055ceb7db834',
  'shared/a6PilotScopes.js': '7300ebeab288fe518e1879ba1a72ff88b34010dcbf06358576d50e9bb3d9102a',
});
function authenticatePreparationConsumer() {
  for (const [name, expected] of Object.entries(PREPARATION_CONSUMER_INPUTS))
    if (hash(readRegular(path.join(REPOSITORY, name))) !== expected) fail('PREPARATION_CONSUMER_DEPENDENCY_CHANGED');
}
// This separate path verifies inactive preparation; it never selects or starts a runtime.
export function verifyInactiveCurrent341Preparation(input) {
  if (!input || Object.getPrototypeOf(input) !== Object.prototype
    || Reflect.ownKeys(input).length !== 2 || !Object.hasOwn(input, 'frozenRoot') || !Object.hasOwn(input, 'manifestPath')
    || [input.frozenRoot, input.manifestPath].some(value => typeof value !== 'string'
      || !path.isAbsolute(value) || path.resolve(value) !== value)) fail('EXACT_PREPARATION_INPUT_REQUIRED');
  authenticatePreparationConsumer();
  return import('./freshness-current341-preparation-consumption.mjs').then(({ verifyFrozenCurrent341Preparation }) => {
    authenticatePreparationConsumer();
    return verifyFrozenCurrent341Preparation({ frozenRoot: input.frozenRoot, manifestPath: input.manifestPath });
  });
}
function sync(root) { const fd = fs.openSync(root, 'r'); try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); } }
function durable(file, bytes) { const fd = fs.openSync(file, 'wx', 0o600); try { fs.writeFileSync(fd, bytes); fs.fsyncSync(fd); } finally { fs.closeSync(fd); } }
function sealRuntime(target) {
  const stat = fs.lstatSync(target);
  if (stat.isSymbolicLink()) fail('RUNTIME_COPY_SYMLINK');
  if (stat.isDirectory()) {
    for (const entry of fs.readdirSync(target)) sealRuntime(path.join(target, entry));
    fs.chmodSync(target, 0o500);
  } else if (stat.isFile()) fs.chmodSync(target, 0o400);
  else fail('RUNTIME_COPY_UNSAFE_ENTRY');
}
function removeStagedTree(target) {
  if (!fs.existsSync(target)) return;
  const writable = file => {
    const stat = fs.lstatSync(file);
    if (stat.isDirectory()) {
      fs.chmodSync(file, 0o700);
      for (const entry of fs.readdirSync(file)) writable(path.join(file, entry));
    } else if (!stat.isSymbolicLink()) fs.chmodSync(file, 0o600);
  };
  writable(target); fs.rmSync(target, { recursive: true, force: true });
}
function rootPath(root) {
  root = path.resolve(root);
  if (fs.realpathSync(root) !== root || !fs.statSync(root).isDirectory()) fail('UNSAFE_ROOT');
  const s = fs.statSync(root);
  if (s.uid !== process.getuid() || (s.mode & 0o077)) fail('PROTECTED_ROOT_REQUIRED');
  return root;
}
function lock(root) {
  const directory = path.join(root, '.selection.lock');
  try { fs.mkdirSync(directory, { mode: 0o700 }); } catch { fail('CONCURRENT_OR_INTERRUPTED_SELECTION'); }
  let owner;
  try {
    const before = fs.existsSync(path.join(root, 'current.json')) ? readRegular(path.join(root, 'current.json')) : null;
    owner = { pid: process.pid, token: crypto.randomUUID(), phase: 'PREPARED',
      beforeBase64: before?.toString('base64') ?? null };
    durable(path.join(directory, 'owner.json'), json(owner)); sync(directory); sync(root);
  } catch (error) {
    fs.rmSync(directory, { recursive: true, force: true }); sync(root); throw error;
  }
  return { directory, owner, release() {
    if (JSON.parse(readRegular(path.join(directory, 'owner.json'))).token !== owner.token) fail('LOCK_OWNER_CHANGED');
    fs.rmSync(directory, { recursive: true }); sync(root);
  } };
}
function executableInputHash(value) {
  if (typeof value === "string" && /^[a-f0-9]{64}$/.test(value)) return value;
  if (!value || typeof value !== "object" || Array.isArray(value)
    || JSON.stringify(Object.keys(value).sort()) !== JSON.stringify(["algorithm", "digest", "encoding"])
    || value.algorithm !== "sha256" || value.encoding !== "hex"
    || !/^[a-f0-9]{64}$/.test(String(value.digest || ""))) return null;
  return value.digest;
}

async function productionPackageBinding(candidateRoot, applicationRoot) {
  const tuple = JSON.parse(readRegular(path.join(candidateRoot, 'lib/local-maintenance-inputs.json')));
  verifyExactTuple({ tuple, applicationRoot, implementationRoot: REPOSITORY, runtimeRoot: candidateRoot });
  const packaged = await readK1ProductionFullPackage(candidateRoot, { exactTuple: tuple, applicationRoot });
  return Object.freeze({ runtimeRootHash: packaged.runtimeRootHash, observationProtocolHash: packaged.observationProtocolHash,
    sourceRootHash: packaged.sourceRootHash, tupleDigest: tuple.digest });
}
function productionCandidateMetadata(candidateRoot, binding) {
  return { status: 'INACTIVE', installed: false, scheduled: false, outputRootHash: binding.runtimeRootHash,
    executablePatchHash: hash(readRegular(path.join(REPOSITORY, 'scripts/runtime-patches/bounded-executable.patch'))),
    executableInputHashes: Object.fromEntries(Object.keys(EXECUTABLE_INPUTS).map(relative =>
      [relative, { algorithm: 'sha256', encoding: 'hex', digest: hash(readRegular(path.join(candidateRoot, relative))) }])) };
}
/** Inactive data preparation only. Selection/adoption still require the original independent signed authority. */
export async function stageK1ProductionExecutableSelection(input) {
  if (arguments.length !== 1 || !input || Object.keys(input).sort().join() !== 'candidateRoot,frozenApp,fullPlist,manifestFile,output,priorRuntime')
    fail('EXACT_PRODUCTION_STAGE_INPUT_REQUIRED');
  return stageSelection(input, true);
}
export async function stageExecutableSelection(input) { return stageSelection(input, false); }
async function stageSelection({ output, candidateRoot, manifestFile, frozenApp, priorRuntime, fullPlist }, production) {
  const parent = rootPath(path.dirname(path.resolve(output)));
  if (fs.existsSync(output) || !path.resolve(output).startsWith(parent + path.sep)) fail('NEW_STAGE_REQUIRED');
  const productionPackage = production ? await productionPackageBinding(candidateRoot, frozenApp) : null;
  const metadataBytes = production ? Buffer.from(json(productionCandidateMetadata(candidateRoot, productionPackage)))
    : readRegular(path.join(path.dirname(candidateRoot), 'candidate.json'));
  const metadata = JSON.parse(metadataBytes);
  if (metadata.status !== 'INACTIVE' || metadata.installed !== false || metadata.scheduled !== false || !metadata.executablePatchHash) fail('INACTIVE_EXECUTABLE_CANDIDATE_REQUIRED');
  if (metadata.outputRootHash !== (productionPackage?.runtimeRootHash ?? QUALIFIED_CANDIDATE_ROOT)) fail('UNQUALIFIED_CANDIDATE_ROOT');
  const verifiedCandidate = await verifyRuntime(candidateRoot, productionPackage?.runtimeRootHash ?? QUALIFIED_CANDIDATE_ROOT);
  const manifest = JSON.parse(readRegular(manifestFile));
  validateBoundedPilotManifest(manifest, production ? manifest.manifestDigest : QUALIFIED_MANIFEST_DIGEST, manifest.applicationSnapshotCommit);
  if (production) requireReconciledOperationalPreparation(manifest);
  // The manifest's scope decides its group and start counts; a historical manifest is the ten-record scope only.
  const scopeName = a6PilotScopeNameForRecords(manifest.selectedRecords?.map((record) => record.recordId));
  const scopeSize = scopeName === null ? null : a6PilotScope(scopeName).recordIds.length;
  if (scopeName === null || manifest.sourceGroups.length !== scopeSize || manifest.accounting.maximumPilotStarts !== 5 * scopeSize
    || (manifest.preparationQualification?.builder === undefined ? scopeName !== 'EXACT_TEN_RECORD_CAPTURE'
      : manifest.preparationQualification.pilotScope !== scopeName)
    || manifest.inputs.executableWatcherPatchSha256 !== metadata.executablePatchHash) fail('MANIFEST_CANDIDATE_MISMATCH');
  const executableBytes = productionPackage ? productionExecutableInputSourceBytes : executableInputSourceBytes;
  const isolated = productionPackage ? c341IsolatedRuntimeTrust(readRegular(path.join(REPOSITORY, C341_ISOLATED_RUNTIME_SOURCE)),
    readRegular(path.join(REPOSITORY, EXECUTABLE_INPUTS["lib/catalog-signing-keys.mjs"]))) : null;
  for (const [runtimeFile, sourceFile] of Object.entries(EXECUTABLE_INPUTS)) {
    const expected = hash(executableBytes(runtimeFile, readRegular(path.join(REPOSITORY, sourceFile)), isolated));
    if (manifest.inputs.executableWatcherInputs[sourceFile] !== expected
      || executableInputHash(metadata.executableInputHashes?.[runtimeFile]) !== expected
      || hash(readRegular(path.join(candidateRoot, runtimeFile))) !== expected) fail('EXECUTABLE_INPUT_MISMATCH');
  }
  let inactiveAdmission = null;
  if (production && current341AdmissionBuilder(manifest.preparationQualification?.builder)) {
    const { validateCurrent341AdmissionPreparation } = await import('./option-b-current-inventory-operational.mjs');
    inactiveAdmission = await validateCurrent341AdmissionPreparation({ bytes: readRegular(manifestFile), applicationRoot: frozenApp, runtimeRoot: candidateRoot });
  } else if (manifest.preparationQualification?.builder !== undefined) {
    // After the pin comparison above (which refuses a self-consistent manifest with an unpinned input on its own), a
    // successor manifest is re-validated from its recorded inputs: its ledger baseline against the approved ledger,
    // every production acquisition block against that ledger, its snapshot boundary, and its non-TEST evidence.
    requireReconciledOperationalPreparation(manifest);
    const { validateSuccessorPilotManifest } = await import('./option-b-pilot-package-successor.mjs');
    try { await validateSuccessorPilotManifest(manifest); } catch (error) { fail('SUCCESSOR_MANIFEST_UNVERIFIED: ' + (error?.code || error?.message)); }
  }
  const app = verifyFrozenPilotApplication({ checkout: frozenApp, manifest, implementation: REPOSITORY, inactiveAdmission });
  const prior = await verifyRuntime(priorRuntime, PRIOR_ROOT);
  const fullBytes = readRegular(fullPlist), full = parsePlist(fullBytes);
  if (hash(fullBytes) !== QUALIFIED_FULL_PLIST_HASH) fail('FULL_CONFIG_HASH_MISMATCH');
  validateFullConfiguration(full, prior.root);
  const dependencies = Object.fromEntries(['scripts/option-b-current-inventory-operational.mjs', 'scripts/freshness-k1-production-full-package.mjs', 'scripts/freshness-k1-production-full-observer.mjs', 'scripts/freshness-k1-production-scoped-observer.mjs', 'scripts/freshness-k1-production-scoped-preload.mjs', 'scripts/freshness-k1-production-observer-route.mjs', 'scripts/freshness-k1-production-registration-observer.mjs', 'scripts/freshness-k1-original-full-mechanics.mjs', 'scripts/freshness-k1-original-full-input-contract.mjs', 'scripts/option-b-protected-selection.mjs', 'scripts/option-b-installation-contract.mjs',
    'scripts/disposable-governed-tuple.mjs', 'scripts/executable-runtime-inputs.mjs',
    'scripts/acquisition-prospective-integration.mjs', 'scripts/acquisition-prospective-window.mjs',
    'scripts/freshness-k1-pilot-purpose.mjs', 'scripts/acquisition-prospective-registration.mjs',
    'scripts/freshness-k1-retained-recovery.mjs',
    'scripts/acquisition-prospective-transport-policy.mjs', 'scripts/acquisition-freshness-reservation.mjs',
    'scripts/acquisition-alltrails-diagnostic-policy.mjs',
    'scripts/acquisition-c265-renewal-policy.mjs', 'scripts/acquisition-microsoft-diagnostic-policy.mjs',
    'scripts/acquisition-c323-source-successor-policy.mjs', 'scripts/acquisition-c324-fifth-redirect-policy.mjs',
    'scripts/acquisition-c326-fabfitfun-diagnostic-policy.mjs',
    'shared/a6FreshnessCapacity.js', 'shared/a6PilotAllocation.js',
    'scripts/a6-authority-revocation-floor.mjs',
    'scripts/frozen-pilot-application.mjs', 'scripts/bounded-pilot-entry.mjs', 'scripts/bounded-dispatch-proof.mjs',
    'scripts/rewards-native-record-consumer-compiler.mjs', 'scripts/native-reviewed-candidate-custody.mjs',
    'scripts/freshness-maintenance-bridge.mjs', 'scripts/bounded-scoped-compiler.mjs',
    'scripts/freshness-counted-inventory.mjs', 'scripts/freshness-current341-preparation-consumption.mjs',
    'scripts/freshness-exact-tuple.mjs', 'scripts/catalog-maintenance-adapter-contracts.mjs', 'shared/a6ScopedInventoryBinding.js',
    'shared/a6PilotInventory.js', 'shared/rewardsRecordInventoryContracts.js',
    'shared/catalogValueHash.js', 'shared/catalogEnvelopeSignature.js',
    'scripts/record-proof-native-verifier.mjs', 'scripts/runtime-patches/record-proof-rendered.mjs',
    'scripts/runtime-patches/record-proof-rendered.patch', 'scripts/runtime-patches/record-proof-rendered.pins.json',
    'scripts/runtime-patches/pilot-real-page-registration-package.mjs',
    'scripts/runtime-patches/pilot-real-page-registration.mjs',
    'scripts/runtime-patches/pilot-real-page-registration.patch',
    'scripts/runtime-patches/pilot-real-page-candidate-capture.mjs',
    'scripts/runtime-patches/pilot-real-page-test-candidate-capture.mjs',
    'scripts/runtime-patches/pilot-real-page-test-replay-package.mjs',
    'scripts/test-fixtures/retained-evidence/paypal-cashback-capture-11.json',
    'scripts/freshness-pilot-proof-spec.mjs', 'catalog/pilot-real-page-registration.json',
    'catalog/pilot-record-proof-spec.json', 'catalog/option-b-pilot-manifest.json',
     'scripts/bounded-scoped-selector-execution.mjs', 'scripts/bounded-scoped-selector-result.mjs',
     'scripts/bounded-scoped-provenance.mjs', 'shared/a6AuthorityRevocation.js',
     'shared/catalogSigningKeys.js', 'shared/recordCurrentnessRuntime.js', 'shared/a6PilotScopes.js',
     'scripts/option-b-pilot-package-successor.mjs',
    'src/modules/ota/releaseAdmission.js'].map(name => [name, hash(readRegular(path.join(REPOSITORY, name)))]));
  const config = { Label: full.Label, Disabled: true, ProgramArguments: [process.execPath,
    selectorProgram(dependencies), '--supervised', '<protected-selection-root>'],
    WorkingDirectory: REPOSITORY, EnvironmentVariables: {}, ProcessType: 'Background', Umask: 63 };
  const body = { schemaVersion: 1, type: 'inactive-executable-bounded-selection', mode: 'SCOPED',
    candidate: { rootHash: verifiedCandidate.rootHash, fileCount: verifiedCandidate.fileCount },
    ...(productionPackage ? { productionPackage } : {}),
    manifestFile: path.resolve(manifestFile), manifestDigest: manifest.manifestDigest, app, prior,
    priorFullHash: hash(fullBytes), config, dependencies, metadataHash: hash(metadataBytes),
    signerKeyId: isolated?.keyId ?? ACTIVE_CATALOG_SIGNING_KEY_ID, ledgerPath: manifest.accounting.ledgerPath, scheduled: false };
  const temporary = fs.mkdtempSync(path.join(parent, '.selection-preparing-'));
  try {
    fs.cpSync(candidateRoot, path.join(temporary, 'runtime'), { recursive: true, errorOnExist: true });
    sealRuntime(path.join(temporary, 'runtime'));
    const nativeVerifier = await prepareRecordProofNativeVerifier({ priorRuntime: prior.root,
      output: path.join(temporary, 'native-verifier') });
    sealRuntime(path.join(temporary, 'native-verifier'));
    durable(path.join(temporary, 'candidate-metadata.json'), metadataBytes);
    body.nativeVerifier = { rootHash: nativeVerifier.rootHash, fileCount: nativeVerifier.fileCount };
    durable(path.join(temporary, 'selection.json'), json({ ...body, selectionHash: hash(Buffer.from(json(body))) }));
    durable(path.join(temporary, 'prior-full.plist'), fullBytes);
    durable(path.join(temporary, 'bounded-disabled.plist'), plistBytes(config));
    sync(temporary); await verifyExecutableSelection(temporary); fs.renameSync(temporary, output); sync(parent);
  } catch (e) { removeStagedTree(temporary); throw e; }
  return verifyExecutableSelection(output);
}
export async function verifyExecutableSelection(directory) {
  return verifySelectionStage(directory, null);
}
export async function verifyWindowZeroExecutableSelection(directory, basis) {
  if (!basis) fail('WINDOW_ZERO_STAGE_BASIS_REQUIRED');
  return verifySelectionStage(directory, { windowZeroBasis: basis });
}
async function verifySelectedStage(directory, authorityFile, restoreOnly = false) {
  return verifySelectionStage(directory, { authorityFile, restoreOnly });
}
async function verifySelectionStage(directory, continuation) {
  directory = rootPath(directory);
  const doc = JSON.parse(readRegular(path.join(directory, 'selection.json'))), { selectionHash, ...body } = doc;
  if (hash(Buffer.from(json(body))) !== selectionHash || body.type !== 'inactive-executable-bounded-selection'
    || body.mode !== 'SCOPED' || body.scheduled !== false || body.config.Disabled !== true
    || Object.keys(body.config).some(k => ['RunAtLoad', 'KeepAlive', 'StartCalendarInterval', 'StartInterval', 'WatchPaths'].includes(k))) fail('STAGE_TAMPERED_OR_FULL_EXPANSION');
  const expectedConfig = { Label: body.config.Label, Disabled: true, ProgramArguments: [process.execPath,
    selectorProgram(body.dependencies), '--supervised', '<protected-selection-root>'],
    WorkingDirectory: REPOSITORY, EnvironmentVariables: {}, ProcessType: 'Background', Umask: 63 };
  if (sha256Canonical(expectedConfig) !== sha256Canonical(body.config) || sha256Canonical(parsePlist(readRegular(path.join(directory, 'bounded-disabled.plist')))) !== sha256Canonical(expectedConfig)) fail('CONFIG_CHANGED');
  if (['scripts/executable-runtime-inputs.mjs', 'scripts/freshness-counted-inventory.mjs', 'scripts/freshness-current341-preparation-consumption.mjs',
    'scripts/freshness-exact-tuple.mjs', 'scripts/catalog-maintenance-adapter-contracts.mjs',
    'shared/a6ScopedInventoryBinding.js', 'shared/a6PilotInventory.js',
    'shared/rewardsRecordInventoryContracts.js', 'shared/catalogValueHash.js', 'shared/catalogEnvelopeSignature.js']
    .some(name => !Object.hasOwn(body.dependencies ?? {}, name))) fail('IMPLEMENTATION_DEPENDENCY_NOT_PINNED');
  for (const [name, expected] of Object.entries(body.dependencies)) if (hash(readRegular(path.join(REPOSITORY, name))) !== expected) fail('IMPLEMENTATION_DEPENDENCY_CHANGED');
  const candidateRoot = path.join(directory, 'runtime');
  const productionPackage = Object.hasOwn(body, 'productionPackage') ? await productionPackageBinding(candidateRoot, body.app.checkout) : null;
  if (productionPackage) {
    if (JSON.stringify(body.productionPackage) !== JSON.stringify(productionPackage)
      || body.candidate.rootHash !== productionPackage.runtimeRootHash
      || !readRegular(path.join(directory, 'candidate-metadata.json')).equals(Buffer.from(json(productionCandidateMetadata(candidateRoot, productionPackage)))))
      fail('PRODUCTION_PACKAGE_SELECTION_CHANGED');
  } else if (body.candidate.rootHash !== QUALIFIED_CANDIDATE_ROOT || body.manifestDigest !== QUALIFIED_MANIFEST_DIGEST) fail('UNQUALIFIED_SELECTION');
  await verifyRuntime(candidateRoot, productionPackage?.runtimeRootHash ?? QUALIFIED_CANDIDATE_ROOT); await verifyRuntime(body.prior.root, body.prior.rootHash);
  if (body.prior.rootHash !== PRIOR_ROOT || hash(readRegular(path.join(directory, 'prior-full.plist'))) !== body.priorFullHash
    || hash(readRegular(path.join(directory, 'candidate-metadata.json'))) !== body.metadataHash) fail('PRIOR_OR_METADATA_CHANGED');
  if (body.nativeVerifier?.rootHash !== QUALIFIED_RECORD_PROOF_VERIFIER_ROOT) fail('NATIVE_VERIFIER_NOT_QUALIFIED');
  const nativeVerifier = await verifyRecordProofNativeVerifier(path.join(directory, 'native-verifier'));
  if (body.nativeVerifier.fileCount !== nativeVerifier.fileCount) fail('NATIVE_VERIFIER_CHANGED');
  const manifest = JSON.parse(readRegular(body.manifestFile)); validateBoundedPilotManifest(manifest, body.manifestDigest, body.app.applicationSnapshotCommit);
  let inactiveAdmission = null;
  if (continuation?.windowZeroBasis && (!productionPackage
    || !current341AdmissionBuilder(manifest.preparationQualification?.builder)
    || manifest.preparationQualification?.builder === 'option-b-current-inventory-admission-preparation/v2'))
    fail('WINDOW_ZERO_PRODUCTION_STAGE_REQUIRED');
  if (productionPackage) {
    requireReconciledOperationalPreparation(manifest);
    if (current341AdmissionBuilder(manifest.preparationQualification?.builder)) {
      const admission = await import('./option-b-current-inventory-operational.mjs');
      const input = { bytes: readRegular(body.manifestFile), applicationRoot: body.app.checkout, runtimeRoot: candidateRoot };
      if (continuation?.windowZeroBasis) {
        inactiveAdmission = await admission.validateCurrent341WindowZeroAdmission({ ...input, basis: continuation.windowZeroBasis });
      } else {
        inactiveAdmission = continuation && admission.isCurrent341FiniteAdmissionBuilder(manifest.preparationQualification.builder)
          ? await admission.validateCurrent341AdmissionContinuation({ ...input, ...continuation })
          : await admission.validateCurrent341AdmissionPreparation(input);
      }
    } else {
      const { validateSuccessorPilotManifest } = await import('./option-b-pilot-package-successor.mjs');
      await validateSuccessorPilotManifest(manifest);
    }
    const isolated = c341IsolatedRuntimeTrust(readRegular(path.join(REPOSITORY, C341_ISOLATED_RUNTIME_SOURCE)),
    readRegular(path.join(REPOSITORY, EXECUTABLE_INPUTS["lib/catalog-signing-keys.mjs"])));
    if (body.signerKeyId !== (isolated?.keyId ?? ACTIVE_CATALOG_SIGNING_KEY_ID)) fail('EXECUTABLE_INPUT_MISMATCH');
    for (const [runtimeFile, sourceFile] of Object.entries(EXECUTABLE_INPUTS)) {
      const expected = hash(productionExecutableInputSourceBytes(runtimeFile, readRegular(path.join(REPOSITORY, sourceFile)), isolated));
      if (manifest.inputs.executableWatcherInputs[sourceFile] !== expected || hash(readRegular(path.join(candidateRoot, runtimeFile))) !== expected)
        fail('EXECUTABLE_INPUT_MISMATCH');
    }
  }
  verifyFrozenPilotApplication({ checkout: body.app.checkout, manifest, implementation: REPOSITORY, inactiveAdmission });
  return { ...doc, directory };
}
// The sha256 of a ledger's first `lines` lines (each with its newline), or null when it has fewer or cannot be read.
function ledgerBaselineHash(file, lines) {
  let bytes;
  try { bytes = readRegular(file); } catch { return null; }
  let end = 0;
  for (let line = 0; line < lines; line += 1) {
    const next = bytes.indexOf(0x0a, end);
    if (next < 0) return null;
    end = next + 1;
  }
  return hash(bytes.subarray(0, end));
}
async function authorization(root, stage, file, { restoreOnly = false, authorityBytes = null } = {}) {
  const bytes = authorityBytes || readRegular(file);
  const stat = authorityBytes ? null : fs.statSync(file);
  const a = JSON.parse(bytes);
  const offline = a.mode === 'OFFLINE_QUALIFICATION';
  const fixed = path.join(os.homedir(), '.config/catalystcash/catalog-control-v19-identities/bounded-pilot-authorization.json');
  const destination = path.join(os.homedir(), '.config/catalystcash/catalog-control-v19-identities/bounded-selection');
  if ((!authorityBytes && (stat.uid !== process.getuid() || stat.nlink !== 1 || (stat.mode & 0o077)))
    || a.type !== 'governed-bounded-pilot-authorization' || a.manifestDigest !== stage.manifestDigest
    || a.appSnapshotCommit !== stage.app.applicationSnapshotCommit || a.runtimeRootHash !== stage.candidate.rootHash || a.selectionHash !== stage.selectionHash
    || a.closedAggregates !== true || a6PilotScope(a.scope) === null) fail('UNAUTHORIZED_SELECTION');
  // The authority's scope is exactly the staged manifest's records. A successor manifest's ledger baseline lies inside
  // the authority's own allocation prefix of the ledger it spends: that ledger opens with exactly the baseline's bytes
  // (its first `baselineStarts` lines hash to `baselineLedgerHash`), and a SUPERVISED authority spends the manifest's
  // own ledger. An offline qualification spends a disposable copy, bound by the same content.
  const stagedManifest = JSON.parse(readRegular(stage.manifestFile));
  if (!isExactA6PilotScope(a.scope, stagedManifest.selectedRecords?.map((record) => record.recordId))) fail('UNAUTHORIZED_SELECTION');
  if (stagedManifest.preparationQualification?.builder !== undefined) {
    const { baselineStarts, baselineLedgerHash, ledgerPath } = stagedManifest.accounting;
    // SUPERVISED also needs its signed allocation (admission refuses an allocation-free start anyway); an offline
    // qualification's allocation, when it carries one, is held to the same prefix.
    const prefix = a.allocation?.ledgerPrefixRecords;
    if (typeof a.ledgerPath !== 'string' || ledgerBaselineHash(a.ledgerPath, baselineStarts) !== baselineLedgerHash
      || (!offline && (a.ledgerPath !== ledgerPath || a.allocation === undefined))
      || (a.allocation !== undefined && (!Number.isSafeInteger(prefix) || prefix < baselineStarts))) fail('UNAUTHORIZED_SELECTION');
  }
  if (offline ? !root.startsWith(path.dirname(file) + path.sep) || !root.split(path.sep).some(p => p.startsWith('bounded-offline-'))
    : root !== destination || path.resolve(file) !== fixed || a.mode !== 'SUPERVISED') fail('PROTECTED_SELECTOR_SCOPE_REQUIRED');
  const verifier = await import(pathToFileURL(path.join(stage.directory, 'runtime/lib/bounded-pilot-authorization.mjs')).href);
  await verifier.verifyBoundedPilotAuthorization(a, { offline, restoreOnly });
  let needsGenesis = false;
  if (!restoreOnly) {
    const floorRoot = path.join(a.stateRoot, 'a6-authority-revocations');
    const markers = ['genesis.json', 'events', 'floor.json'].map(name => fs.existsSync(path.join(floorRoot, name)));
    needsGenesis = markers.every(value => !value);
    if (needsGenesis && a.authorityEpoch !== 1) fail('GENESIS_AUTHORITY_REQUIRED');
    if (!needsGenesis) {
      const floor = await import(pathToFileURL(path.join(stage.directory, 'runtime/lib/a6-authority-revocation-floor.mjs')).href);
      floor.verifyA6RuntimeRevocationFloor({ root: floorRoot, authority: a });
    }
  }
  return { bytes, a, needsGenesis };
}
/** Verify a preserved outbox's selection even when its pointer was rolled back. */
export async function verifyRetainedExecutableSelection(directory, command) {
  const readOnly = command === 'status' || command === 'copy';
  if (arguments.length !== 2 || (!readOnly && command !== 'wake' && command !== 'resend'))
    fail('PROTECTED_SELECTOR_SCOPE_REQUIRED');
  const identities = path.join(os.homedir(), '.config/catalystcash/catalog-control-v19-identities');
  const authorityFile = path.join(identities, 'bounded-pilot-authorization.json');
  // Retained evidence may describe a failed or stopped acquisition. A command
  // that changes or delivers an outbox still needs current signed authority.
  const stage = await verifySelectedStage(directory, authorityFile, true);
  // The exact historical stage verifier already pins its original runtime and
  // manifest. Only a production package uses the signed continuation path.
  if (!Object.hasOwn(stage, 'productionPackage')) return stage;
  await authorization(path.join(identities, 'bounded-selection'), stage, authorityFile, { restoreOnly: readOnly });
  return stage;
}
// Read-only structural observation; signatures, floor, custody and execution remain separate gates.
export function readExecutableSelectionContext(root) {
  return readSelectionContext(root, null);
}
/** Confined readonly TEST association, never execution/cutover or an authority constructor. */
export async function readCurrent341PreclaimSelectionForTest(input) {
  if (!input || types.isProxy(input) || Object.getPrototypeOf(input) !== Object.prototype) fail('TEST_CONTEXT_DATA_REQUIRED');
  const fields = Object.getOwnPropertyDescriptors(input);
  if (Reflect.ownKeys(fields).sort().join('|') !== 'capability|root'
    || Object.values(fields).some(field => !field.enumerable || !Object.hasOwn(field, 'value'))) fail('TEST_CONTEXT_DATA_REQUIRED');
  const { current341TestDerivativeBinding } = await import('./test-helpers/current341-test-derivative.mjs');
  const binding = current341TestDerivativeBinding(fields.capability.value), base = rootPath(binding.options.root);
  if (!base.startsWith(fs.realpathSync(os.tmpdir()) + path.sep) || !path.basename(base).startsWith('bounded-offline-current884-')
    || fields.root.value !== path.join(base, 'preclaim-selection')) fail('TEST_CONTEXT_ROOT_REQUIRED');
  return readSelectionContext(fields.root.value, Object.freeze({ base, manifestFile: path.join(base, 'manifest.json'),
    authorityFile: path.join(base, 'preclaim-authority.json'), stageDirectory: path.join(base, 'inactive-stage'),
    manifestDigest: binding.manifestDigest, runtimeRootHash: binding.runtimeRootHash, tupleDigest: binding.tupleDigest }));
}
async function readSelectionContext(root, testBinding) {
  root = rootPath(root);
  const rootIdentity = fs.lstatSync(root, { bigint: true });
  const capture = file => {
    const bytes = readRegular(file), stat = fs.lstatSync(file, { bigint: true });
    if (!stat.isFile() || stat.nlink !== 1n || stat.uid !== BigInt(process.getuid()) || (stat.mode & 0o077n)) fail('PROTECTED_CONTEXT_FILE_REQUIRED');
    return { bytes, identity: ['dev', 'ino', 'size', 'mtimeNs', 'ctimeNs', 'mode', 'uid', 'nlink'].map(key => String(stat[key])).join('|') };
  };
  const stable = (file, prior) => { const next = capture(file); if (prior.identity !== next.identity || !prior.bytes.equals(next.bytes)) fail('CONTEXT_CHANGED_DURING_READ'); };
  if (fs.existsSync(path.join(root, '.selection.lock'))) fail('PARTIAL_CUTOVER');
  const pointerFile = path.join(root, 'current.json'), capturedPointer = capture(pointerFile), current = JSON.parse(capturedPointer.bytes);
  if (!current || Object.keys(current).sort().join('|') !== ['stageDirectory', 'selectionHash', 'authorityFile', 'authorityHash', 'authorityBase64', 'previousBase64'].sort().join('|')
    || ![current.stageDirectory, current.authorityFile].every(file => typeof file === 'string' && path.resolve(file) === file)) fail('PROTECTED_CONTEXT_POINTER_INVALID');
  const capturedAuthority = capture(current.authorityFile), authority = JSON.parse(capturedAuthority.bytes);
  if (!authority || authority.type !== 'governed-bounded-pilot-authorization' || !['SUPERVISED', 'OFFLINE_QUALIFICATION'].includes(authority.mode)
    || (current.previousBase64 !== null && typeof current.previousBase64 !== 'string')) fail('PROTECTED_CONTEXT_AUTHORITY_INVALID');
  const fixed = path.join(os.homedir(), '.config/catalystcash/catalog-control-v19-identities');
  if (testBinding) {
    if (authority.mode !== 'SUPERVISED' || current.authorityFile !== testBinding.authorityFile
      || current.stageDirectory !== testBinding.stageDirectory) fail('TEST_CONTEXT_BINDING_REQUIRED');
  } else if (authority.mode === 'OFFLINE_QUALIFICATION') {
    const parent = rootPath(path.dirname(current.authorityFile));
    if (!parent.startsWith(fs.realpathSync(os.tmpdir()) + path.sep) || !parent.split(path.sep).some(part => part.startsWith('bounded-offline-'))
      || !root.startsWith(parent + path.sep) || !current.stageDirectory.startsWith(parent + path.sep)) fail('QUALIFICATION_CONTEXT_ISOLATION_REQUIRED');
  } else if (authority.mode !== 'SUPERVISED' || root !== path.join(fixed, 'bounded-selection')
    || current.authorityFile !== path.join(fixed, 'bounded-pilot-authorization.json')) fail('PROTECTED_SELECTOR_SCOPE_REQUIRED');
  if (hash(capturedAuthority.bytes) !== current.authorityHash || capturedAuthority.bytes.toString('base64') !== current.authorityBase64) fail('AUTHORITY_CHANGED');
  const stage = testBinding ? await verifyExecutableSelection(current.stageDirectory)
    : await verifySelectedStage(current.stageDirectory, current.authorityFile);
  if (stage.selectionHash !== current.selectionHash || authority.selectionHash !== stage.selectionHash
    || authority.manifestDigest !== stage.manifestDigest || authority.runtimeRootHash !== stage.candidate.rootHash
    || authority.appSnapshotCommit !== stage.app.applicationSnapshotCommit) fail('SELECTION_CHANGED');
  let capturedManifest = null;
  if (testBinding) {
    if (stage.manifestFile !== testBinding.manifestFile || stage.manifestDigest !== testBinding.manifestDigest
      || stage.candidate.rootHash !== testBinding.runtimeRootHash) fail('TEST_CONTEXT_BINDING_REQUIRED');
    capturedManifest = capture(stage.manifestFile);
    const manifest = JSON.parse(capturedManifest.bytes), { manifestDigest, ...body } = manifest;
    const scope = 'EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY';
    if (manifestDigest !== testBinding.manifestDigest || sha256Canonical(body) !== manifestDigest
      || manifest.localMaintenanceTuple?.digest !== testBinding.tupleDigest || authority.scope !== scope
      || !isExactA6PilotScope(scope, manifest.selectedRecords?.map(record => record.recordId))) fail('TEST_CONTEXT_BINDING_REQUIRED');
  }
  stable(pointerFile, capturedPointer); stable(current.authorityFile, capturedAuthority);
  if (capturedManifest) stable(stage.manifestFile, capturedManifest);
  const after = fs.lstatSync(root, { bigint: true });
  if (fs.realpathSync(root) !== root || ['dev', 'ino', 'mode', 'uid'].some(key => rootIdentity[key] !== after[key])
    || fs.existsSync(path.join(root, '.selection.lock'))) fail('CONTEXT_CHANGED_DURING_READ');
  const immutable = value => { if (value && typeof value === 'object') { for (const child of Object.values(value)) immutable(child); Object.freeze(value); } return value; };
  return immutable({ type: 'readonly-executable-selection-context', humanContextDigest: null, mode: testBinding ? 'CONFINED_TEST_READONLY' : authority.mode, root, pointer: current,
    pointerSha256: hash(capturedPointer.bytes), authority, authorityBytesBase64: capturedAuthority.bytes.toString('base64'),
    authorityBytesSha256: hash(capturedAuthority.bytes), stage, executionAuthority: false, claimAllowed: false, launchAllowed: false, authenticatedAuthority: false });
}
const pointer = root => fs.existsSync(path.join(root, 'current.json')) ? readRegular(path.join(root, 'current.json')) : null;
function switchPointer(root, bytes) {
  if (bytes === null) { fs.unlinkSync(path.join(root, 'current.json')); sync(root); return; }
  const temp = path.join(root, '.pointer-' + crypto.randomUUID()); durable(temp, bytes);
  fs.renameSync(temp, path.join(root, 'current.json')); sync(root);
}
const C341_ADMISSION_BUILDER = 'option-b-current-inventory-admission-preparation/c341-v1';

function cutoverFile(file, privateMode = false) {
  const identity = () => {
    const info = fs.lstatSync(file, { bigint: true });
    if (!info.isFile() || info.uid !== BigInt(process.getuid()) || info.nlink !== 1n
      || (info.mode & (privateMode ? 0o077n : 0o022n)) || fs.realpathSync(file) !== file) fail('C341_CUTOVER_CUSTODY_REQUIRED');
    return ['dev', 'ino', 'mode', 'size', 'mtimeNs', 'ctimeNs'].map(key => String(info[key])).join('|');
  };
  const witness = identity(), bytes = readRegular(file);
  const verify = () => {
    if (identity() !== witness || !readRegular(file).equals(bytes) || identity() !== witness) fail('C341_CUTOVER_INPUT_CHANGED');
  };
  verify();
  return { bytes, verify };
}

async function prepareC341Cutover(root, stageDirectory, authorityFile, before) {
  // An untrusted hint selects only a stricter path. Full tuple reconstruction
  // and the original fixed programme/signer are still required.
  const selectorFile = path.join(rootPath(stageDirectory), 'selection.json');
  const hint = readRegular(selectorFile), document = JSON.parse(hint);
  if (!Object.hasOwn(document, 'productionPackage')) return null;
  const manifestHint = readRegular(document.manifestFile);
  const manifest = JSON.parse(manifestHint);
  if (manifest.preparationQualification?.builder !== C341_ADMISSION_BUILDER) return null;
  const selected = cutoverFile(selectorFile), manifestFile = cutoverFile(document.manifestFile);
  if (!selected.bytes.equals(hint) || !manifestFile.bytes.equals(manifestHint)) fail('C341_CUTOVER_INPUT_CHANGED');
  const fixed = path.join(os.homedir(), '.config/catalystcash/catalog-control-v19-identities');
  if (root !== path.join(fixed, 'bounded-selection') || authorityFile !== path.join(fixed, 'bounded-pilot-authorization.json'))
    fail('PROTECTED_SELECTOR_SCOPE_REQUIRED');
  const priorPointer = before === null ? null : cutoverFile(path.join(root, 'current.json'), true);
  if (priorPointer && !priorPointer.bytes.equals(before)) fail('STALE_CUTOVER');
  const source = await import('./freshness-k1-pilot-purpose.mjs');
  const adopted = source.readC341AdoptedProgramme();
  if (!adopted || manifest.sourceCloseout?.purposeDescriptorSha256 !== adopted.descriptorSha256)
    fail('C341_CUTOVER_PROGRAMME_REQUIRED');
  const capture = cutoverFile(authorityFile), offered = JSON.parse(capture.bytes);
  const { readAnchorRenewalConfiguration, civilDateOf } = await import('./freshness-pilot-anchor-renewal.mjs');
  const configPath = path.join(adopted.renewalRoot, 'pilot-anchor-renewal.json');
  const configBytes = cutoverFile(configPath);
  const config = readAnchorRenewalConfiguration(adopted.renewalRoot);
  const ledgerPath = config.ledgerPath;
  if (config.activation !== 'ACTIVE' || config.signingPath !== 'K1_SUPERVISED' || offered.mode !== 'SUPERVISED'
    || config.stateRoot !== offered.stateRoot || config.appSnapshotCommit !== offered.appSnapshotCommit
    || ledgerPath !== offered.ledgerPath || ledgerPath !== manifest.accounting.ledgerPath)
    fail('C341_CUTOVER_AUTHORITY_REQUIRED');
  const ledger = cutoverFile(ledgerPath), journal = cutoverFile(ledgerPath + '.prospective-integration-attempts.jsonl');
  const sourceLock = ledgerPath + '.lock';
  const currentWindow = () => {
    const now = new Date(), time = now.toISOString();
    const index = adopted.descriptor.core.windows.findIndex(window =>
      window.civilDate === civilDateOf(now) && time >= window.effectiveFrom && time < window.expiresAt);
    if (index < 1 || (before === null && index !== 1) || (before !== null && index < 2)
      || time < offered.validFrom || time >= offered.validUntil || fs.lstatSync(sourceLock, { throwIfNoEntry: false }))
      fail('C341_CUTOVER_CURRENT_DAY_REQUIRED');
    return index;
  };
  const index = currentWindow();
  const stage = await verifySelectedStage(stageDirectory, authorityFile);
  const auth = await authorization(root, stage, authorityFile);
  if (!auth.bytes.equals(capture.bytes)) fail('AUTHORITY_CHANGED');
  let verifyBootstrap = null;
  if (before !== null) {
    const prior = JSON.parse(before);
    const previousAuthority = Buffer.from(prior.authorityBase64 ?? '', 'base64');
    if (prior.stageDirectory !== stage.directory || prior.selectionHash !== stage.selectionHash
      || prior.authorityFile !== authorityFile || previousAuthority.toString('base64') !== prior.authorityBase64
      || hash(previousAuthority) !== prior.authorityHash) fail('C341_CUTOVER_PREDECESSOR_REFUSED');
    const { a: priorAuthority } = await authorization(root, stage, authorityFile,
      { restoreOnly: true, authorityBytes: previousAuthority });
    const { a6UnsignedAuthorityHash } = await import('../shared/a6AuthorityRevocation.js');
    const target = offered.supersedes;
    if (!target || target.authorityId !== priorAuthority.authorityId || target.authorityEpoch !== priorAuthority.authorityEpoch
      || target.unsignedAuthorityHash !== await a6UnsignedAuthorityHash(priorAuthority)
      || offered.lifecycleId !== priorAuthority.lifecycleId || offered.policyHash !== priorAuthority.policyHash
      || offered.authorityEpoch !== priorAuthority.authorityEpoch + 1) fail('C341_CUTOVER_PREDECESSOR_REFUSED');
  } else {
    if (offered.authorityEpoch !== 1 || offered.supersedes !== null) fail('C341_CUTOVER_INITIAL_AUTHORITY_REQUIRED');
    const { inspectFirstK1DayBootstrap } = await import('./freshness-k1-retained-recovery.mjs');
    const { inspectPilotReadonlyLogicalState } = await import('./freshness-pilot-readonly-snapshot.mjs');
    verifyBootstrap = async () => {
      const bootstrap = await inspectFirstK1DayBootstrap(adopted.renewalRoot, offered.stateRoot);
      if (!bootstrap?.windowZero || !bootstrap.ledger.equals(ledger.bytes)
        || bootstrap.appSnapshotCommit !== offered.appSnapshotCommit || bootstrap.runtimeRootHash !== offered.runtimeRootHash
        || bootstrap.ownerPrincipalId !== config.ownerPrincipalId || bootstrap.ownerEpoch !== config.ownerEpoch
        || bootstrap.logicalStateSha256 !== (await inspectPilotReadonlyLogicalState(offered.stateRoot)).logicalStateSha256)
        fail('C341_CUTOVER_WINDOW_ZERO_REQUIRED');
    };
    await verifyBootstrap();
  }
  const recheck = () => {
    selected.verify(); manifestFile.verify(); configBytes.verify(); capture.verify(); ledger.verify(); journal.verify();
    priorPointer?.verify();
    const current = source.readC341AdoptedProgramme();
    if (currentWindow() !== index || current?.head !== adopted.head || current?.renewalRoot !== adopted.renewalRoot
      || current?.descriptorSha256 !== adopted.descriptorSha256 || current?.sourceAuthoritySha256 !== adopted.sourceAuthoritySha256
      || sha256Canonical(current.records) !== sha256Canonical(adopted.records)) fail('C341_CUTOVER_PROGRAMME_CHANGED');
  };
  recheck();
  return { stage, auth, recheck, verifyBootstrap };
}

export async function cutoverExecutableSelection({ root, stageDirectory, authorityFile, expectedCurrentHash, fault }) {
  root = rootPath(root); const held = lock(root); let intent;
  try {
    const before = pointer(root);
    if ((before ? hash(before) : null) !== expectedCurrentHash) fail('STALE_CUTOVER');
    const retained = await prepareC341Cutover(root, stageDirectory, authorityFile, before);
    const stage = retained?.stage ?? await verifyExecutableSelection(stageDirectory);
    const auth = retained?.auth ?? await authorization(root, stage, authorityFile);
    if (auth.a.mode !== 'OFFLINE_QUALIFICATION') requireReconciledOperationalPreparation(JSON.parse(readRegular(stage.manifestFile)));
    if (fault && auth.a.mode !== 'OFFLINE_QUALIFICATION') fail('FAULT_INJECTION_OFFLINE_ONLY');
    const after = Buffer.from(json({ stageDirectory: stage.directory, selectionHash: stage.selectionHash,
      authorityFile: path.resolve(authorityFile), authorityHash: hash(auth.bytes), authorityBase64: auth.bytes.toString('base64'),
      previousBase64: before?.toString('base64') ?? null }));
    intent = { ...held.owner, beforeBase64: before?.toString('base64') ?? null, afterBase64: after.toString('base64'),
      authorityFile: path.resolve(authorityFile), authorityHash: hash(auth.bytes), authorityBase64: auth.bytes.toString('base64'),
      stageDirectory: stage.directory };
    durable(path.join(held.directory, 'transaction.json'), json(intent)); sync(held.directory);
    if (fault === 'before-switch') throw new Error('injected-before-switch');
    if (!readRegular(authorityFile).equals(auth.bytes)) fail('AUTHORITY_CHANGED');
    const floor = await import(pathToFileURL(path.join(stage.directory, 'runtime/lib/a6-authority-revocation-floor.mjs')).href);
    if (retained?.verifyBootstrap) await retained.verifyBootstrap();
    retained?.recheck();
    if (auth.needsGenesis) {
      floor.initializeA6RuntimeRevocationFloor({
        root: path.join(auth.a.stateRoot, 'a6-authority-revocations'),
        authority: auth.a,
      });
    }
    floor.verifyA6RuntimeRevocationFloor({
      root: path.join(auth.a.stateRoot, 'a6-authority-revocations'),
      authority: auth.a,
    });
    const immediatelyBefore = pointer(root);
    if ((immediatelyBefore ? hash(immediatelyBefore) : null) !== expectedCurrentHash
      || JSON.parse(readRegular(path.join(held.directory, 'owner.json'))).token !== held.owner.token
      || !readRegular(authorityFile).equals(auth.bytes)) fail('STALE_CUTOVER');
    switchPointer(root, after);
    if (fault === 'after-switch') throw new Error('injected-after-switch');
    if (fault === 'crash-after-switch') process.exit(92);
    durable(path.join(root, 'history-' + held.owner.token + '.json'), json({ ...intent, state: 'COMMITTED' })); sync(root);
    held.release(); return { state: 'COMMITTED', selectionHash: stage.selectionHash, scheduled: false };
  } catch (e) {
    if (intent) { const current = pointer(root); if (current && current.toString('base64') === intent.afterBase64) switchPointer(root, intent.beforeBase64 === null ? null : Buffer.from(intent.beforeBase64, 'base64')); }
    held.release(); throw e;
  }
}
export async function rollbackExecutableSelection({ root, authorityFile }) {
  root = rootPath(root); const held = lock(root);
  try {
    const current = JSON.parse(pointer(root)), stage = await verifySelectedStage(current.stageDirectory, current.authorityFile, true);
    const authorityBytes = Buffer.from(current.authorityBase64 || '', 'base64');
    if (path.resolve(authorityFile) !== current.authorityFile
      || hash(authorityBytes) !== current.authorityHash) fail('ROLLBACK_AUTHORITY_MISMATCH');
    await authorization(root, stage, authorityFile, { restoreOnly: true, authorityBytes });
    const before = pointer(root), restored = current.previousBase64 === null ? null : Buffer.from(current.previousBase64, 'base64');
    durable(path.join(held.directory, 'transaction.json'), json({ ...held.owner, beforeBase64: before.toString('base64'),
      afterBase64: restored?.toString('base64') ?? null, stageDirectory: stage.directory,
      authorityFile: current.authorityFile, authorityHash: current.authorityHash,
      authorityBase64: current.authorityBase64 })); sync(held.directory);
    switchPointer(root, restored);
    durable(path.join(root, 'history-' + held.owner.token + '.json'), json({ state: 'ROLLED_BACK', from: hash(before), to: restored ? hash(restored) : null })); sync(root);
    held.release(); return { state: 'ROLLED_BACK', ledgerRestored: false, evidenceRemoved: false };
  } catch (e) { held.release(); throw e; }
}
export async function recoverExecutableSelection({ root, authorityFile, ownerToken }) {
  root = rootPath(root); const directory = path.join(root, '.selection.lock');
  const owner = JSON.parse(readRegular(path.join(directory, 'owner.json')));
  if (owner.token !== ownerToken || owner.phase !== 'PREPARED'
    || !(owner.beforeBase64 === null || typeof owner.beforeBase64 === 'string')) fail('RECOVERY_OWNER_MISMATCH');
  try { process.kill(owner.pid, 0); fail('RECOVERY_LIVE_WRITER'); } catch (e) { if (e.code !== 'ESRCH') throw e; }
  try { fs.mkdirSync(path.join(directory, 'recovery')); } catch { fail('CONCURRENT_RECOVERY'); }
  const transactionFile = path.join(directory, 'transaction.json');
  if (!fs.existsSync(transactionFile)) {
    const current = pointer(root), current64 = current?.toString('base64') ?? null;
    if (current64 !== owner.beforeBase64) fail('UNKNOWN_PREPARATION_STATE');
    durable(path.join(root, 'history-' + ownerToken + '.json'), json({
      state: 'RECOVERED_PREPARATION', beforeBase64: owner.beforeBase64,
    })); sync(root);
    fs.rmSync(directory, { recursive: true }); sync(root);
    return { state: 'RECOVERED_PREPARATION', ledgerRestored: false };
  }
  const intent = JSON.parse(readRegular(transactionFile)), stage = await verifySelectedStage(intent.stageDirectory, intent.authorityFile, true);
  const authorityBytes = Buffer.from(intent.authorityBase64 || '', 'base64');
  if (path.resolve(authorityFile) !== path.resolve(intent.authorityFile)
    || hash(authorityBytes) !== intent.authorityHash) fail('RECOVERY_AUTHORITY_MISMATCH');
  await authorization(root, stage, authorityFile, { restoreOnly: true, authorityBytes });
  const current = pointer(root), current64 = current?.toString('base64') ?? null;
  if (current64 !== intent.beforeBase64 && current64 !== intent.afterBase64) fail('UNKNOWN_PARTIAL_CUTOVER');
  if (current64 === intent.afterBase64) switchPointer(root, intent.beforeBase64 === null ? null : Buffer.from(intent.beforeBase64, 'base64'));
  durable(path.join(root, 'history-' + ownerToken + '.json'), json({ state: 'RECOVERED_TO_PRIOR', intent })); sync(root);
  if (JSON.parse(readRegular(path.join(directory, 'owner.json'))).token !== ownerToken) fail('RECOVERY_OWNER_CHANGED');
  fs.rmSync(directory, { recursive: true }); sync(root); return { state: 'RECOVERED_TO_PRIOR', ledgerRestored: false };
}
// The scheduler's target is `--supervised <root>` with no claim. Under a SCOPED authority the
// runtime refuses to start without a claim-bound occurrence context, so that path cannot be
// a bare spawn: when the protected root carries `scoped-run.json` it becomes the production
// occurrence — composed in the pinned bridge, which calls back into THIS module with the
// claim — and `--reconcile <root>` settles what an earlier process left behind without
// claiming or executing anything. Without the configuration the bare spawn is kept for the
// offline harness, where the child's own refusal is part of the evidence.
async function productionScopedRun(root, stage, a, bytes, { claimNew, observedOwner=null }) {
  const bridge = await import(pathToFileURL(path.join(REPOSITORY, 'scripts/freshness-maintenance-bridge.mjs')).href);
  return bridge.productionScopedRunBridge({ root, stage: stage.directory, authority: a, authorityBytes: bytes, claimNew,
    executeSelection: (selectedRoot,options)=>supervisedExecutableSelection(selectedRoot,{...options,observedOwner}), verifySelection: async directory => {
      if (stage.directory !== directory) fail('SELECTION_CHANGED');
      const current = JSON.parse(pointer(root));
      if (current.stageDirectory !== directory || current.authorityHash !== hash(bytes)) fail('SELECTION_CHANGED');
      return verifySelectedStage(directory, current.authorityFile, true);
    } });
}
export async function reconcileExecutableSelection(root) {
  root = rootPath(root);
  if (fs.existsSync(path.join(root, '.selection.lock'))) fail('PARTIAL_CUTOVER');
  const current = JSON.parse(pointer(root)), stage = await verifySelectedStage(current.stageDirectory, current.authorityFile, true);
  requireReconciledOperationalPreparation(JSON.parse(readRegular(stage.manifestFile)));
  const { bytes, a } = await authorization(root, stage, current.authorityFile, { restoreOnly: true });
  if (hash(bytes) !== current.authorityHash || stage.selectionHash !== current.selectionHash) fail('SELECTION_CHANGED');
  if (!fs.existsSync(path.join(root, 'scoped-run.json'))) fail('SCOPED_RUN_CONFIGURATION_REQUIRED');
  return productionScopedRun(root, stage, a, bytes, { claimNew: false });
}
export async function supervisedExecutableSelection(root, { claim = null, authorityHash = null, observedOwner = null } = {}) {
  root = rootPath(root);
  if (fs.existsSync(path.join(root, '.selection.lock'))) fail('PARTIAL_CUTOVER');
  const current = JSON.parse(pointer(root)), stage = await verifySelectedStage(current.stageDirectory, current.authorityFile);
  requireReconciledOperationalPreparation(JSON.parse(readRegular(stage.manifestFile)));
  const { bytes, a } = await authorization(root, stage, current.authorityFile);
  if (hash(bytes) !== current.authorityHash || stage.selectionHash !== current.selectionHash) fail('SELECTION_CHANGED');
  if (claim === null && authorityHash === null && fs.existsSync(path.join(root, 'scoped-run.json'))) return productionScopedRun(root, stage, a, bytes, { claimNew: true, observedOwner });
  const environment = { PATH: '/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin', HOME: os.homedir(),
    ...a.watcherEnvironment, CC_REPO: stage.app.checkout, WATCHER_STATE_DIR: a.stateRoot,
    CATALOG_BOUNDED_PILOT_AUTHORIZATION_PATH: current.authorityFile };
  if (!a.stateRoot || !a.releaseBundle || !a.releaseBinding || !a.watcherEnvironment) fail('GOVERNED_RELEASE_AND_WATCHER_REFERENCES_REQUIRED');
  await verifyRuntime(path.join(stage.directory, 'runtime'), stage.candidate.rootHash);
  const args = [path.join(stage.directory, 'runtime/tools/run-bounded-pilot.mjs'), '--pilot-manifest', stage.manifestFile,
    '--pilot-manifest-digest', stage.manifestDigest, '--release-bundle', a.releaseBundle,
    '--release-binding', a.releaseBinding, '--expected-app-commit', stage.app.applicationSnapshotCommit,
    '--max-bundle-age-seconds', '604800'];
  if (claim !== null || authorityHash !== null) return executeVerifiedScopedSelection({ stage, authority: a, authorityBytes: bytes, args, environment, claim, authorityHash, observedOwner });
  const child = spawn(process.execPath, args, { cwd: path.join(stage.directory, 'runtime'), env: environment, stdio: 'inherit' });
  return new Promise((resolve, reject) => { child.once('error', reject); child.once('exit', (code, signal) => resolve({ code: code ?? 78, signal, scheduled: false })); });
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [mode, input] = process.argv.slice(2);
    if (mode === '--verify-current341-preparation' && process.argv.length !== 4) fail('EXACT_PREPARATION_INPUT_REQUIRED');
    const result = mode === '--verify-current341-preparation' ? await verifyInactiveCurrent341Preparation(JSON.parse(readRegular(input)))
      : mode === '--supervised' ? await supervisedExecutableSelection(input) : mode === '--verify' ? await verifyExecutableSelection(input)
      : mode === '--stage' ? await stageExecutableSelection(JSON.parse(readRegular(input)))
      : mode === '--cutover' ? await cutoverExecutableSelection(JSON.parse(readRegular(input)))
      : mode === '--rollback' ? await rollbackExecutableSelection(JSON.parse(readRegular(input)))
      : mode === '--recover' ? await recoverExecutableSelection(JSON.parse(readRegular(input)))
      : mode === '--reconcile' ? await reconcileExecutableSelection(input) : fail('EXACT_MODE_REQUIRED');
    console.log(json(result)); if (result.code) process.exitCode = result.code;
  } catch (e) { console.error(e.message); process.exitCode = 78; }
}
