import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  buildRewardsEvidenceTargets,
  evaluateRewardsSemanticEvidence,
  getRewardsSurfaceContractHash,
  runRewardsEvidenceAudit,
  stableHash,
  validateRewardsEvidenceArtifact,
} from "./catalog-rewards-evidence-audit.mjs";
import {
  encodeNormalizedEvidenceCapture,
  REWARDS_EVIDENCE_ALGORITHM_VERSION,
} from "./catalog-rewards-evidence-security.mjs";
import { reconcileRewardsEvidenceHistory as reconcileWithReference } from "./rewards-evidence-reconciliation.mjs";
import { validateHistoricalRewardsProjection } from "./rewards-record-consumer-preparation.mjs";
import { buildRewardsEvidenceReceipt, rewardsSurfaceFromContract } from "./generate-rewards-evidence-receipt.mjs";
import { putRewardsEvidenceHistoryGeneration, rewardsEvidenceHistoryStoreFor } from "./rewards-evidence-history-store.mjs";
import { historicalV5PromotionFixture } from "./test-helpers/rewards-history-fixture.mjs";

// S3h writes a reference to the parent. These tests forge lineages by hand, so their hand-built
// children keep the S3e–S3g embedded envelope (still read losslessly) from the recorded bytes.
const PARENT_BYTES = new Map();
function reconcileRewardsEvidenceHistory(input) {
  PARENT_BYTES.set(input.parentArtifactHash, Buffer.from(input.parentArtifactBytes));
  return reconcileWithReference(input);
}
function embeddedEnvelopeFor(reference) {
  const bytes = PARENT_BYTES.get(reference.parentArtifactHash);
  return { schemaVersion: 1, parentArtifactHash: reference.parentArtifactHash, parentArtifactBytesBase64: bytes.toString("base64") };
}

const AS_OF = "2026-09-16T17:00:00.000Z";
const IDENTITY_FIELDS = [
  "claimSetHash", "rowFactHash", "sourcePolicyHash", "sourceUrl",
];

function mismatches(parent, targets) {
  const byName = new Map(targets.map((target) => [target.cardName, target]));
  return parent.observations.filter((observation) => {
    const target = byName.get(observation.cardName);
    return !target || IDENTITY_FIELDS.some((field) => observation[field] !== target[field]);
  });
}

function preserveByCardName(artifact) {
  return new Map([
    ...artifact.observations,
    ...artifact.retainedHistory.map((entry) => entry.observation),
  ].map((observation) => [observation.cardName, observation]));
}

function buildCatalogDebt(targets, observationByName) {
  return targets
    .filter((target) => target.cohort !== "PROMOTED_VERIFIED")
    .map((target) => ({
      cardName: target.cardName,
      cohort: target.cohort,
      sourceOrigin: target.sourceOrigin,
      candidateSource: target.sourceUrl,
      exactRawName: target.exactRawName,
      bonusId: target.bonusId,
      urlPolicyStatus: target.urlPolicyStatus,
      semanticStatus: target.cohort === "EXACT_NAME_CANDIDATE_DEBT"
        ? observationByName.get(target.cardName)?.semanticStatus || "NOT_OBSERVED"
        : "NO_EXACT_RAW_NAME_SOURCE",
      proposal: {
        category: observationByName.get(target.cardName)?.fetchStatus === "BROKEN"
          ? "REPLACEMENT_SOURCE"
          : "WATCHER_MISS",
        owner: "catalog-daily-investigator",
        workflowPhase: "RESEARCH",
        autoPromotion: false,
      },
      promotionPolicy: "Candidate evidence never mutates or promotes a catalog row automatically",
    }));
}

