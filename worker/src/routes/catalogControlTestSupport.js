import { vi } from "vitest";
import {
  catalogControlInternals,
  handleCatalogControlRoute,
} from "./catalogControlRoutes.js";
import {
  REQUIRED_SOURCE_SURFACE_IDS,
  SCHEMA_VERSION,
  SOURCE_ELIGIBILITY_DEBT_KEYS,
  adapterStatusFromCounts,
  withComputedCurrentnessHash,
} from "./catalogControlSchema.js";

export const AUTH_VALUE = "t".repeat(48);
export const STATUS_AUTH_VALUE = "s".repeat(48);
export const TEST_DISCORD_WEBHOOK_URL = [
  "https://discord.com/api",
  "webhooks",
  "123456789012345678",
  "not-a-real-token",
].join("/");
export const CONTRACT_HASH = "2".repeat(64);
export const CENSUS_HASH = "4".repeat(64);
export const APP_SNAPSHOT_COMMIT = "a".repeat(40);
export const RELEASE_ID = "catalog-release-test-0001";
const testCompletedMs = Math.floor((Date.now() - 60_000) / 1000) * 1000;
export const TEST_COMPLETED_AT = new Date(testCompletedMs).toISOString();
export const TEST_STARTED_AT = new Date(testCompletedMs - 10 * 60 * 1000).toISOString();
export const TEST_EPOCH = TEST_COMPLETED_AT.slice(0, 10);
export const DEFAULT_ATTEMPT_ID = "watcher-test-default-attempt";
export const FAKE_NOW = new Date(testCompletedMs + 60_000);
export const EXPECTED = {
  appSnapshotCommit: APP_SNAPSHOT_COMMIT,
  releaseId: RELEASE_ID,
  verifiedAt: TEST_COMPLETED_AT,
  artifactCount: 86,
  promotionManifestCanonicalHash: "f".repeat(64),
  promotedManifestBytesHash: "5".repeat(64),
  contractCanonicalHash: "1".repeat(64),
  contractBytesHash: CONTRACT_HASH,
  censusCanonicalHash: "3".repeat(64),
  censusBytesHash: CENSUS_HASH,
  compactCensusProjectionCanonicalHash: "0".repeat(64),
  compactCensusProjectionBytesHash: "1".repeat(64),
  compactCensusReceiptCanonicalHash: "6".repeat(64),
  compactCensusReceiptBytesHash: "7".repeat(64),
  coverageExportCanonicalHash: "8".repeat(64),
  coverageExportBytesHash: "9".repeat(64),
  ledgerResolutionCanonicalHash: "a".repeat(64),
  ledgerResolutionBytesHash: "b".repeat(64),
  adapterResolutionCanonicalHash: "c".repeat(64),
  adapterResolutionBytesHash: "d".repeat(64),
  bundleManifestCanonicalHash: "e".repeat(64),
  bundleManifestBytesHash: "f".repeat(64),
  artifactIndexCanonicalHash: "2".repeat(64),
  releaseBindingReceiptCanonicalHash: "3".repeat(64),
  surfaceCount: 39,
  componentCount: 343,
  adapterStatusCounts: {
    BLOCKED: 0,
    FULL_PASS: 39,
    MIGRATION_REQUIRED: 0,
    REVIEW_READY: 0,
  },
  adapterStatus: "FULL_PASS",
  adapterCurrent: true,
};
export const BINDING_ENV = {
  CATALOG_CONTROL_APP_SNAPSHOT_COMMIT: EXPECTED.appSnapshotCommit,
  CATALOG_CONTROL_RELEASE_ID: EXPECTED.releaseId,
  CATALOG_CONTROL_RELEASE_VERIFIED_AT: EXPECTED.verifiedAt,
  CATALOG_CONTROL_ARTIFACT_COUNT: String(EXPECTED.artifactCount),
  CATALOG_CONTROL_PROMOTION_MANIFEST_CANONICAL_HASH:
    EXPECTED.promotionManifestCanonicalHash,
  CATALOG_CONTROL_PROMOTED_MANIFEST_BYTES_HASH: EXPECTED.promotedManifestBytesHash,
  CATALOG_CONTROL_CONTRACT_CANONICAL_HASH: EXPECTED.contractCanonicalHash,
  CATALOG_CONTROL_CONTRACT_BYTES_HASH: EXPECTED.contractBytesHash,
  CATALOG_CONTROL_CENSUS_CANONICAL_HASH: EXPECTED.censusCanonicalHash,
  CATALOG_CONTROL_CENSUS_BYTES_HASH: EXPECTED.censusBytesHash,
  CATALOG_CONTROL_COMPACT_CENSUS_PROJECTION_CANONICAL_HASH:
    EXPECTED.compactCensusProjectionCanonicalHash,
  CATALOG_CONTROL_COMPACT_CENSUS_PROJECTION_BYTES_HASH:
    EXPECTED.compactCensusProjectionBytesHash,
  CATALOG_CONTROL_COMPACT_CENSUS_RECEIPT_CANONICAL_HASH:
    EXPECTED.compactCensusReceiptCanonicalHash,
  CATALOG_CONTROL_COMPACT_CENSUS_RECEIPT_BYTES_HASH:
    EXPECTED.compactCensusReceiptBytesHash,
  CATALOG_CONTROL_COVERAGE_EXPORT_CANONICAL_HASH: EXPECTED.coverageExportCanonicalHash,
  CATALOG_CONTROL_COVERAGE_EXPORT_BYTES_HASH: EXPECTED.coverageExportBytesHash,
  CATALOG_CONTROL_LEDGER_RESOLUTION_CANONICAL_HASH: EXPECTED.ledgerResolutionCanonicalHash,
  CATALOG_CONTROL_LEDGER_RESOLUTION_BYTES_HASH: EXPECTED.ledgerResolutionBytesHash,
  CATALOG_CONTROL_ADAPTER_RESOLUTION_CANONICAL_HASH:
    EXPECTED.adapterResolutionCanonicalHash,
  CATALOG_CONTROL_ADAPTER_RESOLUTION_BYTES_HASH:
    EXPECTED.adapterResolutionBytesHash,
  CATALOG_CONTROL_BUNDLE_MANIFEST_CANONICAL_HASH:
    EXPECTED.bundleManifestCanonicalHash,
  CATALOG_CONTROL_BUNDLE_MANIFEST_BYTES_HASH:
    EXPECTED.bundleManifestBytesHash,
  CATALOG_CONTROL_ARTIFACT_INDEX_CANONICAL_HASH:
    EXPECTED.artifactIndexCanonicalHash,
  CATALOG_CONTROL_RELEASE_BINDING_RECEIPT_CANONICAL_HASH:
    EXPECTED.releaseBindingReceiptCanonicalHash,
  CATALOG_CONTROL_SURFACE_COUNT: String(EXPECTED.surfaceCount),
  CATALOG_CONTROL_COMPONENT_COUNT: String(EXPECTED.componentCount),
  CATALOG_CONTROL_ADAPTER_BLOCKED_COUNT: String(EXPECTED.adapterStatusCounts.BLOCKED),
  CATALOG_CONTROL_ADAPTER_FULL_PASS_COUNT: String(EXPECTED.adapterStatusCounts.FULL_PASS),
  CATALOG_CONTROL_ADAPTER_MIGRATION_REQUIRED_COUNT:
    String(EXPECTED.adapterStatusCounts.MIGRATION_REQUIRED),
  CATALOG_CONTROL_ADAPTER_REVIEW_READY_COUNT:
    String(EXPECTED.adapterStatusCounts.REVIEW_READY),
  CATALOG_CONTROL_ADAPTER_STATUS: EXPECTED.adapterStatus,
  CATALOG_CONTROL_ADAPTER_CURRENT: String(EXPECTED.adapterCurrent),
};

