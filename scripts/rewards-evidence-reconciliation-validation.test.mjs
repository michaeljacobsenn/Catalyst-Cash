import crypto from "node:crypto";

import { describe, expect, it } from "vitest";

import {
  canonicalRewardsEvidenceHistoryHash,
  reconcileRewardsEvidenceHistory,
} from "./rewards-evidence-reconciliation.mjs";
import { classifyRewardsEvidenceArtifact } from "./rewards-evidence-reconciliation-classification.mjs";
import { validateReconciledRewardsEvidenceHistory } from "./rewards-evidence-reconciliation-validation.mjs";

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
    const missingPredecessor = structuredClone(artifact);
    delete missingPredecessor.predecessorEnvelope;
    expect(validateReconciledRewardsEvidenceHistory({ artifact: missingPredecessor, targets: [current] }).errors)
      .toEqual(["RECONCILIATION_PREDECESSOR_MISSING"]);
    const nullPredecessor = structuredClone(artifact);
    nullPredecessor.predecessorEnvelope = null;
    expect(validateReconciledRewardsEvidenceHistory({ artifact: nullPredecessor, targets: [current] }).errors)
      .toEqual(["RECONCILIATION_PREDECESSOR_MISSING"]);
    const malformedPredecessor = structuredClone(artifact);
    malformedPredecessor.predecessorEnvelope = { schemaVersion: 1 };
    expect(validateReconciledRewardsEvidenceHistory({ artifact: malformedPredecessor, targets: [current] }).errors)
      .toEqual(["RECONCILIATION_PREDECESSOR_ALTERED"]);
    const alteredPredecessor = structuredClone(artifact);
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
    const parent = observation("Current", "rewards-semantic-evidence-v5", "same");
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

  it("accepts a legacy-root refusal chain and fails closed beyond the bounded embedded-predecessor depth", () => {
    const legacy = observation("Chained", "rewards-semantic-evidence-v5", "old");
    const current = target("Chained", "current");
    const input = parentInput([legacy]);
    let artifact = reconcileRewardsEvidenceHistory({ ...input, targets: [current], policy: null, asOf: AS_OF });
    expect(validateReconciledRewardsEvidenceHistory({ artifact, targets: [current] }))
      .toEqual({ valid: true, errors: [] });
    for (let index = 0; index < 33; index += 1) {
      const parentArtifactBytes = JSON.stringify(artifact);
      artifact = reconcileRewardsEvidenceHistory({
        parentArtifact: artifact,
        parentArtifactBytes,
        parentArtifactHash: crypto.createHash("sha256").update(parentArtifactBytes).digest("hex"),
        targets: [current], policy: null, asOf: AS_OF,
      });
    }
    expect(validateReconciledRewardsEvidenceHistory({ artifact, targets: [current] }).errors
      .some((error) => error.endsWith("RECONCILIATION_PREDECESSOR_CHAIN_TOO_DEEP"))).toBe(true);
  });
});
