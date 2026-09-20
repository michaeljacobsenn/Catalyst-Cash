import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { register } from 'node:module';
import { spawnSync } from 'node:child_process';
import { campaignFixture, createOfflineRoleAuthority, runtime, native } from './test-helpers/bounded-offline.mjs';
import { executeVerifiedScopedSelection } from "./bounded-scoped-selector-execution.mjs";
import { exactScopedAttemptFromOutput, verifyScopedSelectorResult } from "./bounded-scoped-selector-result.mjs";
import { a6UnsignedAuthorityHash } from "../shared/a6AuthorityRevocation.js";
import { createScopedWorkerPipeline } from "./test-helpers/scoped-worker-pipeline.mjs";
import { createScopedOccurrenceFixture } from "./test-helpers/scoped-occurrence-fixture.mjs";
import { runScopedOccurrence, scopedOccurrenceStatus } from "./freshness-scoped-occurrence.mjs";
import { compileVerifiedScopedOccurrence } from './bounded-scoped-compiler.mjs';
import { completeDisposableNativeRelease, createDisposableNativeRewards, prepareDisposableNativeRegistry } from './test-helpers/disposable-native-rewards.mjs';
import { initializeA6AuthorityRevocationFloor } from './a6-authority-revocation-floor.mjs';
import { buildRewardsEvidenceTargets } from './catalog-rewards-evidence-audit.mjs';
register('./bounded-native-loader.mjs', import.meta.url);