const STRUCTURAL_COUNT_KEYS = new Set([
  "sourcesTotal",
  "sourcesProcessed",
  "surfacesDiscovered",
  "componentsDiscovered",
  "unchanged",
]);

export function makeCounts(overrides = {}) {
  return {
    ...Object.fromEntries(catalogControlInternals.COUNT_KEYS.map((key) => [key, 0])),
    sourcesTotal: 316,
    sourcesProcessed: 316,
    surfacesDiscovered: EXPECTED.surfaceCount,
    componentsDiscovered: EXPECTED.componentCount,
    ...overrides,
  };
}

export function makeSourceEligibilityDebtCounts(overrides = {}) {
  return {
    ...Object.fromEntries(SOURCE_ELIGIBILITY_DEBT_KEYS.map((key) => [key, 0])),
    activeSources: 316,
    ...overrides,
  };
}

export function makeAdapterResolution(overrides = {}) {
  const statusCounts = {
    BLOCKED: 0,
    FULL_PASS: EXPECTED.surfaceCount,
    MIGRATION_REQUIRED: 0,
    REVIEW_READY: 0,
    ...(overrides.statusCounts || {}),
  };
  const status = overrides.status || adapterStatusFromCounts(statusCounts);
  const current = overrides.current ?? statusCounts.FULL_PASS === EXPECTED.surfaceCount;
  const currentnessBlockerCount = overrides.currentnessBlockerCount ??
    EXPECTED.surfaceCount - statusCounts.FULL_PASS;
  return {
    surfaceCount: EXPECTED.surfaceCount,
    status,
    current,
    currentnessBlockerCount,
    ...overrides,
    statusCounts,
  };
}

