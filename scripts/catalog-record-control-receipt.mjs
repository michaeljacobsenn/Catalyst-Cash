import {
  exactKeys,
  isCanonicalIso,
  isHash,
  isPlainObject,
  sha256Canonical,
} from "./catalog-maintenance-adapter-contracts.mjs";

const MAX_RECEIPT_AGE_MS = 7 * 86_400_000;
const RECEIPT_KEYS = Object.freeze([
  "appSnapshotCommit",
  "bundleCanonicalHash",
  "externalSurfaceCount",
  "planArtifactRelativePath",
  "planCanonicalHash",
  "rawEvidence",
  "receiptCanonicalHash",
  "recordContractHash",
  "recordCounts",
  "recordDenominator",
  "recordMetricVersion",
  "recordSetHash",
  "registeredAt",
  "releaseId",
  "safeServing",
  "schemaVersion",
  "sourceRegistration",
  "sourceUrlSetHash",
  "type",
  "typedAdapterContractHash",
  "watcherRegistryHash",
]);
const REGISTRATION_KEYS = Object.freeze([
  "activeWatcherSourceCount",
  "anyRegisteredWatchableRecordCount",
  "fullyRegisteredWatchableRecordCount",
  "noRegisteredCandidateWatchableRecordCount",
  "notFullyRegisteredWatchableRecordCount",
  "partiallyRegisteredWatchableRecordCount",
  "planUniqueSourceUrlCount",
  "recordDenominator",
  "registeredPlanSourceUrlCount",
  "registeredSourceCandidateCount",
  "sourceCandidateCount",
  "sourceDiscoveryDebtCount",
  "surfaceRegistration",
  "unregisteredPlanSourceUrlCount",
  "watchableRecordCount",
]);
const SURFACE_REGISTRATION_KEYS = Object.freeze([
  "anyRegisteredWatchableRecordCount",
  "fullyRegisteredWatchableRecordCount",
  "noRegisteredCandidateWatchableRecordCount",
  "notFullyRegisteredWatchableRecordCount",
  "partiallyRegisteredWatchableRecordCount",
  "recordDenominator",
  "registeredSourceCandidateCount",
  "sourceCandidateCount",
  "sourceDiscoveryDebtCount",
  "surfaceId",
  "watchableRecordCount",
]);
const RAW_EVIDENCE_KEYS = Object.freeze([
  "denominator",
  "fullCurrent",
  "numerator",
  "percent",
]);
const SAFE_SERVING_KEYS = Object.freeze([
  "bindingErrors",
  "candidateEnforced",
  "denominator",
  "numerator",
  "percent",
  "receiptBacked",
  "withheld",
]);

