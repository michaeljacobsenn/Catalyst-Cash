import {
  ACTIONABLE_COUNT_KEYS,
  ADAPTER_RESOLUTION_KEYS,
  ADAPTER_STATUS_COUNT_KEYS,
  ATTEMPT_ID_PATTERN,
  COMMIT_PATTERN,
  CONTRACT_VERSION,
  COUNT_KEYS,
  CURRENTNESS_KEYS,
  CURRENTNESS_REASON_VALUES,
  DEFAULT_MAX_ATTEMPTS_PER_EPOCH,
  EPOCH_PATTERN,
  HASH_KEYS,
  HASH_PATTERN,
  MAX_BODY_BYTES,
  PRODUCER,
  RELEASE_ID_PATTERN,
  RELEASE_KEYS,
  REQUIRED_SOURCE_SURFACE_IDS,
  ROOT_KEYS,
  RUN_RETENTION_DAYS,
  SCHEMA_VERSION,
  SENT_ALERT_RETENTION_DAYS,
  SOURCE_ELIGIBILITY_DEBT_KEYS,
  STATUS_VALUES,
} from "./catalogControlContract.js";

import {
  adapterStatusFromCounts,
  isValidAdapterResolutionCore,
  isValidAdapterStatusCounts,
  isValidCurrentnessCore,
  normalizeCurrentness,
} from "./catalogControlCurrentness.js";
import {
  hasExactKeys,
  isValidCounter,
  isValidIsoTimestamp,
} from "./catalogControlValidation.js";

export {
  adapterStatusFromCounts,
  isValidAdapterResolutionCore,
  isValidCurrentnessCore,
};
export {
  areCatalogControlTokensSeparated,
  computeCurrentnessHash,
  currentnessHashPayload,
  isAuthorized,
  isValidDiscordWebhookUrl,
  verifyHeartbeatCurrentnessHash,
  withComputedCurrentnessHash,
} from "./catalogControlSecurity.js";

export {
  ACTIONABLE_COUNT_KEYS,
  ADAPTER_RESOLUTION_KEYS,
  ADAPTER_STATUS_COUNT_KEYS,
  CONTRACT_VERSION,
  COUNT_KEYS,
  CURRENTNESS_KEYS,
  CURRENTNESS_REASON_VALUES,
  DEFAULT_MAX_ATTEMPTS_PER_EPOCH,
  HASH_KEYS,
  HASH_PATTERN,
  PRODUCER,
  RELEASE_KEYS,
  REQUIRED_SOURCE_SURFACE_IDS,
  RUN_RETENTION_DAYS,
  SCHEMA_VERSION,
  SENT_ALERT_RETENTION_DAYS,
  SOURCE_ELIGIBILITY_DEBT_KEYS,
};

const EXPECTED_BINDING_KEYS = Object.freeze([
  "appSnapshotCommit",
  "releaseId",
  "verifiedAt",
  "artifactCount",
  "promotionManifestCanonicalHash",
  "promotedManifestBytesHash",
  "contractCanonicalHash",
  "contractBytesHash",
  "censusCanonicalHash",
  "censusBytesHash",
  "compactCensusProjectionCanonicalHash",
  "compactCensusProjectionBytesHash",
  "compactCensusReceiptCanonicalHash",
  "compactCensusReceiptBytesHash",
  "coverageExportCanonicalHash",
  "coverageExportBytesHash",
  "ledgerResolutionCanonicalHash",
  "ledgerResolutionBytesHash",
  "adapterResolutionCanonicalHash",
  "adapterResolutionBytesHash",
  "bundleManifestCanonicalHash",
  "bundleManifestBytesHash",
  "artifactIndexCanonicalHash",
  "releaseBindingReceiptCanonicalHash",
  "surfaceCount",
  "componentCount",
  "adapterStatusCounts",
  "adapterStatus",
  "adapterCurrent",
]);