export function makeCurrentness(overrides = {}) {
  const debtOverrides = overrides.sourceEligibilityDebtCounts || {};
  const {
    sourceEligibilityDebtCounts: ignoredDebtCounts,
    ...currentnessOverrides
  } = overrides;
  void ignoredDebtCounts;
  return {
    fullyCurrent: true,
    reasons: [],
    unresolvedSourceCount: 0,
    sourceEligibilityDebtCounts: makeSourceEligibilityDebtCounts(debtOverrides),
    requiredSourceSurfaceCount: REQUIRED_SOURCE_SURFACE_IDS.length,
    zeroFactRequiredSourceSurfaceCount: 0,
    zeroFactRequiredSourceSurfaceIds: [],
    unresolvedSurfaceCount: 0,
    migrationRequiredCount: 0,
    overdueCount: 0,
    oldestPendingAt: null,
    expectedSurfaceCount: EXPECTED.surfaceCount,
    observedSurfaceCount: EXPECTED.surfaceCount,
    expectedComponentCount: EXPECTED.componentCount,
    observedComponentCount: EXPECTED.componentCount,
    currentnessHash: "d".repeat(64),
    ...currentnessOverrides,
  };
}

function defaultCurrentness(counts, status, adapterResolution) {
  const hasActionableCount = Object.entries(counts).some(
    ([key, value]) => !STRUCTURAL_COUNT_KEYS.has(key) && Number(value) > 0
  );
  const surfaceCountMismatch = counts.surfacesDiscovered !== EXPECTED.surfaceCount;
  const componentCountMismatch = counts.componentsDiscovered !== EXPECTED.componentCount;
  if (
    status === "completed" &&
    adapterResolution.current &&
    !hasActionableCount &&
    !surfaceCountMismatch &&
    !componentCountMismatch
  ) {
    return makeCurrentness({
      sourceEligibilityDebtCounts: { activeSources: counts.sourcesTotal },
      observedSurfaceCount: counts.surfacesDiscovered,
      observedComponentCount: counts.componentsDiscovered,
    });
  }

  const boundedSourceCount = (value) =>
    Math.min(counts.sourcesTotal, Math.max(0, Number(value) || 0));
  const nonCurrentStatusSources = boundedSourceCount(Math.max(
    counts.changed,
    counts.agentFetchNeeded,
    counts.flaky,
    counts.brokenSource,
    counts.recipeThin
  ));
  const baselineSources = boundedSourceCount(counts.newBaseline);
  const blockingEventSources = boundedSourceCount(Math.max(
    nonCurrentStatusSources,
    baselineSources,
    counts.bindingMiss
  ));
  const ineligibleSources = Math.max(
    nonCurrentStatusSources,
    baselineSources,
    blockingEventSources
  );
  const sourceEligibilityDebtCounts = makeSourceEligibilityDebtCounts({
    activeSources: counts.sourcesTotal,
    ineligibleSources,
    baselineSources,
    nonCurrentStatusSources,
    blockingEventSources,
  });
  const adapterBlockers = adapterResolution.currentnessBlockerCount;
  const adapterMigrations = adapterResolution.statusCounts.MIGRATION_REQUIRED;
  const structuralDebt = counts.unownedSurfaces + counts.unownedComponents;
  const unresolvedSurfaceCount = Math.max(adapterBlockers, structuralDebt);
  const migrationRequiredCount = Math.max(adapterMigrations, structuralDebt);
  const reasons = [];
  if (status !== "completed") reasons.push("RUN_IN_PROGRESS");
  if (counts.pendingEvents > 0) reasons.push("OPEN_WORK_EVENTS");
  if (surfaceCountMismatch) reasons.push("SURFACE_COVERAGE_INCOMPLETE");
  if (componentCountMismatch) reasons.push("COMPONENT_CENSUS_UNRESOLVED");
  if (adapterBlockers > 0) reasons.push("ADAPTER_RESOLUTION_UNRESOLVED");
  if (adapterMigrations > 0) reasons.push("ADAPTER_MIGRATION_REQUIRED");
  if (unresolvedSurfaceCount > 0) reasons.push("SURFACE_CHECKS_UNRESOLVED");
  if (migrationRequiredCount > 0) reasons.push("SURFACE_CLASSIFICATION_INCOMPLETE");
  if (ineligibleSources > 0) reasons.push("SOURCE_MACHINE_ELIGIBILITY_UNRESOLVED");
  if (baselineSources > 0) reasons.push("SOURCE_BASELINES_UNRESOLVED");
  if (nonCurrentStatusSources > 0) reasons.push("SOURCE_STATUS_UNRESOLVED");
  if (blockingEventSources > 0) reasons.push("SOURCE_BLOCKING_EVENTS");
  return makeCurrentness({
    fullyCurrent: false,
    reasons: [...new Set(reasons)].sort(),
    unresolvedSourceCount: ineligibleSources,
    sourceEligibilityDebtCounts,
    unresolvedSurfaceCount,
    migrationRequiredCount,
    oldestPendingAt: counts.pendingEvents > 0 ? TEST_STARTED_AT : null,
    observedSurfaceCount: counts.surfacesDiscovered,
    observedComponentCount: counts.componentsDiscovered,
  });
}

