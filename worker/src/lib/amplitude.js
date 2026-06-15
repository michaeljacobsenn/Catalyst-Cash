/**
 * amplitude.js — Server-side forward of funnel telemetry to Amplitude.
 *
 * The telemetry route already validates, sanitizes (PII-stripped), and persists
 * each funnel/support event. This module forwards that already-clean `entry` to
 * Amplitude's HTTP V2 API as a fire-and-forget side effect.
 *
 * Design:
 *  - No-op unless env.AMPLITUDE_API_KEY is set (dev/preview/tests stay clean).
 *  - Only device_id + event name + already-sanitized context leave the worker.
 *    No PII is added here.
 *  - Never throws into the request path: failures are swallowed (and logged if a
 *    logger is provided). Telemetry must never affect the user response.
 */

// US data residency (project 824118 confirmed US). EU would be api.eu.amplitude.com.
const AMPLITUDE_HTTP_V2_URL = "https://api2.amplitude.com/2/httpapi";
const TELEMETRY_ENVIRONMENTS = new Set(["production", "testflight", "development"]);

function normalizeTelemetryEnvironment(value, fallback) {
  const normalized = String(value || "").trim().toLowerCase();
  if (normalized === "prod" || normalized === "production" || normalized === "appstore" || normalized === "app_store") {
    return "production";
  }
  if (normalized === "testflight" || normalized === "beta") return "testflight";
  if (TELEMETRY_ENVIRONMENTS.has(normalized)) return normalized;
  return fallback;
}

function sanitizeBuildField(value) {
  const text = String(value || "unknown").trim().replace(/[^a-zA-Z0-9._:+-]/g, "_");
  return (text || "unknown").slice(0, 80);
}

function isServerTelemetryEntry(entry) {
  return String(entry?.deviceId || "").startsWith("rc:");
}

export function getAmplitudeTelemetryProperties(entry) {
  const context = entry?.context && typeof entry.context === "object" ? entry.context : {};
  const raw = entry?.telemetry && typeof entry.telemetry === "object" ? entry.telemetry : context;
  const fallbackEnvironment = isServerTelemetryEntry(entry) ? "production" : "development";
  const environment = normalizeTelemetryEnvironment(raw.environment, fallbackEnvironment);
  return {
    environment,
    app_version: sanitizeBuildField(raw.app_version || raw.version),
    build: sanitizeBuildField(raw.build || raw.buildNumber),
    is_internal: raw.is_internal === true || raw.internal === true || environment !== "production",
  };
}

export function shouldForwardToAmplitude(env, entry) {
  if (!env?.AMPLITUDE_API_KEY) return false;
  const telemetry = getAmplitudeTelemetryProperties(entry);
  return telemetry.environment === "production" && telemetry.is_internal !== true;
}

/**
 * Map our persisted telemetry entry to an Amplitude HTTP V2 event. Pure/testable.
 */
export function buildAmplitudeEvent(entry) {
  const deviceId = String(entry?.deviceId || "unknown").slice(0, 100);
  const eventType = String(entry?.event || "unknown").slice(0, 60);
  const parsedTime = Date.parse(entry?.timestamp);
  const time = Number.isFinite(parsedTime) ? parsedTime : Date.now();
  const telemetryProperties = getAmplitudeTelemetryProperties(entry);
  const eventProperties = {
    ...(entry?.context && typeof entry.context === "object" ? entry.context : {}),
    ...telemetryProperties,
    event_kind: entry?.type === "support" ? "support" : "funnel",
  };
  return {
    device_id: deviceId,
    event_type: eventType,
    time,
    event_properties: eventProperties,
    platform: "iOS",
    insert_id: String(entry?.insertId || entry?.insert_id || `${deviceId}:${eventType}:${time}`).slice(0, 160),
  };
}

/**
 * Perform the Amplitude POST. Returns true on a 2xx, false otherwise.
 * Throws only on network errors (callers must catch).
 */
export async function sendAmplitudeEvent(env, entry) {
  if (!shouldForwardToAmplitude(env, entry)) return false;
  const apiKey = env.AMPLITUDE_API_KEY;
  const response = await fetch(AMPLITUDE_HTTP_V2_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ api_key: apiKey, events: [buildAmplitudeEvent(entry)] }),
  });
  return response.ok;
}

/**
 * Fire-and-forget forward. Returns true if a forward was scheduled, false if
 * skipped (no key). Never throws.
 */
export function forwardToAmplitude(env, ctx, entry, workerLog) {
  if (!shouldForwardToAmplitude(env, entry)) return false;
  const task = sendAmplitudeEvent(env, entry).catch((error) => {
    if (typeof workerLog === "function") {
      workerLog(env, "warn", "amplitude", `forward failed: ${error?.message || error}`);
    }
  });
  if (ctx?.waitUntil) ctx.waitUntil(task);
  return true;
}
