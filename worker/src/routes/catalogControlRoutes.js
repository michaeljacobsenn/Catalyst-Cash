import {
  buildCatalogControlLiveStatusResponse,
  signCatalogControlLiveStatusAttestation,
  verifyCatalogControlLiveStatusAttestation,
} from "./catalogControlLiveStatus.js";
import {
  alertFailedHeartbeat,
  flushCatalogControlAlerts,
  loadMonitorStatus,
  monitorCatalogControl,
  purgeCatalogControlHistory,
} from "./catalogControlAlerts.js";
import {
  evaluateControlStatus,
  getCatalogControlReadiness,
  isLivenessAcceptedSummary,
  publicRunSummary,
} from "./catalogControlReadiness.js";
import {
  ADAPTER_STATUS_COUNT_KEYS,
  CONTRACT_VERSION,
  COUNT_KEYS,
  CURRENTNESS_KEYS,
  CURRENTNESS_REASON_VALUES,
  DEFAULT_MAX_ATTEMPTS_PER_EPOCH,
  HASH_KEYS,
  PRODUCER,
  SCHEMA_VERSION,
  areCatalogControlTokensSeparated,
  expectedCatalogControlBindingFromEnv,
  isAuthorized,
  validateCaptureExpectedCatalogControlBinding,
  jsonResponse,
  normalizeHeartbeat,
  parseBoundedHours,
  parseBoundedInteger,
  readRequestPayload,
  verifyHeartbeatCurrentnessHash,
} from "./catalogControlSchema.js";
import { C341_PUBLIC_HOLD, c341PublicCatalogHeld } from "./catalogControlK1PilotPurpose.js";
import { handleCatalogControlA6AuthorityWitness } from "./catalogControlA6AuthorityWitness.js";
import { handleCatalogControlA6AuthorityRoute } from "./catalogControlA6Authority.js";
import { handleCatalogControlA6AuthorityControlRoute } from "./catalogControlA6AuthorityControl.js";
import { handleCatalogControlCompilerDeliveryRoute } from "./catalogControlCompilerDelivery.js";
import { getA6AuthorityReadiness } from "./catalogControlA6AuthorityReadiness.js";
import { handleCatalogControlScopedOccurrenceRoute } from "./catalogControlScopedOccurrence.js";
import { handleCatalogControlCaptureLivenessRoute } from "./catalogControlCaptureLiveness.js";

export {
  flushCatalogControlAlerts,
  getCatalogControlReadiness,
  monitorCatalogControl,
  purgeCatalogControlHistory,
  signCatalogControlLiveStatusAttestation,
  verifyCatalogControlLiveStatusAttestation,
};

const HEARTBEAT_PATH = "/api/admin/catalog-control/heartbeat";
const STATUS_PATH = "/api/admin/catalog-control/status";
async function loadRunByAttemptId(db, attemptId) {
  return db.prepare(
    "SELECT attempt_id, release_id, completed_at, payload_json, received_at " +
    "FROM catalog_control_runs WHERE attempt_id = ?"
  ).bind(attemptId).first();
}

async function loadLatestReleaseRun(db) {
  return db.prepare(
    "SELECT attempt_id, release_id, release_binding_receipt_canonical_hash, completed_at, received_at " +
    "FROM catalog_control_runs ORDER BY completed_at DESC, received_at DESC LIMIT 1"
  ).bind().first();
}

async function loadPriorRunForReleaseBinding(db, receiptCanonicalHash) {
  return db.prepare(
    "SELECT attempt_id, release_id, completed_at FROM catalog_control_runs " +
    "WHERE release_binding_receipt_canonical_hash = ? " +
    "ORDER BY completed_at DESC, received_at DESC LIMIT 1"
  ).bind(receiptCanonicalHash).first();
}

async function rejectStaleReleaseDowngrade(db, heartbeat) {
  const latest = await loadLatestReleaseRun(db);
  if (!latest || latest.attempt_id === heartbeat.attemptId) return null;
  const latestCompletedAt = Date.parse(latest.completed_at || "");
  const incomingCompletedAt = Date.parse(heartbeat.completedAt);
  const releaseChanged =
    latest.release_id !== heartbeat.release.releaseId ||
    latest.release_binding_receipt_canonical_hash !==
      heartbeat.hashes.releaseBindingReceiptCanonicalHash;
  if (
    !Number.isFinite(latestCompletedAt) ||
    incomingCompletedAt < latestCompletedAt ||
    (releaseChanged && incomingCompletedAt === latestCompletedAt)
  ) {
    return "stale_heartbeat_downgrade";
  }
  if (releaseChanged) {
    const prior = await loadPriorRunForReleaseBinding(
      db,
      heartbeat.hashes.releaseBindingReceiptCanonicalHash,
    );
    if (prior) return "stale_release_downgrade";
  }
  return null;
}

