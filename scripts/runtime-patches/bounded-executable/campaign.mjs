// Governed SCOPED dispatch admission. FULL never loads a campaign authority.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { admitBoundedWatcherStart } from './acquisition-grant-ledger.mjs';
import { validateA6PilotAllocation } from './a6-pilot-allocation.mjs';
import { a6PilotScope, isExactA6PilotScope } from './a6-pilot-scopes.mjs';
import { canonicalWatcherTransportJson, watcherTransportHashJson } from './watcher-transport-provenance.mjs';
import { persistCaptureObject } from './capture-integrity.mjs';
import { verifyBoundedPilotAuthorization } from './bounded-pilot-authorization.mjs';
import { verifyA6RuntimeRevocationFloor, withA6ActiveAuthority } from './a6-authority-revocation-floor.mjs';

const trustedPath = path.join(os.homedir(), '.config/catalystcash/catalog-control-v19-identities/bounded-pilot-authorization.json');
const HASH = /^[a-f0-9]{64}$/;
const TOKEN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/;
const OCCURRENCE = /^daily:\d{4}-\d\d-\d\d$/;
const ATTEMPT = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/;
const campaigns = new WeakSet();
export const isCampaignAuthority = value => campaigns.has(value);
function exact(value, keys) { return Boolean(value) && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).sort().join('|') === [...keys].sort().join('|'); }
function scopedOccurrence(value, authority, authorityBytes, pilot) {
  if (!exact(value, ['authorityEpoch', 'authorityHash', 'claimToken', 'cohortHash', 'occurrence', 'owner', 'ownerEpoch', 'selectionHash'])
    || !OCCURRENCE.test(value.occurrence || '') || !TOKEN.test(value.claimToken || '') || !TOKEN.test(value.owner || '')
    || !Number.isSafeInteger(value.ownerEpoch) || value.ownerEpoch < 1 || !Number.isSafeInteger(value.authorityEpoch) || value.authorityEpoch < 1
    || !HASH.test(value.authorityHash || '') || !HASH.test(value.cohortHash || '') || !HASH.test(value.selectionHash || '')
    || value.authorityHash !== crypto.createHash('sha256').update(authorityBytes).digest('hex')
    || value.cohortHash !== crypto.createHash('sha256').update(JSON.stringify(pilot.selectedRecords.map(record => record.recordId).sort())).digest('hex')
    || value.authorityEpoch !== authority.authorityEpoch || value.selectionHash !== authority.selectionHash) fail('SCOPED_OCCURRENCE_CONTEXT_INVALID');
  return Object.freeze(structuredClone(value));
}
// Existing governed source mutations are durable registry entries. SCOPED
// preserves their complete registered source objects rather than replacing them
// with discovery-only placeholders (which deliberately contain no facts).
// No new facts, source promotion or ledger write happens here.
export function preserveRegisteredBoundedSources(ledger, manifest) {
  const registered = ledger.db.prepare('SELECT registry_json FROM sources WHERE active=1').all()
    .map(row => JSON.parse(row.registry_json)).filter(source => source.facts.length > 0);
  const urls = new Set(registered.flatMap(source => source.urls.map(u => u.url)));
  const sources = [...manifest.sources.filter(source => !source.urls.some(u => urls.has(u.url))), ...registered]
    .sort((a, b) => a.sourceId < b.sourceId ? -1 : a.sourceId > b.sourceId ? 1 : 0);
  return { ...manifest, sources };
}
function fail(code) { throw new Error('BOUNDED_' + code); }
function protectedBytes(file) {
  if (fs.realpathSync(file) !== path.resolve(file)) fail('AUTHORITY_PATH_INVALID');
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const s = fs.fstatSync(fd);
    if (!s.isFile() || s.nlink !== 1 || s.uid !== process.getuid() || (s.mode & 0o077) !== 0 || s.size > 1024 * 1024) fail('AUTHORITY_PROTECTION_INVALID');
    return fs.readFileSync(fd);
  } finally { fs.closeSync(fd); }
}
export async function loadCampaignAuthority({ file, pilot, runtimeRootHash, context, releaseBindingHash, sources, scopedContext = null }) {
  if (!file) fail('CUMULATIVE_AUTHORITY_REQUIRED');
  const bytes = protectedBytes(file), authority = JSON.parse(bytes);
  const offline = authority.mode === 'OFFLINE_QUALIFICATION';
  if (offline) {
    if (!fs.realpathSync(file).startsWith(fs.realpathSync(os.tmpdir()) + path.sep)
      || !file.split(path.sep).some(p => p.startsWith('bounded-offline-'))
      || context?.signingCredential?.principalId !== 'watcher-service-test-principal') fail('QUALIFICATION_IDENTITY_REQUIRED');
  } else if (path.resolve(file) !== trustedPath || authority.mode !== 'SUPERVISED') fail('PROTECTED_AUTHORITY_REQUIRED');
  await verifyBoundedPilotAuthorization(authority, { offline });
  const floorRoot = path.join(authority.stateRoot, 'a6-authority-revocations');
  verifyA6RuntimeRevocationFloor({ root: floorRoot, authority });
  if (offline) {
    // The candidate itself replaces DNS/HTTPS before any disposable allowance
    // is available. This is an offline seam, never kernel-denial evidence.
    const { installOfflineTransport } = await import('../test/fixtures/bounded-offline-network.mjs');
    installOfflineTransport(authority.offlineTransport);
  }
  if (authority.type !== 'governed-bounded-pilot-authorization' || (authority.schemaVersion !== 2 && authority.schemaVersion !== 3)
    || authority.manifestDigest !== pilot.manifestDigest || authority.appSnapshotCommit !== pilot.applicationSnapshotCommit
    || authority.runtimeRootHash !== runtimeRootHash || authority.releaseBindingHash !== releaseBindingHash
    || authority.sourceGroupsHash !== watcherTransportHashJson(pilot.sourceGroups)
    || authority.watcherTrustHash !== context.trustStore?.canonicalHash
     || authority.watcherPrincipalId !== context.signingCredential?.principalId
     || authority.closedAggregates !== true || a6PilotScope(authority.scope) === null
     || authority.revoked !== false) fail('AUTHORITY_BINDING_INVALID');
  // The manifest's selected records are exactly the authority's scope, one source group per record.
  if (!isExactA6PilotScope(authority.scope, pilot.selectedRecords?.map(record => record.recordId))
    || pilot.sourceGroups?.length !== pilot.selectedRecords.length
    || pilot.sourceGroups.some((group, index) => group.index !== index || group.recordIds?.length !== 1
      || group.recordIds[0] !== pilot.selectedRecords[index].recordId)) fail('AUTHORITY_SCOPE_MEMBERSHIP_INVALID');
  if (authority.schemaVersion === 3) {
    try {
      validateA6PilotAllocation(authority.allocation, authority);
    } catch { fail('AUTHORITY_ALLOCATION_INVALID'); }
    if (authority.allocation.groupConsumedStarts.length !== pilot.sourceGroups.length) fail('AUTHORITY_ALLOCATION_INVALID');
  }
  const scoped = scopedOccurrence(scopedContext, authority, bytes, pilot);
  const ledger = fs.realpathSync(authority.ledgerPath), stat = fs.statSync(ledger);
  if (!stat.isFile() || stat.nlink !== 1) fail('LEDGER_IDENTITY_INVALID');
  if (offline && !ledger.startsWith(path.dirname(file) + path.sep)) fail('QUALIFICATION_LEDGER_ISOLATION_REQUIRED');
  const groupBySource = new Map(sources.map(source => {
    const group = pilot.sourceGroups.find(g => source.urls.some(u => u.url === g.sourceUrl));
    if (!group) fail('DEPENDENCY_MISSING');
    return [source.sourceId, group.index];
  }));
  const startedSourceAttempts = new Set();
  const trustPath = context.trustStore.trustStorePath;
  const trustBytes = fs.readFileSync(trustPath);
  const credentialPath = context.signingCredential.signingKeyPath;
  const credentialStat = fs.statSync(credentialPath);
  const verify = () => {
    if (!protectedBytes(file).equals(bytes)) fail('AUTHORITY_CHANGED_OR_REVOKED');
    if (!(Date.parse(authority.validFrom) <= Date.now() && Date.now() < Date.parse(authority.validUntil))) fail('AUTHORITY_EXPIRED');
    if (!(context.trustStore.signer.validFromMs <= Date.now() && Date.now() < context.trustStore.signer.validUntilMs)) fail('WATCHER_EXPIRED');
    if (!fs.readFileSync(trustPath).equals(trustBytes)) fail('WATCHER_TRUST_CHANGED_OR_REVOKED');
    verifyA6RuntimeRevocationFloor({ root: floorRoot, authority });
    const current = fs.lstatSync(credentialPath);
    if (current.isSymbolicLink() || !current.isFile() || current.dev !== credentialStat.dev || current.ino !== credentialStat.ino
      || current.mtimeMs !== credentialStat.mtimeMs || current.ctimeMs !== credentialStat.ctimeMs
      || current.size !== credentialStat.size || current.mode !== credentialStat.mode) fail('WATCHER_CREDENTIAL_CHANGED');
  };
  verify();
  let attemptBinding = null;
  const campaign = Object.freeze({
    bindings: [],
    get attemptBinding() { return attemptBinding; },
    manifestDigest: pilot.manifestDigest, appSnapshotCommit: pilot.applicationSnapshotCommit, scopedOccurrence: scoped,
    bindAttempt(attemptId) {
      verify();
      if (!ATTEMPT.test(attemptId) || attemptBinding !== null) fail('SCOPED_ATTEMPT_BINDING_INVALID');
      const core = { schemaVersion: 1, type: 'bounded-scoped-attempt-binding', attemptId, manifestDigest: this.manifestDigest,
        appSnapshotCommit: this.appSnapshotCommit, scopedOccurrence: this.scopedOccurrence };
      const signatureBase64 = crypto.sign(null, Buffer.from('bounded-scoped-attempt-binding-v1\n' + canonicalWatcherTransportJson(core)), context.signingCredential.privateKey).toString('base64');
      attemptBinding = Object.freeze({ ...core, signatureBase64, bindingCanonicalHash: watcherTransportHashJson({ ...core, signatureBase64 }) });
      return attemptBinding;
    },
    prospectiveWindowContext() {
      verify();
      if (authority.schemaVersion !== 3 || ![4, 5, 6].includes(authority.allocation?.schemaVersion)) fail('PROSPECTIVE_ALLOCATION_REQUIRED');
      return Object.freeze(structuredClone({ allocation: authority.allocation, scope: authority.scope,
        ledgerPath: ledger, qualification: offline, stateRoot: authority.stateRoot,
        scopedOccurrence: scoped, manifestDigest: pilot.manifestDigest,
        appSnapshotCommit: pilot.applicationSnapshotCommit }));
    },
    admit({ sourceId, url, attemptId }) {
      verify();
      if (attemptBinding?.attemptId !== attemptId) fail('SCOPED_ATTEMPT_BINDING_INVALID');
      if (!groupBySource.has(sourceId)) fail('SOURCE_OUTSIDE_COHORT');
      const group = pilot.sourceGroups[groupBySource.get(sourceId)];
      const sourceAttempt = attemptId + '\u0000' + sourceId;
      if (!startedSourceAttempts.has(sourceAttempt) && url !== group.sourceUrl) fail('INITIAL_URL_OUTSIDE_COHORT');
      if (new URL(url).hostname !== group.sourceHost) fail('DISPATCH_HOST_OUTSIDE_COHORT');
      const admitted = withA6ActiveAuthority({ root: floorRoot, authority }, () =>
        admitBoundedWatcherStart({ ledgerPath: ledger, groupIndex: group.index, qualification: offline,
          identity: { dev: stat.dev, ino: stat.ino }, request: { requestId: crypto.randomUUID(), sourceId, url, attemptId,
            manifestDigest: pilot.manifestDigest, appSnapshotCommit: pilot.applicationSnapshotCommit }, allocation: authority.allocation,
          scope: authority.scope }));
      startedSourceAttempts.add(sourceAttempt);
      return admitted;
    },
    groupForSource(sourceId) {
      if (!groupBySource.has(sourceId)) fail('SOURCE_OUTSIDE_COHORT');
      return Object.freeze({ ...pilot.sourceGroups[groupBySource.get(sourceId)] });
    },
    verify,
  });
  campaigns.add(campaign);
  return campaign;
}

