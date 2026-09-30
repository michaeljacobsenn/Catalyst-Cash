import { getMissingCatalogReadinessWorkerBindings } from "../lib/runtimeConfig.js";
import { validateConfiguredCatalogSigningKeyPair } from "../lib/catalogSigningReadiness.js";

import {
  ACTIONABLE_COUNT_KEYS,
  ADAPTER_STATUS_COUNT_KEYS,
  CONTRACT_VERSION,
  COUNT_KEYS,
  HASH_PATTERN,
  PRODUCER,
  SCHEMA_VERSION,
  SOURCE_ELIGIBILITY_DEBT_KEYS,
  areCatalogControlTokensSeparated,
  expectedCatalogControlBindingFromEnv,
  isValidAdapterResolutionCore,
  isValidCurrentnessCore,
  isValidDiscordWebhookUrl,
  validateCaptureExpectedCatalogControlBinding,
  validateExpectedCatalogControlBinding,
} from "./catalogControlSchema.js";
import {
  ACTIVE_CATALOG_SIGNING_KEY_ID,
} from "../../../shared/catalogSigningKeys.js";

export const REQUIRED_STORAGE_COLUMNS = Object.freeze({
  catalog_control_runs: Object.freeze([
    "attempt_id",
    "producer",
    "epoch",
    "status",
    "started_at",
    "completed_at",
    "received_at",
    "surface_contract_hash",
    "component_census_hash",
    "registry_hash",
    "inventory_hash",
    "state_hash",
    "queue_watermark",
    "attempt_manifest_hash",
    "schema_version",
    "contract_version",
    "app_snapshot_commit",
    "release_id",
    "release_verified_at",
    "artifact_count",
    "promotion_manifest_canonical_hash",
    "promoted_manifest_bytes_hash",
    "contract_canonical_hash",
    "contract_bytes_hash",
    "census_canonical_hash",
    "census_bytes_hash",
    "compact_census_projection_canonical_hash",
    "compact_census_projection_bytes_hash",
    "compact_census_receipt_canonical_hash",
    "compact_census_receipt_bytes_hash",
    "coverage_export_canonical_hash",
    "coverage_export_bytes_hash",
    "ledger_resolution_canonical_hash",
    "ledger_resolution_bytes_hash",
    "adapter_resolution_canonical_hash",
    "adapter_resolution_bytes_hash",
    "bundle_manifest_canonical_hash",
    "bundle_manifest_bytes_hash",
    "artifact_index_canonical_hash",
    "release_binding_receipt_canonical_hash",
    "adapter_surface_count",
    "adapter_status",
    "adapter_current",
    "adapter_currentness_blocker_count",
    "adapter_status_counts_json",
    "counts_json",
    "currentness_json",
    "payload_json",
  ]),
  catalog_control_monitor: Object.freeze([
    "monitor_id",
    "last_healthy_at",
    "last_alert_fingerprint",
    "last_alerted_at",
    "updated_at",
  ]),
  catalog_control_alert_outbox: Object.freeze([
    "fingerprint",
    "alert_kind",
    "message",
    "status",
    "attempt_count",
    "next_attempt_at",
    "lease_until",
    "last_error",
    "created_at",
    "updated_at",
    "sent_at",
  ]),
});

export const CATALOG_CONTROL_RUN_SELECT_COLUMNS = [
  "attempt_id", "producer", "epoch", "status", "started_at", "completed_at", "received_at",
  "schema_version", "contract_version", "app_snapshot_commit", "release_id",
  "release_verified_at", "artifact_count", "promotion_manifest_canonical_hash",
  "promoted_manifest_bytes_hash", "contract_canonical_hash", "contract_bytes_hash",
  "census_canonical_hash", "census_bytes_hash",
  "compact_census_projection_canonical_hash", "compact_census_projection_bytes_hash",
  "compact_census_receipt_canonical_hash", "compact_census_receipt_bytes_hash",
  "coverage_export_canonical_hash", "coverage_export_bytes_hash",
  "ledger_resolution_canonical_hash", "ledger_resolution_bytes_hash",
  "adapter_resolution_canonical_hash", "adapter_resolution_bytes_hash",
  "bundle_manifest_canonical_hash", "bundle_manifest_bytes_hash",
  "artifact_index_canonical_hash", "release_binding_receipt_canonical_hash",
  "registry_hash", "inventory_hash", "state_hash",
  "queue_watermark", "attempt_manifest_hash", "adapter_surface_count", "adapter_status",
  "adapter_current", "adapter_currentness_blocker_count", "adapter_status_counts_json",
  "counts_json", "currentness_json", "payload_json",
].join(", ");

