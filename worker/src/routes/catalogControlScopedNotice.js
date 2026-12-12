// The production dispatcher for the Worker's scoped-occurrence outbox.
//
// Why this exists. A MISSING occurrence is the one incident class the Mac cannot
// report, because its precondition is that the Mac produced nothing. Before this
// module the row was written and consumed by nobody, so an unattended missed run
// reached no one except through the 27 h watcher-liveness dead-man — a different
// signal, on a different clock, over a different channel.
//
// What it does NOT introduce. No second service, no second incident authority and
// no second scheduler. `catalog_control_scoped_occurrence_incidents` remains the
// only authority for what happened; the scoped outbox row is the notice owed for
// an incident; the alert outbox row is transport. Delivery rides the alert lane
// that the live cron already flushes, so nothing new has to be deployed to run it.
import { consumeScopedOccurrenceOutbox } from "./catalogControlScopedOutbox.js";
import { c341CheckEffect, c341FirstDayNoticeGuard, c341WorkerPurpose, c341WriteGuard, readC341AuthorityState } from "./catalogControlK1PilotPurpose.js";
import { enqueueAlert, flushCatalogControlAlerts, loadAlertOutboxRow } from "./catalogControlAlerts.js";
import { catalogControlScopedOccurrenceInternals, scopedOccurrenceOriginOfMessage } from "./catalogControlScopedOccurrence.js";
import { createResendEmailTransport, resendCutoffInstant, resendPostWithinIdempotencyWindow } from "../../../shared/catalogEmailNotice.js";

const OUTBOX = "catalog_control_scoped_occurrence_outbox";
const INCIDENTS = "catalog_control_scoped_occurrence_incidents";
const REPORTS = "catalog_control_scoped_occurrence_reports";
const PROVIDER_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/u;
const easternDay = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York",
  year: "numeric", month: "2-digit", day: "2-digit" });
const RESOLUTIONS = "catalog_control_scoped_occurrence_resolutions";
const ALERT_KIND = "catalog-control-scoped-occurrence";
// The preference of record. The default channel does not meet it, and saying so on every
// run is the point: a dispatcher that silently substituted Discord for email would read
// as "notifications work" in exactly the case the operator cares about.
const PREFERRED_CHANNEL = "email";
const DEFAULT_CHANNEL = "alert";
// A tick dispatches a bounded number of rows. Seven missed days in a row is a real
// scenario; seven alerts in one second is an alert storm, and the next tick is 24 h away
// at worst, so nothing is lost by pacing them. Named a batch size rather than a "limit"
// because it paces delivery and asserts nothing about the world — the semantic-table census
// reads "limit" as a factual claim, and here it would be a false one.
const DISPATCH_BATCH_SIZE = 3;
const DEADLINE_MINUTE = 30;
const DEADLINE_HOUR = 9;
// A claim older than this belongs to a dispatcher that died; the scoped outbox consumer uses
// the same five minutes to decide an abandoned claim may be reconciled.
const CLAIM_EXPIRY_MS = 300_000;
// Not "the webhook did not answer" but "there is no usable webhook". Retrying cannot fix either
// of these, so they must escalate rather than loop. A predicate rather than a table: these are
// this codebase's own error codes, not data about the world that could go stale.
function permanentAlertError(code) {
  return code === "catalog_control_webhook_not_configured" || code === "catalog_control_webhook_invalid";
}