function qualifyingSyntheticObservation(target) {
  const claimText = target.claims.map((claim) =>
    `${claim.anchorGroups[0][0]} ${claim.valueTokens[0]}`).join(". ");
  const body = `<html><head><title>${target.cardName}</title></head><body><main><h1>${target.cardName}</h1><p>${target.cardName}. ${claimText}.</p><p>Review the official rewards program terms, eligibility rules, exclusions, purchase definitions, and account disclosures before applying. Rewards are subject to the issuer agreement and the account must remain open and in good standing.</p></main></body></html>`;
  const evaluated = evaluateRewardsSemanticEvidence(target.cardName, target.claims, body, "text/html", {
    includeNormalizedCapture: true,
  });
  const { normalizedCapture, ...semantic } = evaluated;
  return {
    cardName: target.cardName, cohort: target.cohort, sourceOrigin: target.sourceOrigin,
    sourceUrl: target.sourceUrl, claimSetHash: target.claimSetHash, rowFactHash: target.rowFactHash,
    sourcePolicyHash: target.sourcePolicyHash, algorithmVersion: REWARDS_EVIDENCE_ALGORITHM_VERSION,
    observedAt: AS_OF, fetchStatus: "OK", httpStatus: 200, finalUrl: target.sourceUrl,
    finalHost: new URL(target.sourceUrl).hostname, redirectCount: 0,
    redirectHosts: [new URL(target.sourceUrl).hostname], contentType: "text/html",
    contentBytes: Buffer.byteLength(body), evidenceCapture: encodeNormalizedEvidenceCapture(normalizedCapture),
    ...semantic,
  };
}

function isolatedPrepareOperations(calls, logs) {
  const unreachable = (name) => () => {
    calls[name] += 1;
    throw new Error(`${name} must not run in injected prepare mode`);
  };
  return {
    algorithmVersion: REWARDS_EVIDENCE_ALGORITHM_VERSION,
    allowedHosts: [], hostAttestationOwners: {}, defaultLimit: 1,
    maxRedirects: 0, maxResponseBytes: 1, maxResponseHeaderBytes: 1,
    stableHash,
    surfaceContractHash: getRewardsSurfaceContractHash,
    validateArtifact: validateRewardsEvidenceArtifact,
    observationFactSourceMatchesTarget: unreachable("replay"),
    observationMatchesTarget: unreachable("select"),
    replayObservation: unreachable("replay"),
    selectCandidates: unreachable("select"),
    fetchObservation: async () => unreachable("fetch")(),
    mapWithConcurrency: async () => unreachable("fetch")(),
    sanitizeObservation: unreachable("select"),
    buildCatalogDebt,
    writeArtifact: unreachable("write"),
    log: (message) => logs.push(JSON.parse(message)),
    logError: () => { calls.logError += 1; },
    setExitCode: () => { calls.setExitCode += 1; },
  };
}

function artifactWithReconciliation(base, reconciliation, catalog, targets, generatedAt) {
  const observations = reconciliation.observations;
  const catalogDebt = buildCatalogDebt(targets, new Map(observations.map((entry) => [entry.cardName, entry])));
  // The base's own link (a reference, when it came from prepare) is replaced by this child's envelope.
  const { predecessorReference: _baseReference, ...unlinked } = base;
  return {
    ...unlinked,
    generatedAt,
    catalogDebt,
    catalogDebtHash: stableHash(catalogDebt),
    observations,
    observationsHash: stableHash(observations),
    reconciliationPolicy: reconciliation.reconciliationPolicy,
    predecessorEnvelope: embeddedEnvelopeFor(reconciliation.predecessorReference),
    retainedCatalogDebt: reconciliation.retainedCatalogDebt,
    retainedCatalogDebtHash: reconciliation.retainedCatalogDebtHash,
    retainedHistory: reconciliation.retainedHistory,
    retainedHistoryHash: reconciliation.retainedHistoryHash,
    policyDebt: reconciliation.policyDebt,
    policyDebtHash: reconciliation.policyDebtHash,
    accounting: reconciliation.accounting,
    dispositions: reconciliation.dispositions,
  };
}