const STORAGE_SCHEMA_CACHE = new WeakMap();
const STORAGE_SCHEMA_HEALTHY_TTL_MS = 60_000;
const STORAGE_SCHEMA_ERROR_TTL_MS = 5_000;
const MAX_COUNTER = 10_000_000;
const WORKER_VERSION_ID_PATTERN =
  /^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const CATALOG_PRIVATE_KEY_PATTERN = /^[A-Za-z0-9_-]{80,4096}$/;
function catalogRecordControlKeys() {
  return Object.freeze([
    "releaseId",
    "bundleCanonicalHash",
    "manifestBytesHash",
    "planCanonicalHash",
    "controlContractHash",
    "enforcementBundleHash",
  ]);
}
function catalogRecordControlEnv() {
  return Object.freeze([
    ["releaseId", "CATALOG_RECORD_CONTROL_RELEASE_ID"],
    ["bundleCanonicalHash", "CATALOG_RECORD_CONTROL_BUNDLE_CANONICAL_HASH"],
    ["manifestBytesHash", "CATALOG_RECORD_CONTROL_MANIFEST_BYTES_HASH"],
    ["planCanonicalHash", "CATALOG_RECORD_CONTROL_PLAN_CANONICAL_HASH"],
    ["controlContractHash", "CATALOG_RECORD_CONTROL_CONTRACT_HASH"],
    ["enforcementBundleHash", "CATALOG_RECORD_CONTROL_ENFORCEMENT_BUNDLE_HASH"],
  ]);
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

function canonicalD1ReceivedAt(value) {
  if (typeof value !== "string") return null;
  const candidate = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/u.test(value)
    ? value.replace(" ", "T") + ".000Z"
    : value;
  const timestamp = Date.parse(candidate);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString() === candidate
    ? candidate
    : null;
}

function isValidCounter(value) {
  return Number.isSafeInteger(value) && value >= 0 && value <= MAX_COUNTER;
}

function hasUnsafeControlCharacter(value) {
  return [...value].some((character) => {
    const codePoint = character.codePointAt(0);
    return codePoint <= 31 || codePoint === 127;
  });
}

export function catalogRecordControlBindingFromEnv(env = {}) {
  return Object.fromEntries(
    catalogRecordControlEnv().map(([field, key]) => [
      field,
      String(env[key] || "").trim(),
    ]),
  );
}

export function validateCatalogRecordControlBinding(binding) {
  const errors = [];
  if (!hasExactKeys(binding, catalogRecordControlKeys())) {
    return ["shape_invalid"];
  }
  if (binding.releaseId === "UNSET"
    || !/^[A-Za-z0-9][A-Za-z0-9._:-]{2,127}$/.test(binding.releaseId)) {
    errors.push("release_id_invalid");
  }
  for (const key of catalogRecordControlKeys().slice(1)) {
    if (!HASH_PATTERN.test(binding[key])) errors.push(key + "_invalid");
  }
  return errors;
}

export function normalizeCatalogRecordControlBinding(value) {
  if (validateCatalogRecordControlBinding(value).length > 0) return null;
  return Object.freeze(
    Object.fromEntries(catalogRecordControlKeys().map((key) => [key, value[key]])),
  );
}

function normalizeCloudflareVersionTimestamp(value) {
  if (typeof value !== "string") return null;
  const match =
    /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,9}))?Z$/u.exec(value);
  if (!match) return null;
  const fraction = (match[2] || "").padEnd(9, "0");
  const timestamp = match[1] + "." + fraction.slice(0, 3) + "Z";
  const timestampMs = Date.parse(timestamp);
  return Number.isFinite(timestampMs)
    && new Date(timestampMs).toISOString() === timestamp
    ? timestamp
    : null;
}

