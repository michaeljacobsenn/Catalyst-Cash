import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LEGACY_RECIPIENT, RECIPIENT, SENDER, digest, initializeOutbox, manualResend, outboxStatus, publishTask, wakeOutbox } from "./freshness-notification-outbox.mjs";
import { createResendEmailTransport } from "./freshness-notification-transport.mjs";

const now = "2026-09-18T13:00:00.000Z";
const owner = { owner: "migration-owner", epoch: 1, now };
const roots = [];
function setup() { const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "outbox-migration-"))); roots.push(root); initializeOutbox(root, owner.owner); return root; }
function taskContent(group, members, text) { return `LOCAL ONLY. Transport unverified. No execution authority.\nGroup: ${group}\nMembers: ${[...members].sort().join(", ")}\n\n${text}`; }
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

describe("recipient-preserving outbox migration", () => {
  it("migrates v1 storage crash-safely and wakes mixed rows by persisted recipient without recomputing old identity or history", async () => {
    const root = setup(), state = outboxStatus(root), legacyText = "legacy task", legacyRevision = digest(legacyText), legacyId = digest(JSON.stringify(["old", legacyRevision, LEGACY_RECIPIENT, 0]));
    fs.writeFileSync(path.join(root, "tasks", `${legacyRevision}.txt`), legacyText);
    state.schemaVersion = 1;
    state.messages.unshift({ id: legacyId, group: "old", revision: legacyRevision, members: ["old-record"], recipient: LEGACY_RECIPIENT, generation: 0, urgent: false, observation: null, provenance: null, status: "QUEUED", attempts: 0, retryOrdinal: 0, nextAt: now, claim: null, provider: null, history: [{ at: now, event: "LEGACY" }] });
    fs.writeFileSync(path.join(root, "outbox.json"), JSON.stringify(state));
    const fresh = publishTask(root, { ...owner, group: "new", members: ["new-record"], text: "new task" });
    expect(outboxStatus(root).schemaVersion).toBe(2);
    const calls = [];
    const transport = { mode: "SYNTHETIC", send: async (request) => { calls.push(request); return { kind: "ACCEPTED", providerId: `provider-${calls.length}` }; }, reconcile: async () => ({ kind: "UNKNOWN" }) };
    await wakeOutbox(root, { ...owner, online: true, transport });
    await wakeOutbox(root, { ...owner, online: true, transport });
    expect(calls.map((request) => request.recipient).sort()).toEqual([LEGACY_RECIPIENT, RECIPIENT].sort());
    const retained = outboxStatus(root).messages.find((row) => row.id === legacyId);
    expect(retained).toMatchObject({ id: legacyId, recipient: LEGACY_RECIPIENT, requestIdentity: legacyId });
    expect(retained.history[0]).toMatchObject({ event: "LEGACY" });
    expect(outboxStatus(root).messages.find((row) => row.id === fresh.id)).toMatchObject({ recipient: RECIPIENT, sender: SENDER });
  });

  it("preserves a queued v1 identity when the same persisted group content is published after migration", () => {
    const root = setup(), state = outboxStatus(root), text = "unchanged task", members = ["same-record"], revision = digest(taskContent("same", members, text)), legacyId = digest(JSON.stringify(["same", revision, LEGACY_RECIPIENT, 0]));
    fs.writeFileSync(path.join(root, "tasks", `${revision}.txt`), taskContent("same", members, text));
    state.schemaVersion = 1;
    state.messages.push({ id: legacyId, group: "same", revision, members, recipient: LEGACY_RECIPIENT, generation: 0, urgent: false, observation: null, provenance: null, status: "QUEUED", attempts: 0, retryOrdinal: 0, nextAt: now, claim: null, provider: null, history: [{ at: now, event: "LEGACY" }] });
    fs.writeFileSync(path.join(root, "outbox.json"), JSON.stringify(state));
    const retained = publishTask(root, { ...owner, group: "same", members, text });
    expect(retained).toMatchObject({ id: legacyId, recipient: LEGACY_RECIPIENT, status: "QUEUED" });
    expect(outboxStatus(root).messages).toHaveLength(1);
  });

  it("persists the immutable request identity before a timeout and refuses blind resend until reconciliation", async () => {
    const root = setup(), row = publishTask(root, { ...owner, group: "timeout", members: ["timeout-record"], text: "timeout task" });
    const transport = { mode: "RESEND_INJECTED", send: async () => { throw new Error("fixture timeout"); }, reconcile: async () => ({ kind: "UNKNOWN" }) };
    await expect(wakeOutbox(root, { ...owner, online: true, transport })).resolves.toMatchObject({ status: "UNKNOWN", id: row.id });
    expect(outboxStatus(root).messages[0]).toMatchObject({ status: "UNKNOWN", requestIdentity: row.id, attempts: 1 });
    await expect(wakeOutbox(root, { ...owner, online: true, transport })).resolves.toEqual({ status: "NOT_DUE", attempted: 0 });
    await wakeOutbox(root, { ...owner, online: true, transport, reconcileId: row.id });
    expect(outboxStatus(root).messages[0].status).toBe("UNKNOWN");
  });

  it("expires an injected-provider ambiguity after 24 hours without allowing manual resend until authoritative nonacceptance", async () => {
    const root = setup(), row = publishTask(root, { ...owner, group: "expiry", members: ["expiry-record"], text: "expiry task" });
    const calls = { send: 0, reconcile: 0 };
    const transport = { mode: "RESEND_INJECTED", send: async () => { calls.send += 1; return { kind: "UNKNOWN" }; }, reconcile: async () => { calls.reconcile += 1; return { kind: "UNKNOWN" }; } };
    await wakeOutbox(root, { ...owner, online: true, transport });
    await expect(wakeOutbox(root, { ...owner, online: true, transport, now: "2026-09-19T13:00:00.000Z" })).resolves.toEqual({ status: "NOT_DUE", attempted: 0 });
    await expect(wakeOutbox(root, { ...owner, online: true, transport, reconcileId: row.id, now: "2026-09-19T13:00:00.000Z" })).resolves.toMatchObject({ status: "NEEDS_ATTENTION", attempted: 0 });
    expect(() => manualResend(root, { ...owner, id: row.id, actionKey: "expiry-retry", now: "2026-09-19T13:00:01.000Z" })).toThrow("RETRY_FAILED_ONLY_RECONCILE_UNKNOWN");
    expect(calls).toEqual({ send: 1, reconcile: 1 });
    expect(outboxStatus(root).messages.find((item) => item.id === row.id)).toMatchObject({ status: "NEEDS_ATTENTION", ambiguity: true, history: expect.arrayContaining([expect.objectContaining({ event: "UNKNOWN_RECONCILIATION_EXPIRED" })]) });
  });

  it("labels injected provider evidence distinctly from a synthetic fixture", async () => {
    const root = setup(), row = publishTask(root, { ...owner, group: "injected", members: ["injected-record"], text: "injected task" });
    const transport = { mode: "RESEND_INJECTED", send: async () => ({ kind: "ACCEPTED", providerId: "resend-fixture" }), reconcile: async () => ({ kind: "UNKNOWN" }) };
    await expect(wakeOutbox(root, { ...owner, online: true, transport })).resolves.toMatchObject({ status: "ACCEPTED", synthetic: false });
    expect(outboxStatus(root).messages.find((item) => item.id === row.id)).toMatchObject({ provider: { id: "resend-fixture", synthetic: false }, history: expect.arrayContaining([expect.objectContaining({ event: "INJECTED_ACCEPTED" })]) });
  });
});