const BOUND_HASH_ENV = Object.freeze([
  ["promotionManifestCanonicalHash", "CATALOG_CONTROL_PROMOTION_MANIFEST_CANONICAL_HASH"],
  ["promotedManifestBytesHash", "CATALOG_CONTROL_PROMOTED_MANIFEST_BYTES_HASH"],
  ["contractCanonicalHash", "CATALOG_CONTROL_CONTRACT_CANONICAL_HASH"],
  ["contractBytesHash", "CATALOG_CONTROL_CONTRACT_BYTES_HASH"],
  ["censusCanonicalHash", "CATALOG_CONTROL_CENSUS_CANONICAL_HASH"],
  ["censusBytesHash", "CATALOG_CONTROL_CENSUS_BYTES_HASH"],
  ["compactCensusProjectionCanonicalHash", "CATALOG_CONTROL_COMPACT_CENSUS_PROJECTION_CANONICAL_HASH"],
  ["compactCensusProjectionBytesHash", "CATALOG_CONTROL_COMPACT_CENSUS_PROJECTION_BYTES_HASH"],
  ["compactCensusReceiptCanonicalHash", "CATALOG_CONTROL_COMPACT_CENSUS_RECEIPT_CANONICAL_HASH"],
  ["compactCensusReceiptBytesHash", "CATALOG_CONTROL_COMPACT_CENSUS_RECEIPT_BYTES_HASH"],
  ["coverageExportCanonicalHash", "CATALOG_CONTROL_COVERAGE_EXPORT_CANONICAL_HASH"],
  ["coverageExportBytesHash", "CATALOG_CONTROL_COVERAGE_EXPORT_BYTES_HASH"],
  ["ledgerResolutionCanonicalHash", "CATALOG_CONTROL_LEDGER_RESOLUTION_CANONICAL_HASH"],
  ["ledgerResolutionBytesHash", "CATALOG_CONTROL_LEDGER_RESOLUTION_BYTES_HASH"],
  ["adapterResolutionCanonicalHash", "CATALOG_CONTROL_ADAPTER_RESOLUTION_CANONICAL_HASH"],
  ["adapterResolutionBytesHash", "CATALOG_CONTROL_ADAPTER_RESOLUTION_BYTES_HASH"],
  ["bundleManifestCanonicalHash", "CATALOG_CONTROL_BUNDLE_MANIFEST_CANONICAL_HASH"],
  ["bundleManifestBytesHash", "CATALOG_CONTROL_BUNDLE_MANIFEST_BYTES_HASH"],
  ["artifactIndexCanonicalHash", "CATALOG_CONTROL_ARTIFACT_INDEX_CANONICAL_HASH"],
  ["releaseBindingReceiptCanonicalHash", "CATALOG_CONTROL_RELEASE_BINDING_RECEIPT_CANONICAL_HASH"],
]);

const ADAPTER_STATUS_ENV = Object.freeze([
  ["BLOCKED", "CATALOG_CONTROL_ADAPTER_BLOCKED_COUNT"],
  ["FULL_PASS", "CATALOG_CONTROL_ADAPTER_FULL_PASS_COUNT"],
  ["MIGRATION_REQUIRED", "CATALOG_CONTROL_ADAPTER_MIGRATION_REQUIRED_COUNT"],
  ["REVIEW_READY", "CATALOG_CONTROL_ADAPTER_REVIEW_READY_COUNT"],
]);

export function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    },
  });
}

