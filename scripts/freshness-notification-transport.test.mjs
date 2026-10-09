// Fake-only tests for the provider-neutral local normalization boundary.
import { describe, expect, it } from "vitest";
import { RECIPIENT, SENDER } from "./freshness-notification-outbox.mjs";
import { createResendEmailTransport, createSyntheticEmailTransport, normalizeSyntheticEmailRequest, normalizeSyntheticEmailResult } from "./freshness-notification-transport.mjs";

const request = Object.freeze({ idempotencyKey: "a".repeat(64), recipient: RECIPIENT, text: "Synthetic local task.", provider: null });

describe("synthetic email transport normalization", () => {
  it("normalizes injected accepted and retry results without provider selection", async () => {
    const calls = [];
    const transport = createSyntheticEmailTransport({
      sendResult: async (value) => { calls.push(value); return { kind: "ACCEPTED", providerId: "fake-acceptance-1" }; },
      reconcileResult: async () => ({ kind: "NOT_ACCEPTED" }),
    });
    await expect(transport.send(request)).resolves.toEqual({ kind: "ACCEPTED", providerId: "fake-acceptance-1" });
    await expect(transport.reconcile(request)).resolves.toEqual({ kind: "NOT_ACCEPTED" });
    expect(calls).toEqual([request]);
  });

  it("preserves transient results with optional bounded retry hints", () => {
    expect(normalizeSyntheticEmailResult({ kind: "TRANSIENT" })).toEqual({ kind: "TRANSIENT" });
    expect(normalizeSyntheticEmailResult({ kind: "TRANSIENT", retryAfterMs: 90_000 })).toEqual({ kind: "TRANSIENT", retryAfterMs: 90_000 });
  });

  it("refuses malformed requests and degrades malformed provider-shaped results to unknown", () => {
    expect(() => normalizeSyntheticEmailRequest({ ...request, recipient: "other@example.invalid" })).toThrow("INVALID_SYNTHETIC_EMAIL_REQUEST");
    expect(normalizeSyntheticEmailResult({ kind: "ACCEPTED", providerId: "bad id" })).toEqual({ kind: "UNKNOWN" });
    expect(normalizeSyntheticEmailResult({ kind: "TRANSIENT", retryAfterMs: -1 })).toEqual({ kind: "UNKNOWN" });
    expect(normalizeSyntheticEmailResult({ kind: "UNKNOWN", providerId: "leak-me" })).toEqual({ kind: "UNKNOWN" });
  });
});

for (const method of ["send", "reconcile"]) {
  for (const kind of ["ACCEPTED", "DELIVERED", "BOUNCED"]) {
    describe(`${method} ${kind} provider identity`, () => {
      it.each([
        ["missing", undefined], ["null", null], ["number", 123],
        ["boolean", true], ["array", ["fake-id"]], ["object", {}],
      ])("normalizes %s providerId to UNKNOWN", async (_label, providerId) => {
        const result = providerId === undefined ? { kind } : { kind, providerId };
        const transport = createSyntheticEmailTransport({ sendResult: async () => result, reconcileResult: async () => result });
        await expect(transport[method](request)).resolves.toEqual({ kind: "UNKNOWN" });
      });
      it("preserves a valid string providerId", async () => {
        const result = { kind, providerId: "fake-id:123" };
        const transport = createSyntheticEmailTransport({ sendResult: async () => result, reconcileResult: async () => result });
        await expect(transport[method](request)).resolves.toEqual(result);
      });
    });
  }
}

// Resend adapter against injected responses only. No request leaves the process.

const AUTHORIZATION = "Bearer re_FixtureOnly_0123456789";
const resendRequest = Object.freeze({ ...request, sender: SENDER });
function jsonResponse(status, body, headers = {}) {
  return { ok: status >= 200 && status < 300, status, headers: new Headers(headers), json: async () => body };
}
function fixtureFetch(...responses) {
  const calls = [];
  const fetchImpl = async (url, init) => { calls.push({ url, init }); const next = responses.shift(); if (next instanceof Error) throw next; return next; };
  return { calls, fetchImpl };
}

