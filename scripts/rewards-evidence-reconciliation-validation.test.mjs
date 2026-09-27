import crypto from "node:crypto";

import { describe, expect, it } from "vitest";

import {
  canonicalRewardsEvidenceHistoryHash,
  reconcileRewardsEvidenceHistory as reconcileWithReference,
} from "./rewards-evidence-reconciliation.mjs";
import { classifyRewardsEvidenceArtifact } from "./rewards-evidence-reconciliation-classification.mjs";
import { validateReconciledRewardsEvidenceHistory as validateWithStores } from "./rewards-evidence-reconciliation-validation.mjs";

// S3h: a reconciled generation names its parent by hash; these synthetic lineages keep every
// parent's exact bytes in memory (no store), as prepare mode does.
const HISTORY = new Map();
function reconcileRewardsEvidenceHistory(input) {
  HISTORY.set(input.parentArtifactHash, Buffer.from(input.parentArtifactBytes));
  return reconcileWithReference(input);
}
function validateReconciledRewardsEvidenceHistory(input) {
  return validateWithStores({ historyBytesBySha256: HISTORY, historyStorePaths: [], ...input });
}
const sha256 = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");

const AS_OF = "2026-09-16T17:00:00.000Z";
function observation(cardName, version, value) {
  return {
    cardName,
    algorithmVersion: version,
    claimSetHash: "claims-" + value,
    rowFactHash: "facts-" + value,
    sourcePolicyHash: "policy-" + value,
    sourceUrl: "https://issuer.example/" + value,
    observedAt: "2026-09-15T12:00:00.000Z",
    evidenceCapture: { captureHash: "capture-" + value, payload: "retained" },
  };
}

function target(cardName, value) {
  return {
    cardName,
    algorithmVersion: "rewards-semantic-evidence-v6",
    claimSetHash: "claims-" + value,
    rowFactHash: "facts-" + value,
    sourcePolicyHash: "policy-" + value,
    sourceUrl: "https://issuer.example/" + value,
  };
}

function parentInput(observations, retainedHistory = []) {
  const parentArtifact = {
    observations,
    observationsHash: canonicalRewardsEvidenceHistoryHash(observations),
    retainedHistory,
  };
  const parentArtifactBytes = JSON.stringify(parentArtifact);
  return {
    parentArtifact,
    parentArtifactBytes,
    parentArtifactHash: crypto.createHash("sha256").update(parentArtifactBytes).digest("hex"),
  };
}

