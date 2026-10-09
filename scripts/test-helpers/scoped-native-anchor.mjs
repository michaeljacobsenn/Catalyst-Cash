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
import { writePilotScopedRecordRelease } from '../freshness-pilot-record-release.mjs';
import { buildPilotBootstrapRecordRelease } from '../freshness-pilot-bootstrap.mjs';
import { buildCatalogRecordWatchPlan } from '../catalog-record-watch-plan.mjs';
import { prepareScopedPilotStateRoot } from '../freshness-pilot-state-root.mjs';
import { FULL_RECORD_RELEASE_CUSTODY } from '../freshness-record-release-candidate.mjs';

export async function prepareScopedNativeAnchor(t, { pilot, snapshot, runtimeRootHash, root, now, parent, environment = {}, hostTrustFactory = null }) {
  const ids = pilot.selectedRecords.map(r => r.recordId);
  const sourceOverrides = Object.fromEntries(pilot.selectedRecords.map(r => [r.recordId, r.sourceUrl]));
  const targets = new Map(buildRewardsEvidenceTargets(JSON.parse(fs.readFileSync('public/data/catalog.json')))
    .map(target => [target.cardName, target]));
  const texts = Object.fromEntries(pilot.selectedRecords.map(record => [record.recordId,
    targets.get(record.cardName).claims.map(claim => '<p>' + [...claim.anchorGroups.map(group => group[0]),
      claim.valueTokens[0]].join(' ') + '</p>').join('')]));
  // L3b's real inputs: the catalog plan built in this snapshot checkout and the pilot manifest.
  // The pilot plan is the production projection of them, built once by the production bootstrap
  // step — never this fixture's own plan — and the fixture only captures and signs against it.
  const reconciliationVersion = (await native('lib/record-denominator-reconciliation.mjs')).RECORD_DENOMINATOR_RECONCILIATION_VERSION;
  const appPlan = await buildCatalogRecordWatchPlan({ generatedAt: now });
  let bootstrap = null;
  const planFactory = ({ hashJson }) => {
    bootstrap = buildPilotBootstrapRecordRelease({ appPlan, manifest: pilot, appSnapshotCommit: snapshot, generatedAt: now,
      hashJson, reconciliationVersion });
    return bootstrap.plan;
  };
  const f = await createDisposableNativeRewards({ now, snapshot, selected: ids, sourceOverrides, texts, planFactory,
    watcherRuntimePackageRootHash: runtimeRootHash, ...(parent ? { parent } : {}), ...(hostTrustFactory ? { hostTrustFactory } : {}) });
  assert.equal(f.plan, bootstrap.plan, 'the fixture registers the projected plan itself');
  assert.equal(f.selectedRecords.length, ids.length, 'every manifest record is in the projected plan');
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
  // Bootstrap anchor: the empty-closure release the pilot state root must hold before any
  // FULL attempt can be published into it — the production bootstrap step's own release.
  const recordDir = writePilotScopedRecordRelease(path.join(root, 'records'), bootstrap.release);
  // The whole preparation sequence is the production tool, driven with the fixture's own
  // runtime invoker: coverage-sync, governed registration, record registration, the discovery
  // overlay with bounded-source preservation, and re-registration.
  const governance = await native('lib/governed-release.mjs');
  const recordControl = await native('lib/record-control.mjs');
  const boundedCampaign = await native('lib/bounded-campaign.mjs');
  // G3: the pilot root holds exactly the manifest's cohort, through the runtime's own cohort manifest.
  const pilotCohort = await native('lib/pilot-cohort-manifest.mjs');
  const preparation = await prepareScopedPilotStateRoot({
    stateRoot: f.stateRoot, runtimeRoot: runtime, ledger: f.ledger, invoke: (args) => invoke(args),
    governance, recordControl, boundedCampaign, pilotCohort, boundedPilot: pilot,
    releaseBundle: bundle, releaseBinding: binding, recordReleaseDirectory: recordDir,
    appSnapshotCommit: snapshot, fullCustody: FULL_RECORD_RELEASE_CUSTODY,
    sources: f.sources, now: new Date(), maxBundleAgeSeconds: 600, maxRecordReleaseAgeSeconds: 600,
  });
  const finalManifest = preparation.manifest;
  f.manifest = finalManifest;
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
  return { f, bundle, binding, bindingReceipt: bound.receipt, env, invoke, trust, fullAuthority, fullAnchor, recordReleaseDirectory: recordDir,
    bootstrap: bootstrap.receipt, preparation,
    finalManifest, releaseBindingHash, lifecycleId: 'a6-' + releaseBindingHash, scopedBodies };
}