export function makeHeartbeat(overrides = {}) {
  const hashes = Object.fromEntries(
    catalogControlInternals.HASH_KEYS.map((key) => [key, "e".repeat(64)])
  );
  const status = overrides.status || "completed";
  const counts = overrides.counts || makeCounts();
  const adapterResolution = overrides.adapterResolution || makeAdapterResolution();
  const currentness = {
    ...defaultCurrentness(counts, status, adapterResolution),
    ...(overrides.currentness || {}),
  };
  const {
    currentness: ignoredCurrentness,
    counts: ignoredCounts,
    adapterResolution: ignoredAdapterResolution,
    ...rootOverrides
  } = overrides;
  void ignoredCurrentness;
  void ignoredCounts;
  void ignoredAdapterResolution;
  return {
    schemaVersion: SCHEMA_VERSION,
    contractVersion: "catalog-v18",
    producer: "source-watcher-v18",
    attemptId: DEFAULT_ATTEMPT_ID,
    epoch: TEST_EPOCH,
    fullRun: true,
    scoped: false,
    status,
    startedAt: TEST_STARTED_AT,
    completedAt: TEST_COMPLETED_AT,
    release: {
      appSnapshotCommit: EXPECTED.appSnapshotCommit,
      releaseId: EXPECTED.releaseId,
      verifiedAt: EXPECTED.verifiedAt,
      artifactCount: EXPECTED.artifactCount,
    },
    hashes: {
      ...hashes,
      promotionManifestCanonicalHash: EXPECTED.promotionManifestCanonicalHash,
      promotedManifestBytesHash: EXPECTED.promotedManifestBytesHash,
      contractCanonicalHash: EXPECTED.contractCanonicalHash,
      contractBytesHash: EXPECTED.contractBytesHash,
      censusCanonicalHash: EXPECTED.censusCanonicalHash,
      censusBytesHash: EXPECTED.censusBytesHash,
      compactCensusProjectionCanonicalHash: EXPECTED.compactCensusProjectionCanonicalHash,
      compactCensusProjectionBytesHash: EXPECTED.compactCensusProjectionBytesHash,
      compactCensusReceiptCanonicalHash: EXPECTED.compactCensusReceiptCanonicalHash,
      compactCensusReceiptBytesHash: EXPECTED.compactCensusReceiptBytesHash,
      coverageExportCanonicalHash: EXPECTED.coverageExportCanonicalHash,
      coverageExportBytesHash: EXPECTED.coverageExportBytesHash,
      ledgerResolutionCanonicalHash: EXPECTED.ledgerResolutionCanonicalHash,
      ledgerResolutionBytesHash: EXPECTED.ledgerResolutionBytesHash,
      adapterResolutionCanonicalHash: EXPECTED.adapterResolutionCanonicalHash,
      adapterResolutionBytesHash: EXPECTED.adapterResolutionBytesHash,
      bundleManifestCanonicalHash: EXPECTED.bundleManifestCanonicalHash,
      bundleManifestBytesHash: EXPECTED.bundleManifestBytesHash,
      artifactIndexCanonicalHash: EXPECTED.artifactIndexCanonicalHash,
      releaseBindingReceiptCanonicalHash: EXPECTED.releaseBindingReceiptCanonicalHash,
    },
    counts,
    adapterResolution,
    currentness,
    ...rootOverrides,
  };
}

