// Additional authenticated association for SCOPED. Original watcher receipts
// and the accepted native verifier remain authoritative and unchanged.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sha256Canonical } from './catalog-maintenance-adapter-contracts.mjs';
import { readAcquisitionLedger } from './acquisition-grant-ledger.mjs';
import { a6PilotScopeCampaign, a6PilotScopeNameForRecords } from '../shared/a6PilotScopes.js';

const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const canonical = value => JSON.stringify(sort(value));
function sort(value) { return Array.isArray(value) ? value.map(sort) : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).sort().map(k => [k, sort(value[k])])) : value; }
function fail(reason) { throw new TypeError('bounded dispatch intake: ' + reason); }
function admissionRequestBytes(request) {
  return Buffer.from(JSON.stringify({ requestId: request.requestId, sourceId: request.sourceId,
    url: request.url, attemptId: request.attemptId, manifestDigest: request.manifestDigest,
    appSnapshotCommit: request.appSnapshotCommit }));
}
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
function exactLedger(ledgerPath, pilot, trustStore) {
  const resolved = fs.realpathSync(ledgerPath), stat = fs.lstatSync(resolved);
  if (path.resolve(ledgerPath) !== resolved || !stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1) fail('canonical single-link ledger required');
  if (trustStore.signer.principalId === 'watcher-service-test-principal') {
    if (!resolved.startsWith(fs.realpathSync(os.tmpdir()) + path.sep)
      || !resolved.split(path.sep).some(part => part.startsWith('bounded-offline-'))) fail('qualification ledger isolation required');
  } else if (resolved !== fs.realpathSync(pilot.accounting.ledgerPath)) fail('approved ledger identity mismatch');
  return resolved;
}
function publishedJournalRows(catalogLedger, attemptId) {
  if (!catalogLedger?.db || typeof catalogLedger.verifyPublishedAttempt !== 'function') fail('governed catalog ledger required');
  const verified = catalogLedger.verifyPublishedAttempt(attemptId);
  const artifact = verified.artifacts.find(row => row.name === 'request-admission.txt');
  if (!artifact || verified.attempt.state !== 'COMMITTED' || !verified.attempt.published_at) fail('published request journal unavailable');
  const file = path.join(verified.attempt.artifact_path, artifact.name), bytes = fs.readFileSync(file);
  if (hash(bytes) !== artifact.sha256 || !bytes.toString('utf8').endsWith('\n')) fail('published request journal mismatch');
  return bytes.toString('utf8').trim().split('\n').map(line => ({ ...JSON.parse(line), attemptId }));
}
export function verifyBoundedDispatchIntake({ bindings, receipts, pilot, ledgerPath, catalogLedger,
  qualification = undefined, journals = undefined, trustStore }) {
  if (!Array.isArray(bindings) || !bindings.length || !Array.isArray(receipts) || !trustStore?.signer?.publicKey
    || qualification !== undefined || journals !== undefined) fail('complete native association required; caller journals or qualification mode forbidden');
  const { manifestDigest, ...body } = pilot;
  // The manifest's selected records are exactly one approved scope; its STARTs are metered under that scope's campaigns.
  const scope = a6PilotScopeNameForRecords(pilot.selectedRecords?.map(record => record.recordId));
  if (sha256Canonical(body) !== manifestDigest || scope === null) fail('exact manifest required');
  const resolvedLedger = exactLedger(ledgerPath, pilot, trustStore);
  if (readAcquisitionLedger(resolvedLedger).malformed) fail('complete native association required');
  const bytes = fs.readFileSync(resolvedLedger), ids = new Set(), receiptIds = new Set(), groupIndexes = new Set(), journalsByAttempt = new Map();
  for (const entry of bindings) {
    const binding = entry.binding || entry;
    const { bindingCanonicalHash, signatureBase64, ...core } = binding;
    if (sha256Canonical({ ...core, signatureBase64 }) !== bindingCanonicalHash
      || core.type !== 'bounded-watcher-dispatch-binding' || core.schemaVersion !== 1
      || core.manifestDigest !== manifestDigest || core.appSnapshotCommit !== pilot.applicationSnapshotCommit
      || !crypto.verify(null, Buffer.from('bounded-watcher-dispatch-binding-v1\n' + canonical(core)),
        trustStore.signer.publicKey, Buffer.from(signatureBase64, 'base64'))) fail('watcher signature or manifest mismatch');
    const receipt = receipts.find(r => r.receiptCanonicalHash === core.receiptCanonicalHash);
    if (!receipt || receiptIds.has(core.receiptCanonicalHash) || receipt.attemptId !== core.attemptId
      || receipt.sourceId !== core.sourceId || canonical(receipt.capture) !== canonical(core.capture)
      || canonical(receipt.signer) !== canonical(core.signer)) fail('receipt substitution');
    receiptIds.add(core.receiptCanonicalHash);
    if (!core.dispatches?.length) fail('dispatches missing');
    const group = pilot.sourceGroups.find(g => receipt.requestedUrl === g.sourceUrl);
    if (!group || groupIndexes.has(group.index) || !Array.isArray(group.recordIds) || group.recordIds.length !== 1
      || core.dispatches[0].url !== group.sourceUrl) fail('initial source URL mismatch or duplicate source group');
    groupIndexes.add(group.index);
    const redirectHosts = core.dispatches.map(d => new URL(d.url).hostname.replace(/^www\./u, ''))
      .filter((host, index, all) => index === 0 || host !== all[index - 1]);
    if (JSON.stringify(redirectHosts) !== JSON.stringify(receipt.redirectHosts)) fail('redirect chain mismatch');
    if (!journalsByAttempt.has(core.attemptId)) journalsByAttempt.set(core.attemptId, publishedJournalRows(catalogLedger, core.attemptId));
    const journalRows = journalsByAttempt.get(core.attemptId);
    for (const d of core.dispatches) {
      const r = d.request;
      if (!UUID_V4.test(r.requestId || '') || ids.has(r.requestId) || r.manifestDigest !== manifestDigest || r.appSnapshotCommit !== pilot.applicationSnapshotCommit
        || r.sourceId !== core.sourceId || r.attemptId !== core.attemptId || d.url !== r.url) fail('request identity substitution/replay');
      ids.add(r.requestId);
      const end = bytes.indexOf(10, d.offset);
      if (!Number.isSafeInteger(d.offset) || d.offset < 0 || end < d.offset
        || (d.offset && bytes[d.offset - 1] !== 10)) fail('ledger offset invalid');
      const rowBytes = bytes.subarray(d.offset, end + 1), row = JSON.parse(rowBytes);
      if (d.ledgerPath !== resolvedLedger || new URL(r.url).hostname !== group.sourceHost
        || hash(rowBytes) !== d.recordHash || row.type !== 'START'
        || row.host !== new URL(r.url).hostname || row.transport !== 'watcher-pinned-https:' + hash(admissionRequestBytes(r))
        || row.campaign !== a6PilotScopeCampaign(scope, group.index)) fail('ledger/request association mismatch');
      const rows = journalRows.filter(j => j.attemptId === core.attemptId && j.id === d.id);
      const start = rows.find(j => j.type === 'STARTED'), settled = rows.find(j => j.type === 'SETTLED');
      if (rows.length !== 2 || !start || !settled || start.sourceId !== core.sourceId || settled.sourceId !== core.sourceId
        || start.url !== r.url || settled.url !== r.url || start.cumulative?.recordHash !== d.recordHash
        || settled.cumulative?.recordHash !== d.recordHash || start.cumulative?.request?.requestId !== r.requestId
        || settled.cumulative?.request?.requestId !== r.requestId || settled.bodyHash !== d.bodyHash
        || settled.status !== d.status || settled.outcome !== d.outcome) fail('journal settlement mismatch');
    }
    const last = core.dispatches.at(-1);
    if (last.bodyHash !== receipt.capture.contentHash || last.url !== receipt.finalUrl || last.status !== receipt.httpStatus
      || last.outcome !== 'FINISHED') fail('captured bytes differ from dispatched response');
  }
  if (receipts.some(r => !receiptIds.has(r.receiptCanonicalHash))) fail('native receipt without original dispatch binding');
  if (bindings.length !== pilot.sourceGroups.length || receipts.length !== pilot.sourceGroups.length
    || groupIndexes.size !== pilot.sourceGroups.length
    || pilot.sourceGroups.some(group => !groupIndexes.has(group.index))) fail('complete exact source-group coverage required');
  const selectedRecords = pilot.selectedRecords.map(record => ({
    surfaceId: record.surfaceId,
    recordId: record.recordId,
    recordValueHash: record.recordValueHash,
    proofTargetHash: record.proofTargetHash,
    sourceUrl: record.sourceUrl,
  })).sort((left, right) => (left.surfaceId + '\0' + left.recordId).localeCompare(right.surfaceId + '\0' + right.recordId));
  return { schemaVersion: 1, type: 'authenticated-bounded-dispatch-intake', manifestDigest,
    appSnapshotCommit: pilot.applicationSnapshotCommit, ledgerPath: resolvedLedger,
    bindings: structuredClone(bindings), requestCount: ids.size, selectedRecords,
    selectedRecordSetHash: sha256Canonical(selectedRecords), sourceGroupsHash: sha256Canonical(pilot.sourceGroups),
    receiptHashes: [...receiptIds].sort() };
}
