// /api/admin/catalog-control/capture-liveness — scoped capture liveness for the approved
// two-card pilot (see shared/a6ScopedCaptureLiveness.js for what is attested and what is verified).
//
// Its own bearer token (CATALOG_CONTROL_CAPTURE_LIVENESS_TOKEN), separated from every other
// catalog-control and admin credential. A report is verified against the configured issuance
// policy before it is stored, stored append-only, and verified again at every use. Ordering:
// an attempt id is written once (an identical retry is a duplicate, a different payload a
// conflict), and a report is refused unless it completes after the latest stored report for the
// same scope and policy — so an older success cannot be replayed over a later failure. The latest
// report decides readiness; a later FAILED report withdraws it until a later success.
//
// Nothing here touches full-controller liveness, the monitor, /health, the dead-man alert or
// publication: only the A6 issue and supersede checks read `scopedCaptureLivenessReady`.
import {
  scopedCaptureLivenessAllowed,
  ScopedCaptureLivenessError,
  validateScopedCaptureLivenessReport,
  verifyScopedCaptureLiveness,
} from "../../../shared/a6ScopedCaptureLiveness.js";
import { a6IssuancePolicyHash, validateA6IssuancePolicy } from "../../../shared/a6BoundedPilotAuthority.js";
import { areAuthorityTokensSeparated } from "./catalogControlA6Authority.js";
import { isAuthorized, jsonResponse, parseBoundedHours, readRequestPayload } from "./catalogControlSchema.js";

import { c341WorkerPurpose, c341WriteGuard, readC341AuthorityState } from "./catalogControlK1PilotPurpose.js";
import { catalogControlScopedOccurrenceInternals } from "./catalogControlScopedOccurrence.js";
import { c341IsolatedWorkerContext } from "./catalogControlC341PilotContext.js";

const LIVENESS_PATH = "/api/admin/catalog-control/capture-liveness";
const TABLE = "catalog_control_capture_liveness";
const MAX_BODY_BYTES = 64 * 1024;
const ATTEMPT_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/u;

function configuredPolicy(env) {
  const encoded = String(env?.CATALOG_A6_ISSUANCE_POLICY_JSON || "").trim();
  if (!encoded || new TextEncoder().encode(encoded).length > 64 * 1024) return null;
  try { return validateA6IssuancePolicy(JSON.parse(encoded)); } catch { return null; }
}

function livenessToken(env) {
  const token = String(env?.CATALOG_CONTROL_CAPTURE_LIVENESS_TOKEN || "").trim();
  // Separated from every authority/admin token, and from the two other scoped-pilot credentials.
  const others = [env?.CATALOG_CONTROL_SCOPED_REPORT_TOKEN, env?.CATALOG_A6_COMPILER_DELIVERY_TOKEN].map((value) => String(value || "").trim());
  return /^[^\s]{43,512}$/.test(token) && areAuthorityTokensSeparated(env, token, "CATALOG_CONTROL_CAPTURE_LIVENESS_TOKEN")
    && others.every((other) => !other || other !== token) ? token : null;
}