function noticeFingerprint(occurrence) { return `scoped-occurrence:${occurrence}`; }
// The alert lane is addressed by a readable fingerprint; the email lane needs a 64-hex
// idempotency key, and it must be STABLE across retries so the provider deduplicates a resend
// rather than delivering a second copy. Derived from values that are immutable once written:
// the resolution row cannot be rewritten, and the outbox identity columns are trigger-locked.
async function recoveryIdempotencyKey(assignmentIdentity, occurrence, resolvedAt) {
  const bytes = new TextEncoder().encode(JSON.stringify(["scoped-occurrence-recovered", assignmentIdentity, occurrence, resolvedAt]));
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
function recoveryFingerprint(occurrence) { return `scoped-occurrence-recovered:${occurrence}`; }

// 09:00 America/New_York is when the occurrence is due; 09:30 is when its absence becomes
// an incident. Both are civil times, so both move with daylight saving. The instant is
// derived by probing the zone rather than by assuming an offset: 14:00Z is 09:00 in EST
// and 10:00 in EDT, so a zone that answers 10 means the civil time is an hour earlier in UTC.
// 09:00 and 09:30 never fall in a spring-forward gap (that gap is 02:00-03:00), so both are
// always well defined and never ambiguous.
function zoneHour(instant) {
  return Number(new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", hour: "2-digit", hourCycle: "h23" }).formatToParts(instant).find((part) => part.type === "hour").value);
}
export function scopedOccurrenceDeadline(civilDate) {
  if (typeof civilDate !== "string" || !/^\d{4}-\d\d-\d\d$/.test(civilDate)) throw new Error("SCOPED_OCCURRENCE_CIVIL_DATE_REQUIRED");
  const at = (hour, minute) => {
    const standard = new Date(`${civilDate}T${String(hour + 5).padStart(2, "0")}:${String(minute).padStart(2, "0")}:00.000Z`);
    if (Number.isNaN(standard.getTime())) throw new Error("SCOPED_OCCURRENCE_CIVIL_DATE_REQUIRED");
    return zoneHour(standard) === hour ? standard : new Date(standard.getTime() - 3_600_000);
  };
  const dueAt = at(DEADLINE_HOUR, 0);
  const deadlineAt = at(DEADLINE_HOUR, DEADLINE_MINUTE);
  return Object.freeze({
    civilDate,
    timeZone: "America/New_York",
    dueAt: dueAt.toISOString(),
    deadlineAt: deadlineAt.toISOString(),
    utcOffsetMinutes: -(dueAt.getUTCHours() * 60 + dueAt.getUTCMinutes() - DEADLINE_HOUR * 60),
  });
}

// The two clocks, stated together so neither can quietly stand in for the other.
export function scopedMonitoringContract(env) {
  const staleHours = Number.parseInt(String(env?.CATALOG_CONTROL_STALE_HOURS ?? "").trim(), 10);
  return Object.freeze({
    occurrenceDeadline: { at: `${String(DEADLINE_HOUR).padStart(2, "0")}:${DEADLINE_MINUTE}`, timeZone: "America/New_York", signal: "this dated occurrence did not complete", carriesOccurrence: true },
    watcherLiveness: { staleHours: Number.isSafeInteger(staleHours) && staleHours > 0 ? staleHours : 27, signal: "no watcher heartbeat of any kind", carriesOccurrence: false },
    substitutable: false,
  });
}

// The wording has to survive the ambiguous case. A row in `unknown` may or may not have
// reached the operator, so a SUPERSEDED notice states the prior delivery state rather than
// claiming the missed-run notice was never delivered — a claim the system cannot make.
function recoveryMessage(occurrence, noticeState, resolvedAt, priorStatus) {
  return noticeState === "SUPERSEDED"
    ? `SCOPED OCCURRENCE MISSED THEN RECOVERED: ${occurrence}. No local capture existed at ${String(DEADLINE_HOUR).padStart(2, "0")}:${DEADLINE_MINUTE} America/New_York; a catch-up run completed it at ${resolvedAt}. This notice supersedes the missed-run notice for the same occurrence, whose delivery state was ${priorStatus}.`
    : `SCOPED OCCURRENCE RECOVERED: ${occurrence}. The missed-run notice already sent for this occurrence is now closed; a catch-up run completed it at ${resolvedAt}.`;
}

// Transport over the alert lane. `send` enqueues one alert row and flushes it through the
// dispatcher the live cron already uses; the scoped row only goes terminal once that alert
// actually reached `sent`. A queued-but-undelivered alert reports TRANSIENT, so the scoped
// row backs off rather than re-enqueuing, and the alert lane's own ladder does the retrying.
export function createAlertLaneTransport({ env, now, fetchImpl, flush = flushCatalogControlAlerts }) {
  const db = env?.DB;
  if (!db) throw new Error("SCOPED_NOTICE_ALERT_LANE_UNAVAILABLE");
  const deliver = async (request) => {
    const fingerprint = request?.fingerprint;
    if (typeof fingerprint !== "string" || !fingerprint) return { kind: "UNKNOWN" };
    try {
      // Look before enqueuing. `enqueueAlert`'s ON CONFLICT resets a row that already reached
      // `sent` back to `pending` and clears its sent_at, and the dead-man monitor flushes the
      // whole queue unfiltered on every tick — so re-enqueuing a delivered fingerprint sends
      // the operator a second copy of a notice they already have and destroys the evidence
      // that the first one went out.
      const delivered = await loadAlertOutboxRow(db, fingerprint);
      if (delivered?.status === "sent") return { kind: "ACCEPTED", providerId: fingerprint };
      await enqueueAlert(db, fingerprint, ALERT_KIND, request.text, now);
      await flush(env, { now, fingerprint, fetchImpl });
      const row = await loadAlertOutboxRow(db, fingerprint);
      if (row?.status === "sent") return { kind: "ACCEPTED", providerId: fingerprint };
      if (!row) return { kind: "UNKNOWN" };
      // A webhook that is absent or malformed will never succeed. The alert lane's own ladder
      // cannot tell the difference and would retry it every tick until the heat death of the
      // schedule, reporting ok the whole way; escalating turns that silence into an incident.
      if (permanentAlertError(row.last_error)) return { kind: "PERMANENT_AUTH" };
      const nextAt = Date.parse(row.next_attempt_at || "");
      return { kind: "TRANSIENT", retryAfterMs: Number.isFinite(nextAt) ? Math.min(86_400_000, Math.max(0, nextAt - now.getTime())) : 60_000 };
    } catch { return { kind: "UNKNOWN" }; }
  };
  // Reconciling the alert lane is a read: the alert row is the authority on whether the
  // message went out, so an unknown scoped row is resolved without any second delivery.
  const reconcile = async (request) => {
    try {
      const row = await loadAlertOutboxRow(db, request?.fingerprint);
      if (row?.status === "sent") return { kind: "ACCEPTED", providerId: request.fingerprint };
      // Reconciling must not undo an escalation. NOT_ACCEPTED re-queues the row, so answering
      // that way for a webhook that can never work demotes `needs_attention` straight back to
      // `retry` on the next tick and the row loops between the two forever, silently.
      if (permanentAlertError(row?.last_error)) return { kind: "PERMANENT_AUTH" };
      return { kind: "NOT_ACCEPTED" };
    } catch { return { kind: "UNKNOWN" }; }
  };
  return Object.freeze({ mode: "ALERT_OUTBOX", channel: "alert", send: deliver, reconcile });
}

// Email is the notification channel of record, so configuring the credential is all it takes:
// the channel variable exists to force the Discord lane, not to opt in to the preferred one.
// Discord remains for two documented purposes — it carries INCOMPLETE, whose email the Mac
// already owns, and it is the fail-closed fallback when no credential is present. It is never
// a second copy of a notice that also went by email.
//
// Ownership, stated once, because it is the whole design:
//   MISSING      the Mac produced nothing and cannot report it -> the WORKER emails it.
//   INCOMPLETE   the Mac ran, holds the report and the repair projection -> the MAC emails it;
//                the Worker's row is supplementary and rides Discord.
//   recovery     closes whichever notice was sent, on the lane that delivered it, exactly once.
// The class is fixed by the writer at the moment it is observed, and the notice text carries
// it: a day that was MISSING at the 09:30 deadline and reported INCOMPLETE at 09:50 is still
// a MISSING notice from the Worker — what was true at the deadline — and the Mac's own
// INCOMPLETE email is a different, later fact about the same day, not a duplicate.
export function selectScopedNoticeTransport(env, { now, fetchImpl = globalThis.fetch, flush } = {}) {
  const alertLane = createAlertLaneTransport({ env, now, fetchImpl, ...(flush ? { flush } : {}) });
  const requested = String(env?.CATALOG_CONTROL_SCOPED_NOTICE_CHANNEL || "").trim().toLowerCase();
  const apiKey = String(env?.CATALOG_CONTROL_SCOPED_RESEND_API_KEY || "").trim();
  const onAlert = (reason) => ({
    channel: DEFAULT_CHANNEL, missing: alertLane, incomplete: alertLane, alert: alertLane, email: null,
    preference: { requested: PREFERRED_CHANNEL, satisfied: false, reason },
  });
  if (requested === DEFAULT_CHANNEL) return onAlert("channel_alert_forced");
  if (requested && requested !== PREFERRED_CHANNEL) return onAlert("channel_not_recognized");
  if (!apiKey) return onAlert("email_credential_absent");
  if (typeof fetchImpl !== "function") return onAlert("email_transport_unavailable");
  const email = createResendEmailTransport({ fetch: fetchImpl, authorization: `Bearer ${apiKey}` });
  return {
    channel: PREFERRED_CHANNEL, missing: email, incomplete: alertLane, alert: alertLane, email,
    preference: { requested: PREFERRED_CHANNEL, satisfied: true, reason: "email_transport_configured" },
  };
}

// Which lane a row belongs to, decided from facts that cannot change under it. The incident
// status is mutable — a MISSING row flips to INCOMPLETE the moment the Mac reports a failed
// lane, and to LATE_COMPLETED when it catches up — so choosing by it let one occurrence be
// sent on one lane and reconciled on another. The message is trigger-immutable and names the
// class that wrote it; `provider_id`, once set, names the lane that actually delivered it: the
// alert lane records the notice fingerprint, the email lane a provider id. A delivered notice
// is followed on the lane that delivered it, or the alert lane when that lane has since lost
// its credential; an undelivered one takes the lane its class takes under the current config.
function laneFor(transports, row) {
  const delivered = row.status === "sent" ? row.provider_id : null;
  if (delivered) {
    // The alert lane's provider ids are this module's own fingerprints; a Resend id never
    // starts this way. Prefix rather than equality, so the recovery fingerprint a SUPERSEDED
    // close writes could never read as an email delivery even if it were ever consulted.
    if (String(delivered).startsWith("scoped-occurrence")) return transports.alert;
    return transports.email || transports.alert;
  }
  return scopedOccurrenceOriginOfMessage(row.message) === "MISSING" ? transports.missing : transports.incomplete;
}

async function rows(db, query, ...bind) {
  const result = await db.prepare(query).bind(...bind).all();
  return result?.results || [];
}

// Late catch-up. The report route flips the incident MISSING -> LATE_COMPLETED and returns
// 201, but until now nothing closed the notice, so one row stayed pending per missed day.
// Closing it must not silently drop an actionable alert that was never delivered: if the
// missed-run notice had not gone out, ONE combined notice goes out instead of two, and the
// scoped row is only marked terminal once that combined notice is actually accepted.
async function resolveRecoveries(db, transports, assignmentIdentity, now, limit, guardFor, c341) {
  const exactRead = c341 ? [
    c341.occurrence, c341.config.selectionHash, c341.config.cohortHash,
  ] : [];
  const reportJoin = c341
    ? `JOIN ${REPORTS} AS report ON report.assignment_identity = incidents.assignment_identity AND report.occurrence = incidents.occurrence `
    : "";
  const exactPredicate = c341 ? "AND incidents.occurrence = ? AND report.status = 'COMPLETED' "
    + "AND report.selection_hash = ? AND report.cohort_hash = ? "
    + (c341.resolutionOnly ? "AND outbox.message LIKE 'SCOPED OCCURRENCE MISSING:%' " : "") : "";
  // Selected while the row is not yet FINISHED, where finished means the recovery notice went
  // out AND the scoped row reached a terminal state. Requiring only `notified_at IS NULL` made
  // a lost close permanent: the notice was recorded as sent, the row stayed owed, and nothing
  // ever looked at it again.
  const pending = await rows(db,
    `SELECT incidents.occurrence AS occurrence, outbox.status AS outbox_status, outbox.status AS status, outbox.claimed_at AS claimed_at, ` +
    "outbox.message AS message, outbox.provider_id AS provider_id, outbox.recipient AS recipient, outbox.sender AS sender, " +
    "outbox.first_attempt_at, outbox.claim_token, outbox.idempotency_key, outbox.created_at " +
    (c341 ? ", report.authority_id AS report_authority_id, report.authority_epoch AS report_authority_epoch " : "") +
    `FROM ${INCIDENTS} AS incidents ` +
    `JOIN ${OUTBOX} AS outbox ON outbox.assignment_identity = incidents.assignment_identity AND outbox.occurrence = incidents.occurrence ` +
    reportJoin + `LEFT JOIN ${RESOLUTIONS} AS resolutions ON resolutions.assignment_identity = incidents.assignment_identity AND resolutions.occurrence = incidents.occurrence ` +
    `WHERE incidents.assignment_identity = ? AND incidents.status = 'LATE_COMPLETED' ` + exactPredicate +
    // Ordering has to be FAIR, not just prioritised. Sorting undelivered recoveries last fixes
    // nothing on its own: a fresh one sorts first only until its resolution row exists, after
    // which it joins the stuck group and sits permanently behind the same lowest-numbered days,
    // which then take the whole batch on every tick forever. Least-recently-attempted first
    // rotates through them instead, so every owed recovery is retried and every one of them
    // eventually reaches the log.
    `AND (resolutions.occurrence IS NULL OR resolutions.notified_at IS NULL OR outbox.status != 'sent') ` +
    "ORDER BY CASE WHEN resolutions.occurrence IS NOT NULL AND resolutions.notified_at IS NULL THEN 1 ELSE 0 END ASC, " +
    "resolutions.last_attempt_at ASC, incidents.occurrence ASC LIMIT ?",
    assignmentIdentity, ...exactRead, limit);
  const resolved = [];
  const stale = Date.parse(now.toISOString()) - CLAIM_EXPIRY_MS;
  // Per row, as in the dispatch sweep. A throw here — a lane adapter refusing a malformed row,
  // a D1 error on one statement — used to abandon every recovery behind it AND leave the
  // culprit un-stamped, so it sorted first again next tick and threw again: one bad row was a
  // permanent head-of-line block that the log could not even name. Now it is contained, named,
  // and stamped, so it rotates behind the rows it was starving.
  for (const row of pending) {
    const effect = c341?.resolutionOnly ? "recovery-notice" : "notice";
    const guard = guardFor(effect, row.occurrence);
    if (guard === false || (c341 && c341.authority.historical.get(row.report_authority_epoch)?.authorityId !== row.report_authority_id)) {
      resolved.push({ occurrence: row.occurrence, state: "C341_RECOVERY_HELD" });
      continue;
    }
    const recoveryFence = c341 ? c341ResolutionFence(guard, assignmentIdentity, row) : guard;
    try { resolved.push(await resolveOne(db, transports, assignmentIdentity, row, now, stale, recoveryFence)); }
    catch (error) {
      await resolutionMutation(db, recoveryFence, `UPDATE ${RESOLUTIONS} SET last_attempt_at = ? WHERE assignment_identity = ? AND occurrence = ?`, now.toISOString(), assignmentIdentity, row.occurrence).catch(() => null);
      resolved.push({ occurrence: row.occurrence, state: "RESOLUTION_FAILED", error: String(error?.message || error) });
    }
  }
  return resolved;
}

function c341ResolutionFence(guard, assignmentIdentity, row) {
  return {
    predicate: guard.predicate
      + ` AND EXISTS (SELECT 1 FROM ${REPORTS} AS completed JOIN ${INCIDENTS} AS incident
        ON incident.assignment_identity = completed.assignment_identity AND incident.occurrence = completed.occurrence
        WHERE completed.assignment_identity = ? AND completed.occurrence = ?
        AND completed.status = 'COMPLETED' AND incident.status = 'LATE_COMPLETED'
        AND completed.authority_id = ? AND completed.authority_epoch = ?)`
      + ` AND EXISTS (SELECT 1 FROM ${OUTBOX} AS original WHERE original.assignment_identity = ? AND original.occurrence = ?
        AND original.status = ? AND original.provider_id IS ? AND original.first_attempt_at IS ?
        AND original.claim_token IS ? AND original.idempotency_key IS ? AND original.created_at = ?
        AND original.message = ? AND original.sender = ? AND original.recipient = ?)`,
    args: [...guard.args, assignmentIdentity, row.occurrence, row.report_authority_id, row.report_authority_epoch,
      assignmentIdentity, row.occurrence, row.outbox_status, row.provider_id, row.first_attempt_at, row.claim_token,
      row.idempotency_key, row.created_at, row.message, row.sender, row.recipient],
  };
}

function resolutionMutation(db, guard, statement, ...args) {
  return db.prepare(statement + (guard ? " AND (" + guard.predicate + ")" : "")).bind(...args, ...(guard?.args ?? [])).run();
}

async function resolveOne(db, transports, assignmentIdentity, row, now, stale, guard) {
  // Defer to a LIVE dispatch only. A claim left behind by a dispatcher that died is not a
  // dispatch in flight, and treating it as one deadlocked the row forever: the ordinary
  // dispatch and reconcile paths both skip LATE_COMPLETED occurrences, so this is the only
  // code that can ever finish it.
  if (row.outbox_status === "claimed" && Date.parse(row.claimed_at || "") > stale) {
    return { occurrence: row.occurrence, state: "DISPATCH_IN_FLIGHT" };
  }
  const knownOriginal = row.outbox_status === "sent" && PROVIDER_ID.test(row.provider_id || "");
  const neverAttempted = row.outbox_status === "pending" && row.first_attempt_at === null
    && row.provider_id === null && row.claim_token === null && row.idempotency_key === null;
  if (guard && !knownOriginal && !neverAttempted) {
    return { occurrence: row.occurrence, state: "C341_RECOVERY_STATUS_REQUIRED", notified: false, needsAttention: true };
  }
  const noticeState = row.outbox_status === "sent" ? "FOLLOW_UP" : "SUPERSEDED";
  const fingerprint = recoveryFingerprint(row.occurrence);
  await db.prepare(
    `INSERT OR IGNORE INTO ${RESOLUTIONS} (assignment_identity, occurrence, incident_status, notice_state, resolved_at, fingerprint, notified_at) ` +
    (guard ? "SELECT ?, ?, 'LATE_COMPLETED', ?, ?, ?, NULL WHERE (" + guard.predicate + ")"
      : "VALUES (?, ?, 'LATE_COMPLETED', ?, ?, ?, NULL)")
  ).bind(assignmentIdentity, row.occurrence, noticeState, now.toISOString(), fingerprint, ...(guard?.args ?? [])).run();
  // Re-read: a concurrent tick may have inserted first, and its notice_state is the one
  // that counts. The row is immutable once written, so this is the single decision.
  const resolution = await db.prepare(`SELECT notice_state, resolved_at, fingerprint, notified_at, last_attempt_at FROM ${RESOLUTIONS} WHERE assignment_identity = ? AND occurrence = ?`).bind(assignmentIdentity, row.occurrence).first();
  if (!resolution) return { occurrence: row.occurrence, state: "RESOLUTION_LOST" };
  let notified = Boolean(resolution.notified_at);
  if (!notified) {
    // The recovery goes out on the lane that delivered the notice it closes (see laneFor),
    // so a missed run reported by email is closed by email. Once an incident reads
    // LATE_COMPLETED its original class is gone from the incidents table, which is why the
    // two writers leave distinguishable messages: that text is immutable by trigger and is
    // the only durable record of which owner an undelivered notice belonged to.
    const lane = laneFor(transports, row);
    const text = recoveryMessage(row.occurrence, resolution.notice_state, resolution.resolved_at, row.outbox_status);
    // Each lane is addressed the only way it accepts. The alert lane keys on a fingerprint
    // and ignores the rest; the Resend adapter validates an EXACT key set and throws on an
    // extra one, so a fingerprint must never reach it — that is what made the email channel
    // silently undeliverable the first time, and the recovery path can make the same mistake.
    const request = lane.mode === "ALERT_OUTBOX"
      ? { fingerprint: resolution.fingerprint, text, recipient: null, sender: null, provider: null }
      : { idempotencyKey: await recoveryIdempotencyKey(assignmentIdentity, row.occurrence, resolution.resolved_at), text, recipient: row.recipient, sender: row.sender, provider: null };
    // The recovery key is derived from `resolved_at`, which is written before this notice's
    // first POST and never changes, so it is the earliest moment any copy could have gone out.
    // Past Resend's idempotency window a resend could deliver a second copy: none is made, the
    // row is stamped so it keeps rotating behind the rows it would otherwise starve, and it is
    // reported as needing attention.
    if (lane.mode === "RESEND_INJECTED" && !resendPostWithinIdempotencyWindow(resolution.resolved_at, resendCutoffInstant(now.toISOString()))) {
      await resolutionMutation(db, guard, `UPDATE ${RESOLUTIONS} SET last_attempt_at = ? WHERE assignment_identity = ? AND occurrence = ?`,
        now.toISOString(), assignmentIdentity, row.occurrence);
      return { occurrence: row.occurrence, state: resolution.notice_state, notified: false, needsAttention: true, withheld: "PROVIDER_IDEMPOTENCY_WINDOW_ELAPSED" };
    }
    if (guard && resolution.last_attempt_at) {
      return { occurrence: row.occurrence, state: resolution.notice_state, notified: false,
        needsAttention: true, withheld: "C341_RECOVERY_STATUS_REQUIRED" };
    }
    if (guard) {
      const claim = await resolutionMutation(db, guard,
        `UPDATE ${RESOLUTIONS} SET last_attempt_at = ? WHERE assignment_identity = ? AND occurrence = ? AND last_attempt_at IS NULL`,
        now.toISOString(), assignmentIdentity, row.occurrence);
      if (Number(claim?.meta?.changes || 0) !== 1 || !await c341CheckEffect(db, guard)) {
        return { occurrence: row.occurrence, state: resolution.notice_state, notified: false, withheld: "C341_RECOVERY_HELD" };
      }
    }
    const result = await lane.send(request);
    if (!guard) await resolutionMutation(db, guard, `UPDATE ${RESOLUTIONS} SET last_attempt_at = ? WHERE assignment_identity = ? AND occurrence = ?`,
      now.toISOString(), assignmentIdentity, row.occurrence);
    if (result?.kind !== "ACCEPTED" || (guard && lane.mode === "RESEND_INJECTED" && !PROVIDER_ID.test(result.providerId || ""))) {
      // Parity with the outbox path's ambiguity clock: an undelivered recovery notice is
      // retried every tick, and without a ceiling it would retry silently forever. After a
      // day it is named as needing attention so the scheduled log treats it as an incident
      // rather than as ordinary backlog.
      const owedMs = Date.parse(now.toISOString()) - Date.parse(resolution.resolved_at || now.toISOString());
      return { occurrence: row.occurrence, state: resolution.notice_state, notified: false, needsAttention: owedMs >= 86_400_000 };
    }
    const savedNotice = await resolutionMutation(db, guard,
      `UPDATE ${RESOLUTIONS} SET notified_at = ? WHERE assignment_identity = ? AND occurrence = ? AND notified_at IS NULL`,
      now.toISOString(), assignmentIdentity, row.occurrence);
    notified = !guard || Number(savedNotice?.meta?.changes || 0) === 1;
    if (!notified) return { occurrence: row.occurrence, state: resolution.notice_state, notified: false, needsAttention: true };
  }
  // Only a SUPERSEDED resolution closes the scoped row; a FOLLOW_UP row is already `sent`.
  // Losing the compare-and-swap is a DEFERRAL, not an outcome: the row stays selectable and
  // the close is retried on the next tick, because the notice has been delivered and the
  // only thing outstanding is the bookkeeping.
  let closed = row.outbox_status === "sent";
  if (resolution.notice_state === "SUPERSEDED") {
    // An EXPIRED claim is closable too. Excluding it left the one case this function exists
    // for — a dispatcher that died mid-send on an occurrence that later recovered — with its
    // notice delivered but its row owed forever, which is the original defect wearing a hat.
    const saved = await resolutionMutation(db, guard, `UPDATE ${OUTBOX} SET status = 'sent', provider_id = ?, next_at = NULL, claim_token = NULL WHERE assignment_identity = ? AND occurrence = ? AND (status IN ('pending', 'retry', 'unknown', 'needs_attention') OR (status = 'claimed' AND claimed_at <= ?))`, resolution.fingerprint, assignmentIdentity, row.occurrence, new Date(stale).toISOString());
    closed = Number(saved?.meta?.changes || 0) === 1;
  }
  return { occurrence: row.occurrence, state: resolution.notice_state, notified, closed };
}

async function dispatchRow(db, transports, assignmentIdentity, row, now, reconcile, guard, recoveryGuard, firstDayGuard = null) {
  const transport = laneFor(transports, row);
  const fingerprint = noticeFingerprint(row.occurrence);
  // The alert lane addresses a row by fingerprint; the email lane addresses it by the
  // recipient the row already carries. Passing both keeps one call shape for two transports
  // without either one inventing an address.
  // Only the alert lane is addressed by fingerprint. The Resend adapter validates its request
  // shape with an EXACT key set and throws on anything extra, so spreading a fingerprint into
  // an email send makes every email silently fail as UNKNOWN — a configured email channel that
  // delivers nothing while reporting the preference as satisfied.
  const bound = transport.mode !== "ALERT_OUTBOX" ? transport : Object.freeze({
    mode: transport.mode,
    send: (request) => transport.send({ ...request, fingerprint }),
    reconcile: (request) => transport.reconcile({ ...request, fingerprint }),
  });
  const result = await consumeScopedOccurrenceOutbox({ db, assignmentIdentity, occurrence: row.occurrence, transport: bound,
    now: now.toISOString(), reconcile, guard, recoveryGuard, firstDayGuard });
  return { occurrence: row.occurrence, incident: row.incident_status, channel: transport.mode === "ALERT_OUTBOX" ? "alert" : "email", ...result };
}

export async function dispatchScopedOccurrenceNotices(env, { now = new Date(), transports = null,
  fetchImpl = globalThis.fetch, flush, limit = DISPATCH_BATCH_SIZE, standing = null, c341ResolutionOnly = false } = {}) {
  const db = env?.DB;
  if (!db) return { ok: false, error: "scoped_notice_db_unavailable" };
  // The standing configuration is the same one the report route and the monitor validate;
  // reading it here rather than accepting a caller-supplied identity keeps the dispatcher
  // from ever addressing an assignment the Worker is not actually configured for.
  const purpose = c341WorkerPurpose(env);
  const configured = catalogControlScopedOccurrenceInternals.configured(env)?.config;
  const assignmentIdentity = (purpose === null ? standing || configured : configured)?.assignmentIdentity;
  if (typeof assignmentIdentity !== "string" || !/^[a-f0-9]{64}$/.test(assignmentIdentity)) return { ok: false, error: "scoped_notice_not_configured" };
  if (!Number.isFinite(now.getTime())) return { ok: false, error: "scoped_notice_clock_unavailable" };
  const authority = purpose ? await readC341AuthorityState(env, purpose, configured) : null;
  const subject = authority?.current ? { ...authority.current, assignmentIdentity } : null;
  const finiteInitial = purpose && configured.inventoryBinding?.genesisPolicyHash != null;
  const firstOccurrence = finiteInitial ? "daily:" + purpose.days[0].date : null;
  const firstDay = !c341ResolutionOnly && finiteInitial && now.toISOString() === purpose.days[0].monitorFrom;
  const firstGuardFor = (state, settle = false) => c341FirstDayNoticeGuard(purpose, configured, state,
    { occurrence: firstOccurrence, scheduledAt: now.toISOString(), settle });
  if (purpose === false || (purpose && (purpose.mode !== "ACTIVE" || assignmentIdentity !== purpose.assignmentIdentity
    || (!subject && (!firstDay || !firstGuardFor(authority)))))) {
    return { ok: false, error: "c341_notice_held" };
  }
  if ((firstDay || c341ResolutionOnly) && (!purpose || env.CATALOG_CONTROL_SCOPED_NOTICE_CHANNEL !== "email"
    || !env.CATALOG_CONTROL_SCOPED_RESEND_API_KEY?.trim()
    || env.CATALOG_CONTROL_SCOPED_MONITOR_TICK_BINDING !== "30 13 * * *,30 14 * * *")) {
    return { ok: false, error: "c341_resolution_transport_not_configured" };
  }
  const guardFor = (effect, occurrence) => c341WriteGuard(purpose, effect,
    { ...subject, occurrence, scheduledAt: now.toISOString() });
  const c341 = purpose ? { config: configured, authority, resolutionOnly: c341ResolutionOnly,
    occurrence: "daily:" + easternDay.format(new Date()) } : null;
  const bounded = Number.isSafeInteger(limit) && limit > 0 && limit <= 50 ? limit : DISPATCH_BATCH_SIZE;
  const selected = transports || selectScopedNoticeTransport(env, { now, fetchImpl, flush });
  for (const lane of ["missing", "incomplete", "alert"]) {
    if (typeof selected?.[lane]?.send !== "function" || typeof selected[lane].reconcile !== "function"
      || !["SYNTHETIC", "RESEND_INJECTED", "ALERT_OUTBOX"].includes(selected[lane].mode)) {
      return { ok: false, error: `scoped_notice_transport_incomplete:${lane}` };
    }
  }
  try {
    // Recoveries first, and deliberately so: an occurrence that recovered before its notice
    // went out should produce one combined notice, not a missed-run alert followed moments
    // later by a recovery alert for the same day.
    //
    // Its failure is contained, though. Recoveries and dispatch are independent obligations,
    // and letting a throw in the first abandon the second would mean one stuck recovered day
    // silently suppressing every missed-run notice after it.
    let resolutions;
    try { resolutions = purpose && !subject ? []
      : await resolveRecoveries(db, selected, assignmentIdentity, now, bounded, guardFor, c341); }
    catch { resolutions = [{ occurrence: null, state: "RESOLUTION_FAILED" }]; }
    // A row the resolution path owns is never dispatched here as well: once an occurrence has
    // recovered, the notice that goes out is the recovery one, not the stale missed-run text.
    const select = (predicate, ...extra) => rows(db,
      `SELECT outbox.occurrence AS occurrence, outbox.status AS status, outbox.claimed_at AS claimed_at, outbox.message AS message, outbox.provider_id AS provider_id, incidents.status AS incident_status ` +
      `FROM ${OUTBOX} AS outbox JOIN ${INCIDENTS} AS incidents ON incidents.assignment_identity = outbox.assignment_identity AND incidents.occurrence = outbox.occurrence ` +
      `WHERE outbox.assignment_identity = ? AND incidents.status != 'LATE_COMPLETED' AND ${predicate} ` +
      // Rows not yet escalated first, then least recently claimed first. An escalated row may be
      // one whose email the idempotency window now withholds for good; oldest-first would let a
      // few of those take every batch slot forever, both from a fresh ambiguous row running out
      // its own window and from a newer escalated row (an alert-lane or in-window email row)
      // that a reconcile could still settle. Every claim, withheld or not, stamps `claimed_at`,
      // so the rows rotate.
      "ORDER BY CASE WHEN outbox.escalated_at IS NULL THEN 0 ELSE 1 END ASC, outbox.claimed_at ASC, outbox.occurrence ASC LIMIT ?",
      assignmentIdentity, ...extra, bounded);
    // Both sets are chosen before either is acted on, and they are disjoint by status. That
    // ordering is the point: a send that has only just returned UNKNOWN must not be
    // reconciled in the same tick that produced the ambiguity — the provider has had no
    // chance to settle, and an immediate reconcile would turn one ambiguous send into a
    // retry on every tick.
    const firstDayFilter = !finiteInitial ? "" : firstDay
      ? " AND outbox.occurrence = ? AND incidents.status = 'MISSING'" : " AND outbox.occurrence <> ?";
    const due = c341ResolutionOnly ? []
      : await select("outbox.status IN ('pending', 'retry') AND (outbox.next_at IS NULL OR outbox.next_at <= ?)"
        + firstDayFilter, now.toISOString(), ...(finiteInitial ? [firstOccurrence] : []));
    // Ambiguity is resolved by asking the transport, never by sending again. An expired
    // claim belongs here too: it means a dispatcher died mid-send, so whether the message
    // went out is a question, not a retry.
    const ambiguous = c341ResolutionOnly || firstDay ? []
      : await select("(outbox.status IN ('unknown', 'needs_attention') OR (outbox.status = 'claimed' AND outbox.claimed_at <= ?))",
        new Date(now.getTime() - CLAIM_EXPIRY_MS).toISOString());
    // Per row, not per sweep. `consumeScopedOccurrenceOutbox` throws on a row whose identity no
    // longer matches its stored idempotency key, and rows are taken in occurrence order — so one
    // poisoned early row used to abandon every healthy row behind it, on every tick, forever.
    // That is the same hazard the recovery loop was contained for; it lives here too.
    const attempt = async (row, reconcile) => {
      try {
        if (c341 && reconcile && laneFor(selected, row).mode === "RESEND_INJECTED") {
          return { occurrence: row.occurrence, incident: row.incident_status, status: "C341_STATUS_OPERATOR_REQUIRED", attempted: 0 };
        }
        const firstMiss = firstDay && row.occurrence === firstOccurrence && row.incident_status === "MISSING" && !reconcile;
        if (firstMiss && laneFor(selected, row).mode !== "RESEND_INJECTED") {
          return { occurrence: row.occurrence, status: "C341_FIRST_DAY_EMAIL_REQUIRED", attempted: 0 };
        }
        const fence = firstMiss ? firstGuardFor(await readC341AuthorityState(env, purpose, configured))
          : guardFor(reconcile ? "reconcile" : "notice", row.occurrence);
        const claim = c341 && fence && !reconcile ? {
          predicate: fence.predicate + ` AND NOT EXISTS (SELECT 1 FROM ${INCIDENTS}
            WHERE assignment_identity = ? AND occurrence = ? AND status = 'LATE_COMPLETED')`,
          args: [...fence.args, assignmentIdentity, row.occurrence],
        } : fence;
        return await dispatchRow(db, selected, assignmentIdentity, row, now, reconcile, claim,
          () => guardFor("reconcile", row.occurrence),
          firstMiss ? async settle => firstGuardFor(await readC341AuthorityState(env, purpose, configured), settle) : null);
      }
      catch (error) { return { occurrence: row.occurrence, incident: row.incident_status, status: "DISPATCH_FAILED", error: String(error?.message || error) }; }
    };
    const dispatched = [];
    for (const row of due) dispatched.push(await attempt(row, false));
    const reconciled = [];
    for (const row of ambiguous) reconciled.push(await attempt(row, true));
    // Owed work is counted across the whole backlog, not just this batch, because a starved row
    // is exactly the one that never appears in a batch and so would never be reported.
    const owed = await db.prepare(
      `SELECT COUNT(*) AS n FROM ${OUTBOX} AS outbox JOIN ${INCIDENTS} AS incidents ` +
      "ON incidents.assignment_identity = outbox.assignment_identity AND incidents.occurrence = outbox.occurrence " +
      "WHERE outbox.assignment_identity = ? AND outbox.status != 'sent'"
    ).bind(assignmentIdentity).first();
    return { ok: true, channel: selected.channel, preference: selected.preference, resolutions, dispatched, reconciled, owed: Number(owed?.n || 0), contract: scopedMonitoringContract(env) };
  } catch { return { ok: false, error: "scoped_notice_dispatch_failed" }; }
}

export const catalogControlScopedNoticeInternals = Object.freeze({ ALERT_KIND, DISPATCH_BATCH_SIZE, noticeFingerprint, recoveryFingerprint, recoveryMessage });
