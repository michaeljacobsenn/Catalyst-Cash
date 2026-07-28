import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  OFFICIAL_HOST_ATTESTATION_OWNERS,
  stableHash,
} from "./catalog-rewards-evidence-audit.mjs";
import {
  buildCatalogRecordEvidence,
  validateRecordEvidenceBinding,
} from "./catalog-record-evidence.mjs";
import { sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
import { REWARDS_EVIDENCE_RECEIPT } from "../src/modules/rewardsEvidenceReceipt.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const AS_OF = "2026-07-28T04:00:00.000Z";
const HASH_A = "a".repeat(64);
const HASH_B = "b".repeat(64);
let cachedArtifact;

function realArtifact() {
  cachedArtifact ||= buildCatalogRecordEvidence({ root: ROOT, asOf: AS_OF });
  return cachedArtifact;
}

function fixture() {
  const record = {
    surfaceId: "TEST_SURFACE",
    recordId: "test:record",
    value: {
      id: "test",
      amount: 25,
      source: "https://official.example/terms",
      status: "current",
    },
  };
  const proofPolicy = {
    adapterId: "generic-record-receipt-v1",
    riskCriticalProofUnits: ["/amount", "/id"],
    lifecycleProofUnits: [
      "/source",
      "/status",
      "receipt:expiresAt",
      "receipt:observedAt",
      "receipt:sourceAuthority",
    ],
    proofTargetHash: HASH_A,
  };
  const surface = {
    sourcePolicy: {
      authority: "official-test-operator",
      minimumAuthoritativeSources: 1,
    },
  };
  const observedAt = "2026-07-28T03:00:00.000Z";
  const binding = {
    schemaVersion: 1,
    adapterId: proofPolicy.adapterId,
    surfaceId: record.surfaceId,
    recordId: record.recordId,
    recordValueHash: sha256Canonical(record.value),
    proofTargetHash: proofPolicy.proofTargetHash,
    observedAt,
    expiresAt: "2026-07-29T03:00:00.000Z",
    sourceAuthority: surface.sourcePolicy.authority,
    sources: [{
      url: "https://official.example/terms",
      finalUrl: "https://official.example/terms",
      contentHash: HASH_A,
      captureHash: HASH_B,
      observedAt,
      redirectHosts: ["official.example"],
    }],
    coveredProofUnits: [
      ...proofPolicy.riskCriticalProofUnits,
      ...proofPolicy.lifecycleProofUnits,
    ].sort(),
    officialHostAttestations: [{
      hostname: "official.example",
      reviewedBy: OFFICIAL_HOST_ATTESTATION_OWNERS.reviewer,
      approvedBy: OFFICIAL_HOST_ATTESTATION_OWNERS.approver,
      evidenceHash: HASH_A,
    }],
  };
  return { record, proofPolicy, surface, binding };
}

describe("record-level catalog evidence", () => {
  it("enumerates every external record exactly once and keeps all 41 surfaces registered", async () => {
    const artifact = await realArtifact();
    expect(artifact.errors).toEqual([]);
    expect(artifact.surfaceCount).toBe(41);
    expect(artifact.externalRecordSurfaceCount).toBe(20);
    expect(artifact.externalRecordDenominator).toBe(3678);
    expect(artifact.rows).toHaveLength(3678);
    expect(new Set(artifact.rows.map((row) => row.surfaceId + "\u0000" + row.recordId)).size)
      .toBe(3678);
    expect(artifact.surfaceSummaries).toHaveLength(20);
    expect(artifact.surfaceSummaries.reduce((sum, surface) => sum + surface.denominator, 0))
      .toBe(3678);
  });

  it("reports raw evidence, debt, inaccessible records, and serving disposition separately", async () => {
    const artifact = await realArtifact();
    const states = artifact.evidenceStateCounts;
    expect(states.VERIFIED + states.EVIDENCE_DEBT + states.INACCESSIBLE).toBe(3678);
    expect(artifact.rawEvidence.numerator).toBe(states.VERIFIED);
    expect(artifact.rawEvidence.denominator).toBe(3678);
    expect(artifact.serving.receiptBacked).toBe(states.VERIFIED);
    expect(artifact.serving.withheld).toBe(states.EVIDENCE_DEBT + states.INACCESSIBLE);
    expect(artifact.serving.policyCovered).toBe(3678);
    expect(artifact.rows.every((row) =>
      !row.automaticMonetaryGuidanceEligible || row.state === "VERIFIED")).toBe(true);
    expect(artifact.partialEvidenceRecordCount).toBe(32);
    expect(artifact.automaticMonetaryGuidance).toEqual({
      eligible: 0,
      verifiedButIneligible: 0,
      withheldUnverified: 3678,
      denominator: 3678,
    });
    expect(artifact.rows.every((row) =>
      row.servingDisposition === (row.state === "VERIFIED" ? "RECEIPT_BACKED" : "WITHHOLD")))
      .toBe(true);
  });

  it("does not count embedded evidence labels or reachable URLs as record receipts", async () => {
    const artifact = await realArtifact();
    const loyalty = artifact.surfaceSummaries.find((surface) => surface.surfaceId === "LOYALTY_PROGRAMS");
    const cancellation = artifact.surfaceSummaries.find((surface) => surface.surfaceId === "CANCELLATION_LINKS");
    expect(loyalty.denominator).toBe(25);
    expect(loyalty.verified).toBe(0);
    expect(loyalty.evidenceDebt).toBe(25);
    expect(cancellation.denominator).toBe(202);
    expect(cancellation.verified).toBe(0);
    expect(cancellation.evidenceDebt).toBe(202);
  });

  it("preserves replayed rewards claim proofs without overstating complete record verification", async () => {
    const contract = JSON.parse(fs.readFileSync(path.join(ROOT, "catalog/surface-contract.json"), "utf8"));
    const rewardsSurface = contract.surfaces.find((surface) => surface.id === "REWARDS_CATALOG");
    expect(REWARDS_EVIDENCE_RECEIPT.surfaceContractHash).toBe(stableHash(rewardsSurface));
    const artifact = await realArtifact();
    const rewardRows = artifact.rows.filter((row) => row.surfaceId === "REWARDS_CATALOG");
    const verified = rewardRows.filter((row) => row.state === "VERIFIED");
    const partial = rewardRows.filter((row) => row.partialEvidence);
    expect(rewardRows).toHaveLength(324);
    expect(verified).toHaveLength(0);
    expect(partial).toHaveLength(Object.keys(REWARDS_EVIDENCE_RECEIPT.rows).length);
    expect(partial).toHaveLength(32);
    expect(partial.every((row) =>
      row.reasonCodes.includes("REQUIRED_RISK_FIELDS_INCOMPLETE")
      && row.reasonCodes.includes("OFFICIAL_HOST_ATTESTATION_INCOMPLETE"))).toBe(true);
    expect(rewardRows.every((row) => row.state === "EVIDENCE_DEBT")).toBe(true);
    expect(rewardRows.every((row) => !row.automaticMonetaryGuidanceEligible)).toBe(true);
  });

  it("accepts a complete, fresh, official-host-attested typed receipt", () => {
    const { record, proofPolicy, surface, binding } = fixture();
    expect(validateRecordEvidenceBinding({
      binding,
      record,
      proofPolicy,
      surface,
      asOf: AS_OF,
    })).toEqual([]);
  });

  it("rejects incomplete risk-field coverage and record-value drift", () => {
    const { record, proofPolicy, surface, binding } = fixture();
    const incomplete = structuredClone(binding);
    incomplete.coveredProofUnits = incomplete.coveredProofUnits.filter((unit) => unit !== "/amount");
    expect(validateRecordEvidenceBinding({
      binding: incomplete,
      record,
      proofPolicy,
      surface,
      asOf: AS_OF,
    })).toContain("REQUIRED_PROOF_UNITS_INCOMPLETE");

    const drifted = structuredClone(binding);
    drifted.recordValueHash = HASH_B;
    expect(validateRecordEvidenceBinding({
      binding: drifted,
      record,
      proofPolicy,
      surface,
      asOf: AS_OF,
    })).toContain("RECORD_VALUE_HASH_MISMATCH");
  });

  it("rejects stale receipts and incomplete or colliding official-host ownership", () => {
    const { record, proofPolicy, surface, binding } = fixture();
    const stale = structuredClone(binding);
    stale.expiresAt = "2026-07-28T02:00:00.000Z";
    expect(validateRecordEvidenceBinding({
      binding: stale,
      record,
      proofPolicy,
      surface,
      asOf: AS_OF,
    })).toContain("BINDING_STALE");

    const collision = structuredClone(binding);
    collision.officialHostAttestations[0].approvedBy =
      collision.officialHostAttestations[0].reviewedBy;
    expect(validateRecordEvidenceBinding({
      binding: collision,
      record,
      proofPolicy,
      surface,
      asOf: AS_OF,
    })).toContain("officialHostAttestations[0]:ATTESTATION_OWNERSHIP_INVALID");

    const missing = structuredClone(binding);
    missing.officialHostAttestations = [];
    expect(validateRecordEvidenceBinding({
      binding: missing,
      record,
      proofPolicy,
      surface,
      asOf: AS_OF,
    })).toContain("OFFICIAL_HOST_ATTESTATION_COVERAGE_INCOMPLETE");
  });

  it("tracks inaccessible evidence explicitly and keeps it ineligible", async () => {
    const artifact = await buildCatalogRecordEvidence({
      root: ROOT,
      asOf: AS_OF,
      inaccessibleRecords: [{
        surfaceId: "AI_PROVIDER_AND_PRICING_CATALOG",
        recordId: "ai-price:claude-haiku-4-5",
        reasonCode: "OFFICIAL_SOURCE_ACCESS_RESTRICTED",
        observedAt: "2026-07-28T03:00:00.000Z",
        sourceUrl: "https://www.anthropic.com/pricing",
      }],
    });
    const row = artifact.rows.find((candidate) =>
      candidate.surfaceId === "AI_PROVIDER_AND_PRICING_CATALOG"
      && candidate.recordId === "ai-price:claude-haiku-4-5");
    expect(row.state).toBe("INACCESSIBLE");
    expect(row.servingDisposition).toBe("WITHHOLD");
    expect(row.automaticMonetaryGuidanceEligible).toBe(false);
    expect(artifact.evidenceStateCounts.INACCESSIBLE).toBe(1);
  });

  it("cannot self-assert a release binding from an unsigned local object", async () => {
    const artifact = await buildCatalogRecordEvidence({
      root: ROOT,
      asOf: AS_OF,
      servingEnforcementReceipt: {
        recordContractHash: HASH_A,
        evidenceRowsHash: HASH_B,
        policy: "WITHHOLD_UNVERIFIED_MONETARY_GUIDANCE",
      },
    });
    expect(artifact.serving.releaseBound).toBe(false);
    expect(artifact.serving.safeServingNumerator).toBe(artifact.rawEvidence.numerator);
    expect(artifact.rawEvidence.fullCurrent).toBe(false);
  });
});
