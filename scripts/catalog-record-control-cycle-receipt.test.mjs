import { describe, expect, it } from "vitest";

import { sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
import {
  validateCatalogRecordControlCycleReceipt,
} from "./catalog-record-control-cycle-receipt.mjs";

const APP_COMMIT = "a".repeat(40);
const RECORD_CONTRACT_HASH = "b".repeat(64);
const PLAN_HASH = "c".repeat(64);
const REGISTRY_HASH = "d".repeat(64);
const RELEASE_GENERATED_AT = "2026-07-28T05:00:00.000Z";
const RAW_EVIDENCE = {
  numerator: 0,
  denominator: 2024,
  percent: 0,
  fullCurrent: false,
};
const SAFE_SERVING = {
  candidateEnforced: true,
  numerator: 2024,
  denominator: 2024,
  percent: 100,
  receiptBacked: 0,
  withheld: 2024,
  bindingErrors: [],
};
const WATCH_PLAN = {
  recordContractHash: RECORD_CONTRACT_HASH,
  recordCount: 2024,
  planCanonicalHash: PLAN_HASH,
  counts: { sourceDiscoveryDebtCount: 1099 },
};

function registrationReceipt() {
  const base = {
    schemaVersion: 1,
    type: "catalog-record-control-registration-receipt",
    registeredAt: "2026-07-28T03:55:00.000Z",
    releaseId: "catalog-record-bootstrap",
    appSnapshotCommit: APP_COMMIT,
    bundleCanonicalHash: "1".repeat(64),
    recordMetricVersion: "record-v19.1",
    recordContractHash: RECORD_CONTRACT_HASH,
    typedAdapterContractHash: "2".repeat(64),
    planCanonicalHash: PLAN_HASH,
    recordSetHash: "3".repeat(64),
    sourceUrlSetHash: "4".repeat(64),
    externalSurfaceCount: 19,
    recordDenominator: 2024,
    recordCounts: WATCH_PLAN.counts,
    rawEvidence: RAW_EVIDENCE,
    safeServing: SAFE_SERVING,
    sourceRegistration: { activeWatcherSourceCount: 586 },
    watcherRegistryHash: REGISTRY_HASH,
    planArtifactRelativePath: "record-control/releases/test/record-watch-plan.json",
  };
  return { ...base, receiptCanonicalHash: sha256Canonical(base) };
}

function cycleReceipt(registration = registrationReceipt(), overrides = {}) {
  const base = {
    schemaVersion: 1,
    type: "catalog-record-control-cycle-receipt",
    generatedAt: "2026-07-28T04:23:00.000Z",
    recordControlRegistrationReceiptCanonicalHash:
      registration.receiptCanonicalHash,
    sourceReleaseId: registration.releaseId,
    appSnapshotCommit: APP_COMMIT,
    recordContractHash: RECORD_CONTRACT_HASH,
    planCanonicalHash: PLAN_HASH,
    watcherRegistryHash: REGISTRY_HASH,
    surfaceContractHash: "5".repeat(64),
    surfaceSetHash: "6".repeat(64),
    attemptId: "attempt-cycle-test",
    epoch: "2026-07-28",
    startedAt: "2026-07-28T04:00:00.000Z",
    completedAt: "2026-07-28T04:20:00.000Z",
    publishedAt: "2026-07-28T04:21:00.000Z",
    artifactManifestHash: "7".repeat(64),
    localArtifactManifestHash: "8".repeat(64),
    localHeartbeatCanonicalHash: "9".repeat(64),
    localHeartbeatBytesHash: "e".repeat(64),
    remoteDelivery: {
      status: "SENT",
      httpStatus: 204,
      deliveredAt: "2026-07-28T04:22:00.000Z",
      endpointHash: "f".repeat(64),
      responseHash: "0".repeat(64),
    },
    sourceRun: {
      activeSourceCount: 586,
      registrySourceCount: 586,
      scopedSourceCount: 586,
      observationCount: 586,
      allSourcesProcessed: true,
      totals: { NEW_BASELINE: 122, UNCHANGED: 464 },
    },
    surfaceRun: {
      activeSurfaceCount: 41,
      checkedSurfaceCount: 41,
      censusSurfaceCount: 41,
      censusComponentCount: 1654,
      expectedComponentCount: 1654,
      allSurfacesChecked: true,
    },
    evidenceDebtSnapshot: {
      openEventCount: 122,
      sourceDiscoveryDebtRecordCount: 1099,
      rawEvidenceNumerator: 0,
      rawEvidenceDenominator: 2024,
      safeServingNumerator: 2024,
      safeServingDenominator: 2024,
    },
    pass: true,
    ...overrides,
  };
  return { ...base, receiptCanonicalHash: sha256Canonical(base) };
}

function validate(receipt, registration = registrationReceipt(), generatedAt = RELEASE_GENERATED_AT) {
  return validateCatalogRecordControlCycleReceipt({
    receipt,
    recordControlReceipt: registration,
    recordControlValidation: { present: true, errors: [] },
    recordWatchPlan: WATCH_PLAN,
    surfaceCount: 41,
    appSnapshotCommit: APP_COMMIT,
    generatedAt,
  });
}

describe("catalog record-control cycle receipt", () => {
  it("accepts a current exact full-registry, all-surface, remotely delivered cycle", () => {
    expect(validate(cycleReceipt())).toMatchObject({
      present: true,
      verified: true,
      attemptId: "attempt-cycle-test",
      freshControlSurfaceCount: 41,
      sourceCount: 586,
      errors: [],
    });
  });

  it("rejects a stale cycle and contract-derived surface-count drift", () => {
    expect(validate(cycleReceipt(), registrationReceipt(), "2026-07-29T04:23:00.001Z").errors)
      .toContain("RECORD_CONTROL_CYCLE_STALE_FUTURE_OR_UNORDERED");
    expect(validate(cycleReceipt(registrationReceipt(), {
      surfaceRun: {
        activeSurfaceCount: 39,
        checkedSurfaceCount: 39,
        censusSurfaceCount: 39,
        censusComponentCount: 1654,
        expectedComponentCount: 1654,
        allSurfacesChecked: true,
      },
    })).errors).toContain("RECORD_CONTROL_CYCLE_SURFACE_RUN_INCOMPLETE");
  });

  it("rejects registration substitution, remote failure, and partial source processing", () => {
    const registration = registrationReceipt();
    const substituted = registrationReceipt();
    substituted.releaseId = "different-release";
    expect(validate(cycleReceipt(registration), substituted).errors)
      .toContain("RECORD_CONTROL_CYCLE_REGISTRATION_MISMATCH");

    const remoteFailure = cycleReceipt(registration, {
      remoteDelivery: {
        status: "FAILED",
        httpStatus: 503,
        deliveredAt: "2026-07-28T04:22:00.000Z",
        endpointHash: "f".repeat(64),
        responseHash: "0".repeat(64),
      },
    });
    expect(validate(remoteFailure, registration).errors)
      .toContain("RECORD_CONTROL_CYCLE_REMOTE_DELIVERY_INVALID");

    const partial = cycleReceipt(registration, {
      sourceRun: {
        activeSourceCount: 586,
        registrySourceCount: 586,
        scopedSourceCount: 586,
        observationCount: 585,
        allSourcesProcessed: false,
        totals: { UNCHANGED: 585 },
      },
    });
    expect(validate(partial, registration).errors)
      .toContain("RECORD_CONTROL_CYCLE_SOURCE_RUN_INCOMPLETE");
  });

  it("binds debt to the registered release snapshot without coupling later evidence", () => {
    const result = validateCatalogRecordControlCycleReceipt({
      receipt: cycleReceipt(),
      recordControlReceipt: registrationReceipt(),
      recordControlValidation: { present: true, errors: [] },
      recordWatchPlan: WATCH_PLAN,
      surfaceCount: 41,
      evidence: { rawEvidence: { numerator: 2024, denominator: 2024 } },
      safeServing: { numerator: 2024, denominator: 2024 },
      appSnapshotCommit: APP_COMMIT,
      generatedAt: RELEASE_GENERATED_AT,
    });
    expect(result.errors).toEqual([]);
    expect(result.freshControlSurfaceCount).toBe(41);

    const mismatchedDebt = cycleReceipt(registrationReceipt(), {
      evidenceDebtSnapshot: {
        openEventCount: 122,
        sourceDiscoveryDebtRecordCount: 1099,
        rawEvidenceNumerator: 1,
        rawEvidenceDenominator: 2024,
        safeServingNumerator: 2024,
        safeServingDenominator: 2024,
      },
    });
    expect(validate(mismatchedDebt).errors).toContain(
      "RECORD_CONTROL_CYCLE_EVIDENCE_DEBT_MISMATCH",
    );
  });

  it("keeps an absent receipt explicitly non-current", () => {
    expect(validateCatalogRecordControlCycleReceipt({ receipt: null })).toMatchObject({
      present: false,
      verified: false,
      freshControlSurfaceCount: 0,
      errors: ["RECORD_CONTROL_CYCLE_RECEIPT_MISSING"],
    });
  });
});