describe("resend adapter send", () => {
  it("posts one idempotent request with the fixed sender/recipient and maps acceptance to the provider id", async () => {
    const { calls, fetchImpl } = fixtureFetch(jsonResponse(200, { id: "49a3999c-0ce1-4ea6-ab68-afcd6dc2e794" }));
    const transport = createResendEmailTransport({ fetch: fetchImpl, authorization: AUTHORIZATION });
    await expect(transport.send(resendRequest)).resolves.toEqual({ kind: "ACCEPTED", providerId: "49a3999c-0ce1-4ea6-ab68-afcd6dc2e794" });
    expect(calls).toHaveLength(1);
    const [{ url, init }] = calls;
    expect(url).toBe("https://api.resend.com/emails");
    expect(init.method).toBe("POST");
    expect(init.redirect).toBe("error");
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(init.headers).toEqual({ Authorization: AUTHORIZATION, "Content-Type": "application/json", "Idempotency-Key": request.idempotencyKey });
    expect(JSON.parse(init.body)).toEqual({ from: SENDER, to: [RECIPIENT], subject: "CatalystCash catalog-control notification", text: request.text });
  });

  it.each([
    ["401 missing_api_key", jsonResponse(401, { name: "missing_api_key" }), { kind: "PERMANENT_AUTH" }],
    ["403 domain mismatch", jsonResponse(403, { name: "validation_error" }), { kind: "PERMANENT_AUTH" }],
    ["422 validation_error", jsonResponse(422, { name: "validation_error" }), { kind: "PERMANENT_RECIPIENT" }],
    ["409 concurrent_idempotent_requests", jsonResponse(409, { name: "concurrent_idempotent_requests" }), { kind: "UNKNOWN" }],
    ["429 with Retry-After", jsonResponse(429, { name: "rate_limit_exceeded" }, { "Retry-After": "30" }), { kind: "TRANSIENT", retryAfterMs: 30_000 }],
    ["429 daily_quota_exceeded without Retry-After", jsonResponse(429, { name: "daily_quota_exceeded" }), { kind: "TRANSIENT" }],
    ["500 application_error", jsonResponse(500, { name: "application_error" }), { kind: "UNKNOWN" }],
    ["200 without an id", jsonResponse(200, {}), { kind: "UNKNOWN" }],
    ["network failure", new TypeError("fetch failed"), { kind: "UNKNOWN" }],
    ["timeout abort", Object.assign(new Error("aborted"), { name: "TimeoutError" }), { kind: "UNKNOWN" }],
  ])("maps %s", async (_label, response, expected) => {
    const transport = createResendEmailTransport({ fetch: fixtureFetch(response).fetchImpl, authorization: AUTHORIZATION });
    await expect(transport.send(resendRequest)).resolves.toEqual(expected);
  });

  it("degrades a non-JSON body to UNKNOWN and refuses a request without the fixed sender", async () => {
    const broken = { ok: true, status: 200, headers: new Headers(), json: async () => { throw new SyntaxError("bad json"); } };
    const transport = createResendEmailTransport({ fetch: fixtureFetch(broken).fetchImpl, authorization: AUTHORIZATION });
    await expect(transport.send(resendRequest)).resolves.toEqual({ kind: "UNKNOWN" });
    await expect(transport.send(request)).rejects.toThrow("INVALID_SYNTHETIC_EMAIL_REQUEST");
  });

  it("requires an injected fetch, a non-empty authorization and a bounded timeout", () => {
    expect(() => createResendEmailTransport({ authorization: AUTHORIZATION })).toThrow("INJECTED_RESEND_CONFIGURATION_REQUIRED");
    expect(() => createResendEmailTransport({ fetch: async () => null, authorization: "" })).toThrow("INJECTED_RESEND_CONFIGURATION_REQUIRED");
    expect(() => createResendEmailTransport({ fetch: async () => null, authorization: AUTHORIZATION, timeoutMs: 500 })).toThrow("INJECTED_RESEND_CONFIGURATION_REQUIRED");
  });
});

