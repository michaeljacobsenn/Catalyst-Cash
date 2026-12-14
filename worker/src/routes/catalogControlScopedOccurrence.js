import { isAuthorized, jsonResponse, readRequestPayload } from "./catalogControlSchema.js";
import { c341GenesisInventoryBinding, c341WorkerPurpose, c341WriteGuard, c341FirstDayNoticeGuard, readC341AuthorityState } from "./catalogControlK1PilotPurpose.js";
import { a6PilotScopeNameForRecords } from "../../../shared/a6PilotScopes.js";

import { validCurrentScopedInventoryBinding, sameScopedInventoryBinding } from "../../../shared/a6ScopedInventoryBinding.js";

const HASH = /^[a-f0-9]{64}$/;
const TOKEN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/;
const OCCURRENCE = /^daily:\d{4}-\d\d-\d\d$/;
const CIVIL_DATE = /^\d{4}-\d\d-\d\d$/;
import { c341IsolatedWorkerContext } from "./catalogControlC341PilotContext.js";
import { C341_PILOT_SQL_CLOCK, c341MonitorWindow, c341PilotTickStatement, c341ReportAssignments, readC341PilotTick } from "./catalogControlC341PilotMonitor.js";

const REPORT_PATH = "/api/admin/catalog-control/scoped-occurrence-report";
const STATUS_PATH = "/api/admin/catalog-control/scoped-occurrence-status";
function plain(value) { return Boolean(value) && typeof value === "object" && !Array.isArray(value); }
function exact(value, keys) { return plain(value) && Object.keys(value).sort().join("|") === [...keys].sort().join("|"); }
// Authenticated reporter association only: these fields do not grant execution authority.
function validAuthorityEvidence(evidence, input) {
  const hashes = ["admissionCanonicalHash", "executionCanonicalHash", "executionBytesHash"];
  if (!exact(evidence, [...hashes, "occurrence", "claimToken", "owner", "ownerEpoch", "selectionHash", "authorityEpoch", "cohortHash", "attemptId"])
    || hashes.some(key => typeof evidence[key] !== "string" || !HASH.test(evidence[key]))
    || typeof evidence.claimToken !== "string" || !TOKEN.test(evidence.claimToken)
    || !Number.isSafeInteger(evidence.ownerEpoch) || evidence.ownerEpoch < 1
    || evidence.occurrence !== input.occurrence || evidence.owner !== input.owner
    || evidence.selectionHash !== input.selectionHash || evidence.authorityEpoch !== input.authority?.epoch
    || evidence.cohortHash !== input.authority?.cohortHash) return false;
  return evidence.attemptId === null ? input.capture?.status === "unavailable" && input.compilation?.status === "unavailable"
    : typeof evidence.attemptId === "string" && TOKEN.test(evidence.attemptId);
}
function occurrenceAt(value) { return typeof value === "string" && OCCURRENCE.test(value); }
function civilDate(now) { const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now), fields = Object.fromEntries(parts.map((part) => [part.type, part.value])); return { date: `${fields.year}-${fields.month}-${fields.day}`, hour: Number(fields.hour), minute: Number(fields.minute) }; }
function dates(start, end) { const value = new Date(`${start}T12:00:00.000Z`), until = new Date(`${end}T12:00:00.000Z`), result = []; while (value <= until) { result.push(value.toISOString().slice(0, 10)); value.setUTCDate(value.getUTCDate() + 1); } return result; }
export function validateScopedStandingConfiguration(raw, purpose) {
  if (!raw || raw.length > 32 * 1024) return null;
  try {
    const value = JSON.parse(raw), windowMs = Date.parse(`${value.windowEnd}T12:00:00.000Z`) - Date.parse(`${value.windowStart}T12:00:00.000Z`);
    const current = value.denominator === 341;
    const committedGenesis = current && value.inventoryBinding && Object.hasOwn(value.inventoryBinding, "genesisPolicyHash");
    if (current && !(committedGenesis ? c341GenesisInventoryBinding(value, purpose)
      : validCurrentScopedInventoryBinding(value.inventoryBinding, { ...value,
        authorityHash: value.inventoryBinding?.authorityHash, manifestDigest: value.inventoryBinding?.manifestDigest,
        appSnapshotCommit: value.inventoryBinding?.appSnapshotCommit }))) return null;
    if (!exact(value, ["assignmentIdentity", "authorityId", "authorityEpoch", "cohort", "cohortHash", "denominator", "owner", "selectionHash", "timeZone", "windowEnd", "windowStart", ...(current ? ["inventoryBinding"] : [])]) || !HASH.test(value.assignmentIdentity) || !TOKEN.test(value.authorityId) || !Number.isSafeInteger(value.authorityEpoch) || value.authorityEpoch < 1 || !TOKEN.test(value.owner) || !HASH.test(value.selectionHash) || !HASH.test(value.cohortHash) || value.timeZone !== "America/New_York" || (current ? value.denominator !== 341 : value.denominator !== 339) || !CIVIL_DATE.test(value.windowStart) || !CIVIL_DATE.test(value.windowEnd) || !Number.isFinite(windowMs) || windowMs < 0 || windowMs > 31 * 86_400_000 || !Array.isArray(value.cohort) || value.cohort.some((id) => !TOKEN.test(id)) || a6PilotScopeNameForRecords(value.cohort) === null) return null;
    return value;
  } catch { return null; }
}
function configured(env) {
  const raw = String(env?.CATALOG_CONTROL_SCOPED_STANDING_CONFIG || "").trim();
  const reportToken = String(env?.CATALOG_CONTROL_SCOPED_REPORT_TOKEN || "").trim();
  if (reportToken.length < 43 || reportToken.length > 512) return null;
  const config = validateScopedStandingConfiguration(raw, c341WorkerPurpose(env));
  return config ? { config, reportToken } : null;
}
const reportStages = ["liveness", "capture", "compilation", "delivery"];
const reportState = report => reportStages.every(key => report[key].status === "completed") ? "COMPLETED" : "INCOMPLETE";

