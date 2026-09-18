// Fault injection is local/synthetic; no live provider or execution authority.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { afterEach, expect, it, vi } from "vitest";
import { initializeOutbox, outboxStatus, publishTask, wakeOutbox } from "./freshness-notification-outbox.mjs";

const NOW = "2026-09-18T13:00:00.000Z";
const options = { owner: "synthetic-crash-owner", epoch: 1, now: NOW };
const roots = [];
const transport = (kind, providerId = "synthetic-crash-provider") => ({ mode: "SYNTHETIC", send: async () => ({ kind, providerId }), reconcile: async () => ({ kind, providerId }) });
function setup(publish = true) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "notification-crash-")));
  roots.push(root);
  initializeOutbox(root, options.owner);
  const task = { ...options, group: "daily:2026-09-18", members: ["evt-synthetic-crash"], text: "Synthetic fault injection task." };
  return { root, task, row: publish ? publishTask(root, task) : null };
}
const wake = (root, adapter, extra = {}) => wakeOutbox(root, { ...options, online: true, transport: adapter, ...extra });
afterEach(() => { vi.restoreAllMocks(); for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

it("artifact publication crash leaves only a harmless orphan, replay publishes the same exact task", () => {
  const { root, task } = setup(false);
  const rename = fs.renameSync;
  const injected = vi.spyOn(fs, "renameSync").mockImplementation((from, to) => {
    if (to === path.join(root, "outbox.json")) throw new Error("SYNTHETIC_CRASH_BEFORE_INDEX_RENAME");
    return rename(from, to);
  });
  expect(() => publishTask(root, task)).toThrow("SYNTHETIC_CRASH_BEFORE_INDEX_RENAME");
  injected.mockRestore();
  expect(outboxStatus(root).messages).toEqual([]);
  const artifactNames = fs.readdirSync(path.join(root, "tasks"));
  expect(artifactNames).toHaveLength(1);
  const row = publishTask(root, task);
  expect(artifactNames).toEqual([`${row.revision}.txt`]);
  expect(outboxStatus(root).messages).toHaveLength(1);
});

it("process exits after durable claim/dispatch; restart never resends until provider reconciliation", async () => {
  const { root, row } = setup();
  const moduleUrl = new URL("./freshness-notification-outbox.mjs", import.meta.url).href;
  const script = `import { wakeOutbox } from ${JSON.stringify(moduleUrl)}; await wakeOutbox(${JSON.stringify(root)}, { ...${JSON.stringify(options)}, online: true, transport: { mode: "SYNTHETIC", send: async () => { process.exit(23); }, reconcile: async () => ({ kind: "UNKNOWN" }) } });`;
  const child = spawnSync(process.execPath, ["--input-type=module", "-e", script], { encoding: "utf8", timeout: 10_000 });
  expect(child.status).toBe(23);
  expect(outboxStatus(root).messages[0]).toMatchObject({ status: "CLAIMED", attempts: 1 });
  expect((await wake(root, transport("ACCEPTED"), { now: "2027-01-01T00:00:00Z" })).status).toBe("NOT_DUE");
  expect((await wake(root, transport("ACCEPTED"), { reconcileId: row.id })).status).toBe("ACCEPTED");
  expect(outboxStatus(root).messages[0].attempts).toBe(1);
});

it("later contradictory reconciliation cannot erase provider acceptance or permit a resend", async () => {
  const { root, row } = setup();
  await wake(root, transport("ACCEPTED"));
  expect((await wake(root, transport("NOT_ACCEPTED"), { reconcileId: row.id })).status).toBe("ACCEPTED");
  expect((await wake(root, transport("DELIVERED", "different-provider"), { reconcileId: row.id })).status).toBe("ACCEPTED");
  expect((await wake(root, transport("ACCEPTED"))).status).toBe("NOT_DUE");
  expect(outboxStatus(root).messages[0].history.filter((item) => item.event === "RECONCILIATION_CONFLICT_NEEDS_ATTENTION")).toHaveLength(2);
  await wake(root, transport("DELIVERED"), { reconcileId: row.id });
  await wake(root, transport("BOUNCED"), { reconcileId: row.id });
  expect(outboxStatus(root).messages[0].provider).toMatchObject({ accepted: true, delivered: true, bounced: true });
});

it("completion is fenced by both token and owner epoch, without discarding the unresolved claim", async () => {
  for (const boundary of ["token", "epoch"]) {
    const { root } = setup();
    let finish;
    const pending = wake(root, { mode: "SYNTHETIC", send: () => new Promise((resolve) => { finish = resolve; }), reconcile: async () => ({ kind: "UNKNOWN" }) });
    const file = path.join(root, "outbox.json");
    const state = JSON.parse(fs.readFileSync(file, "utf8"));
    if (boundary === "token") state.messages[0].claim.token = "synthetic-replacement-token";
    else state.epoch += 1;
    fs.writeFileSync(file, JSON.stringify(state));
    finish({ kind: "ACCEPTED", providerId: "synthetic-stale" });
    await expect(pending).rejects.toThrow(boundary === "token" ? "STALE_CLAIM" : "STALE_OWNER");
    expect(outboxStatus(root).messages[0].status).toBe("CLAIMED");
  }
});

it("concurrent resend processes share one durable action identity", async () => {
  const { root, row } = setup();
  await wake(root, transport("ACCEPTED"));
  const moduleUrl = new URL("./freshness-notification-outbox.mjs", import.meta.url).href;
  const args = { ...options, id: row.id, actionKey: "same-concurrent-click", extraCopy: true, confirmed: true };
  const script = `import { manualResend } from ${JSON.stringify(moduleUrl)}; console.log(JSON.stringify(manualResend(${JSON.stringify(root)}, ${JSON.stringify(args)})));`;
  const invoke = () => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["--input-type=module", "-e", script], { stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    child.stdout.on("data", (data) => { output += data; });
    child.on("error", reject);
    child.on("close", (code) => code === 0 ? resolve(JSON.parse(output)) : reject(new Error("SYNTHETIC_RESEND_CHILD_FAILED")));
  });
  const results = await Promise.all([invoke(), invoke()]);
  expect(new Set(results.map((result) => result.id)).size).toBe(1);
  expect(results.filter((result) => result.deduplicated)).toHaveLength(1);
  expect(outboxStatus(root).messages).toHaveLength(2);
  expect(outboxStatus(root).actions).toHaveLength(1);
});

it.each([false, true])("A-B-A selection across process restarts preserves accepted=%s history", async (accepted) => {
  const { root, task, row } = setup();
  if (accepted) await wake(root, transport("ACCEPTED"));
  const second = publishTask(root, { ...task, text: "Synthetic revision B." });
  const moduleUrl = new URL("./freshness-notification-outbox.mjs", import.meta.url).href;
  const script = `import { publishTask } from ${JSON.stringify(moduleUrl)}; console.log(JSON.stringify(publishTask(${JSON.stringify(root)}, ${JSON.stringify(task)})));`;
  const child = spawnSync(process.execPath, ["--input-type=module", "-e", script], { encoding: "utf8", timeout: 10_000 });
  expect(child.status).toBe(0);
  expect(JSON.parse(child.stdout)).toMatchObject({ id: row.id, status: accepted ? "ACCEPTED" : "QUEUED" });
  const state = outboxStatus(root);
  expect(state.messages.find((item) => item.id === second.id).status).toBe("SUPERSEDED");
  expect(state.messages).toHaveLength(2);
  const result = await wake(root, transport("ACCEPTED"));
  expect(result.status).toBe(accepted ? "NOT_DUE" : "ACCEPTED");
  expect(outboxStatus(root).messages[0].attempts).toBe(1);
});