// Same watcher identity and CAS, with the original receipt schema left intact.
// Created inside bindTransportProvenance from the just-dispatched slots, never
// an operator-side retrospective signing command.
export function persistDispatchBinding({ stateRoot, context, receipt, dispatches, campaign }) {
  campaign.verify();
  const group = campaign.groupForSource(receipt.sourceId);
  if (!campaign.attemptBinding || campaign.attemptBinding.attemptId !== receipt.attemptId
    || !dispatches?.length || dispatches.some(d => d.request.attemptId !== receipt.attemptId
    || d.request.sourceId !== receipt.sourceId || d.request.manifestDigest !== campaign.manifestDigest
    || d.request.appSnapshotCommit !== campaign.appSnapshotCommit)
    || dispatches[0].url !== group.sourceUrl || receipt.requestedUrl !== group.sourceUrl) fail('DISPATCH_ASSOCIATION_INVALID');
  const redirectHosts = dispatches.map(d => new URL(d.url).hostname.replace(/^www\./u, ''))
    .filter((host, index, all) => index === 0 || host !== all[index - 1]);
  if (JSON.stringify(redirectHosts) !== JSON.stringify(receipt.redirectHosts)) fail('REDIRECT_CHAIN_MISMATCH');
  const last = dispatches.at(-1);
  if (last.bodyHash !== receipt.capture.contentHash || last.url !== receipt.finalUrl
    || last.outcome !== 'FINISHED' || last.status !== receipt.httpStatus) fail('CAPTURE_REQUEST_MISMATCH');
  const core = { schemaVersion: 1, type: 'bounded-watcher-dispatch-binding', manifestDigest: campaign.manifestDigest,
    appSnapshotCommit: campaign.appSnapshotCommit, receiptCanonicalHash: receipt.receiptCanonicalHash,
    capture: receipt.capture, sourceId: receipt.sourceId, attemptId: receipt.attemptId,
    signer: receipt.signer, scopedOccurrence: campaign.scopedOccurrence, dispatches };
  const signed = { ...core, signatureBase64: crypto.sign(null,
    Buffer.from('bounded-watcher-dispatch-binding-v1\n' + canonicalWatcherTransportJson(core)), context.signingCredential.privateKey).toString('base64') };
  const binding = { ...signed, bindingCanonicalHash: watcherTransportHashJson(signed) };
  const reference = persistCaptureObject(stateRoot, Buffer.from(canonicalWatcherTransportJson(binding) + '\n'));
  return { binding, reference };
}