async function recordHeartbeat(db, heartbeat, canonicalPayload, options = {}) {
  if (!db) return { ok: false, status: 503, error: "catalog_control_db_unavailable" };

  const existingBefore = await loadRunByAttemptId(db, heartbeat.attemptId);
  if (existingBefore?.payload_json !== undefined && existingBefore.payload_json !== canonicalPayload) {
    return { ok: false, status: 409, error: "attempt_id_conflict" };
  }
  const downgradeError = await rejectStaleReleaseDowngrade(db, heartbeat);
  if (downgradeError) return { ok: false, status: 409, error: downgradeError };
  if (existingBefore) {
    return { ok: true, duplicate: true, receivedAt: existingBefore.received_at };
  }

  const maxAttempts = Number.isInteger(options.maxAttemptsPerEpoch)
    ? options.maxAttemptsPerEpoch
    : DEFAULT_MAX_ATTEMPTS_PER_EPOCH;
  const insertResult = await db.prepare(
    "INSERT OR IGNORE INTO catalog_control_runs (" +
      "attempt_id, producer, epoch, status, started_at, completed_at, " +
      "surface_contract_hash, component_census_hash, registry_hash, inventory_hash, " +
      "state_hash, queue_watermark, attempt_manifest_hash, " +
      "schema_version, contract_version, app_snapshot_commit, release_id, " +
      "release_verified_at, artifact_count, promotion_manifest_canonical_hash, " +
      "promoted_manifest_bytes_hash, contract_canonical_hash, contract_bytes_hash, " +
      "census_canonical_hash, census_bytes_hash, " +
      "compact_census_projection_canonical_hash, compact_census_projection_bytes_hash, " +
      "compact_census_receipt_canonical_hash, compact_census_receipt_bytes_hash, " +
      "coverage_export_canonical_hash, coverage_export_bytes_hash, " +
      "ledger_resolution_canonical_hash, ledger_resolution_bytes_hash, " +
      "adapter_resolution_canonical_hash, adapter_resolution_bytes_hash, " +
      "bundle_manifest_canonical_hash, bundle_manifest_bytes_hash, " +
      "artifact_index_canonical_hash, release_binding_receipt_canonical_hash, " +
      "adapter_surface_count, adapter_status, adapter_current, " +
      "adapter_currentness_blocker_count, adapter_status_counts_json, " +
      "counts_json, currentness_json, payload_json" +
    ") SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? " +
    "WHERE (SELECT COUNT(*) FROM catalog_control_runs WHERE producer = ? AND epoch = ?) < ?"
  ).bind(
    heartbeat.attemptId,
    heartbeat.producer,
    heartbeat.epoch,
    heartbeat.status,
    heartbeat.startedAt,
    heartbeat.completedAt,
    heartbeat.hashes.contractBytesHash,
    heartbeat.hashes.censusBytesHash,
    heartbeat.hashes.registryHash,
    heartbeat.hashes.inventoryHash,
    heartbeat.hashes.stateHash,
    heartbeat.hashes.queueWatermark,
    heartbeat.hashes.attemptManifestHash,
    heartbeat.schemaVersion,
    heartbeat.contractVersion,
    heartbeat.release.appSnapshotCommit,
    heartbeat.release.releaseId,
    heartbeat.release.verifiedAt,
    heartbeat.release.artifactCount,
    heartbeat.hashes.promotionManifestCanonicalHash,
    heartbeat.hashes.promotedManifestBytesHash,
    heartbeat.hashes.contractCanonicalHash,
    heartbeat.hashes.contractBytesHash,
    heartbeat.hashes.censusCanonicalHash,
    heartbeat.hashes.censusBytesHash,
    heartbeat.hashes.compactCensusProjectionCanonicalHash,
    heartbeat.hashes.compactCensusProjectionBytesHash,
    heartbeat.hashes.compactCensusReceiptCanonicalHash,
    heartbeat.hashes.compactCensusReceiptBytesHash,
    heartbeat.hashes.coverageExportCanonicalHash,
    heartbeat.hashes.coverageExportBytesHash,
    heartbeat.hashes.ledgerResolutionCanonicalHash,
    heartbeat.hashes.ledgerResolutionBytesHash,
    heartbeat.hashes.adapterResolutionCanonicalHash,
    heartbeat.hashes.adapterResolutionBytesHash,
    heartbeat.hashes.bundleManifestCanonicalHash,
    heartbeat.hashes.bundleManifestBytesHash,
    heartbeat.hashes.artifactIndexCanonicalHash,
    heartbeat.hashes.releaseBindingReceiptCanonicalHash,
    heartbeat.adapterResolution.surfaceCount,
    heartbeat.adapterResolution.status,
    heartbeat.adapterResolution.current ? 1 : 0,
    heartbeat.adapterResolution.currentnessBlockerCount,
    JSON.stringify(heartbeat.adapterResolution.statusCounts),
    JSON.stringify(heartbeat.counts),
    JSON.stringify(heartbeat.currentness),
    canonicalPayload,
    PRODUCER,
    heartbeat.epoch,
    maxAttempts
  ).run();

  const existing = await loadRunByAttemptId(db, heartbeat.attemptId);
  if (!existing) {
    return { ok: false, status: 429, error: "heartbeat_epoch_attempt_limit" };
  }
  if (existing.payload_json !== canonicalPayload) {
    return { ok: false, status: 409, error: "attempt_id_conflict" };
  }

  if (isLivenessAcceptedSummary(heartbeat) && Number(insertResult?.meta?.changes || 0) === 1) {
    await db.prepare(
      "INSERT INTO catalog_control_monitor (monitor_id, last_healthy_at, updated_at) " +
      "VALUES (?, ?, CURRENT_TIMESTAMP) " +
      "ON CONFLICT(monitor_id) DO UPDATE SET " +
      "last_healthy_at = excluded.last_healthy_at, " +
      "last_alert_fingerprint = NULL, last_alerted_at = NULL, updated_at = CURRENT_TIMESTAMP"
    ).bind(PRODUCER, heartbeat.completedAt).run();
  }

  return {
    ok: true,
    duplicate: Number(insertResult?.meta?.changes || 0) !== 1,
    receivedAt: existing.received_at,
  };
}

