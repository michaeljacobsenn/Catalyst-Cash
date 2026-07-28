import {
  exactKeys,
  isCanonicalIso,
  isHash,
  isPlainObject,
  sha256Canonical,
} from "./catalog-maintenance-adapter-contracts.mjs";

const MAX_CYCLE_AGE_MS = 86_400_000;
const ATTEMPT_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{2,191}$/;
const EPOCH_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const RECEIPT_KEYS = Object.freeze([
  "appSnapshotCommit",
  "artifactManifestHash",
  "attemptId",
  "completedAt",
  "epoch",
  "evidenceDebtSnapshot",
  "generatedAt",
  "localArtifactManifestHash",
  "localHeartbeatBytesHash",
  "localHeartbeatCanonicalHash",
  "pass",
  "planCanonicalHash",
  "publishedAt",
  "receiptCanonicalHash",
  "recordContractHash",
  "recordControlRegistrationReceiptCanonicalHash",
  "remoteDelivery",
  "schemaVersion",
  "sourceReleaseId",
  "sourceRun",
  "startedAt",
  "surfaceContractHash",
  "surfaceRun",
  "surfaceSetHash",
  "type",
  "watcherRegistryHash",
]);
const REMOTE_DELIVERY_KEYS = Object.freeze([
  "deliveredAt",
  "endpointHash",
  "httpStatus",
  "responseHash",
  "status",
]);
const SOURCE_RUN_KEYS = Object.freeze([
  "activeSourceCount",
  "allSourcesProcessed",
  "observationCount",
  "registrySourceCount",
  "scopedSourceCount",
  "totals",
]);
const SURFACE_RUN_KEYS = Object.freeze([
  "activeSurfaceCount",
  "allSurfacesChecked",
  "censusComponentCount",
  "censusSurfaceCount",
  "checkedSurfaceCount",
  "expectedComponentCount",
]);
const EVIDENCE_DEBT_KEYS = Object.freeze([
  "openEventCount",
  "rawEvidenceDenominator",
  "rawEvidenceNumerator",
  "safeServingDenominator",
  "safeServingNumerator",
  "sourceDiscoveryDebtRecordCount",
]);