test('exact ten-record CLI uses governed registration, durable dispatch and original authenticated receipts', async t => {
  const c = await campaignFixture(t), now = new Date(Date.now() - 15000).toISOString();
  const ids = c.pilot.selectedRecords.map(r => r.recordId);
  const sourceOverrides = Object.fromEntries(c.pilot.selectedRecords.map(r => [r.recordId, r.sourceUrl]));
  const targets = new Map(buildRewardsEvidenceTargets(JSON.parse(fs.readFileSync('public/data/catalog.json')))
    .map(target => [target.cardName, target]));
  const texts = Object.fromEntries(c.pilot.selectedRecords.map(record => [record.recordId,
    targets.get(record.cardName).claims.map(claim => '<p>' + [...claim.anchorGroups.map(group => group[0]),
      claim.valueTokens[0]].join(' ') + '</p>').join('')]));
  const f = await createDisposableNativeRewards({ now, snapshot: c.pilot.applicationSnapshotCommit, selected: ids, sourceOverrides, texts,
    watcherRuntimePackageRootHash: c.runtimeRootHash });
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
    appSnapshotCommit: c.pilot.applicationSnapshotCommit, generatedAt: now });
  const bundle = path.join(c.root, 'bundle'), binding = path.join(c.root, 'binding.json');
  releaseApi.writeCatalogControlReleaseAtomically(bundle, built.files);
  const bound = await releaseApi.buildCatalogControlReleaseBindingReceipt(built.files, { verifiedAt: new Date(Date.now() - 5000).toISOString() });
  releaseApi.writeCatalogControlReleaseBindingAtomically(binding, bound.receipt);
  const scopedContextPath = path.join(c.root, 'scoped-occurrence-context.json');
  const env = { ...process.env, CC_REPO: process.cwd(), WATCHER_STATE_DIR: f.stateRoot,
    CATALOG_SCOPED_OCCURRENCE_CONTEXT_PATH: scopedContextPath,
    CATALOG_OFFICIAL_HOST_TRUST_STORE_PATH: f.trust.trustPolicy.trustStorePath,
    CATALOG_OFFICIAL_HOST_TRUST_STORE_SHA256: f.trust.trustPolicy.expectedTrustStoreHash,
    CATALOG_WATCHER_TRANSPORT_TRUST_STORE_PATH: f.transport.context.trustStore.trustStorePath,
    CATALOG_WATCHER_TRANSPORT_TRUST_STORE_SHA256: f.transport.context.trustStore.canonicalHash,
    CATALOG_WATCHER_TRANSPORT_SIGNING_KEY_PATH: f.transport.context.signingCredential.signingKeyPath,
    CATALOG_BOUNDED_PILOT_AUTHORIZATION_PATH: c.file };
  const invoke = args => spawnSync(process.execPath, args, { cwd: runtime, env, encoding: 'utf8', timeout: 60000 });
  const trust = ['--release-bundle', bundle, '--release-binding', binding, '--expected-app-commit', c.pilot.applicationSnapshotCommit, '--max-bundle-age-seconds', '600'];
  // The reviewed selected-source proposals must bind their original fixture
  // surfaces before coverage-sync replaces them with the governed contract.
  const fullAuthority = await prepareDisposableNativeRegistry(f, now);
  const sync = invoke([path.join(runtime, 'run.mjs'), '--coverage-sync', ...trust]); assert.equal(sync.status, 0, sync.stderr);
  const governance = await native('lib/governed-release.mjs');
  const release = governance.readGovernedReleaseBundle({ bundleRoot: bundle, bindingReceiptPath: binding,
    expectedAppCommit: c.pilot.applicationSnapshotCommit, maxBundleAgeMs: 600000, trustedNow: new Date() });
  f.manifest = governance.buildGovernedWatcherManifest(release).manifest;
  f.ledger.syncManifest({ ...f.manifest, sources: f.sources });
  governance.registerGovernedRelease(f.ledger, release);
  const safe = { scope: 'AUTOMATIC_MONETARY_GUIDANCE', candidateEnforced: true, numerator: 339, denominator: 339, percent: 100,
    receiptBacked: 0, controlledUnverified: 339, uncontrolled: 0, controlSurfaceCount: 2, controlSurfaceDenominator: 2,
    controlContractHash: f.control.hashJson('offline-control'), enforcementBundleHash: f.control.hashJson('offline-enforcement'), bindingErrors: [],
    surfaceSummaries: f.plan.surfaceSummaries.map(s => ({ surfaceId: s.surfaceId, controlMode: 'USER_CONFIRMATION_BOUNDARY', active: true,
      denominator: s.recordDenominator, receiptBacked: 0, controlledUnverified: s.recordDenominator, uncontrolled: 0 })) };
  const records = f.releaseHelper.buildRecordReleaseFixture({ plan: f.plan, candidateSafeServing: safe,
    appSnapshotCommit: c.pilot.applicationSnapshotCommit, releaseId: 'offline-pilot-records', generatedAt: now });
  const recordDir = path.join(c.root, 'records'); f.releaseHelper.writeRecordReleaseFixture(recordDir, records);
  const recordSync = invoke([path.join(runtime, 'tools/sync-record-release.mjs'), '--release', recordDir,
    '--expected-app-commit', c.pilot.applicationSnapshotCommit, '--max-age-seconds', '600']);
  assert.equal(recordSync.status, 0, recordSync.stderr);
  // Registration is followed by the established coverage-sync/record-sync
  // reconciliation, so SCOPED sees the exact persisted discovery closure.
  const recordControl = await native('lib/record-control.mjs');
  const discovered = recordControl.applyRegisteredCatalogRecordDiscoveryOverlay(f.ledger, f.manifest).manifest;
  const { preserveRegisteredBoundedSources } = await native('lib/bounded-campaign.mjs');
  const finalManifest = preserveRegisteredBoundedSources(f.ledger, discovered);
  f.manifest = finalManifest;
  f.ledger.syncManifest(finalManifest);
  governance.registerGovernedRelease(f.ledger, release);
  const again = invoke([path.join(runtime, 'tools/sync-record-release.mjs'), '--release', recordDir,
    '--expected-app-commit', c.pilot.applicationSnapshotCommit, '--max-age-seconds', '600']); assert.equal(again.status, 0, again.stderr);
  await assert.rejects(completeDisposableNativeRelease(f, { now, snapshot: c.pilot.applicationSnapshotCommit,
    authority: fullAuthority, activeSources: finalManifest.sources.slice(1) }), /every active registered source exactly once/);
  const fullAnchor = await completeDisposableNativeRelease(f, { now, snapshot: c.pilot.applicationSnapshotCommit,
    authority: fullAuthority, activeSources: finalManifest.sources });
  const releaseBindingHash = f.control.sha256Hex(fs.readFileSync(binding));
  const lifecycleId = 'a6-' + releaseBindingHash;
  const scopedBodies = Object.fromEntries(f.sources.flatMap(source => {
    const url = new URL(source.urls[0].url);
    const body = f.recordsBySource.get(source.sourceId).map(record =>
      `<catalog-scope data-catalog-scope="${record.recordIdentity.canonicalEntityId}">${f.rawById.get(record.recordId)}</catalog-scope>`).join('\n');
    return [[source.urls[0].url, body], [url.protocol + "//" + url.hostname.replace(/^www\./u, "") + url.pathname, body]];
  }));
  const roleAuthority = await createOfflineRoleAuthority(c.root, { manifestDigest: c.pilot.manifestDigest,
    lifecycleId, authorityId: lifecycleId + '-e1', authorityEpoch: 1,
    appSnapshotCommit: c.pilot.applicationSnapshotCommit, runtimeRootHash: c.runtimeRootHash,
    selectionHash: c.config.selectionHash, sourceGroupsHash: c.config.sourceGroupsHash, releaseBindingHash,
    releaseBundle: bundle, releaseBinding: binding, validFrom: c.config.validFrom, validUntil: c.config.validUntil });
  const config = await c.sign({ ...c.config, watcherTrustHash: f.transport.context.trustStore.canonicalHash,
    lifecycleId, authorityId: lifecycleId + '-e1', authorityEpoch: 1, supersedes: null,
    releaseBindingHash,
    releaseBundle: bundle, releaseBinding: binding, stateRoot: f.stateRoot,
    watcherPrincipalId: f.transport.context.signingCredential.principalId,
    roles: { ...c.config.roles, ...roleAuthority.roles, watcherPrincipalId: f.transport.context.signingCredential.principalId },
    roleAuthorizations: roleAuthority.roleAuthorizations, revocationAuthorization: roleAuthority.revocationAuthorization,
    watcherEnvironment: { ...c.config.watcherEnvironment,
      CATALOG_OFFICIAL_HOST_TRUST_STORE_PATH: roleAuthority.trustStorePath,
      CATALOG_OFFICIAL_HOST_TRUST_STORE_SHA256: roleAuthority.trustStoreCanonicalHash,
      CATALOG_WATCHER_TRANSPORT_SIGNING_KEY_PATH: f.transport.context.signingCredential.signingKeyPath,
      CATALOG_WATCHER_TRANSPORT_TRUST_STORE_PATH: f.transport.context.trustStore.trustStorePath,
      CATALOG_WATCHER_TRANSPORT_TRUST_STORE_SHA256: f.transport.context.trustStore.canonicalHash },
    offlineTransport: { bodies: scopedBodies, log: c.config.offlineTransport.log } });
  fs.writeFileSync(c.file, JSON.stringify(config));
  fs.writeFileSync(scopedContextPath, JSON.stringify(c.scopedContextFor(config)), { mode: 0o600 });
  fs.rmSync(path.join(f.stateRoot, 'a6-authority-revocations'), { recursive: true, force: true });
  await initializeA6AuthorityRevocationFloor({ root: path.join(f.stateRoot, 'a6-authority-revocations'), authority: config });
  // Synthetic pre-existing generic debt is deliberately outside typed-record authority.
  const genericDebt = [
    ["RECIPE_THIN", { reasonCode: "RECIPE_THIN", httpStatus: 503 }],
    ["RECIPE_THIN", { reasonCode: "RECIPE_THIN", retainedNativeFailure: "UNPROVEN_LABEL_ONLY" }],
    ["BINDING_MISS", { reasonCode: "ASSERTIONS_MISSING", missingAssertions: ["sourceUnavailable"] }],
  ].map(([category, payload]) => f.ledger.enqueueControlEvent({ category, severity: "MEDIUM",
    sourceId: f.sources[0].sourceId, factId: null, surfaceId: null, payload }).eventId);
  const debtBefore = genericDebt.map(id => f.ledger.getEvent(id));
  const missingContextEnv = { ...env };
  delete missingContextEnv.CATALOG_SCOPED_OCCURRENCE_CONTEXT_PATH;
  const missingContext = spawnSync(process.execPath, [path.join(runtime, 'tools/run-bounded-pilot.mjs'), '--pilot-manifest', process.env.OPTION_B_MANIFEST || path.resolve(process.cwd(), 'catalog/option-b-pilot-manifest.json'),
    '--pilot-manifest-digest', c.pilot.manifestDigest, ...trust], { cwd: runtime, env: missingContextEnv, encoding: 'utf8', timeout: 60000 });
  assert.equal(missingContext.status, 1);
  assert.match(missingContext.stderr, /BOUNDED_SCOPED_OCCURRENCE_CONTEXT_REQUIRED/);
  const manifestFile = process.env.OPTION_B_MANIFEST || path.resolve(process.cwd(), "catalog/option-b-pilot-manifest.json");
  const context = c.scopedContextFor(config);
  const selectorInput = { stage: { directory: path.dirname(runtime), manifestFile,
    selectionHash: config.selectionHash, candidate: { rootHash: c.runtimeRootHash } }, authority: config,
    authorityBytes: fs.readFileSync(c.file), environment: env, authorityHash: await a6UnsignedAuthorityHash(config),
    claim: { ...context, authority: { id: config.authorityId, epoch: config.authorityEpoch, cohortHash: context.cohortHash } },
    args: [path.join(runtime, "tools/run-bounded-pilot.mjs"), "--pilot-manifest", manifestFile,
      "--pilot-manifest-digest", c.pilot.manifestDigest, ...trust] };
  const beforeRefusal = fs.readFileSync(c.ledgerPath);
  await assert.rejects(executeVerifiedScopedSelection({ ...selectorInput, authorityHash: context.authorityHash }), /SCOPED_SELECTION_CLAIM_MISMATCH/);
  assert.deepEqual(fs.readFileSync(c.ledgerPath), beforeRefusal, "raw authority hash must not substitute for admitted canonical hash");
  const occurrenceInput = createScopedOccurrenceFixture({ root: c.root, context, authority: config, pilot: c.pilot });
  // Synthetic A identity: real B bytes/canonical identity, child and compiler; not paired authentication.
  occurrenceInput.admissionAuthorityHash = "1".repeat(64);
  occurrenceInput.authorityEvidence = { admissionCanonicalHash: occurrenceInput.admissionAuthorityHash,
    executionCanonicalHash: selectorInput.authorityHash, executionBytesHash: context.authorityHash };
  const worker = createScopedWorkerPipeline({ context, authority: config, pilot: c.pilot });
  t.after(() => worker.close());
  await worker.monitor();
  let originalClaim, compiled, selected;
  const outcome = await runScopedOccurrence({ ...occurrenceInput, report: worker.reportScoped,
    execute: async (_stage, claim, retainExecution) => {
      originalClaim = claim;
      assert.equal(scopedOccurrenceStatus(occurrenceInput.root).rows[0].claimToken, claim.claimToken);
      for (const field of ["admissionCanonicalHash", "executionCanonicalHash", "executionBytesHash"]) {
        const substituted = { ...claim, authorityEvidence: { ...claim.authorityEvidence, [field]: "9".repeat(64) } };
        await assert.rejects(executeVerifiedScopedSelection({ ...selectorInput, claim: substituted }), /SCOPED_AUTHORITY_EVIDENCE_MISMATCH/);
        assert.deepEqual(fs.readFileSync(c.ledgerPath), beforeRefusal, "authority substitution must not spawn or spend");
      }
      selected = await executeVerifiedScopedSelection({ ...selectorInput, claim });
      retainExecution(selected);
      compiled = await compileVerifiedScopedOccurrence({ catalogLedger: f.ledger, attemptId: selected.attemptId,
        expected: selected.expected, authorityEvidence: selected.authorityEvidence, nativeRuntimeRoot: f.runtimeRoot, scopedRuntimeRoot: runtime,
        releaseDirectory: fullAnchor.directory, appSnapshotCommit: c.pilot.applicationSnapshotCommit,
        asOf: now, pilot: c.pilot, ledgerPath: c.ledgerPath });
      return compiled;
    } });
  assert.equal(outcome.status, "COMPLETED", JSON.stringify(outcome));
  assert.equal(scopedOccurrenceStatus(occurrenceInput.root).rows.length, 1);
  await worker.verify({ compiled, claim: originalClaim });
  assert.equal(selected.code, 0);
  assert.deepEqual(compiled.reportCapability.authorityEvidence, selected.authorityEvidence);
  assert.deepEqual(scopedOccurrenceStatus(occurrenceInput.root).rows[0].executionEvidence, selected.authorityEvidence);
  assert.deepEqual(worker.submissions[0].authorityEvidence, selected.authorityEvidence);
  for (const field of ["executionBytesHash", "claimToken", "attemptId"]) {
    const substituted = { ...selected.authorityEvidence, [field]: field.endsWith("Hash") ? "9".repeat(64) : "substituted" };
    await assert.rejects(compileVerifiedScopedOccurrence({ catalogLedger: f.ledger, attemptId: selected.attemptId,
      expected: selected.expected, authorityEvidence: substituted }), /SCOPED_AUTHORITY_EVIDENCE_MISMATCH/);
  }
  assert.deepEqual(selected.expected, { ...context, claimToken: originalClaim.claimToken });
  assert.equal(fs.readdirSync(f.stateRoot).some(name => name.startsWith(".scoped-context-")), false);
  const stdout = `Attempt: ${selected.attemptId} (SCOPED)\n`;
  assert.equal(exactScopedAttemptFromOutput(stdout), selected.attemptId);
  for (const output of ["", stdout + stdout, stdout.replace("SCOPED", "FULL")]) {
    assert.throws(() => exactScopedAttemptFromOutput(output), /SCOPED_EXACT_ATTEMPT_REQUIRED/);
  }
  await assert.rejects(verifyScopedSelectorResult({ stdout, runtimeRoot: runtime, stateRoot: f.stateRoot,
    runtimeRootHash: c.runtimeRootHash, watcherEnvironment: config.watcherEnvironment,
    expected: { ...context, claimToken: "wrong-claim" } }), /REFERENCE_BUNDLE_INVALID/);
  const l = f.ledger;
  try {
    const receiptRows = l.db.prepare(`SELECT provenance.receipt_canonical_hash, observation.attempt_id
      FROM observation_transport_provenance provenance
      JOIN observations observation ON observation.observation_id=provenance.observation_id
      JOIN attempts attempt ON attempt.attempt_id=observation.attempt_id
      WHERE attempt.run_kind='SCOPED' AND attempt.state='COMMITTED' AND attempt.published_at IS NOT NULL`).all();
    assert.equal(receiptRows.length, 10, selected.attemptId);
    assert.equal(new Set(receiptRows.map(row => row.attempt_id)).size, 1);
    const boundedAttempt = l.db.prepare('SELECT attempt_id,run_kind,state,published_at FROM attempts WHERE attempt_id=?').get(receiptRows[0].attempt_id);
    assert.deepEqual({ runKind: boundedAttempt.run_kind, state: boundedAttempt.state, published: boundedAttempt.published_at !== null },
      { runKind: 'SCOPED', state: 'COMMITTED', published: true });
    const published = l.verifyPublishedAttempt(boundedAttempt.attempt_id);
    const dispatchArtifact = published.artifacts.find(artifact => artifact.name === 'bounded-dispatch-bindings.json');
    assert.ok(dispatchArtifact);
    const dispatchBindings = JSON.parse(fs.readFileSync(path.join(published.attempt.artifact_path, dispatchArtifact.name), 'utf8'));
    assert.equal(dispatchBindings.length, 10);
    assert.equal(new Set(dispatchBindings.map(entry => entry.binding.sourceId)).size, 10);
    const dispatch = dispatchBindings[0].binding.dispatches[0];
    const startRows = fs.readFileSync(c.ledgerPath, 'utf8').trim().split('\n').map(JSON.parse);
    const indexedStart = JSON.parse(fs.readFileSync(c.ledgerPath).subarray(dispatch.offset, fs.readFileSync(c.ledgerPath).indexOf(10, dispatch.offset)).toString('utf8'));
    const pilotGroup = c.pilot.sourceGroups.find(group => group.sourceUrl === dispatch.request.url);
    const admissionRequest = { requestId: dispatch.request.requestId, sourceId: dispatch.request.sourceId,
      url: dispatch.request.url, attemptId: dispatch.request.attemptId, manifestDigest: dispatch.request.manifestDigest,
      appSnapshotCommit: dispatch.request.appSnapshotCommit };
    const admissionTransport = 'watcher-pinned-https:' + f.control.sha256Hex(Buffer.from(JSON.stringify(admissionRequest)));
    assert.deepEqual({ ledgerPath: dispatch.ledgerPath, sourceId: dispatch.request.sourceId, campaign: indexedStart.campaign,
      groupIndex: pilotGroup?.index, host: indexedStart.host, requestedHost: new URL(dispatch.request.url).hostname,
      recordHash: dispatch.recordHash, actualRecordHash: f.control.sha256Hex(fs.readFileSync(c.ledgerPath).subarray(dispatch.offset, fs.readFileSync(c.ledgerPath).indexOf(10, dispatch.offset) + 1)),
      transport: indexedStart.transport },
    { ledgerPath: fs.realpathSync(c.ledgerPath), sourceId: dispatchBindings[0].binding.sourceId,
      campaign: 'approved-option-b-supervised-pilot-20260912-group-' + pilotGroup.index, groupIndex: pilotGroup.index,
      host: new URL(dispatch.request.url).hostname, requestedHost: new URL(dispatch.request.url).hostname,
      recordHash: dispatch.recordHash, actualRecordHash: dispatch.recordHash, transport: admissionTransport });
    const starts = startRows.filter(r => r.campaign.startsWith('approved-option-b-'));
    assert.equal(starts.length, 10);
    const exported = (await native('lib/watcher-transport-export.mjs')).buildCandidateWatcherTransportBridgeArtifactSet({ ledger: l,
      receiptCanonicalHashes: receiptRows.map(r => r.receipt_canonical_hash),
      boundedAttemptId: receiptRows[0].attempt_id });
    const receipts = JSON.parse(exported.artifacts.find(a => a.name === 'transport-provenance-receipts.json').bytes);

    assert.deepEqual(compiled.accounting, { recordDenominator: 339, selectedRecordCount: 10,
      eligibleRecordCount: 8, selectedDebtRecordCount: 2, unavailableRecordCount: 331 },
    JSON.stringify(compiled.nativeOutcomes.filter(outcome => !outcome.runtimeBindingPrepared)));
    assert.equal(compiled.nativeOutcomes.length, 10);
    assert.deepEqual(compiled.reportCapability.publicationAuthorization, false);
    assert.deepEqual(genericDebt.map(id => f.ledger.getEvent(id)), debtBefore);
    assert.ok(genericDebt.every(id => { const e = f.ledger.getEvent(id); return e.status === "PENDING" && e.observationHash === null; }));
    assert.equal(receipts.length, 10); assert.equal(new Set(receipts.map(r => r.requestedUrl)).size, 10);
  } finally { /* fixture cleanup closes the same governed ledger */ }
});