export function normalizeCatalogControlRuntimeVersion(value) {
  if (!isPlainRecord(value)) return null;
  const id = String(value.id || "").trim().toLowerCase();
  const tag = value.tag === undefined || value.tag === null || value.tag === ""
    ? null
    : String(value.tag);
  const timestamp = normalizeCloudflareVersionTimestamp(value.timestamp);
  if (
    !WORKER_VERSION_ID_PATTERN.test(id) ||
    (tag !== null && (tag.length < 1 || tag.length > 128 || hasUnsafeControlCharacter(tag))) ||
    timestamp === null
  ) {
    return null;
  }
  return Object.freeze({
    id,
    tag,
    timestamp,
  });
}

async function getStorageSchemaErrors(db, options = {}) {
  const nowMs = Number.isFinite(options.nowMs) ? options.nowMs : Date.now();
  const canCache = Boolean(db && (typeof db === "object" || typeof db === "function"));
  const cached = canCache ? STORAGE_SCHEMA_CACHE.get(db) : null;
  if (!options.bypassCache && cached && nowMs < cached.expiresAt) {
    return [...cached.errors];
  }

  const errors = [];
  try {
    for (const [tableName, requiredColumns] of Object.entries(REQUIRED_STORAGE_COLUMNS)) {
      const result = await db.prepare("PRAGMA table_info(" + tableName + ")").bind().all();
      const columns = new Set((result?.results || []).map((row) => String(row?.name || "")));
      if (requiredColumns.some((column) => !columns.has(column))) {
        errors.push("storage_schema_invalid:" + tableName);
      }
    }
  } catch {
    errors.push("storage_schema_unavailable");
  }

  if (canCache) {
    const ttl = errors.length === 0
      ? STORAGE_SCHEMA_HEALTHY_TTL_MS
      : STORAGE_SCHEMA_ERROR_TTL_MS;
    STORAGE_SCHEMA_CACHE.set(db, {
      errors: [...errors],
      expiresAt: nowMs + ttl,
    });
  }
  return errors;
}

export async function getCatalogControlReadiness(env = {}, options = {}) {
  const errors = [];
  const catalogBindingsPresent = getMissingCatalogReadinessWorkerBindings(env).length === 0;
  const catalogSigningKeyPairValid = catalogBindingsPresent
    ? await validateConfiguredCatalogSigningKeyPair(env)
    : false;
  if (!catalogBindingsPresent || !catalogSigningKeyPairValid) {
    errors.push("catalog_runtime_bindings_invalid");
  }
  const heartbeatToken = String(env.CATALOG_CONTROL_HEARTBEAT_TOKEN || "").trim();
  const statusToken = String(env.CATALOG_CONTROL_STATUS_TOKEN || "").trim();
  if (heartbeatToken.length < 43 || heartbeatToken.length > 512) errors.push("heartbeat_token_invalid");
  if (statusToken.length < 43 || statusToken.length > 512) errors.push("status_token_invalid");
  if (heartbeatToken && statusToken && !areCatalogControlTokensSeparated(heartbeatToken, statusToken)) {
    errors.push("catalog_control_tokens_not_separated");
  }
  if (!HASH_PATTERN.test(String(env.CATALOG_PUBLIC_SOURCE_CANONICAL_HASH || "").trim())) {
    errors.push("public_catalog_hash_invalid");
  }
  if (!normalizeCatalogControlRuntimeVersion(env.CF_VERSION_METADATA)) {
    errors.push("worker_version_metadata_invalid");
  }
  const recordControlBinding = catalogRecordControlBindingFromEnv(env);
  errors.push(...validateCatalogRecordControlBinding(recordControlBinding).map(
    (error) => "record_control_binding_" + error,
  ));
  if (String(env.CATALOG_SIGNING_KEY_ID || "").trim()
    !== ACTIVE_CATALOG_SIGNING_KEY_ID) {
    errors.push("catalog_signing_key_id_invalid");
  }
  if (!CATALOG_PRIVATE_KEY_PATTERN.test(String(
    env.CATALOG_SIGNING_P256_PRIVATE_KEY_PKCS8_B64URL || "",
  ).trim())) {
    errors.push("catalog_signing_private_key_invalid");
  }
  if (!isValidDiscordWebhookUrl(env.DISCORD_CATALOG_CONTROL_WEBHOOK_URL)) {
    errors.push("discord_webhook_invalid");
  }
  const expectedBinding = expectedCatalogControlBindingFromEnv(env);
  const validateBinding = options.capture === true
    ? validateCaptureExpectedCatalogControlBinding : validateExpectedCatalogControlBinding;
  errors.push(...validateBinding(expectedBinding).map(
    (error) => "catalog_control_binding_" + error
  ));
  if (!env.DB) {
    errors.push("database_unavailable");
    return { ready: false, errors };
  }

  errors.push(...await getStorageSchemaErrors(env.DB, options));
  return { ready: errors.length === 0, errors };
}

