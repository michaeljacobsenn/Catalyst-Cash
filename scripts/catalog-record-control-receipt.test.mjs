import { describe, expect, it } from "vitest";

import { sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
import { validateCatalogRecordControlReceipt } from "./catalog-record-control-receipt.mjs";

const APP_COMMIT = "a".repeat(40);
const REGISTERED_AT = "2026-07-28T04:00:00.000Z";
const GENERATED_AT = "2026-07-28T05:00:00.000Z";
const RAW_EVIDENCE = {
  numerator: 0,
  denominator: 1,
  percent: 0,
  fullCurrent: false,
};
const SAFE_SERVING = {
  candidateEnforced: true,
  numerator: 1,
  denominator: 1,
  percent: 100,
  receiptBacked: 0,
  withheld: 1,
  bindingErrors: [],
};

function plan() {
  return {
    recordMetricVersion: "record-test-v1",
    recordContractHash: "b".repeat(64),
    typedAdapterContractHash: "c".repeat(64),
    externalSurfaceCount: 1,
    recordCount: 1,
    counts: {
      watchableRecordCount: 1,
      sourceDiscoveryDebtCount: 0,
      evidenceDebtRecordCount: 1,
      tombstoneCount: 0,
      requiredAssertionCount: 1,
      monetaryAssertionCount: 1,
      lifecycleAssertionCount: 0,
      sourceCandidateCount: 1,
      uniqueSourceUrlCount: 1,
    },
    surfaceSummaries: [{
      surfaceId: "BANK_CATALOG",
      sourceAuthority: "official-bank-product-pages",
      freshnessSlaDays: 1,
      recordDenominator: 1,
      watchableRecords: 1,
      sourceDiscoveryDebt: 0,
      evidenceDebtRecords: 1,
      requiredAssertionCount: 1,
      monetaryAssertionCount: 1,
      lifecycleAssertionCount: 0,
      sourceCandidateCount: 1,
      emptyActiveFrontier: false,
    }],
    recordSetHash: "d".repeat(64),
    sourceUrlSetHash: "e".repeat(64),
    planCanonicalHash: "f".repeat(64),
  };
}

function registration() {
  const surface = {
    surfaceId: "BANK_CATALOG",
    recordDenominator: 1,
    watchableRecordCount: 1,
    sourceDiscoveryDebtCount: 0,
    sourceCandidateCount: 1,
    registeredSourceCandidateCount: 1,
    anyRegisteredWatchableRecordCount: 1,
    fullyRegisteredWatchableRecordCount: 1,
    noRegisteredCandidateWatchableRecordCount: 0,
    partiallyRegisteredWatchableRecordCount: 0,
    notFullyRegisteredWatchableRecordCount: 0,
  };
  return {
    activeWatcherSourceCount: 1,
    planUniqueSourceUrlCount: 1,
    registeredPlanSourceUrlCount: 1,
    unregisteredPlanSourceUrlCount: 0,
    recordDenominator: 1,
    watchableRecordCount: 1,
    sourceDiscoveryDebtCount: 0,
    sourceCandidateCount: 1,
    registeredSourceCandidateCount: 1,
    anyRegisteredWatchableRecordCount: 1,
    fullyRegisteredWatchableRecordCount: 1,
    noRegisteredCandidateWatchableRecordCount: 0,
    partiallyRegisteredWatchableRecordCount: 0,
    notFullyRegisteredWatchableRecordCount: 0,
    surfaceRegistration: [surface],
  };
}

function receipt(overrides = {}) {
  const watchPlan = plan();
  const base = {
    schemaVersion: 1,
    type: "catalog-record-control-registration-receipt",
    registeredAt: REGISTERED_AT,
    releaseId: "catalog-record-bootstrap",
    appSnapshotCommit: APP_COMMIT,
    bundleCanonicalHash: "1".repeat(64),
    recordMetricVersion: watchPlan.recordMetricVersion,
    recordContractHash: watchPlan.recordContractHash,
    typedAdapterContractHash: watchPlan.typedAdapterContractHash,
    planCanonicalHash: watchPlan.planCanonicalHash,
    recordSetHash: watchPlan.recordSetHash,
    sourceUrlSetHash: watchPlan.sourceUrlSetHash,
    externalSurfaceCount: watchPlan.externalSurfaceCount,
    recordDenominator: watchPlan.recordCount,
    recordCounts: watchPlan.counts,
    rawEvidence: RAW_EVIDENCE,
    safeServing: SAFE_SERVING,
    sourceRegistration: registration(),
    watcherRegistryHash: "2".repeat(64),
    planArtifactRelativePath: "record-control/releases/test/record-watch-plan.json",
    ...overrides,
  };
  return {
    ...base,
    receiptCanonicalHash: sha256Canonical(base),
  };
}

function validate(candidate) {
  return validateCatalogRecordControlReceipt({
    receipt: candidate,
    recordWatchPlan: plan(),
    appSnapshotCommit: APP_COMMIT,
    generatedAt: GENERATED_AT,
  });
}

describe("catalog record-control registration receipt", () => {
  it("accepts a hash-closed complete watcher registration", () => {
    expect(validate(receipt())).toMatchObject({
      present: true,
      configuredExternalSurfaceCount: 1,
      externalSurfaceDenominator: 1,
      configuredSurfaceIds: ["BANK_CATALOG"],
      errors: [],
    });
  });

  it("rejects hash-valid semantic under-registration and plan drift", () => {
    const incompleteRegistration = registration();
    incompleteRegistration.registeredPlanSourceUrlCount = 0;
    incompleteRegistration.unregisteredPlanSourceUrlCount = 1;
    incompleteRegistration.registeredSourceCandidateCount = 0;
    incompleteRegistration.surfaceRegistration[0].registeredSourceCandidateCount = 0;
    const incomplete = validate(receipt({ sourceRegistration: incompleteRegistration }));
    expect(incomplete.errors).toContain("RECORD_CONTROL_REGISTRATION_INCOMPLETE");
    expect(incomplete.configuredExternalSurfaceCount).toBe(0);

    const drifted = validate(receipt({ recordContractHash: "9".repeat(64) }));
    expect(drifted.errors).toContain("RECORD_CONTROL_WATCH_PLAN_MISMATCH");
  });

  it("keeps the registered release snapshot valid when a later release improves evidence", () => {
    const result = validateCatalogRecordControlReceipt({
      receipt: receipt(),
      recordWatchPlan: plan(),
      rawEvidence: { numerator: 1, denominator: 1, percent: 100, fullCurrent: true },
      safeServing: SAFE_SERVING,
      appSnapshotCommit: APP_COMMIT,
      generatedAt: GENERATED_AT,
    });
    expect(result.errors).toEqual([]);
  });

  it("rejects internally inconsistent registered-release metric snapshots", () => {
    const invalid = receipt({
      rawEvidence: { numerator: 2, denominator: 1, percent: 200, fullCurrent: false },
    });
    expect(validate(invalid).errors).toContain(
      "RECORD_CONTROL_RAW_EVIDENCE_SNAPSHOT_INVALID",
    );
  });

  it("keeps an absent receipt explicit instead of self-asserting control", () => {
    expect(validateCatalogRecordControlReceipt({ receipt: null })).toMatchObject({
      present: false,
      configuredExternalSurfaceCount: 0,
      errors: ["RECORD_CONTROL_RECEIPT_MISSING"],
    });
  });
});
