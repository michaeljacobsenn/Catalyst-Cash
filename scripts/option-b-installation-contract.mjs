// Exact offline installation bindings. These are integrity pins, never authority.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { sha256Canonical } from './catalog-maintenance-adapter-contracts.mjs';
import { validateBoundedPilotManifest } from './bounded-pilot-entry.mjs';
import { acquisitionState, readAcquisitionLedger } from './acquisition-grant-ledger.mjs';
import { validateA6FreshnessCapacity } from '../shared/a6FreshnessCapacity.js';
import { resolveFreshnessLedgerGrant, freshnessReservationState } from './acquisition-freshness-reservation.mjs';
import { APPROVED_ACQUISITION_LEDGER } from './acquisition-approved-extension.mjs';
import { A6_PILOT_SCOPES, a6PilotScope, a6PilotScopeNameForRecords } from '../shared/a6PilotScopes.js';

export const REPOSITORY = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const BINDING = Object.freeze({
  acceptedCommit: '5c2ce5691c69789c8fe237c4a08ac2277b1b9106',
  pilotSnapshot: '546d6b009ebd066a9d4088788aa89e9f43c6a9d7',
  manifestDigest: '3114a59c881d37cdc1ac5c80d6d3889d026c71f3befd2be1c29cd64fe6f01fe7',
  candidateRootHash: '87da665dec699110a3f417ff30f8aa65f5dc623a8203e20723781237ea9ceb35',
  boundedPatchHash: '3975835d1e662dc4bd676ccf8b54d45e7723469cafd062e03a32bd612b09a572',
});
export const PRIOR_ROOT = 'd0c8354fb7a991b9a787d44b4b906db0f30c8308f5738f6c10f3e2e7d05a7a32';
const VERIFIER_HASH = '7332985025c7a528a2c1aa70cdc4927f10a7eabab61560818039c04f4e9e97bd';
export const RUNTIME_MANIFEST = 'runtime-package-manifest-v19.1.json';
const CUMULATIVE_ACCOUNTING_LINKAGE = Object.freeze([
  ['tools/run-bounded-pilot.mjs', ['--bounded-pilot-manifest', 'run.mjs']],
  ['run.mjs', ['loadCampaignAuthority', 'observeAdmittedSources', 'campaign']],
  ['lib/request-admission.mjs', ['campaign.admit', 'SCOPED']],
  ['lib/bounded-campaign.mjs', ['admitBoundedWatcherStart', 'manifestDigest', 'appSnapshotCommit']],
  ['lib/acquisition-grant-ledger.mjs', ['admitBoundedWatcherStart', 'ACQUISITION_CEILING_REACHED',
    'ACQUISITION_PILOT_CEILING_REACHED', 'ACQUISITION_SOURCE_CEILING_REACHED']],
  ['lib/bounded-pilot-authorization.mjs', ['verifyBoundedPilotAuthorization', 'manifestDigest', 'runtimeRootHash']],
  ['lib/a6-authority-revocation-floor.mjs', ['verifyA6RuntimeRevocationFloor', 'AUTHORITY_REVOKED', 'AUTHORITY_NOT_CURRENT']],
]);
const DEPENDENCIES = Object.freeze([
  'catalog/option-b-pilot-manifest.json', 'scripts/prepare-freshness-runtime.mjs',
  'scripts/runtime-patches/bounded-pilot.patch', 'scripts/runtime-patches/diagnostic-bounds.patch',
  'scripts/runtime-patches/diagnostic-bounds.pins.json', 'scripts/bounded-pilot-entry.mjs',
  'scripts/option-b-pilot-package.mjs', 'scripts/option-b-pilot-package-successor.mjs', 'shared/a6PilotScopes.js', 'scripts/catalog-record-release.mjs',
   'scripts/rewards-native-record-consumer-compiler.mjs', 'scripts/native-reviewed-candidate-custody.mjs',
   'scripts/rewards-record-consumer-preparation.mjs',
  'shared/catalogSigningKeys.js', 'worker/src/lib/catalogSigningReadiness.js',
  'shared/recordCurrentnessRuntime.js', 'shared/recordCurrentness.js',
  'src/modules/ota/releaseAdmission.js', 'public/data/catalog.json',
  'catalog/maintenance-surface-registry.json', 'catalog/surface-contract.json',
  'catalog/typed-record-adapter-pins.json', 'scripts/source-group-evidence.mjs',
  'src/modules/cardIncentiveRecommendation.ts',
]);
export function fail(message) { throw new Error('inactive installation: ' + message); }
export const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
export function canonicalDirectory(input) {
  const root = path.resolve(input);
  if (fs.realpathSync(root) !== root || !fs.lstatSync(root).isDirectory()) fail('unsafe directory');
  return root;
}
export function readRegular(file) {
  const absolute = path.resolve(file);
  if (fs.realpathSync(absolute) !== absolute) fail('symlinked input');
  const fd = fs.openSync(absolute, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.size > 32 * 1024 * 1024) fail('input must be a bounded regular file');
    return fs.readFileSync(fd);
  } finally { fs.closeSync(fd); }
}
// The committed pilot manifest this contract is bound to: the approved scope manifest in `repository` whose digest is
// BINDING.manifestDigest. When none carries it, the canonical file is read (and its digest check refuses as before).
export function boundPilotManifestFile(repository) {
  for (const scope of Object.values(A6_PILOT_SCOPES)) {
    const file = path.join(repository, scope.manifestFile);
    if (fs.existsSync(file) && JSON.parse(readRegular(file)).manifestDigest === BINDING.manifestDigest) return scope.manifestFile;
  }
  return A6_PILOT_SCOPES.EXACT_TEN_RECORD_CAPTURE.manifestFile;
}
export function acceptedBytes(relative) {
  return execFileSync('git', ['show', BINDING.acceptedCommit + ':' + relative], { cwd: REPOSITORY, maxBuffer: 32 * 1024 * 1024 });
}
export async function verifyRuntime(root, expected) {
  root = canonicalDirectory(root);
  const verifier = path.join(root, 'lib/runtime-package-integrity.mjs');
  const verifierBytes = readRegular(verifier);
  if (hash(verifierBytes) !== VERIFIER_HASH) fail('untrusted verifier');
  // This pinned module imports builtins only; execute the exact bytes checked.
  const api = await import('data:text/javascript;base64,' + verifierBytes.toString('base64'));
  const result = api.verifyRuntimePackageIntegrity({ root });
  if (result.rootHash !== expected) fail('runtime root mismatch');
  return { root, rootHash: result.rootHash, fileCount: result.fileCount };
}
function verifyCumulativeAccountingFiles(candidate) {
  if (candidate.rootHash !== BINDING.candidateRootHash) fail('cumulative accounting capability requires the exact qualified candidate root');
  const fileHashes = {};
  for (const [relative, requiredTokens] of CUMULATIVE_ACCOUNTING_LINKAGE) {
    let bytes;
    try { bytes = readRegular(path.join(candidate.root, relative)); }
    catch { fail('cumulative accounting capability missing: ' + relative); }
    const source = bytes.toString('utf8');
    if (requiredTokens.some(token => !source.includes(token))) fail('cumulative accounting capability mismatch: ' + relative);
    fileHashes[relative] = hash(bytes);
  }
  return Object.freeze({ status: 'QUALIFIED', contract: 'candidate-root-plus-runtime-linkage-v1',
    runtimeRootHash: candidate.rootHash, runtimeLinkageHash: sha256Canonical(fileHashes),
    globalStartCeiling: 600, pilotStartCeiling: 50, sourceGroupStartCeiling: 5,
    replayAcrossManifestAndRestart: true, transportAdmissionRequired: true });
}
export async function verifyCumulativeAccountingCapability(root) {
  return verifyCumulativeAccountingFiles(await verifyRuntime(root, BINDING.candidateRootHash));
}
// Both production installation and qualification use this exact baseline/identity check.
// Test I/O supplies retained bytes and parsed records, never alternate capacity or authority.
export function successorInstallationLedgerScope(manifest, { bytes, ledger, ledgerPath = APPROVED_ACQUISITION_LEDGER, now = new Date() }) {
  const capacity = manifest.accounting.capacity ? validateA6FreshnessCapacity(manifest.accounting.capacity) : null;
  const grant = capacity ? resolveFreshnessLedgerGrant(bytes, { ledgerPath, now }) : null;
  const ceiling = grant?.ceilings.requestStarts ?? ledger.ceilings.requestStarts;
  const lines = bytes.toString('utf8').split('\n');
  if (manifest.accounting.ledgerPath !== ledgerPath || ledgerPath !== APPROVED_ACQUISITION_LEDGER
    || !Number.isSafeInteger(ledger.starts) || ledger.starts < 0
    || !Number.isSafeInteger(manifest.accounting.baselineStarts) || manifest.accounting.baselineStarts < 0
    || !Number.isSafeInteger(manifest.accounting.maximumPilotStarts) || manifest.accounting.maximumPilotStarts < 1
    || !Number.isSafeInteger(ceiling) || ledger.starts + manifest.accounting.maximumPilotStarts > ceiling
    || !ledger.accountingKnown || ceiling !== (capacity ? capacity.globalCeiling : 600)
    || (capacity && (grant.grantId !== capacity.grantId || manifest.preparationQualification.pilotScope !== capacity.scope))
    || ledger.starts !== manifest.accounting.baselineStarts || lines.length - 1 !== manifest.accounting.baselineStarts
    || hash(bytes) !== manifest.accounting.baselineLedgerHash) fail('durable ledger baseline drift');
  if (capacity) freshnessReservationState(bytes, ledger.records);
  return { starts: ledger.starts, ceiling, remainingStarts: ceiling - ledger.starts,
    pilotStartsConsumed: 0, pilotCeiling: manifest.accounting.maximumPilotStarts };
}
const verifiedInputs = new WeakSet();
export async function verifyInstallationInputs({ repository = REPOSITORY, candidateRoot, priorRuntime, fullPlist }) {
  repository = canonicalDirectory(repository);
  const dependencies = {};
  for (const relative of DEPENDENCIES) {
    const actual = readRegular(path.join(repository, relative));
    const expected = acceptedBytes(relative);
    if (hash(actual) !== hash(expected)) fail('dependency mismatch: ' + relative);
    dependencies[relative] = hash(actual);
  }
  const manifest = JSON.parse(readRegular(path.join(repository, boundPilotManifestFile(repository))));
  validateBoundedPilotManifest(manifest, BINDING.manifestDigest, BINDING.pilotSnapshot);
  // The manifest's approved scope. A historical manifest is the ten-record scope at the 431 baseline; a successor
  // manifest names its scope, and its baseline is checked against the ledger below.
  const successor = manifest.preparationQualification?.builder !== undefined;
  const scopeName = a6PilotScopeNameForRecords(manifest.selectedRecords?.map((record) => record.recordId));
  const scopeSize = scopeName === null ? null : a6PilotScope(scopeName).recordIds.length;
  if (scopeName === null || manifest.sourceGroups.length !== scopeSize
    || manifest.inputs.boundedWatcherPatchSha256 !== BINDING.boundedPatchHash
    || manifest.accounting.maximumPilotStarts !== 5 * scopeSize
    || (successor ? manifest.preparationQualification.pilotScope !== scopeName || !Number.isSafeInteger(manifest.accounting.baselineStarts)
      : scopeName !== 'EXACT_TEN_RECORD_CAPTURE' || manifest.accounting.baselineStarts !== 431)) fail('manifest scope drift');
  // The accepted signing-key module's active id is exactly the signer the manifest names (an id
  // prefix is not a signer: `catalog-p256-2026-07` and `catalog-p256-2026-07-30` are different keys).
  const activeSignerKeyId = /export const ACTIVE_CATALOG_SIGNING_KEY_ID = "([A-Za-z0-9._:-]+)";/u
    .exec(acceptedBytes('shared/catalogSigningKeys.js').toString())?.[1];
  if (!activeSignerKeyId || manifest.authority?.appSigner?.keyId !== activeSignerKeyId) fail('signer key mismatch');
  const candidate = await verifyRuntime(candidateRoot, BINDING.candidateRootHash);
  const cumulativeAccounting = verifyCumulativeAccountingFiles(candidate);
  const prior = await verifyRuntime(priorRuntime, PRIOR_ROOT);
  const candidateMetadata = JSON.parse(readRegular(path.join(path.dirname(candidate.root), 'candidate.json')));
  if (candidateMetadata.status !== 'INACTIVE' || candidateMetadata.outputRootHash !== candidate.rootHash
    || candidateMetadata.candidateRoot !== candidate.root || candidateMetadata.inputRootHash !== prior.rootHash
    || candidateMetadata.boundedPatchHash !== BINDING.boundedPatchHash
    || candidateMetadata.installed !== false || candidateMetadata.scheduled !== false) fail('stale candidate metadata');
  const ledger = acquisitionState(APPROVED_ACQUISITION_LEDGER);
  let ledgerScope;
  if (!successor) {
    if (!ledger.accountingKnown || ledger.starts !== 431 || ledger.ceilings.requestStarts !== 600
      || hash(readRegular(APPROVED_ACQUISITION_LEDGER)) !== manifest.accounting.baselineLedgerHash) fail('durable 431/600 ledger baseline drift');
    ledgerScope = { starts: ledger.starts, ceiling: 600, remainingStarts: 169, pilotStartsConsumed: 0, pilotCeiling: 50 };
  } else {
    // The successor's baseline is a prefix of the approved ledger: its first `baselineStarts` lines hash as recorded, and the
    // ledger has not moved since (an installation is prepared at the baseline, as the historical one was at 431).
    ledgerScope = successorInstallationLedgerScope(manifest, {
      bytes: readRegular(APPROVED_ACQUISITION_LEDGER),
      ledger: { ...ledger, records: readAcquisitionLedger(APPROVED_ACQUISITION_LEDGER).records },
    });
  }
  const fullBytes = readRegular(fullPlist);
  const full = parsePlist(fullBytes);
  if (full.Label !== 'com.catalystcash.catalog-control' || full.ProgramArguments?.[1] !== path.join(prior.root, 'tools/run-control-cycle.mjs')
    || full.WorkingDirectory !== prior.root) fail('prior FULL configuration mismatch');
  if (full.ProgramArguments.some(arg => String(arg).includes('bounded-pilot'))) fail('prior mode is not FULL');
  validateFullConfiguration(full, prior.root);
  const result = { ledger: ledgerScope, binding: BINDING, repository, dependencies, manifest, candidate, prior,
    capabilities: { cumulativeAccounting }, full, fullBytes,
    fullHash: hash(fullBytes), fullPlist: path.resolve(fullPlist) };
  verifiedInputs.add(result);
  return result;
}
export function assessInstallationReadiness(result) {
  if (!verifiedInputs.has(result)) fail('readiness requires verified inputs; caller booleans are not authority');
  // The accepted manifest carries no operational authority. A stage cannot grant it.
  return { ready: false, decision: 'BLOCKED', capabilities: result.capabilities,
    blockers: ['watcher snapshot authorization', 'reviewer distinct-role authorization',
    'judge distinct-role authorization', 'appSigner protected P-256 readiness', 'revocationAuthority current signed lifecycle',
    'current governed release for pilot snapshot', 'protected selector/cutover authorization',
    'explicit installation authorization', 'explicit supervised-pilot authorization',
    ...result.manifest.preparationQualification.currentSemanticClaimBindingDrift.map(row =>
      'unresolved current semantic claim binding: ' + row.cardName)] };
}
export function parsePlist(bytes) {
  // plutil parses format, including XML/binary plist, without invoking the job.
  return JSON.parse(execFileSync('plutil', ['-convert', 'json', '-o', '-', '--', '-'], { input: bytes, maxBuffer: 32 * 1024 * 1024 }));
}
export function plistBytes(config) {
  return execFileSync('plutil', ['-convert', 'xml1', '-o', '-', '--', '-'], { input: JSON.stringify(config) });
}
export function releaseRequirements(result, output) {
  return { schemaVersion: 1, type: 'required-existing-governed-release', binding: BINDING,
    directory: result.full.ProgramArguments[3], bindingReceipt: result.full.ProgramArguments[5],
    status: 'MISSING_NOT_AUTHORIZED', stagedOutput: output, sourceGroupsHash: sha256Canonical(result.manifest.sourceGroups),
    recordAssertionsHash: sha256Canonical(result.manifest.selectedRecords),
    verifier: 'lib/governed-release.mjs:readGovernedReleaseBundle; verifyRegisteredGovernedRelease',
    authority: 'existing watcher/reviewer/judge, revocation and protected P-256 contracts; stage grants nothing',
    maxBundleAgeSeconds: 604800 };
}
function directBoundedBlueprintConfig(result, output) {
  const release = releaseRequirements(result, output);
  const inherited = result.full.EnvironmentVariables || {};
  // Only configuration references, never secret bytes. Heartbeat and due triggers are absent.
  const allowed = ['WATCHER_STATE_DIR', 'CATALOG_WATCHER_TRANSPORT_SIGNING_KEY_PATH',
    'CATALOG_WATCHER_TRANSPORT_TRUST_STORE_PATH', 'CATALOG_WATCHER_TRANSPORT_TRUST_STORE_SHA256',
    'CATALOG_OFFICIAL_HOST_TRUST_STORE_PATH', 'CATALOG_OFFICIAL_HOST_TRUST_STORE_SHA256'];
  const environment = Object.fromEntries(allowed.filter(key => typeof inherited[key] === 'string').map(key => [key, inherited[key]]));
  environment.CC_REPO = result.repository;
  return { Label: 'com.catalystcash.catalog-control', Disabled: true,
    ProgramArguments: [result.full.ProgramArguments[0], path.join(result.candidate.root, 'tools/run-bounded-pilot.mjs'),
      '--pilot-manifest', path.join(result.repository, boundPilotManifestFile(result.repository)),
      '--pilot-manifest-digest', BINDING.manifestDigest, '--release-bundle', release.directory,
      '--release-binding', release.bindingReceipt, '--expected-app-commit', BINDING.pilotSnapshot,
      '--max-bundle-age-seconds', String(release.maxBundleAgeSeconds)],
    WorkingDirectory: result.candidate.root, EnvironmentVariables: environment,
    ProcessType: 'Background', Umask: 63 };
}