function safeCounts(countsJson) {
  try {
    const counts = JSON.parse(countsJson || "{}");
    if (
      !hasExactKeys(counts, COUNT_KEYS) ||
      COUNT_KEYS.some((key) => !isValidCounter(counts[key])) ||
      counts.sourcesProcessed > counts.sourcesTotal
    ) {
      return null;
    }
    return counts;
  } catch {
    return null;
  }
}

function safeAdapterResolution(row) {
  try {
    const statusCounts = JSON.parse(row.adapter_status_counts_json || "null");
    const adapterResolution = {
      surfaceCount: row.adapter_surface_count,
      status: row.adapter_status,
      current: row.adapter_current === 1,
      currentnessBlockerCount: row.adapter_currentness_blocker_count,
      statusCounts,
    };
    return isValidAdapterResolutionCore(adapterResolution) ? adapterResolution : null;
  } catch {
    return null;
  }
}

function safeCurrentness(currentnessJson, counts, adapterResolution) {
  try {
    const currentness = JSON.parse(currentnessJson || "null");
    if (
      !counts ||
      !adapterResolution ||
      !isValidCurrentnessCore(currentness, {
        sourcesTotal: counts.sourcesTotal,
        pendingEvents: counts.pendingEvents,
        adapterResolution,
      })
    ) {
      return null;
    }
    return currentness;
  } catch {
    return null;
  }
}

function safePayload(row, summary) {
  try {
    const payload = JSON.parse(row.payload_json || "null");
    const exact = Boolean(
      isPlainRecord(payload) &&
      payload.schemaVersion === row.schema_version &&
      payload.contractVersion === row.contract_version &&
      payload.producer === row.producer &&
      payload.attemptId === row.attempt_id &&
      payload.epoch === row.epoch &&
      payload.status === row.status &&
      payload.startedAt === row.started_at &&
      payload.completedAt === row.completed_at &&
      JSON.stringify(payload.release) === JSON.stringify(summary.release) &&
      JSON.stringify(payload.hashes) === JSON.stringify(summary.hashes) &&
      JSON.stringify(payload.adapterResolution) === JSON.stringify(summary.adapterResolution) &&
      JSON.stringify(payload.counts) === row.counts_json &&
      JSON.stringify(payload.currentness) === row.currentness_json
    );
    return exact ? payload : null;
  } catch {
    return null;
  }
}