describe("reconciled rewards history validation; synthetic preparation only", () => {
  it("classifies a legacy root from the complete reconciliation marker set", () => {
    expect(classifyRewardsEvidenceArtifact({
      observations: [], catalogDebt: [], retainedHistory: [],
    })).toEqual({ kind: "LEGACY_ROOT", markers: [] });
    expect(classifyRewardsEvidenceArtifact({
      observations: [], retainedHistory: [], reconciliationPolicy: null,
    })).toEqual({ kind: "RECONCILED", markers: ["reconciliationPolicy"] });
  });

  it("accepts lossless reconciliation and rejects forged capture, hash, target, and accounting associations", () => {
    const parent = observation("Fixture", "rewards-semantic-evidence-v5", "old");
    const current = target("Fixture", "current");
    const parentArtifact = {
      observations: [parent],
      observationsHash: canonicalRewardsEvidenceHistoryHash([parent]),
    };
    const parentArtifactBytes = JSON.stringify(parentArtifact);
    const parentArtifactHash = crypto.createHash("sha256").update(parentArtifactBytes).digest("hex");
    const artifact = reconcileRewardsEvidenceHistory({
      parentArtifact,
      parentArtifactHash,
      parentArtifactBytes,
      targets: [current],
      policy: null,
      asOf: AS_OF,
    });
    const input = { artifact, parentArtifact, parentArtifactHash, targets: [current] };
    expect(validateReconciledRewardsEvidenceHistory(input)).toEqual({ valid: true, errors: [] });
    expect(validateReconciledRewardsEvidenceHistory({ artifact, targets: [current] }))
      .toEqual({ valid: true, errors: [] });
    // S3h (H1): the parent is referenced, not embedded.
    expect(artifact.predecessorEnvelope).toBeUndefined();
    expect(artifact.predecessorReference).toEqual({ schemaVersion: 2, parentArtifactHash, parentByteLength: Buffer.byteLength(parentArtifactBytes) });
    const missingPredecessor = structuredClone(artifact);
    delete missingPredecessor.predecessorReference;
    expect(validateReconciledRewardsEvidenceHistory({ artifact: missingPredecessor, targets: [current] }).errors)
      .toEqual(["RECONCILIATION_PREDECESSOR_MISSING"]);
    const nullPredecessor = structuredClone(artifact);
    delete nullPredecessor.predecessorReference;
    nullPredecessor.predecessorEnvelope = null;
    expect(validateReconciledRewardsEvidenceHistory({ artifact: nullPredecessor, targets: [current] }).errors)
      .toEqual(["RECONCILIATION_PREDECESSOR_MISSING"]);
    for (const malformed of [{ schemaVersion: 2 }, { ...artifact.predecessorReference, schemaVersion: 1 },
      { ...artifact.predecessorReference, parentByteLength: "12" }, { ...artifact.predecessorReference, extra: true }]) {
      const malformedPredecessor = structuredClone(artifact);
      malformedPredecessor.predecessorReference = malformed;
      expect(validateReconciledRewardsEvidenceHistory({ artifact: malformedPredecessor, targets: [current] }).errors)
        .toEqual(["RECONCILIATION_PREDECESSOR_ALTERED"]);
    }
    const both = structuredClone(artifact);
    both.predecessorEnvelope = { schemaVersion: 1, parentArtifactHash, parentArtifactBytesBase64: Buffer.from(parentArtifactBytes).toString("base64") };
    expect(validateReconciledRewardsEvidenceHistory({ artifact: both, targets: [current] }).errors).toEqual(["RECONCILIATION_PREDECESSOR_ALTERED"]);
    // H3: bytes nobody has are unavailable, never assumed.
    const unknownPredecessor = structuredClone(artifact);
    unknownPredecessor.predecessorReference.parentArtifactHash = sha256("altered");
    expect(validateReconciledRewardsEvidenceHistory({ artifact: unknownPredecessor, targets: [current] }).errors)
      .toEqual(["RECONCILIATION_PREDECESSOR_UNAVAILABLE:" + sha256("altered")]);
    // H2: other bytes under the hash, or the right bytes at another length, are corrupt.
    const substituted = new Map([[parentArtifactHash, Buffer.from(parentArtifactBytes + " ")]]);
    expect(validateWithStores({ artifact, targets: [current], historyBytesBySha256: substituted, historyStorePaths: [] }).errors)
      .toEqual(["RECONCILIATION_PREDECESSOR_CORRUPT:" + parentArtifactHash]);
    const wrongLength = structuredClone(artifact);
    wrongLength.predecessorReference.parentByteLength += 1;
    expect(validateReconciledRewardsEvidenceHistory({ artifact: wrongLength, targets: [current] }).errors)
      .toEqual(["RECONCILIATION_PREDECESSOR_CORRUPT:" + parentArtifactHash]);
    // The S3e–S3g format stays readable, losslessly.
    const embedded = structuredClone(artifact);
    delete embedded.predecessorReference;
    embedded.predecessorEnvelope = { schemaVersion: 1, parentArtifactHash, parentArtifactBytesBase64: Buffer.from(parentArtifactBytes).toString("base64") };
    expect(validateWithStores({ artifact: embedded, targets: [current], historyStorePaths: [] })).toEqual({ valid: true, errors: [] });
    const alteredPredecessor = structuredClone(embedded);
    alteredPredecessor.predecessorEnvelope.parentArtifactBytesBase64 = Buffer.from("altered").toString("base64");
    expect(validateReconciledRewardsEvidenceHistory({ artifact: alteredPredecessor, targets: [current] }).errors)
      .toEqual(["RECONCILIATION_PREDECESSOR_ALTERED"]);

    const forgedCapture = structuredClone(artifact);
    forgedCapture.retainedHistory[0].observation.evidenceCapture.payload = "substituted";
    expect(validateReconciledRewardsEvidenceHistory({ ...input, artifact: forgedCapture }).errors)
      .toContain("RETAINED_HISTORY_ASSOCIATION_INVALID");

    const forgedTarget = structuredClone(artifact);
    forgedTarget.observations = [observation("Fixture", "rewards-semantic-evidence-v6", "wrong")];
    expect(validateReconciledRewardsEvidenceHistory({ ...input, artifact: forgedTarget }).errors)
      .toContain("CURRENT_OBSERVATION_TARGET_MISMATCH");

    const forgedAccounting = structuredClone(artifact);
    forgedAccounting.accounting.retainedHistoryCount = 0;
    expect(validateReconciledRewardsEvidenceHistory({ ...input, artifact: forgedAccounting }).errors)
      .toContain("RECONCILIATION_ACCOUNTING_MISMATCH:retainedHistoryCount");
  });

  it("rejects rehashed current-observation mutations and preserves original debt exactly", () => {
    const parent = observation("Current", "rewards-semantic-evidence-v6", "same");
    const current = { ...parent };
    const input = parentInput([parent]);
    const artifact = reconcileRewardsEvidenceHistory({ ...input, targets: [current], policy: null, asOf: AS_OF });
    for (const [field, replacement] of [
      ["observedAt", "2026-09-16T12:00:00.000Z"], ["fetchStatus", "ALTERED"],
      ["semanticStatus", "VERIFIED"],
    ]) {
      const forged = structuredClone(artifact);
      forged.observations[0][field] = replacement;
      expect(validateReconciledRewardsEvidenceHistory({ artifact: forged, targets: [current] }).errors, field)
        .toContain("CURRENT_OBSERVATION_PARENT_MISMATCH");
    }
    const capture = structuredClone(artifact);
    capture.observations[0].evidenceCapture.payload = "altered";
    expect(validateReconciledRewardsEvidenceHistory({ artifact: capture, targets: [current] }).errors)
      .toContain("CURRENT_OBSERVATION_PARENT_MISMATCH");
    const debt = structuredClone(artifact);
    debt.retainedCatalogDebt = [{ reason: "forged" }];
    debt.retainedCatalogDebtHash = canonicalRewardsEvidenceHistoryHash(debt.retainedCatalogDebt);
    expect(validateReconciledRewardsEvidenceHistory({ artifact: debt, targets: [current] }).errors)
      .toContain("RETAINED_CATALOG_DEBT_PARENT_MISMATCH");
  });

  it("rejects rehashed retained-history deletion and forged dispositions", () => {
    const parent = observation("Replaced", "rewards-semantic-evidence-v5", "old");
    const current = { ...target("Replaced", "new"), observedAt: AS_OF, evidenceCapture: { captureHash: "capture-new", payload: "fresh" } };
    const input = parentInput([parent]);
    const artifact = reconcileRewardsEvidenceHistory({
      ...input, targets: [target("Replaced", "new")], newObservations: [current], policy: null, asOf: AS_OF,
    });
    const deleted = structuredClone(artifact);
    deleted.retainedHistory = [];
    deleted.retainedHistoryHash = canonicalRewardsEvidenceHistoryHash([]);
    deleted.accounting.retainedHistoryCount = 0;
    expect(validateReconciledRewardsEvidenceHistory({ artifact: deleted, targets: [target("Replaced", "new")] }).errors)
      .toContain("PARENT_OBSERVATION_NOT_ACCOUNTED");
    const forged = structuredClone(artifact);
    forged.retainedHistory[0].disposition = "CURRENT";
    forged.retainedHistoryHash = canonicalRewardsEvidenceHistoryHash(forged.retainedHistory);
    forged.dispositions[0].disposition = "CURRENT";
    expect(validateReconciledRewardsEvidenceHistory({ artifact: forged, targets: [target("Replaced", "new")] }).errors)
      .toContain("PARENT_OBSERVATION_NOT_ACCOUNTED");
  });

  it("rejects a rehashed policy-debt disposition or target association", () => {
    const parent = observation("Debt", "rewards-semantic-evidence-v5", "old");
    const current = { ...target("Debt", "current"), observedAt: AS_OF, evidenceCapture: { captureHash: "capture-current", payload: "fresh" } };
    const input = parentInput([parent]);
    const artifact = reconcileRewardsEvidenceHistory({
      ...input, targets: [target("Debt", "current")], newObservations: [current], policy: null, asOf: AS_OF,
    });
    const relabeled = structuredClone(artifact);
    relabeled.policyDebt[0].disposition = "EXACT_DERIVATIVE";
    relabeled.policyDebtHash = canonicalRewardsEvidenceHistoryHash(relabeled.policyDebt);
    expect(validateReconciledRewardsEvidenceHistory({ artifact: relabeled, targets: [target("Debt", "current")] }).errors)
      .toContain("POLICY_DEBT_ASSOCIATION_INVALID");
    const alteredTarget = structuredClone(artifact);
    alteredTarget.policyDebt[0].targetHash = "a".repeat(64);
    alteredTarget.policyDebtHash = canonicalRewardsEvidenceHistoryHash(alteredTarget.policyDebt);
    expect(validateReconciledRewardsEvidenceHistory({ artifact: alteredTarget, targets: [target("Debt", "current")] }).errors)
      .toContain("POLICY_DEBT_ASSOCIATION_INVALID");
  });

  it("rejects a rehashed inherited policy-debt deletion, mutation, or duplication", () => {
    const parent = observation("Debt", "rewards-semantic-evidence-v5", "old");
    const current = { ...target("Debt", "current"), observedAt: AS_OF, evidenceCapture: { captureHash: "capture-current", payload: "fresh" } };
    const firstInput = parentInput([parent]);
    const first = reconcileRewardsEvidenceHistory({
      ...firstInput, targets: [target("Debt", "current")], newObservations: [current], policy: null, asOf: AS_OF,
    });
    const nextInput = {
      parentArtifact: first,
      parentArtifactBytes: JSON.stringify(first),
    };
    nextInput.parentArtifactHash = crypto.createHash("sha256").update(nextInput.parentArtifactBytes).digest("hex");
    const next = reconcileRewardsEvidenceHistory({
      ...nextInput, targets: [target("Debt", "current")], policy: null, asOf: AS_OF,
    });
    expect(validateReconciledRewardsEvidenceHistory({ artifact: next, targets: [target("Debt", "current")] }))
      .toEqual({ valid: true, errors: [] });
    for (const [mutate, expectedError] of [
      [(artifact) => { artifact.policyDebt = []; }, "POLICY_DEBT_PREDECESSOR_MISMATCH"],
      [(artifact) => { artifact.policyDebt[0].archivedAt = "2026-09-16T18:00:00.000Z"; }, "POLICY_DEBT_PREDECESSOR_MISMATCH"],
      [(artifact) => { artifact.policyDebt.push(structuredClone(artifact.policyDebt[0])); }, "POLICY_DEBT_ASSOCIATION_INVALID"],
    ]) {
      const forged = structuredClone(next);
      mutate(forged);
      forged.policyDebtHash = canonicalRewardsEvidenceHistoryHash(forged.policyDebt);
      forged.accounting.policyDebtCount = forged.policyDebt.length;
      forged.accounting.dispositionCount = forged.dispositions.length;
      expect(validateReconciledRewardsEvidenceHistory({ artifact: forged, targets: [target("Debt", "current")] }).errors)
        .toContain(expectedError);
    }
  });

  it("accepts a hash-closed retained association from an older parent while accounting for the immediate parent", () => {
    const older = observation("Older", "rewards-semantic-evidence-v5", "old");
    const olderCurrent = target("Older", "current");
    const firstInput = parentInput([older]);
    const firstArtifact = reconcileRewardsEvidenceHistory({
      ...firstInput, targets: [olderCurrent], policy: null, asOf: AS_OF,
    });
    const immediate = observation("Immediate", "rewards-semantic-evidence-v5", "immediate-old");
    const immediateCurrent = target("Immediate", "immediate-current");
    const secondInput = parentInput([immediate], firstArtifact.retainedHistory);
    const secondArtifact = reconcileRewardsEvidenceHistory({
      ...secondInput, targets: [immediateCurrent], policy: null, asOf: AS_OF,
    });

    expect(validateReconciledRewardsEvidenceHistory({
      artifact: secondArtifact,
      parentArtifact: secondInput.parentArtifact,
      parentArtifactHash: secondInput.parentArtifactHash,
      targets: [immediateCurrent],
    })).toEqual({ valid: true, errors: [] });
  });

  it("H4: accepts a legacy-root refusal chain beyond the old 32-generation depth; H5: the resource bound fails closed", () => {
    const legacy = observation("Chained", "rewards-semantic-evidence-v5", "old");
    const current = target("Chained", "current");
    const input = parentInput([legacy]);
    let artifact = reconcileRewardsEvidenceHistory({ ...input, targets: [current], policy: null, asOf: AS_OF });
    expect(validateReconciledRewardsEvidenceHistory({ artifact, targets: [current] }))
      .toEqual({ valid: true, errors: [] });
    const lineageHashes = [input.parentArtifactHash];
    for (let index = 0; index < 40; index += 1) {
      const parentArtifactBytes = JSON.stringify(artifact, null, 2) + "\n";
      lineageHashes.push(sha256(parentArtifactBytes));
      artifact = reconcileRewardsEvidenceHistory({
        parentArtifact: artifact,
        parentArtifactBytes,
        parentArtifactHash: crypto.createHash("sha256").update(parentArtifactBytes).digest("hex"),
        targets: [current], policy: null, asOf: AS_OF,
      });
    }
    // 41 generations: past the old cap of 32, and each generation's size does not grow with depth.
    expect(validateReconciledRewardsEvidenceHistory({ artifact, targets: [current] })).toEqual({ valid: true, errors: [] });
    expect(JSON.stringify(artifact).length).toBeLessThan(4_000);
    expect(validateReconciledRewardsEvidenceHistory({ artifact, targets: [current], maxGenerations: 41 })).toEqual({ valid: true, errors: [] });
    expect(validateReconciledRewardsEvidenceHistory({ artifact, targets: [current], maxGenerations: 40 }))
      .toEqual({ valid: false, errors: ["RECONCILIATION_PREDECESSOR_CHAIN_TOO_LONG"] });
    // A broken generation deep in the lineage still propagates, prefixed once per level: generation
    // 10's bytes gone, generation 11 refuses, and the top (generation 41) is 30 levels above it.
    const deepHash = lineageHashes[10];
    const saved = HISTORY.get(deepHash);
    HISTORY.delete(deepHash);
    try {
      const errors = validateReconciledRewardsEvidenceHistory({ artifact, targets: [current] }).errors;
      expect(errors).toHaveLength(1);
      expect(errors[0]).toBe("RECONCILIATION_PREDECESSOR_INELIGIBLE:".repeat(30) + "RECONCILIATION_PREDECESSOR_UNAVAILABLE:" + deepHash);
    } finally {
      HISTORY.set(deepHash, saved);
    }
  });
});
