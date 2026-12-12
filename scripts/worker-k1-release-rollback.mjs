// First-cutover rollback is allowed only before bootstrap, while all relevant
// pilot registries are empty and the source acquisition lock is absent.
import fs from "node:fs";
import { a6IssuancePolicyHash } from "../shared/a6BoundedPilotAuthority.js";
import { verifyScopedCaptureLiveness } from "../shared/a6ScopedCaptureLiveness.js";
import { RECIPIENT, SENDER } from "../shared/catalogEmailNotice.js";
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
  c341PauseAndSourceFacts(schedules, ledgerPath, pauseReceipt, permit);
  const snapshotSha256 = releaseHash(releaseCanonical({ row, pauseReceipt }));
  if (snapshotSha256 !== permit.snapshotSha256) throw new Error("K1_WORKER_C341_ROLLBACK_SNAPSHOT_CHANGED");
  return snapshotSha256;
}

function c341PauseAndSourceFacts(schedules, ledgerPath, pauseReceipt, permit) {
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
}

const HASH = /^[0-9a-f]{64}$/u;
const canonicalTime = text => typeof text === "string" && Number.isFinite(Date.parse(text))
  && new Date(text).toISOString() === text;
const EMPTY_AT_PREGENESIS = ["issuances", "controls", "authorities", "compilations", "reports", "resolutions"];

/** One read on the exact rollout database, including its own mutation clock. */
export function c341PregenesisReadSql(permit, policyHash) {
  if (!/^a6-[0-9a-f]{64}$/u.test(permit.lifecycleId) || !HASH.test(permit.assignmentIdentity)
    || !HASH.test(policyHash) || !canonicalTime(permit.firstDayUntil)) {
    throw new Error("K1_WORKER_C341_ROLLBACK_SCOPE_INVALID");
  }
  const lifecycle = "lifecycle_id = '" + permit.lifecycleId + "'";
  const assignment = "assignment_identity = '" + permit.assignmentIdentity + "'";
  const authority = "authority_id LIKE '" + permit.lifecycleId + "-e%'";
  const count = (table, condition, name) => "(SELECT COUNT(*) FROM " + table + " WHERE " + condition + ") AS " + name;
  const retain = (table, condition, fields, order, bound) => "(SELECT json_group_array(json(item)) FROM (SELECT json_object("
    + fields.map(field => "'" + field + "'," + field).join(", ") + ") AS item FROM " + table + " WHERE "
    + condition + " ORDER BY " + order + " LIMIT " + bound + "))";
  return "SELECT " + [
    "strftime('%Y-%m-%dT%H:%M:%fZ', 'now') AS database_now",
    count("a6_authority_issuances", lifecycle, "issuances"), count("a6_authority_controls", lifecycle, "controls"),
    count("a6_active_authorities", authority, "authorities"), count("a6_compiler_deliveries", authority, "compilations"),
    count("catalog_control_scoped_occurrence_reports", assignment, "reports"),
    count("catalog_control_scoped_occurrence_resolutions", assignment, "resolutions"),
    retain("catalog_control_capture_liveness", "policy_hash = '" + policyHash + "'", ["attempt_id", "scope", "policy_hash",
      "release_binding_hash", "outcome", "completed_at", "received_at", "payload_sha256", "payload_json"],
    "completed_at, received_at, attempt_id", 9) + " AS liveness",
    retain("catalog_control_scoped_occurrence_incidents", assignment,
      ["occurrence", "status", "first_observed_at", "last_observed_at"], "occurrence", 2) + " AS incidents",
    retain("catalog_control_scoped_occurrence_outbox", assignment, ["occurrence", "status", "message", "created_at",
      "recipient", "sender", "idempotency_key", "claim_token", "claimed_at", "first_attempt_at", "next_at",
      "escalated_at", "provider_id"], "occurrence", 2) + " AS outbox",
  ].join(", ");
}

