// First-cutover rollback is allowed only before bootstrap, while all relevant
// pilot registries are empty and the source acquisition lock is absent.
import fs from "node:fs";
import { exactKeys, readK1PrivateReleaseFile, releaseCanonical, releaseHash } from "./worker-k1-release-permit.mjs";

const TABLES = [
  "a6_active_authorities", "a6_authority_controls", "a6_authority_issuances", "a6_compiler_deliveries",
  "catalog_control_capture_liveness", "catalog_control_scoped_occurrence_incidents",
  "catalog_control_scoped_occurrence_outbox", "catalog_control_scoped_occurrence_reports",
  "catalog_control_scoped_occurrence_resolutions",
];

export const K1_PRE_BOOTSTRAP_READ_SQL = "SELECT "
  + TABLES.map(table => `(SELECT COUNT(*) FROM ${table}) AS ${table}`).join(", ");

export function k1PreBootstrapRollbackFacts(databaseResponse, schedules, ledgerPath) {
  const [result] = Array.isArray(databaseResponse) ? databaseResponse : [];
  const row = result?.results?.[0];
  if (databaseResponse?.length !== 1 || result?.success !== true || result.results?.length !== 1
    || result.meta?.rows_written !== 0 || result.meta?.changed_db !== false
    || !row || Object.keys(row).length !== TABLES.length || TABLES.some(table => row[table] !== 0)) {
    throw new Error("K1_WORKER_POST_BOOTSTRAP_ROLLBACK_PROOF_REQUIRED");
  }
  const journalPath = ledgerPath + ".prospective-integration-attempts.jsonl";
  const lockPath = ledgerPath + ".lock";
  const active = () => !!fs.lstatSync(lockPath, { throwIfNoEntry: false });
  if (active()) throw new Error("K1_WORKER_ROLLBACK_SOURCE_BUSY");
  const ledger = fs.readFileSync(ledgerPath);
  const journal = fs.readFileSync(journalPath);
  if (active() || !ledger.length || ledger.at(-1) !== 10 || !journal.length || journal.at(-1) !== 10) {
    throw new Error("K1_WORKER_ROLLBACK_SOURCE_UNRECONCILED");
  }
  return {
    paused: true, schedules: [...schedules].sort(),
    recordsSha256: releaseHash(releaseCanonical({ rows: row, ledger: releaseHash(ledger), journal: releaseHash(journal) })),
  };
}

export function c341PostBootstrapReadSql(permit) {
  const { assignmentIdentity, lifecycleId } = permit;
  if (!/^[a-f0-9]{64}$/u.test(assignmentIdentity) || !/^a6-[a-f0-9]{64}$/u.test(lifecycleId)) {
    throw new Error("K1_WORKER_C341_ROLLBACK_SCOPE_INVALID");
  }
  const assignment = "'" + assignmentIdentity + "'";
  const lifecycle = "'" + lifecycleId + "'";
  const snapshot = (table, predicate, order, projection) => "(SELECT json_group_array(item) FROM (SELECT "
    + projection + " AS item FROM " + table + " WHERE " + predicate + " ORDER BY " + order + "))";
  return "SELECT (SELECT action FROM a6_authority_controls WHERE lifecycle_id = " + lifecycle
    + " ORDER BY sequence DESC LIMIT 1) AS latest_control,"
    + " (SELECT COUNT(*) FROM a6_active_authorities AS active WHERE active.active = 1 AND active.authority_id IN"
    + " (SELECT authority_id FROM a6_authority_issuances WHERE lifecycle_id = " + lifecycle
    + " UNION SELECT successor_authority_id FROM a6_authority_controls WHERE lifecycle_id = " + lifecycle + ")) AS active,"
    + " (SELECT COUNT(*) FROM catalog_control_scoped_occurrence_outbox WHERE assignment_identity = " + assignment
    + " AND status IN ('claimed','unknown','retry','pending','needs_attention')) AS pending,"
    + snapshot("a6_authority_issuances", "lifecycle_id = " + lifecycle, "authority_epoch", "signed_authority_json") + " AS issuances,"
    + snapshot("a6_authority_controls", "lifecycle_id = " + lifecycle, "sequence",
      "json_array(signed_control_json,signed_successor_authority_json)") + " AS controls,"
    + snapshot("catalog_control_scoped_occurrence_reports", "assignment_identity = " + assignment, "occurrence",
      "json_array(occurrence,status,payload_json,received_at)") + " AS reports,"
    + snapshot("catalog_control_scoped_occurrence_incidents", "assignment_identity = " + assignment, "occurrence",
      "json_array(occurrence,status,first_observed_at,last_observed_at)") + " AS incidents,"
    + snapshot("catalog_control_scoped_occurrence_outbox", "assignment_identity = " + assignment, "occurrence",
      "json_array(occurrence,status,idempotency_key,provider_id,claim_token)") + " AS outbox,"
    + snapshot("catalog_control_scoped_occurrence_resolutions", "assignment_identity = " + assignment, "occurrence",
      "json_array(occurrence,notice_state,resolved_at,notified_at,fingerprint)") + " AS resolutions";
}

