// POST /api/admin/catalog-control/capture-liveness — scoped capture liveness for the approved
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

const LIVENESS_PATH = "/api/admin/catalog-control/capture-liveness";
const TABLE = "catalog_control_capture_liveness";
const MAX_BODY_BYTES = 64 * 1024;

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
export async function scopedCaptureLivenessReady(env, policy, now = new Date()) {
  try {
    if (!env?.DB || !scopedCaptureLivenessAllowed(policy)) return { ready: false, reason: "a6_capture_liveness_scope_not_approved" };
    const policyHash = await a6IssuancePolicyHash(policy);
    const latest = await env.DB.prepare(
      `SELECT attempt_id, outcome, completed_at, payload_json FROM ${TABLE} WHERE scope = ? AND policy_hash = ? ` +
      "ORDER BY completed_at DESC, received_at DESC LIMIT 1",
    ).bind(policy.scope, policyHash).first();
    if (!latest) return { ready: false, reason: "a6_capture_liveness_missing" };
    // The same staleness bound full-controller liveness uses (CATALOG_CONTROL_STALE_HOURS, default 27 h).
    const maxAgeMs = parseBoundedHours(env.CATALOG_CONTROL_STALE_HOURS, 27) * 60 * 60_000;
    const verified = await verifyScopedCaptureLiveness(JSON.parse(latest.payload_json), { policy, now, maxAgeMs });
    return { ready: true, reason: null, attemptId: verified.attemptId, completedAt: verified.completedAt };
  } catch (error) {
    return { ready: false, reason: codeOf(error) };
  }
}

export async function handleCatalogControlCaptureLivenessRoute({ request, url, env, workerLog = null }) {
  if (url.pathname !== LIVENESS_PATH) return null;
  if (request.method !== "POST") return jsonResponse({ error: "method_not_allowed" }, 405);
  const token = livenessToken(env);
  const policy = configuredPolicy(env);
  if (!token || !env?.DB || !policy || !scopedCaptureLivenessAllowed(policy)) {
    return jsonResponse({ error: "a6_capture_liveness_not_configured" }, 503);
  }
  if (!isAuthorized(request, token)) return jsonResponse({ error: "unauthorized" }, 401);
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
      `SELECT 1 FROM ${TABLE} WHERE scope = ? AND policy_hash = ? AND completed_at >= ?) ON CONFLICT(attempt_id) DO NOTHING`,
    ).bind(report.attemptId, report.scope, report.policyHash, report.releaseBindingHash, report.outcome, report.completedAt,
      now.toISOString(), payloadSha256, canonical, report.scope, report.policyHash, report.completedAt).run();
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
