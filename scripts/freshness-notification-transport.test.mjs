// Fake-only tests for the provider-neutral local normalization boundary.
import { describe, expect, it } from "vitest";
import { RECIPIENT } from "./freshness-notification-outbox.mjs";
import { createSyntheticEmailTransport, normalizeSyntheticEmailRequest, normalizeSyntheticEmailResult } from "./freshness-notification-transport.mjs";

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
