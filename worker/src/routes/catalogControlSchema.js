import {
  ACTIONABLE_COUNT_KEYS,
  ADAPTER_RESOLUTION_KEYS,
  ADAPTER_STATUS_COUNT_KEYS,
  ADAPTER_STATUS_VALUES,
  ATTEMPT_ID_PATTERN,
  COMMIT_PATTERN,
  CONTRACT_VERSION,
  COUNT_KEYS,
  CURRENTNESS_KEYS,
  CURRENTNESS_REASON_SET,
  CURRENTNESS_REASON_VALUES,
  DEFAULT_MAX_ATTEMPTS_PER_EPOCH,
  EPOCH_PATTERN,
  EXPECTED_SURFACE_COUNT,
  HASH_KEYS,
  HASH_PATTERN,
  MAX_BODY_BYTES,
  MAX_COUNTER,
  PRODUCER,
  RELEASE_ID_PATTERN,
  RELEASE_KEYS,
  REQUIRED_SOURCE_SURFACE_IDS,
  REQUIRED_SOURCE_SURFACE_SET,
  ROOT_KEYS,
  RUN_RETENTION_DAYS,
  SCHEMA_VERSION,
  SENT_ALERT_RETENTION_DAYS,
  SOURCE_DEBT_REASON_RULES,
  SOURCE_ELIGIBILITY_DEBT_KEYS,
  STATUS_VALUES,
} from "./catalogControlContract.js";

