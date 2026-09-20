// Provider adapters are explicit and injected; no ambient fetch or live credential discovery.
import { LEGACY_RECIPIENT, RECIPIENT, SENDER, requireValue } from "./freshness-notification-outbox.mjs";

const HASH = /^[a-f0-9]{64}$/;
const TOKEN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/;
const RESULT_KINDS = new Set([
  "ACCEPTED", "DELIVERED", "BOUNCED", "NOT_ACCEPTED",
  "PERMANENT_AUTH", "PERMANENT_RECIPIENT", "TRANSIENT", "UNKNOWN",
]);
const RESEND_ENDPOINT = "https://api.resend.com/emails";

function plainRecord(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function exactKeys(value, keys) {
  return plainRecord(value) && Object.keys(value).every((key) => keys.includes(key));
}

export function normalizeSyntheticEmailRequest(value) {
  requireValue(exactKeys(value, ["idempotencyKey", "recipient", "sender", "text", "provider"]), "INVALID_SYNTHETIC_EMAIL_REQUEST");
  requireValue(HASH.test(value.idempotencyKey) && [LEGACY_RECIPIENT, RECIPIENT].includes(value.recipient) && (value.sender === undefined || value.sender === SENDER), "INVALID_SYNTHETIC_EMAIL_REQUEST");
  requireValue(typeof value.text === "string" && value.text.length > 0 && value.text.length <= 64 * 1024, "INVALID_SYNTHETIC_EMAIL_REQUEST");
  requireValue(value.provider === null || plainRecord(value.provider), "INVALID_SYNTHETIC_EMAIL_REQUEST");
  return Object.freeze({
    idempotencyKey: value.idempotencyKey,
    recipient: value.recipient,
    ...(value.sender === undefined ? {} : { sender: SENDER }),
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

function resendResult(response, body) {
  if (response.status === 409) return { kind: "UNKNOWN" };
  if (response.status === 429) { const retry = Number.parseInt(response.headers.get("Retry-After") || "", 10); return Number.isSafeInteger(retry) && retry >= 0 && retry <= 86_400 ? { kind: "TRANSIENT", retryAfterMs: retry * 1000 } : { kind: "TRANSIENT" }; }
  if (response.status === 401 || response.status === 403) return { kind: "PERMANENT_AUTH" };
  if (response.status >= 400 && response.status < 500) return { kind: "PERMANENT_RECIPIENT" };
  if (!response.ok || !TOKEN.test(body?.id)) return { kind: "UNKNOWN" };
  return { kind: "ACCEPTED", providerId: body.id };
}

export function createResendEmailTransport({ fetch: fetchImpl, authorization }) {
  requireValue(typeof fetchImpl === "function" && typeof authorization === "string" && authorization.length > 0, "INJECTED_RESEND_CONFIGURATION_REQUIRED");
  const send = async (request) => {
    const normalized = normalizeSyntheticEmailRequest(request);
    requireValue(normalized.sender === SENDER, "INVALID_SYNTHETIC_EMAIL_REQUEST");
    try {
      const response = await fetchImpl(RESEND_ENDPOINT, {
        method: "POST", redirect: "error",
        headers: { Authorization: authorization, "Content-Type": "application/json", "Idempotency-Key": normalized.idempotencyKey },
        body: JSON.stringify({ from: normalized.sender, to: [normalized.recipient], subject: "CatalystCash catalog-control notification", text: normalized.text }),
      });
      let body = null;
      try { body = await response.json(); } catch { return { kind: "UNKNOWN" }; }
      return resendResult(response, body);
    } catch { return { kind: "UNKNOWN" }; }
  };
  return Object.freeze({ mode: "RESEND_INJECTED", send, reconcile: async () => ({ kind: "UNKNOWN" }) });
}