export function normalizeScopedOccurrenceReport(input, standing) {
  const fields = reportStages;
  const current = standing.denominator === 341;
  const hasEvidence = Object.hasOwn(input ?? {}, "authorityEvidence");
  if (current && (!hasEvidence || !validCurrentScopedInventoryBinding(input?.inventoryBinding, { ...standing,
    authorityHash: standing.inventoryBinding?.authorityHash, manifestDigest: standing.inventoryBinding?.manifestDigest,
    appSnapshotCommit: standing.inventoryBinding?.appSnapshotCommit })
    || !sameScopedInventoryBinding(input.inventoryBinding, standing.inventoryBinding)
    || input.authorityEvidence?.admissionCanonicalHash !== input.inventoryBinding.authorityHash
    || input.authorityEvidence?.executionCanonicalHash !== input.inventoryBinding.authorityHash)) return { ok: false, error: "invalid_scoped_inventory_binding" };
  if (hasEvidence && !validAuthorityEvidence(input.authorityEvidence, input)) return { ok: false, error: "invalid_scoped_authority_evidence" };
  if (!exact(input, ["assignmentIdentity", "authority", "cohort", "denominator", "liveness", "capture", "compilation", "delivery", "occurrence", "outcomes", "owner", "selectionHash", "status", ...(hasEvidence ? ["authorityEvidence"] : []), ...(current ? ["inventoryBinding"] : [])]) || input.status !== "SCOPED" || !HASH.test(input.assignmentIdentity) || input.assignmentIdentity !== standing.assignmentIdentity || !occurrenceAt(input.occurrence) || input.owner !== standing.owner || input.selectionHash !== standing.selectionHash || input.denominator !== standing.denominator || !exact(input.authority, ["cohortHash", "epoch", "id"]) || input.authority.id !== standing.authorityId || input.authority.epoch !== standing.authorityEpoch || input.authority.cohortHash !== standing.cohortHash || !Array.isArray(input.cohort) || input.cohort.length !== standing.cohort.length || new Set(input.cohort).size !== standing.cohort.length || input.cohort.some((id) => !TOKEN.test(id)) || [...input.cohort].sort().join("|") !== [...standing.cohort].sort().join("|")) return { ok: false, error: "invalid_scoped_occurrence_identity" };
  if (input.occurrence.slice(6) < standing.windowStart || input.occurrence.slice(6) > standing.windowEnd) return { ok: false, error: "scoped_occurrence_outside_window" };
  for (const field of fields) if (!exact(input[field], ["status"]) || !["completed", "failed", "unavailable"].includes(input[field].status)) return { ok: false, error: "invalid_scoped_occurrence_status" };
  if (!Array.isArray(input.outcomes) || input.outcomes.length !== standing.cohort.length || input.outcomes.some((item) => !exact(item, ["evidenceHash", "reasons", "recordId", "status"]) || !TOKEN.test(item.recordId) || !["eligible", "debt"].includes(item.status) || !HASH.test(item.evidenceHash) || !Array.isArray(item.reasons) || item.reasons.some((reason) => !TOKEN.test(reason))) || new Set(input.outcomes.map((item) => item.recordId)).size !== standing.cohort.length || [...input.outcomes.map((item) => item.recordId)].sort().join("|") !== [...standing.cohort].sort().join("|")) return { ok: false, error: "invalid_scoped_occurrence_outcomes" };
  return { ok: true, value: structuredClone(input) };
}
// Two different events, and now two different messages. They used to share one text that said
// INCOMPLETE for both, which was wrong for a MISSING occurrence — nothing was incomplete, the
// run never happened — and it also left the notice dispatcher unable to tell, once an incident
// had flipped to LATE_COMPLETED, which class it had originally been. That matters because the
// two classes are delivered by different owners: the Mac emails an INCOMPLETE it can see, and
// only the Worker can report a MISSING the Mac was not present for.
function message(occurrence) { return `SCOPED OCCURRENCE INCOMPLETE: ${occurrence}. Local capture ran but did not complete every lane, as of 09:30 America/New_York.`; }
function missingMessage(occurrence, firstDay = false) {
  const repair = firstDay ? " Check the signed Worker authority and Window Zero capture status. Reconcile any open claim before the authorized same-day wake." : "";
  return `SCOPED OCCURRENCE MISSING: ${occurrence}. No local capture was reported at all by 09:30 America/New_York.` + repair;
}
export function scopedOccurrenceOriginOfMessage(text) { return String(text || "").startsWith("SCOPED OCCURRENCE MISSING:") ? "MISSING" : "INCOMPLETE"; }
async function batch(db, statements) { if (typeof db?.batch !== "function") throw new Error("scoped_occurrence_atomic_batch_unavailable"); return db.batch(statements); }
function historicalStanding(config, authority) {
  return { ...config, assignmentIdentity: authority.assignmentIdentity,
    authorityId: authority.authorityId, authorityEpoch: authority.epoch,
    inventoryBinding: { recordInventory: config.inventoryBinding.recordInventory,
      manifestDigest: config.inventoryBinding.manifestDigest, appSnapshotCommit: config.inventoryBinding.appSnapshotCommit,
      selectionHash: config.inventoryBinding.selectionHash, cohortHash: config.inventoryBinding.cohortHash,
      authorityId: authority.authorityId, authorityEpoch: authority.epoch, authorityHash: authority.authorityHash } };
}
async function observeMissing(db, standing, occurrence, now, guard = null, firstDay = false, tick = null) {
  const window = tick && c341MonitorWindow(tick.cron, tick.scheduledAt);
  if (tick && (!window || window.occurrence !== occurrence)) throw new Error("c341_isolated_tick_outside_window");
  const deadlineFence = tick ? " AND " + C341_PILOT_SQL_CLOCK + " >= ? AND " + C341_PILOT_SQL_CLOCK + " < ?" : "";
  const fence = (guard ? " AND (" + guard.predicate + ")" : "") + deadlineFence;
  const args = [...(guard?.args ?? []), ...(tick ? [tick.scheduledAt, window.cutoff] : [])];
  const id = standing.assignmentIdentity;
  const deadline = tick ? " AND received_at < ?" : "";
  const reportArgs = [id, occurrence, ...(tick ? [tick.scheduledAt] : [])];
  const report = await db.prepare("SELECT status FROM catalog_control_scoped_occurrence_reports WHERE assignment_identity = ? AND occurrence = ?" + deadline)
    .bind(...reportArgs).first();
  const tickStatements = tick ? [c341PilotTickStatement(db, tick, guard)] : [];
  if (report?.status === "COMPLETED") {
    if (tick) await batch(db, tickStatements);
    return { occurrence, missing: false, inserted: false };
  }
  const result = await batch(db, [
    db.prepare("INSERT OR IGNORE INTO catalog_control_scoped_occurrence_incidents (assignment_identity, occurrence, status, first_observed_at, last_observed_at) SELECT ?, ?, 'MISSING', ?, ? WHERE NOT EXISTS (SELECT 1 FROM catalog_control_scoped_occurrence_reports WHERE assignment_identity = ? AND occurrence = ? AND status = 'COMPLETED'" + deadline + ")" + fence).bind(id, occurrence, now, now, ...reportArgs, ...args),
    db.prepare("INSERT OR IGNORE INTO catalog_control_scoped_occurrence_outbox (assignment_identity, occurrence, message, created_at) SELECT assignment_identity, occurrence, ?, ? FROM catalog_control_scoped_occurrence_incidents WHERE assignment_identity = ? AND occurrence = ?" + fence).bind(missingMessage(occurrence, firstDay), now, id, occurrence, ...args),
    ...tickStatements,
  ]);
  return { occurrence, missing: true, inserted: Number(result?.[0]?.meta?.changes || 0) > 0 };
}
export async function monitorScopedOccurrences(env, { now = new Date(), cron = null } = {}) {
  const setup = configured(env); if (!setup || !env?.DB || !Number.isFinite(now.getTime())) return { ok: false, error: "scoped_occurrence_monitor_not_configured" };
  const purpose = c341WorkerPurpose(env);
  if (purpose !== null) {
    const tick = civilDate(now);
    const occurrence = "daily:" + tick.date;
    if (!purpose || tick.hour !== 9 || tick.minute !== 30
      || tick.date < setup.config.windowStart || tick.date > setup.config.windowEnd) {
      return { ok: true, checked: false, reason: "c341_occurrence_monitor_held" };
    }
    const firstDay = setup.config.inventoryBinding?.genesisPolicyHash != null && tick.date === purpose.days[0].date;
    const guardFor = state => firstDay
      ? c341FirstDayNoticeGuard(purpose, setup.config, state, { occurrence, scheduledAt: now.toISOString() })
      : state?.current && c341WriteGuard(purpose, "observe",
        { ...state.current, assignmentIdentity: setup.config.assignmentIdentity, occurrence });
    const state = await readC341AuthorityState(env, purpose, setup.config);
    const guard = guardFor(state);
    if (!guard) return { ok: true, checked: false, reason: "c341_occurrence_monitor_held" };
    try {
      const isolated = c341IsolatedWorkerContext(env);
      const tickFor = state => isolated && ({ targetDigest: isolated.target.targetDigest,
        purposeCoreId: purpose.purposeCoreId, standingAssignmentIdentity: setup.config.assignmentIdentity, occurrence,
        reportAssignmentIdentity: state.current?.assignmentIdentity ?? null,
        versionId: isolated.runtimeVersion.id, cron, scheduledAt: now.toISOString(),
        authorityId: state.current?.authorityId ?? null, epoch: state.current?.epoch ?? null });
      let expectedTick = tickFor(state);
      let observation = await observeMissing(env.DB, setup.config, occurrence, new Date().toISOString(), guard, firstDay, expectedTick);
      if (firstDay && state.genesisAbsent && observation.missing && !observation.inserted) {
        const current = await readC341AuthorityState(env, purpose, setup.config);
        const activeGuard = current?.current && guardFor(current);
        if (activeGuard) {
          expectedTick = tickFor(current);
          observation = await observeMissing(env.DB, setup.config, occurrence, new Date().toISOString(), activeGuard, true, expectedTick);
        }
      }
      if (isolated) {
        const saved = await readC341PilotTick(env.DB, expectedTick);
        if (!saved || Object.entries(expectedTick).some(([key, value]) =>
          key === "reportAssignmentIdentity" && saved.reportStatus === null ? saved[key] !== null : saved[key] !== value)) {
          return { ok: false, error: "c341_isolated_tick_not_recorded" };
        }
      }
      return { ok: true, checked: true, observations: [observation] };
    } catch {
      return { ok: false, error: "scoped_occurrence_atomic_persistence_failed" };
    }
  }
  const local = civilDate(now); let lastDate = local.date;
  if (local.hour < 9 || local.hour === 9 && local.minute < 30) { const day = new Date(`${lastDate}T12:00:00.000Z`); day.setUTCDate(day.getUTCDate() - 1); lastDate = day.toISOString().slice(0, 10); }
  if (lastDate < setup.config.windowStart) return { ok: true, checked: false, reason: "not_due" };
  try { return { ok: true, checked: true, observations: await Promise.all(dates(setup.config.windowStart, lastDate < setup.config.windowEnd ? lastDate : setup.config.windowEnd).map((date) => observeMissing(env.DB, setup.config, `daily:${date}`, now.toISOString()))) }; } catch { return { ok: false, error: "scoped_occurrence_atomic_persistence_failed" }; }
}
async function persistReport(db, parsed, now, guard = null, standingAssignment = parsed.value.assignmentIdentity, isolated = false) {
  const fence = guard ? " AND (" + guard.predicate + ")" : "";
  const args = guard?.args ?? [];
  const row = isolated ? "SELECT ?, ?, ?, ?, ?, ?, ?, ?, " + C341_PILOT_SQL_CLOCK + " WHERE (" + guard.predicate + ")"
    : guard ? "SELECT ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE (" + guard.predicate + ")"
      : "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)";
  const value = parsed.value, state = reportState(value), payload = JSON.stringify(value), prior = await db.prepare("SELECT status, payload_json FROM catalog_control_scoped_occurrence_reports WHERE assignment_identity = ? AND occurrence = ?").bind(standingAssignment, value.occurrence).first();
  if (prior?.status === "COMPLETED" && prior.payload_json !== payload) return { ok: false, error: "scoped_occurrence_completed_conflict", status: 409 };
  try {
    await batch(db, [
      db.prepare("INSERT INTO catalog_control_scoped_occurrence_reports (assignment_identity, occurrence, authority_id, authority_epoch, selection_hash, cohort_hash, status, payload_json, received_at) " + row + " ON CONFLICT(assignment_identity, occurrence) DO UPDATE SET status = CASE WHEN catalog_control_scoped_occurrence_reports.status = 'COMPLETED' THEN 'COMPLETED' ELSE excluded.status END, payload_json = CASE WHEN catalog_control_scoped_occurrence_reports.status = 'COMPLETED' THEN catalog_control_scoped_occurrence_reports.payload_json ELSE excluded.payload_json END, received_at = CASE WHEN catalog_control_scoped_occurrence_reports.status = 'COMPLETED' THEN catalog_control_scoped_occurrence_reports.received_at ELSE excluded.received_at END"
        + (guard ? " WHERE catalog_control_scoped_occurrence_reports.authority_id = excluded.authority_id AND catalog_control_scoped_occurrence_reports.authority_epoch = excluded.authority_epoch" : ""))
        .bind(standingAssignment, value.occurrence, value.authority.id, value.authority.epoch, value.selectionHash, value.authority.cohortHash, state, payload, ...(isolated ? [] : [now]), ...args),
      db.prepare("INSERT OR IGNORE INTO catalog_control_scoped_occurrence_incidents (assignment_identity, occurrence, status, first_observed_at, last_observed_at) SELECT ?, ?, 'INCOMPLETE', ?, ? WHERE ? = 'INCOMPLETE' AND EXISTS (SELECT 1 FROM catalog_control_scoped_occurrence_reports WHERE assignment_identity = ? AND occurrence = ? AND payload_json = ?)" + fence).bind(standingAssignment, value.occurrence, now, now, state, standingAssignment, value.occurrence, payload, ...args),
      db.prepare("UPDATE catalog_control_scoped_occurrence_incidents SET status = CASE WHEN ? = 'COMPLETED' THEN 'LATE_COMPLETED' ELSE 'INCOMPLETE' END, last_observed_at = ? WHERE assignment_identity = ? AND occurrence = ? AND EXISTS (SELECT 1 FROM catalog_control_scoped_occurrence_reports WHERE assignment_identity = ? AND occurrence = ? AND payload_json = ?)" + fence).bind(state, now, standingAssignment, value.occurrence, standingAssignment, value.occurrence, payload, ...args),
      db.prepare("INSERT OR IGNORE INTO catalog_control_scoped_occurrence_outbox (assignment_identity, occurrence, message, created_at) SELECT assignment_identity, occurrence, ?, ? FROM catalog_control_scoped_occurrence_incidents WHERE assignment_identity = ? AND occurrence = ? AND EXISTS (SELECT 1 FROM catalog_control_scoped_occurrence_reports WHERE assignment_identity = ? AND occurrence = ? AND payload_json = ?)" + fence).bind(message(value.occurrence), now, standingAssignment, value.occurrence, standingAssignment, value.occurrence, payload, ...args),
    ]);
  } catch { return { ok: false, error: "scoped_occurrence_persistence_failed", status: 503 }; }
  const stored = await db.prepare("SELECT status, payload_json FROM catalog_control_scoped_occurrence_reports WHERE assignment_identity = ? AND occurrence = ?").bind(standingAssignment, value.occurrence).first();
  if (stored?.status === "COMPLETED" && stored.payload_json !== payload) return { ok: false, error: "scoped_occurrence_completed_conflict", status: 409 };
  if (guard && stored?.payload_json !== payload) return { ok: false, status: 409, error: "c341_scoped_report_held" };
  return { ok: true, state: stored?.status || state };
}
export async function handleCatalogControlScopedOccurrenceRoute({ request, url, env }) {
  const isReport = url.pathname === REPORT_PATH, isStatus = url.pathname === STATUS_PATH; if (!isReport && !isStatus) return null;
  const isolated = c341IsolatedWorkerContext(env);
  const evidence = isStatus && url.searchParams.has("evidence");
  if (evidence && (!isolated || url.searchParams.get("evidence") !== "c341-tick-v1" || url.searchParams.size !== 2
    || url.searchParams.getAll("occurrence").length !== 1)) return jsonResponse({ error: "scoped_occurrence_evidence_refused" }, 400);
  const setup = configured(env); if (!setup || !env?.DB) return jsonResponse({ error: "scoped_occurrence_not_configured" }, 503);
  const token = evidence ? env.CATALOG_CONTROL_STATUS_TOKEN : setup.reportToken;
  if (!token || (evidence && (typeof token !== "string" || token.length < 43 || token === setup.reportToken))
    || !isAuthorized(request, token)) return jsonResponse({ error: "unauthorized" }, 401);
  const purpose = c341WorkerPurpose(env);
  if (purpose === false || (purpose && purpose.assignmentIdentity !== setup.config.assignmentIdentity)) {
    return jsonResponse({ error: "c341_scoped_occurrence_held" }, 503);
  }
  const authorityState = purpose ? await readC341AuthorityState(env, purpose, setup.config) : null;
  if (purpose && !authorityState) return jsonResponse({ error: "c341_scoped_occurrence_held" }, 503);
  if (isStatus) { if (request.method !== "GET") return jsonResponse({ error: "method_not_allowed" }, 405); const occurrence = new URL(url).searchParams.get("occurrence"); if (!occurrenceAt(occurrence)) return jsonResponse({ error: "invalid_occurrence" }, 400); const [report, incident, outbox, resolution] = await Promise.all([env.DB.prepare("SELECT occurrence, status, payload_json, received_at" + (purpose ? ", authority_id, authority_epoch, selection_hash, cohort_hash" : "")
    + " FROM catalog_control_scoped_occurrence_reports WHERE assignment_identity = ? AND occurrence = ?").bind(setup.config.assignmentIdentity, occurrence).first(), env.DB.prepare("SELECT occurrence, status, first_observed_at, last_observed_at FROM catalog_control_scoped_occurrence_incidents WHERE assignment_identity = ? AND occurrence = ?").bind(setup.config.assignmentIdentity, occurrence).first(), env.DB.prepare("SELECT occurrence, status, created_at FROM catalog_control_scoped_occurrence_outbox WHERE assignment_identity = ? AND occurrence = ?").bind(setup.config.assignmentIdentity, occurrence).first(), // Tolerant on purpose: a Worker that lands before migration 0037 reports resolution: null
  // rather than 500-ing the whole status read. Every other column here predates 0036, so this
  // endpoint keeps answering on any database from 0035 forward.
  env.DB.prepare("SELECT occurrence, notice_state, resolved_at, fingerprint, notified_at FROM catalog_control_scoped_occurrence_resolutions WHERE assignment_identity = ? AND occurrence = ?").bind(setup.config.assignmentIdentity, occurrence).first().catch(() => null)]);
    let assignmentEvidence;
    if (purpose && report) {
      try {
        const payload = JSON.parse(report.payload_json);
        const authority = authorityState.historical.get(payload.authority?.epoch);
        const day = purpose.days.find(candidate => "daily:" + candidate.date === occurrence);
        const acceptedAt = report.received_at;
        const saved = authority && normalizeScopedOccurrenceReport(payload, historicalStanding(setup.config, authority));
        if (!saved?.ok || saved.value.occurrence !== occurrence || report.occurrence !== occurrence
          || JSON.stringify(saved.value) !== report.payload_json || !day || report.status !== reportState(saved.value)
          || report.authority_id !== authority.authorityId || report.authority_epoch !== authority.epoch
          || report.selection_hash !== saved.value.selectionHash || report.cohort_hash !== saved.value.authority.cohortHash
          || !Number.isFinite(Date.parse(acceptedAt)) || new Date(acceptedAt).toISOString() !== acceptedAt
          || acceptedAt < day.from || acceptedAt >= day.until || acceptedAt < authority.validFrom || acceptedAt >= authority.validUntil) {
          return jsonResponse({ error: "c341_scoped_report_storage_mismatch" }, 503);
        }
        if (isolated) {
          assignmentEvidence = c341ReportAssignments(payload);
          if (!assignmentEvidence || assignmentEvidence.standingAssignmentIdentity !== setup.config.assignmentIdentity
            || assignmentEvidence.reportAssignmentIdentity !== authority.assignmentIdentity) {
            return jsonResponse({ error: "c341_scoped_report_storage_mismatch" }, 503);
          }
        }
      } catch { return jsonResponse({ error: "c341_scoped_report_storage_mismatch" }, 503); }
    }
    const readback = purpose && report
      ? { occurrence: report.occurrence, status: report.status, payload_json: report.payload_json, received_at: report.received_at,
        ...(isolated ? { assignmentEvidence } : {}) }
      : report || null;
    let tick;
    if (evidence) {
      try {
        tick = await readC341PilotTick(env.DB, { targetDigest: isolated.target.targetDigest,
          purposeCoreId: purpose.purposeCoreId, standingAssignmentIdentity: setup.config.assignmentIdentity, occurrence });
      } catch { return jsonResponse({ error: "scoped_occurrence_tick_storage_mismatch" }, 503); }
    }
    return jsonResponse({ occurrence, report: readback, incident: incident || null,
      outbox: purpose && outbox ? { status: outbox.status, created_at: outbox.created_at } : outbox || null,
      resolution: resolution || null, ...(evidence ? { tick } : {}) }, 200);
  }
  if (request.method !== "POST") return jsonResponse({ error: "method_not_allowed" }, 405);
  if (purpose && !authorityState.current) return jsonResponse({ error: "c341_scoped_report_held" }, 409);
  const body = await readRequestPayload(request);
  if (!body.ok) return jsonResponse({ error: body.error }, body.status);
  const parsed = normalizeScopedOccurrenceReport(body.value,
    purpose ? historicalStanding(setup.config, authorityState.current) : setup.config);
  if (!parsed.ok) return jsonResponse({ error: parsed.error }, 400);
  const guard = purpose ? c341WriteGuard(purpose, "report", { ...authorityState.current,
    assignmentIdentity: setup.config.assignmentIdentity, occurrence: parsed.value.occurrence }) : null;
  if (guard === false) return jsonResponse({ error: "c341_scoped_report_held" }, 409);
  const stored = await persistReport(env.DB, parsed, new Date().toISOString(), guard, setup.config.assignmentIdentity, Boolean(isolated));
  return stored.ok ? jsonResponse({ ok: true, occurrence: parsed.value.occurrence, status: stored.state }, 201)
    : jsonResponse({ error: stored.error }, stored.status);
}
export const catalogControlScopedOccurrenceInternals = Object.freeze({ REPORT_PATH, STATUS_PATH, configured, normalizeScopedOccurrenceReport });
