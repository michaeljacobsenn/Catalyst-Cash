// Explicit offline TEST control: authentic historical CASH catalog, current compiler,
// unchanged retained ancestor and a locally reconciled no-promotions child. Never live freshness.
import assert from "node:assert/strict";
import fs from "node:fs";
import crypto from "node:crypto";
import path from "node:path";
import { registerHooks } from "node:module";
import { pathToFileURL } from "node:url";
const ROOT = process.cwd();
const AT = "2026-10-08T12:00:00.000Z";
const SNAPSHOT = "6607330903d6a13172f024b9c270246895705109";
const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const ARTIFACT = "catalog/evidence/rewards-evidence-observations.json";
const parentDigest = "0d2f74651fe7fde260a9b40e7300284bc3ba2402f19e048a5f2e0d5394a2b909";
const catalogDigest = "909f86ea519392f423adff9f5826c0ef00a6753aff1f8c863939e70ba7d026e5";

if (process.argv[2] === "prepare") {
  const { buildRewardsEvidenceTargets, stableHash, validateRewardsEvidenceArtifact } = await import("../catalog-rewards-evidence-audit.mjs");
  const { REWARDS_EVIDENCE_ALGORITHM_VERSION } = await import("../catalog-rewards-evidence-security.mjs");
  const { reconcileRewardsEvidenceHistory } = await import("../rewards-evidence-reconciliation.mjs");
  const { targetContextFor } = await import("../rewards-evidence-target-context.mjs");
  const { importRewardsEvidenceHistory, putRewardsEvidenceHistoryGeneration } = await import("../rewards-evidence-history-store.mjs");
  const { buildCurrentRewardsEvidenceReceipt, renderRewardsEvidenceReceipt } = await import("../generate-rewards-evidence-receipt.mjs");
  const parentBytes = fs.readFileSync(ARTIFACT), catalogBytes = fs.readFileSync("public/data/catalog.json");
  assert.equal(hash(parentBytes), parentDigest); assert.equal(hash(catalogBytes), catalogDigest);
  const parent = JSON.parse(parentBytes), catalog = JSON.parse(catalogBytes);
  const witness = path.join(ROOT, "historical-input-witness"); fs.mkdirSync(witness, { mode: 0o700 });
  const originalReceipt = fs.readFileSync("src/modules/rewardsEvidenceReceipt.js");
  fs.writeFileSync(path.join(witness, "v5-artifact.json"), parentBytes, { flag: "wx", mode: 0o600 });
  fs.writeFileSync(path.join(witness, "v5-receipt.js"), originalReceipt, { flag: "wx", mode: 0o600 });
  const historyStore = path.join(ROOT, "catalog/evidence/history");
  putRewardsEvidenceHistoryGeneration(historyStore, parentBytes);
  importRewardsEvidenceHistory({ artifactBytes: parentBytes, storePath: historyStore });
  const targets = buildRewardsEvidenceTargets(catalog).map(row => ({ ...row, algorithmVersion: REWARDS_EVIDENCE_ALGORITHM_VERSION }));
  const reconciled = reconcileRewardsEvidenceHistory({ parentArtifact: parent, parentArtifactBytes: parentBytes,
    parentArtifactHash: parentDigest, targets, policy: null, asOf: AT, newObservations: [],
    targetContext: targetContextFor(catalogBytes) });
  assert.equal(reconciled.observations.length, 0); assert.equal(reconciled.promotionDecisions.length, 0);
  const catalogDebt = targets.filter(target => target.cohort !== "PROMOTED_VERIFIED").map(target => ({
    cardName: target.cardName, cohort: target.cohort, sourceOrigin: target.sourceOrigin, candidateSource: target.sourceUrl,
    exactRawName: target.exactRawName, bonusId: target.bonusId, urlPolicyStatus: target.urlPolicyStatus,
    semanticStatus: target.cohort === "EXACT_NAME_CANDIDATE_DEBT" ? "NOT_OBSERVED" : "NO_EXACT_RAW_NAME_SOURCE",
    proposal: { category: "WATCHER_MISS", owner: "catalog-daily-investigator", workflowPhase: "RESEARCH", autoPromotion: false },
    promotionPolicy: "Candidate evidence never mutates or promotes a catalog row automatically",
  }));
  const artifact = { ...parent, algorithmVersion: REWARDS_EVIDENCE_ALGORITHM_VERSION, generatedAt: AT,
    observations: reconciled.observations, targetContext: reconciled.targetContext,
    rewardsCatalogHash: stableHash(catalog.REWARDS_CATALOG),
    sourceRegistryHash: stableHash(targets.map(row => ({ cardName: row.cardName, sourcePolicyHash: row.sourcePolicyHash }))),
    observationsHash: stableHash(reconciled.observations), catalogDebt, catalogDebtHash: stableHash(catalogDebt),
    reconciliationPolicy: reconciled.reconciliationPolicy, predecessorReference: reconciled.predecessorReference,
    retainedCatalogDebt: reconciled.retainedCatalogDebt, retainedCatalogDebtHash: reconciled.retainedCatalogDebtHash,
    retainedHistory: reconciled.retainedHistory, retainedHistoryHash: reconciled.retainedHistoryHash,
    policyDebt: reconciled.policyDebt, policyDebtHash: reconciled.policyDebtHash,
    accounting: reconciled.accounting, dispositions: reconciled.dispositions };
  const validation = validateRewardsEvidenceArtifact(artifact, catalog, {
    now: new Date(AT), enforcePromotedGate: false, historyStorePaths: [historyStore] });
  assert.deepEqual(validation.structuralErrors, []);
  fs.writeFileSync(ARTIFACT, JSON.stringify(artifact, null, 2) + "\n");
  const receipt = buildCurrentRewardsEvidenceReceipt({ now: new Date(AT) });
  assert.deepEqual(Object.keys(receipt.rows), []);
  fs.writeFileSync("src/modules/rewardsEvidenceReceipt.js", renderRewardsEvidenceReceipt(receipt));
  assert.equal(hash(fs.readFileSync(path.join(witness, "v5-artifact.json"))), parentDigest);
  assert.equal(hash(fs.readFileSync(path.join(witness, "v5-receipt.js"))), hash(originalReceipt));
  console.log(JSON.stringify({ observations: 0, promotions: 0, currentReceiptRows: 0, parentDigest,
    originalReceiptDigest: hash(originalReceipt), catalogDigest, retentionOnly: true }));
} else if (process.argv[2] === "compile") {
  const compilerUrl = pathToFileURL(path.join(ROOT, "scripts/rewards-native-record-consumer-compiler.mjs")).href;
  const seamUrl = new URL("./historical-native-cash-plan-seam.mjs", import.meta.url).href;
  let seamResolutions = 0;
  const hooks = registerHooks({ resolve(specifier, context, nextResolve) {
    if (context.parentURL === compilerUrl && specifier === "./catalog-record-watch-plan.mjs") {
      seamResolutions += 1; assert.equal(seamResolutions, 1);
      return { url: seamUrl, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  } });
  const { buildCatalogRecordWatchPlan } = await import("../catalog-record-watch-plan.mjs");
  const { pilotCohortFromManifest, projectPilotRecordWatchPlan } = await import("../freshness-pilot-plan-projection.mjs");
  const { createDisposableNativeRewards, publishDisposableFullAttempt, disposableAnchorAssemblyInputs,
    disposableRecordJudgeSigner } = await import("../test-helpers/disposable-native-rewards.mjs");
  const { assemblePilotAnchorFromPublishedAttempt } = await import("../freshness-pilot-anchor-build.mjs");
  const { validatePilotProofSpec } = await import("../freshness-pilot-proof-spec.mjs");
  // Preserve the actual builder's historical-input refusal; this is compiler UNIT coverage.
  await assert.rejects(() => buildCatalogRecordWatchPlan({ generatedAt: AT }), /record evidence contract is invalid/);
  const { historicalApplicationPlan, compilerPlanCalls } = await import("./historical-native-cash-plan-seam.mjs");
  const appPlan = historicalApplicationPlan();
  const { intakeAuthenticatedNativeRewardsRelease, compileAuthenticatedNativeRewardsConsumerReceipt } = await import(compilerUrl);
  const manifest = JSON.parse(fs.readFileSync("catalog/option-b-pilot-manifest.json"));
  const target = "rewards-card:t-mobile-visa";
  const selected = manifest.selectedRecords.find(row => row.recordId === target);
  const historicalRow = JSON.parse(fs.readFileSync("public/data/catalog.json")).REWARDS_CATALOG["T-Mobile Visa"];
  assert.equal(historicalRow.currency, "CASH");
  const retained = JSON.parse(fs.readFileSync("scripts/test-fixtures/retained-evidence/t-mobile-visa-capture-14.json"));
  const response = retained.captures.find(row => row.status === 200);
  const retainedBytes = Buffer.from(response.bodyBase64, "base64"), text = retainedBytes.toString("utf8");
  const bodyOpen = text.indexOf(">", text.search(/<body[\s>]/u)) + 1;
  assert.ok(bodyOpen > 0);
  const adversarial = Buffer.from(text.slice(0, bodyOpen) + "<p>There is no annual fee with the T-Mobile Visa.</p><p>Earn 2% cash back with the T-Mobile Visa.</p>" + text.slice(bodyOpen));
  const spec = validatePilotProofSpec(JSON.parse(fs.readFileSync("catalog/pilot-record-proof-spec.json")));
  const proofSpecRecords = structuredClone(spec.records);
  const proofRecord = Array.isArray(proofSpecRecords) ? proofSpecRecords.find(row => row.recordId === target) : proofSpecRecords[target];
  proofRecord.assertions.push({ fieldPath: "/currency", basis: "DERIVED_FROM_ISSUER_TEXT", encoding: "DECLARED_TERM",
    templates: ["Earn 2% {value} with the T-Mobile Visa."], renderings: { "cash back": "CASH" } });
  let fixture;
  try {
    fixture = await createDisposableNativeRewards({ now: AT, snapshot: SNAPSHOT, selected: [target],
      realPages: { [target]: adversarial }, proofSpecRecords,
      planFactory: ({ hashJson }) => projectPilotRecordWatchPlan({ appPlan,
        cohort: pilotCohortFromManifest(manifest).filter(row => row.recordId === selected.recordId), generatedAt: AT, hashJson }).plan,
      recordExpiryOffsetsMs: { [target]: 86_400_000 } });
    assert.equal(fixture.plan.recordCount, 339);
    const attempt = await publishDisposableFullAttempt(fixture, { now: AT, retrievedAtFor: () => AT });
    const assembly = await disposableAnchorAssemblyInputs(fixture, { now: AT, published: attempt });
    const anchor = await assemblePilotAnchorFromPublishedAttempt({ ...assembly, appSnapshotCommit: SNAPSHOT,
      signRecordJudge: await disposableRecordJudgeSigner(fixture, { attemptId: attempt.attempt.attemptId }) });
    if (!fixture.ledger.getMeta("governed_release_id")) fixture.ledger.setMeta("governed_release_id", assembly.releaseId);
    assert.equal(anchor.bindings[0].sources[0].captureHash, hash(adversarial));
    const capability = await intakeAuthenticatedNativeRewardsRelease({ nativeRuntimeRoot: fixture.runtimeRoot,
      releaseDirectory: anchor.directory, ledger: fixture.ledger, appSnapshotCommit: SNAPSHOT, asOf: AT });
    const compiled = await compileAuthenticatedNativeRewardsConsumerReceipt({ capability, asOf: AT });
    assert.equal(compiled.receipt.rows["T-Mobile Visa"], undefined);
    const outcome = compiled.outcomes.find(row => row.recordId === target);
    assert.equal(outcome.runtimeBindingPrepared, false);
    assert.deepEqual(outcome.reasonCodes, ["RESTRICTED_PROGRAM_CURRENCY_MISMATCH"]);
    assert.equal(seamResolutions, 1); assert.deepEqual(compilerPlanCalls, [{ generatedAt: AT }]);
    console.log(JSON.stringify({ nativeIntakeSucceeded: true, recordCount: 339, currency: historicalRow.currency,
      compilerUnitControl: true, currentBuilderHistoricalRefusal: true, compilerPlanCalls, fullHistoricalPlanRecords: appPlan.recordCount,
      syntheticPageDigest: hash(adversarial), retainedPageDigest: hash(retainedBytes), retainedObservedAt: response.observedAt,
      compiledRows: Object.keys(compiled.receipt.rows), outcome, operationalAuthorization: compiled.operationalAuthorization }));
  } finally { hooks.deregister(); fixture?.cleanup(); }
} else throw new Error("HISTORICAL_CASH_CONTROL_ACTION_REQUIRED");
