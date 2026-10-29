import assert from 'node:assert/strict';
import { createHash, webcrypto } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { register } from 'node:module';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import { campaignFixture, native, runtime } from './test-helpers/bounded-offline.mjs';
import { createDisposableNativeRewards, completeDisposableNativeRelease } from './test-helpers/disposable-native-rewards.mjs';
import { initializeA6AuthorityRevocationFloor } from './a6-authority-revocation-floor.mjs';
import { buildRewardsEvidenceTargets, stableHash } from './catalog-rewards-evidence-audit.mjs';
import { REWARDS_EVIDENCE_ALGORITHM_VERSION } from './catalog-rewards-evidence-security.mjs';
import { reconcileRewardsEvidenceHistory } from './rewards-evidence-reconciliation.mjs';
import { prepareAuthenticatedRewardsConsumerEvidence, resolveAuthenticatedRewardsConsumerEvidence,
  validateHistoricalRewardsProjection } from './rewards-record-consumer-preparation.mjs';
import { buildCatalogRecordEvidence } from './catalog-record-evidence.mjs';
import { buildRecordCurrentnessPayload } from './catalog-record-currentness-payload.mjs';
import { validateRecordCurrentnessPayload } from '../shared/recordCurrentness.js';
import { signCatalogEnvelope } from '../shared/catalogEnvelopeSignature.js';
import { ACTIVE_CATALOG_SIGNING_KEY_ID } from '../shared/catalogSigningKeys.js';
import { compilerAttestationHash } from '../shared/a6CompilerAttestation.js';
import { a6PilotScopeNameForRecords } from '../shared/a6PilotScopes.js';
import { handleCatalogControlCompilerDeliveryRoute } from '../worker/src/routes/catalogControlCompilerDelivery.js';
import { authenticateNativeRewardsAuthority, acceptsNativeRewardsBridge, createNativeCompilerDelivery } from '../shared/nativeRewardsAuthority.js';
import { RECORD_AUTHORIZATION_MODES, resolveTrustedRewardsBaseline, rewardsBaselineReleaseDigest } from '../shared/recordAvailability.js';
import { deriveRewardsAvailabilityRecords } from '../shared/rewardsRecordIdentity.js';
import { hashCatalogBytesSync, hashCatalogValueSync, validateNativeRewardsProofAssociation } from '../shared/catalogValueHash.js';
import { sha256Canonical } from './catalog-maintenance-adapter-contracts.mjs';
import { targetContextFor } from './rewards-evidence-target-context.mjs';
import { historicalV5PromotionFixture } from './test-helpers/rewards-history-fixture.mjs';
import { buildPilotBootstrapRecordRelease } from './freshness-pilot-bootstrap.mjs';
// The labelled historical lane mocks the ordinary builder to its339 roster.
// This exact same source under a separate module URL proves the real current341 refusal.
import { buildCatalogRecordWatchPlan } from './catalog-record-watch-plan.mjs?current-bootstrap-refusal';
import { RateLimiter } from '../worker/src/lib/aiQuota.js';
import { intakeAuthenticatedNativeRewardsRelease, compileAuthenticatedNativeRewardsConsumerReceipt,
  verifyBoundedNativeCohort, resolveCompiledNativeRecordBindings } from './rewards-native-record-consumer-compiler.mjs';
import { verifyBoundedDispatchIntake } from './bounded-dispatch-proof.mjs';
import { provisionTestReviewedCandidateCustody, removeTestReviewedCandidateCustody, resolveReviewedCandidateCustody } from './native-reviewed-candidate-custody.test-adapter.mjs';
// The supplied pilot manifest's record count (ten for the original pilot, two for the limited one).
const PILOT_RECORD_IDS = JSON.parse(fs.readFileSync(process.env.OPTION_B_MANIFEST || new URL("../catalog/option-b-pilot-manifest.json", import.meta.url))).selectedRecords.map(record => record.recordId);
const SCOPE_SIZE = PILOT_RECORD_IDS.length;
const SCOPE_NAME = a6PilotScopeNameForRecords(PILOT_RECORD_IDS);
// Explicit fixture debt: two native adapter mismatches and the two held Costco records.
// Only those inside the manifest's scope count (the two-record scope holds none of them).
const RESTRICTED_IN_SCOPE = ["rewards-card:l-l-bean-mastercard", "rewards-card:t-mobile-visa"].filter(id => PILOT_RECORD_IDS.includes(id));
const COSTCO_HELD_IN_SCOPE = ["rewards-card:costco-anywhere-visa-business-card-by-citi", "rewards-card:costco-anywhere-visa-card-by-citi"]
  .filter(id => PILOT_RECORD_IDS.includes(id));
const FIXTURE_DEBT = RESTRICTED_IN_SCOPE.length + COSTCO_HELD_IN_SCOPE.length;
const FIXTURE_ELIGIBLE = SCOPE_SIZE - FIXTURE_DEBT;
// With one further record given the mismatched adapter.
const EXPECTED_ELIGIBLE = SCOPE_SIZE === 10 ? FIXTURE_ELIGIBLE : FIXTURE_ELIGIBLE - 1;
const NATIVE_TEST_ENTRYPOINT = fs.realpathSync(process.argv[1]);
if (NATIVE_TEST_ENTRYPOINT !== fs.realpathSync(fileURLToPath(import.meta.url))) throw new TypeError('native custody test entrypoint refused');
register('./bounded-native-loader.mjs', import.meta.url);
register('./native-reviewed-candidate-custody.test-loader.mjs', import.meta.url, { data: { entrypoint: NATIVE_TEST_ENTRYPOINT } });

async function provisionReviewedCandidateForTest(t, recordPatch = {}) {
  const sourceRoot = process.env.OPTION_B_CANDIDATE_ROOT;
  assert.ok(sourceRoot, "a reviewed inactive candidate fixture is required");
  const fixture = fs.mkdtempSync(path.join(fs.realpathSync(process.env.TMPDIR || "/tmp"), "reviewed-candidate-custody-"));
  const candidateRoot = path.join(fixture, "runtime");
  fs.cpSync(sourceRoot, candidateRoot, { recursive: true });
  fs.copyFileSync(path.join(path.dirname(sourceRoot), "candidate.json"), path.join(fixture, "candidate.json"));
  const custody = await provisionTestReviewedCandidateCustody(candidateRoot, recordPatch);
  t.after(() => { removeTestReviewedCandidateCustody(); fs.rmSync(fixture, { recursive: true, force: true }); });
  return custody;
}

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