export function publicRunSummary(row) {
  if (!row) return null;
  const counts = safeCounts(row.counts_json);
  const adapterResolution = safeAdapterResolution(row);
  const currentness = safeCurrentness(row.currentness_json, counts, adapterResolution);
  const summary = {
    attemptId: row.attempt_id,
    status: row.status,
    completedAt: row.completed_at,
    receivedAt: canonicalD1ReceivedAt(row.received_at),
    release: {
      appSnapshotCommit: row.app_snapshot_commit,
      releaseId: row.release_id,
      verifiedAt: row.release_verified_at,
      artifactCount: row.artifact_count,
    },
    hashes: {
      promotionManifestCanonicalHash: row.promotion_manifest_canonical_hash,
      promotedManifestBytesHash: row.promoted_manifest_bytes_hash,
      contractCanonicalHash: row.contract_canonical_hash,
      contractBytesHash: row.contract_bytes_hash,
      censusCanonicalHash: row.census_canonical_hash,
      censusBytesHash: row.census_bytes_hash,
      compactCensusProjectionCanonicalHash: row.compact_census_projection_canonical_hash,
      compactCensusProjectionBytesHash: row.compact_census_projection_bytes_hash,
      compactCensusReceiptCanonicalHash: row.compact_census_receipt_canonical_hash,
      compactCensusReceiptBytesHash: row.compact_census_receipt_bytes_hash,
      coverageExportCanonicalHash: row.coverage_export_canonical_hash,
      coverageExportBytesHash: row.coverage_export_bytes_hash,
      ledgerResolutionCanonicalHash: row.ledger_resolution_canonical_hash,
      ledgerResolutionBytesHash: row.ledger_resolution_bytes_hash,
      adapterResolutionCanonicalHash: row.adapter_resolution_canonical_hash,
      adapterResolutionBytesHash: row.adapter_resolution_bytes_hash,
      bundleManifestCanonicalHash: row.bundle_manifest_canonical_hash,
      bundleManifestBytesHash: row.bundle_manifest_bytes_hash,
      artifactIndexCanonicalHash: row.artifact_index_canonical_hash,
      releaseBindingReceiptCanonicalHash: row.release_binding_receipt_canonical_hash,
      registryHash: row.registry_hash,
      inventoryHash: row.inventory_hash,
      stateHash: row.state_hash,
      queueWatermark: row.queue_watermark,
      attemptManifestHash: row.attempt_manifest_hash,
    },
    adapterResolution,
    counts,
    currentness,
    integrityValid: false,
  };
  const hashesValid = Object.values(summary.hashes).every((hash) => HASH_PATTERN.test(String(hash || "")));
  const releaseVerifiedAtMs = Date.parse(summary.release.verifiedAt || "");
  const identityValid = Boolean(
    row.schema_version === SCHEMA_VERSION &&
    row.contract_version === CONTRACT_VERSION &&
    row.producer === PRODUCER &&
    /^[a-f0-9]{40}$/.test(String(summary.release.appSnapshotCommit || "")) &&
    /^[A-Za-z0-9][A-Za-z0-9_.:@-]{7,127}$/.test(String(summary.release.releaseId || "")) &&
    Number.isFinite(releaseVerifiedAtMs) &&
    new Date(releaseVerifiedAtMs).toISOString() === summary.release.verifiedAt &&
    releaseVerifiedAtMs <= Date.parse(summary.completedAt || "") &&
    Number.isSafeInteger(summary.release.artifactCount) &&
    summary.release.artifactCount >= 8
  );
  summary.integrityValid = Boolean(
    identityValid &&
    hashesValid &&
    counts &&
    adapterResolution &&
    currentness &&
    safePayload(row, summary)
  );
  return summary;
}

