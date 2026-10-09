import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { beforeAll, describe, expect, it } from "vitest";

import { sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
import {
  buildNonExternalMaintenanceContract,
  evaluateNonExternalMaintenance as evaluateMaintenance,
} from "./catalog-non-external-maintenance.mjs";
import {
  buildNonExternalMaintenanceProofBridge,
  buildNonExternalMaintenanceTargetSet,
  describeNonExternalMaintenanceProofRequirements,
  serializeNonExternalMaintenanceProofBridge,
  validateNonExternalMaintenanceProofBundle,
} from "./catalog-non-external-maintenance-proof.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const AS_OF = "2026-07-28T04:00:00.000Z";
const OBSERVED_AT = "2026-07-28T03:00:00.000Z";
const REVIEWED_AT = "2026-07-28T02:00:00.000Z";
const APPROVED_AT = "2026-07-28T02:30:00.000Z";
const REGISTRY = JSON.parse(
  fs.readFileSync(path.join(ROOT, "catalog/maintenance-surface-registry.json"), "utf8"),
);
const CONTRACT = JSON.parse(
  fs.readFileSync(path.join(ROOT, "catalog/surface-contract.json"), "utf8"),
);
const POLICY = JSON.parse(
  fs.readFileSync(path.join(ROOT, "catalog/non-external-maintenance-policies-v1.json"), "utf8"),
);
const SEMANTIC_REGISTRY = JSON.parse(
  fs.readFileSync(path.join(ROOT, "catalog/stale-table-registry.json"), "utf8"),
);

function evaluateNonExternalMaintenance(options) {
  return evaluateMaintenance({ policy: POLICY, ...options });
}

let TARGET_SET;
let PROOF_REQUIREMENTS;
let PROOF_DOCUMENTS;
let VALID_BRIDGE;

function canonicalBytes(value) {
  return Buffer.from(JSON.stringify(value, null, 2) + "\n", "utf8");
}

function verificationResult(requirement) {
  const result = {
    schemaVersion: 1,
    type: "catalog-non-external-maintenance-verification-result",
    surfaceId: requirement.surfaceId,
    policyId: requirement.policyId,
    assertion: requirement.assertion,
    maintainedValueHash: requirement.maintainedValueHash,
    targetSetHash: requirement.targetSetHash,
    result: "PASS",
    summary: "Verified the exact target and assertion.",
    verifier: "catalog-maintenance-proof-test",
  };
  return {
    ...result,
    artifactHash: sha256Canonical(result),
  };
}

function proofDocument(requirement) {
  return {
    schemaVersion: 1,
    type: "catalog-non-external-maintenance-assertion-proof",
    surfaceId: requirement.surfaceId,
    maintenanceClass: requirement.maintenanceClass,
    policyId: requirement.policyId,
    gateContractHash: requirement.gateContractHash,
    targetKind: requirement.targetKind,
    maintainedValueHash: requirement.maintainedValueHash,
    assertion: requirement.assertion,
    decision: "PASS",
    observedAt: OBSERVED_AT,
    reviewer: requirement.reviewerApproverRequired ? {
      actorId: "reviewer:" + requirement.surfaceId,
      role: requirement.reviewerRole,
      reviewedAt: REVIEWED_AT,
    } : null,
    approval: requirement.reviewerApproverRequired ? {
      actorId: "approver:" + requirement.surfaceId,
      role: requirement.approverRole,
      approvedAt: APPROVED_AT,
    } : null,
    evidence: {
      mediaType: "application/json",
      body: canonicalBytes(verificationResult(requirement)).toString("utf8"),
    },
  };
}

function proofDocuments(mutate) {
  return PROOF_REQUIREMENTS.map((requirement, index) => {
    const document = proofDocument(requirement);
    mutate?.(document, requirement, index);
    return canonicalBytes(document);
  });
}

function rehashBundle(bundle) {
  const base = { ...bundle };
  delete base.bundleCanonicalHash;
  bundle.bundleCanonicalHash = sha256Canonical(base);
  return bundle;
}

beforeAll(() => {
  const policyContract = buildNonExternalMaintenanceContract({
    root: ROOT,
    registry: REGISTRY,
    contract: CONTRACT,
    policy: POLICY,
    semanticRegistry: SEMANTIC_REGISTRY,
  });
  TARGET_SET = buildNonExternalMaintenanceTargetSet({
    root: ROOT,
    policyContract,
    policy: POLICY,
    contract: CONTRACT,
  });
  PROOF_REQUIREMENTS = describeNonExternalMaintenanceProofRequirements(TARGET_SET);
  PROOF_DOCUMENTS = proofDocuments();
  VALID_BRIDGE = buildNonExternalMaintenanceProofBridge({
    targetSet: TARGET_SET,
    generatedAt: OBSERVED_AT,
    proofDocuments: PROOF_DOCUMENTS,
  });
}, 180_000);

describe("non-external catalog maintenance contracts", () => {
  it("closes all 22 non-external surfaces with class-specific enforceable gates", () => {
    const result = buildNonExternalMaintenanceContract({ root: ROOT });
    expect(result.errors).toEqual([]);
    expect(result.surfaceCount).toBe(22);
    expect(result.policyConfiguredSurfaceCount).toBe(22);
    expect(result.surfaceSummaries.every((surface) =>
      surface.policyConfigured && !surface.current && surface.state === "POLICY_READY")).toBe(true);
    expect(result.classSummaries).toEqual({
      ASSET: { surfaceCount: 2, policyConfigured: 2, current: 0, evidenceDebt: 2 },
      DERIVED_DELIVERY: { surfaceCount: 3, policyConfigured: 3, current: 0, evidenceDebt: 3 },
      DETERMINISTIC_POLICY: { surfaceCount: 8, policyConfigured: 8, current: 0, evidenceDebt: 8 },
      EDITORIAL_OR_BUSINESS: { surfaceCount: 7, policyConfigured: 7, current: 0, evidenceDebt: 7 },
      INACTIVE_FUTURE: { surfaceCount: 0, policyConfigured: 0, current: 0, evidenceDebt: 0 },
      REPLICA: { surfaceCount: 2, policyConfigured: 2, current: 0, evidenceDebt: 2 },
    });
  });

  it("derives exact targets for every maintenance class without treating brand data as an asset surface", () => {
    const targets = [...new Map(PROOF_REQUIREMENTS.map((requirement) => [
      requirement.surfaceId,
      requirement,
    ])).values()];
    expect(targets).toHaveLength(22);
    expect(targets.filter((target) => target.targetKind === "ASSET_ROSTER")).toHaveLength(2);
    expect(targets.filter((target) => target.targetKind === "DERIVATION_OUTPUT")).toHaveLength(3);
    expect(targets.filter((target) => target.targetKind === "SERVED_CONFIG_SET")).toHaveLength(15);
    expect(targets.filter((target) => target.targetKind === "REPLICA_PARITY")).toHaveLength(2);
    expect(targets.every((target) => /^[a-f0-9]{64}$/.test(target.maintainedValueHash))).toBe(true);
    expect(targets.find((target) => target.surfaceId === "BRAND_ASSET_REGISTRY")?.targetKind)
      .toBe("SERVED_CONFIG_SET");
    expect(targets.find((target) => target.surfaceId === "CARD_ART")?.targetKind)
      .toBe("ASSET_ROSTER");
  });

  it("binds both reclassified surfaces to deterministic config policy without external facts", () => {
    for (const surfaceId of ["BRAND_ASSET_REGISTRY", "MERCHANT_DATABASE"]) {
      const surface = CONTRACT.surfaces.find((candidate) => candidate.id === surfaceId);
      expect(surface).toMatchObject({
        classification: "derived",
        sources: {
          minimumPrimarySources: 0,
          officialOnly: false,
          singleSourcePolicy: "not-applicable",
        },
        execution: {
          upkeepExecutor: "deterministic-runtime-parity",
          expansionExecutor: "deterministic-census",
          aiResearchPolicy: "forbidden",
        },
      });
      expect(surface.factSchema.requiredFactFields.every((field) =>
        field.provenance === "deterministic-derived")).toBe(true);
      expect(surface.lifecycleSchema.every((field) =>
        ["business-approval", "deterministic-derived"].includes(field.provenance))).toBe(true);
      expect(Object.values(surface.signalRoles).some((role) =>
        role.role === "CANONICAL_FACT")).toBe(false);
    }
    const brand = CONTRACT.surfaces.find((surface) => surface.id === "BRAND_ASSET_REGISTRY");
    const merchant = CONTRACT.surfaces.find((surface) => surface.id === "MERCHANT_DATABASE");
    expect(brand.signalRoles["asset-group:brand-binaries"]).toEqual({ role: "ASSET" });
    expect(brand.signalRoles["payload:BRAND_ASSET_REGISTRY"])
      .toEqual({ role: "CANONICAL_DETERMINISTIC" });
    expect(merchant.signalRoles["collection:src/modules/merchantDatabase.js#MERCHANT_DATABASE"])
      .toEqual({ role: "CANONICAL_DETERMINISTIC" });
  });

  it.each([
    [
      "external classification",
      (surface) => { surface.classification = "external"; },
      "MERCHANT_DATABASE:DETERMINISTIC_POLICY_EXTERNAL_CLASSIFICATION_FORBIDDEN",
    ],
    [
      "positive source minimum",
      (surface) => { surface.sources.minimumPrimarySources = 1; },
      "MERCHANT_DATABASE:DETERMINISTIC_POLICY_SOURCE_MINIMUM_FORBIDDEN",
    ],
    [
      "AI external research execution",
      (surface) => { surface.execution.upkeepExecutor = "ai-external-research"; },
      "MERCHANT_DATABASE:DETERMINISTIC_POLICY_AI_EXTERNAL_RESEARCH_FORBIDDEN",
    ],
    [
      "source-content required facts",
      (surface) => { surface.factSchema.requiredFactFields[1].provenance = "source-content"; },
      "MERCHANT_DATABASE:DETERMINISTIC_POLICY_SOURCE_CONTENT_FACT_FORBIDDEN",
    ],
    [
      "external lifecycle provenance",
      (surface) => { surface.lifecycleSchema[0].provenance = "evidence-metadata"; },
      "MERCHANT_DATABASE:DETERMINISTIC_POLICY_EXTERNAL_LIFECYCLE_PROVENANCE_FORBIDDEN",
    ],
    [
      "canonical external fact signals",
      (surface) => {
        surface.signalRoles["collection:src/modules/merchantDatabase.js#MERCHANT_DATABASE"]
          .role = "CANONICAL_FACT";
      },
      "MERCHANT_DATABASE:DETERMINISTIC_POLICY_CANONICAL_FACT_SIGNAL_FORBIDDEN",
    ],
  ])("rejects deterministic-policy cross-contract drift: %s", (_label, mutate, expectedError) => {
    const contract = structuredClone(CONTRACT);
    mutate(contract.surfaces.find((surface) => surface.id === "MERCHANT_DATABASE"));
    const result = buildNonExternalMaintenanceContract({
      root: ROOT,
      registry: REGISTRY,
      contract,
      policy: POLICY,
      semanticRegistry: SEMANTIC_REGISTRY,
    });
    expect(result.errors).toContain(expectedError);
    expect(result.policyConfiguredSurfaceCount).toBe(0);
  });

  it("rejects canonical external fact roles in the semantic registry for deterministic policy", () => {
    const semanticRegistry = structuredClone(SEMANTIC_REGISTRY);
    semanticRegistry.entries.find((entry) =>
      entry.surface === "BRAND_ASSET_REGISTRY"
      && entry.path === "worker/src/lib/brandResolution.js"
      && entry.binding === "SERVER_MERCHANT_DOMAINS").coverageRole = "CANONICAL_FACT";
    const result = buildNonExternalMaintenanceContract({
      root: ROOT,
      registry: REGISTRY,
      contract: CONTRACT,
      policy: POLICY,
      semanticRegistry,
    });
    expect(result.errors).toContain(
      "BRAND_ASSET_REGISTRY:DETERMINISTIC_POLICY_SEMANTIC_CANONICAL_FACT_FORBIDDEN",
    );
    expect(result.policyConfiguredSurfaceCount).toBe(0);
  });

  it("does not mislabel policy-ready surfaces current without a proof package", () => {
    const result = evaluateNonExternalMaintenance({
      root: ROOT,
      asOf: AS_OF,
      receipts: [],
    });
    expect(result.currentSurfaceCount).toBe(0);
    expect(result.evidenceDebtSurfaceCount).toBe(22);
    expect(result.surfaces.every((surface) => surface.state === "EVIDENCE_DEBT")).toBe(true);
  });

  it("accepts a complete census-derived, hash-closed proof package", () => {
    const result = evaluateNonExternalMaintenance({
      root: ROOT,
      asOf: AS_OF,
      receipts: VALID_BRIDGE,
    });
    expect(result.errors).toEqual([]);
    expect(result.currentSurfaceCount).toBe(22);
    expect(result.evidenceDebtSurfaceCount).toBe(0);
    expect(Object.values(result.classSummaries).every((summary) =>
      summary.current === summary.surfaceCount)).toBe(true);
    expect(VALID_BRIDGE).toMatchObject({ receiptCount: 22, proofCount: 72 });
  });

  it("replays an immutable bundle only through the current target capability", () => {
    const replayed = validateNonExternalMaintenanceProofBundle(
      serializeNonExternalMaintenanceProofBridge(VALID_BRIDGE),
      { targetSet: TARGET_SET, asOf: AS_OF },
    );
    const result = evaluateNonExternalMaintenance({
      root: ROOT,
      asOf: AS_OF,
      receipts: replayed,
    });
    expect(result.currentSurfaceCount).toBe(22);
    expect(() => serializeNonExternalMaintenanceProofBridge({ ...VALID_BRIDGE }))
      .toThrow("validated hash-closed proof capability");
  });

  it("rejects arbitrary hash-shaped receipt JSON even when copied from a valid package", () => {
    const rawReceipts = serializeNonExternalMaintenanceProofBridge(VALID_BRIDGE).receipts;
    expect(rawReceipts.every((receipt) =>
      /^[a-f0-9]{64}$/.test(receipt.maintainedValueHash)
      && receipt.assertions.every((assertion) => /^[a-f0-9]{64}$/.test(assertion.evidenceHash))))
      .toBe(true);
    const result = evaluateNonExternalMaintenance({
      root: ROOT,
      asOf: AS_OF,
      receipts: rawReceipts,
    });
    expect(result.currentSurfaceCount).toBe(0);
    expect(result.evidenceDebtSurfaceCount).toBe(22);
    expect(result.surfaces.every((surface) =>
      surface.errors.includes("UNTRUSTED_MAINTENANCE_PROOF_PACKAGE"))).toBe(true);
  });

  it("rejects an arbitrary artifact hash even when the proof JSON is otherwise complete", () => {
    const forged = proofDocuments((document, requirement) => {
      if (requirement.surfaceId !== "MERCHANT_DATABASE"
        || requirement.assertion !== "APPROVED_CONFIG_HASH") return;
      const body = JSON.parse(document.evidence.body);
      body.artifactHash = "f".repeat(64);
      document.evidence.body = canonicalBytes(body).toString("utf8");
    });
    expect(() => buildNonExternalMaintenanceProofBridge({
      targetSet: TARGET_SET,
      generatedAt: OBSERVED_AT,
      proofDocuments: forged,
    })).toThrow("target-bound self-hashed verification result");
  });

  it("rejects a wrong maintained target even when attacker-controlled bundle hashes are recomputed", () => {
    const bundle = serializeNonExternalMaintenanceProofBridge(VALID_BRIDGE);
    bundle.receipts.find((receipt) => receipt.surfaceId === "MERCHANT_DATABASE")
      .maintainedValueHash = "f".repeat(64);
    rehashBundle(bundle);
    expect(() => validateNonExternalMaintenanceProofBundle(bundle, {
      targetSet: TARGET_SET,
      asOf: AS_OF,
    })).toThrow("exact census-derived target");
  });

  it("rejects a proof reused across assertions", () => {
    const bundle = serializeNonExternalMaintenanceProofBridge(VALID_BRIDGE);
    const receipt = bundle.receipts.find((candidate) =>
      candidate.surfaceId === "CATALOG_ENDPOINT_ALLOWLIST");
    receipt.assertions[1].evidenceHash = receipt.assertions[0].evidenceHash;
    rehashBundle(bundle);
    expect(() => validateNonExternalMaintenanceProofBundle(bundle, {
      targetSet: TARGET_SET,
      asOf: AS_OF,
    })).toThrow(/unresolved, forged, or reused/);
  });

  it("treats expiresAt equal to asOf as expired", () => {
    const boundary = "2026-07-29T03:00:00.000Z";
    const oneDayIds = POLICY.surfaces
      .filter((surface) => surface.reviewCadenceDays === 1)
      .map((surface) => surface.surfaceId);
    const before = evaluateNonExternalMaintenance({
      root: ROOT,
      asOf: "2026-07-29T02:59:59.999Z",
      receipts: VALID_BRIDGE,
    });
    const atBoundary = evaluateNonExternalMaintenance({
      root: ROOT,
      asOf: boundary,
      receipts: VALID_BRIDGE,
    });
    const earlierReviewExpiry = POLICY.surfaces.filter((surface) => surface.reviewCadenceDays === 1
      && surface.maintenanceClass === "EDITORIAL_OR_BUSINESS").length;
    expect(before.currentSurfaceCount).toBe(22 - earlierReviewExpiry);
    expect(atBoundary.currentSurfaceCount).toBe(22 - oneDayIds.length);
    for (const surfaceId of oneDayIds) {
      expect(atBoundary.surfaces.find((surface) => surface.surfaceId === surfaceId)?.errors)
        .toContain(surfaceId + ":RECEIPT_EXPIRED");
    }
  });

  it("rejects missing independent approval and same-actor approval", () => {
    const missing = proofDocuments((document, requirement) => {
      if (requirement.surfaceId === "PLAN_CATALOG"
        && requirement.assertion === "APPROVED_ARTIFACT_HASH") {
        document.approval = null;
      }
    });
    expect(() => buildNonExternalMaintenanceProofBridge({
      targetSet: TARGET_SET,
      generatedAt: OBSERVED_AT,
      proofDocuments: missing,
    })).toThrow("missing distinct proof-bound reviewer and approver ownership");

    const sameActor = proofDocuments((document, requirement) => {
      if (requirement.surfaceId === "PLAN_CATALOG"
        && requirement.assertion === "APPROVED_ARTIFACT_HASH") {
        document.approval.actorId = document.reviewer.actorId;
      }
    });
    expect(() => buildNonExternalMaintenanceProofBridge({
      targetSet: TARGET_SET,
      generatedAt: OBSERVED_AT,
      proofDocuments: sameActor,
    })).toThrow("missing distinct proof-bound reviewer and approver ownership");
  });

  it("pins each replica to its one audited canonical surface", () => {
    const policy = structuredClone(POLICY);
    policy.surfaces.find((surface) => surface.surfaceId === "LEGACY_MERCHANT_CATEGORY_MAP")
      .canonicalSurfaceIds = ["VALUATIONS"];
    const result = buildNonExternalMaintenanceContract({
      root: ROOT,
      registry: REGISTRY,
      contract: CONTRACT,
      policy,
    });
    expect(result.errors).toContain(
      "LEGACY_MERCHANT_CATEGORY_MAP:REPLICA_CANONICAL_TARGET_MISMATCH",
    );
  });

  it("rejects editorial reviewer and approver ownership overlap", () => {
    const policy = structuredClone(POLICY);
    const row = policy.surfaces.find((surface) => surface.surfaceId === "PLAN_CATALOG");
    row.approverRole = row.reviewerRole;
    const result = buildNonExternalMaintenanceContract({
      root: ROOT,
      registry: REGISTRY,
      contract: CONTRACT,
      policy,
    });
    expect(result.errors).toContain("PLAN_CATALOG:REVIEWER_APPROVER_OVERLAP");
  });

  it("fails closure when a new upkeep-bearing surface lacks a policy", () => {
    const registry = structuredClone(REGISTRY);
    registry.surfaces.push({
      surfaceId: "UNCLASSIFIED_MAINTENANCE_SURFACE",
      maintenanceClass: "DETERMINISTIC_POLICY",
      maintenanceGate: "deterministic-regression-and-parity",
    });
    const contract = structuredClone(CONTRACT);
    contract.surfaces.push({
      id: "UNCLASSIFIED_MAINTENANCE_SURFACE",
      owner: "test-owner",
      risk: "low",
      classification: "derived",
      maintenanceAdapter: "test-adapter",
      evidenceClass: "test",
      freshness: { tightDays: 1, slowDays: 7 },
      delivery: ["app-bundle"],
      signals: ["input:test"],
      signalRoles: { "input:test": { role: "CANONICAL_DETERMINISTIC" } },
      execution: { activationPolicy: "active" },
    });
    const result = buildNonExternalMaintenanceContract({
      root: ROOT,
      registry,
      contract,
      policy: POLICY,
    });
    expect(result.errors).toContain("NON_EXTERNAL_POLICY_SURFACE_CLOSURE_MISMATCH");
    expect(result.policyConfiguredSurfaceCount).toBe(0);
  });
});

describe("curated picker approval boundary", () => {
  it("requires editorial review without inventing a canonical replica", () => {
    const row = POLICY.surfaces.find((surface) => surface.surfaceId === "ISSUER_CARD_PICKER");
    expect(row).toMatchObject({ maintenanceClass: "EDITORIAL_OR_BUSINESS",
      policyId: "editorial-business-approval-v1", canonicalSurfaceIds: [], reviewCadenceDays: 1 });
    expect(row.reviewerRole).not.toBe(row.approverRole);
    expect(PROOF_REQUIREMENTS.filter((r) => r.surfaceId === row.surfaceId).map((r) => r.assertion).sort())
      .toEqual(["APPROVED_ARTIFACT_HASH", "DELIVERY_PARITY", "SCHEDULED_REVIEW"]);
  });

  it.each(["missing", "self-approved", "stale", "old-policy"])("rejects %s picker proof", (mode) => {
    // Synthetic actors exist only in this isolated proof fixture, never in receipts on disk.
    const documents = proofDocuments((document, requirement) => {
      if (requirement.surfaceId !== "ISSUER_CARD_PICKER") return;
      if (mode === "missing") { document.reviewer = null; document.approval = null; }
      if (mode === "self-approved") document.approval.actorId = document.reviewer.actorId;
      if (mode === "stale") {
        document.reviewer.reviewedAt = "2026-07-26T02:00:00.000Z";
        document.approval.approvedAt = "2026-07-26T02:30:00.000Z";
      }
      if (mode === "old-policy") {
        document.maintenanceClass = "REPLICA";
        document.policyId = "canonical-replica-v1";
      }
    });
    expect(() => buildNonExternalMaintenanceProofBridge({
      targetSet: TARGET_SET, generatedAt: OBSERVED_AT, proofDocuments: documents,
    })).toThrow();
  });

  it("does not make the picker current without approved proof", () => {
    const result = evaluateNonExternalMaintenance({ root: ROOT, asOf: AS_OF, receipts: [] });
    expect(result.surfaces.find((row) => row.surfaceId === "ISSUER_CARD_PICKER").current).toBe(false);
  });
});

describe("picker receipt migration and review expiry", () => {
  it("rejects a prior replica receipt even after the bundle hash is recomputed", () => {
    const bundle = serializeNonExternalMaintenanceProofBridge(VALID_BRIDGE);
    const receipt = bundle.receipts.find((row) => row.surfaceId === "ISSUER_CARD_PICKER");
    receipt.reviewerRole = null;
    receipt.approverRole = null;
    receipt.assertions[0].assertion = "CANONICAL_RECORD_IDENTITY_PARITY";
    receipt.assertions[2].assertion = "CANONICAL_RECORD_VALUE_PARITY";
    rehashBundle(bundle);
    expect(() => validateNonExternalMaintenanceProofBundle(bundle, { targetSet: TARGET_SET, asOf: AS_OF }))
      .toThrow();
  });

  it("expires at the daily review boundary rather than renewing with observation time", () => {
    const receipt = serializeNonExternalMaintenanceProofBridge(VALID_BRIDGE).receipts
      .find((row) => row.surfaceId === "ISSUER_CARD_PICKER");
    expect(receipt.expiresAt).toBe("2026-07-29T02:00:00.000Z");
    const result = evaluateNonExternalMaintenance({
      root: ROOT, asOf: receipt.expiresAt, receipts: VALID_BRIDGE,
    });
    expect(result.surfaces.find((row) => row.surfaceId === "ISSUER_CARD_PICKER").errors)
      .toContain("ISSUER_CARD_PICKER:RECEIPT_EXPIRED");
  });
});
