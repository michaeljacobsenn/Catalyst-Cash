// Synthetic transport tests: no email, credentials, acquisition or delivery proof.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { copyTask, initializeOutbox, manualResend, outboxStatus, publishTask, RETRY_MS, wakeOutbox } from "./freshness-notification-outbox.mjs";

const NOW = "2026-09-18T13:00:00.000Z";
const OWNER = { owner: "synthetic-owner", epoch: 1, now: NOW };
const roots = [];
function setup() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "notification-test-")));
  roots.push(root);
  initializeOutbox(root, OWNER.owner);
  const row = publishTask(root, { ...OWNER, group: "daily:2026-09-18", members: ["evt-synthetic-two", "evt-synthetic-one"], text: "Synthetic local task." });
  return { root, row };
}
function adapter(result, calls = []) {
  return { mode: "SYNTHETIC", send: async (request) => { calls.push(request.idempotencyKey); return result; }, reconcile: async () => result };
}
const wake = (root, transport, extra = {}) => wakeOutbox(root, { ...OWNER, online: true, transport, ...extra });
const rowAt = (root) => outboxStatus(root).messages[0];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

describe("local notification durable boundary", () => {
  it("publishes an immutable ordered task, replays identity, permits offline copy and refuses a second initialization", async () => {
    const { root, row } = setup();
    expect(row.members).toEqual(["evt-synthetic-one", "evt-synthetic-two"]);
    const replay = publishTask(root, { ...OWNER, group: row.group, members: [...row.members].reverse(), text: "Synthetic local task." });
    expect(replay.id).toBe(row.id);
    expect(copyTask(root, row.id)).toContain("Synthetic local task.");
    expect(await wake(root, null)).toEqual({ status: "TRANSPORT_UNCONFIGURED", attempted: 0 });
    expect(await wake(root, adapter({ kind: "ACCEPTED", providerId: "fake-1" }), { online: false })).toEqual({ status: "OFFLINE", attempted: 0 });
    expect(rowAt(root).attempts).toBe(0);
    expect(() => initializeOutbox(root, OWNER.owner)).toThrow("OUTBOX_ALREADY_EXISTS");
  });
  it("allows initial plus exactly five bounded jittered retries then visible exhaustion across reloads", async () => {
    const { root } = setup();
    const calls = [];
    let now = NOW;
    for (let index = 0; index < 6; index += 1) {
      const result = await wake(root, adapter({ kind: "TRANSIENT" }, calls), { now });
      const persisted = rowAt(root);
      expect(persisted.attempts).toBe(index + 1);
      if (index < 5) {
        expect(result.status).toBe("RETRY");
        const wait = Date.parse(persisted.nextAt) - Date.parse(now);
        expect(wait).toBeGreaterThan(RETRY_MS[index]);
        expect(wait).toBeLessThanOrEqual(RETRY_MS[index] * 1.1);
        expect((await wake(root, adapter({ kind: "TRANSIENT" }, calls), { now })).status).toBe("NOT_DUE");
        now = persisted.nextAt;
      } else expect(result.status).toBe("NEEDS_ATTENTION");
    }
    expect(calls).toHaveLength(6);
    expect(new Set(calls).size).toBe(1);
    expect((await wake(root, adapter({ kind: "TRANSIENT" }, calls), { now: "2026-09-30T00:00:00Z" })).status).toBe("NOT_DUE");
  });
  it.each(["PERMANENT_AUTH", "PERMANENT_RECIPIENT"])("stops automatic retry on %s", async (kind) => {
    const { root } = setup();
    expect((await wake(root, adapter({ kind }))).status).toBe("NEEDS_ATTENTION");
    expect((await wake(root, adapter({ kind }), { now: "2026-10-01T00:00:00Z" })).status).toBe("NOT_DUE");
  });
  it.each([-1, NaN, Infinity, 86_400_001, "60"])("rejects invalid Retry-After %s without early retry", async (retryAfterMs) => {
    const { root } = setup();
    expect((await wake(root, adapter({ kind: "TRANSIENT", retryAfterMs }))).status).toBe("NEEDS_ATTENTION");
  });
  it("honors persisted Retry-After, manual intent cannot shorten it; concurrent action keys deduplicate", async () => {
    const { root, row } = setup();
    await wake(root, adapter({ kind: "TRANSIENT", retryAfterMs: 600_000 }));
    const next = rowAt(root).nextAt;
    const options = { ...OWNER, id: row.id, actionKey: "click-1" };
    expect(manualResend(root, options)).toEqual({ id: row.id, deduplicated: false });
    expect(manualResend(root, options)).toEqual({ id: row.id, deduplicated: true });
    expect(rowAt(root).nextAt).toBe(next);
    expect(() => manualResend(root, { ...options, extraCopy: true, confirmed: true })).toThrow("ACTION_KEY_CONFLICT");
    expect((await wake(root, adapter({ kind: "ACCEPTED", providerId: "fake-1" }), { now: next })).status).toBe("ACCEPTED");
    expect(rowAt(root).attempts).toBe(2);
    expect(rowAt(root).provider).toMatchObject({ accepted: true, delivered: false, bounced: false, synthetic: true });
  });
  it("timeout remains UNKNOWN until reconciliation; acceptance is not delivery and explicit additional copy is distinct", async () => {
    const { root, row } = setup();
    const calls = [];
    const transport = adapter({ kind: "UNKNOWN" }, calls);
    expect((await wake(root, transport)).status).toBe("UNKNOWN");
    expect((await wake(root, transport, { now: "2026-10-01T00:00:00Z" })).status).toBe("NOT_DUE");
    expect(() => manualResend(root, { ...OWNER, id: row.id, actionKey: "unknown-click" })).toThrow("RETRY_FAILED_ONLY_RECONCILE_UNKNOWN");
    expect((await wake(root, adapter({ kind: "ACCEPTED", providerId: "fake-2" }), { reconcileId: row.id })).status).toBe("ACCEPTED");
    expect(calls).toEqual([row.id]);
    expect(rowAt(root).provider.delivered).toBe(false);
    expect(() => manualResend(root, { ...OWNER, id: row.id, actionKey: "copy-no", extraCopy: true })).toThrow("CONFIRMED_ACCEPTED_COPY_REQUIRED");
    const copy = manualResend(root, { ...OWNER, id: row.id, actionKey: "copy-yes", extraCopy: true, confirmed: true });
    expect(copy.id).not.toBe(row.id);
    expect(manualResend(root, { ...OWNER, id: row.id, actionKey: "copy-yes", extraCopy: true, confirmed: true }).id).toBe(copy.id);
    expect(outboxStatus(root).messages).toHaveLength(2);
    expect((await wake(root, adapter({ kind: "BOUNCED", providerId: "fake-2" }), { reconcileId: row.id })).status).toBe("BOUNCED");
    expect(rowAt(root).provider).toMatchObject({ accepted: true, delivered: false, bounced: true });
  });
  it("persists claim before asynchronous send, suppresses parallel wake and refuses live-claim reconciliation", async () => {
    const { root, row } = setup();
    let finish;
    const transport = { mode: "SYNTHETIC", send: () => new Promise((resolve) => { finish = resolve; }), reconcile: async () => ({ kind: "ACCEPTED", providerId: "fake-3" }) };
    const pending = wake(root, transport);
    expect(rowAt(root).status).toBe("CLAIMED");
    expect(fs.existsSync(path.join(root, "execution.lock"))).toBe(false);
    expect((await wake(root, transport)).status).toBe("NOT_DUE");
    await expect(wake(root, transport, { reconcileId: row.id })).rejects.toThrow("CLAIM_OWNER_STILL_ACTIVE");
    finish({ kind: "ACCEPTED", providerId: "fake-3" });
    expect((await pending).status).toBe("ACCEPTED");
    expect(rowAt(root).status).toBe("ACCEPTED");
    expect(rowAt(root).attempts).toBe(1);
  });
  it("requires explicit negative reconciliation before retry and tracks later delivery", async () => {
    const { root, row } = setup();
    await wake(root, adapter({ kind: "UNKNOWN" }));
    await wake(root, adapter({ kind: "NOT_ACCEPTED" }), { reconcileId: row.id });
    expect(rowAt(root).status).toBe("RETRY");
    await wake(root, adapter({ kind: "ACCEPTED", providerId: "fake-4" }), { now: rowAt(root).nextAt });
    await wake(root, adapter({ kind: "DELIVERED", providerId: "fake-4" }), { reconcileId: row.id });
    expect(rowAt(root).provider).toMatchObject({ accepted: true, delivered: true, bounced: false });
  });
  it("blocks missing/tampered artifacts, stale owner, malformed state and live adapters", async () => {
    const { root, row } = setup();
    await expect(wake(root, { mode: "LIVE" })).rejects.toThrow("LIVE_TRANSPORT_PROHIBITED");
    await expect(wake(root, adapter({ kind: "UNKNOWN" }), { epoch: 2 })).rejects.toThrow("STALE_OWNER");
    const file = path.join(root, "tasks", `${row.revision}.txt`);
    const original = fs.readFileSync(file);
    fs.writeFileSync(file, "altered fixture");
    await expect(wake(root, adapter({ kind: "UNKNOWN" }))).rejects.toThrow("ARTIFACT_HASH_MISMATCH");
    fs.writeFileSync(file, original);
    fs.unlinkSync(file);
    await expect(wake(root, adapter({ kind: "UNKNOWN" }))).rejects.toThrow();
    expect(rowAt(root).attempts).toBe(0);
    fs.writeFileSync(path.join(root, "outbox.json"), "{}");
    expect(() => outboxStatus(root)).toThrow("INVALID_OUTBOX");
  });
  it("retains superseded unsent revision audit and dispatches at most one due message", async () => {
    const { root, row } = setup();
    const replacement = publishTask(root, { ...OWNER, group: row.group, members: row.members, text: "Changed synthetic task." });
    publishTask(root, { ...OWNER, group: "evt-urgent-one", members: ["evt-urgent-one"], text: "Urgent synthetic task.", urgent: true });
    expect(rowAt(root).status).toBe("SUPERSEDED");
    expect(copyTask(root, row.id)).toContain("Synthetic local task.");
    const calls = [];
    await wake(root, adapter({ kind: "ACCEPTED", providerId: "fake-urgent" }, calls));
    expect(calls).toHaveLength(1);
    expect(calls[0]).not.toBe(replacement.id);
    expect(outboxStatus(root).messages.find((item) => item.id === replacement.id).status).toBe("QUEUED");
  });
});