function isAuthoritativeFullCurrent(summary, expectedBinding) {
  const currentness = summary?.currentness;
  const counts = summary?.counts || {};
  const adapter = summary?.adapterResolution;
  return Boolean(
    Number.isSafeInteger(expectedBinding?.surfaceCount) &&
    expectedBinding.surfaceCount > 0 &&
    summary?.integrityValid === true &&
    adapter?.current === true &&
    adapter.status === "FULL_PASS" &&
    adapter.surfaceCount === expectedBinding.surfaceCount &&
    adapter.statusCounts.FULL_PASS === expectedBinding.surfaceCount &&
    adapter.statusCounts.MIGRATION_REQUIRED === 0 &&
    adapter.currentnessBlockerCount === 0 &&
    currentness?.fullyCurrent === true &&
    currentness.reasons.length === 0 &&
    currentness.unresolvedSourceCount === 0 &&
    SOURCE_ELIGIBILITY_DEBT_KEYS.slice(1).every(
      (key) => currentness.sourceEligibilityDebtCounts[key] === 0
    ) &&
    currentness.zeroFactRequiredSourceSurfaceCount === 0 &&
    currentness.zeroFactRequiredSourceSurfaceIds.length === 0 &&
    currentness.unresolvedSurfaceCount === 0 &&
    currentness.migrationRequiredCount === 0 &&
    currentness.overdueCount === 0 &&
    currentness.oldestPendingAt === null &&
    currentness.expectedSurfaceCount === currentness.observedSurfaceCount &&
    currentness.expectedComponentCount === currentness.observedComponentCount &&
    currentness.observedSurfaceCount === expectedBinding.surfaceCount &&
    currentness.observedSurfaceCount === counts.surfacesDiscovered &&
    currentness.observedComponentCount === counts.componentsDiscovered &&
    ACTIONABLE_COUNT_KEYS.every((key) => Number(counts[key] || 0) === 0)
  );
}

export function hasCaptureReleaseBinding(summary, expectedBinding) {
  if (!summary?.integrityValid || validateCaptureExpectedCatalogControlBinding(expectedBinding).length > 0) {
    return false;
  }
  const hashes = summary.hashes;
  return Boolean(
    summary.release.appSnapshotCommit === expectedBinding.appSnapshotCommit &&
    summary.release.releaseId === expectedBinding.releaseId &&
    summary.release.verifiedAt === expectedBinding.verifiedAt &&
    summary.release.artifactCount === expectedBinding.artifactCount &&
    hashes.promotionManifestCanonicalHash === expectedBinding.promotionManifestCanonicalHash &&
    hashes.promotedManifestBytesHash === expectedBinding.promotedManifestBytesHash &&
    hashes.contractCanonicalHash === expectedBinding.contractCanonicalHash &&
    hashes.contractBytesHash === expectedBinding.contractBytesHash &&
    hashes.censusCanonicalHash === expectedBinding.censusCanonicalHash &&
    hashes.censusBytesHash === expectedBinding.censusBytesHash &&
    hashes.compactCensusProjectionCanonicalHash ===
      expectedBinding.compactCensusProjectionCanonicalHash &&
    hashes.compactCensusProjectionBytesHash === expectedBinding.compactCensusProjectionBytesHash &&
    hashes.compactCensusReceiptCanonicalHash === expectedBinding.compactCensusReceiptCanonicalHash &&
    hashes.compactCensusReceiptBytesHash === expectedBinding.compactCensusReceiptBytesHash &&
    hashes.coverageExportCanonicalHash === expectedBinding.coverageExportCanonicalHash &&
    hashes.coverageExportBytesHash === expectedBinding.coverageExportBytesHash &&
    hashes.ledgerResolutionCanonicalHash === expectedBinding.ledgerResolutionCanonicalHash &&
    hashes.ledgerResolutionBytesHash === expectedBinding.ledgerResolutionBytesHash &&
    hashes.adapterResolutionCanonicalHash === expectedBinding.adapterResolutionCanonicalHash &&
    hashes.adapterResolutionBytesHash === expectedBinding.adapterResolutionBytesHash &&
    hashes.bundleManifestCanonicalHash === expectedBinding.bundleManifestCanonicalHash &&
    hashes.bundleManifestBytesHash === expectedBinding.bundleManifestBytesHash &&
    hashes.artifactIndexCanonicalHash === expectedBinding.artifactIndexCanonicalHash &&
    hashes.releaseBindingReceiptCanonicalHash ===
      expectedBinding.releaseBindingReceiptCanonicalHash &&
    // Capture binds the release hashes and observed structural surface count.
    // Publication separately requires the configured FULL_PASS adapter state.
    summary.adapterResolution.surfaceCount === expectedBinding.surfaceCount &&
    summary.currentness.expectedSurfaceCount === expectedBinding.surfaceCount &&
    summary.currentness.expectedComponentCount === expectedBinding.componentCount
  );
}

