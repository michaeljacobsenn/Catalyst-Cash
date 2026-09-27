import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { runRewardsEvidenceAuditConstruction } from "./rewards-evidence-audit-run.mjs";
import {
  canonicalRewardsEvidenceHistoryHash,
  currentRewardsParserExecution,
  resolveGovernedRewardsEvidencePolicy,
} from "./rewards-evidence-reconciliation.mjs";
import { validateReconciledRewardsEvidenceHistory } from "./rewards-evidence-reconciliation-validation.mjs";

const AS_OF = "2026-09-16T17:00:00.000Z";

function parentObservation(index) {
  return {
    cardName: "Synthetic " + index,
    algorithmVersion: "rewards-semantic-evidence-v5",
    claimSetHash: "old-claims-" + index,
    rowFactHash: "old-facts-" + index,
    sourcePolicyHash: "old-policy-" + index,
    sourceUrl: "https://issuer.example/old/" + index,
    observedAt: "2026-09-15T12:00:00.000Z",
    fetchStatus: "OK",
    semanticStatus: "EVIDENCE_DEBT",
    evidenceCapture: { captureHash: "capture-" + index, payload: "immutable-" + index },
    retainedDebt: { reasonCodes: ["SYNTHETIC_DEBT_" + index] },
  };
}

function target(index) {
  return {
    cardName: "Synthetic " + index,
    algorithmVersion: "rewards-semantic-evidence-v6",
    claimSetHash: "new-claims-" + index,
    rowFactHash: "new-facts-" + index,
    sourcePolicyHash: "new-policy-" + index,
    sourceUrl: "https://issuer.example/new/" + index,
    cohort: "CANDIDATE",
  };
}

function fixture() {
  const observations = Array.from({ length: 20 }, (_entry, index) => parentObservation(index));
  const catalogDebt = [{ cardName: "Debt fixture", proposal: { autoPromotion: false }, reason: "retained" }];
  const existing = {
    observations,
    observationsHash: canonicalRewardsEvidenceHistoryHash(observations),
    catalogDebt,
    retainedHistory: [],
  };
  const parentArtifactBytes = JSON.stringify(existing);
  return {
    existing,
    parentArtifactBytes,
    parentArtifactHash: crypto.createHash("sha256").update(parentArtifactBytes).digest("hex"),
    targets: observations.map((entry, index) => index === 0
      ? { ...entry }
      : target(index)),
  };
}

function operations(writes, replacement, invalid, calls = {}) {
  return {
    algorithmVersion: "rewards-semantic-evidence-v6",
    allowedHosts: [], hostAttestationOwners: [], defaultLimit: 20,
    maxRedirects: 0, maxResponseBytes: 1, maxResponseHeaderBytes: 1,
    stableHash: canonicalRewardsEvidenceHistoryHash,
    surfaceContractHash: () => "surface-contract-fixture",
    validateArtifact: (artifact, _catalog, options) => {
      const history = validateReconciledRewardsEvidenceHistory({
        artifact,
        parentArtifact: options.historyParentArtifact,
        parentArtifactHash: options.historyParentArtifactHash,
        targets: options.historyTargets,
        historyStorePaths: options.historyStorePaths,
        historyBytesBySha256: options.historyBytesBySha256,
      });
      return {
        errors: history.errors, structuralErrors: history.errors,
        totalRowCount: 20, promotedRowCount: 0, verifiedPromotedCount: 0, promotedDebtCount: 0,
        exactCandidateDebtCount: 20, semanticallyVerifiedCandidateDebtCount: 0,
        unmatchedDebtCount: 0, observedRowCount: artifact.observations.length,
      };
    },
    observationMatchesTarget: () => false,
    observationFactSourceMatchesTarget: (observation) => observation.cardName === "Synthetic 0",
    selectCandidates: (targets) => { calls.select = (calls.select || 0) + 1; return [targets[0]]; },
    mapWithConcurrency: async (entries, _concurrency, mapper) => Promise.all(entries.map(mapper)),
    fetchObservation: async () => { calls.fetch = (calls.fetch || 0) + 1; return invalid ? { ...replacement, claimSetHash: "forged-replacement" } : replacement; },
    replayObservation: () => { calls.replay = (calls.replay || 0) + 1; return invalid ? { ...replacement, claimSetHash: "forged-replay" } : replacement; },
    buildCatalogDebt: () => [{ cardName: "Current debt", proposal: { autoPromotion: false } }],
    writeArtifact: (artifact) => writes.push(structuredClone(artifact)),
    log: () => {}, logError: () => {}, setExitCode: () => {},
  };
}

