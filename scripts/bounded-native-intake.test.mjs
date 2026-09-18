import assert from 'node:assert/strict';
import { createHash, webcrypto } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { register } from 'node:module';
import { campaignFixture, native, runtime } from './test-helpers/bounded-offline.mjs';
import { createDisposableNativeRewards, completeDisposableNativeRelease } from './test-helpers/disposable-native-rewards.mjs';
import { initializeA6AuthorityRevocationFloor } from './a6-authority-revocation-floor.mjs';
import { buildRewardsEvidenceTargets, stableHash } from './catalog-rewards-evidence-audit.mjs';
import { reconcileRewardsEvidenceHistory } from './rewards-evidence-reconciliation.mjs';
import { prepareAuthenticatedRewardsConsumerEvidence, resolveAuthenticatedRewardsConsumerEvidence,
  validateHistoricalRewardsProjection } from './rewards-record-consumer-preparation.mjs';
import { buildCatalogRecordEvidence } from './catalog-record-evidence.mjs';
import { buildRecordCurrentnessPayload } from './catalog-record-currentness-payload.mjs';
import { validateRecordCurrentnessPayload } from '../shared/recordCurrentness.js';
import { signCatalogEnvelope } from '../shared/catalogEnvelopeSignature.js';
import { ACTIVE_CATALOG_SIGNING_KEY_ID } from '../shared/catalogSigningKeys.js';
import { authenticateNativeRewardsAuthority, acceptsNativeRewardsBridge } from '../shared/nativeRewardsAuthority.js';
import { RECORD_AUTHORIZATION_MODES, resolveTrustedRewardsBaseline, rewardsBaselineReleaseDigest } from '../shared/recordAvailability.js';
import { deriveRewardsAvailabilityRecords } from '../shared/rewardsRecordIdentity.js';
import { hashCatalogBytesSync, hashCatalogValueSync, validateNativeRewardsProofAssociation } from '../shared/catalogValueHash.js';
import { sha256Canonical } from './catalog-maintenance-adapter-contracts.mjs';
import { intakeAuthenticatedNativeRewardsRelease, compileAuthenticatedNativeRewardsConsumerReceipt,
  verifyBoundedNativeCohort, resolveCompiledNativeRecordBindings } from './rewards-native-record-consumer-compiler.mjs';
import { verifyBoundedDispatchIntake } from './bounded-dispatch-proof.mjs';
register('./bounded-native-loader.mjs', import.meta.url);

function catalogDebtForObservations(catalog, observations) {
  const observedByName = new Map(observations.map((observation) => [observation.cardName, observation]));
  return buildRewardsEvidenceTargets(catalog)
    .filter((target) => target.cohort !== "PROMOTED_VERIFIED")
    .map((target) => ({
      cardName: target.cardName, cohort: target.cohort, sourceOrigin: target.sourceOrigin,
      candidateSource: target.sourceUrl, exactRawName: target.exactRawName, bonusId: target.bonusId,
      urlPolicyStatus: target.urlPolicyStatus,
      semanticStatus: target.cohort === "EXACT_NAME_CANDIDATE_DEBT"
        ? observedByName.get(target.cardName)?.semanticStatus || "NOT_OBSERVED"
        : "NO_EXACT_RAW_NAME_SOURCE",
      proposal: {
        category: observedByName.get(target.cardName)?.fetchStatus === "BROKEN"
          ? "REPLACEMENT_SOURCE" : "WATCHER_MISS",
        owner: "catalog-daily-investigator", workflowPhase: "RESEARCH", autoPromotion: false,
      },
      promotionPolicy: "Candidate evidence never mutates or promotes a catalog row automatically",
    }));
}

function canonicalHistoricalProjection(catalog, asOf) {
  const parentArtifactBytes = fs.readFileSync("catalog/evidence/rewards-evidence-observations.json");
  const parentArtifact = JSON.parse(parentArtifactBytes);
  const parentArtifactHash = createHash("sha256").update(parentArtifactBytes).digest("hex");
  const targets = buildRewardsEvidenceTargets(catalog).map(target => ({
    ...target, algorithmVersion: parentArtifact.algorithmVersion,
  }));
  const reconciliation = reconcileRewardsEvidenceHistory({
    parentArtifact, parentArtifactBytes, parentArtifactHash, targets, policy: null, asOf, newObservations: [],
  });
  const catalogDebt = catalogDebtForObservations(catalog, reconciliation.observations);
  const artifact = {
    ...parentArtifact, generatedAt: asOf, observations: reconciliation.observations,
    observationsHash: stableHash(reconciliation.observations), catalogDebt, catalogDebtHash: stableHash(catalogDebt),
    reconciliationPolicy: reconciliation.reconciliationPolicy,
    predecessorEnvelope: reconciliation.predecessorEnvelope, retainedCatalogDebt: reconciliation.retainedCatalogDebt,
    retainedCatalogDebtHash: reconciliation.retainedCatalogDebtHash, retainedHistory: reconciliation.retainedHistory,
    retainedHistoryHash: reconciliation.retainedHistoryHash, policyDebt: reconciliation.policyDebt,
    policyDebtHash: reconciliation.policyDebtHash, accounting: reconciliation.accounting, dispositions: reconciliation.dispositions,
  };
  return validateHistoricalRewardsProjection({ artifact, parentArtifact, parentArtifactHash, catalog, asOf });
}

