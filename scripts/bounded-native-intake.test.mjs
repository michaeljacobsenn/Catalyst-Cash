import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { register } from 'node:module';
import { campaignFixture, native } from './test-helpers/bounded-offline.mjs';
import { createDisposableNativeRewards, completeDisposableNativeRelease } from './test-helpers/disposable-native-rewards.mjs';
import { buildRewardsEvidenceTargets } from './catalog-rewards-evidence-audit.mjs';
import { intakeAuthenticatedNativeRewardsRelease, compileAuthenticatedNativeRewardsConsumerReceipt,
  verifyBoundedNativeCohort } from './rewards-native-record-consumer-compiler.mjs';
import { verifyBoundedDispatchIntake } from './bounded-dispatch-proof.mjs';
register('./bounded-native-loader.mjs', import.meta.url);

test('actual admitted bytes and original watcher receipts reach full native verification/compiler; substitution refuses', async t => {
  const c = await campaignFixture(t), now = new Date().toISOString();
  const catalog = JSON.parse(fs.readFileSync('public/data/catalog.json'));
  const targets = new Map(buildRewardsEvidenceTargets(catalog).map(target => [target.cardName, target]));
  const texts = Object.fromEntries(c.pilot.selectedRecords.map(r => [r.recordId, targets.get(r.cardName).claims.map(claim =>
    '<p>' + [...claim.anchorGroups.map(group => group[0]), claim.valueTokens[0]].join(' ') + '</p>').join('')]));
  const f = await createDisposableNativeRewards({ now, selected: c.pilot.selectedRecords.map(r => r.recordId), texts,
    watcherRuntimePackageRootHash: c.runtimeRootHash }); t.after(() => f.cleanup());
  const bodies = Object.fromEntries(f.sources.map(source => [source.urls[0].url,
    f.recordsBySource.get(source.sourceId).map(r => `<catalog-scope data-catalog-scope="${r.recordIdentity.canonicalEntityId}">${f.rawById.get(r.recordId)}</catalog-scope>`).join('\n')]));
  const config = await c.sign({ ...c.config, watcherTrustHash: f.transport.context.trustStore.canonicalHash,
    watcherPrincipalId: f.transport.context.signingCredential.principalId,
    roles: { ...c.config.roles, watcherPrincipalId: f.transport.context.signingCredential.principalId },
    watcherEnvironment: { ...c.config.watcherEnvironment,
      CATALOG_WATCHER_TRANSPORT_SIGNING_KEY_PATH: f.transport.context.signingCredential.signingKeyPath,
      CATALOG_WATCHER_TRANSPORT_TRUST_STORE_PATH: f.transport.context.trustStore.trustStorePath,
      CATALOG_WATCHER_TRANSPORT_TRUST_STORE_SHA256: f.transport.context.trustStore.canonicalHash },
    offlineTransport: { bodies } });
  fs.writeFileSync(c.file, JSON.stringify(config));
  const { loadCampaignAuthority } = await native('lib/bounded-campaign.mjs');
  const campaign = await loadCampaignAuthority({ file: c.file, pilot: c.pilot, context: f.transport.context,
    runtimeRootHash: c.runtimeRootHash, releaseBindingHash: config.releaseBindingHash, sources: f.sources });
  const { createRequestAdmissionControl } = await native('lib/request-admission.mjs');
  const watcher = await native('run.mjs'); let gate;
  const complete = await completeDisposableNativeRelease(f, { now, snapshot: c.pilot.applicationSnapshotCommit,
    executeCapture: async ({ source, sourceRegistryHash, attemptId, phase, retrievedAt }) => {
      gate ??= createRequestAdmissionControl(path.join(f.stateRoot, 'artifacts/inflight', attemptId), { kind: 'SCOPED', campaign, attemptId });
      return gate.source(source.sourceId, async () => {
        const raw = await watcher.collectDocuments(source, null, null);
        const documents = watcher.bindTransportProvenance({ documents: raw.map(d => ({ ...d, phase, retrievedAt })), source,
          sourceRegistryHash, attemptId, phase, provenanceContext: f.transport.context, stateRoot: f.stateRoot });
        assert.ok(documents.every(d => d.transportProvenance?.available), JSON.stringify(documents.map(d => ({ error: d.error, failure: d.failure, provenance: d.transportProvenance }))));
        return watcher.captureDocuments(attemptId, source.sourceId, documents, f.stateRoot).captures;
      });
    } });
  const attemptId = campaign.bindings[0].binding.attemptId;
  const intake = { bindings: campaign.bindings, pilot: c.pilot, ledgerPath: c.ledgerPath };
  const capability = await intakeAuthenticatedNativeRewardsRelease({ nativeRuntimeRoot: f.runtimeRoot, releaseDirectory: complete.directory,
    ledger: f.ledger, appSnapshotCommit: c.pilot.applicationSnapshotCommit, asOf: now, boundedDispatchIntake: intake });
  const compiled = await compileAuthenticatedNativeRewardsConsumerReceipt({ capability, asOf: now });
  const otherState = path.join(f.root, 'untrusted-caller-ledger'); fs.mkdirSync(otherState);
  const otherLedger = new f.control.CatalogLedger(path.join(otherState, 'catalog-control.sqlite'), {
    clock: () => new Date(now), officialHostTrustPolicy: f.trust.trustPolicy, ...f.transport.ledgerOptions });
  t.after(() => otherLedger.close());
  const pinnedCapability = await intakeAuthenticatedNativeRewardsRelease({ nativeRuntimeRoot: f.runtimeRoot,
    releaseDirectory: complete.directory, ledger: f.ledger, appSnapshotCommit: c.pilot.applicationSnapshotCommit, asOf: now,
    boundedDispatchIntake: { ...intake, catalogLedger: otherLedger } });
  assert.equal((await compileAuthenticatedNativeRewardsConsumerReceipt({ capability: pinnedCapability, asOf: now }))
    .receipt.boundedDispatchProvenance.requestCount, 10);
  assert.equal(complete.verified.receiptProof.rawEvidenceNumerator, 10);
  assert.equal(compiled.receipt.boundedDispatchProvenance.requestCount, 10);
  assert.equal(verifyBoundedNativeCohort(complete.bindings, compiled.receipt.boundedDispatchProvenance).recordCount, 10);
  assert.throws(() => verifyBoundedNativeCohort(complete.bindings.slice(1), compiled.receipt.boundedDispatchProvenance), /exact ten/);
  assert.throws(() => verifyBoundedNativeCohort([...complete.bindings, structuredClone(complete.bindings[0])],
    compiled.receipt.boundedDispatchProvenance), /exact ten/);
  const crossRecord = structuredClone(complete.bindings); crossRecord[0].recordId = 'rewards-card:unselected-record';
  assert.throws(() => verifyBoundedNativeCohort(crossRecord, compiled.receipt.boundedDispatchProvenance), /exact manifest/);
  assert.equal(Object.keys(compiled.receipt.rows).length, 10);
  assert.equal(compiled.outcomes.filter(r => r.runtimeBindingPrepared).length, 10);
  const receipts = JSON.parse(complete.release.documents['receipt-bridge.json'].artifacts.find(a => a.name === 'transport-provenance-receipts.json')
    ? Buffer.from(complete.release.documents['receipt-bridge.json'].artifacts.find(a => a.name === 'transport-provenance-receipts.json').bytesBase64, 'base64') : '[]');
  for (const mutation of ['recordHash', 'requestId', 'bodyHash', 'manifestDigest', 'receiptCanonicalHash']) {
    const changed = structuredClone(intake); const b = changed.bindings[0].binding;
    if (mutation === 'manifestDigest' || mutation === 'receiptCanonicalHash') b[mutation] = '0'.repeat(64);
    else if (mutation === 'requestId') b.dispatches[0].request.requestId = b.dispatches.at(-1).request.requestId + 'x';
    else b.dispatches[0][mutation] = '0'.repeat(64);
    assert.throws(() => verifyBoundedDispatchIntake({ ...changed, receipts, catalogLedger: f.ledger,
      trustStore: f.ledger.watcherTransportTrustStore }), /signature|mismatch|substitution/);
  }
  assert.throws(() => verifyBoundedDispatchIntake({ ...intake, journals: [{ attemptId, text: 'reconstructed\n' }], receipts,
    catalogLedger: f.ledger, trustStore: f.ledger.watcherTransportTrustStore }), /caller journals/);
  assert.throws(() => verifyBoundedDispatchIntake({ ...intake, qualification: true, receipts,
    catalogLedger: f.ledger, trustStore: f.ledger.watcherTransportTrustStore }), /qualification mode forbidden/);
  const copiedLedger = path.join(c.root, 'copied-ledger.jsonl'); fs.copyFileSync(c.ledgerPath, copiedLedger);
  assert.throws(() => verifyBoundedDispatchIntake({ ...intake, ledgerPath: copiedLedger, receipts,
    catalogLedger: f.ledger, trustStore: f.ledger.watcherTransportTrustStore }), /ledger|association/);
});