export {
  ACTIONABLE_COUNT_KEYS,
  ADAPTER_RESOLUTION_KEYS,
  ADAPTER_STATUS_COUNT_KEYS,
  CONTRACT_VERSION,
  COUNT_KEYS,
  CURRENTNESS_KEYS,
  CURRENTNESS_REASON_VALUES,
  DEFAULT_MAX_ATTEMPTS_PER_EPOCH,
  EXPECTED_SURFACE_COUNT,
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

function isPlainRecord(value) {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function hasExactKeys(value, expectedKeys) {
  if (!isPlainRecord(value)) return false;
  const actual = Object.keys(value).sort();
  const expected = [...expectedKeys].sort();
  return actual.length === expected.length && actual.every((key, index) => key === expected[index]);
}

export function isValidDiscordWebhookUrl(value) {
  try {
    const parsed = new URL(String(value || "").trim());
    const allowedHost = parsed.hostname === "discord.com" || parsed.hostname === "discordapp.com";
    return (
      parsed.protocol === "https:" &&
      allowedHost &&
      parsed.port === "" &&
      parsed.username === "" &&
      parsed.password === "" &&
      parsed.search === "" &&
      parsed.hash === "" &&
      /^\/api\/webhooks\/\d+\/[A-Za-z0-9._-]+$/.test(parsed.pathname)
    );
  } catch {
    return false;
  }
}

function timingSafeEqual(leftValue, rightValue) {
  const left = new TextEncoder().encode(String(leftValue || ""));
  const right = new TextEncoder().encode(String(rightValue || ""));
  let difference = left.length ^ right.length;
  for (let index = 0; index < 2048; index += 1) {
    difference |= (left[index] || 0) ^ (right[index] || 0);
  }
  return difference === 0;
}

function canonicalJson(value) {
  if (Array.isArray(value)) {
    return "[" + value.map(canonicalJson).join(",") + "]";
  }
  if (value && typeof value === "object") {
    return "{" + Object.keys(value)
      .sort()
      .map((key) => JSON.stringify(key) + ":" + canonicalJson(value[key]))
      .join(",") + "}";
  }
  return JSON.stringify(value);
}

async function sha256CanonicalJson(value) {
  const encoded = new TextEncoder().encode(canonicalJson(value));
  const digest = await crypto.subtle.digest("SHA-256", encoded);
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

export function currentnessHashPayload(heartbeat) {
  const currentnessCore = Object.fromEntries(
    CURRENTNESS_KEYS
      .filter((key) => key !== "currentnessHash")
      .map((key) => [key, heartbeat.currentness[key]])
  );
  return {
    schemaVersion: heartbeat.schemaVersion,
    contractVersion: heartbeat.contractVersion,
    producer: heartbeat.producer,
    attemptId: heartbeat.attemptId,
    epoch: heartbeat.epoch,
    fullRun: heartbeat.fullRun,
    scoped: heartbeat.scoped,
    status: heartbeat.status,
    startedAt: heartbeat.startedAt,
    completedAt: heartbeat.completedAt,
    release: heartbeat.release,
    hashes: heartbeat.hashes,
    counts: heartbeat.counts,
    adapterResolution: heartbeat.adapterResolution,
    currentness: currentnessCore,
  };
}

export async function computeCurrentnessHash(heartbeat) {
  return sha256CanonicalJson(currentnessHashPayload(heartbeat));
}

export async function verifyHeartbeatCurrentnessHash(heartbeat) {
  const expected = String(heartbeat?.currentness?.currentnessHash || "");
  if (!HASH_PATTERN.test(expected)) return false;
  const computed = await computeCurrentnessHash(heartbeat);
  return timingSafeEqual(computed, expected);
}

export async function withComputedCurrentnessHash(heartbeat) {
  const currentness = {
    ...heartbeat.currentness,
    currentnessHash: await computeCurrentnessHash(heartbeat),
  };
  return { ...heartbeat, currentness };
}

export function areCatalogControlTokensSeparated(heartbeatToken, statusToken) {
  const heartbeat = String(heartbeatToken || "").trim();
  const status = String(statusToken || "").trim();
  return Boolean(heartbeat && status && !timingSafeEqual(heartbeat, status));
}

function readBearerToken(request) {
  const authorization = request.headers.get("Authorization") || "";
  const match = authorization.match(/^Bearer ([^\s]+)$/i);
  return match?.[1] || "";
}

export function isAuthorized(request, expectedToken) {
  const expected = String(expectedToken || "").trim();
  const received = readBearerToken(request);
  return Boolean(
    expected &&
    received &&
    expected.length <= 512 &&
    received.length <= 512 &&
    timingSafeEqual(received, expected)
  );
}

function isValidIsoTimestamp(value) {
  if (typeof value !== "string" || value.length < 20 || value.length > 30) return false;
  const milliseconds = Date.parse(value);
  return Number.isFinite(milliseconds) && new Date(milliseconds).toISOString() === value;
}

function isValidEpoch(value) {
  if (typeof value !== "string" || !EPOCH_PATTERN.test(value)) return false;
  const parsed = new Date(value + "T00:00:00.000Z");
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function isValidCounter(value) {
  return Number.isSafeInteger(value) && value >= 0 && value <= MAX_COUNTER;
}

function isSortedUniqueStringArray(value, allowedValues = null) {
  return Boolean(
    Array.isArray(value) &&
    value.every((item, index) =>
      typeof item === "string" &&
      (index === 0 || value[index - 1] < item) &&
      (!allowedValues || allowedValues.has(item))
    )
  );
}

export function adapterStatusFromCounts(statusCounts) {
  if (Number(statusCounts?.MIGRATION_REQUIRED || 0) > 0) return "MIGRATION_REQUIRED";
  if (Number(statusCounts?.BLOCKED || 0) > 0) return "BLOCKED";
  if (Number(statusCounts?.REVIEW_READY || 0) > 0) return "REVIEW_READY";
  return "FULL_PASS";
}

function isValidAdapterStatusCounts(statusCounts, surfaceCount = EXPECTED_SURFACE_COUNT) {
  return Boolean(
    hasExactKeys(statusCounts, ADAPTER_STATUS_COUNT_KEYS) &&
    ADAPTER_STATUS_COUNT_KEYS.every((key) => isValidCounter(statusCounts[key])) &&
    ADAPTER_STATUS_COUNT_KEYS.reduce((total, key) => total + statusCounts[key], 0) === surfaceCount
  );
}

export function isValidAdapterResolutionCore(value, expectedBinding = null) {
  if (
    !hasExactKeys(value, ADAPTER_RESOLUTION_KEYS) ||
    !isValidAdapterStatusCounts(value.statusCounts, value.surfaceCount) ||
    value.surfaceCount !== EXPECTED_SURFACE_COUNT ||
    !ADAPTER_STATUS_VALUES.has(value.status) ||
    typeof value.current !== "boolean" ||
    !isValidCounter(value.currentnessBlockerCount)
  ) {
    return false;
  }
  const derivedStatus = adapterStatusFromCounts(value.statusCounts);
  const fullPass = value.statusCounts.FULL_PASS === value.surfaceCount;
  if (
    value.status !== derivedStatus ||
    value.current !== fullPass ||
    value.currentnessBlockerCount !== value.surfaceCount - value.statusCounts.FULL_PASS
  ) {
    return false;
  }
  if (!expectedBinding) return true;
  return Boolean(
    value.surfaceCount === expectedBinding.surfaceCount &&
    value.status === expectedBinding.adapterStatus &&
    value.current === expectedBinding.adapterCurrent &&
    ADAPTER_STATUS_COUNT_KEYS.every(
      (key) => value.statusCounts[key] === expectedBinding.adapterStatusCounts[key]
    )
  );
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

export function validateExpectedCatalogControlBinding(binding) {
  const errors = [];
  if (!hasExactKeys(binding, EXPECTED_BINDING_KEYS)) return ["binding_shape_invalid"];
  if (!COMMIT_PATTERN.test(String(binding.appSnapshotCommit || ""))) {
    errors.push("app_snapshot_commit_invalid");
  }
  if (!RELEASE_ID_PATTERN.test(String(binding.releaseId || ""))) errors.push("release_id_invalid");
  if (!isValidIsoTimestamp(binding.verifiedAt)) errors.push("release_verified_at_invalid");
  if (!Number.isSafeInteger(binding.artifactCount) || binding.artifactCount < 8) {
    errors.push("artifact_count_invalid");
  }
  for (const [field] of BOUND_HASH_ENV) {
    if (!HASH_PATTERN.test(String(binding[field] || ""))) errors.push(field + "_invalid");
  }
  if (binding.surfaceCount !== EXPECTED_SURFACE_COUNT) errors.push("surface_count_invalid");
  if (!Number.isInteger(binding.componentCount) || binding.componentCount < 1) {
    errors.push("component_count_invalid");
  }
  if (!isValidAdapterStatusCounts(binding.adapterStatusCounts, EXPECTED_SURFACE_COUNT)) {
    errors.push("adapter_status_counts_invalid");
  } else {
    const derivedStatus = adapterStatusFromCounts(binding.adapterStatusCounts);
    if (
      binding.adapterStatus !== derivedStatus ||
      binding.adapterStatus !== "FULL_PASS" ||
      binding.adapterStatusCounts.FULL_PASS !== EXPECTED_SURFACE_COUNT ||
      binding.adapterStatusCounts.BLOCKED !== 0 ||
      binding.adapterStatusCounts.MIGRATION_REQUIRED !== 0 ||
      binding.adapterStatusCounts.REVIEW_READY !== 0
    ) {
      errors.push("adapter_status_invalid");
    }
    if (binding.adapterCurrent !== true) errors.push("adapter_current_invalid");
  }
  return errors;
}

export function isExpectedCatalogControlBindingConfigured(binding) {
  return validateExpectedCatalogControlBinding(binding).length === 0;
}

export function isValidCurrentnessCore(
  value,
  { sourcesTotal, pendingEvents, adapterResolution } = {},
) {
  if (
    !hasExactKeys(value, CURRENTNESS_KEYS) ||
    !hasExactKeys(value.sourceEligibilityDebtCounts, SOURCE_ELIGIBILITY_DEBT_KEYS)
  ) {
    return false;
  }
  const debt = value.sourceEligibilityDebtCounts;
  const categoryKeys = SOURCE_ELIGIBILITY_DEBT_KEYS.slice(2);
  if (
    typeof value.fullyCurrent !== "boolean" ||
    !isSortedUniqueStringArray(value.reasons, CURRENTNESS_REASON_SET) ||
    value.reasons.length > CURRENTNESS_REASON_VALUES.length ||
    !isValidCounter(value.unresolvedSourceCount) ||
    SOURCE_ELIGIBILITY_DEBT_KEYS.some((key) => !isValidCounter(debt[key])) ||
    !isValidCounter(sourcesTotal) ||
    !isValidCounter(pendingEvents) ||
    debt.activeSources !== sourcesTotal ||
    debt.ineligibleSources !== value.unresolvedSourceCount ||
    debt.ineligibleSources > debt.activeSources ||
    categoryKeys.some((key) => debt[key] > debt.ineligibleSources) ||
    debt.officialOwnershipSources > debt.sourcePolicySources ||
    (
      debt.ineligibleSources > 0 &&
      categoryKeys.every((key) => debt[key] === 0)
    ) ||
    debt.otherSources +
      Math.max(0, ...categoryKeys.filter((key) => key !== "otherSources").map((key) => debt[key])) >
      debt.ineligibleSources ||
    !isValidCounter(value.requiredSourceSurfaceCount) ||
    value.requiredSourceSurfaceCount !== REQUIRED_SOURCE_SURFACE_IDS.length ||
    !isValidCounter(value.zeroFactRequiredSourceSurfaceCount) ||
    value.zeroFactRequiredSourceSurfaceCount > value.requiredSourceSurfaceCount ||
    !isSortedUniqueStringArray(value.zeroFactRequiredSourceSurfaceIds, REQUIRED_SOURCE_SURFACE_SET) ||
    value.zeroFactRequiredSourceSurfaceIds.length !== value.zeroFactRequiredSourceSurfaceCount ||
    !isValidCounter(value.unresolvedSurfaceCount) ||
    !isValidCounter(value.migrationRequiredCount) ||
    !isValidCounter(value.overdueCount) ||
    value.overdueCount > value.unresolvedSurfaceCount ||
    (value.oldestPendingAt !== null && !isValidIsoTimestamp(value.oldestPendingAt)) ||
    !isValidCounter(value.expectedSurfaceCount) ||
    !isValidCounter(value.observedSurfaceCount) ||
    !isValidCounter(value.expectedComponentCount) ||
    !isValidCounter(value.observedComponentCount) ||
    !HASH_PATTERN.test(String(value.currentnessHash || ""))
  ) {
    return false;
  }

  const reasonSet = new Set(value.reasons);
  const sourceDebtReasonsMatch = SOURCE_DEBT_REASON_RULES.every(
    ([reason, key]) => reasonSet.has(reason) === (debt[key] > 0)
  );
  const adapterMatches = !adapterResolution || Boolean(
    isValidAdapterResolutionCore(adapterResolution) &&
    value.unresolvedSurfaceCount >= adapterResolution.currentnessBlockerCount &&
    value.migrationRequiredCount >= adapterResolution.statusCounts.MIGRATION_REQUIRED &&
    reasonSet.has("ADAPTER_RESOLUTION_UNRESOLVED") ===
      (adapterResolution.currentnessBlockerCount > 0) &&
    reasonSet.has("ADAPTER_MIGRATION_REQUIRED") ===
      (adapterResolution.statusCounts.MIGRATION_REQUIRED > 0)
  );
  return Boolean(
    sourceDebtReasonsMatch &&
    adapterMatches &&
    reasonSet.has("SURFACE_SOURCE_FACTS_UNRESOLVED") ===
      (value.zeroFactRequiredSourceSurfaceCount > 0) &&
    reasonSet.has("SURFACE_CHECKS_UNRESOLVED") ===
      (value.unresolvedSurfaceCount > 0) &&
    reasonSet.has("SURFACE_CLASSIFICATION_INCOMPLETE") ===
      (value.migrationRequiredCount > 0) &&
    reasonSet.has("OPEN_WORK_EVENTS") === (pendingEvents > 0)
  );
}

function normalizeCurrentness(value, heartbeat, expectedBinding, adapterResolution) {
  if (
    !hasExactKeys(value, CURRENTNESS_KEYS) ||
    !hasExactKeys(value?.sourceEligibilityDebtCounts, SOURCE_ELIGIBILITY_DEBT_KEYS)
  ) {
    return { ok: false, error: "invalid_heartbeat_currentness_shape" };
  }
  if (
    !isValidCurrentnessCore(value, {
      sourcesTotal: heartbeat.counts.sourcesTotal,
      pendingEvents: heartbeat.counts.pendingEvents,
      adapterResolution,
    })
  ) {
    return { ok: false, error: "invalid_heartbeat_currentness" };
  }

  const debt = Object.fromEntries(
    SOURCE_ELIGIBILITY_DEBT_KEYS.map((key) => [key, value.sourceEligibilityDebtCounts[key]])
  );
  const observedCountsMatch =
    value.observedSurfaceCount === heartbeat.counts.surfacesDiscovered &&
    value.observedComponentCount === heartbeat.counts.componentsDiscovered;
  const expectedCountsMatch =
    value.expectedSurfaceCount === expectedBinding.surfaceCount &&
    value.expectedComponentCount === expectedBinding.componentCount;
  const pendingTimeMatches =
    (heartbeat.counts.pendingEvents === 0 && value.oldestPendingAt === null) ||
    (
      heartbeat.counts.pendingEvents > 0 &&
      value.oldestPendingAt !== null &&
      Date.parse(value.oldestPendingAt) <= Date.parse(heartbeat.completedAt)
    );
  const hasActionableCounts = ACTIONABLE_COUNT_KEYS.some(
    (key) => Number(heartbeat.counts[key] || 0) > 0
  );
  const hasSourceDebt = SOURCE_ELIGIBILITY_DEBT_KEYS.slice(1).some(
    (key) => debt[key] > 0
  );
  const hasCurrentnessDebt =
    value.reasons.length > 0 ||
    value.unresolvedSourceCount > 0 ||
    hasSourceDebt ||
    value.zeroFactRequiredSourceSurfaceCount > 0 ||
    value.zeroFactRequiredSourceSurfaceIds.length > 0 ||
    value.unresolvedSurfaceCount > 0 ||
    value.migrationRequiredCount > 0 ||
    value.overdueCount > 0 ||
    value.oldestPendingAt !== null ||
    value.expectedSurfaceCount !== value.observedSurfaceCount ||
    value.expectedComponentCount !== value.observedComponentCount ||
    hasActionableCounts;

  if (
    !observedCountsMatch ||
    !expectedCountsMatch ||
    !pendingTimeMatches ||
    value.fullyCurrent === hasCurrentnessDebt ||
    (heartbeat.status === "completed") !== value.fullyCurrent ||
    (heartbeat.status === "completed" && !adapterResolution.current)
  ) {
    return { ok: false, error: "contradictory_heartbeat_currentness" };
  }

  return {
    ok: true,
    value: {
      fullyCurrent: value.fullyCurrent,
      reasons: [...value.reasons],
      unresolvedSourceCount: value.unresolvedSourceCount,
      sourceEligibilityDebtCounts: debt,
      requiredSourceSurfaceCount: value.requiredSourceSurfaceCount,
      zeroFactRequiredSourceSurfaceCount: value.zeroFactRequiredSourceSurfaceCount,
      zeroFactRequiredSourceSurfaceIds: [...value.zeroFactRequiredSourceSurfaceIds],
      unresolvedSurfaceCount: value.unresolvedSurfaceCount,
      migrationRequiredCount: value.migrationRequiredCount,
      overdueCount: value.overdueCount,
      oldestPendingAt: value.oldestPendingAt,
      expectedSurfaceCount: value.expectedSurfaceCount,
      observedSurfaceCount: value.observedSurfaceCount,
      expectedComponentCount: value.expectedComponentCount,
      observedComponentCount: value.observedComponentCount,
      currentnessHash: value.currentnessHash,
    },
  };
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
      payload.counts.surfacesDiscovered !== EXPECTED_SURFACE_COUNT ||
      payload.counts.surfacesDiscovered !== expectedBinding.surfaceCount ||
      payload.counts.componentsDiscovered !== expectedBinding.componentCount ||
      payload.counts.stateCorrupt > 0 ||
      payload.counts.unownedSurfaces > 0 ||
      payload.counts.unownedComponents > 0 ||
      payload.counts.brokenSource > 0 ||
      payload.counts.fetchError > 0 ||
      payload.counts.securityReview > 0 ||
      payload.counts.bindingMiss > 0 ||
      adapterResolution.statusCounts.FULL_PASS !== EXPECTED_SURFACE_COUNT ||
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

export async function readRequestPayload(request) {
  const declaredLength = Number(request.headers.get("Content-Length") || 0);
  if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) {
    return { ok: false, status: 413, error: "heartbeat_too_large" };
  }
  const text = await request.text();
  if (new TextEncoder().encode(text).length > MAX_BODY_BYTES) {
    return { ok: false, status: 413, error: "heartbeat_too_large" };
  }
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false, status: 400, error: "invalid_json" };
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