function reconciledHistoricalProjection(catalog, asOf, parentArtifactBytes,
  catalogBytes = fs.readFileSync('public/data/catalog.json')) {
  assert.equal(stableHash(catalog), stableHash(JSON.parse(catalogBytes)), 'exact current catalog target context');
  const parentArtifact = JSON.parse(parentArtifactBytes);
  const parentArtifactHash = createHash("sha256").update(parentArtifactBytes).digest("hex");
  // Targets and child both carry the emitted identity, as on the write path (catalog-rewards-evidence-audit.mjs) and in the real-parent test.
  const targets = buildRewardsEvidenceTargets(catalog).map(target => ({
    ...target, algorithmVersion: REWARDS_EVIDENCE_ALGORITHM_VERSION,
  }));
  const reconciliation = reconcileRewardsEvidenceHistory({
    parentArtifact, parentArtifactBytes, parentArtifactHash, targets, policy: null, asOf, newObservations: [],
    targetContext: targetContextFor(catalogBytes),
  });
  const catalogDebt = catalogDebtForObservations(catalog, reconciliation.observations);
  // The write path labels the reconciled child with the emitted identity, never the parent's.
  const artifact = {
    ...parentArtifact, algorithmVersion: REWARDS_EVIDENCE_ALGORITHM_VERSION, generatedAt: asOf, observations: reconciliation.observations,
    targetContext: reconciliation.targetContext,
    rewardsCatalogHash: stableHash(catalog.REWARDS_CATALOG),
    sourceRegistryHash: stableHash(targets.map(target => ({ cardName: target.cardName, sourcePolicyHash: target.sourcePolicyHash }))),
    observationsHash: stableHash(reconciliation.observations), catalogDebt, catalogDebtHash: stableHash(catalogDebt),
    reconciliationPolicy: reconciliation.reconciliationPolicy,
    predecessorReference: reconciliation.predecessorReference, retainedCatalogDebt: reconciliation.retainedCatalogDebt,
    retainedCatalogDebtHash: reconciliation.retainedCatalogDebtHash, retainedHistory: reconciliation.retainedHistory,
    retainedHistoryHash: reconciliation.retainedHistoryHash, policyDebt: reconciliation.policyDebt,
    policyDebtHash: reconciliation.policyDebtHash, accounting: reconciliation.accounting, dispositions: reconciliation.dispositions,
  };
  return { artifact, parentArtifact, parentArtifactHash, parentArtifactBytes, catalog, asOf,
    catalogBytes, targets, reconciliation };
}

function historicalPredecessorProjection(catalog, asOf, exerciseAncestorRefusals = false) {
  const fixture = historicalV5PromotionFixture();
  assert.equal(fixture.parentBytes.length, 3239448);
  assert.equal(createHash("sha256").update(fixture.parentBytes).digest("hex"),
    "0d2f74651fe7fde260a9b40e7300284bc3ba2402f19e048a5f2e0d5394a2b909");
  assert.equal(createHash("sha256").update(fixture.catalogBytes).digest("hex"),
    "909f86ea519392f423adff9f5826c0ef00a6753aff1f8c863939e70ba7d026e5");
  // A new local retention-only generation supplies its own authenticated historical context.
  // The original v5 bytes stay unchanged; neither synthetic child claims issuer currentness.
  const historicalCatalog = JSON.parse(fixture.catalogBytes);
  const historical = reconciledHistoricalProjection(historicalCatalog, asOf, fixture.parentBytes, fixture.catalogBytes);
  const historicalCapability = validateHistoricalRewardsProjection(historical);
  assert.equal(historicalCapability.operationalAuthorization, false);
  assert.equal(historical.parentArtifact.algorithmVersion, "rewards-semantic-evidence-v5");
  assert.deepEqual(historical.artifact.targetContext, targetContextFor(fixture.catalogBytes));
  assert.deepEqual(historical.artifact.retainedCatalogDebt, historical.parentArtifact.catalogDebt);
  assert.deepEqual(historical.artifact.predecessorReference, {
    schemaVersion: 2, parentArtifactHash: historical.parentArtifactHash, parentByteLength: fixture.parentBytes.length,
  });
  for (const observation of historical.parentArtifact.observations) {
    const retained = historical.artifact.retainedHistory.filter(entry => entry.parentArtifactHash === historical.parentArtifactHash
      && entry.parentObservationHash === stableHash(observation));
    assert.equal(retained.length, 1, "every authentic parent observation is retained exactly once");
    assert.deepEqual(retained[0].observation, observation);
    assert.equal(stableHash(retained[0].observation), stableHash(observation));
  }
  const localRetentionBytes = Buffer.from(JSON.stringify(historical.artifact, null, 2) + "\n");
  const projection = reconciledHistoricalProjection(catalog, asOf, localRetentionBytes);
  const { artifact, parentArtifactHash, catalogBytes, targets } = projection;
  assert.deepEqual(artifact.predecessorReference, {
    schemaVersion: 2, parentArtifactHash: createHash("sha256").update(localRetentionBytes).digest("hex"),
    parentByteLength: localRetentionBytes.length,
  });
  assert.equal(parentArtifactHash, artifact.predecessorReference.parentArtifactHash);
  for (const generation of [historical, projection]) {
    assert.equal(generation.artifact.observations.length, 0, "retention creates no current issuer observations");
    assert.equal(generation.artifact.accounting.currentObservationCount, 0);
    assert.deepEqual(generation.reconciliation.promotionDecisions, [], "retention grants no promotion");
  }
  assert.deepEqual(artifact.retainedHistory, historical.artifact.retainedHistory);
  assert.deepEqual(artifact.policyDebt, historical.artifact.policyDebt);
  assert.deepEqual(artifact.retainedCatalogDebt, historical.artifact.catalogDebt);
  assert.deepEqual(artifact.targetContext, targetContextFor(catalogBytes));
  assert.equal(artifact.rewardsCatalogHash, stableHash(catalog.REWARDS_CATALOG));
  assert.equal(artifact.sourceRegistryHash,
    stableHash(targets.map(target => ({ cardName: target.cardName, sourcePolicyHash: target.sourcePolicyHash }))));
  const capability = validateHistoricalRewardsProjection(projection);
  assert.equal(capability.operationalAuthorization, false);
  assert.deepEqual(fixture.parentBytes, historicalV5PromotionFixture().parentBytes);
  if (exerciseAncestorRefusals) {
    const store = fs.mkdtempSync(path.join(os.tmpdir(), "native-retention-ancestor-refusal-"));
    try {
      const isolated = { ...projection, historyStorePaths: [store] };
      assert.throws(() => validateHistoricalRewardsProjection(isolated), /RECONCILIATION_PREDECESSOR_UNAVAILABLE/);
      fs.writeFileSync(path.join(store, historical.parentArtifactHash + ".json"), "{}\n");
      assert.throws(() => validateHistoricalRewardsProjection(isolated), /RECONCILIATION_PREDECESSOR_CORRUPT/);
    } finally { fs.rmSync(store, { recursive: true, force: true }); }
  }
  return capability;
}