async function sha256Hex(text) {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function codeOf(error) {
  return error instanceof ScopedCaptureLivenessError ? error.code : "a6_capture_liveness_invalid";
}

/** The latest report for the configured policy, verified now. Never throws. */
export async function scopedCaptureLivenessReady(env, policy, now = new Date(), { exactRow = false } = {}) {
  try {
    if (!env?.DB || !scopedCaptureLivenessAllowed(policy)) return { ready: false, reason: "a6_capture_liveness_scope_not_approved" };
    const policyHash = await a6IssuancePolicyHash(policy);
    const fields = "attempt_id, outcome, completed_at, payload_json"
      + (exactRow ? ", received_at, release_binding_hash, payload_sha256" : "");
    const latest = await env.DB.prepare(
      `SELECT ${fields} FROM ${TABLE} WHERE scope = ? AND policy_hash = ? ` +
      "ORDER BY completed_at DESC, received_at DESC LIMIT 1",
    ).bind(policy.scope, policyHash).first();
    if (!latest) return { ready: false, reason: "a6_capture_liveness_missing" };
    // The same staleness bound full-controller liveness uses (CATALOG_CONTROL_STALE_HOURS, default 27 h).
    const maxAgeMs = parseBoundedHours(env.CATALOG_CONTROL_STALE_HOURS, 27) * 60 * 60_000;
    const verified = await verifyScopedCaptureLiveness(JSON.parse(latest.payload_json), { policy, now, maxAgeMs });
    if (!exactRow) return { ready: true, reason: null, attemptId: verified.attemptId, completedAt: verified.completedAt };
    if (latest.attempt_id !== verified.attemptId || latest.completed_at !== verified.completedAt || latest.outcome !== "SUCCEEDED"
      || latest.release_binding_hash !== policy.releaseBindingHash || await sha256Hex(latest.payload_json) !== latest.payload_sha256)
      return { ready: false, reason: "a6_capture_liveness_storage_mismatch" };
    return { ready: true, attemptId: verified.attemptId, scope: policy.scope, policyHash, outcome: latest.outcome,
      releaseBindingHash: latest.release_binding_hash, completedAt: verified.completedAt, receivedAt: latest.received_at,
      payloadSha256: latest.payload_sha256, payloadJson: latest.payload_json,
      freshUntil: new Date(Date.parse(verified.completedAt) + maxAgeMs).toISOString() };
  } catch (error) {
    return { ready: false, reason: codeOf(error) };
  }
}

// The reporter can reconcile a lost response without mutating D1 or reading
// any report body. One lookup is bound to the configured policy and attempt.
async function readCaptureLivenessReceipt(url, env, policy, now) {
  const [query] = url.searchParams;
  if (url.searchParams.size !== 1 || query?.[0] !== "attemptId" || !ATTEMPT_ID.test(query[1])) {
    return jsonResponse({ error: "a6_capture_liveness_attempt_invalid" }, 400);
  }
  const attemptId = query[1];
  const policyHash = await a6IssuancePolicyHash(policy);
  const row = await env.DB.prepare(
    `SELECT report.outcome, report.completed_at, report.payload_sha256, report.payload_json, NOT EXISTS (` +
    `SELECT 1 FROM ${TABLE} AS newer WHERE newer.scope = report.scope AND newer.policy_hash = report.policy_hash ` +
    `AND newer.completed_at > report.completed_at) AS latest FROM ${TABLE} AS report ` +
    "WHERE report.attempt_id = ? AND report.scope = ? AND report.policy_hash = ? AND report.release_binding_hash = ?",
  ).bind(attemptId, policy.scope, policyHash, policy.releaseBindingHash).first();
  if (!row) return jsonResponse({ error: "a6_capture_liveness_missing" }, 404);
  const report = JSON.parse(row.payload_json);
  if (report.attemptId !== attemptId || report.outcome !== row.outcome || report.completedAt !== row.completed_at
    || await sha256Hex(row.payload_json) !== row.payload_sha256) {
    return jsonResponse({ error: "a6_capture_liveness_storage_mismatch" }, 503);
  }
  const maxAgeMs = parseBoundedHours(env.CATALOG_CONTROL_STALE_HOURS, 27) * 60 * 60_000;
  let usable = false;
  try {
    await verifyScopedCaptureLiveness(report, { policy, now, maxAgeMs });
    usable = Number(row.latest) === 1;
  } catch (error) {
    // An exact retained receipt is useful for recovery even if it is stale
    // or failed. Its usable flag can never justify issuing authority.
    if (!["a6_capture_liveness_stale", "a6_capture_liveness_latest_attempt_failed"].includes(codeOf(error))) {
      return jsonResponse({ error: "a6_capture_liveness_storage_mismatch" }, 503);
    }
  }
  return jsonResponse({ attemptId, policyHash, completedAt: report.completedAt, outcome: report.outcome,
    payloadSha256: row.payload_sha256, usable });
}

export async function handleCatalogControlCaptureLivenessRoute({ request, url, env, workerLog = null }) {
  if (url.pathname !== LIVENESS_PATH) return null;
  if (request.method !== "POST" && request.method !== "GET") return jsonResponse({ error: "method_not_allowed" }, 405);
  const token = livenessToken(env);
  const policy = configuredPolicy(env);
  if (!token || !env?.DB || !policy || !scopedCaptureLivenessAllowed(policy)) {
    return jsonResponse({ error: "a6_capture_liveness_not_configured" }, 503);
  }
  if (!isAuthorized(request, token)) return jsonResponse({ error: "unauthorized" }, 401);
  if (request.method === "GET") {
    try { return await readCaptureLivenessReceipt(url, env, policy, new Date()); }
    catch { return jsonResponse({ error: "a6_capture_liveness_unavailable" }, 503); }
  }
  const payload = await readRequestPayload(request, { maxBytes: MAX_BODY_BYTES, tooLargeError: "a6_capture_liveness_too_large" });
  if (!payload.ok) return jsonResponse({ error: payload.error }, payload.status || 400);
  const report = payload.value;
  const now = new Date();
  try {
    validateScopedCaptureLivenessReport(report);
    if (report.outcome === "SUCCEEDED") {
      await verifyScopedCaptureLiveness(report, { policy, now });
    } else {
      // A failure only withdraws readiness, so the reporter's word suffices — but only for this
      // exact policy, and only when it is recent and not from the future.
      try { await verifyScopedCaptureLiveness(report, { policy, now }); }
      catch (error) { if (codeOf(error) !== "a6_capture_liveness_latest_attempt_failed") throw error; }
    }
  } catch (error) {
    return jsonResponse({ error: codeOf(error) }, 422);
  }
  const purpose = c341WorkerPurpose(env);
  const standing = purpose ? catalogControlScopedOccurrenceInternals.configured(env)?.config : null;
  const authority = purpose ? await readC341AuthorityState(env, purpose, standing) : null;
  const isolated = c341IsolatedWorkerContext(env);
  const daily = isolated && purpose && now.toISOString() >= purpose.bootstrapUntil;
  const subject = { ...authority?.current, assignmentIdentity: standing?.assignmentIdentity, completedAt: report.completedAt };
  const guard = c341WriteGuard(purpose, daily ? "isolated-daily-liveness" : "liveness", subject);
  if (guard === false || (purpose && !authority)) return jsonResponse({ error: "c341_capture_liveness_held" }, 409);
  const canonical = JSON.stringify(report);
  const payloadSha256 = await sha256Hex(canonical);
  try {
    const existing = await env.DB.prepare(`SELECT payload_sha256 FROM ${TABLE} WHERE attempt_id = ?`).bind(report.attemptId).first();
    if (existing) {
      return existing.payload_sha256 === payloadSha256
        ? jsonResponse({ ok: true, duplicate: true, attemptId: report.attemptId, outcome: report.outcome }, 200)
        : jsonResponse({ error: "a6_capture_liveness_attempt_conflict" }, 409);
    }
    // Insert only if strictly newer than every stored report for this scope and policy.
    const inserted = await env.DB.prepare(
      `INSERT INTO ${TABLE} (attempt_id, scope, policy_hash, release_binding_hash, outcome, completed_at, received_at, payload_sha256, payload_json) ` +
      "SELECT ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE NOT EXISTS (" +
      `SELECT 1 FROM ${TABLE} WHERE scope = ? AND policy_hash = ? AND completed_at >= ?)`
      + (guard ? " AND (" + guard.predicate + ")" : "") + " ON CONFLICT(attempt_id) DO NOTHING",
    ).bind(report.attemptId, report.scope, report.policyHash, report.releaseBindingHash, report.outcome, report.completedAt,
      now.toISOString(), payloadSha256, canonical, report.scope, report.policyHash, report.completedAt, ...(guard?.args ?? [])).run();
    if (Number(inserted?.meta?.changes || 0) !== 1) {
      const raced = await env.DB.prepare(`SELECT payload_sha256 FROM ${TABLE} WHERE attempt_id = ?`).bind(report.attemptId).first();
      if (raced) {
        return raced.payload_sha256 === payloadSha256
          ? jsonResponse({ ok: true, duplicate: true, attemptId: report.attemptId, outcome: report.outcome }, 200)
          : jsonResponse({ error: "a6_capture_liveness_attempt_conflict" }, 409);
      }
      return jsonResponse({ error: "a6_capture_liveness_stale_order" }, 409);
    }
    return jsonResponse({ ok: true, duplicate: false, attemptId: report.attemptId, outcome: report.outcome }, 201);
  } catch (error) {
    workerLog?.(env, "error", "catalog-control", "Capture liveness storage failed.", { error });
    return jsonResponse({ error: "a6_capture_liveness_unavailable" }, 503);
  }
}

export const catalogControlCaptureLivenessInternals = Object.freeze({ LIVENESS_PATH, TABLE });
