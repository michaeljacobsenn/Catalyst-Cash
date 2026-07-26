export const TEST_COMPLETED_MS = Math.floor((Date.now() - 60_000) / 1000) * 1000;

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
              TEST_COMPLETED_MS + database.receivedSequence * 1000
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
