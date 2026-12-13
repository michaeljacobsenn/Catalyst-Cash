// The Mac's HTTPS client for the Worker's scoped-occurrence report/status routes.
// It carries the bearer token inside a closure resolved from a credential reference;
// the token never appears in arguments, results, thrown errors or the trace.
//
// Outcome classes match what `runScopedOccurrence`/`reconcileScopedOccurrence` need:
// `report` resolves only on the route's 201 (accepted and persisted); every other
// answer is thrown with a coded reason so the row goes REPORT_PENDING and the next
// invocation reconciles through `status` instead of re-posting blindly. `status`
// returns the route's JSON as-is (report/incident/outbox/resolution) or throws.
import { readCredentialReference } from "./freshness-notification-credential.mjs";
import { requireValue } from "./freshness-notification-outbox.mjs";
import { readC341IsolatedMacContext } from "./freshness-c341-isolated-context.mjs";

export const REPORT_PATH = "/api/admin/catalog-control/scoped-occurrence-report";
export const STATUS_PATH = "/api/admin/catalog-control/scoped-occurrence-status";
// The Worker requires a bearer of at least 43 characters; nothing else about its shape
// is assumed here, and it is never echoed.
const REPORT_TOKEN = /^[A-Za-z0-9._~-]{43,256}$/;
const OCCURRENCE = /^daily:\d{4}-\d\d-\d\d$/;
const ENDPOINT = /^https:\/\/[A-Za-z0-9.-]+(?::\d{2,5})?$/;

export function resolveScopedReportAuthorization(reference, options = {}) {
  const token = readCredentialReference(reference, options);
  requireValue(REPORT_TOKEN.test(token), "INVALID_SCOPED_REPORT_TOKEN_FORMAT");
  return `Bearer ${token}`;
}

function classify(status) {
  if (status === 401 || status === 403) return "SCOPED_REPORT_UNAUTHORIZED";
  if (status === 409) return "SCOPED_REPORT_CONFLICT";
  if (status === 400 || status === 404 || status === 405) return "SCOPED_REPORT_REJECTED";
  return "SCOPED_REPORT_UNAVAILABLE";
}

export function createScopedReportTransport({ endpoint, authorization, fetch: fetchImpl = globalThis.fetch, timeoutMs = 15_000 } = {}) {
  requireValue(typeof endpoint === "string" && ENDPOINT.test(endpoint), "INVALID_SCOPED_REPORT_ENDPOINT");
  requireValue(typeof authorization === "string" && authorization.startsWith("Bearer "), "SCOPED_REPORT_AUTHORIZATION_REQUIRED");
  requireValue(typeof fetchImpl === "function", "PRODUCTION_TRANSPORT_REQUIRED");
  requireValue(Number.isSafeInteger(timeoutMs) && timeoutMs >= 1000 && timeoutMs <= 120_000, "INVALID_SCOPED_REPORT_TIMEOUT");
  // Secret-free record of every call, for the run receipt.
  const isolated = readC341IsolatedMacContext({ endpoint });
  if (isolated && fetchImpl !== globalThis.fetch) throw new Error("C341_ISOLATED_TRUST_OVERRIDE_REFUSED");
  const trace = [];
  const call = async (operation, url, init) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const entry = { operation, at: new Date().toISOString(), httpStatus: null, code: null };
    trace.push(entry);
    try {
      let response;
      try {
        response = await fetchImpl(url, { ...init, ...(isolated ? { redirect: "error", cache: "no-store" } : {}), headers: { ...init.headers, Authorization: authorization }, signal: controller.signal });
      } catch { entry.code = "SCOPED_REPORT_UNAVAILABLE"; throw new Error(entry.code); }
      if (isolated && (response.redirected || response.url !== url)) throw new Error("C341_ISOLATED_RESPONSE_ORIGIN_REFUSED");
      entry.httpStatus = response.status;
      let body = null;
      try { body = await response.json(); } catch { body = null; }
      return { response, body };
    } finally { clearTimeout(timer); }
  };
  const report = async (payload) => {
    requireValue(payload && typeof payload === "object" && OCCURRENCE.test(payload.occurrence || ""), "SCOPED_REPORT_PAYLOAD_REQUIRED");
    const { response, body } = await call("report", `${endpoint}${REPORT_PATH}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
    });
    const entry = trace[trace.length - 1];
    if (response.status !== 201 || body?.ok !== true || body.occurrence !== payload.occurrence) {
      entry.code = classify(response.status);
      throw new Error(entry.code);
    }
    entry.code = "ACCEPTED";
    return Object.freeze({ accepted: true, occurrence: body.occurrence, status: body.status ?? null });
  };
  const status = async ({ occurrence }) => {
    requireValue(OCCURRENCE.test(occurrence || ""), "SCOPED_REPORT_OCCURRENCE_REQUIRED");
    const { response, body } = await call("status", `${endpoint}${STATUS_PATH}?occurrence=${encodeURIComponent(occurrence)}`, { method: "GET", headers: {} });
    const entry = trace[trace.length - 1];
    if (response.status !== 200 || !body || typeof body !== "object" || body.occurrence !== occurrence) {
      entry.code = classify(response.status);
      throw new Error(entry.code);
    }
    entry.code = "OK";
    return body;
  };
  return Object.freeze({ mode: "WORKER_HTTPS", endpoint, report, status, trace: () => trace.map((entry) => ({ ...entry })) });
}