describe("rewards audit real-parent construction; injected prepare mode only", () => {
  // Repeated exact-parent validation measured 3.76/4.17s and hit the local 5s
  // ceiling at 5.117s. Allow a finite 30s execution budget for this full proof;
  // all assertions and the production request timeout remain unchanged.
  it("uses the real 220-record parent and real validator while refusing a synthetic mismatched replacement without a governed semantic-successor identity", async () => {
    const { parentBytes: parentArtifactBytes, catalogBytes } = historicalV5PromotionFixture();
    const existing = JSON.parse(parentArtifactBytes);
    const catalog = JSON.parse(catalogBytes);
    const targets = buildRewardsEvidenceTargets(catalog);
    const targetByName = new Map(targets.map((target) => [target.cardName, target]));
    const parentMismatches = mismatches(existing, targets);
    const mismatchCohorts = Object.fromEntries([...new Set(parentMismatches.map((observation) =>
      targetByName.get(observation.cardName)?.cohort || "NO_TARGET"))].sort().map((cohort) => [
      cohort,
      parentMismatches.filter((observation) =>
        (targetByName.get(observation.cardName)?.cohort || "NO_TARGET") === cohort).length,
    ]));
    expect(existing.observations).toHaveLength(220);
    expect(parentMismatches).toHaveLength(20);
    expect(mismatchCohorts).toEqual({ EXACT_NAME_CANDIDATE_DEBT: 3, PROMOTED_VERIFIED: 17 });

    const parent = parentMismatches.find((entry) => entry.cardName === "Amazon Store Card");
    const target = targetByName.get(parent.cardName);
    const replacement = qualifyingSyntheticObservation(target);
    expect(replacement).toMatchObject({
      fetchStatus: "OK", semanticStatus: "VERIFIED", algorithmVersion: REWARDS_EVIDENCE_ALGORITHM_VERSION,
      claimSetHash: target.claimSetHash, rowFactHash: target.rowFactHash,
      sourcePolicyHash: target.sourcePolicyHash, sourceUrl: target.sourceUrl,
    });
    const qualifyingArtifact = {
      schemaVersion: 2, algorithmVersion: REWARDS_EVIDENCE_ALGORITHM_VERSION,
      catalogVersion: String(catalog.version || "unknown"), generatedAt: AS_OF,
      rewardsCatalogHash: stableHash(catalog.REWARDS_CATALOG), surfaceContractHash: getRewardsSurfaceContractHash(),
      sourceRegistryHash: stableHash(targets.map((entry) => ({ cardName: entry.cardName, sourcePolicyHash: entry.sourcePolicyHash }))),
      policy: { freshnessSlaDays: 1 },
      catalogDebt: buildCatalogDebt(targets, new Map([[replacement.cardName, replacement]])),
      observations: [replacement],
    };
    qualifyingArtifact.catalogDebtHash = stableHash(qualifyingArtifact.catalogDebt);
    qualifyingArtifact.observationsHash = stableHash(qualifyingArtifact.observations);
    expect(validateRewardsEvidenceArtifact(qualifyingArtifact, catalog, {
      now: new Date(AS_OF), freshnessSlaDays: 1, enforcePromotedGate: false,
    }).structuralErrors).toEqual([]);
    const calls = { fetch: 0, replay: 0, select: 0, write: 0, logError: 0, setExitCode: 0 };
    const logs = [];
    const result = await runRewardsEvidenceAudit({
      mode: "prepare", generatedAt: AS_OF, concurrency: 1, timeoutMs: 1,
      reconciliation: { newObservations: [replacement] },
      preparationInputs: {
        catalog, freshnessSlaDays: 1, targets, existing, parentArtifactBytes,
        operations: isolatedPrepareOperations(calls, logs),
      },
    });

    expect(calls).toEqual({ fetch: 0, replay: 0, select: 0, write: 0, logError: 0, setExitCode: 0 });
    expect(logs).toEqual([expect.objectContaining({ attempted: 0, replayed: 0 })]);
    expect(result.structuralErrors).toEqual([]);
    expect(result.totalRowCount).toBe(targets.length);
    expect(result.promotedRowCount).toBe(targets.filter((target) => target.cohort === "PROMOTED_VERIFIED").length);
    expect(result.promotedDebtCount).toBe(result.promotedRowCount);
    expect(result.exactCandidateDebtCount).toBe(targets.filter((target) => target.cohort === "EXACT_NAME_CANDIDATE_DEBT").length);
    expect(result.unmatchedDebtCount).toBe(targets.filter((target) => target.cohort === "UNMATCHED_EVIDENCE_DEBT").length);
    expect(result.verifiedPromotedCount).toBe(0);
    // Every parent is a historical v5 record and the targets are the current v6 identity, so
    // none is carried forward as current: all 220 are retained, none relabelled.
    expect(result.artifact.observations).toHaveLength(0);
    expect(result.observedRowCount).toBe(0);
    expect(result.artifact.retainedHistory).toHaveLength(220);
    expect(result.artifact.accounting).toMatchObject({
      parentObservationCount: 220, currentObservationCount: 0, retainedHistoryCount: 220,
      policyDebtCount: 1, missingCurrentTargetCount: 324,
    });
    expect(result.artifact.dispositions.filter((entry) => entry.disposition === "CURRENT")).toHaveLength(0);
    expect(result.artifact.dispositions.filter((entry) => entry.disposition === "SEMANTIC_SUCCESSOR_REQUIRED")).toHaveLength(218);
    // The accepted exact Costco profile (1e7ba356) classifies, and only classifies, its two records.
    expect(result.artifact.dispositions.filter((entry) => entry.disposition === "EXACT_DERIVATIVE").map((entry) => entry.cardName))
      .toEqual(["Costco Anywhere Visa Business Card by Citi", "Costco Anywhere Visa Card by Citi"]);
    expect(result.artifact.dispositions.every((entry) => entry.retained === true)).toBe(true);
    expect(result.artifact.policyDebt).toEqual([expect.objectContaining({
      disposition: "SEMANTIC_SUCCESSOR_REQUIRED", observation: replacement,
    })]);
    expect(result.artifact.reconciliationPolicy).toMatchObject({
      schemaVersion: 5,
      semanticProfiles: [expect.objectContaining({ profileId: "COSTCO_V5_TO_V6_EXACT_DERIVATIVE" })],
    });
    expect(result.artifact.policyDebtHash).toMatch(/^[a-f0-9]{64}$/);
    // S3h: the prepared child references the real parent's exact bytes (hash and length).
    expect(result.artifact.predecessorEnvelope).toBeUndefined();
    expect(result.artifact.predecessorReference).toEqual({ schemaVersion: 2,
      parentArtifactHash: crypto.createHash("sha256").update(parentArtifactBytes).digest("hex"), parentByteLength: parentArtifactBytes.length });
    expect(validateHistoricalRewardsProjection({
      artifact: result.artifact, parentArtifact: existing,
      parentArtifactHash: crypto.createHash("sha256").update(parentArtifactBytes).digest("hex"),
      parentArtifactBytes, catalog, asOf: AS_OF,
    })).toMatchObject({
      type: "validated-historical-rewards-projection", operationalAuthorization: false,
    });
    const invalidObservationsHash = structuredClone(result.artifact);
    invalidObservationsHash.observationsHash = "0".repeat(64);
    expect(() => validateHistoricalRewardsProjection({
      artifact: invalidObservationsHash, parentArtifact: existing,
      parentArtifactHash: crypto.createHash("sha256").update(parentArtifactBytes).digest("hex"),
      parentArtifactBytes, catalog, asOf: AS_OF,
    })).toThrow("ARTIFACT_INVALID:observationsHash does not match observations");
    const parentHashMismatch = structuredClone(existing);
    parentHashMismatch.observationsHash = "0".repeat(64);
    const parentHashMismatchBytes = Buffer.from(JSON.stringify(parentHashMismatch));
    const parentHashMismatchHash = crypto.createHash("sha256").update(parentHashMismatchBytes).digest("hex");
    const parentHashMismatchChild = structuredClone(result.artifact);
    delete parentHashMismatchChild.predecessorReference;
    parentHashMismatchChild.predecessorEnvelope = {
      schemaVersion: 1,
      parentArtifactHash: parentHashMismatchHash,
      parentArtifactBytesBase64: parentHashMismatchBytes.toString("base64"),
    };
    parentHashMismatchChild.retainedHistory = parentHashMismatchChild.retainedHistory.map((entry) => ({
      ...entry, parentArtifactHash: parentHashMismatchHash,
    }));
    parentHashMismatchChild.retainedHistoryHash = stableHash(parentHashMismatchChild.retainedHistory);
    expect(() => validateHistoricalRewardsProjection({
      artifact: parentHashMismatchChild, parentArtifact: parentHashMismatch,
      parentArtifactHash: parentHashMismatchHash, catalog, asOf: AS_OF,
    })).toThrow("PARENT_ARTIFACT_INVALID:observationsHash does not match observations");
    const substitutedTarget = structuredClone(result.artifact);
    substitutedTarget.observations = [{ ...replacement, rowFactHash: "0".repeat(64) }];
    substitutedTarget.observationsHash = stableHash(substitutedTarget.observations);
    expect(() => validateHistoricalRewardsProjection({
      artifact: substitutedTarget, parentArtifact: existing,
      parentArtifactHash: crypto.createHash("sha256").update(parentArtifactBytes).digest("hex"),
      parentArtifactBytes, catalog, asOf: AS_OF,
    })).toThrow("ARTIFACT_INVALID:observation source, row, policy, algorithm, or claim roster drift");
    const malformedAncestry = structuredClone(result.artifact);
    delete malformedAncestry.predecessorReference;
    malformedAncestry.predecessorEnvelope = { schemaVersion: 1,
      parentArtifactHash: crypto.createHash("sha256").update(parentArtifactBytes).digest("hex"), parentArtifactBytesBase64: "not-canonical-base64" };
    expect(() => validateHistoricalRewardsProjection({
      artifact: malformedAncestry, parentArtifact: existing,
      parentArtifactHash: crypto.createHash("sha256").update(parentArtifactBytes).digest("hex"),
      parentArtifactBytes, catalog, asOf: AS_OF,
    })).toThrow("RECONCILIATION_PREDECESSOR_ALTERED");
    // S3h (H3): without the parent's bytes (not supplied, not in the store) the child is unavailable.
    expect(() => validateHistoricalRewardsProjection({
      artifact: result.artifact, parentArtifact: existing,
      parentArtifactHash: crypto.createHash("sha256").update(parentArtifactBytes).digest("hex"),
      historyStorePaths: [], catalog, asOf: AS_OF,
    })).toThrow("RECONCILIATION_PREDECESSOR_UNAVAILABLE");
    // Bytes that do not hash to the named parent are refused before anything is validated.
    expect(() => validateHistoricalRewardsProjection({
      artifact: result.artifact, parentArtifact: existing,
      parentArtifactHash: crypto.createHash("sha256").update(parentArtifactBytes).digest("hex"),
      parentArtifactBytes: Buffer.concat([parentArtifactBytes, Buffer.from(" ")]), catalog, asOf: AS_OF,
    })).toThrow("historical rewards projection inputs invalid");
    const accountingDrift = structuredClone(result.artifact);
    accountingDrift.accounting.retainedHistoryCount += 1;
    expect(() => validateHistoricalRewardsProjection({
      artifact: accountingDrift, parentArtifact: existing,
      parentArtifactHash: crypto.createHash("sha256").update(parentArtifactBytes).digest("hex"),
      parentArtifactBytes, catalog, asOf: AS_OF,
    })).toThrow("unexplained drift");
    expect(() => validateHistoricalRewardsProjection({
      artifact: result.artifact, parentArtifact: existing, parentArtifactHash: "0".repeat(64),
      catalog, asOf: AS_OF,
    })).toThrow("unexplained drift");
    expect(result.artifact.retainedCatalogDebt).toEqual(existing.catalogDebt);
    expect(result.artifact.retainedCatalogDebtHash).toBe(stableHash(existing.catalogDebt));
    const preserved = preserveByCardName(result.artifact);
    expect(preserved.size).toBe(220);
    for (const observation of existing.observations) {
      expect(preserved.get(observation.cardName)).toEqual(observation);
    }
  }, 30_000);

  it("S3h (C-2): the artifact validator and receipt generation resolve a referenced parent from the store beside their root", async () => {
    const { parentBytes: parentArtifactBytes, catalogBytes } = historicalV5PromotionFixture();
    const existing = JSON.parse(parentArtifactBytes);
    const catalog = JSON.parse(catalogBytes);
    const targets = buildRewardsEvidenceTargets(catalog);
    const calls = { fetch: 0, replay: 0, select: 0, write: 0, logError: 0, setExitCode: 0 };
    const result = await runRewardsEvidenceAudit({
      mode: "prepare", generatedAt: AS_OF, concurrency: 1, timeoutMs: 1,
      reconciliation: { newObservations: [] },
      preparationInputs: { catalog, freshnessSlaDays: 1, targets, existing, parentArtifactBytes, operations: isolatedPrepareOperations(calls, []) },
    });
    expect(result.structuralErrors).toEqual([]);
    // Consumers resolve the referenced parent from the history store beside their own root.
    const consumerRoot = fs.mkdtempSync(path.join(os.tmpdir(), "s3h-consumer-root-"));
    const emptyRoot = fs.mkdtempSync(path.join(os.tmpdir(), "s3h-consumer-empty-"));
    putRewardsEvidenceHistoryGeneration(rewardsEvidenceHistoryStoreFor(consumerRoot), parentArtifactBytes);
    const parentHash = crypto.createHash("sha256").update(parentArtifactBytes).digest("hex");
    const underRoot = (root) => validateRewardsEvidenceArtifact(result.artifact, catalog, { now: new Date(AS_OF), freshnessSlaDays: 1,
      enforcePromotedGate: false, historyStorePaths: [rewardsEvidenceHistoryStoreFor(root)] }).structuralErrors;
    expect(underRoot(consumerRoot)).toEqual([]);
    expect(underRoot(emptyRoot)).toEqual(["reconciled history: RECONCILIATION_PREDECESSOR_UNAVAILABLE:" + parentHash]);
    // Receipt generation on a referenced (S3h) lineage.
    const surface = rewardsSurfaceFromContract(JSON.parse(fs.readFileSync(new URL("../catalog/surface-contract.json", import.meta.url), "utf8")));
    const receipt = (root) => {
      try {
        return { receipt: buildRewardsEvidenceReceipt({ artifact: result.artifact, catalog, surface, now: new Date(AS_OF),
          verifiedPromotedCardNames: [], historyStorePaths: [rewardsEvidenceHistoryStoreFor(root)] }) };
      } catch (error) {
        return { error: error.message };
      }
    };
    expect(receipt(emptyRoot).error).toContain("RECONCILIATION_PREDECESSOR_UNAVAILABLE:" + parentHash);
    const built = receipt(consumerRoot);
    expect(built.error).toBeUndefined();
    expect(built.receipt).toBeTruthy();
    fs.rmSync(consumerRoot, { recursive: true, force: true });
    fs.rmSync(emptyRoot, { recursive: true, force: true });
  }, 60_000);

  it("rejects a qualifying parent-absent v5 insertion and preserves one policy debt across identical real prepare retries", async () => {
    const { parentBytes, catalogBytes } = historicalV5PromotionFixture();
    const parentArtifact = JSON.parse(parentBytes);
    const catalog = JSON.parse(catalogBytes);
    const targets = buildRewardsEvidenceTargets(catalog);
    const target = targets.find((entry) => entry.cardName === "Amazon Store Card");
    const replacement = qualifyingSyntheticObservation(target);
    const absentParent = {
      ...parentArtifact,
      observations: parentArtifact.observations.filter((entry) => entry.cardName !== target.cardName),
    };
    absentParent.observationsHash = stableHash(absentParent.observations);
    const firstBytes = Buffer.from(JSON.stringify(absentParent));
    const calls = { fetch: 0, replay: 0, select: 0, write: 0, logError: 0, setExitCode: 0 };
    const first = await runRewardsEvidenceAudit({
      mode: "prepare", generatedAt: AS_OF, concurrency: 1, timeoutMs: 1,
      reconciliation: { newObservations: [replacement] },
      preparationInputs: {
        catalog, freshnessSlaDays: 1, targets, existing: absentParent, parentArtifactBytes: firstBytes,
        operations: isolatedPrepareOperations(calls, []),
      },
    });
    expect(first.structuralErrors).toEqual([]);
    expect(first.artifact.policyDebt).toEqual([expect.objectContaining({ observation: replacement })]);
    // S3h: prepare writes nothing, so `first`'s parent bytes are supplied from memory from here on.
    const firstHistory = new Map([[crypto.createHash("sha256").update(firstBytes).digest("hex"), firstBytes]]);
    const bypass = structuredClone(first.artifact);
    bypass.observations.push(replacement);
    bypass.observations.sort((left, right) => left.cardName.localeCompare(right.cardName));
    bypass.observationsHash = stableHash(bypass.observations);
    bypass.dispositions = bypass.dispositions.map((entry) => entry.cardName === target.cardName
      ? { cardName: target.cardName, disposition: "NEW_CURRENT", retained: false }
      : entry);
    bypass.accounting = {
      ...bypass.accounting,
      currentObservationCount: bypass.observations.length,
      missingCurrentTargetCount: bypass.accounting.missingCurrentTargetCount - 1,
      missingCurrentTargetCardNames: bypass.accounting.missingCurrentTargetCardNames.filter((name) => name !== target.cardName),
    };
    expect(validateRewardsEvidenceArtifact(bypass, catalog, {
      now: new Date(AS_OF), freshnessSlaDays: 1, enforcePromotedGate: false, historyBytesBySha256: firstHistory,
    }).structuralErrors).toContain("reconciled history: CURRENT_OBSERVATION_PARENT_REQUIRED");

    const bypassBytes = Buffer.from(JSON.stringify(bypass));
    await expect(runRewardsEvidenceAudit({
      mode: "prepare", generatedAt: AS_OF, concurrency: 1, timeoutMs: 1,
      reconciliation: { newObservations: [] },
      preparationInputs: {
        catalog, freshnessSlaDays: 1, targets, existing: bypass, parentArtifactBytes: bypassBytes, historyBytesBySha256: firstHistory,
        operations: isolatedPrepareOperations(calls, []),
      },
    })).rejects.toThrow(/prepare reconciliation parent history is ineligible:.*CURRENT_OBSERVATION_PARENT_REQUIRED/);

    const auditTargets = targets.map((entry) => ({
      ...entry,
      algorithmVersion: REWARDS_EVIDENCE_ALGORITHM_VERSION,
    }));
    const laundering = reconcileRewardsEvidenceHistory({
      parentArtifact: bypass, parentArtifactBytes: bypassBytes,
      parentArtifactHash: crypto.createHash("sha256").update(bypassBytes).digest("hex"),
      targets: auditTargets, policy: null, asOf: AS_OF,
    });
    const launderedChild = artifactWithReconciliation(bypass, laundering, catalog, targets, AS_OF);
    expect(launderedChild.observations.some((entry) => entry.cardName === target.cardName)).toBe(true);
    expect(validateRewardsEvidenceArtifact(launderedChild, catalog, {
      now: new Date(AS_OF), freshnessSlaDays: 1, enforcePromotedGate: false, historyBytesBySha256: firstHistory,
    }).structuralErrors).toContain(
      "reconciled history: RECONCILIATION_PREDECESSOR_INELIGIBLE:CURRENT_OBSERVATION_PARENT_REQUIRED",
    );

    const stripped = structuredClone(bypass);
    delete stripped.predecessorReference;
    delete stripped.predecessorEnvelope;
    expect(validateRewardsEvidenceArtifact(stripped, catalog, {
      now: new Date(AS_OF), freshnessSlaDays: 1, enforcePromotedGate: false,
    }).structuralErrors).toContain("reconciled history: RECONCILIATION_PREDECESSOR_MISSING");
    const strippedBytes = Buffer.from(JSON.stringify(stripped));
    await expect(runRewardsEvidenceAudit({
      mode: "prepare", generatedAt: AS_OF, concurrency: 1, timeoutMs: 1,
      reconciliation: { newObservations: [] },
      preparationInputs: {
        catalog, freshnessSlaDays: 1, targets, existing: stripped, parentArtifactBytes: strippedBytes,
        operations: isolatedPrepareOperations(calls, []),
      },
    })).rejects.toThrow("prepare reconciliation parent history is ineligible: RECONCILIATION_PREDECESSOR_MISSING");
    const strippedChildReconciliation = reconcileRewardsEvidenceHistory({
      parentArtifact: stripped, parentArtifactBytes: strippedBytes,
      parentArtifactHash: crypto.createHash("sha256").update(strippedBytes).digest("hex"),
      targets: auditTargets, policy: null, asOf: AS_OF,
    });
    const strippedChild = artifactWithReconciliation(stripped, strippedChildReconciliation, catalog, targets, AS_OF);
    expect(validateRewardsEvidenceArtifact(strippedChild, catalog, {
      now: new Date(AS_OF), freshnessSlaDays: 1, enforcePromotedGate: false,
    }).structuralErrors).toContain(
      "reconciled history: RECONCILIATION_PREDECESSOR_INELIGIBLE:RECONCILIATION_PREDECESSOR_MISSING",
    );

    const secondBytes = Buffer.from(JSON.stringify(first.artifact));
    const second = await runRewardsEvidenceAudit({
      mode: "prepare", generatedAt: AS_OF, concurrency: 1, timeoutMs: 1,
      reconciliation: { newObservations: [replacement] },
      preparationInputs: {
        catalog, freshnessSlaDays: 1, targets, existing: first.artifact, parentArtifactBytes: secondBytes, historyBytesBySha256: firstHistory,
        operations: isolatedPrepareOperations(calls, []),
      },
    });
    expect(calls).toEqual({ fetch: 0, replay: 0, select: 0, write: 0, logError: 0, setExitCode: 0 });
    expect(second.structuralErrors).toEqual([]);
    expect(second.artifact.policyDebt).toEqual(first.artifact.policyDebt);
    expect(second.artifact.dispositions.filter((entry) => entry.cardName === target.cardName)).toEqual([
      { cardName: target.cardName, disposition: "SEMANTIC_SUCCESSOR_REQUIRED", retained: false },
    ]);
    expect(second.artifact.accounting.policyDebtCount).toBe(1);
    expect(second.artifact.accounting.dispositionCount).toBe(second.artifact.dispositions.length);
  });
});