function safeCount(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

function percent(numerator, denominator) {
  return denominator === 0 ? 0 : Number(((numerator / denominator) * 100).toFixed(2));
}

function uniqueErrors(errors) {
  return [...new Set(errors)].sort();
}

function emptyValidation(errors = ["RECORD_CONTROL_RECEIPT_MISSING"]) {
  return {
    schemaVersion: 1,
    type: "catalog-record-control-validation",
    present: false,
    receiptCanonicalHash: null,
    watcherRegistryHash: null,
    sourceReleaseId: null,
    configuredExternalSurfaceCount: 0,
    externalSurfaceDenominator: 0,
    configuredSurfaceIds: [],
    surfaceControls: [],
    errors: uniqueErrors(errors),
  };
}

export function validateCatalogRecordControlReceipt({
  receipt,
  recordWatchPlan,
  appSnapshotCommit,
  generatedAt,
} = {}) {
  if (receipt == null) return emptyValidation();
  const errors = [];
  if (!isPlainObject(receipt) || !exactKeys(receipt, RECEIPT_KEYS)) {
    return emptyValidation(["RECORD_CONTROL_RECEIPT_SHAPE_INVALID"]);
  }
  const { receiptCanonicalHash, ...receiptBase } = receipt;
  if (receipt.schemaVersion !== 1
    || receipt.type !== "catalog-record-control-registration-receipt") {
    errors.push("RECORD_CONTROL_RECEIPT_HEADER_INVALID");
  }
  if (!isHash(receiptCanonicalHash)
    || receiptCanonicalHash !== sha256Canonical(receiptBase)) {
    errors.push("RECORD_CONTROL_RECEIPT_HASH_INVALID");
  }
  for (const field of [
    "bundleCanonicalHash",
    "planCanonicalHash",
    "recordContractHash",
    "recordSetHash",
    "sourceUrlSetHash",
    "typedAdapterContractHash",
    "watcherRegistryHash",
  ]) {
    if (!isHash(receipt[field])) errors.push("RECORD_CONTROL_RECEIPT_HASH_INVALID:" + field);
  }
  if (!/^[a-f0-9]{40}$/.test(receipt.appSnapshotCommit || "")
    || receipt.appSnapshotCommit !== appSnapshotCommit) {
    errors.push("RECORD_CONTROL_APP_COMMIT_MISMATCH");
  }
  if (!isCanonicalIso(receipt.registeredAt) || !isCanonicalIso(generatedAt)) {
    errors.push("RECORD_CONTROL_RECEIPT_LIFECYCLE_INVALID");
  } else {
    const ageMs = Date.parse(generatedAt) - Date.parse(receipt.registeredAt);
    if (ageMs < 0 || ageMs > MAX_RECEIPT_AGE_MS) {
      errors.push("RECORD_CONTROL_RECEIPT_STALE_OR_FUTURE");
    }
  }
  if (typeof receipt.releaseId !== "string" || receipt.releaseId.length < 3
    || typeof receipt.planArtifactRelativePath !== "string"
    || !receipt.planArtifactRelativePath.endsWith("/record-watch-plan.json")
    || receipt.planArtifactRelativePath.startsWith("/")
    || receipt.planArtifactRelativePath.split("/").includes("..")) {
    errors.push("RECORD_CONTROL_RECEIPT_IDENTITY_INVALID");
  }
  if (!recordWatchPlan || !isPlainObject(recordWatchPlan)) {
    errors.push("RECORD_CONTROL_WATCH_PLAN_REQUIRED");
  } else {
    if (receipt.planCanonicalHash !== recordWatchPlan.planCanonicalHash
      || receipt.recordContractHash !== recordWatchPlan.recordContractHash
      || receipt.typedAdapterContractHash !== recordWatchPlan.typedAdapterContractHash
      || receipt.recordSetHash !== recordWatchPlan.recordSetHash
      || receipt.sourceUrlSetHash !== recordWatchPlan.sourceUrlSetHash
      || receipt.recordMetricVersion !== recordWatchPlan.recordMetricVersion
      || receipt.externalSurfaceCount !== recordWatchPlan.externalSurfaceCount
      || receipt.recordDenominator !== recordWatchPlan.recordCount
      || sha256Canonical(receipt.recordCounts) !== sha256Canonical(recordWatchPlan.counts)) {
      errors.push("RECORD_CONTROL_WATCH_PLAN_MISMATCH");
    }
  }
  const rawSnapshot = receipt.rawEvidence;
  const safeSnapshot = receipt.safeServing;
  const expectedRecordDenominator = recordWatchPlan?.recordCount;
  if (!isPlainObject(rawSnapshot)
    || !exactKeys(rawSnapshot, RAW_EVIDENCE_KEYS)
    || !safeCount(rawSnapshot.numerator)
    || !safeCount(rawSnapshot.denominator)
    || rawSnapshot.denominator !== expectedRecordDenominator
    || rawSnapshot.numerator > rawSnapshot.denominator
    || rawSnapshot.percent !== percent(rawSnapshot.numerator, rawSnapshot.denominator)
    || rawSnapshot.fullCurrent !== (rawSnapshot.numerator === rawSnapshot.denominator)) {
    errors.push("RECORD_CONTROL_RAW_EVIDENCE_SNAPSHOT_INVALID");
  }
  if (!isPlainObject(safeSnapshot)
    || !exactKeys(safeSnapshot, SAFE_SERVING_KEYS)
    || safeSnapshot.candidateEnforced !== true
    || !Array.isArray(safeSnapshot.bindingErrors)
    || safeSnapshot.bindingErrors.length !== 0
    || !safeCount(safeSnapshot.numerator)
    || !safeCount(safeSnapshot.denominator)
    || !safeCount(safeSnapshot.receiptBacked)
    || !safeCount(safeSnapshot.withheld)
    || safeSnapshot.denominator !== expectedRecordDenominator
    || safeSnapshot.numerator !== safeSnapshot.denominator
    || safeSnapshot.receiptBacked + safeSnapshot.withheld !== safeSnapshot.denominator
    || safeSnapshot.percent !== percent(safeSnapshot.numerator, safeSnapshot.denominator)) {
    errors.push("RECORD_CONTROL_SAFE_SERVING_SNAPSHOT_INVALID");
  }

  const registration = receipt.sourceRegistration;
  if (!isPlainObject(registration) || !exactKeys(registration, REGISTRATION_KEYS)) {
    errors.push("RECORD_CONTROL_REGISTRATION_SHAPE_INVALID");
  }
  const surfaceControls = [];
  if (isPlainObject(registration) && exactKeys(registration, REGISTRATION_KEYS)
    && recordWatchPlan && isPlainObject(recordWatchPlan)) {
    const numericFields = REGISTRATION_KEYS.filter((field) => field !== "surfaceRegistration");
    if (numericFields.some((field) => !safeCount(registration[field]))) {
      errors.push("RECORD_CONTROL_REGISTRATION_COUNT_INVALID");
    }
    const surfaceRows = Array.isArray(registration.surfaceRegistration)
      ? registration.surfaceRegistration
      : [];
    const planSummaries = Array.isArray(recordWatchPlan.surfaceSummaries)
      ? recordWatchPlan.surfaceSummaries
      : [];
    const planById = new Map(planSummaries.map((surface) => [surface.surfaceId, surface]));
    const surfaceIds = surfaceRows.map((surface) => surface?.surfaceId);
    if (surfaceRows.length !== planSummaries.length
      || new Set(surfaceIds).size !== surfaceIds.length
      || JSON.stringify(surfaceIds) !== JSON.stringify([...surfaceIds].sort())
      || JSON.stringify([...surfaceIds].sort())
        !== JSON.stringify(planSummaries.map((surface) => surface.surfaceId).sort())) {
      errors.push("RECORD_CONTROL_SURFACE_CLOSURE_MISMATCH");
    }
    for (const [index, row] of surfaceRows.entries()) {
      const prefix = "surfaceRegistration[" + index + "]";
      if (!isPlainObject(row) || !exactKeys(row, SURFACE_REGISTRATION_KEYS)) {
        errors.push(prefix + ":SHAPE_INVALID");
        continue;
      }
      if (SURFACE_REGISTRATION_KEYS
        .filter((field) => field !== "surfaceId")
        .some((field) => !safeCount(row[field]))) {
        errors.push(prefix + ":COUNT_INVALID");
      }
      const plan = planById.get(row.surfaceId);
      if (!plan
        || row.recordDenominator !== plan.recordDenominator
        || row.watchableRecordCount !== plan.watchableRecords
        || row.sourceDiscoveryDebtCount !== plan.sourceDiscoveryDebt
        || row.sourceCandidateCount !== plan.sourceCandidateCount) {
        errors.push(prefix + ":WATCH_PLAN_MISMATCH");
      }
      const configured = Boolean(plan)
        && row.registeredSourceCandidateCount === row.sourceCandidateCount
        && row.fullyRegisteredWatchableRecordCount === row.watchableRecordCount
        && row.noRegisteredCandidateWatchableRecordCount === 0
        && row.partiallyRegisteredWatchableRecordCount === 0
        && row.notFullyRegisteredWatchableRecordCount === 0;
      surfaceControls.push({
        surfaceId: row.surfaceId,
        configured,
        recordDenominator: row.recordDenominator,
        watchableRecordCount: row.watchableRecordCount,
        sourceDiscoveryDebtCount: row.sourceDiscoveryDebtCount,
        sourceCandidateCount: row.sourceCandidateCount,
        registeredSourceCandidateCount: row.registeredSourceCandidateCount,
      });
    }
    const sums = (field) => surfaceRows.reduce((sum, row) => sum + Number(row?.[field] || 0), 0);
    if (registration.planUniqueSourceUrlCount !== recordWatchPlan.counts.uniqueSourceUrlCount
      || registration.registeredPlanSourceUrlCount !== registration.planUniqueSourceUrlCount
      || registration.unregisteredPlanSourceUrlCount !== 0
      || registration.recordDenominator !== recordWatchPlan.recordCount
      || registration.watchableRecordCount !== recordWatchPlan.counts.watchableRecordCount
      || registration.sourceDiscoveryDebtCount !== recordWatchPlan.counts.sourceDiscoveryDebtCount
      || registration.sourceCandidateCount !== recordWatchPlan.counts.sourceCandidateCount
      || registration.registeredSourceCandidateCount !== registration.sourceCandidateCount
      || registration.anyRegisteredWatchableRecordCount !== registration.watchableRecordCount
      || registration.fullyRegisteredWatchableRecordCount !== registration.watchableRecordCount
      || registration.noRegisteredCandidateWatchableRecordCount !== 0
      || registration.partiallyRegisteredWatchableRecordCount !== 0
      || registration.notFullyRegisteredWatchableRecordCount !== 0
      || sums("recordDenominator") !== registration.recordDenominator
      || sums("watchableRecordCount") !== registration.watchableRecordCount
      || sums("sourceDiscoveryDebtCount") !== registration.sourceDiscoveryDebtCount
      || sums("sourceCandidateCount") !== registration.sourceCandidateCount
      || sums("registeredSourceCandidateCount") !== registration.registeredSourceCandidateCount) {
      errors.push("RECORD_CONTROL_REGISTRATION_INCOMPLETE");
    }
  }

  const configuredSurfaceIds = surfaceControls
    .filter((surface) => surface.configured)
    .map((surface) => surface.surfaceId)
    .sort();
  return {
    schemaVersion: 1,
    type: "catalog-record-control-validation",
    present: true,
    receiptCanonicalHash: isHash(receiptCanonicalHash) ? receiptCanonicalHash : null,
    watcherRegistryHash: isHash(receipt.watcherRegistryHash) ? receipt.watcherRegistryHash : null,
    sourceReleaseId: typeof receipt.releaseId === "string" ? receipt.releaseId : null,
    configuredExternalSurfaceCount: configuredSurfaceIds.length,
    externalSurfaceDenominator: Number(recordWatchPlan?.externalSurfaceCount || 0),
    configuredSurfaceIds,
    surfaceControls,
    errors: uniqueErrors(errors),
  };
}