function safeCount(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

function uniqueErrors(errors) {
  return [...new Set(errors)].sort();
}

function emptyValidation(errors = ["RECORD_CONTROL_CYCLE_RECEIPT_MISSING"]) {
  return {
    schemaVersion: 1,
    type: "catalog-record-control-cycle-validation",
    present: false,
    verified: false,
    receiptCanonicalHash: null,
    attemptId: null,
    generatedAt: null,
    freshControlSurfaceCount: 0,
    sourceCount: 0,
    errors: uniqueErrors(errors),
  };
}

function validTotals(value) {
  return isPlainObject(value)
    && Object.keys(value).every((key) => key.length > 0 && safeCount(value[key]));
}

export function validateCatalogRecordControlCycleReceipt({
  receipt,
  recordControlReceipt,
  recordControlValidation,
  recordWatchPlan,
  surfaceCount,
  appSnapshotCommit,
  generatedAt,
} = {}) {
  if (receipt == null) return emptyValidation();
  if (!isPlainObject(receipt) || !exactKeys(receipt, RECEIPT_KEYS)) {
    return emptyValidation(["RECORD_CONTROL_CYCLE_RECEIPT_SHAPE_INVALID"]);
  }

  const errors = [];
  const { receiptCanonicalHash, ...receiptBase } = receipt;
  if (receipt.schemaVersion !== 1
    || receipt.type !== "catalog-record-control-cycle-receipt"
    || receipt.pass !== true) {
    errors.push("RECORD_CONTROL_CYCLE_RECEIPT_HEADER_INVALID");
  }
  if (!isHash(receiptCanonicalHash)
    || receiptCanonicalHash !== sha256Canonical(receiptBase)) {
    errors.push("RECORD_CONTROL_CYCLE_RECEIPT_HASH_INVALID");
  }
  for (const field of [
    "artifactManifestHash",
    "localArtifactManifestHash",
    "localHeartbeatBytesHash",
    "localHeartbeatCanonicalHash",
    "planCanonicalHash",
    "recordContractHash",
    "recordControlRegistrationReceiptCanonicalHash",
    "surfaceContractHash",
    "surfaceSetHash",
    "watcherRegistryHash",
  ]) {
    if (!isHash(receipt[field])) {
      errors.push("RECORD_CONTROL_CYCLE_HASH_INVALID:" + field);
    }
  }

  if (!recordControlReceipt || !recordControlValidation
    || recordControlValidation.present !== true
    || recordControlValidation.errors?.length !== 0) {
    errors.push("RECORD_CONTROL_CYCLE_REGISTRATION_NOT_VERIFIED");
  } else if (receipt.recordControlRegistrationReceiptCanonicalHash
      !== recordControlReceipt.receiptCanonicalHash
    || receipt.sourceReleaseId !== recordControlReceipt.releaseId
    || receipt.appSnapshotCommit !== recordControlReceipt.appSnapshotCommit
    || receipt.recordContractHash !== recordControlReceipt.recordContractHash
    || receipt.planCanonicalHash !== recordControlReceipt.planCanonicalHash
    || receipt.watcherRegistryHash !== recordControlReceipt.watcherRegistryHash) {
    errors.push("RECORD_CONTROL_CYCLE_REGISTRATION_MISMATCH");
  }
  if (!/^[a-f0-9]{40}$/.test(receipt.appSnapshotCommit || "")
    || receipt.appSnapshotCommit !== appSnapshotCommit) {
    errors.push("RECORD_CONTROL_CYCLE_APP_COMMIT_MISMATCH");
  }
  if (!recordWatchPlan
    || receipt.recordContractHash !== recordWatchPlan.recordContractHash
    || receipt.planCanonicalHash !== recordWatchPlan.planCanonicalHash) {
    errors.push("RECORD_CONTROL_CYCLE_WATCH_PLAN_MISMATCH");
  }

  const lifecycleFields = [
    receipt.startedAt,
    receipt.completedAt,
    receipt.publishedAt,
    receipt.remoteDelivery?.deliveredAt,
    receipt.generatedAt,
    generatedAt,
  ];
  if (!lifecycleFields.every(isCanonicalIso)) {
    errors.push("RECORD_CONTROL_CYCLE_LIFECYCLE_INVALID");
  } else {
    const timestamps = lifecycleFields.map(Date.parse);
    const ordered = timestamps.every((timestamp, index) =>
      index === 0 || timestamp >= timestamps[index - 1]);
    const ageMs = timestamps.at(-1) - Date.parse(receipt.generatedAt);
    if (!ordered || ageMs < 0 || ageMs > MAX_CYCLE_AGE_MS) {
      errors.push("RECORD_CONTROL_CYCLE_STALE_FUTURE_OR_UNORDERED");
    }
  }
  if (!ATTEMPT_ID_PATTERN.test(receipt.attemptId || "")
    || !EPOCH_PATTERN.test(receipt.epoch || "")
    || typeof receipt.sourceReleaseId !== "string"
    || receipt.sourceReleaseId.length < 3) {
    errors.push("RECORD_CONTROL_CYCLE_IDENTITY_INVALID");
  }

  const remoteDelivery = receipt.remoteDelivery;
  if (!isPlainObject(remoteDelivery)
    || !exactKeys(remoteDelivery, REMOTE_DELIVERY_KEYS)
    || remoteDelivery.status !== "SENT"
    || !Number.isSafeInteger(remoteDelivery.httpStatus)
    || remoteDelivery.httpStatus < 200
    || remoteDelivery.httpStatus >= 300
    || !isHash(remoteDelivery.endpointHash)
    || !isHash(remoteDelivery.responseHash)) {
    errors.push("RECORD_CONTROL_CYCLE_REMOTE_DELIVERY_INVALID");
  }

  const sourceRun = receipt.sourceRun;
  if (!isPlainObject(sourceRun) || !exactKeys(sourceRun, SOURCE_RUN_KEYS)) {
    errors.push("RECORD_CONTROL_CYCLE_SOURCE_RUN_SHAPE_INVALID");
  } else {
    const sourceCounts = [
      sourceRun.activeSourceCount,
      sourceRun.registrySourceCount,
      sourceRun.scopedSourceCount,
      sourceRun.observationCount,
    ];
    const expectedSourceCount = recordControlReceipt?.sourceRegistration
      ?.activeWatcherSourceCount;
    if (!sourceCounts.every((count) => safeCount(count) && count > 0)
      || new Set(sourceCounts).size !== 1
      || sourceRun.allSourcesProcessed !== true
      || sourceRun.activeSourceCount !== expectedSourceCount
      || !validTotals(sourceRun.totals)) {
      errors.push("RECORD_CONTROL_CYCLE_SOURCE_RUN_INCOMPLETE");
    }
  }

  const surfaceRun = receipt.surfaceRun;
  if (!isPlainObject(surfaceRun) || !exactKeys(surfaceRun, SURFACE_RUN_KEYS)) {
    errors.push("RECORD_CONTROL_CYCLE_SURFACE_RUN_SHAPE_INVALID");
  } else {
    const surfaceCounts = [
      surfaceRun.activeSurfaceCount,
      surfaceRun.checkedSurfaceCount,
      surfaceRun.censusSurfaceCount,
    ];
    const expectedSurfaceCount = Number(surfaceCount || 0);
    if (!surfaceCounts.every(safeCount)
      || new Set(surfaceCounts).size !== 1
      || surfaceRun.activeSurfaceCount !== expectedSurfaceCount
      || !safeCount(surfaceRun.censusComponentCount)
      || !safeCount(surfaceRun.expectedComponentCount)
      || surfaceRun.censusComponentCount < 1
      || surfaceRun.censusComponentCount !== surfaceRun.expectedComponentCount
      || surfaceRun.allSurfacesChecked !== true) {
      errors.push("RECORD_CONTROL_CYCLE_SURFACE_RUN_INCOMPLETE");
    }
  }

  const debt = receipt.evidenceDebtSnapshot;
  const registeredRawEvidence = recordControlReceipt?.rawEvidence;
  const registeredSafeServing = recordControlReceipt?.safeServing;
  const expectedRecordDenominator = Number(recordWatchPlan?.recordCount || 0);
  if (!isPlainObject(debt) || !exactKeys(debt, EVIDENCE_DEBT_KEYS)) {
    errors.push("RECORD_CONTROL_CYCLE_EVIDENCE_DEBT_SHAPE_INVALID");
  } else if (EVIDENCE_DEBT_KEYS.some((field) => !safeCount(debt[field]))
    || debt.sourceDiscoveryDebtRecordCount
      !== recordWatchPlan?.counts?.sourceDiscoveryDebtCount
    || debt.rawEvidenceNumerator > debt.rawEvidenceDenominator
    || debt.safeServingNumerator > debt.safeServingDenominator
    || debt.rawEvidenceDenominator !== expectedRecordDenominator
    || debt.safeServingDenominator !== expectedRecordDenominator
    || debt.rawEvidenceNumerator !== registeredRawEvidence?.numerator
    || debt.rawEvidenceDenominator !== registeredRawEvidence?.denominator
    || debt.safeServingNumerator !== registeredSafeServing?.numerator
    || debt.safeServingDenominator !== registeredSafeServing?.denominator) {
    errors.push("RECORD_CONTROL_CYCLE_EVIDENCE_DEBT_MISMATCH");
  }

  const verified = errors.length === 0;
  return {
    schemaVersion: 1,
    type: "catalog-record-control-cycle-validation",
    present: true,
    verified,
    receiptCanonicalHash: isHash(receiptCanonicalHash) ? receiptCanonicalHash : null,
    attemptId: ATTEMPT_ID_PATTERN.test(receipt.attemptId || "") ? receipt.attemptId : null,
    generatedAt: isCanonicalIso(receipt.generatedAt) ? receipt.generatedAt : null,
    freshControlSurfaceCount: verified ? Number(surfaceCount || 0) : 0,
    sourceCount: verified ? Number(sourceRun?.activeSourceCount || 0) : 0,
    errors: uniqueErrors(errors),
  };
}
