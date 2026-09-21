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
import { enqueueAlert, flushCatalogControlAlerts, loadAlertOutboxRow } from "./catalogControlAlerts.js";
import { catalogControlScopedOccurrenceInternals } from "./catalogControlScopedOccurrence.js";
import { createResendEmailTransport } from "../../../shared/catalogEmailNotice.js";

const OUTBOX = "catalog_control_scoped_occurrence_outbox";
const INCIDENTS = "catalog_control_scoped_occurrence_incidents";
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

function noticeFingerprint(occurrence) { return `scoped-occurrence:${occurrence}`; }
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

function recoveryMessage(occurrence, noticeState, resolvedAt) {
  return noticeState === "SUPERSEDED"
    ? `SCOPED OCCURRENCE MISSED THEN RECOVERED: ${occurrence}. No local capture existed at ${String(DEADLINE_HOUR).padStart(2, "0")}:${DEADLINE_MINUTE} America/New_York; a catch-up run completed it at ${resolvedAt}. This notice replaces the missed-run notice, which had not been delivered.`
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
      await enqueueAlert(db, fingerprint, ALERT_KIND, request.text, now);
      await flush(env, { now, fingerprint, fetchImpl });
      const row = await loadAlertOutboxRow(db, fingerprint);
      if (row?.status === "sent") return { kind: "ACCEPTED", providerId: fingerprint };
      if (!row) return { kind: "UNKNOWN" };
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
      return { kind: "NOT_ACCEPTED" };
    } catch { return { kind: "UNKNOWN" }; }
  };
  return Object.freeze({ mode: "ALERT_OUTBOX", channel: "alert", send: deliver, reconcile });
}