function requestFor(path, options = {}) {
  return new Request("https://example.invalid" + path, options);
}

export class CatalogControlD1 {
  constructor() {
    this.runs = new Map();
    this.outbox = new Map();
    this.monitor = null;
    this.receivedSequence = 0;
  }

  prepare(sql) {
    const database = this;
    const normalized = sql.replace(/\s+/g, " ").trim();
    let params = [];
    return {
      bind(...values) {
        params = values;
        return this;
      },
      async run() {
        if (normalized.startsWith("INSERT OR IGNORE INTO catalog_control_runs")) {
          const attemptId = params[0];
          if (database.runs.has(attemptId)) return { success: true, meta: { changes: 0 } };
          const currentCount = [...database.runs.values()].filter(
            (row) => row.producer === params[47] && row.epoch === params[48]
          ).length;
          if (currentCount >= params[49]) return { success: true, meta: { changes: 0 } };
          database.receivedSequence += 1;
          database.runs.set(attemptId, {
            attempt_id: attemptId,
            producer: params[1],
            epoch: params[2],
            status: params[3],
            started_at: params[4],
            completed_at: params[5],
            surface_contract_hash: params[6],
            component_census_hash: params[7],
            registry_hash: params[8],
            inventory_hash: params[9],
            state_hash: params[10],
            queue_watermark: params[11],
            attempt_manifest_hash: params[12],
            schema_version: params[13],
            contract_version: params[14],
            app_snapshot_commit: params[15],
            release_id: params[16],
            release_verified_at: params[17],
            artifact_count: params[18],
            promotion_manifest_canonical_hash: params[19],
            promoted_manifest_bytes_hash: params[20],
            contract_canonical_hash: params[21],
            contract_bytes_hash: params[22],
            census_canonical_hash: params[23],
            census_bytes_hash: params[24],
            compact_census_projection_canonical_hash: params[25],
            compact_census_projection_bytes_hash: params[26],
            compact_census_receipt_canonical_hash: params[27],
            compact_census_receipt_bytes_hash: params[28],
            coverage_export_canonical_hash: params[29],
            coverage_export_bytes_hash: params[30],
            ledger_resolution_canonical_hash: params[31],
            ledger_resolution_bytes_hash: params[32],
            adapter_resolution_canonical_hash: params[33],
            adapter_resolution_bytes_hash: params[34],
            bundle_manifest_canonical_hash: params[35],
            bundle_manifest_bytes_hash: params[36],
            artifact_index_canonical_hash: params[37],
            release_binding_receipt_canonical_hash: params[38],
            adapter_surface_count: params[39],
            adapter_status: params[40],
            adapter_current: params[41],
            adapter_currentness_blocker_count: params[42],
            adapter_status_counts_json: params[43],
            counts_json: params[44],
            currentness_json: params[45],
            payload_json: params[46],
            received_at: new Date(
              testCompletedMs + database.receivedSequence * 1000
            ).toISOString(),
          });
          return { success: true, meta: { changes: 1 } };
        }

        if (normalized.startsWith("INSERT INTO catalog_control_monitor (monitor_id, last_alert_fingerprint")) {
          database.monitor = {
            ...(database.monitor || {}),
            monitor_id: params[0],
            last_alert_fingerprint: params[1],
            last_alerted_at: params[2],
          };
          return { success: true, meta: { changes: 1 } };
        }

        if (normalized.startsWith("INSERT INTO catalog_control_monitor (monitor_id, last_healthy_at")) {
          database.monitor = {
            ...(database.monitor || {}),
            monitor_id: params[0],
            last_healthy_at: params[1],
            last_alert_fingerprint: null,
            last_alerted_at: null,
          };
          return { success: true, meta: { changes: 1 } };
        }

        if (normalized.startsWith("INSERT INTO catalog_control_alert_outbox")) {
          const [fingerprint, alertKind, message, nextAttemptAt] = params;
          const existing = database.outbox.get(fingerprint);
          if (!existing) {
            database.outbox.set(fingerprint, {
              fingerprint,
              alert_kind: alertKind,
              message,
              status: "pending",
              attempt_count: 0,
              next_attempt_at: nextAttemptAt,
              lease_until: null,
              last_error: null,
              created_at: nextAttemptAt,
              sent_at: null,
            });
          } else {
            existing.alert_kind = alertKind;
            existing.message = message;
            if (existing.status === "sent") {
              existing.status = "pending";
              existing.attempt_count = 0;
              existing.next_attempt_at = nextAttemptAt;
              existing.lease_until = null;
              existing.last_error = null;
              existing.sent_at = null;
            }
          }
          return { success: true, meta: { changes: 1 } };
        }

        if (normalized.startsWith("UPDATE catalog_control_alert_outbox SET status = 'sent'")) {
          const row = database.outbox.get(params[1]);
          if (row && row.status === "sending") {
            row.status = "sent";
            row.sent_at = params[0];
            row.lease_until = null;
            row.last_error = null;
          }
          return { success: true, meta: { changes: row ? 1 : 0 } };
        }

        if (normalized.startsWith("UPDATE catalog_control_alert_outbox SET status = 'pending', attempt_count = ?")) {
          const row = database.outbox.get(params[3]);
          if (row && row.status === "sending") {
            row.status = "pending";
            row.attempt_count = params[0];
            row.next_attempt_at = params[1];
            row.lease_until = null;
            row.last_error = params[2];
          }
          return { success: true, meta: { changes: row ? 1 : 0 } };
        }

        if (normalized.startsWith("UPDATE catalog_control_alert_outbox SET status = 'pending', lease_until = NULL")) {
          for (const row of database.outbox.values()) {
            if (row.status === "sending" && row.lease_until <= params[1]) {
              row.status = "pending";
              row.lease_until = null;
              row.next_attempt_at = params[0];
            }
          }
          return { success: true, meta: { changes: 0 } };
        }

        if (normalized.startsWith("UPDATE catalog_control_alert_outbox SET status = 'sending'")) {
          const row = database.outbox.get(params[1]);
          if (row && row.status === "pending" && row.next_attempt_at <= params[2]) {
            row.status = "sending";
            row.lease_until = params[0];
            return { success: true, meta: { changes: 1 } };
          }
          return { success: true, meta: { changes: 0 } };
        }

        throw new Error("Unhandled catalog-control test run SQL: " + normalized);
      },
      async first() {
        if (normalized.includes("FROM catalog_control_runs WHERE attempt_id = ?")) {
          return database.runs.get(params[0]) || null;
        }

        if (
          normalized.includes(
            "FROM catalog_control_runs WHERE release_binding_receipt_canonical_hash = ?"
          ) &&
          normalized.includes("ORDER BY completed_at DESC")
        ) {
          return [...database.runs.values()]
            .filter((row) => row.release_binding_receipt_canonical_hash === params[0])
            .sort((left, right) =>
              right.completed_at.localeCompare(left.completed_at) ||
              right.received_at.localeCompare(left.received_at)
            )[0] || null;
        }

        if (
          normalized.includes("FROM catalog_control_runs WHERE status IN ('completed', 'degraded')") &&
          normalized.includes("ORDER BY completed_at DESC")
        ) {
          return [...database.runs.values()]
            .filter((row) => ["completed", "degraded"].includes(row.status))
            .sort((left, right) =>
              right.completed_at.localeCompare(left.completed_at) ||
              right.received_at.localeCompare(left.received_at)
            )[0] || null;
        }

        if (
          normalized.includes("FROM catalog_control_runs WHERE status = 'completed'") &&
          normalized.includes("ORDER BY completed_at DESC")
        ) {
          return [...database.runs.values()]
            .filter((row) => row.status === "completed")
            .sort((left, right) =>
              right.completed_at.localeCompare(left.completed_at) ||
              right.received_at.localeCompare(left.received_at)
            )[0] || null;
        }

        if (
          normalized.includes("FROM catalog_control_runs ORDER BY completed_at DESC") &&
          !normalized.includes("WHERE status")
        ) {
          return [...database.runs.values()]
            .sort((left, right) =>
              right.completed_at.localeCompare(left.completed_at) ||
              right.received_at.localeCompare(left.received_at)
            )[0] || null;
        }

        if (normalized.includes("FROM catalog_control_monitor WHERE monitor_id = ?")) {
          return database.monitor;
        }

        if (normalized.includes("FROM catalog_control_alert_outbox WHERE fingerprint = ?")) {
          return database.outbox.get(params[0]) || null;
        }

        if (normalized.includes("COUNT(*) AS pending_count FROM catalog_control_alert_outbox")) {
          return {
            pending_count: [...database.outbox.values()].filter((row) => row.status !== "sent").length,
          };
        }

        throw new Error("Unhandled catalog-control test first SQL: " + normalized);
      },
      async all() {
        if (normalized.startsWith("PRAGMA table_info(")) {
          const tableName = normalized.match(/^PRAGMA table_info\(([^)]+)\)$/)?.[1];
          const columns = {
            catalog_control_runs: [
              "attempt_id", "producer", "epoch", "status", "started_at", "completed_at",
              "received_at", "surface_contract_hash", "component_census_hash", "registry_hash",
              "inventory_hash", "state_hash", "queue_watermark", "attempt_manifest_hash",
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
              "adapter_surface_count", "adapter_status",
              "adapter_current", "adapter_currentness_blocker_count", "adapter_status_counts_json",
              "counts_json", "currentness_json", "payload_json",
            ],
            catalog_control_monitor: [
              "monitor_id", "last_healthy_at", "last_alert_fingerprint", "last_alerted_at", "updated_at",
            ],
            catalog_control_alert_outbox: [
              "fingerprint", "alert_kind", "message", "status", "attempt_count", "next_attempt_at",
              "lease_until", "last_error", "created_at", "updated_at", "sent_at",
            ],
          };
          return { results: (columns[tableName] || []).map((name) => ({ name })) };
        }

        if (
          normalized.includes("FROM catalog_control_alert_outbox") &&
          normalized.includes("WHERE status = 'pending'")
        ) {
          const now = params[0];
          const fingerprint = normalized.includes("AND fingerprint = ?") ? params[1] : null;
          const results = [...database.outbox.values()]
            .filter((row) => row.status === "pending" && row.next_attempt_at <= now)
            .filter((row) => !fingerprint || row.fingerprint === fingerprint)
            .sort((left, right) => left.created_at.localeCompare(right.created_at))
            .slice(0, 10)
            .map((row) => ({
              fingerprint: row.fingerprint,
              alert_kind: row.alert_kind,
              message: row.message,
              attempt_count: row.attempt_count,
            }));
          return { results };
        }
        throw new Error("Unhandled catalog-control test all SQL: " + normalized);
      },
    };
  }
}