export function c341PostBootstrapRollbackFacts(databaseResponse, schedules, ledgerPath, pauseReceipt, permit) {
  const [result] = Array.isArray(databaseResponse) ? databaseResponse : [];
  const [row] = result?.results ?? [];
  if (databaseResponse?.length !== 1 || result?.success !== true || result.results?.length !== 1
    || result.meta?.rows_written !== 0 || result.meta?.changed_db !== false
    || !row || row.latest_control !== "REVOKE" || row.active !== 0 || row.pending !== 0) {
    throw new Error("K1_WORKER_C341_ROLLBACK_NOT_QUIESCENT");
  }
  const columns = ["issuances", "controls", "reports", "incidents", "outbox", "resolutions"];
  if (!exactKeys(row, [...columns, "latest_control", "active", "pending"])
    || columns.some(key => typeof row[key] !== "string" || !Array.isArray(JSON.parse(row[key])))
    || !JSON.parse(row.issuances).length || !JSON.parse(row.controls).length) {
    throw new Error("K1_WORKER_C341_ROLLBACK_WITNESS_INVALID");
  }
  if (!exactKeys(pauseReceipt, ["type", "purposeCoreId", "assignmentIdentity", "lifecycleId", "stoppedLocalTrigger", "schedules",
      "ledgerSha256", "journalSha256", "outboxReconciled"])
    || pauseReceipt.type !== "c341-observed-pilot-paused" || pauseReceipt.purposeCoreId !== permit.purposeCoreId
    || pauseReceipt.assignmentIdentity !== permit.assignmentIdentity || pauseReceipt.lifecycleId !== permit.lifecycleId
    || pauseReceipt.stoppedLocalTrigger !== true || pauseReceipt.outboxReconciled !== true
    || releaseHash(releaseCanonical(pauseReceipt)) !== permit.pauseReceiptSha256
    || releaseCanonical([...schedules].sort()) !== releaseCanonical(pauseReceipt.schedules)) {
    throw new Error("K1_WORKER_C341_ROLLBACK_PAUSE_MISMATCH");
  }
  const locked = () => fs.lstatSync(ledgerPath + ".lock", { throwIfNoEntry: false });
  const journalPath = ledgerPath + ".prospective-integration-attempts.jsonl";
  if (locked()) throw new Error("K1_WORKER_ROLLBACK_SOURCE_BUSY");
  const ledger = readK1PrivateReleaseFile(ledgerPath, 2 * 1024 * 1024);
  const journal = readK1PrivateReleaseFile(journalPath, 2 * 1024 * 1024);
  if (locked() || ledger.at(-1) !== 10 || journal.at(-1) !== 10
    || releaseHash(ledger) !== pauseReceipt.ledgerSha256 || releaseHash(journal) !== pauseReceipt.journalSha256) {
    throw new Error("K1_WORKER_ROLLBACK_SOURCE_UNRECONCILED");
  }
  const snapshotSha256 = releaseHash(releaseCanonical({ row, pauseReceipt }));
  if (snapshotSha256 !== permit.snapshotSha256) throw new Error("K1_WORKER_C341_ROLLBACK_SNAPSHOT_CHANGED");
  return snapshotSha256;
}
