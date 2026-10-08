import fs from "node:fs";
import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it, vi } from "vitest";

import {
  OFFICIAL_HOST_ATTESTATION_OWNERS,
  stableHash,
} from "./catalog-rewards-evidence-audit.mjs";
import {
  buildCatalogRecordEvidence,
  hashCatalogRecordEvidenceState,
  validateRecordEvidenceBinding,
} from "./catalog-record-evidence.mjs";
import { sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
import { buildTypedRecordProofPolicy } from "./catalog-typed-record-adapters.mjs";
import { REWARDS_EVIDENCE_ALGORITHM_VERSION } from "./catalog-rewards-evidence-security.mjs";
import { REWARDS_EVIDENCE_RECEIPT } from "../src/modules/rewardsEvidenceReceipt.js";

import { adoptedExternalRecordCount } from "./catalog-record-supersession.mjs";
const historicalSelection = vi.hoisted(() => ({ receipt: null }));
vi.mock("../src/modules/rewardsEvidenceReceipt.js", async importOriginal => {
  const actual = await importOriginal();
  return { ...actual, REWARDS_EVIDENCE_RECEIPT: new Proxy({}, {
    get: (_target, key) => (historicalSelection.receipt || actual.REWARDS_EVIDENCE_RECEIPT)[key],
  }) };
});
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const historicalBytes = fs.readFileSync(path.join(ROOT, "scripts/test-fixtures/rewards-receipt-v5-46bf0f78.json"));
if (crypto.createHash("sha256").update(historicalBytes).digest("hex") !== "939d83295e8dc301f12426379cd8365206a2cfef315e0746cbee149cee295844") {
  throw new Error("HISTORICAL_REWARDS_RECEIPT_FIXTURE_HASH_MISMATCH");
}
const HISTORICAL_RECEIPT = JSON.parse(historicalBytes).receipt;
const EXTERNAL_RECORD_COUNT = adoptedExternalRecordCount({ root: ROOT, base: 2024 });
const AS_OF = REWARDS_EVIDENCE_RECEIPT.generatedAt;
const RECEIPT_ROW_COUNT = Object.keys(REWARDS_EVIDENCE_RECEIPT.rows).length;
const HASH_A = "a".repeat(64);
const HASH_B = "b".repeat(64);
let cachedArtifact;

function realArtifact() {
  cachedArtifact ||= buildCatalogRecordEvidence({ root: ROOT, asOf: AS_OF });
  return cachedArtifact;
}

function fixture() {
  const record = {
    surfaceId: "AI_PROVIDER_AND_PRICING_CATALOG",
    recordId: "ai-price:test-model",
    value: {
      modelId: "test-model",
      inputPerMillion: 0.25,
      outputPerMillion: 2,
    },
  };
  const proofPolicy = buildTypedRecordProofPolicy(record, {
    adapterContractHash: HASH_A,
  });
  const surface = {
    sourcePolicy: {
      authority: "official-provider-pricing",
      minimumAuthoritativeSources: 1,
    },
  };
  const observedAt = new Date(Date.parse(AS_OF) - 60 * 60_000).toISOString();
  const source = {
    url: "https://official.example/pricing",
    finalUrl: "https://official.example/pricing",
    contentHash: HASH_A,
    captureHash: HASH_B,
    observedAt,
    redirectHosts: ["official.example"],
  };
  const assertions = proofPolicy.requiredAssertions.map((assertion) => {
    const locator = "pricing-table " + assertion.proofUnit;
    return {
      entityKey: record.recordId,
      fieldPath: assertion.fieldPath,
      parser: "labelled-line-v1",
      proofUnit: assertion.proofUnit,
      valueHash: assertion.valueHash,
      sourceIndex: 0,
      sourceContentHash: source.contentHash,
      locator,
      locatorHash: sha256Canonical({
        sourceContentHash: source.contentHash,
        locator,
      }),
      valueType: assertion.type === "number" ? "number" : "string",
    };
  });
  const binding = {
    schemaVersion: 2,
    adapterId: proofPolicy.adapterId,
    adapterContractHash: proofPolicy.adapterContractHash,
    surfaceId: record.surfaceId,
    recordId: record.recordId,
    recordValueHash: sha256Canonical(record.value),
    proofTargetHash: proofPolicy.proofTargetHash,
    observedAt,
    expiresAt: new Date(Date.parse(observedAt) + 24 * 60 * 60_000).toISOString(),
    sourceAuthority: surface.sourcePolicy.authority,
    sources: [source],
    assertions,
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
  it("recognizes the published historical v5 semantic receipt without treating it as record authority", () => {
    expect(REWARDS_EVIDENCE_ALGORITHM_VERSION).toBe("rewards-semantic-evidence-v6");
    expect(HISTORICAL_RECEIPT.algorithmVersion).toBe("rewards-semantic-evidence-v5");
    expect(REWARDS_EVIDENCE_RECEIPT.algorithmVersion).toBe(REWARDS_EVIDENCE_ALGORITHM_VERSION);
    expect(REWARDS_EVIDENCE_RECEIPT.rows).toHaveProperty("Alliant Cashback Visa Signature Credit Card");
  });

  it("enumerates every external record exactly once and keeps all 41 surfaces registered", async () => {
    const artifact = await realArtifact();
    expect(artifact.errors).toEqual([]);
    expect(artifact.surfaceCount).toBe(41);
    expect(artifact.externalRecordSurfaceCount).toBe(19);
    expect(artifact.externalRecordDenominator).toBe(EXTERNAL_RECORD_COUNT);
    expect(artifact.rows).toHaveLength(EXTERNAL_RECORD_COUNT);
    expect(new Set(artifact.rows.map((row) => row.surfaceId + "\u0000" + row.recordId)).size)
      .toBe(EXTERNAL_RECORD_COUNT);
    expect(artifact.surfaceSummaries).toHaveLength(19);
    expect(artifact.surfaceSummaries.reduce((sum, surface) => sum + surface.denominator, 0))
      .toBe(EXTERNAL_RECORD_COUNT);
    expect(artifact.surfaceSummaries.find((surface) =>
      surface.surfaceId === "SUBSCRIPTION_SAVINGS_PROVIDER_CATALOG")).toMatchObject({
        denominator: 0,
        emptyActiveFrontier: true,
        fullyCurrent: false,
      });
    expect(artifact.nonExternalMaintenance).toMatchObject({
      surfaceCount: 22,
      currentSurfaceCount: 0,
      evidenceDebtSurfaceCount: 22,
      receiptValidationErrorSurfaceCount: 0,
    });
    expect(artifact.maintenanceReclassification).toMatchObject({
      reclassifiedUnitCount: 1654,
      sourceExternalRecordCount: 3678,
      targetExternalRecordCount: EXTERNAL_RECORD_COUNT,
      errors: [],
    });
    expect(artifact.evidenceCurrentness).toEqual({
      currentSurfaceCount: 0,
      surfaceDenominator: 41,
      percent: 0,
      fullCurrent: false,
    });
  });

  it("binds the evidence generation timestamp and row state into one closure hash", async () => {
    const artifact = await realArtifact();
    expect(artifact.evidenceRowsHash).toBe(hashCatalogRecordEvidenceState({
      generatedAt: artifact.generatedAt,
      rows: artifact.rows,
    }));

    const replayedAt = new Date(Date.parse(artifact.generatedAt) + 1).toISOString();
    expect(hashCatalogRecordEvidenceState({
      generatedAt: replayedAt,
      rows: artifact.rows,
    })).not.toBe(artifact.evidenceRowsHash);

    const changedRows = structuredClone(artifact.rows);
    changedRows[0].reasonCodes = ["STATE_TAMPER_TEST"];
    expect(hashCatalogRecordEvidenceState({
      generatedAt: artifact.generatedAt,
      rows: changedRows,
    })).not.toBe(artifact.evidenceRowsHash);
  });

  it("reports raw evidence, debt, inaccessible records, and serving disposition separately", async () => {
    const artifact = await realArtifact();
    const states = artifact.evidenceStateCounts;
    expect(states.VERIFIED + states.EVIDENCE_DEBT + states.INACCESSIBLE).toBe(EXTERNAL_RECORD_COUNT);
    expect(artifact.rawEvidence.numerator).toBe(states.VERIFIED);
    expect(artifact.rawEvidence.denominator).toBe(EXTERNAL_RECORD_COUNT);
    expect(artifact.serving.receiptBacked).toBe(states.VERIFIED);
    expect(artifact.serving.withheld).toBe(states.EVIDENCE_DEBT + states.INACCESSIBLE);
    expect(artifact.serving.policyCovered).toBe(EXTERNAL_RECORD_COUNT);
    expect(artifact.rows.every((row) =>
      !row.automaticMonetaryGuidanceEligible || row.state === "VERIFIED")).toBe(true);
    // The receipt retains fifteen rows, but the whole current artifact fails
    // verification. Presence alone grants neither partial evidence nor monetary authority.
    expect(RECEIPT_ROW_COUNT).toBe(15);
    expect(artifact.partialEvidenceRecordCount).toBe(0);
    expect(artifact.rows.filter(row => row.surfaceId === "REWARDS_CATALOG"
      && row.reasonCodes.includes("REWARDS_EVIDENCE_ARTIFACT_STALE"))).toHaveLength(324);
    expect(artifact.automaticMonetaryGuidance).toEqual({
      eligible: 0,
      verifiedButIneligible: 0,
      withheldUnverified: EXTERNAL_RECORD_COUNT,
      denominator: EXTERNAL_RECORD_COUNT,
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

  it("withholds retained rewards receipt rows when parser semantics invalidate their binding", async () => {
    const contract = JSON.parse(fs.readFileSync(path.join(ROOT, "catalog/surface-contract.json"), "utf8"));
    const rewardsSurface = contract.surfaces.find((surface) => surface.id === "REWARDS_CATALOG");
    expect(REWARDS_EVIDENCE_RECEIPT.surfaceContractHash).toBe(stableHash(rewardsSurface));
    historicalSelection.receipt = HISTORICAL_RECEIPT;
    try {
      const artifact = await buildCatalogRecordEvidence({ root: ROOT, asOf: AS_OF });
      const rewardRows = artifact.rows.filter((row) => row.surfaceId === "REWARDS_CATALOG");
      const verified = rewardRows.filter((row) => row.state === "VERIFIED");
      const partial = rewardRows.filter((row) => row.partialEvidence);
      expect(rewardRows).toHaveLength(324);
      expect(verified).toHaveLength(0);
      expect(partial).toHaveLength(0);
      expect(RECEIPT_ROW_COUNT).toBe(15);
      expect(rewardRows.filter((row) => row.reasonCodes.includes("REWARDS_EVIDENCE_ARTIFACT_STALE")))
        .toHaveLength(324);
      expect(rewardRows.filter((row) => row.reasonCodes.includes("REWARDS_RECEIPT_BINDING_INVALID")))
        .toHaveLength(RECEIPT_ROW_COUNT);
      expect(rewardRows.filter((row) => row.reasonCodes.includes("RECEIPT_MISSING")))
        .toHaveLength(0);
      expect(rewardRows.filter((row) => row.reasonCodes.includes("EMBEDDED_EVIDENCE_STATUS_NOT_VERIFIED")))
        .toHaveLength(0);
      expect(rewardRows.every((row) => row.state === "EVIDENCE_DEBT")).toBe(true);
      expect(rewardRows.every((row) => !row.automaticMonetaryGuidanceEligible)).toBe(true);
    } finally {
      historicalSelection.receipt = null;
    }
  });

  it("accepts a complete, fresh, official-host-attested typed receipt", () => {
    const { record, proofPolicy, surface, binding } = fixture();
    expect(validateRecordEvidenceBinding({
      binding,
      record,
      proofPolicy,
      surface,
      freshnessSlaDays: 7,
      asOf: AS_OF,
    })).toEqual([]);
  });

  it("rejects incomplete risk-field coverage and record-value drift", () => {
    const { record, proofPolicy, surface, binding } = fixture();
    const incomplete = structuredClone(binding);
    incomplete.assertions = incomplete.assertions.slice(1);
    expect(validateRecordEvidenceBinding({
      binding: incomplete,
      record,
      proofPolicy,
      surface,
      freshnessSlaDays: 7,
      asOf: AS_OF,
    })).toContain("REQUIRED_FIELD_ASSERTIONS_INCOMPLETE");

    const drifted = structuredClone(binding);
    drifted.recordValueHash = HASH_B;
    expect(validateRecordEvidenceBinding({
      binding: drifted,
      record,
      proofPolicy,
      surface,
      freshnessSlaDays: 7,
      asOf: AS_OF,
    })).toContain("RECORD_VALUE_HASH_MISMATCH");
  });

  it("rejects stale or boundary-expired receipts and incomplete or colliding official-host ownership", () => {
    const { record, proofPolicy, surface, binding } = fixture();
    const stale = structuredClone(binding);
    stale.expiresAt = new Date(Date.parse(AS_OF) - 1).toISOString();
    expect(validateRecordEvidenceBinding({
      binding: stale,
      record,
      proofPolicy,
      surface,
      freshnessSlaDays: 7,
      asOf: AS_OF,
    })).toContain("BINDING_STALE");

    const boundaryExpired = structuredClone(binding);
    boundaryExpired.expiresAt = AS_OF;
    expect(validateRecordEvidenceBinding({
      binding: boundaryExpired,
      record,
      proofPolicy,
      surface,
      freshnessSlaDays: 7,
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
      freshnessSlaDays: 7,
      asOf: AS_OF,
    })).toContain("officialHostAttestations[0]:ATTESTATION_OWNERSHIP_INVALID");

    const missing = structuredClone(binding);
    missing.officialHostAttestations = [];
    expect(validateRecordEvidenceBinding({
      binding: missing,
      record,
      proofPolicy,
      surface,
      freshnessSlaDays: 7,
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

  it("rejects caller-constructed native preparation objects before record evidence construction", async () => {
    await expect(buildCatalogRecordEvidence({
      root: ROOT,
      asOf: AS_OF,
      nativeReceiptBridge: { type: "authenticated-native-rewards-preparation" },
    })).rejects.toThrow("authenticated native capability");
  });

  it("rejects caller-constructed joined evidence and conflicting native inputs", async () => {
    await expect(buildCatalogRecordEvidence({
      root: ROOT, asOf: AS_OF,
      authenticatedRewardsConsumerEvidence: { type: "authenticated-rewards-consumer-evidence" },
    })).rejects.toThrow("authenticated rewards consumer evidence");
    await expect(buildCatalogRecordEvidence({
      root: ROOT, asOf: AS_OF,
      authenticatedRewardsConsumerEvidence: { type: "authenticated-rewards-consumer-evidence" },
      nativeReceiptBridge: { type: "authenticated-native-rewards-preparation" },
    })).rejects.toThrow("choose one");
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