test("local synthetic retention binds historical909 then current341 targets without observations or operational authority", () => {
  const catalogBytes = fs.readFileSync("public/data/catalog.json");
  const capability = historicalPredecessorProjection(JSON.parse(catalogBytes), new Date().toISOString(), true);
  assert.equal(capability.operationalAuthorization, false);
  assert.deepEqual(fs.readFileSync("public/data/catalog.json"), catalogBytes);
});

test("direct authentic v5 projection under current catalog refuses global historical catalog drift", () => {
  const catalogBytes = fs.readFileSync("public/data/catalog.json"), fixture = historicalV5PromotionFixture();
  assert.throws(() => validateHistoricalRewardsProjection(
    reconciledHistoricalProjection(JSON.parse(catalogBytes), new Date().toISOString(), fixture.parentBytes)), error => {
    for (const diagnostic of ["catalogDebt does not enumerate the current candidate and unmatched debt exactly",
      "rewardsCatalogHash does not match the current public catalog",
      "sourceRegistryHash does not match the current governed source policy"]) assert.ok(error.message.includes(diagnostic));
    return true;
  });
  assert.deepEqual(fixture.parentBytes, historicalV5PromotionFixture().parentBytes);
  assert.deepEqual(fs.readFileSync("public/data/catalog.json"), catalogBytes);
});

test("current canonical v6 lineage still refuses dependency drift without modifying evidence or catalog", () => {
  const catalogPath = "public/data/catalog.json", evidencePath = "catalog/evidence/rewards-evidence-observations.json";
  const catalogBytes = fs.readFileSync(catalogPath), parentArtifactBytes = fs.readFileSync(evidencePath);
  assert.equal(JSON.parse(parentArtifactBytes).algorithmVersion, REWARDS_EVIDENCE_ALGORITHM_VERSION);
  const catalog = JSON.parse(catalogBytes);
  assert.throws(() => validateHistoricalRewardsProjection(
    reconciledHistoricalProjection(catalog, new Date().toISOString(), parentArtifactBytes)),
  /RECONCILIATION_EVALUATOR_IDENTITY_CHANGED:dependency:node_modules\/source-map-js,dependency:node_modules\/undici/);
  assert.deepEqual(fs.readFileSync(catalogPath), catalogBytes);
  assert.deepEqual(fs.readFileSync(evidencePath), parentArtifactBytes);
});


test("ordinary processes use the OS-account custody path and reject test-loader substitution", () => {
  const expected = path.join(os.userInfo().homedir, ".config", "catalystcash", "catalog-control-v19-identities", "native-reviewed-candidate.json");
  const custodyUrl = new URL("./native-reviewed-candidate-custody.mjs", import.meta.url).href;
  const compilerUrl = new URL("./rewards-native-record-consumer-compiler.mjs", import.meta.url).href;
  const loaderUrl = new URL("./native-reviewed-candidate-custody.test-loader.mjs", import.meta.url).href;
  const source = `import { reviewedCandidateCustodyRecordPath } from ${JSON.stringify(custodyUrl)}; console.log(reviewedCandidateCustodyRecordPath());`;
  const ordinary = spawnSync(process.execPath, ["--input-type=module", "--eval", source], { encoding: "utf8", env: { ...process.env, HOME: "/tmp/alternate-home", XDG_CONFIG_HOME: "/tmp/alternate-config" } });
  assert.equal(ordinary.status, 0, ordinary.stderr);
  assert.equal(ordinary.stdout.trim(), expected);
  const normalCompiler = spawnSync(process.execPath, ["--input-type=module", "--eval", `import * as compiler from ${JSON.stringify(compilerUrl)}; await compiler.resolveReviewedNativeCandidate();`], { encoding: "utf8" });
  assert.notEqual(normalCompiler.status, 0);
  assert.match(normalCompiler.stderr, /custody|ENOENT/);
  const attemptedLoader = spawnSync(process.execPath, ["--input-type=module", "--eval", `import { register } from "node:module"; register(${JSON.stringify(loaderUrl)}, import.meta.url, { data: { entrypoint: "/tmp/not-an-allowlisted-test.mjs" } }); await import(${JSON.stringify(compilerUrl)}); await import(${JSON.stringify(custodyUrl)});`], { encoding: "utf8" });
  assert.notEqual(attemptedLoader.status, 0);
  assert.match(attemptedLoader.stderr, /native custody test loader entrypoint refused/);
});

test("reviewed candidate custody refuses missing and tuple-substituted records", async t => {
  removeTestReviewedCandidateCustody();
  assert.throws(resolveReviewedCandidateCustody, /ENOENT|unsafe custody directory/);
  const sourceRoot = process.env.OPTION_B_CANDIDATE_ROOT;
  assert.ok(sourceRoot, "a reviewed inactive candidate fixture is required");
  const fixture = fs.mkdtempSync(path.join(fs.realpathSync(process.env.TMPDIR || "/tmp"), "reviewed-candidate-custody-invalid-"));
  const candidateRoot = path.join(fixture, "runtime");
  fs.cpSync(sourceRoot, candidateRoot, { recursive: true });
  fs.copyFileSync(path.join(path.dirname(sourceRoot), "candidate.json"), path.join(fixture, "candidate.json"));
  t.after(() => { removeTestReviewedCandidateCustody(); fs.rmSync(fixture, { recursive: true, force: true }); });
  await provisionTestReviewedCandidateCustody(candidateRoot, { tupleDigest: "0".repeat(64) });
  assert.throws(resolveReviewedCandidateCustody, /review record binding mismatch/);
  const custody = await provisionTestReviewedCandidateCustody(candidateRoot);
  assert.equal(resolveReviewedCandidateCustody().candidateRootHash, custody.candidateRootHash);
});