export async function callRoute({
  db = new CatalogControlD1(),
  body,
  method = "POST",
  path = "/api/admin/catalog-control/heartbeat",
  token = path.endsWith("/status") ? STATUS_AUTH_VALUE : AUTH_VALUE,
  env = {},
  signHeartbeat = true,
} = {}) {
  const requestBody = signHeartbeat &&
    path.endsWith("/heartbeat") &&
    body?.currentness &&
    body?.hashes
    ? await withComputedCurrentnessHash(body)
    : body;
  const headers = {};
  if (token !== null) headers.Authorization = "Bearer " + token;
  if (requestBody !== undefined) headers["Content-Type"] = "application/json";
  const request = requestFor(path, {
    method,
    headers,
    body: requestBody === undefined ? undefined : JSON.stringify(requestBody),
  });
  const response = await handleCatalogControlRoute({
    request,
    url: new URL(request.url),
    env: {
      DB: db,
      CATALOG_CONTROL_HEARTBEAT_TOKEN: AUTH_VALUE,
      CATALOG_CONTROL_STATUS_TOKEN: STATUS_AUTH_VALUE,
      DISCORD_CATALOG_CONTROL_WEBHOOK_URL: TEST_DISCORD_WEBHOOK_URL,
      ...BINDING_ENV,
      ...env,
    },
    workerLog: vi.fn(),
  });
  return { response, db };
}
