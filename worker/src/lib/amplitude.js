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

/**
 * Map our persisted telemetry entry to an Amplitude HTTP V2 event. Pure/testable.
 */
export function buildAmplitudeEvent(entry) {
  const deviceId = String(entry?.deviceId || "unknown").slice(0, 100);
  const eventType = String(entry?.event || "unknown").slice(0, 60);
  const parsedTime = Date.parse(entry?.timestamp);
  const time = Number.isFinite(parsedTime) ? parsedTime : Date.now();
  const eventProperties = {
    ...(entry?.context && typeof entry.context === "object" ? entry.context : {}),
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
  const apiKey = env?.AMPLITUDE_API_KEY;
  if (!apiKey) return false;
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
  if (!env?.AMPLITUDE_API_KEY) return false;
  const task = sendAmplitudeEvent(env, entry).catch((error) => {
    if (typeof workerLog === "function") {
      workerLog(env, "warn", "amplitude", `forward failed: ${error?.message || error}`);
    }
  });
  if (ctx?.waitUntil) ctx.waitUntil(task);
  return true;
}
