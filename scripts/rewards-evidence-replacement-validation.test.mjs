import crypto from "node:crypto";

import { describe, expect, it } from "vitest";

import {
  canonicalRewardsEvidenceHistoryHash,
  currentRewardsParserExecution,
  reconcileRewardsEvidenceHistory,
  resolveGovernedRewardsEvidencePolicy,
} from "./rewards-evidence-reconciliation.mjs";
import { validateReconciledRewardsEvidenceHistory } from "./rewards-evidence-reconciliation-validation.mjs";

const AS_OF = "2026-09-16T17:00:00.000Z";

function parentInput(observation) {
  const parentArtifact = {
    observations: [observation],
    observationsHash: canonicalRewardsEvidenceHistoryHash([observation]),
    retainedHistory: [],
  };
  const parentArtifactBytes = JSON.stringify(parentArtifact);
  return {
    parentArtifact,
    parentArtifactBytes,
    parentArtifactHash: crypto.createHash("sha256").update(parentArtifactBytes).digest("hex"),
  };
}

function observation() {
  return {
    cardName: "Refresh Fixture",
    algorithmVersion: "rewards-semantic-evidence-v5",
    claimSetHash: "claims", rowFactHash: "facts", sourcePolicyHash: "policy",
    sourceUrl: "https://issuer.example/terms", observedAt: "2026-09-15T12:00:00.000Z",
    fetchStatus: "OK", semanticStatus: "EVIDENCE_DEBT",
    evidenceCapture: { captureHash: "capture-parent", payload: "parent" },
  };
}

describe("reconciled replacement preservation; synthetic preparation only", () => {
  it("retains changed current-v5 input as policy debt with its exact predecessor", () => {
    const parent = observation();
    const target = {
      cardName: parent.cardName,
      algorithmVersion: parent.algorithmVersion,
      claimSetHash: parent.claimSetHash,
      rowFactHash: parent.rowFactHash,
      sourcePolicyHash: parent.sourcePolicyHash,
      sourceUrl: parent.sourceUrl,
    };
    const replacement = {
      ...parent,
      observedAt: AS_OF,
      evidenceCapture: { captureHash: "capture-refresh", payload: "refresh" },
    };
    const input = parentInput(parent);
    const policy = resolveGovernedRewardsEvidencePolicy({
      parentObservations: [parent],
      targets: [target],
      parserExecution: currentRewardsParserExecution(),
    });
    const artifact = reconcileRewardsEvidenceHistory({
      ...input, targets: [target], policy, newObservations: [replacement], asOf: AS_OF,
    });

    expect(validateReconciledRewardsEvidenceHistory({
      artifact, parentArtifact: input.parentArtifact,
      parentArtifactHash: input.parentArtifactHash, targets: [target],
      // S3h: the referenced parent's exact bytes, from memory (no store).
      historyBytesBySha256: new Map([[input.parentArtifactHash, Buffer.from(input.parentArtifactBytes)]]), historyStorePaths: [],
    })).toEqual({ valid: true, errors: [] });
    expect(artifact.dispositions).toEqual([{
      cardName: parent.cardName,
      disposition: "SEMANTIC_SUCCESSOR_REQUIRED",
      retained: true,
    }]);
    expect(artifact.policyDebt).toEqual([expect.objectContaining({
      disposition: "SEMANTIC_SUCCESSOR_REQUIRED", observation: replacement,
    })]);
  });
});