export function isLivenessAcceptedSummary(summary) {
  return Boolean(
    summary?.integrityValid === true &&
    ["completed", "degraded"].includes(summary.status) &&
    summary.adapterResolution &&
    summary.currentness &&
    Number(summary.counts?.sourcesTotal || 0) > 0 &&
    summary.counts.sourcesProcessed === summary.counts.sourcesTotal
  );
}

export function evaluateControlStatus(status, now, staleHours, expectedBinding = {}) {
  const latest = publicRunSummary(status.latest);
  const latestLivenessAccepted = publicRunSummary(status.latestLivenessAccepted);
  const latestFullCurrent = publicRunSummary(status.latestFullCurrent);
  const latestAtMs = Date.parse(latest?.completedAt || "");
  const acceptedAtMs = isLivenessAcceptedSummary(latestLivenessAccepted)
    ? Date.parse(latestLivenessAccepted.completedAt)
    : Number.NaN;
  const ageMs = Number.isFinite(acceptedAtMs)
    ? now.getTime() - acceptedAtMs
    : Number.POSITIVE_INFINITY;
  const stale = !Number.isFinite(acceptedAtMs) || ageMs > staleHours * 60 * 60 * 1000;
  const latestUnacceptedActive = Boolean(
    latest &&
    !isLivenessAcceptedSummary(latest) &&
    (!Number.isFinite(acceptedAtMs) || (Number.isFinite(latestAtMs) && latestAtMs >= acceptedAtMs))
  );
  const livenessHealthy = !stale && !latestUnacceptedActive;
  const releaseBindingCurrent = hasCaptureReleaseBinding(latestLivenessAccepted, expectedBinding);
  const captureReady = Boolean(livenessHealthy && releaseBindingCurrent);
  // Publication binds the configured adapter state too (live 764b0b00 refused a heartbeat whose
  // adapter resolution differed from the binding's; capture admission now accepts it, so the
  // public gate must): the configured binding itself must be publishable (FULL_PASS, current)
  // and state exactly the heartbeat's per-status counts.
  const configuredAdapter = latestLivenessAccepted?.adapterResolution;
  const catalogReady = Boolean(
    livenessHealthy &&
    latestLivenessAccepted?.status === "completed" &&
    releaseBindingCurrent &&
    validateExpectedCatalogControlBinding(expectedBinding).length === 0 &&
    ADAPTER_STATUS_COUNT_KEYS.every(
      (key) => configuredAdapter?.statusCounts?.[key] === expectedBinding.adapterStatusCounts?.[key]
    ) &&
    isAuthoritativeFullCurrent(latestLivenessAccepted, expectedBinding)
  );
  const reason = latestUnacceptedActive
    ? "latest_attempt_" + latest.status +
      (latest.status === "degraded" ? "_incomplete" : latest.status === "completed" ? "_invalid" : "")
    : stale
      ? (latestLivenessAccepted ? "stale" : "missing")
      : !releaseBindingCurrent
        ? "release_binding_awaiting_fresh_heartbeat"
        : !catalogReady
          ? "catalog_action_required"
          : null;
  return {
    livenessHealthy,
    catalogReady,
    captureReady,
    releaseBindingCurrent,
    contractCurrent: releaseBindingCurrent,
    reason,
    ageHours: Number.isFinite(ageMs) ? Math.max(0, Math.floor(ageMs / (60 * 60 * 1000))) : null,
    latest,
    latestLivenessAccepted,
    latestFullCurrent,
    pendingAlertCount: status.pendingAlertCount,
  };
}
