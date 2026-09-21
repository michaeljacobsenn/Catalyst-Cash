// Exact-ten native anchor shared by the SCOPED entry fixtures: governed registration,
// record release, coverage/record sync and one unchanged all-active FULL anchor.
// Every hash is produced afresh by the fixture's own factory and app builder.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { native, runtime } from './bounded-offline.mjs';
import { buildRewardsEvidenceTargets } from '../catalog-rewards-evidence-audit.mjs';
import { completeDisposableNativeRelease, createDisposableNativeRewards, prepareDisposableNativeRegistry } from './disposable-native-rewards.mjs';
import { buildNativeRewardsBridgeCandidate } from '../rewards-native-record-consumer-compiler.mjs';
import { assemblePilotScopedRecordRelease, writePilotScopedRecordRelease } from '../freshness-pilot-record-release.mjs';

export async function prepareScopedNativeAnchor(t, { pilot, snapshot, runtimeRootHash, root, now, parent, environment = {} }) {
  const ids = pilot.selectedRecords.map(r => r.recordId);
  const sourceOverrides = Object.fromEntries(pilot.selectedRecords.map(r => [r.recordId, r.sourceUrl]));
  const targets = new Map(buildRewardsEvidenceTargets(JSON.parse(fs.readFileSync('public/data/catalog.json')))
    .map(target => [target.cardName, target]));
  const texts = Object.fromEntries(pilot.selectedRecords.map(record => [record.recordId,
    targets.get(record.cardName).claims.map(claim => '<p>' + [...claim.anchorGroups.map(group => group[0]),
      claim.valueTokens[0]].join(' ') + '</p>').join('')]));
  const f = await createDisposableNativeRewards({ now, snapshot, selected: ids, sourceOverrides, texts,
    watcherRuntimePackageRootHash: runtimeRootHash, ...(parent ? { parent } : {}) });
  t.after(() => f.cleanup());
  // Existing governed producer fixture, narrowed to the two real maintained
  // surfaces. All hashes are produced afresh by its own factory and app builder.
  process.env.CC_REPO = process.cwd();
  const fixtureSource = fs.readFileSync(path.join(runtime, 'test/helpers/governed-release-fixture.mjs'), 'utf8')
    .replace('index < 41', 'index < 2').replace('index === 18', 'index === 0 ? "REWARDS_CATALOG" : index === 1 ? "ROTATING_CATEGORIES" : index === 18');
  const factory = await import('data:text/javascript;base64,' + Buffer.from(fixtureSource).toString('base64'));
  const { releaseApi, helpers, coverageApi } = await factory.loadReleaseModules();
  const fixture = factory.fixtureDocuments(helpers.sha256Canonical);
  const { surfaceId, record } = factory.migrationRecord({ fixture, roleAwareCoverage: coverageApi.CATALOG_COVERAGE_EXPORT_SCHEMA_VERSION >= 5, now });
  // Record discovery supplies the exact record identity/assertion sources;
  // migration descriptors contain no record proofs and cannot substitute.
  record.sources = [];
  const built = await releaseApi.buildCatalogControlReleaseArtifacts({ ...fixture, recordsBySurface: { [surfaceId]: [record] },
    migrationDescriptorCounts: { candidate: 1, mapped: 1, coverageUnits: 1 }, releaseId: 'offline-bounded-governed',
    appSnapshotCommit: snapshot, generatedAt: now });
  const bundle = path.join(root, 'bundle'), binding = path.join(root, 'binding.json');
  releaseApi.writeCatalogControlReleaseAtomically(bundle, built.files);
  const bound = await releaseApi.buildCatalogControlReleaseBindingReceipt(built.files, { verifiedAt: new Date(Date.now() - 5000).toISOString() });
  releaseApi.writeCatalogControlReleaseBindingAtomically(binding, bound.receipt);
  // Caller extras never override the fixture's own state root or trust material.
  const env = { ...process.env, ...environment, CC_REPO: process.cwd(), WATCHER_STATE_DIR: f.stateRoot,
    CATALOG_OFFICIAL_HOST_TRUST_STORE_PATH: f.trust.trustPolicy.trustStorePath,
    CATALOG_OFFICIAL_HOST_TRUST_STORE_SHA256: f.trust.trustPolicy.expectedTrustStoreHash,
    CATALOG_WATCHER_TRANSPORT_TRUST_STORE_PATH: f.transport.context.trustStore.trustStorePath,
    CATALOG_WATCHER_TRANSPORT_TRUST_STORE_SHA256: f.transport.context.trustStore.canonicalHash,
    CATALOG_WATCHER_TRANSPORT_SIGNING_KEY_PATH: f.transport.context.signingCredential.signingKeyPath };
  const invoke = args => spawnSync(process.execPath, args, { cwd: runtime, env, encoding: 'utf8', timeout: 60000 });
  const trust = ['--release-bundle', bundle, '--release-binding', binding, '--expected-app-commit', snapshot, '--max-bundle-age-seconds', '600'];
  // The reviewed selected-source proposals must bind their original fixture
  // surfaces before coverage-sync replaces them with the governed contract.
  const fullAuthority = await prepareDisposableNativeRegistry(f, now);
  const sync = invoke([path.join(runtime, 'run.mjs'), '--coverage-sync', ...trust]);
  if (sync.status !== 0) throw new Error(sync.stderr);
  const governance = await native('lib/governed-release.mjs');
  const release = governance.readGovernedReleaseBundle({ bundleRoot: bundle, bindingReceiptPath: binding,
    expectedAppCommit: snapshot, maxBundleAgeMs: 600000, trustedNow: new Date() });
  f.manifest = governance.buildGovernedWatcherManifest(release).manifest;
  f.ledger.syncManifest({ ...f.manifest, sources: f.sources });
  governance.registerGovernedRelease(f.ledger, release);
  // Bootstrap anchor: the empty-closure release the pilot state root must hold before any
  // FULL attempt can be published into it. Same production assembler as the evidence-bearing
  // anchor, with no bindings and the bridge's null provenance pins.
  const emptyBridge = buildNativeRewardsBridgeCandidate({ generatedAt: now, recordContractHash: f.plan.recordContractHash,
    manifestId: 'catalog-record-pilot-empty-bridge',
    provenance: { sourceRegistryCanonicalHash: null, watcherRuntimePackageRootHash: null,
      officialHostRoleTrustStoreCanonicalHash: null, watcherTransportTrustStoreCanonicalHash: null },
    collections: { 'host-approvals.json': [], 'host-attestations.json': [], 'judge-acknowledgements.json': [],
      'official-host-approval-sets.json': [], 'receipt-bindings.json': [], 'transport-provenance-receipts.json': [] } });
  const records = assemblePilotScopedRecordRelease({ plan: f.plan, appSnapshotCommit: snapshot,
    releaseId: 'offline-pilot-records', generatedAt: now, receiptBridge: emptyBridge, bindings: [],
    guidance: { contractVersion: 'catalog-record-pilot-guidance-v1',
      controlContractHash: f.control.hashJson('offline-control'), enforcementBundleHash: f.control.hashJson('offline-enforcement') },
    reconciliationVersion: (await native('lib/record-denominator-reconciliation.mjs')).RECORD_DENOMINATOR_RECONCILIATION_VERSION,
    hashJson: f.control.hashJson, approvalRoles: [] });
  const recordDir = writePilotScopedRecordRelease(path.join(root, 'records'), records);
  const recordSyncArgs = [path.join(runtime, 'tools/sync-record-release.mjs'), '--release', recordDir,
    '--expected-app-commit', snapshot, '--max-age-seconds', '600'];
  const recordSync = invoke(recordSyncArgs);
  if (recordSync.status !== 0) throw new Error(recordSync.stderr);
  // Registration is followed by the established coverage-sync/record-sync
  // reconciliation, so SCOPED sees the exact persisted discovery closure.
  const recordControl = await native('lib/record-control.mjs');
  const discovered = recordControl.applyRegisteredCatalogRecordDiscoveryOverlay(f.ledger, f.manifest).manifest;
  const { preserveRegisteredBoundedSources } = await native('lib/bounded-campaign.mjs');
  const finalManifest = preserveRegisteredBoundedSources(f.ledger, discovered);
  f.manifest = finalManifest;
  f.ledger.syncManifest(finalManifest);
  governance.registerGovernedRelease(f.ledger, release);
  const again = invoke(recordSyncArgs);
  if (again.status !== 0) throw new Error(again.stderr);
  // A partial FULL run over the registered cohort is refused before the anchor exists.
  await assert.rejects(completeDisposableNativeRelease(f, { now, snapshot, authority: fullAuthority,
    activeSources: finalManifest.sources.slice(1) }), /every active registered source exactly once/);
  const fullAnchor = await completeDisposableNativeRelease(f, { now, snapshot, authority: fullAuthority, activeSources: finalManifest.sources });
  const releaseBindingHash = f.control.sha256Hex(fs.readFileSync(binding));
  const scopedBodies = Object.fromEntries(f.sources.flatMap(source => {
    const url = new URL(source.urls[0].url);
    const body = f.recordsBySource.get(source.sourceId).map(record =>
      `<catalog-scope data-catalog-scope="${record.recordIdentity.canonicalEntityId}">${f.rawById.get(record.recordId)}</catalog-scope>`).join('\n');
    return [[source.urls[0].url, body], [url.protocol + "//" + url.hostname.replace(/^www\./u, "") + url.pathname, body]];
  }));
  return { f, bundle, binding, bindingReceipt: bound.receipt, env, invoke, trust, fullAuthority, fullAnchor,
    finalManifest, releaseBindingHash, lifecycleId: 'a6-' + releaseBindingHash, scopedBodies };
}