export async function handleCatalogControlRoute({
  request,
  url,
  env,
  workerLog,
  statusAttestationOptions = {},
  authorityWitnessOptions = {},
}) {
  const witness = await handleCatalogControlA6AuthorityWitness({ request, url, env, options: authorityWitnessOptions });
  if (witness) return witness;
  const scopedOccurrenceResponse = await handleCatalogControlScopedOccurrenceRoute({ request, url, env });
  if (scopedOccurrenceResponse) return scopedOccurrenceResponse;
  const captureLivenessResponse = await handleCatalogControlCaptureLivenessRoute({ request, url, env, workerLog });
  if (captureLivenessResponse) return captureLivenessResponse;
  const compilerDeliveryResponse = await handleCatalogControlCompilerDeliveryRoute({
    request, url, env, workerLog,
  });
  if (compilerDeliveryResponse) return compilerDeliveryResponse;
  const a6AuthorityControlResponse = await handleCatalogControlA6AuthorityControlRoute({
    request,
    url,
    env,
    workerLog,
  });
  if (a6AuthorityControlResponse) return a6AuthorityControlResponse;

  const a6AuthorityResponse = await handleCatalogControlA6AuthorityRoute({
    request,
    url,
    env,
    workerLog,
  });
  if (a6AuthorityResponse) return a6AuthorityResponse;

  const isHeartbeat = url.pathname === HEARTBEAT_PATH;
  const isStatus = url.pathname === STATUS_PATH;
  if (!isHeartbeat && !isStatus) return null;
  if (c341PublicCatalogHeld()) return jsonResponse({ error: C341_PUBLIC_HOLD }, 503);

  const heartbeatToken = String(env?.CATALOG_CONTROL_HEARTBEAT_TOKEN || "").trim();
  const statusToken = String(env?.CATALOG_CONTROL_STATUS_TOKEN || "").trim();
  const configuredToken = isStatus ? statusToken : heartbeatToken;
  if (configuredToken.length < 43 || configuredToken.length > 512) {
    return jsonResponse({ error: "catalog_control_auth_not_configured" }, 503);
  }
  if (!isAuthorized(request, configuredToken)) {
    return jsonResponse({ error: "unauthorized" }, 401);
  }

  if (isStatus) {
    if (request.method !== "GET") return jsonResponse({ error: "method_not_allowed" }, 405);
    if (!env?.DB) return jsonResponse({ error: "catalog_control_db_unavailable" }, 503);
    try {
      const [status, readiness, a6AuthorityReadiness] = await Promise.all([
        loadMonitorStatus(env.DB),
        // Live parity (764b0b00): status readiness requires a complete, truthful
        // binding, not a publishable one, so a debt-bearing release still gets a
        // signed BLOCK_ALL_UNVERIFIED attestation; catalogReady decides serving.
        getCatalogControlReadiness(env, { bypassCache: true, capture: true }),
        getA6AuthorityReadiness(env),
      ]);
      const staleHours = parseBoundedHours(env.CATALOG_CONTROL_STALE_HOURS, 27);
      const expectedBinding = expectedCatalogControlBindingFromEnv(env);
      const now = new Date();
      const evaluation = evaluateControlStatus(status, now, staleHours, expectedBinding);
      // A configured but unready A6 issuance path fails the status closed. The
      // signed live-status attestation keeps its exact, consumer-pinned key set
      // (the watcher's live-safe-serving check verifies it), so A6 readiness is
      // reported only on unsigned responses.
      if (a6AuthorityReadiness.enabled && !a6AuthorityReadiness.ready) {
        return jsonResponse({
          ok: false,
          reason: "a6_authority_not_ready",
          readiness,
          a6AuthorityReadiness,
          livenessHealthy: evaluation.livenessHealthy,
          catalogReady: evaluation.catalogReady,
        }, 503);
      }
      const result = buildCatalogControlLiveStatusResponse(
        readiness,
        evaluation,
        staleHours,
        expectedBinding,
        env,
        now,
      );
      if (!result.signable) {
        return jsonResponse({ ...result.payload, a6AuthorityReadiness }, result.status);
      }
      const signed = await signCatalogControlLiveStatusAttestation(
        result.payload,
        env,
        {
          ...statusAttestationOptions,
          httpStatus: result.status,
          now,
        },
      );
      return jsonResponse(signed, result.status);
    } catch (error) {
      workerLog?.(env, "error", "catalog-control", "Catalog control status read failed.", { error });
      return jsonResponse({ error: "catalog_control_status_unavailable" }, 503);
    }
  }

  if (request.method !== "POST") return jsonResponse({ error: "method_not_allowed" }, 405);
  if (!areCatalogControlTokensSeparated(heartbeatToken, statusToken)) {
    return jsonResponse({ error: "catalog_control_tokens_not_separated" }, 503);
  }

  const body = await readRequestPayload(request);
  if (!body.ok) return jsonResponse({ error: body.error }, body.status);
  const expectedBinding = expectedCatalogControlBindingFromEnv(env);
  if (validateCaptureExpectedCatalogControlBinding(expectedBinding).length > 0) {
    return jsonResponse({ error: "catalog_control_binding_not_configured" }, 503);
  }
  const parsed = normalizeHeartbeat(body.value, new Date(), expectedBinding);
  if (!parsed.ok) return jsonResponse({ error: parsed.error }, 400);
  try {
    if (!await verifyHeartbeatCurrentnessHash(parsed.value)) {
      return jsonResponse({ error: "invalid_heartbeat_currentness_hash" }, 400);
    }
  } catch (error) {
    workerLog?.(env, "error", "catalog-control", "Catalog control heartbeat integrity verification failed.", { error });
    return jsonResponse({ error: "catalog_control_integrity_unavailable" }, 503);
  }

  try {
    const recorded = await recordHeartbeat(env.DB, parsed.value, parsed.canonicalPayload, {
      maxAttemptsPerEpoch: parseBoundedInteger(
        env?.CATALOG_CONTROL_MAX_ATTEMPTS_PER_EPOCH,
        DEFAULT_MAX_ATTEMPTS_PER_EPOCH,
        1,
        48
      ),
    });
    if (!recorded.ok) return jsonResponse({ error: recorded.error }, recorded.status);

    let alertState = null;
    if (parsed.value.status !== "completed") {
      alertState = await alertFailedHeartbeat(env, parsed.value, {
        alertKind: parsed.value.status === "failed" ? "run-failure" : "run-degraded",
      });
      if (alertState.queued) {
        workerLog?.(env, "warn", "catalog-control", "Catalog control non-current run alert queued for retry.", {
          attemptId: parsed.value.attemptId,
        });
      }
    }

    return jsonResponse({
      ok: true,
      attemptId: parsed.value.attemptId,
      releaseId: parsed.value.release.releaseId,
      duplicate: recorded.duplicate,
      receivedAt: recorded.receivedAt,
      alertQueued: Boolean(alertState?.queued),
    }, recorded.duplicate ? 200 : 201);
  } catch (error) {
    workerLog?.(env, "error", "catalog-control", "Catalog control heartbeat persistence failed.", { error });
    return jsonResponse({ error: "catalog_control_persistence_failed" }, 503);
  }
}

export const catalogControlInternals = Object.freeze({
  normalizeHeartbeat,
  evaluateControlStatus,
  publicRunSummary,
  SCHEMA_VERSION,
  CONTRACT_VERSION,
  PRODUCER,
  HASH_KEYS,
  COUNT_KEYS,
  ADAPTER_STATUS_COUNT_KEYS,
  CURRENTNESS_KEYS,
  CURRENTNESS_REASON_VALUES,
});