async function construct(mode, input, writes, invalid = false, calls = {}) {
  const replacement = {
    ...input.targets[0], observedAt: AS_OF, fetchStatus: "OK", semanticStatus: "EVIDENCE_DEBT",
    evidenceCapture: { captureHash: "replacement-capture", payload: "fresh" },
    retainedDebt: { reasonCodes: ["REPLACEMENT_DEBT"] },
  };
  // S3h: a TEST history store the write publishes its parent to.
  input.store ??= fs.mkdtempSync(path.join(os.tmpdir(), "s3h-audit-run-store-"));
  return runRewardsEvidenceAuditConstruction({
    options: {
      mode, generatedAt: AS_OF, concurrency: 1, timeoutMs: 1, historyStore: input.store,
      reconciliation: {
        parentArtifactBytes: input.parentArtifactBytes,
        parentArtifactHash: input.parentArtifactHash,
        policy: resolveGovernedRewardsEvidencePolicy({
          parentObservations: input.existing?.observations || [],
          targets: input.targets,
          parserExecution: currentRewardsParserExecution(),
        }),
      },
    },
    catalog: { version: "synthetic", REWARDS_CATALOG: {}, REWARDS_EVIDENCE: { rows: {} } },
    freshnessSlaDays: 1,
    targets: input.targets,
    existing: input.existing,
    operations: operations(writes, replacement, invalid, calls),
  });
}

describe("rewards evidence audit write and replay construction; in-memory synthetic transport", () => {
  for (const mode of ["write", "replay"]) {
    it(`${mode} reconciles before persistence and retains every predecessor observation, capture, timestamp, and debt`, async () => {
      const input = fixture();
      const writes = [];
      await construct(mode, input, writes);
      expect(writes).toHaveLength(1);
      const artifact = writes[0];
      expect(artifact.observations).toHaveLength(0);
      expect(artifact.retainedHistory).toHaveLength(20);
      expect(artifact.accounting).toMatchObject({
        parentObservationCount: 20, currentObservationCount: 0, missingCurrentTargetCount: 20,
      });
      expect(artifact.dispositions.filter((entry) => entry.disposition === "SEMANTIC_SUCCESSOR_REQUIRED")).toHaveLength(20);
      expect(artifact.dispositions.find((entry) => entry.cardName === "Synthetic 0"))
        .toEqual({ cardName: "Synthetic 0", disposition: "SEMANTIC_SUCCESSOR_REQUIRED", retained: true });
      expect(artifact.policyDebt).toHaveLength(1);
      for (const predecessor of input.existing.observations) {
        expect(artifact.retainedHistory.find((entry) => entry.observation.cardName === predecessor.cardName).observation)
          .toEqual(predecessor);
      }
      expect(artifact.retainedCatalogDebt).toEqual(input.existing.catalogDebt);
      expect(artifact.retainedCatalogDebtHash).toBe(canonicalRewardsEvidenceHistoryHash(input.existing.catalogDebt));
      expect(validateReconciledRewardsEvidenceHistory({ artifact, targets: input.targets, historyStorePaths: [input.store] }))
        .toEqual({ valid: true, errors: [] });
      // The parent was published to the store before the child was written.
      expect(artifact.predecessorReference.parentArtifactHash).toBe(input.parentArtifactHash);
      expect(fs.existsSync(path.join(input.store, input.parentArtifactHash + ".json"))).toBe(true);
    });
  }

  it.each(["write", "replay"])("refuses missing, duplicate, or altered parents before %s transport", async (mode) => {
    const makeMissing = () => ({ existing: null, parentArtifactBytes: null, parentArtifactHash: null, targets: fixture().targets });
    const makeDuplicate = () => {
      const input = fixture();
      input.existing.observations.push(structuredClone(input.existing.observations[0]));
      input.existing.observationsHash = canonicalRewardsEvidenceHistoryHash(input.existing.observations);
      input.parentArtifactBytes = JSON.stringify(input.existing);
      input.parentArtifactHash = crypto.createHash("sha256").update(input.parentArtifactBytes).digest("hex");
      return input;
    };
    const makeAltered = () => {
      const input = fixture();
      input.existing.observationsHash = "f".repeat(64);
      input.parentArtifactBytes = JSON.stringify(input.existing);
      input.parentArtifactHash = crypto.createHash("sha256").update(input.parentArtifactBytes).digest("hex");
      return input;
    };
    for (const [label, makeInput, message] of [
      ["missing", makeMissing, "byte-identified parent"],
      ["duplicate", makeDuplicate, "identities are invalid"],
      ["altered", makeAltered, "observations hash is invalid"],
    ]) {
      const writes = [], calls = {};
      await expect(construct(mode, makeInput(), writes, false, calls), label).rejects.toThrow(message);
      expect(calls, label).toEqual({});
      expect(writes, label).toEqual([]);
    }
  });

  it("refuses an invalid replacement before the in-memory persistence boundary", async () => {
    const input = fixture();
    const writes = [];
    await expect(construct("write", input, writes, true)).rejects.toThrow("replacement does not match");
    expect(writes).toEqual([]);
  });
});
