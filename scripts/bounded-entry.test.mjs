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
import { prepareScopedNativeAnchor } from './test-helpers/scoped-native-anchor.mjs';
import { initializeA6AuthorityRevocationFloor } from './a6-authority-revocation-floor.mjs';
import { a6PilotScopeCampaign, a6PilotScopeNameForRecords } from '../shared/a6PilotScopes.js';
import { deriveRewardsAvailabilityRecords } from "../shared/rewardsRecordIdentity.js";
import { resolveRewardsRecordInventory } from "../shared/rewardsRecordInventory.js";
import { hashCatalogValueSync } from "../shared/catalogValueHash.js";
register('./bounded-native-loader.mjs', import.meta.url);

test('exact ten-record CLI uses governed registration, durable dispatch and original authenticated receipts', async t => {
  const c = await campaignFixture(t), now = new Date(Date.now() - 15000).toISOString();
  const scopedContextPath = path.join(c.root, 'scoped-occurrence-context.json');
  const { f, bundle, binding, env, trust, fullAnchor, releaseBindingHash, lifecycleId, scopedBodies } = await prepareScopedNativeAnchor(t, {
    pilot: c.pilot, snapshot: c.pilot.applicationSnapshotCommit, runtimeRootHash: c.runtimeRootHash, root: c.root, now,
    environment: { CATALOG_SCOPED_OCCURRENCE_CONTEXT_PATH: scopedContextPath, CATALOG_BOUNDED_PILOT_AUTHORIZATION_PATH: c.file } });
  const roleAuthority = await createOfflineRoleAuthority(c.root, { manifestDigest: c.pilot.manifestDigest,
    scope: a6PilotScopeNameForRecords(c.pilot.selectedRecords.map((record) => record.recordId)),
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
      expected: selected.expected, pilot: c.pilot, authorityEvidence: substituted }), /SCOPED_AUTHORITY_EVIDENCE_MISMATCH/);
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
    assert.equal(receiptRows.length, c.pilot.selectedRecords.length, selected.attemptId);
    assert.equal(new Set(receiptRows.map(row => row.attempt_id)).size, 1);
    const boundedAttempt = l.db.prepare('SELECT attempt_id,run_kind,state,published_at FROM attempts WHERE attempt_id=?').get(receiptRows[0].attempt_id);
    assert.deepEqual({ runKind: boundedAttempt.run_kind, state: boundedAttempt.state, published: boundedAttempt.published_at !== null },
      { runKind: 'SCOPED', state: 'COMMITTED', published: true });
    const published = l.verifyPublishedAttempt(boundedAttempt.attempt_id);
    const dispatchArtifact = published.artifacts.find(artifact => artifact.name === 'bounded-dispatch-bindings.json');
    assert.ok(dispatchArtifact);
    const dispatchBindings = JSON.parse(fs.readFileSync(path.join(published.attempt.artifact_path, dispatchArtifact.name), 'utf8'));
    assert.equal(dispatchBindings.length, c.pilot.sourceGroups.length);
    assert.equal(new Set(dispatchBindings.map(entry => entry.binding.sourceId)).size, c.pilot.sourceGroups.length);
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
      // Metered under the manifest's own scope namespace (never the other scope's).
      campaign: a6PilotScopeCampaign(a6PilotScopeNameForRecords(c.pilot.selectedRecords.map(record => record.recordId)), pilotGroup.index), groupIndex: pilotGroup.index,
      host: new URL(dispatch.request.url).hostname, requestedHost: new URL(dispatch.request.url).hostname,
      recordHash: dispatch.recordHash, actualRecordHash: dispatch.recordHash, transport: admissionTransport });
    const starts = startRows.filter(r => r.campaign.startsWith('approved-option-b-'));
    assert.equal(starts.length, c.pilot.sourceGroups.length);
    const exported = (await native('lib/watcher-transport-export.mjs')).buildCandidateWatcherTransportBridgeArtifactSet({ ledger: l,
      receiptCanonicalHashes: receiptRows.map(r => r.receipt_canonical_hash),
      boundedAttemptId: receiptRows[0].attempt_id });
    const receipts = JSON.parse(exported.artifacts.find(a => a.name === 'transport-provenance-receipts.json').bytes);

    // C8: the two merchant-restricted program cards are never certified as their CASH catalog rows. The fixture's
    // reasoned debt is those two and the two held Costco cards, counted only inside the manifest's scope.
    const selectedIds = c.pilot.selectedRecords.map(record => record.recordId);
    const restrictedInScope = ["rewards-card:l-l-bean-mastercard", "rewards-card:t-mobile-visa"].filter(id => selectedIds.includes(id));
    // Current synthetic facts retain both records as debt but correctly name their
    // restricted currencies; only historical CASH rows produce the mismatch reason.
    const currencyMismatchInScope = c.pilot.selectedRecords.filter(record => restrictedInScope.includes(record.recordId)
      && record.requiredAssertions.some(assertion => assertion.fieldPath === '/currency' && assertion.value === 'CASH'))
      .map(record => record.recordId).sort();
    const fixtureDebt = restrictedInScope.length + ["rewards-card:costco-anywhere-visa-business-card-by-citi",
      "rewards-card:costco-anywhere-visa-card-by-citi"].filter(id => selectedIds.includes(id)).length;
    assert.deepEqual(compiled.accounting, { recordDenominator: 341, selectedRecordCount: selectedIds.length,
      eligibleRecordCount: selectedIds.length - fixtureDebt, selectedDebtRecordCount: fixtureDebt,
      unavailableRecordCount: 341 - (selectedIds.length - fixtureDebt) },
    JSON.stringify(compiled.nativeOutcomes.filter(outcome => !outcome.runtimeBindingPrepared)));
    assert.deepEqual(compiled.nativeOutcomes.filter(outcome => outcome.reasonCodes?.includes("RESTRICTED_PROGRAM_CURRENCY_MISMATCH"))
      .map(outcome => outcome.recordId).sort(), currencyMismatchInScope);
    assert.equal(compiled.nativeOutcomes.length, c.pilot.selectedRecords.length);
    const inventoryRecords = deriveRewardsAvailabilityRecords(JSON.parse(fs.readFileSync("public/data/catalog.json")).REWARDS_CATALOG);
    assert.equal(resolveRewardsRecordInventory(inventoryRecords).identitySetHash,
      "cf0bf341fe634e67401a7889a0cda90bc9ca16dddd20c4c4e109f21b25e9cb25");
    const q4Ids = ["rotating:chase-freedom:2026-Q4", "rotating:chase-freedom-flex:2026-Q4"];
    const additions = inventoryRecords.filter(row => q4Ids.includes(row.recordId))
      .sort((left, right) => left.recordId.localeCompare(right.recordId));
    assert.equal(hashCatalogValueSync(additions.map(row => [row.surfaceId, row.recordId, row.recordValueHash])),
      "3f27b2f913a3b2fd847bc1bcba23519769a6e423e854f0645aad742f99ab91af");
    for (const id of q4Ids) {
      assert.equal(selectedIds.includes(id), false, "Q4 additions have no selected scope authority");
      assert.equal(compiled.nativeOutcomes.some(row => row.recordId === id && row.runtimeBindingPrepared),
        false, "Q4 additions remain unavailable without an eligible native binding");
    }
    assert.deepEqual(compiled.reportCapability.publicationAuthorization, false);
    assert.deepEqual(genericDebt.map(id => f.ledger.getEvent(id)), debtBefore);
    assert.ok(genericDebt.every(id => { const e = f.ledger.getEvent(id); return e.status === "PENDING" && e.observationHash === null; }));
    assert.equal(receipts.length, c.pilot.sourceGroups.length); assert.equal(new Set(receipts.map(r => r.requestedUrl)).size, c.pilot.sourceGroups.length);
  } finally { /* fixture cleanup closes the same governed ledger */ }
});