function isValidEpoch(value) {
  if (typeof value !== "string" || !EPOCH_PATTERN.test(value)) return false;
  const parsed = new Date(value + "T00:00:00.000Z");
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export function expectedCatalogControlBindingFromEnv(env = {}) {
  return {
    appSnapshotCommit: String(env.CATALOG_CONTROL_APP_SNAPSHOT_COMMIT || "").trim(),
    releaseId: String(env.CATALOG_CONTROL_RELEASE_ID || "").trim(),
    verifiedAt: String(env.CATALOG_CONTROL_RELEASE_VERIFIED_AT || "").trim(),
    artifactCount: Number(env.CATALOG_CONTROL_ARTIFACT_COUNT),
    ...Object.fromEntries(BOUND_HASH_ENV.map(([field, key]) => [field, String(env[key] || "").trim()])),
    surfaceCount: Number(env.CATALOG_CONTROL_SURFACE_COUNT),
    componentCount: Number(env.CATALOG_CONTROL_COMPONENT_COUNT),
    adapterStatusCounts: Object.fromEntries(
      ADAPTER_STATUS_ENV.map(([status, key]) => [status, Number(env[key])])
    ),
    adapterStatus: String(env.CATALOG_CONTROL_ADAPTER_STATUS || "").trim(),
    adapterCurrent: String(env.CATALOG_CONTROL_ADAPTER_CURRENT || "").trim() === "true"
      ? true
      : String(env.CATALOG_CONTROL_ADAPTER_CURRENT || "").trim() === "false"
        ? false
        : null,
  };
}

function validateCatalogControlBindingBase(binding) {
  const errors = [];
  if (!hasExactKeys(binding, EXPECTED_BINDING_KEYS)) return ["binding_shape_invalid"];
  if (!COMMIT_PATTERN.test(String(binding.appSnapshotCommit || ""))) errors.push("app_snapshot_commit_invalid");
  if (!RELEASE_ID_PATTERN.test(String(binding.releaseId || ""))) errors.push("release_id_invalid");
  if (!isValidIsoTimestamp(binding.verifiedAt)) errors.push("release_verified_at_invalid");
  if (!Number.isSafeInteger(binding.artifactCount) || binding.artifactCount < 8) errors.push("artifact_count_invalid");
  for (const [field] of BOUND_HASH_ENV) {
    if (!HASH_PATTERN.test(String(binding[field] || ""))) errors.push(field + "_invalid");
  }
  if (!Number.isSafeInteger(binding.surfaceCount) || binding.surfaceCount < 1) errors.push("surface_count_invalid");
  if (!Number.isInteger(binding.componentCount) || binding.componentCount < 1) errors.push("component_count_invalid");
  if (!isValidAdapterStatusCounts(binding.adapterStatusCounts, binding.surfaceCount)) {
    errors.push("adapter_status_counts_invalid");
  } else {
    // Live parity (764b0b00): the configured binding must state adapterCurrent
    // truthfully, i.e. true exactly when every surface is FULL_PASS.
    const fullPass = binding.adapterStatusCounts.FULL_PASS === binding.surfaceCount;
    if (binding.adapterStatus !== adapterStatusFromCounts(binding.adapterStatusCounts)) {
      errors.push("adapter_status_invalid");
    }
    if (typeof binding.adapterCurrent === "boolean" && binding.adapterCurrent !== fullPass) {
      errors.push("adapter_current_invalid");
    }
  }
  if (typeof binding.adapterCurrent !== "boolean") errors.push("adapter_current_invalid");
  return errors;
}

// Capture admission binds the same complete release identity and truthful adapter
// resolution as publication, but cannot require a debt-bearing capture to be
// publishable. Publication remains exclusively FULL_PASS/current:true below.
export function validateCaptureExpectedCatalogControlBinding(binding) {
  return validateCatalogControlBindingBase(binding);
}

export function validateExpectedCatalogControlBinding(binding) {
  const errors = validateCatalogControlBindingBase(binding);
  if (errors.length > 0) return errors;
  if (binding.adapterStatus !== "FULL_PASS" || binding.adapterStatusCounts.FULL_PASS !== binding.surfaceCount
    || binding.adapterStatusCounts.BLOCKED !== 0 || binding.adapterStatusCounts.MIGRATION_REQUIRED !== 0
    || binding.adapterStatusCounts.REVIEW_READY !== 0) errors.push("adapter_status_invalid");
  if (binding.adapterCurrent !== true) errors.push("adapter_current_invalid");
  return errors;
}

export function isExpectedCatalogControlBindingConfigured(binding) {
  return validateExpectedCatalogControlBinding(binding).length === 0;
}

function heartbeatBindingMatchesExpected(payload, expectedBinding) {
  return Boolean(
    payload.release.appSnapshotCommit === expectedBinding.appSnapshotCommit &&
    payload.release.releaseId === expectedBinding.releaseId &&
    payload.release.verifiedAt === expectedBinding.verifiedAt &&
    payload.release.artifactCount === expectedBinding.artifactCount &&
    BOUND_HASH_ENV.every(([field]) => payload.hashes[field] === expectedBinding[field])
  );
}

export function normalizeHeartbeat(payload, now = new Date(), expectedBinding = {}) {
  if (!hasExactKeys(payload, ROOT_KEYS)) {
    return { ok: false, error: "invalid_heartbeat_shape" };
  }
  if (
    payload.schemaVersion !== SCHEMA_VERSION ||
    payload.contractVersion !== CONTRACT_VERSION ||
    payload.producer !== PRODUCER ||
    payload.fullRun !== true ||
    payload.scoped !== false ||
    !ATTEMPT_ID_PATTERN.test(String(payload.attemptId || "")) ||
    !isValidEpoch(payload.epoch) ||
    !STATUS_VALUES.has(payload.status)
  ) {
    return { ok: false, error: "invalid_heartbeat_identity" };
  }
  if (!isValidIsoTimestamp(payload.startedAt) || !isValidIsoTimestamp(payload.completedAt)) {
    return { ok: false, error: "invalid_heartbeat_timestamp" };
  }

  const startedAtMs = Date.parse(payload.startedAt);
  const completedAtMs = Date.parse(payload.completedAt);
  const nowMs = now.getTime();
  if (
    startedAtMs > completedAtMs ||
    completedAtMs > nowMs + 5 * 60 * 1000 ||
    completedAtMs < nowMs - 7 * 24 * 60 * 60 * 1000 ||
    completedAtMs - startedAtMs > 48 * 60 * 60 * 1000 ||
    payload.epoch !== payload.startedAt.slice(0, 10)
  ) {
    return { ok: false, error: "invalid_heartbeat_window" };
  }

  if (
    !hasExactKeys(payload.release, RELEASE_KEYS) ||
    !COMMIT_PATTERN.test(String(payload.release.appSnapshotCommit || "")) ||
    !RELEASE_ID_PATTERN.test(String(payload.release.releaseId || "")) ||
    !isValidIsoTimestamp(payload.release.verifiedAt) ||
    Date.parse(payload.release.verifiedAt) > completedAtMs ||
    !Number.isSafeInteger(payload.release.artifactCount) ||
    payload.release.artifactCount < 8
  ) {
    return { ok: false, error: "invalid_heartbeat_release" };
  }
  if (
    !hasExactKeys(payload.hashes, HASH_KEYS) ||
    HASH_KEYS.some((key) => !HASH_PATTERN.test(String(payload.hashes[key] || "")))
  ) {
    return { ok: false, error: "invalid_heartbeat_hashes" };
  }
  if (!heartbeatBindingMatchesExpected(payload, expectedBinding)) {
    return { ok: false, error: "heartbeat_release_binding_mismatch" };
  }
  if (
    !hasExactKeys(payload.counts, COUNT_KEYS) ||
    COUNT_KEYS.some((key) => !isValidCounter(payload.counts[key])) ||
    payload.counts.sourcesProcessed > payload.counts.sourcesTotal
  ) {
    return { ok: false, error: "invalid_heartbeat_counts" };
  }
  if (!isValidAdapterResolutionCore(payload.adapterResolution, expectedBinding)) {
    return { ok: false, error: "invalid_heartbeat_adapter_resolution" };
  }

  const adapterResolution = {
    surfaceCount: payload.adapterResolution.surfaceCount,
    status: payload.adapterResolution.status,
    current: payload.adapterResolution.current,
    currentnessBlockerCount: payload.adapterResolution.currentnessBlockerCount,
    statusCounts: Object.fromEntries(
      ADAPTER_STATUS_COUNT_KEYS.map((key) => [key, payload.adapterResolution.statusCounts[key]])
    ),
  };
  const currentness = normalizeCurrentness(
    payload.currentness,
    payload,
    expectedBinding,
    adapterResolution,
  );
  if (!currentness.ok) return currentness;

  if (
    payload.status === "completed" &&
    (
      payload.counts.sourcesTotal === 0 ||
      payload.counts.sourcesProcessed !== payload.counts.sourcesTotal ||
      payload.counts.surfacesDiscovered !== expectedBinding.surfaceCount ||
      payload.counts.componentsDiscovered !== expectedBinding.componentCount ||
      payload.counts.stateCorrupt > 0 ||
      payload.counts.unownedSurfaces > 0 ||
      payload.counts.unownedComponents > 0 ||
      payload.counts.brokenSource > 0 ||
      payload.counts.fetchError > 0 ||
      payload.counts.securityReview > 0 ||
      payload.counts.bindingMiss > 0 ||
      adapterResolution.statusCounts.FULL_PASS !== expectedBinding.surfaceCount ||
      adapterResolution.statusCounts.MIGRATION_REQUIRED !== 0 ||
      adapterResolution.currentnessBlockerCount !== 0
    )
  ) {
    return { ok: false, error: "invalid_completed_heartbeat" };
  }

  const normalized = {
    schemaVersion: SCHEMA_VERSION,
    contractVersion: CONTRACT_VERSION,
    producer: PRODUCER,
    attemptId: payload.attemptId,
    epoch: payload.epoch,
    fullRun: true,
    scoped: false,
    status: payload.status,
    startedAt: payload.startedAt,
    completedAt: payload.completedAt,
    release: Object.fromEntries(RELEASE_KEYS.map((key) => [key, payload.release[key]])),
    hashes: Object.fromEntries(HASH_KEYS.map((key) => [key, payload.hashes[key]])),
    counts: Object.fromEntries(COUNT_KEYS.map((key) => [key, payload.counts[key]])),
    adapterResolution,
    currentness: currentness.value,
  };
  return { ok: true, value: normalized, canonicalPayload: JSON.stringify(normalized) };
}

export async function readRequestPayload(request, options = {}) {
  const tooLargeError = options.tooLargeError || "heartbeat_too_large";
  const invalidJsonError = options.invalidJsonError || "invalid_json";
  const maxBytes = Number.isSafeInteger(options.maxBytes) && options.maxBytes > 0 ? options.maxBytes : MAX_BODY_BYTES;
  const declaredLength = Number(request.headers.get("Content-Length") || 0);
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    return { ok: false, status: 413, error: tooLargeError };
  }
  const text = await request.text();
  if (new TextEncoder().encode(text).length > maxBytes) {
    return { ok: false, status: 413, error: tooLargeError };
  }
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false, status: 400, error: invalidJsonError };
  }
}

export function parseBoundedHours(value, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(168, Math.max(1, number));
}

export function parseBoundedInteger(value, fallback, minimum, maximum) {
  const number = Number(value);
  if (!Number.isInteger(number)) return fallback;
  return Math.min(maximum, Math.max(minimum, number));
}
