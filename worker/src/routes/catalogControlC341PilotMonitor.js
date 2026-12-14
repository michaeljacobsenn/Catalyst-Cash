import { C341_ISOLATED_SCHEDULES } from "../../../shared/c341IsolatedPilotTarget.js";
import { hashCatalogValueSync } from "../../../shared/catalogValueHash.js";

export const C341_PILOT_SQL_CLOCK = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";
const CLOCK = C341_PILOT_SQL_CLOCK;
const TICKS = C341_ISOLATED_SCHEDULES.slice(1);
const HASH = /^[a-f0-9]{64}$/u;
const AUTHORITY = /^(a6-[a-f0-9]{64})-e([1-9][0-9]*)$/u;
const eastern = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" });
const ISO = value => typeof value === "string" && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
const lookup = "target_sha256 = ? AND purpose_core_id = ? AND assignment_identity = ? AND occurrence = ?";
const fail = () => { throw new Error("C341_ISOLATED_PILOT_TICK_HELD"); };

/** One stable storage key and the rotating report key from the same signed lifecycle. */
export function c341ReportAssignments(payload) {
  const { id: authorityId, epoch, cohortHash } = payload?.authority ?? {};
  const selectionHash = payload?.selectionHash;
  const match = typeof authorityId === "string" && AUTHORITY.exec(authorityId);
  if (!match || !Number.isSafeInteger(epoch) || String(epoch) !== match[2]
    || ![cohortHash, selectionHash].every(value => typeof value === "string" && HASH.test(value))) return null;
  const standingAssignmentIdentity = hashCatalogValueSync([match[1] + "-e1", 1, selectionHash, cohortHash]);
  const reportAssignmentIdentity = hashCatalogValueSync([authorityId, epoch, selectionHash, cohortHash]);
  if (payload.assignmentIdentity !== reportAssignmentIdentity) return null;
  return { standingAssignmentIdentity, reportAssignmentIdentity, authorityId, epoch, cohortHash, selectionHash };
}

export function c341MonitorWindow(cron, scheduledAt) {
  if (!TICKS.includes(cron) || !ISO(scheduledAt) || scheduledAt.slice(11, 16) !== (cron === TICKS[0] ? "13:30" : "14:30")
    || scheduledAt.slice(16) !== ":00.000Z") return null;
  const time = Date.parse(scheduledAt);
  const civilDate = eastern.format(time);
  const local = new Date(time).toLocaleTimeString("en-GB", { timeZone: "America/New_York", hour12: false });
  if (local !== "09:30:00") return null;
  return { occurrence: "daily:" + civilDate, cutoff: new Date(time + 60_000).toISOString() };
}

export function c341PilotTickStatement(db, context, guard) {
  const { targetDigest, purposeCoreId, standingAssignmentIdentity, reportAssignmentIdentity, occurrence, versionId, cron,
    scheduledAt, authorityId, epoch } = context;
  const window = c341MonitorWindow(cron, scheduledAt);
  if (!window || window.occurrence !== occurrence || !guard
    || ![targetDigest, purposeCoreId, standingAssignmentIdentity].every(v => HASH.test(v))
    || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(versionId)
    || (authorityId === null ? epoch !== null || reportAssignmentIdentity !== null
      : !AUTHORITY.test(authorityId) || !Number.isSafeInteger(epoch) || epoch < 1 || !HASH.test(reportAssignmentIdentity))) fail();
  // Read the report and insert its exact bytes under the same statement and database clock.
  // A late report is never observed as complete, even if it arrived before execution of the tick.
  return db.prepare(
    "INSERT OR IGNORE INTO c341_pilot_monitor_ticks (target_sha256,purpose_core_id,assignment_identity,occurrence,"
    + "runtime_version_id,cron,scheduled_at,observed_at,authority_id,authority_epoch,report_status,report_payload,report_received_at) "
    + "SELECT ?,?,?,?,?,?,?," + CLOCK + ",?,?,r.status,r.payload_json,r.received_at FROM (SELECT 1) "
    + "LEFT JOIN catalog_control_scoped_occurrence_reports r ON r.assignment_identity = ? AND r.occurrence = ? AND r.received_at < ? AND r.authority_id = ? AND r.authority_epoch = ? "
    + "AND json_extract(r.payload_json,'$.assignmentIdentity') = ? "
    + "WHERE " + CLOCK + " >= ? AND " + CLOCK + " < ? AND EXISTS "
    + "(SELECT 1 FROM c341_pilot_database_identity WHERE singleton = 1 AND target_sha256 = ?) AND (" + guard.predicate + ")",
  ).bind(targetDigest, purposeCoreId, standingAssignmentIdentity, occurrence, versionId, cron, scheduledAt, authorityId, epoch,
    standingAssignmentIdentity, occurrence, scheduledAt, authorityId, epoch, reportAssignmentIdentity,
    scheduledAt, window.cutoff, targetDigest, ...guard.args);
}

export async function readC341PilotTick(db, { targetDigest, purposeCoreId, standingAssignmentIdentity, occurrence }) {
  const row = await db.prepare("SELECT * FROM c341_pilot_monitor_ticks WHERE " + lookup)
    .bind(targetDigest, purposeCoreId, standingAssignmentIdentity, occurrence).first();
  if (!row) return null;
  const window = c341MonitorWindow(row.cron, row.scheduled_at);
  if (!window || window.occurrence !== occurrence || !ISO(row.observed_at)
    || row.observed_at < row.scheduled_at || row.observed_at >= window.cutoff
    || (row.report_received_at !== null && (!ISO(row.report_received_at) || row.report_received_at >= row.scheduled_at))) fail();
  const payload = row.report_payload === null ? null : JSON.parse(row.report_payload);
  const assignment = c341ReportAssignments(payload);
  if (row.report_payload !== null && (!assignment || assignment.standingAssignmentIdentity !== standingAssignmentIdentity
    || assignment.authorityId !== row.authority_id || assignment.epoch !== row.authority_epoch || payload.occurrence !== occurrence)) fail();
  const reportSha256 = row.report_payload === null ? null : Array.from(new Uint8Array(await crypto.subtle.digest(
    "SHA-256", new TextEncoder().encode(row.report_payload))), byte => byte.toString(16).padStart(2, "0")).join("");
  return { targetDigest, purposeCoreId, standingAssignmentIdentity, reportAssignmentIdentity: assignment?.reportAssignmentIdentity ?? null,
    occurrence, versionId: row.runtime_version_id,
    cron: row.cron, scheduledAt: row.scheduled_at, observedAt: row.observed_at, authorityId: row.authority_id,
    epoch: row.authority_epoch, reportStatus: row.report_status, reportSha256, reportReceivedAt: row.report_received_at };
}