// The operator's choice, made explicit rather than assumed. `alert` is the default because
// its dispatcher is already live and it needs no new secret. `email` is the stated
// preference and becomes available by adding one Worker secret — no code change — and it
// carries only the MISSING class, because the Mac already emails everything it can see.
export function selectScopedNoticeTransport(env, { now, fetchImpl = globalThis.fetch, flush } = {}) {
  const alertLane = createAlertLaneTransport({ env, now, fetchImpl, ...(flush ? { flush } : {}) });
  const requested = String(env?.CATALOG_CONTROL_SCOPED_NOTICE_CHANNEL || DEFAULT_CHANNEL).trim().toLowerCase();
  const apiKey = String(env?.CATALOG_CONTROL_SCOPED_RESEND_API_KEY || "").trim();
  if (requested !== "email") {
    return { channel: "alert", missing: alertLane, incomplete: alertLane, preference: { requested: PREFERRED_CHANNEL, satisfied: false, reason: requested === DEFAULT_CHANNEL ? "channel_alert_selected" : "channel_not_recognized" } };
  }
  if (!apiKey || typeof fetchImpl !== "function") {
    return { channel: "alert", missing: alertLane, incomplete: alertLane, preference: { requested: PREFERRED_CHANNEL, satisfied: false, reason: apiKey ? "email_transport_unavailable" : "email_credential_absent" } };
  }
  const email = createResendEmailTransport({ fetch: fetchImpl, authorization: `Bearer ${apiKey}` });
  // INCOMPLETE stays on the alert lane even here: the Mac owns the email for an occurrence
  // it actually ran, so one occurrence can never produce two emails.
  return { channel: "email", missing: email, incomplete: alertLane, preference: { requested: PREFERRED_CHANNEL, satisfied: true, reason: "email_transport_configured" } };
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
async function resolveRecoveries(db, transports, assignmentIdentity, now, limit) {
  const pending = await rows(db,
    `SELECT incidents.occurrence AS occurrence, outbox.status AS outbox_status FROM ${INCIDENTS} AS incidents ` +
    `JOIN ${OUTBOX} AS outbox ON outbox.assignment_identity = incidents.assignment_identity AND outbox.occurrence = incidents.occurrence ` +
    `LEFT JOIN ${RESOLUTIONS} AS resolutions ON resolutions.assignment_identity = incidents.assignment_identity AND resolutions.occurrence = incidents.occurrence ` +
    `WHERE incidents.assignment_identity = ? AND incidents.status = 'LATE_COMPLETED' ` +
    `AND (resolutions.occurrence IS NULL OR resolutions.notified_at IS NULL) ORDER BY incidents.occurrence ASC LIMIT ?`,
    assignmentIdentity, limit);
  const resolved = [];
  for (const row of pending) {
    // A dispatch is in flight for this row; let it finish and resolve on the next tick
    // rather than racing its claim.
    if (row.outbox_status === "claimed") { resolved.push({ occurrence: row.occurrence, state: "DISPATCH_IN_FLIGHT" }); continue; }
    const noticeState = row.outbox_status === "sent" ? "FOLLOW_UP" : "SUPERSEDED";
    const fingerprint = recoveryFingerprint(row.occurrence);
    await db.prepare(
      `INSERT OR IGNORE INTO ${RESOLUTIONS} (assignment_identity, occurrence, incident_status, notice_state, resolved_at, fingerprint, notified_at) ` +
      "VALUES (?, ?, 'LATE_COMPLETED', ?, ?, ?, NULL)"
    ).bind(assignmentIdentity, row.occurrence, noticeState, now.toISOString(), fingerprint).run();
    // Re-read: a concurrent tick may have inserted first, and its notice_state is the one
    // that counts. The row is immutable once written, so this is the single decision.
    const resolution = await db.prepare(`SELECT notice_state, resolved_at, fingerprint, notified_at FROM ${RESOLUTIONS} WHERE assignment_identity = ? AND occurrence = ?`).bind(assignmentIdentity, row.occurrence).first();
    if (!resolution) { resolved.push({ occurrence: row.occurrence, state: "RESOLUTION_LOST" }); continue; }
    if (resolution.notified_at) { resolved.push({ occurrence: row.occurrence, state: resolution.notice_state, notified: true }); continue; }
    const result = await transports.incomplete.send({ fingerprint: resolution.fingerprint, text: recoveryMessage(row.occurrence, resolution.notice_state, resolution.resolved_at), recipient: null, sender: null, provider: null });
    if (result?.kind !== "ACCEPTED") { resolved.push({ occurrence: row.occurrence, state: resolution.notice_state, notified: false }); continue; }
    await db.prepare(`UPDATE ${RESOLUTIONS} SET notified_at = ? WHERE assignment_identity = ? AND occurrence = ? AND notified_at IS NULL`).bind(now.toISOString(), assignmentIdentity, row.occurrence).run();
    // Only a SUPERSEDED resolution closes the scoped row, and only from a state that is not
    // mid-claim: a FOLLOW_UP row is already `sent` and needs nothing. The compare-and-swap is
    // what keeps this safe against a dispatcher running at the same instant.
    let closed = false;
    if (resolution.notice_state === "SUPERSEDED") {
      const saved = await db.prepare(`UPDATE ${OUTBOX} SET status = 'sent', provider_id = ?, next_at = NULL WHERE assignment_identity = ? AND occurrence = ? AND status IN ('pending', 'retry', 'unknown', 'needs_attention')`).bind(resolution.fingerprint, assignmentIdentity, row.occurrence).run();
      closed = Number(saved?.meta?.changes || 0) === 1;
    }
    resolved.push({ occurrence: row.occurrence, state: resolution.notice_state, notified: true, closed });
  }
  return resolved;
}

async function dispatchRow(db, transports, assignmentIdentity, row, now, reconcile) {
  const transport = row.incident_status === "MISSING" ? transports.missing : transports.incomplete;
  const fingerprint = noticeFingerprint(row.occurrence);
  // The alert lane addresses a row by fingerprint; the email lane addresses it by the
  // recipient the row already carries. Passing both keeps one call shape for two transports
  // without either one inventing an address.
  const bound = Object.freeze({
    mode: transport.mode,
    send: (request) => transport.send({ ...request, fingerprint }),
    reconcile: (request) => transport.reconcile({ ...request, fingerprint }),
  });
  const result = await consumeScopedOccurrenceOutbox({ db, assignmentIdentity, occurrence: row.occurrence, transport: bound, now: now.toISOString(), reconcile });
  return { occurrence: row.occurrence, incident: row.incident_status, channel: transport.mode === "ALERT_OUTBOX" ? "alert" : "email", ...result };
}

export async function dispatchScopedOccurrenceNotices(env, { now = new Date(), transports = null, fetchImpl = globalThis.fetch, flush, limit = DISPATCH_BATCH_SIZE, standing = null } = {}) {
  const db = env?.DB;
  if (!db) return { ok: false, error: "scoped_notice_db_unavailable" };
  // The standing configuration is the same one the report route and the monitor validate;
  // reading it here rather than accepting a caller-supplied identity keeps the dispatcher
  // from ever addressing an assignment the Worker is not actually configured for.
  const assignmentIdentity = (standing || catalogControlScopedOccurrenceInternals.configured(env)?.config)?.assignmentIdentity;
  if (typeof assignmentIdentity !== "string" || !/^[a-f0-9]{64}$/.test(assignmentIdentity)) return { ok: false, error: "scoped_notice_not_configured" };
  if (!Number.isFinite(now.getTime())) return { ok: false, error: "scoped_notice_clock_unavailable" };
  const bounded = Number.isSafeInteger(limit) && limit > 0 && limit <= 50 ? limit : DISPATCH_BATCH_SIZE;
  const selected = transports || selectScopedNoticeTransport(env, { now, fetchImpl, flush });
  try {
    // Recoveries first, and deliberately so: an occurrence that recovered before its notice
    // went out should produce one combined notice, not a missed-run alert followed moments
    // later by a recovery alert for the same day.
    const resolutions = await resolveRecoveries(db, selected, assignmentIdentity, now, bounded);
    // A row the resolution path owns is never dispatched here as well: once an occurrence has
    // recovered, the notice that goes out is the recovery one, not the stale missed-run text.
    const select = (predicate, ...extra) => rows(db,
      `SELECT outbox.occurrence AS occurrence, outbox.status AS status, outbox.claimed_at AS claimed_at, incidents.status AS incident_status ` +
      `FROM ${OUTBOX} AS outbox JOIN ${INCIDENTS} AS incidents ON incidents.assignment_identity = outbox.assignment_identity AND incidents.occurrence = outbox.occurrence ` +
      `WHERE outbox.assignment_identity = ? AND incidents.status != 'LATE_COMPLETED' AND ${predicate} ORDER BY outbox.occurrence ASC LIMIT ?`,
      assignmentIdentity, ...extra, bounded);
    // Both sets are chosen before either is acted on, and they are disjoint by status. That
    // ordering is the point: a send that has only just returned UNKNOWN must not be
    // reconciled in the same tick that produced the ambiguity — the provider has had no
    // chance to settle, and an immediate reconcile would turn one ambiguous send into a
    // retry on every tick.
    const due = await select("outbox.status IN ('pending', 'retry') AND (outbox.next_at IS NULL OR outbox.next_at <= ?)", now.toISOString());
    // Ambiguity is resolved by asking the transport, never by sending again. An expired
    // claim belongs here too: it means a dispatcher died mid-send, so whether the message
    // went out is a question, not a retry.
    const ambiguous = await select("(outbox.status IN ('unknown', 'needs_attention') OR (outbox.status = 'claimed' AND outbox.claimed_at <= ?))", new Date(now.getTime() - 300_000).toISOString());
    const dispatched = [];
    for (const row of due) dispatched.push(await dispatchRow(db, selected, assignmentIdentity, row, now, false));
    const reconciled = [];
    for (const row of ambiguous) reconciled.push(await dispatchRow(db, selected, assignmentIdentity, row, now, true));
    return { ok: true, channel: selected.channel, preference: selected.preference, resolutions, dispatched, reconciled, contract: scopedMonitoringContract(env) };
  } catch { return { ok: false, error: "scoped_notice_dispatch_failed" }; }
}

export const catalogControlScopedNoticeInternals = Object.freeze({ ALERT_KIND, DISPATCH_BATCH_SIZE, noticeFingerprint, recoveryFingerprint, recoveryMessage });