describe("resend adapter reconcile", () => {
  const providerId = "49a3999c-0ce1-4ea6-ab68-afcd6dc2e794";
  const accepted = Object.freeze({ ...resendRequest, provider: { id: providerId, accepted: true } });

  it.each([
    ["queued", "ACCEPTED"], ["scheduled", "ACCEPTED"], ["sent", "ACCEPTED"], ["delivery_delayed", "ACCEPTED"],
    ["delivered", "DELIVERED"], ["complained", "DELIVERED"], ["bounced", "BOUNCED"],
  ])("retrieves the email and maps last_event %s to %s", async (lastEvent, kind) => {
    const { calls, fetchImpl } = fixtureFetch(jsonResponse(200, { object: "email", id: providerId, last_event: lastEvent }));
    const transport = createResendEmailTransport({ fetch: fetchImpl, authorization: AUTHORIZATION });
    await expect(transport.reconcile(accepted)).resolves.toEqual({ kind, providerId });
    expect(calls[0].url).toBe(`https://api.resend.com/emails/${providerId}`);
    expect(calls[0].init.method).toBe("GET");
    expect(calls[0].init.redirect).toBe("error");
    expect(calls[0].init.headers).toEqual({ Authorization: AUTHORIZATION });
  });

  it.each([
    ["failed", jsonResponse(200, { id: providerId, last_event: "failed" }), { kind: "UNKNOWN" }],
    ["suppressed", jsonResponse(200, { id: providerId, last_event: "suppressed" }), { kind: "UNKNOWN" }],
    ["canceled", jsonResponse(200, { id: providerId, last_event: "canceled" }), { kind: "UNKNOWN" }],
    ["a different id in the body", jsonResponse(200, { id: "other", last_event: "delivered" }), { kind: "UNKNOWN" }],
    ["404 not_found", jsonResponse(404, { name: "not_found" }), { kind: "NOT_ACCEPTED" }],
    ["401", jsonResponse(401, { name: "missing_api_key" }), { kind: "PERMANENT_AUTH" }],
    ["429", jsonResponse(429, {}, { "Retry-After": "5" }), { kind: "TRANSIENT", retryAfterMs: 5000 }],
    ["503 service_unavailable", jsonResponse(503, { name: "service_unavailable" }), { kind: "UNKNOWN" }],
  ])("keeps %s from becoming a delivery claim", async (_label, response, expected) => {
    const transport = createResendEmailTransport({ fetch: fixtureFetch(response).fetchImpl, authorization: AUTHORIZATION });
    await expect(transport.reconcile(accepted)).resolves.toEqual(expected);
  });

  it("re-posts an unknown send under the original Idempotency-Key instead of inventing a provider id", async () => {
    const { calls, fetchImpl } = fixtureFetch(jsonResponse(200, { id: providerId }));
    const transport = createResendEmailTransport({ fetch: fetchImpl, authorization: AUTHORIZATION });
    await expect(transport.reconcile(resendRequest)).resolves.toEqual({ kind: "ACCEPTED", providerId });
    expect(calls[0].url).toBe("https://api.resend.com/emails");
    expect(calls[0].init.method).toBe("POST");
    expect(calls[0].init.headers["Idempotency-Key"]).toBe(request.idempotencyKey);
  });

  it("treats a 409 invalid_idempotent_request on re-post as still unknown", async () => {
    const transport = createResendEmailTransport({ fetch: fixtureFetch(jsonResponse(409, { name: "invalid_idempotent_request" })).fetchImpl, authorization: AUTHORIZATION });
    await expect(transport.reconcile(resendRequest)).resolves.toEqual({ kind: "UNKNOWN" });
  });
});