test('actual admitted bytes and original watcher receipts reach full native verification/compiler; substitution refuses', async t => {
  const c = await campaignFixture(t), now = new Date().toISOString();
  const catalog = JSON.parse(fs.readFileSync('public/data/catalog.json'));
  const targets = new Map(buildRewardsEvidenceTargets(catalog).map(target => [target.cardName, target]));
  const texts = Object.fromEntries(c.pilot.selectedRecords.map(r => [r.recordId, targets.get(r.cardName).claims.map(claim =>
    '<p>' + [...claim.anchorGroups.map(group => group[0]), claim.valueTokens[0]].join(' ') + '</p>').join('')]));
  const f = await createDisposableNativeRewards({ now, historicalInventory: false, selected: c.pilot.selectedRecords.map(r => r.recordId), texts,
    watcherRuntimePackageRootHash: c.runtimeRootHash,
    adapterOverrides: Object.fromEntries(RESTRICTED_IN_SCOPE.map(id => [id, 'disposable-native-adapter-v1'])) }); t.after(() => f.cleanup());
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
    runtimeRootHash: c.runtimeRootHash, releaseBindingHash: config.releaseBindingHash, sources: f.sources, scopedContext: c.scopedContextFor(config) });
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
      if (!gate) { campaign.bindAttempt(attemptId); gate = createRequestAdmissionControl(path.join(f.stateRoot, 'artifacts/inflight', attemptId), { kind: 'SCOPED', campaign, attemptId }); }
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
            scopedContext: c.scopedContextFor(config),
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
  await provisionReviewedCandidateForTest(t);
  const nativeAuthority = await authenticateNativeRewardsAuthority({
    nativeRuntimeRoot: f.runtimeRoot, releaseDirectory: complete.directory, ledger: f.ledger,
    appSnapshotCommit: c.pilot.applicationSnapshotCommit, asOf: now, boundedDispatchIntake: intake,
  });
  const capability = nativeAuthority.capability;
  const compiled = nativeAuthority;
  // One dispatch per selected record, plus the one recovered revalidation.
  assert.equal(compiled.receipt.boundedDispatchProvenance.requestCount + recoveredRevalidationStarts, SCOPE_SIZE + 1);
  const compiledBridgeHash = compiled.receipt.nativeRecordProofBridge.bundleCanonicalHash;
  const originalOutcome = structuredClone(compiled.outcomes[0]);
  compiled.receipt.nativeRecordProofBridge.bundleCanonicalHash = "0".repeat(64);
  compiled.outcomes[0].reasonCodes.push("CALLER_MUTATION");
  const resolvedNative = resolveCompiledNativeRecordBindings(capability, now);
  assert.equal(resolvedNative.receipt.nativeRecordProofBridge.bundleCanonicalHash, compiledBridgeHash);
  const recompiled = await compileAuthenticatedNativeRewardsConsumerReceipt({ capability, asOf: now });
  assert.deepEqual(recompiled.outcomes[0], originalOutcome);
  const historicalProjection = historicalPredecessorProjection(catalog, now);
  const joined = await prepareAuthenticatedRewardsConsumerEvidence({
    historicalProjection, nativeCapability: capability, asOf: now,
  });
  assert.equal(joined.operationalAuthorization, false);
  const resolvedJoined = resolveAuthenticatedRewardsConsumerEvidence(joined, now);
  assert.equal(resolvedJoined.operationalAuthorization, false);
  assert.equal(resolvedJoined.nativeBridgeHash, compiled.nativeBridgeHash);
  assert.equal(resolvedJoined.compilerOutcomes.length, SCOPE_SIZE);
  assert.deepEqual(genericDebt.map(id => f.ledger.getEvent(id)), debtBefore);
  assert.ok(genericDebt.every(id => { const e = f.ledger.getEvent(id); return e.status === "PENDING" && e.observationHash === null; }));
  assert.equal(resolvedJoined.compilerOutcomes.filter(row => row.runtimeBindingPrepared).length, FIXTURE_ELIGIBLE);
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
    && row.surfaceId === "REWARDS_CATALOG").length, FIXTURE_ELIGIBLE);
  assert.equal(joinedEvidence.rows.filter(row => row.recordId.includes("costco-anywhere-visa")
    && row.state === "VERIFIED").length, 0);
  assert.equal(joinedEvidence.rows.filter(row => ["rewards-card:l-l-bean-mastercard", "rewards-card:t-mobile-visa"].includes(row.recordId)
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
  // Canonical base64 validation must handle this complete ten-record bridge, which is large enough to span
  // several and holds that coverage on the same candidate. The two-record bridge is smaller, and the noncanonical
  // refusal below still runs against its largest artifact.
  if (SCOPE_SIZE === 10) assert.ok(largestArtifact.byteLength > 0x8000);
  else assert.ok(largestArtifact.byteLength > 0);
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
  assert.deepEqual(rewards.getRewardsCatalogMetadata().coverage, { eligible: FIXTURE_ELIGIBLE, unavailable: 341 - FIXTURE_ELIGIBLE, denominator: 341 });
  // A selected record outside the fixture's named debt (BECU in the ten-record scope; the first such record otherwise).
  const eligibleCardName = (c.pilot.selectedRecords.find((record) => record.cardName === "BECU Cash Back Credit Card")
    ?? c.pilot.selectedRecords.find((record) => !RESTRICTED_IN_SCOPE.includes(record.recordId) && !COSTCO_HELD_IN_SCOPE.includes(record.recordId))).cardName;
  const eligibleEvidence = rewards.getHomeRewardRuleEvidence(eligibleCardName, new Date(now));
  assert.equal(eligibleEvidence.eligible, true, JSON.stringify(eligibleEvidence));
  assert.equal(rewards.getHomeRewardRuleEvidence("Costco Anywhere Visa Card by Citi").eligible, false);
  for (const restricted of ["L.L.Bean Mastercard", "T-Mobile Visa"]) {
    assert.equal(rewards.getHomeRewardRuleEvidence(restricted, new Date(now)).eligible, false, restricted);
  }
  assert.ok(storage.get(ota.OTA_VERIFIED_CATALOG_ENVELOPE_KEY));
  admission.resetRewardsRecords(); rewards.resetRewardsCatalogToBundled(); ota.__resetAppliedReleaseDigestForTests();
  assert.equal(await ota.injectCachedOTA({ pinnedKeys, subtle: webcrypto.subtle }), true);
  assert.deepEqual(rewards.getRewardsCatalogMetadata().coverage, { eligible: FIXTURE_ELIGIBLE, unavailable: 341 - FIXTURE_ELIGIBLE, denominator: 341 });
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
    .receipt.boundedDispatchProvenance.requestCount, SCOPE_SIZE);
  assert.equal(complete.verified.receiptProof.rawEvidenceNumerator, SCOPE_SIZE);
  assert.equal(compiled.receipt.boundedDispatchProvenance.requestCount, SCOPE_SIZE);
  assert.equal(verifyBoundedNativeCohort(complete.bindings, compiled.receipt.boundedDispatchProvenance).recordCount, SCOPE_SIZE);
  assert.throws(() => verifyBoundedNativeCohort(complete.bindings.slice(1), compiled.receipt.boundedDispatchProvenance), /exactly one approved scope/);
  assert.throws(() => verifyBoundedNativeCohort([...complete.bindings, structuredClone(complete.bindings[0])],
    compiled.receipt.boundedDispatchProvenance), /exactly one approved scope/);
  const crossRecord = structuredClone(complete.bindings); crossRecord[0].recordId = 'rewards-card:unselected-record';
  assert.throws(() => verifyBoundedNativeCohort(crossRecord, compiled.receipt.boundedDispatchProvenance), /exact manifest/);
  assert.equal(Object.keys(compiled.receipt.rows).length, FIXTURE_ELIGIBLE);
  assert.equal(compiled.outcomes.length, SCOPE_SIZE);
  assert.equal(compiled.outcomes.filter(r => r.runtimeBindingPrepared).length, FIXTURE_ELIGIBLE);
  assert.deepEqual(compiled.accounting, {
    recordDenominator: 341, selectedRecordCount: SCOPE_SIZE, eligibleRecordCount: FIXTURE_ELIGIBLE,
    selectedDebtRecordCount: FIXTURE_DEBT, unavailableRecordCount: 341 - FIXTURE_ELIGIBLE,
  });
  // C8: the two deliberate fixture adapter mismatches remain debt despite valid native capture.
  assert.deepEqual(compiled.outcomes.filter(r => r.reasonCodes.includes("NATIVE_TO_APP_RECORD_CONTRACT_MISMATCH")).map(r => r.recordId).sort(),
    RESTRICTED_IN_SCOPE);
  assert.deepEqual(compiled.outcomes.filter(r => r.reasonCodes.includes("POLICY_DEBT_COSTCO_PARSER_BINDING_UNRESOLVED")).map(r => r.recordId),
    COSTCO_HELD_IN_SCOPE);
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
    historicalInventory: false,
    now, snapshot: pilot.applicationSnapshotCommit, selected: pilot.selectedRecords.map(record => record.recordId), texts,
    watcherRuntimePackageRootHash: c.runtimeRootHash,
    adapterOverrides: Object.fromEntries(RESTRICTED_IN_SCOPE.map(id => [id, 'disposable-native-adapter-v1'])),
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
    runtimeRootHash: c.runtimeRootHash, releaseBindingHash: config.releaseBindingHash, sources: f.sources, scopedContext: c.scopedContextFor(config) });
  const { createRequestAdmissionControl } = await native("lib/request-admission.mjs");
  const watcher = await native("run.mjs");
  let gate;
  const complete = await completeDisposableNativeRelease(f, {
    now, snapshot: pilot.applicationSnapshotCommit,
    executeCapture: async ({ source, sourceRegistryHash, attemptId, phase, retrievedAt }) => {
      if (!gate) { campaign.bindAttempt(attemptId); gate = createRequestAdmissionControl(path.join(f.stateRoot, "artifacts/inflight", attemptId), { kind: "SCOPED", campaign, attemptId }); }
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
  assert.equal(compiled.outcomes.length, SCOPE_SIZE);
  assert.equal(compiled.receipt.boundedDispatchProvenance.requestCount, SCOPE_SIZE);
  assert.equal(compiled.outcomes.filter(outcome => outcome.runtimeBindingPrepared).length, FIXTURE_ELIGIBLE - 1);
  assert.deepEqual(compiled.accounting, {
    recordDenominator: 341, selectedRecordCount: SCOPE_SIZE, eligibleRecordCount: FIXTURE_ELIGIBLE - 1,
    selectedDebtRecordCount: FIXTURE_DEBT + 1, unavailableRecordCount: 341 - (FIXTURE_ELIGIBLE - 1),
  });
  assert.deepEqual(compiled.outcomes.filter(outcome => outcome.reasonCodes.includes("NATIVE_TO_APP_RECORD_CONTRACT_MISMATCH"))
    .map(outcome => outcome.recordId).sort(), RESTRICTED_IN_SCOPE);
});

test("native-valid adapter mismatch propagates through joined evidence into a local OTA debt", async t => {
  const now = new Date().toISOString();
  const c = await campaignFixture(t);
  const catalog = JSON.parse(fs.readFileSync("public/data/catalog.json"));
  const targets = new Map(buildRewardsEvidenceTargets(catalog).map(target => [target.cardName, target]));
  const mismatches = RESTRICTED_IN_SCOPE.length
    ? c.pilot.selectedRecords.filter(record => RESTRICTED_IN_SCOPE.includes(record.recordId))
    : [c.pilot.selectedRecords.find(record => !record.recordId.includes("costco-anywhere-visa"))];
  const mismatched = mismatches[0];
  const texts = Object.fromEntries(c.pilot.selectedRecords.map(record => [record.recordId,
    targets.get(record.cardName).claims.map(claim => "<p>" + [
      ...claim.anchorGroups.map(group => group[0]), claim.valueTokens[0],
    ].join(" ") + "</p>").join(""),
  ]));
  const f = await createDisposableNativeRewards({
    historicalInventory: false,
    now, snapshot: c.pilot.applicationSnapshotCommit, selected: c.pilot.selectedRecords.map(record => record.recordId),
    texts, watcherRuntimePackageRootHash: c.runtimeRootHash,
    adapterOverrides: Object.fromEntries(mismatches.map(record => [record.recordId, "disposable-native-adapter-v1"])),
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
    runtimeRootHash: c.runtimeRootHash, releaseBindingHash: config.releaseBindingHash, sources: f.sources, scopedContext: c.scopedContextFor(config) });
  const { createRequestAdmissionControl } = await native("lib/request-admission.mjs");
  const watcher = await native("run.mjs");
  let gate;
  const complete = await completeDisposableNativeRelease(f, {
    now, snapshot: c.pilot.applicationSnapshotCommit,
    executeCapture: async ({ source, sourceRegistryHash, attemptId, phase, retrievedAt }) => {
      if (!gate) { campaign.bindAttempt(attemptId); gate = createRequestAdmissionControl(path.join(f.stateRoot, "artifacts/inflight", attemptId), { kind: "SCOPED", campaign, attemptId }); }
      return gate.source(source.sourceId, async () => {
        const raw = await watcher.collectDocuments(source, null, null);
        const documents = watcher.bindTransportProvenance({ documents: raw.map(document => ({ ...document, phase, retrievedAt })), source,
          sourceRegistryHash, attemptId, phase, provenanceContext: f.transport.context, stateRoot: f.stateRoot });
        assert.ok(documents.every(document => document.transportProvenance?.available));
        return watcher.captureDocuments(attemptId, source.sourceId, documents, f.stateRoot).captures;
      });
    },
  });
  const authorityInput = {
    nativeRuntimeRoot: f.runtimeRoot, releaseDirectory: complete.directory, ledger: f.ledger,
    appSnapshotCommit: c.pilot.applicationSnapshotCommit, asOf: now,
    boundedDispatchIntake: { bindings: campaign.bindings, pilot: c.pilot, ledgerPath: c.ledgerPath },
  };
  const malformedAuthorityInput = {
    ...authorityInput,
    boundedDispatchIntake: {
      ...authorityInput.boundedDispatchIntake,
      bindings: authorityInput.boundedDispatchIntake.bindings.map((entry, index) => index === 0
        ? { ...entry, binding: { ...entry.binding, manifestDigest: "0".repeat(64) } } : entry),
    },
  };
  await assert.rejects(authenticateNativeRewardsAuthority(malformedAuthorityInput), /signature|mismatch|substitution/);
  const { boundedDispatchIntake: _boundedDispatchIntake, ...generalAuthorityInput } = authorityInput;
  const generalPreparation = await authenticateNativeRewardsAuthority(generalAuthorityInput);
  assert.equal(generalPreparation.capability.manifestDigest, null);
  assert.equal(generalPreparation.capability.operationalAuthorization, false);
  for (const malformedSuppliedIntake of [undefined, null, false, 0, ""]) {
    await assert.rejects(
      authenticateNativeRewardsAuthority({ ...generalAuthorityInput, boundedDispatchIntake: malformedSuppliedIntake }),
      /bounded dispatch intake: complete native association required/,
    );
  }
  await provisionReviewedCandidateForTest(t, { manifestDigest: "0".repeat(64) });
  const manifestMismatchedAuthority = await authenticateNativeRewardsAuthority(authorityInput);
  await provisionReviewedCandidateForTest(t, { appSnapshotCommit: "f".repeat(40) });
  const snapshotMismatchedAuthority = await authenticateNativeRewardsAuthority(authorityInput);
  let reviewedCandidate = await provisionReviewedCandidateForTest(t);
  let reviewedCandidateRoot = reviewedCandidate.candidateRoot;
  const nativeAuthority = await authenticateNativeRewardsAuthority(authorityInput);
  const mismatchOutcome = nativeAuthority.outcomes.find(outcome => outcome.recordId === mismatched.recordId);
  assert.deepEqual(mismatchOutcome, {
    cardName: mismatched.cardName, recordId: mismatched.recordId, runtimeBindingPrepared: false,
    reasonCodes: ["NATIVE_TO_APP_RECORD_CONTRACT_MISMATCH"],
  });
  assert.equal(nativeAuthority.accounting.eligibleRecordCount, EXPECTED_ELIGIBLE);
  assert.equal(nativeAuthority.accounting.selectedDebtRecordCount, SCOPE_SIZE - EXPECTED_ELIGIBLE);
  const joined = await prepareAuthenticatedRewardsConsumerEvidence({
    historicalProjection: historicalPredecessorProjection(catalog, now), nativeCapability: nativeAuthority.capability, asOf: now,
  });
  assert.equal(joined.operationalAuthorization, false);
  assert.equal(resolveAuthenticatedRewardsConsumerEvidence(joined, now).operationalAuthorization, false);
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
  assert.equal(availability.recordStates.length, 341);
  for (const id of ["rotating:chase-freedom:2026-Q4", "rotating:chase-freedom-flex:2026-Q4"]) {
    assert.equal(availability.recordStates.find(state => state.recordId === id).status, "UNAVAILABLE");
  }
  // The old manifest authenticates only this selected dispatch scope; it cannot admit a341 bootstrap.
  const currentAppPlan = await buildCatalogRecordWatchPlan({ generatedAt: now });
  assert.equal(currentAppPlan.records.filter(row => ["REWARDS_CATALOG", "ROTATING_CATEGORIES"].includes(row.surfaceId)).length, 341);
  assert.throws(() => buildPilotBootstrapRecordRelease({ appPlan: currentAppPlan, manifest: c.pilot,
    appSnapshotCommit: c.pilot.applicationSnapshotCommit, generatedAt: now, hashJson: sha256Canonical,
    reconciliationVersion: "catalog-record-denominator-reconciliation-v1" }),
    error => error.code === "PILOT_RECORD_DENOMINATOR_DRIFTED");
  const debtState = availability.recordStates.find(state => state.recordId === mismatched.recordId);
  assert.deepEqual({ status: debtState.status, unavailableReasonCodes: debtState.unavailableReasonCodes }, {
    status: "UNAVAILABLE", unavailableReasonCodes: ["NATIVE_TO_APP_RECORD_CONTRACT_MISMATCH"],
  });
  const pair = await webcrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const privateKeyPkcs8 = Buffer.from(await webcrypto.subtle.exportKey("pkcs8", pair.privateKey)).toString("base64url");
  const pinnedKeys = { [ACTIVE_CATALOG_SIGNING_KEY_ID]: Buffer.from(await webcrypto.subtle.exportKey("spki", pair.publicKey)).toString("base64url") };
  const unsignedEnvelope = {
    schemaVersion: 2, version: "native-app-contract-debt.1", generatedAt: now, reviewedAt: now,
    REWARDS_CATALOG: structuredClone(catalog.REWARDS_CATALOG), REWARDS_EVIDENCE: receipt, RECORD_CURRENTNESS: currentness,
  };
  const compilerPair = await webcrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const compilerDeliveryInput = {
    authority: nativeAuthority.authority, envelope: unsignedEnvelope, authorityId: "test-compiler-authority", authorityEpoch: 1,
    compilerKeyId: "test-compiler-key", destination: "isolated-pilot", occurrence: "daily:2026-09-18", sequence: 1,
    baseline: trustedBaseline, asOf: now, expiresAt: new Date(Date.parse(now) + 300_000).toISOString(),
    privateKeyPkcs8Base64Url: Buffer.from(await webcrypto.subtle.exportKey("pkcs8", compilerPair.privateKey)).toString("base64url"), subtle: webcrypto.subtle,
  };
  await provisionReviewedCandidateForTest(t, { manifestDigest: "0".repeat(64) });
  await assert.rejects(createNativeCompilerDelivery({ ...compilerDeliveryInput, authority: manifestMismatchedAuthority.authority }), /native reviewed candidate custody: review record binding mismatch/);
  await provisionReviewedCandidateForTest(t, { appSnapshotCommit: "f".repeat(40) });
  await assert.rejects(createNativeCompilerDelivery({ ...compilerDeliveryInput, authority: snapshotMismatchedAuthority.authority }), /native reviewed candidate custody: review record binding mismatch/);
  reviewedCandidate = await provisionReviewedCandidateForTest(t);
  reviewedCandidateRoot = reviewedCandidate.candidateRoot;
  assert.ok(reviewedCandidateRoot, "an internally selected reviewed candidate is required for compiler delivery");
  const callerCandidateFixture = fs.mkdtempSync(path.join(fs.realpathSync(process.env.TMPDIR || "/tmp"), "caller-selected-candidate-"));
  const callerCandidateRoot = path.join(callerCandidateFixture, "runtime");
  fs.cpSync(reviewedCandidateRoot, callerCandidateRoot, { recursive: true });
  fs.copyFileSync(path.join(path.dirname(reviewedCandidateRoot), "candidate.json"), path.join(callerCandidateFixture, "candidate.json"));
  fs.chmodSync(path.join(callerCandidateRoot, "lib/a6-pilot-allocation.mjs"), 0o644);
  fs.appendFileSync(path.join(callerCandidateRoot, "lib/a6-pilot-allocation.mjs"), "\n// caller-selected candidate mutation\n");
  t.after(() => fs.rmSync(callerCandidateFixture, { recursive: true, force: true }));
  const callerOverride = await createNativeCompilerDelivery({ ...compilerDeliveryInput, reviewedCandidateRoot: callerCandidateRoot });
  assert.equal(callerOverride.attestation.runtimeRootHash, reviewedCandidate.candidateRootHash);
  const forgedCurrentnessEnvelope = structuredClone(unsignedEnvelope);
  const forgedAvailability = forgedCurrentnessEnvelope.RECORD_CURRENTNESS.sections.find((section) => section.payloadKey === "REWARDS_CATALOG").recordAvailability;
  const forgedState = forgedAvailability.recordStates.find((state) => state.status === "ELIGIBLE");
  forgedState.status = "UNAVAILABLE";
  await assert.rejects(createNativeCompilerDelivery({ ...compilerDeliveryInput, envelope: forgedCurrentnessEnvelope }), /a6_compiler_delivery_outcome_projection_mismatch/);
  const delivery = await createNativeCompilerDelivery({ ...compilerDeliveryInput });
  assert.equal(delivery.attestation.type, "a6-compiler-delivery-attestation-v2");
  assert.equal(delivery.attestation.recordDenominator, 341);
  assert.equal(delivery.attestation.unavailableRecordCount, 341 - EXPECTED_ELIGIBLE);
  assert.equal(delivery.attestation.selectedRecordCount, SCOPE_SIZE);
  assert.equal(delivery.attestation.eligibleRecordCount, EXPECTED_ELIGIBLE);
  assert.equal(delivery.attestation.selectedDebtRecordCount, SCOPE_SIZE - EXPECTED_ELIGIBLE);
  assert.equal(delivery.outcomes.length, SCOPE_SIZE);
  assert.equal(await compilerAttestationHash(delivery.outcomes, { subtle: webcrypto.subtle }), delivery.attestation.outcomesHash);
  fs.chmodSync(path.join(reviewedCandidateRoot, "lib/a6-pilot-allocation.mjs"), 0o644);
  fs.appendFileSync(path.join(reviewedCandidateRoot, "lib/a6-pilot-allocation.mjs"), "\n// post-review custody drift\n");
  await assert.rejects(createNativeCompilerDelivery({ ...compilerDeliveryInput }), /runtime package file differs from its immutable manifest|candidate integrity or inactive metadata mismatch|reviewed executable runtime input mismatch/);
  const compilerPublicKeySpkiBase64Url = Buffer.from(await webcrypto.subtle.exportKey("spki", compilerPair.publicKey)).toString("base64url");
  const database = new DatabaseSync(":memory:");
  t.after(() => database.close());
  for (const name of ["0032_a6_authority_controls.sql", "0033_a6_compiler_deliveries.sql", "0034_a6_active_authority.sql"]) {
    database.exec(fs.readFileSync(new URL("../worker/migrations/" + name, import.meta.url), "utf8"));
  }
  database.prepare("INSERT INTO a6_authority_issuances (lifecycle_id, authority_epoch, authority_id, unsigned_authority_hash, signed_authority_json) VALUES (?, ?, ?, ?, ?)")
    .run("disposable-local-341", 1, "test-compiler-authority", "a".repeat(64),
      JSON.stringify({ authorityId: "test-compiler-authority", authorityEpoch: 1, scope: SCOPE_NAME,
        validUntil: delivery.attestation.expiresAt }));
  assert.deepEqual({ ...database.prepare("SELECT authority_epoch, valid_until, active FROM a6_active_authorities WHERE authority_id = ?")
    .get("test-compiler-authority") }, { authority_epoch: 1, valid_until: delivery.attestation.expiresAt, active: 1 });
  const d1 = { prepare(sql) {
    let values = [];
    const statement = {
      bind(...next) { values = next; return statement; },
      async first() { return database.prepare(sql).get(...values) || null; },
      async run() { return { meta: { changes: Number(database.prepare(sql).run(...values).changes) } }; },
    };
    return statement;
  } };
  const limiterDatabase = new DatabaseSync(":memory:");
  t.after(() => limiterDatabase.close());
  const limiter = new RateLimiter({ storage: { sql: { exec(sql, ...values) {
    const statement = limiterDatabase.prepare(sql);
    if (statement.columns().length) return statement.all(...values);
    statement.run(...values);
    return [];
  } } } });
  const compilerDeliveryToken = "d".repeat(48);
  const compilerEnv = {
    DB: d1, CATALOG_A6_COMPILER_DELIVERY_TOKEN: compilerDeliveryToken,
    CATALOG_A6_COMPILER_ATTESTATION_PUBLIC_KEY_SPKI_B64URL: compilerPublicKeySpkiBase64Url,
    CATALOG_A6_COMPILER_KEY_ID: "test-compiler-key", CATALOG_A6_COMPILER_DESTINATION: "isolated-pilot",
    CATALOG_A6_COMPILER_AUTHORITY_ID: "test-compiler-authority", CATALOG_A6_COMPILER_AUTHORITY_EPOCH: "1",
    CATALOG_CONTROL_APP_SNAPSHOT_COMMIT: c.pilot.applicationSnapshotCommit,
    CATALOG_A6_COMPILER_RUNTIME_ROOT_HASH: delivery.attestation.runtimeRootHash,
    CATALOG_A6_COMPILER_BASELINE_HASH: delivery.attestation.baselineHash,
    CATALOG_A6_COMPILER_TRUSTED_BASELINE_JSON: JSON.stringify(trustedBaseline),
    CATALOG_A6_COMPILER_NATIVE_RELEASE_ID: delivery.attestation.nativeReleaseId,
    CATALOG_SIGNING_P256_PRIVATE_KEY_PKCS8_B64URL: privateKeyPkcs8, CATALOG_SIGNING_KEY_ID: ACTIVE_CATALOG_SIGNING_KEY_ID,
    RATE_LIMITER: { idFromName: name => name, get: () => ({ fetch: request => limiter.fetch(new Request(request)) }) },
  };
  assert.ok(Buffer.byteLength(JSON.stringify(delivery)) <= 8 * 1024 * 1024);
  const workerFailures = [];
  const protectedResponse = await handleCatalogControlCompilerDeliveryRoute({
    request: new Request("https://test/api/admin/catalog-control/a6-compiler-delivery", { method: "POST", headers: { Authorization: "Bearer " + compilerDeliveryToken, "Content-Type": "application/json" }, body: JSON.stringify(delivery) }),
    url: new URL("https://test/api/admin/catalog-control/a6-compiler-delivery"), env: compilerEnv, dependencies: { now: new Date(now) },
    workerLog: (_env, _level, _scope, _message, details) => workerFailures.push(String(details?.error?.message || "unknown")),
  });
  const { applyCachedIsolatedPilotDelivery, applyIsolatedPilotDelivery, validateIsolatedPilotDelivery } = await import("../src/modules/ota/a6IsolatedPilotDelivery.js");
  assert.equal(protectedResponse.status, 201, workerFailures.join(","));
  const protectedDelivery = await protectedResponse.json();
  assert.equal(protectedDelivery.attestation.outcomesHash, delivery.attestation.outcomesHash);
  const compilerAttestation = { publicKeySpkiBase64Url: compilerPublicKeySpkiBase64Url, binding: {
    compilerKeyId: delivery.attestation.compilerKeyId, authorityId: delivery.attestation.authorityId, authorityEpoch: delivery.attestation.authorityEpoch,
    appSnapshotCommit: delivery.attestation.appSnapshotCommit, runtimeRootHash: delivery.attestation.runtimeRootHash, baselineHash: delivery.attestation.baselineHash,
    nativeReleaseId: delivery.attestation.nativeReleaseId, destination: delivery.attestation.destination,
  } };
  assert.equal((await validateIsolatedPilotDelivery(protectedDelivery, { compilerAttestation, pinnedKeys, subtle: webcrypto.subtle, now: new Date(now) })).valid, true);
  assert.equal((await validateIsolatedPilotDelivery({ ...protectedDelivery, envelope: { ...protectedDelivery.envelope, version: "tampered" } }, { compilerAttestation, pinnedKeys, subtle: webcrypto.subtle, now: new Date(now) })).valid, false);
  assert.equal((await validateIsolatedPilotDelivery(protectedDelivery, { compilerAttestation, pinnedKeys, subtle: webcrypto.subtle, now: new Date(delivery.attestation.expiresAt) })).valid, false);
  const envelope = protectedDelivery.envelope;
  const priorStorage = globalThis.localStorage, storage = new Map();
  globalThis.localStorage = { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, String(value)), removeItem: key => storage.delete(key), clear: () => storage.clear() };
  t.after(() => { globalThis.localStorage = priorStorage; });
  const ota = await import("../src/modules/ota.js");
  const rewards = await import("../src/modules/rewardsCatalog.js");
  const admission = await import("../src/modules/ota/rewardsRecordAdmission.js");
  admission.resetRewardsRecords(); rewards.resetRewardsCatalogToBundled(); ota.__resetAppliedReleaseDigestForTests();
  assert.equal((await ota.validateSignedOtaCatalogEnvelope(envelope, { pinnedKeys, subtle: webcrypto.subtle })).valid, true);
  const applied = await applyIsolatedPilotDelivery(protectedDelivery, { compilerAttestation, pinnedKeys, subtle: webcrypto.subtle, storage: globalThis.localStorage, now: new Date(now) });
  assert.equal(applied.accepted, true, JSON.stringify(applied));
  assert.equal(rewards.getHomeRewardRuleEvidence(mismatched.cardName).eligible, false);
  assert.ok(availability.recordStates.some(state => state.status === "ELIGIBLE"
    && state.cardName !== mismatched.cardName));
  assert.ok(rewards.getRewardsCatalogMetadata().coverage.eligible > 0);
  admission.resetRewardsRecords(); rewards.resetRewardsCatalogToBundled(); ota.__resetAppliedReleaseDigestForTests();
  assert.equal((await applyCachedIsolatedPilotDelivery({ compilerAttestation, pinnedKeys, subtle: webcrypto.subtle, storage: globalThis.localStorage, now: new Date(now) })).accepted, true);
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