test('actual admitted bytes and original watcher receipts reach full native verification/compiler; substitution refuses', async t => {
  const c = await campaignFixture(t), now = new Date().toISOString();
  const catalog = JSON.parse(fs.readFileSync('public/data/catalog.json'));
  const targets = new Map(buildRewardsEvidenceTargets(catalog).map(target => [target.cardName, target]));
  const texts = Object.fromEntries(c.pilot.selectedRecords.map(r => [r.recordId, targets.get(r.cardName).claims.map(claim =>
    '<p>' + [...claim.anchorGroups.map(group => group[0]), claim.valueTokens[0]].join(' ') + '</p>').join('')]));
  const f = await createDisposableNativeRewards({ now, selected: c.pilot.selectedRecords.map(r => r.recordId), texts,
    watcherRuntimePackageRootHash: c.runtimeRootHash }); t.after(() => f.cleanup());
  let genericDebt, debtBefore;
  const bodies = Object.fromEntries(f.sources.map(source => [source.urls[0].url,
    f.recordsBySource.get(source.sourceId).map(r => `<catalog-scope data-catalog-scope="${r.recordIdentity.canonicalEntityId}">${f.rawById.get(r.recordId)}</catalog-scope>`).join('\n')]));
  const conditional304 = { etag: '"bounded-conditional-v1"', lastModified: 'Wed, 17 Sep 2026 11:00:00 GMT' };
  const config = await c.sign({ ...c.config, watcherTrustHash: f.transport.context.trustStore.canonicalHash,
    watcherPrincipalId: f.transport.context.signingCredential.principalId,
    roles: { ...c.config.roles, watcherPrincipalId: f.transport.context.signingCredential.principalId },
    watcherEnvironment: { ...c.config.watcherEnvironment,
      CATALOG_WATCHER_TRANSPORT_SIGNING_KEY_PATH: f.transport.context.signingCredential.signingKeyPath,
      CATALOG_WATCHER_TRANSPORT_TRUST_STORE_PATH: f.transport.context.trustStore.trustStorePath,
      CATALOG_WATCHER_TRANSPORT_TRUST_STORE_SHA256: f.transport.context.trustStore.canonicalHash },
    offlineTransport: { bodies, log: c.config.offlineTransport.log, conditional304 } });
  fs.writeFileSync(c.file, JSON.stringify(config));
  fs.rmSync(path.join(c.stateRoot, 'a6-authority-revocations'), { recursive: true, force: true });
  await initializeA6AuthorityRevocationFloor({
    root: path.join(c.stateRoot, 'a6-authority-revocations'), authority: config,
  });
  const { loadCampaignAuthority } = await native('lib/bounded-campaign.mjs');
  const campaign = await loadCampaignAuthority({ file: c.file, pilot: c.pilot, context: f.transport.context,
    runtimeRootHash: c.runtimeRootHash, releaseBindingHash: config.releaseBindingHash, sources: f.sources });
  const { createRequestAdmissionControl } = await native('lib/request-admission.mjs');
  const watcher = await native('run.mjs');
  const { createPersistentConditionalRequestCache } = await native('lib/transport-cache.mjs');
  const { watcherTransportHashJson } = await native('lib/watcher-transport-provenance.mjs');
  const initialCache = createPersistentConditionalRequestCache({ stateRoot: f.stateRoot });
  const initialDocumentsBySource = new Map();
  const recoveredSource = f.sources[0];
  let recoveredReleaseDocument;
  let recoveredRevalidationStarts;
  let gate;
  const complete = await completeDisposableNativeRelease(f, { now, snapshot: c.pilot.applicationSnapshotCommit,
    executeCapture: async ({ source, sourceRegistryHash, attemptId, phase, retrievedAt }) => {
      if (!genericDebt) {
        // Synthetic pre-existing generic debt is deliberately outside typed-record authority.
        genericDebt = [
          ["RECIPE_THIN", { reasonCode: "RECIPE_THIN", httpStatus: 503 }],
          ["RECIPE_THIN", { reasonCode: "RECIPE_THIN", retainedNativeFailure: "UNPROVEN_LABEL_ONLY" }],
          ["BINDING_MISS", { reasonCode: "ASSERTIONS_MISSING", missingAssertions: ["sourceUnavailable"] }],
        ].map(([category, payload]) => f.ledger.enqueueControlEvent({ category, severity: "MEDIUM",
          sourceId: f.sources[0].sourceId, factId: null, surfaceId: null, payload }).eventId);
        debtBefore = genericDebt.map(id => f.ledger.getEvent(id));
      }
      gate ??= createRequestAdmissionControl(path.join(f.stateRoot, 'artifacts/inflight', attemptId), { kind: 'SCOPED', campaign, attemptId });
      return gate.source(source.sourceId, async () => {
        const raw = await watcher.collectDocuments(source, null, initialCache);
        const initialDocuments = raw.map(document => ({ ...document, phase, retrievedAt }));
        const originalDocuments = watcher.bindTransportProvenance({ documents: initialDocuments, source,
          sourceRegistryHash, attemptId, phase, provenanceContext: f.transport.context, stateRoot: f.stateRoot });
        assert.ok(originalDocuments.every(d => d.transportProvenance?.available), JSON.stringify(originalDocuments.map(d => ({ error: d.error, failure: d.failure, provenance: d.transportProvenance }))));
        initialDocumentsBySource.set(source.sourceId, originalDocuments);
        if (source.sourceId !== recoveredSource.sourceId) {
          return watcher.captureDocuments(attemptId, source.sourceId, originalDocuments, f.stateRoot).captures;
        }
        const originalDocument = originalDocuments[0];
        const originalBinding = campaign.bindings.at(-1);
        assert.ok(originalBinding?.reference);
        const expected = {
          publicTrustPolicy: {
            trustStorePath: f.transport.context.trustStore.trustStorePath,
            expectedTrustStoreHash: f.transport.context.trustStore.canonicalHash,
          },
          runtimePackageRootHash: c.runtimeRootHash,
          verificationTime: originalDocument.retrievedAt,
          expectedReceipt: {
            sourceId: source.sourceId, sourceRegistryHash, sourceRegistryEntry: source,
            sourceRegistryEntryHash: watcherTransportHashJson(source), sourceUrlEntry: source.urls[0],
            sourceUrlEntryHash: watcherTransportHashJson(source.urls[0]), sourceRole: source.urls[0].role,
            attemptId, phase,
          },
          watcherEnvironment: config.watcherEnvironment,
          campaign: {
            authorityPath: c.file,
            pilot: c.pilot,
            releaseBindingHash: config.releaseBindingHash,
            maximumStarts: c.pilot.sourceGroups.find(group => group.sourceUrl === source.urls[0].url).maximumStarts,
            admissionNamespace: path.join(f.stateRoot, "revalidation-admission"),
          },
        };
        const originalExpectation = {
          receiptCanonicalHash: originalDocument.transportProvenance.receiptCanonicalHash,
          retrievedAt: originalDocument.retrievedAt,
          captureHash: originalDocument.transportProvenance.rawReference.contentHash,
          extractHash: originalDocument.transportProvenance.extractReference.contentHash,
          dispatchBindingHash: originalBinding.binding.bindingCanonicalHash,
        };
        const persistedProofPath = path.join(f.stateRoot, "persisted-recovery-proof.json");
        const persistedProof = {
          receiptReference: originalDocument.transportProvenance.receiptReference,
          dispatchBindingReference: originalBinding.reference,
        };
        const childInput = { stateRoot: f.stateRoot, source: recoveredSource,
          expected, persistedProofPath, offlineTransport: config.offlineTransport };
        const childArgs = ["scripts/test-helpers/bounded-watcher-process-recovery.mjs", runtime, JSON.stringify(childInput)];
        const missingReceiptProofPath = path.join(f.stateRoot, "persisted-recovery-proof-missing-receipt.json");
        fs.writeFileSync(missingReceiptProofPath, JSON.stringify({ ...persistedProof, receiptReference: null }));
        const missingReceipt = spawnSync(process.execPath, [childArgs[0], childArgs[1], JSON.stringify({ ...childInput, persistedProofPath: missingReceiptProofPath })],
          { cwd: process.cwd(), encoding: "utf8", timeout: 60_000 });
        assert.notEqual(missingReceipt.status, 0);
        assert.match(missingReceipt.stderr, /persisted original receipt reference required/);
        const selfReportedTrustProofPath = path.join(f.stateRoot, "persisted-recovery-proof-self-reported-trust.json");
        fs.writeFileSync(selfReportedTrustProofPath, JSON.stringify({ ...persistedProof,
          runtimePackageRootHash: "0".repeat(64), publicTrustPolicy: { expectedTrustStoreHash: "0".repeat(64) } }));
        const selfReportedTrust = spawnSync(process.execPath, [childArgs[0], childArgs[1], JSON.stringify({ ...childInput, persistedProofPath: selfReportedTrustProofPath })],
          { cwd: process.cwd(), encoding: "utf8", timeout: 60_000 });
        assert.notEqual(selfReportedTrust.status, 0);
        assert.match(selfReportedTrust.stderr, /persisted recovery proof shape invalid/);
        const substitutedDispatchProofPath = path.join(f.stateRoot, "persisted-recovery-proof-substituted-dispatch.json");
        fs.writeFileSync(substitutedDispatchProofPath, JSON.stringify({ ...persistedProof,
          dispatchBindingReference: persistedProof.receiptReference }));
        const substitutedDispatch = spawnSync(process.execPath, [childArgs[0], childArgs[1], JSON.stringify({ ...childInput, persistedProofPath: substitutedDispatchProofPath })],
          { cwd: process.cwd(), encoding: "utf8", timeout: 60_000 });
        assert.notEqual(substitutedDispatch.status, 0);
        assert.match(substitutedDispatch.stderr, /persisted authenticated dispatch association invalid/);
        fs.writeFileSync(persistedProofPath, JSON.stringify(persistedProof));
        fs.mkdirSync(path.join(f.stateRoot, "revalidation-admission"));
        initialCache.persist();
        Object.assign(originalDocument, {
          captureBytes: Buffer.from("parent-original-poisoned"),
          extraction: { ...originalDocument.extraction, bytes: Buffer.from("parent-original-poisoned") },
          dispatches: [], retrievedAt: "1970-01-01T00:00:00.000Z", transportProvenance: null,
        });
        const child = spawnSync(process.execPath, childArgs, { cwd: process.cwd(), encoding: "utf8", timeout: 60_000 });
        assert.equal(child.status, 0, child.stderr);
        const restarted = JSON.parse(child.stdout);
        assert.notEqual(restarted.pid, process.pid);
        assert.equal(restarted.loadStatus, 'LOADED');
        assert.equal(restarted.revalidationNotModified, 1);
        assert.equal(restarted.documents.length, 1);
        assert.equal(restarted.documents[0].status, 200);
        assert.equal(restarted.documents[0].notModified, true);
        assert.equal(restarted.documents[0].revalidationStatus, 304);
        assert.equal(restarted.documents[0].transport?.cacheOutcome, 'REVALIDATED_NOT_MODIFIED');
        assert.equal(restarted.documents[0].transport?.conditionalRequest, true);
        assert.equal(restarted.documents[0].transportProvenance?.receiptCanonicalHash, originalExpectation.receiptCanonicalHash);
        assert.equal(restarted.documents[0].transportProvenance?.rawReference?.contentHash, originalExpectation.captureHash);
        assert.equal(restarted.documents[0].transportProvenance?.extractReference?.contentHash, originalExpectation.extractHash);
        assert.equal(restarted.documents[0].retrievedAt, originalExpectation.retrievedAt);
        const { captureBytesBase64, extraction: restartedExtraction, ...restartedDocument } = restarted.documents[0];
        const { bytesBase64, ...extraction } = restartedExtraction;
        assert.equal(restarted.verifiedReceipt.receiptCanonicalHash, originalExpectation.receiptCanonicalHash);
        assert.equal(restarted.verifiedReceipt.retrievedAt, originalExpectation.retrievedAt);
        assert.equal(restarted.verifiedReceipt.captureHash, originalExpectation.captureHash);
        assert.equal(restarted.verifiedReceipt.dispatchBindingHash, originalExpectation.dispatchBindingHash);
        assert.equal(restarted.revalidationAdmission.startedCount, 1);
        assert.equal(restarted.revalidationAdmission.dispatch.status, 304);
        recoveredRevalidationStarts = restarted.revalidationAdmission.startedCount;
        const recoveredDocuments = [{ ...restartedDocument, captureBytes: Buffer.from(captureBytesBase64, "base64"),
          extraction: { ...extraction, bytes: Buffer.from(bytesBase64, "base64") } }];
        assert.equal(recoveredDocuments[0].retrievedAt, originalExpectation.retrievedAt);
        assert.equal(recoveredDocuments[0].contentHash, originalExpectation.extractHash);
        assert.ok(recoveredDocuments[0].transportProvenance?.available);
        recoveredReleaseDocument = recoveredDocuments[0];
        return watcher.captureDocuments(attemptId, source.sourceId, recoveredDocuments, f.stateRoot).captures;
      });
    } });
  assert.equal(initialCache.snapshot().length, f.sources.length);
  assert.ok(recoveredReleaseDocument);
  const conditionalRequests = fs.readFileSync(config.offlineTransport.log, 'utf8').trim().split('\n').map(JSON.parse);
  const recoveredRequest = conditionalRequests.find(request => request.host === new URL(recoveredSource.urls[0].url).hostname
    && request.path === new URL(recoveredSource.urls[0].url).pathname && request.ifNoneMatch === conditional304.etag);
  assert.deepEqual(recoveredRequest, { host: new URL(recoveredSource.urls[0].url).hostname,
    path: new URL(recoveredSource.urls[0].url).pathname, count: 1, ifNoneMatch: conditional304.etag,
    ifModifiedSince: conditional304.lastModified });
  const attemptId = campaign.bindings[0].binding.attemptId;
  const intake = { bindings: campaign.bindings, pilot: c.pilot, ledgerPath: c.ledgerPath };
  const nativeAuthority = await authenticateNativeRewardsAuthority({
    nativeRuntimeRoot: f.runtimeRoot, releaseDirectory: complete.directory, ledger: f.ledger,
    appSnapshotCommit: c.pilot.applicationSnapshotCommit, asOf: now, boundedDispatchIntake: intake,
  });
  const capability = nativeAuthority.capability;
  const compiled = nativeAuthority;
  assert.equal(compiled.receipt.boundedDispatchProvenance.requestCount + recoveredRevalidationStarts, 11);
  const compiledBridgeHash = compiled.receipt.nativeRecordProofBridge.bundleCanonicalHash;
  const originalOutcome = structuredClone(compiled.outcomes[0]);
  compiled.receipt.nativeRecordProofBridge.bundleCanonicalHash = "0".repeat(64);
  compiled.outcomes[0].reasonCodes.push("CALLER_MUTATION");
  const resolvedNative = resolveCompiledNativeRecordBindings(capability, now);
  assert.equal(resolvedNative.receipt.nativeRecordProofBridge.bundleCanonicalHash, compiledBridgeHash);
  const recompiled = await compileAuthenticatedNativeRewardsConsumerReceipt({ capability, asOf: now });
  assert.deepEqual(recompiled.outcomes[0], originalOutcome);
  const historicalProjection = canonicalHistoricalProjection(catalog, now);
  const joined = await prepareAuthenticatedRewardsConsumerEvidence({
    historicalProjection, nativeCapability: capability, asOf: now,
  });
  const resolvedJoined = resolveAuthenticatedRewardsConsumerEvidence(joined, now);
  assert.equal(resolvedJoined.nativeBridgeHash, compiled.nativeBridgeHash);
  assert.equal(resolvedJoined.compilerOutcomes.length, 10);
  assert.deepEqual(genericDebt.map(id => f.ledger.getEvent(id)), debtBefore);
  assert.ok(genericDebt.every(id => { const e = f.ledger.getEvent(id); return e.status === "PENDING" && e.observationHash === null; }));
  assert.equal(resolvedJoined.compilerOutcomes.filter(row => row.runtimeBindingPrepared).length, 8);
  const joinedOutcome = structuredClone(resolvedJoined.compilerOutcomes[0]);
  const joinedBridgeHash = resolvedJoined.receipt.nativeRecordProofBridge.bundleCanonicalHash;
  resolvedJoined.compilerOutcomes[0].reasonCodes.push("CALLER_MUTATION");
  resolvedJoined.receipt.nativeRecordProofBridge.bundleCanonicalHash = "0".repeat(64);
  const reResolvedJoined = resolveAuthenticatedRewardsConsumerEvidence(joined, now);
  assert.deepEqual(reResolvedJoined.compilerOutcomes[0], joinedOutcome);
  assert.equal(reResolvedJoined.receipt.nativeRecordProofBridge.bundleCanonicalHash, joinedBridgeHash);
  const joinedEvidence = await buildCatalogRecordEvidence({
    asOf: now, authenticatedRewardsConsumerEvidence: joined,
  });
  assert.equal(joinedEvidence.errors.length, 0, JSON.stringify(joinedEvidence.errors));
  assert.equal(joinedEvidence.rows.filter(row => row.state === "VERIFIED"
    && row.surfaceId === "REWARDS_CATALOG").length, 8);
  assert.equal(joinedEvidence.rows.filter(row => row.recordId.includes("costco-anywhere-visa")
    && row.state === "VERIFIED").length, 0);
  assert.equal(nativeAuthority.nativeBridgeHash, compiled.nativeBridgeHash);
  const otaEvidence = joinedEvidence;
  const records = deriveRewardsAvailabilityRecords(catalog.REWARDS_CATALOG);
  const trustedBaseline = resolveTrustedRewardsBaseline({
    kind: "BUILT_IN", records, releaseDigest: rewardsBaselineReleaseDigest({ kind: "BUILT_IN", records }),
  });
  const receipt = { ...reResolvedJoined.receipt, recordEvidenceState: { generatedAt: now, rows: otaEvidence.rows } };
  for (const [cardName, row] of Object.entries(receipt.rows)) {
    assert.equal(validateNativeRewardsProofAssociation(receipt, row), true, cardName);
  }
  assert.equal(acceptsNativeRewardsBridge(nativeAuthority.authority, nativeAuthority.nativeBridgeHash,
    c.pilot.applicationSnapshotCommit, new Date(now)), true);
  const bridge = receipt.nativeRecordProofBridge;
  const { bundleCanonicalHash, ...bridgeBase } = bridge;
  assert.equal(hashCatalogValueSync(bridgeBase), bundleCanonicalHash);
  const bridgeMetadata = bridge.artifacts.map(({ name, kind, bytesHash, byteLength }) => ({
    name, kind, bytesHash, byteLength,
  }));
  assert.deepEqual(bridgeMetadata.map((artifact) => artifact.name),
    [...bridgeMetadata.map((artifact) => artifact.name)].sort());
  assert.deepEqual(bridge.watchManifest.artifacts, bridgeMetadata);
  assert.equal(hashCatalogValueSync(bridgeMetadata), bridge.watchManifest.artifactSetHash);
  const { manifestCanonicalHash, ...manifestBase } = bridge.watchManifest;
  assert.equal(hashCatalogValueSync(manifestBase), manifestCanonicalHash);
  assert.equal(bridge.schemaVersion, 4);
  assert.ok(bridge.artifacts.length >= 6);
  for (const artifact of bridge.artifacts) {
    const bytes = Buffer.from(artifact.bytesBase64, "base64");
    assert.equal(artifact.encoding, "base64", artifact.name);
    assert.equal(bytes.toString("base64"), artifact.bytesBase64, artifact.name);
    assert.equal(bytes.length, artifact.byteLength, artifact.name);
    assert.equal(hashCatalogBytesSync(bytes), artifact.bytesHash, artifact.name);
  }
  const receiptBindings = JSON.parse(Buffer.from(bridge.artifacts
    .find((artifact) => artifact.name === "receipt-bindings.json").bytesBase64, "base64"));
  assert.equal(hashCatalogValueSync(receiptBindings), bridge.bindingSetHash);
  assert.equal(bridge.bindingCount, receiptBindings.length);
  assert.equal(bridge.watchManifest.generatedAt, bridge.generatedAt);
  assert.equal(bridge.watchManifest.recordContractHash, bridge.recordContractHash);
  assert.equal(bridge.watchManifest.manifestCanonicalHash, bridge.watchManifestCanonicalHash);
  for (const row of otaEvidence.rows.filter((candidate) => candidate.state === "VERIFIED")) {
    const nativeBinding = receiptBindings.find((binding) => binding.recordId === row.recordId);
    const availabilityRecord = records.find((record) => record.recordId === row.recordId);
    const receiptRow = receipt.rows[availabilityRecord.cardKey];
    assert.equal(row.proofTargetHash, nativeBinding.proofTargetHash, row.recordId);
    assert.equal(row.evidence[0].nativeBindingHash, hashCatalogValueSync(nativeBinding), row.recordId);
    assert.equal(row.evidence[0].authenticatedNativeBridgeHash,
      receipt.nativeRecordProofBridge.bundleCanonicalHash, row.recordId);
    assert.equal(row.evidence[0].receiptRowHash, hashCatalogValueSync(receiptRow), row.recordId);
    assert.equal(receiptRow.recordEvidenceProvenance.nativeBindingHash,
      row.evidence[0].nativeBindingHash, row.recordId);
    assert.equal(receiptRow.recordEvidenceProvenance.nativeProofTargetHash,
      row.proofTargetHash, row.recordId);
    assert.equal(receiptRow.observedAt, row.evidence[0].observedAt, row.recordId);
    assert.equal(nativeBinding.surfaceId, row.surfaceId, row.recordId);
    assert.equal(nativeBinding.recordId, row.recordId, row.recordId);
    assert.equal(nativeBinding.recordValueHash, availabilityRecord.recordValueHash, row.recordId);
    assert.equal(nativeBinding.observedAt, row.evidence[0].observedAt, row.recordId);
    assert.equal(nativeBinding.expiresAt, row.evidence[0].expiresAt, row.recordId);
    assert.equal(sha256Canonical(row.evidence[0]), hashCatalogValueSync(row.evidence[0]), row.recordId);
  }
  const currentness = await buildRecordCurrentnessPayload({
    catalog: { REWARDS_CATALOG: catalog.REWARDS_CATALOG }, evidence: otaEvidence,
    releaseId: "bounded-joined-ota", appSnapshotCommit: c.pilot.applicationSnapshotCommit, generatedAt: now,
    rewardsAuthorizationMode: RECORD_AUTHORIZATION_MODES.PER_RECORD, trustedRewardsBaseline: trustedBaseline,
    rewardsEvidenceReceipt: receipt, acceptedNativeBridgeCapability: nativeAuthority.authority,
  });
  const largestArtifact = bridge.artifacts.reduce((largest, artifact) =>
    artifact.byteLength > largest.byteLength ? artifact : largest);
  assert.ok(largestArtifact.byteLength > 0x8000);
  assert.deepEqual(validateRecordCurrentnessPayload(currentness, {
    now: new Date(now), trustedRewardsBaseline: trustedBaseline,
    rewardsEvidenceReceipt: receipt, evidenceRows: otaEvidence.rows,
    acceptedNativeBridgeCapability: nativeAuthority.authority,
    expectedRewardsRecords: records,
  }), []);
  const noncanonicalReceipt = structuredClone(receipt);
  const noncanonicalArtifact = noncanonicalReceipt.nativeRecordProofBridge.artifacts
    .find((artifact) => artifact.name === largestArtifact.name);
  noncanonicalArtifact.bytesBase64 += "=";
  assert.ok(validateRecordCurrentnessPayload(currentness, {
    now: new Date(now), trustedRewardsBaseline: trustedBaseline,
    rewardsEvidenceReceipt: noncanonicalReceipt, evidenceRows: otaEvidence.rows,
    acceptedNativeBridgeCapability: nativeAuthority.authority,
    expectedRewardsRecords: records,
  }).some((error) => error.includes("record_availability_signed_association_invalid")));
  const keyPair = await webcrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const privateKeyPkcs8 = Buffer.from(await webcrypto.subtle.exportKey("pkcs8", keyPair.privateKey)).toString("base64url");
  const pinnedKeys = { [ACTIVE_CATALOG_SIGNING_KEY_ID]: Buffer.from(
    await webcrypto.subtle.exportKey("spki", keyPair.publicKey),
  ).toString("base64url") };
  const envelope = await signCatalogEnvelope({
    schemaVersion: 2, version: "bounded-joined-ota.1", generatedAt: now, reviewedAt: now,
    REWARDS_CATALOG: structuredClone(catalog.REWARDS_CATALOG), REWARDS_EVIDENCE: receipt,
    RECORD_CURRENTNESS: currentness,
  }, { privateKeyPkcs8, keyId: ACTIVE_CATALOG_SIGNING_KEY_ID, subtle: webcrypto.subtle });
  const priorStorage = globalThis.localStorage;
  const storage = new Map();
  globalThis.localStorage = {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, String(value)),
    removeItem: (key) => storage.delete(key),
    clear: () => storage.clear(),
  };
  t.after(() => { globalThis.localStorage = priorStorage; });
  const ota = await import("../src/modules/ota.js");
  const rewards = await import("../src/modules/rewardsCatalog.js");
  const admission = await import("../src/modules/ota/rewardsRecordAdmission.js");
  admission.resetRewardsRecords(); rewards.resetRewardsCatalogToBundled(); ota.__resetAppliedReleaseDigestForTests();
  assert.equal((await ota.validateSignedOtaCatalogEnvelope(envelope, { pinnedKeys, subtle: webcrypto.subtle })).valid, true);
  assert.equal((await ota.applyVerifiedCatalogEnvelope(envelope, { pinnedKeys, subtle: webcrypto.subtle, cache: true })).accepted, true);
  assert.deepEqual(rewards.getRewardsCatalogMetadata().coverage, { eligible: 8, unavailable: 331, denominator: 339 });
  const eligibleCardName = c.pilot.selectedRecords.find((record) =>
    record.cardName === "BECU Cash Back Credit Card").cardName;
  const eligibleEvidence = rewards.getHomeRewardRuleEvidence(eligibleCardName, new Date(now));
  assert.equal(eligibleEvidence.eligible, true, JSON.stringify(eligibleEvidence));
  assert.equal(rewards.getHomeRewardRuleEvidence("Costco Anywhere Visa Card by Citi").eligible, false);
  assert.ok(storage.get(ota.OTA_VERIFIED_CATALOG_ENVELOPE_KEY));
  admission.resetRewardsRecords(); rewards.resetRewardsCatalogToBundled(); ota.__resetAppliedReleaseDigestForTests();
  assert.equal(await ota.injectCachedOTA({ pinnedKeys, subtle: webcrypto.subtle }), true);
  assert.deepEqual(rewards.getRewardsCatalogMetadata().coverage, { eligible: 8, unavailable: 331, denominator: 339 });
  assert.equal(rewards.getHomeRewardRuleEvidence(eligibleCardName, new Date(now)).eligible, true);
  assert.equal(rewards.getHomeRewardRuleEvidence("Costco Anywhere Visa Card by Citi").eligible, false);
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
  assert.equal(Object.keys(compiled.receipt.rows).length, 8);
  assert.equal(compiled.outcomes.length, 10);
  assert.equal(compiled.outcomes.filter(r => r.runtimeBindingPrepared).length, 8);
  assert.deepEqual(compiled.accounting, {
    recordDenominator: 339, selectedRecordCount: 10, eligibleRecordCount: 8,
    selectedDebtRecordCount: 2, unavailableRecordCount: 331,
  });
  assert.deepEqual(compiled.outcomes.filter(r => r.reasonCodes.includes("POLICY_DEBT_COSTCO_PARSER_BINDING_UNRESOLVED")).map(r => r.recordId), [
    "rewards-card:costco-anywhere-visa-business-card-by-citi",
    "rewards-card:costco-anywhere-visa-card-by-citi",
  ]);
  const receipts = JSON.parse(complete.release.documents['receipt-bridge.json'].artifacts.find(a => a.name === 'transport-provenance-receipts.json')
    ? Buffer.from(complete.release.documents['receipt-bridge.json'].artifacts.find(a => a.name === 'transport-provenance-receipts.json').bytesBase64, 'base64') : '[]');
  const recoveredReceipt = receipts.find(receipt => receipt.sourceId === recoveredSource.sourceId);
  const recoveredCaptureHash = hashCatalogBytesSync(recoveredReleaseDocument.captureBytes);
  assert.equal(recoveredReceipt.capture.contentHash, recoveredCaptureHash);
  assert.equal(recoveredReceipt.retrievedAt, recoveredReleaseDocument.retrievedAt);
  assert.ok(complete.bindings.filter(binding => binding.sources[0].sourceId === recoveredSource.sourceId)
    .every(binding => binding.sources[0].captureHash === recoveredCaptureHash));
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

test("a real non-Costco semantic capture failure remains explicit selected debt", async t => {
  const now = new Date().toISOString();
  const c = await campaignFixture(t);
  const catalog = JSON.parse(fs.readFileSync("public/data/catalog.json"));
  const pilot = c.pilot;
  const targets = new Map(buildRewardsEvidenceTargets(catalog).map(target => [target.cardName, target]));
  const failed = pilot.selectedRecords.find(record => !record.recordId.includes("costco-anywhere-visa"));
  const texts = Object.fromEntries(pilot.selectedRecords.map(record => [record.recordId,
    record.recordId === failed.recordId ? "<p>Issuer terms are unavailable in this capture.</p>"
      : targets.get(record.cardName).claims.map(claim =>
        "<p>" + [...claim.anchorGroups.map(group => group[0]), claim.valueTokens[0]].join(" ") + "</p>").join(""),
  ]));
  const f = await createDisposableNativeRewards({
    now, snapshot: pilot.applicationSnapshotCommit, selected: pilot.selectedRecords.map(record => record.recordId), texts,
    watcherRuntimePackageRootHash: c.runtimeRootHash,
  });
  t.after(() => f.cleanup());
  const bodies = Object.fromEntries(f.sources.map(source => [source.urls[0].url,
    f.recordsBySource.get(source.sourceId).map(record => "<catalog-scope data-catalog-scope=\"" + record.recordIdentity.canonicalEntityId + "\">" + f.rawById.get(record.recordId) + "</catalog-scope>").join("\n")]));
  const config = await c.sign({ ...c.config, watcherTrustHash: f.transport.context.trustStore.canonicalHash,
    watcherPrincipalId: f.transport.context.signingCredential.principalId,
    roles: { ...c.config.roles, watcherPrincipalId: f.transport.context.signingCredential.principalId },
    watcherEnvironment: { ...c.config.watcherEnvironment,
      CATALOG_WATCHER_TRANSPORT_SIGNING_KEY_PATH: f.transport.context.signingCredential.signingKeyPath,
      CATALOG_WATCHER_TRANSPORT_TRUST_STORE_PATH: f.transport.context.trustStore.trustStorePath,
      CATALOG_WATCHER_TRANSPORT_TRUST_STORE_SHA256: f.transport.context.trustStore.canonicalHash },
    offlineTransport: { bodies, log: c.config.offlineTransport.log } });
  fs.writeFileSync(c.file, JSON.stringify(config));
  fs.rmSync(path.join(c.stateRoot, "a6-authority-revocations"), { recursive: true, force: true });
  await initializeA6AuthorityRevocationFloor({ root: path.join(c.stateRoot, "a6-authority-revocations"), authority: config });
  const { loadCampaignAuthority } = await native("lib/bounded-campaign.mjs");
  const campaign = await loadCampaignAuthority({ file: c.file, pilot, context: f.transport.context,
    runtimeRootHash: c.runtimeRootHash, releaseBindingHash: config.releaseBindingHash, sources: f.sources });
  const { createRequestAdmissionControl } = await native("lib/request-admission.mjs");
  const watcher = await native("run.mjs");
  let gate;
  const complete = await completeDisposableNativeRelease(f, {
    now, snapshot: pilot.applicationSnapshotCommit,
    executeCapture: async ({ source, sourceRegistryHash, attemptId, phase, retrievedAt }) => {
      gate ??= createRequestAdmissionControl(path.join(f.stateRoot, "artifacts/inflight", attemptId), { kind: "SCOPED", campaign, attemptId });
      return gate.source(source.sourceId, async () => {
        const raw = await watcher.collectDocuments(source, null, null);
        const documents = watcher.bindTransportProvenance({ documents: raw.map(document => ({ ...document, phase, retrievedAt })), source,
          sourceRegistryHash, attemptId, phase, provenanceContext: f.transport.context, stateRoot: f.stateRoot });
        assert.ok(documents.every(document => document.transportProvenance?.available));
        return watcher.captureDocuments(attemptId, source.sourceId, documents, f.stateRoot).captures;
      });
    },
  });
  const capability = await intakeAuthenticatedNativeRewardsRelease({
    nativeRuntimeRoot: f.runtimeRoot, releaseDirectory: complete.directory, ledger: f.ledger,
    appSnapshotCommit: pilot.applicationSnapshotCommit, asOf: now,
    boundedDispatchIntake: { bindings: campaign.bindings, pilot, ledgerPath: c.ledgerPath },
  });
  const compiled = await compileAuthenticatedNativeRewardsConsumerReceipt({ capability, asOf: now });
  const failure = compiled.outcomes.find(outcome => outcome.recordId === failed.recordId);
  assert.deepEqual(failure, {
    cardName: failed.cardName, recordId: failed.recordId, runtimeBindingPrepared: false,
    reasonCodes: ["NATIVE_TO_SEMANTIC_CAPTURE_OR_ASSERTION_FAILURE"],
  });
  assert.equal(compiled.outcomes.length, 10);
  assert.equal(compiled.receipt.boundedDispatchProvenance.requestCount, 10);
  assert.equal(compiled.outcomes.filter(outcome => outcome.runtimeBindingPrepared).length, 7);
  assert.deepEqual(compiled.accounting, {
    recordDenominator: 339, selectedRecordCount: 10, eligibleRecordCount: 7,
    selectedDebtRecordCount: 3, unavailableRecordCount: 332,
  });
});

test("native-valid adapter mismatch propagates through joined evidence into a local OTA debt", async t => {
  const now = new Date().toISOString();
  const c = await campaignFixture(t);
  const catalog = JSON.parse(fs.readFileSync("public/data/catalog.json"));
  const targets = new Map(buildRewardsEvidenceTargets(catalog).map(target => [target.cardName, target]));
  const mismatched = c.pilot.selectedRecords.find(record => !record.recordId.includes("costco-anywhere-visa"));
  const texts = Object.fromEntries(c.pilot.selectedRecords.map(record => [record.recordId,
    targets.get(record.cardName).claims.map(claim => "<p>" + [
      ...claim.anchorGroups.map(group => group[0]), claim.valueTokens[0],
    ].join(" ") + "</p>").join(""),
  ]));
  const f = await createDisposableNativeRewards({
    now, snapshot: c.pilot.applicationSnapshotCommit, selected: c.pilot.selectedRecords.map(record => record.recordId),
    texts, watcherRuntimePackageRootHash: c.runtimeRootHash,
    adapterOverrides: { [mismatched.recordId]: "disposable-native-adapter-v1" },
  });
  t.after(() => f.cleanup());
  const bodies = Object.fromEntries(f.sources.map(source => [source.urls[0].url,
    f.recordsBySource.get(source.sourceId).map(record => "<catalog-scope data-catalog-scope=\"" + record.recordIdentity.canonicalEntityId + "\">" + f.rawById.get(record.recordId) + "</catalog-scope>").join("\n")]));
  const config = await c.sign({ ...c.config, watcherTrustHash: f.transport.context.trustStore.canonicalHash,
    watcherPrincipalId: f.transport.context.signingCredential.principalId,
    roles: { ...c.config.roles, watcherPrincipalId: f.transport.context.signingCredential.principalId },
    watcherEnvironment: { ...c.config.watcherEnvironment,
      CATALOG_WATCHER_TRANSPORT_SIGNING_KEY_PATH: f.transport.context.signingCredential.signingKeyPath,
      CATALOG_WATCHER_TRANSPORT_TRUST_STORE_PATH: f.transport.context.trustStore.trustStorePath,
      CATALOG_WATCHER_TRANSPORT_TRUST_STORE_SHA256: f.transport.context.trustStore.canonicalHash },
    offlineTransport: { bodies, log: c.config.offlineTransport.log } });
  fs.writeFileSync(c.file, JSON.stringify(config));
  fs.rmSync(path.join(c.stateRoot, "a6-authority-revocations"), { recursive: true, force: true });
  await initializeA6AuthorityRevocationFloor({ root: path.join(c.stateRoot, "a6-authority-revocations"), authority: config });
  const { loadCampaignAuthority } = await native("lib/bounded-campaign.mjs");
  const campaign = await loadCampaignAuthority({ file: c.file, pilot: c.pilot, context: f.transport.context,
    runtimeRootHash: c.runtimeRootHash, releaseBindingHash: config.releaseBindingHash, sources: f.sources });
  const { createRequestAdmissionControl } = await native("lib/request-admission.mjs");
  const watcher = await native("run.mjs");
  let gate;
  const complete = await completeDisposableNativeRelease(f, {
    now, snapshot: c.pilot.applicationSnapshotCommit,
    executeCapture: async ({ source, sourceRegistryHash, attemptId, phase, retrievedAt }) => {
      gate ??= createRequestAdmissionControl(path.join(f.stateRoot, "artifacts/inflight", attemptId), { kind: "SCOPED", campaign, attemptId });
      return gate.source(source.sourceId, async () => {
        const raw = await watcher.collectDocuments(source, null, null);
        const documents = watcher.bindTransportProvenance({ documents: raw.map(document => ({ ...document, phase, retrievedAt })), source,
          sourceRegistryHash, attemptId, phase, provenanceContext: f.transport.context, stateRoot: f.stateRoot });
        assert.ok(documents.every(document => document.transportProvenance?.available));
        return watcher.captureDocuments(attemptId, source.sourceId, documents, f.stateRoot).captures;
      });
    },
  });
  const nativeAuthority = await authenticateNativeRewardsAuthority({
    nativeRuntimeRoot: f.runtimeRoot, releaseDirectory: complete.directory, ledger: f.ledger,
    appSnapshotCommit: c.pilot.applicationSnapshotCommit, asOf: now,
    boundedDispatchIntake: { bindings: campaign.bindings, pilot: c.pilot, ledgerPath: c.ledgerPath },
  });
  const mismatchOutcome = nativeAuthority.outcomes.find(outcome => outcome.recordId === mismatched.recordId);
  assert.deepEqual(mismatchOutcome, {
    cardName: mismatched.cardName, recordId: mismatched.recordId, runtimeBindingPrepared: false,
    reasonCodes: ["NATIVE_TO_APP_RECORD_CONTRACT_MISMATCH"],
  });
  assert.equal(nativeAuthority.accounting.eligibleRecordCount, 7);
  assert.equal(nativeAuthority.accounting.selectedDebtRecordCount, 3);
  const joined = await prepareAuthenticatedRewardsConsumerEvidence({
    historicalProjection: canonicalHistoricalProjection(catalog, now), nativeCapability: nativeAuthority.capability, asOf: now,
  });
  const evidence = await buildCatalogRecordEvidence({ asOf: now, authenticatedRewardsConsumerEvidence: joined });
  const debtRow = evidence.rows.find(row => row.recordId === mismatched.recordId);
  assert.deepEqual({ state: debtRow.state, reasonCodes: debtRow.reasonCodes, servingDisposition: debtRow.servingDisposition }, {
    state: "EVIDENCE_DEBT", reasonCodes: ["NATIVE_TO_APP_RECORD_CONTRACT_MISMATCH"], servingDisposition: "WITHHOLD",
  });
  const records = deriveRewardsAvailabilityRecords(catalog.REWARDS_CATALOG);
  const trustedBaseline = resolveTrustedRewardsBaseline({
    kind: "BUILT_IN", records, releaseDigest: rewardsBaselineReleaseDigest({ kind: "BUILT_IN", records }),
  });
  const resolved = resolveAuthenticatedRewardsConsumerEvidence(joined, now);
  const receipt = { ...resolved.receipt, recordEvidenceState: { generatedAt: now, rows: evidence.rows } };
  const currentness = await buildRecordCurrentnessPayload({
    catalog: { REWARDS_CATALOG: catalog.REWARDS_CATALOG }, evidence, releaseId: "native-app-contract-debt",
    appSnapshotCommit: c.pilot.applicationSnapshotCommit, generatedAt: now,
    rewardsAuthorizationMode: RECORD_AUTHORIZATION_MODES.PER_RECORD, trustedRewardsBaseline: trustedBaseline,
    rewardsEvidenceReceipt: receipt, acceptedNativeBridgeCapability: nativeAuthority.authority,
  });
  const availability = currentness.sections.find(section => section.payloadKey === "REWARDS_CATALOG").recordAvailability;
  const debtState = availability.recordStates.find(state => state.recordId === mismatched.recordId);
  assert.deepEqual({ status: debtState.status, unavailableReasonCodes: debtState.unavailableReasonCodes }, {
    status: "UNAVAILABLE", unavailableReasonCodes: ["NATIVE_TO_APP_RECORD_CONTRACT_MISMATCH"],
  });
  const pair = await webcrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const privateKeyPkcs8 = Buffer.from(await webcrypto.subtle.exportKey("pkcs8", pair.privateKey)).toString("base64url");
  const pinnedKeys = { [ACTIVE_CATALOG_SIGNING_KEY_ID]: Buffer.from(await webcrypto.subtle.exportKey("spki", pair.publicKey)).toString("base64url") };
  const envelope = await signCatalogEnvelope({
    schemaVersion: 2, version: "native-app-contract-debt.1", generatedAt: now, reviewedAt: now,
    REWARDS_CATALOG: structuredClone(catalog.REWARDS_CATALOG), REWARDS_EVIDENCE: receipt, RECORD_CURRENTNESS: currentness,
  }, { privateKeyPkcs8, keyId: ACTIVE_CATALOG_SIGNING_KEY_ID, subtle: webcrypto.subtle });
  const priorStorage = globalThis.localStorage, storage = new Map();
  globalThis.localStorage = { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, String(value)), removeItem: key => storage.delete(key), clear: () => storage.clear() };
  t.after(() => { globalThis.localStorage = priorStorage; });
  const ota = await import("../src/modules/ota.js");
  const rewards = await import("../src/modules/rewardsCatalog.js");
  const admission = await import("../src/modules/ota/rewardsRecordAdmission.js");
  admission.resetRewardsRecords(); rewards.resetRewardsCatalogToBundled(); ota.__resetAppliedReleaseDigestForTests();
  assert.equal((await ota.validateSignedOtaCatalogEnvelope(envelope, { pinnedKeys, subtle: webcrypto.subtle })).valid, true);
  const applied = await ota.applyVerifiedCatalogEnvelope(envelope, { pinnedKeys, subtle: webcrypto.subtle, cache: true });
  assert.equal(applied.accepted, true, JSON.stringify(applied));
  assert.equal(rewards.getHomeRewardRuleEvidence(mismatched.cardName).eligible, false);
  assert.ok(availability.recordStates.some(state => state.status === "ELIGIBLE"
    && state.cardName !== mismatched.cardName));
  assert.ok(rewards.getRewardsCatalogMetadata().coverage.eligible > 0);
  admission.resetRewardsRecords(); rewards.resetRewardsCatalogToBundled(); ota.__resetAppliedReleaseDigestForTests();
  assert.equal(await ota.injectCachedOTA({ pinnedKeys, subtle: webcrypto.subtle }), true);
  assert.equal(rewards.getHomeRewardRuleEvidence(mismatched.cardName).eligible, false);
});

