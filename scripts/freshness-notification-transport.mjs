// Provider-neutral local email transport adapter. It normalizes injected fake results only.
import { RECIPIENT, requireValue } from "./freshness-notification-outbox.mjs";

const HASH = /^[a-f0-9]{64}$/;
const TOKEN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/;
const RESULT_KINDS = new Set([
  "ACCEPTED", "DELIVERED", "BOUNCED", "NOT_ACCEPTED",
  "PERMANENT_AUTH", "PERMANENT_RECIPIENT", "TRANSIENT", "UNKNOWN",
]);

function plainRecord(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function exactKeys(value, keys) {
  return plainRecord(value) && Object.keys(value).every((key) => keys.includes(key));
}

export function normalizeSyntheticEmailRequest(value) {
  requireValue(exactKeys(value, ["idempotencyKey", "recipient", "text", "provider"]), "INVALID_SYNTHETIC_EMAIL_REQUEST");
  requireValue(HASH.test(value.idempotencyKey) && value.recipient === RECIPIENT, "INVALID_SYNTHETIC_EMAIL_REQUEST");
  requireValue(typeof value.text === "string" && value.text.length > 0 && value.text.length <= 64 * 1024, "INVALID_SYNTHETIC_EMAIL_REQUEST");
  requireValue(value.provider === null || plainRecord(value.provider), "INVALID_SYNTHETIC_EMAIL_REQUEST");
  return Object.freeze({
    idempotencyKey: value.idempotencyKey,
    recipient: value.recipient,
    text: value.text,
    provider: value.provider === null ? null : structuredClone(value.provider),
  });
}

export function normalizeSyntheticEmailResult(value) {
  if (!plainRecord(value) || !RESULT_KINDS.has(value.kind)) return Object.freeze({ kind: "UNKNOWN" });
  if (["ACCEPTED", "DELIVERED", "BOUNCED"].includes(value.kind)) {
    if (!exactKeys(value, ["kind", "providerId"]) || typeof value.providerId !== "string" || !TOKEN.test(value.providerId)) return Object.freeze({ kind: "UNKNOWN" });
    return Object.freeze({ kind: value.kind, providerId: value.providerId });
  }
  if (value.kind === "TRANSIENT") {
    if (!exactKeys(value, ["kind", "retryAfterMs"]) || (value.retryAfterMs !== undefined && (!Number.isSafeInteger(value.retryAfterMs) || value.retryAfterMs < 0 || value.retryAfterMs > 86_400_000))) return Object.freeze({ kind: "UNKNOWN" });
    return Object.freeze(value.retryAfterMs === undefined ? { kind: "TRANSIENT" } : { kind: "TRANSIENT", retryAfterMs: value.retryAfterMs });
  }
  if (!exactKeys(value, ["kind"])) return Object.freeze({ kind: "UNKNOWN" });
  return Object.freeze({ kind: value.kind });
}

export function createSyntheticEmailTransport({ sendResult, reconcileResult = sendResult }) {
  requireValue(typeof sendResult === "function" && typeof reconcileResult === "function", "INVALID_SYNTHETIC_EMAIL_TRANSPORT");
  const invoke = (result) => async (request) =>
    normalizeSyntheticEmailResult(await result(normalizeSyntheticEmailRequest(request)));
  return Object.freeze({ mode: "SYNTHETIC", send: invoke(sendResult), reconcile: invoke(reconcileResult) });
}