function validatePregenesisNotice(incident, notice, day, readback, permit) {
  const { occurrence, message, recipient, sender, created_at: created, first_attempt_at: attempted,
    provider_id: providerId, idempotency_key: key } = notice;
  const withinDetector = value => canonicalTime(value) && value >= day.monitorFrom
    && Date.parse(value) < Math.min(Date.parse(day.until), Date.parse(day.monitorFrom) + 60_000);
  if (occurrence !== "daily:" + day.date || incident.occurrence !== occurrence || incident.status !== "MISSING"
    || !withinDetector(incident.first_observed_at) || incident.last_observed_at !== incident.first_observed_at
    || created !== incident.first_observed_at || recipient !== RECIPIENT || sender !== SENDER
    || typeof message !== "string" || !message.startsWith("SCOPED OCCURRENCE MISSING: " + occurrence + ".")
    || notice.claim_token !== null || notice.next_at !== null || notice.escalated_at !== null) {
    throw new Error("K1_WORKER_C341_ROLLBACK_NOTICE_UNRESOLVED");
  }
  if (notice.status === "pending" && [attempted, providerId, key, notice.claimed_at, readback, permit.noticeReadbackSha256]
    .every(value => value === null)) return;
  if (notice.status !== "sent" || !withinDetector(attempted) || notice.claimed_at !== attempted
    || key !== releaseHash(JSON.stringify([permit.assignmentIdentity, occurrence, recipient, sender, message, created]))
    || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/u.test(providerId || "")
    || !exactKeys(readback, ["type", "occurrence", "assignmentIdentity", "providerId", "idempotencyKey", "status",
      "verifiedAt", "authenticatedResponseSha256"])
    || readback.type !== "c341-verified-original-email-readback" || readback.occurrence !== occurrence
    || readback.assignmentIdentity !== permit.assignmentIdentity || readback.providerId !== providerId
    || readback.idempotencyKey !== key || !["ACCEPTED", "DELIVERED", "BOUNCED"].includes(readback.status)
    || !canonicalTime(readback.verifiedAt) || readback.verifiedAt < attempted || readback.verifiedAt > permit.effectiveAt
    || !HASH.test(readback.authenticatedResponseSha256)
    || releaseHash(releaseCanonical(readback)) !== permit.noticeReadbackSha256) {
    throw new Error("K1_WORKER_C341_ROLLBACK_NOTICE_UNRESOLVED");
  }
}

export async function c341PregenesisRollbackFacts(response, schedules, ledgerPath, pauseReceipt, noticeReadback, permit, facts) {
  const [result] = Array.isArray(response) ? response : [];
  const [row] = result?.results ?? [];
  if (response?.length !== 1 || result?.success !== true || result.results?.length !== 1
    || result.meta?.rows_written !== 0 || result.meta?.changed_db !== false
    || !exactKeys(row, [...EMPTY_AT_PREGENESIS, "liveness", "incidents", "outbox", "database_now"])
    || EMPTY_AT_PREGENESIS.some(field => row[field] !== 0)
    || !canonicalTime(row.database_now) || row.database_now < permit.firstDayUntil
    || facts?.databaseId !== permit.databaseId || facts.purpose?.days[0]?.until !== permit.firstDayUntil) {
    throw new Error("K1_WORKER_C341_PREGENESIS_ROLLBACK_NOT_QUIESCENT");
  }
  const [liveness, incidents, outbox] = ["liveness", "incidents", "outbox"].map(field => JSON.parse(row[field]));
  if (![liveness, incidents, outbox].every(Array.isArray) || !liveness.length || liveness.length > 8
    || incidents.length > 1 || incidents.length !== outbox.length) {
    throw new Error("K1_WORKER_C341_ROLLBACK_WITNESS_INVALID");
  }
  const policyHash = await a6IssuancePolicyHash(facts.policy);
  for (const entry of liveness) {
    const payload = JSON.parse(entry.payload_json);
    if (entry.policy_hash !== policyHash || entry.release_binding_hash !== facts.policy.releaseBindingHash
      || entry.scope !== facts.policy.scope || entry.attempt_id !== payload.attemptId || entry.outcome !== payload.outcome
      || entry.completed_at !== payload.completedAt || !canonicalTime(entry.received_at) || !canonicalTime(entry.completed_at)
      || entry.completed_at < facts.purpose.bootstrapFrom || entry.completed_at > entry.received_at
      || entry.received_at >= facts.purpose.bootstrapUntil || releaseHash(entry.payload_json) !== entry.payload_sha256) {
      throw new Error("K1_WORKER_C341_ROLLBACK_WITNESS_INVALID");
    }
    try {
      await verifyScopedCaptureLiveness(payload, { policy: facts.policy, now: new Date(entry.received_at) });
    } catch (error) {
      if (entry.outcome !== "FAILED" || error?.code !== "a6_capture_liveness_latest_attempt_failed") throw error;
    }
  }
  if (incidents.length === 1) validatePregenesisNotice(incidents[0], outbox[0], facts.purpose.days[0], noticeReadback, permit);
  else if (noticeReadback !== null || permit.noticeReadbackSha256 !== null) {
    throw new Error("K1_WORKER_C341_ROLLBACK_NOTICE_UNRESOLVED");
  }
  c341PauseAndSourceFacts(schedules, ledgerPath, pauseReceipt, permit);
  const { database_now: _clock, ...snapshot } = row;
  const sha256 = releaseHash(releaseCanonical({ snapshot, pauseReceipt, noticeReadback, databaseId: facts.databaseId,
    purpose: facts.purpose }));
  if (sha256 !== permit.snapshotSha256) throw new Error("K1_WORKER_C341_ROLLBACK_SNAPSHOT_CHANGED");
  return sha256;
}