test("persisted conditional 304 revalidation restores exact cached bytes without freshness restamping", async t => {
  const f = await campaignFixture(t);
  const { createPersistentConditionalRequestCache } = await native("lib/transport-cache.mjs");
  const { executeControlledHttpHop } = await native("lib/secure-transport.mjs");
  const url = f.pilot.sourceGroups[0].sourceUrl;
  const firstAt = Date.parse("2026-09-17T12:00:00.000Z");
  const firstCache = createPersistentConditionalRequestCache({ stateRoot: f.stateRoot, clock: () => firstAt });
  const first = await executeControlledHttpHop({
    cacheKey: url, hostname: f.pilot.sourceGroups[0].sourceHost, conditionalCache: firstCache,
    operation: async headers => {
      assert.deepEqual(headers, {});
      return { status: 200, contentType: "text/html", responseContentType: "text/html",
        bytes: Buffer.from("immutable cached body"), etag: "\"fixture-v1\"", lastModified: "Wed, 17 Sep 2026 11:00:00 GMT" };
    },
    retryOptions: { maximumAttempts: 1, clock: () => firstAt },
  });
  assert.equal(first.transport.cacheOutcome, "MISS_STORED");
  const firstSnapshot = firstCache.snapshot();
  firstCache.persist();
  const secondAt = firstAt + 60_000;
  const restartedCache = createPersistentConditionalRequestCache({ stateRoot: f.stateRoot, clock: () => secondAt });
  assert.equal(restartedCache.metrics().storage.loadStatus, "LOADED");
  const revalidated = await executeControlledHttpHop({
    cacheKey: url, hostname: f.pilot.sourceGroups[0].sourceHost, conditionalCache: restartedCache,
    operation: async headers => {
      assert.deepEqual(headers, { "if-none-match": "\"fixture-v1\"", "if-modified-since": "Wed, 17 Sep 2026 11:00:00 GMT" });
      return { status: 304, etag: "\"fixture-v1\"" };
    },
    retryOptions: { maximumAttempts: 1, clock: () => secondAt },
  });
  assert.equal(revalidated.status, 200);
  assert.equal(revalidated.notModified, true);
  assert.equal(revalidated.transport.revalidationStatus, 304);
  assert.deepEqual(revalidated.bytes, Buffer.from("immutable cached body"));
  assert.deepEqual(restartedCache.snapshot(), firstSnapshot);
  assert.equal(restartedCache.metrics().activity.revalidationNotModified, 1);
});
