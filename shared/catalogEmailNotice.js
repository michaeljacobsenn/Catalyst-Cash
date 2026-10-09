// Runtime-agnostic notification addressing and the Resend adapter, in `shared/` because both
// sides need it: the Mac's durable outbox drives it from Node, and the Worker's scoped-occurrence
// dispatcher drives it from the Workers runtime. It must therefore import nothing from `node:*` —
// the Mac-side modules that do (file locks, durable writes) are exactly what may not be dragged
// into a Worker bundle.
//
// The addressing constants live here rather than beside the outbox for the same reason: they are
// the contract both runtimes validate against, and there must be one of them.
export const LEGACY_RECIPIENT = "catalog@catalystcash.app";
export const RECIPIENT = "michaeljacobsenn@gmail.com";
export const SENDER = "catalog@catalystcash.app";
export function requireValue(condition, code) { if (!condition) throw new Error(code); }

// Resend keeps an Idempotency-Key for 24 h. A POST that reuses a message's key is only known not
// to create a second copy while it is inside that window; one hour of margin is kept for clock
// skew and slow requests. The Worker's scoped outbox and recovery notices measure it from the
// earliest moment any POST for the message could have been made; the Mac's id-less reconcile
// uses the same margin from its own recorded ambiguity (`unknownSince`, else the claim).
export const RESEND_IDEMPOTENCY_SAFE_WINDOW_MS = 23 * 3_600_000;
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/;

// The instant a cutoff is judged at: the later of the caller's `now` and the wall clock, so a
// cron run that starts late cannot POST on the strength of its earlier scheduled time.
export function resendCutoffInstant(now, wallClockMs = Date.now()) {
  const at = Date.parse(now);
  return new Date(Number.isFinite(at) ? Math.max(at, wallClockMs) : wallClockMs).toISOString();
}

// True only when a POST at `now` is provably inside the window that began at `earliest`.
// Missing, unreadable or future timing evidence is treated as outside it.
export function resendPostWithinIdempotencyWindow(earliest, now) {
  if (typeof earliest !== "string" || typeof now !== "string" || !ISO_INSTANT.test(earliest) || !ISO_INSTANT.test(now)) return false;
  const first = Date.parse(earliest);
  const at = Date.parse(now);
  return Number.isFinite(first) && Number.isFinite(at) && first <= at && at - first < RESEND_IDEMPOTENCY_SAFE_WINDOW_MS;
}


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
  if (!response.ok || typeof body?.id !== "string" || !TOKEN.test(body.id)) return { kind: "UNKNOWN" };
  return { kind: "ACCEPTED", providerId: body.id };
}

// Resend `last_event` (GET /emails/{id}) → outbox result. Provider acceptance, delivery and
// bounce stay distinct; a complaint proves delivery; failed/suppressed/canceled and any
// unlisted event stay UNKNOWN so the outbox keeps its 24 h ambiguity clock and escalates.
const RESEND_LAST_EVENT = Object.freeze({
  queued: "ACCEPTED", scheduled: "ACCEPTED", sent: "ACCEPTED", delivery_delayed: "ACCEPTED",
  delivered: "DELIVERED", complained: "DELIVERED",
  bounced: "BOUNCED",
});

function resendRetrieveResult(response, body, providerId) {
  if (response.status === 401 || response.status === 403) return { kind: "PERMANENT_AUTH" };
  if (response.status === 404) return { kind: "NOT_ACCEPTED" };
  if (response.status === 429) return resendResult(response, body);
  if (!response.ok || body?.id !== providerId) return { kind: "UNKNOWN" };
  const kind = RESEND_LAST_EVENT[body.last_event];
  return kind ? { kind, providerId } : { kind: "UNKNOWN" };
}

export function createResendEmailTransport({ fetch: fetchImpl, authorization, timeoutMs = 15_000 }) {
  requireValue(typeof fetchImpl === "function" && typeof authorization === "string" && authorization.length > 0, "INJECTED_RESEND_CONFIGURATION_REQUIRED");
  requireValue(Number.isSafeInteger(timeoutMs) && timeoutMs >= 1000 && timeoutMs <= 120_000, "INJECTED_RESEND_CONFIGURATION_REQUIRED");
  const call = async (url, init, interpret) => {
    try {
      const signal = typeof AbortSignal?.timeout === "function" ? AbortSignal.timeout(timeoutMs) : undefined;
      const response = await fetchImpl(url, { ...init, redirect: "error", signal, headers: { ...init.headers, Authorization: authorization } });
      let body = null;
      try { body = await response.json(); } catch { return { kind: "UNKNOWN" }; }
      return interpret(response, body);
    } catch { return { kind: "UNKNOWN" }; }
  };
  const post = (normalized) => call(RESEND_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json", "Idempotency-Key": normalized.idempotencyKey },
    body: JSON.stringify({ from: normalized.sender, to: [normalized.recipient], subject: "CatalystCash catalog-control notification", text: normalized.text }),
  }, resendResult);
  const send = async (request) => {
    const normalized = normalizeSyntheticEmailRequest(request);
    requireValue(normalized.sender === SENDER, "INVALID_SYNTHETIC_EMAIL_REQUEST");
    return post(normalized);
  };
  // Reconcile: a known provider id is looked up; an unknown send is re-posted under the same
  // Idempotency-Key, which Resend deduplicates for 24 h, so no second copy can be created.
  const reconcile = async (request) => {
    const normalized = normalizeSyntheticEmailRequest(request);
    requireValue(normalized.sender === SENDER, "INVALID_SYNTHETIC_EMAIL_REQUEST");
    const providerId = normalized.provider?.id;
    if (typeof providerId !== "string" || !TOKEN.test(providerId)) return post(normalized);
    return call(`${RESEND_ENDPOINT}/${encodeURIComponent(providerId)}`, { method: "GET", headers: {} }, (response, body) => resendRetrieveResult(response, body, providerId));
  };
  return Object.freeze({ mode: "RESEND_INJECTED", send, reconcile });
}