describe("injected Resend adapter", () => {
  const request = { idempotencyKey: "a".repeat(64), recipient: RECIPIENT, sender: SENDER, text: "local fixture", provider: null };
  it("uses fixed HTTPS, redirect refusal, immutable idempotency, required subject, and never ambient fetch", async () => {
    const fetch = async (url, init) => { expect(url).toBe("https://api.resend.com/emails"); expect(init.redirect).toBe("error"); expect(init.headers["Idempotency-Key"]).toBe(request.idempotencyKey); expect(JSON.parse(init.body)).toMatchObject({ subject: "CatalystCash catalog-control notification", to: [RECIPIENT] }); return new Response(JSON.stringify({ id: "resend-fixture-1" }), { status: 200 }); };
    await expect(createResendEmailTransport({ fetch, authorization: "fixture authorization" }).send(request)).resolves.toEqual({ kind: "ACCEPTED", providerId: "resend-fixture-1" });
  });
  it.each([[429, "TRANSIENT", "17", { kind: "TRANSIENT", retryAfterMs: 17_000 }], [429, "TRANSIENT", "invalid", { kind: "TRANSIENT" }], [409, "UNKNOWN", null, { kind: "UNKNOWN" }], [401, "PERMANENT_AUTH", null, { kind: "PERMANENT_AUTH" }], [400, "PERMANENT_RECIPIENT", null, { kind: "PERMANENT_RECIPIENT" }], [500, "UNKNOWN", null, { kind: "UNKNOWN" }]])("types status %i as %s without retaining a provider body", async (status, _kind, retryAfter, expected) => {
    const transport = createResendEmailTransport({ fetch: async () => new Response(JSON.stringify({ error: "fixture" }), { status, headers: retryAfter === null ? {} : { "Retry-After": retryAfter } }), authorization: "fixture authorization" });
    await expect(transport.send(request)).resolves.toEqual(expected);
  });
});