export function validateFullConfiguration(full, priorRoot) {
  const template = parsePlist(readRegular(path.join(priorRoot, 'deploy/com.catalystcash.catalog-control.plist')));
  const args = full.ProgramArguments;
  const templateArgs = template.ProgramArguments;
  // Snapshot may be a newer installed FULL configuration. Every other argument is pinned.
  const relocatedArgs = [...templateArgs];
  relocatedArgs[1] = path.join(priorRoot, 'tools/run-control-cycle.mjs');
  const matches = expected => args.length === expected.length
    && args.every((arg, index) => index === 7 || arg === expected[index]);
  if ((!matches(templateArgs) && !matches(relocatedArgs))
    || args[6] !== '--expected-app-commit' || !/^[a-f0-9]{40}$/.test(args[7])) fail('FULL executable/release configuration mismatch');
  const fields = ['CC_REPO', 'WATCHER_STATE_DIR', 'CATALOG_WATCHER_TRANSPORT_SIGNING_KEY_PATH',
    'CATALOG_WATCHER_TRANSPORT_TRUST_STORE_PATH', 'CATALOG_WATCHER_TRANSPORT_TRUST_STORE_SHA256',
    'CATALOG_OFFICIAL_HOST_TRUST_STORE_PATH', 'CATALOG_OFFICIAL_HOST_TRUST_STORE_SHA256'];
  for (const field of fields) if (full.EnvironmentVariables?.[field] !== template.EnvironmentVariables?.[field]) fail('FULL protected configuration reference mismatch: ' + field);
}
export function rollbackRequirements(result) {
  return { runtimeRoot: result.prior.root, runtimeRootHash: result.prior.rootHash,
    fullPlistSource: result.fullPlist, fullPlistHash: result.fullHash, preservedFullPlist: 'prior-full.plist',
    atomicUnit: 'one immutable selection bundle containing runtime reference and launchd config',
    execution: 'NOT_PERFORMED; protected selector adoption and launchd cutover require separate authority',
    recovery: 'retain prior FULL bytes/runtime, reverse authorized configuration selection; never restore ledger or credentials' };
}

export function boundedBlueprint(result, output) {
  return { type: 'non-executable-bounded-launch-blueprint', executable: false,
    cumulativeAccounting: result.capabilities.cumulativeAccounting,
    blockedBy: assessInstallationReadiness(result).blockers,
    arguments: directBoundedBlueprintConfig(result, output).ProgramArguments };
}
export function boundedConfig(result, output) {
  const config = directBoundedBlueprintConfig(result, output);
  config.ProgramArguments = [config.ProgramArguments[0], path.join(REPOSITORY, 'scripts/option-b-installation-package.mjs'), '--launch-preflight', output];
  config.WorkingDirectory = REPOSITORY;
  return config;
}
