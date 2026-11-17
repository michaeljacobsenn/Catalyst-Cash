// The scheduled production notification path, end to end, with an injected
// transport and disposable TEST credential state. Nothing here can reach a
// provider: `fetch` is a stub, the key is a fixture written under a temporary
// HOME, and every assertion is about what the durable outbox records.
//
// The simulated bridge is qualified elsewhere and refuses any non-fixture wake.
// This file covers the other half: the entrypoint an operator actually runs at
// 09:00, which must bind the same tuple, deliver from the same durable outbox,
// and refuse the fixture transport that the simulated bridge requires.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { productionNotificationBridge } from "./freshness-maintenance-bridge.mjs";
import { digest, initializeOutbox, outboxStatus, publishTask } from "./freshness-notification-outbox.mjs";

const sha256File = (file) => digest(fs.readFileSync(file));

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const NOW = "2026-09-21T13:00:00.000Z";
const OWNER = "production-notification-owner";
const KEY = "re_TESTFIXTUREKEY_not_a_real_credential";
const TUPLE = { digest: "f".repeat(64) };

let root;
let home;
let previousHome;

// A stage is a verified selection plus a tuple over it. Both are injected here:
// this file is about what happens *after* the binding holds, and the binding
// itself is proved against a real stage by the exact harness.
function stageBinding(overrides = {}) {
  return {
    verifySelection: vi.fn(async () => ({
      selectionHash: "1".repeat(64), directory: root,
      manifestFile: path.join(root, "manifest.json"), app: { checkout: REPO },
    })),
    verifyTuple: vi.fn(() => ({ digest: TUPLE.digest })),
    ...overrides,
  };
}

function credentialReference(name = "catalystcash-freshness-resend") {
  const directory = path.join(home, ".config/catalystcash/freshness");
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const file = path.join(directory, name);
  fs.writeFileSync(file, `${KEY}\n`, { mode: 0o600 });
  return `file:${file}`;
}

/** One provider response, and every request the transport actually made. */
function stubFetch(responses) {
  const calls = [];
  const queue = [...responses];
  return Object.assign(async (url, init) => {
    calls.push({ url, init });
    const next = queue.length > 1 ? queue.shift() : queue[0];
    if (typeof next === "function") return next();
    return new Response(JSON.stringify(next.body ?? {}), { status: next.status ?? 200, headers: next.headers ?? {} });
  }, { calls });
}

const wake = (extra = []) => ["wake", "--root", root, "--owner", OWNER, "--epoch", "1",
  "--now", NOW, "--online", "true", "--transport", "resend", "--credential-ref", credentialReference(), ...extra];

const run = (args, fetch, binding = stageBinding()) =>
  productionNotificationBridge({ stage: root, args, fetch, ...binding });

beforeEach(() => {
  // Inside the checkout: the CLI requires a durable workspace root under the
  // implementation it is bound to, which is the whole point of the binding.
  root = fs.realpathSync(fs.mkdtempSync(path.join(REPO, ".tmp-production-notification-")));
  previousHome = process.env.HOME;
  home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "production-notification-home-")));
  process.env.HOME = home;
  fs.writeFileSync(path.join(root, "manifest.json"), JSON.stringify({ localMaintenanceTuple: TUPLE }));
  initializeOutbox(root, OWNER);
});

afterEach(() => {
  if (previousHome === undefined) delete process.env.HOME; else process.env.HOME = previousHome;
  fs.rmSync(root, { recursive: true, force: true });
  fs.rmSync(home, { recursive: true, force: true });
  vi.restoreAllMocks();
});

const publish = (group, members, text, urgent = false) =>
  publishTask(root, { owner: OWNER, epoch: 1, now: NOW, group, members, text, urgent });

describe("the scheduled notification path binds before it delivers", () => {
  it("verifies the selection and the exact tuple, and reports no authority or credit", async () => {
    publish("daily:2026-09-21", ["evt-routine"], "routine digest");
    const binding = stageBinding();
    const fetch = stubFetch([{ body: { id: "provider-1" } }]);
    const result = await run(wake(), fetch, binding);

    expect(binding.verifySelection).toHaveBeenCalledWith(root, "wake");
    expect(binding.verifyTuple).toHaveBeenCalledOnce();
    expect(result.binding).toEqual({ digest: TUPLE.digest });
    expect(result).toMatchObject({ mode: "PRODUCTION_NOTIFICATION", authority: "NONE", enabled: false, operationalCredit: "NONE" });
    expect(result.outcome).toMatchObject({ status: "ACCEPTED", attempted: 1, synthetic: false, transport: "RESEND" });
    // The tuple binds the code, not the durable state, so the run names the
    // outbox it dispatched: a receipt that does not is evidence about nothing.
    expect(result.outbox).toMatchObject({ root, owner: OWNER, epoch: 1, transportMode: "INJECTED" });
    // The durable state is named by its bytes, before and after, so the receipt
    // does not depend on re-reading a file a concurrent owner may have moved.
    expect(result.outbox.stateBefore).toMatch(/^[a-f0-9]{64}$/);
    expect(result.outbox.stateAfter).toBe(sha256File(path.join(root, "outbox.json")));
    expect(result.outbox.stateAfter).not.toBe(result.outbox.stateBefore);
  });

  it("refuses to dispatch an outbox it cannot name, and one it was not told to dispatch", async () => {
    publish("daily:2026-09-21", ["evt-routine"], "routine digest");
    const fetch = stubFetch([{ body: { id: "provider-1" } }]);
    const rootless = wake().filter((value, index, all) => value !== "--root" && all[index - 1] !== "--root");
    await expect(run(rootless, fetch)).rejects.toThrow("PRODUCTION_OUTBOX_ROOT_REQUIRED");

    const doubled = [...wake(), "--root", root];
    await expect(run(doubled, fetch)).rejects.toThrow("PRODUCTION_OUTBOX_ROOT_REQUIRED");

    const missing = wake();
    missing[missing.indexOf(root)] = path.join(root, "absent");
    await expect(run(missing, fetch)).rejects.toThrow("PRODUCTION_OUTBOX_ROOT_UNRESOLVED");

    const empty = fs.realpathSync(fs.mkdtempSync(path.join(REPO, ".tmp-production-notification-")));
    try {
      const uninitialized = wake();
      uninitialized[uninitialized.indexOf(root)] = empty;
      await expect(run(uninitialized, fetch)).rejects.toThrow("PRODUCTION_OUTBOX_NOT_INITIALIZED");
    } finally { fs.rmSync(empty, { recursive: true, force: true }); }

    const elsewhere = fs.realpathSync(fs.mkdtempSync(path.join(REPO, ".tmp-production-notification-")));
    try {
      await expect(productionNotificationBridge({ stage: root, args: wake(), expectedRoot: elsewhere, fetch, ...stageBinding() }))
        .rejects.toThrow("PRODUCTION_OUTBOX_ROOT_MISMATCH");
    } finally { fs.rmSync(elsewhere, { recursive: true, force: true }); }
    expect(fetch.calls).toHaveLength(0);
    expect(outboxStatus(root).messages[0].status).toBe("QUEUED");
  });

  it("delivers nothing when the tuple does not verify", async () => {
    publish("daily:2026-09-21", ["evt-routine"], "routine digest");
    const fetch = stubFetch([{ body: { id: "provider-1" } }]);
    const binding = stageBinding({ verifyTuple: vi.fn(() => { throw new Error("TRACKED_INPUT_DRIFT"); }) });
    await expect(run(wake(), fetch, binding)).rejects.toThrow("TRACKED_INPUT_DRIFT");
    expect(fetch.calls).toHaveLength(0);
    expect(outboxStatus(root).messages[0].status).toBe("QUEUED");
  });
});

describe("fixture and production modes cannot be confused", () => {
  it.each([
    [["--fake-result", "ACCEPTED"], "PRODUCTION_TRANSPORT_REQUIRED"],
    [["--fake-provider-id", "provider-x"], "PRODUCTION_TRANSPORT_REQUIRED"],
    [["--fake-retry-after-ms", "1000"], "PRODUCTION_TRANSPORT_REQUIRED"],
  ])("refuses a fixture flag on the production entrypoint (%s)", async (extra, code) => {
    publish("daily:2026-09-21", ["evt-routine"], "routine digest");
    const fetch = stubFetch([{ body: { id: "provider-1" } }]);
    await expect(run(wake(extra), fetch)).rejects.toThrow(code);
    expect(fetch.calls).toHaveLength(0);
  });

  it("refuses a wake with no transport, and any command that is not a notification command", async () => {
    const fetch = stubFetch([{ body: { id: "provider-1" } }]);
    await expect(run(["wake", "--root", root, "--owner", OWNER, "--epoch", "1", "--now", NOW, "--online", "true"], fetch))
      .rejects.toThrow("PRODUCTION_TRANSPORT_REQUIRED");
    await expect(run(["scoped-run", "--scoped-input", path.join(root, "input.json")], fetch))
      .rejects.toThrow("PRODUCTION_NOTIFICATION_COMMAND_REQUIRED");
    await expect(run(["enqueue", "--root", root], fetch)).rejects.toThrow("PRODUCTION_NOTIFICATION_COMMAND_REQUIRED");
  });

  it("seals the outbox to the transport that first drove it, in both directions", async () => {
    // A fixture run and a production run must never share durable state: an
    // UNKNOWN fixture result leaves no provider row behind, so without this the
    // same outbox could be exercised and then sent for real.
    const { wakeOutbox } = await import("./freshness-notification-outbox.mjs");
    publish("daily:2026-09-21", ["evt-routine"], "routine digest");
    await wakeOutbox(root, { owner: OWNER, epoch: 1, now: NOW, online: true,
      transport: { mode: "SYNTHETIC", send: async () => ({ kind: "UNKNOWN" }), reconcile: async () => ({ kind: "UNKNOWN" }) } });
    expect(outboxStatus(root).transportMode).toBe("SYNTHETIC");

    const fetch = stubFetch([{ body: { id: "provider-1" } }]);
    await expect(run(wake(), fetch)).rejects.toThrow("OUTBOX_TRANSPORT_MODE_CONFLICT");
    expect(fetch.calls).toHaveLength(0);
    expect(outboxStatus(root).transportMode).toBe("SYNTHETIC");

    const other = fs.realpathSync(fs.mkdtempSync(path.join(REPO, ".tmp-production-notification-")));
    try {
      fs.writeFileSync(path.join(other, "manifest.json"), JSON.stringify({ localMaintenanceTuple: TUPLE }));
      initializeOutbox(other, OWNER);
      publishTask(other, { owner: OWNER, epoch: 1, now: NOW, group: "daily:2026-09-21", members: ["evt-routine"], text: "routine digest" });
      const sent = stubFetch([{ body: { id: "provider-2" } }]);
      const production = wake();
      production[production.indexOf(root)] = other;
      const dispatched = await productionNotificationBridge({ stage: root, args: production, expectedRoot: other, fetch: sent, ...stageBinding() });
      expect(dispatched.outbox.root).toBe(other);
      expect(outboxStatus(other).transportMode).toBe("INJECTED");
      await expect(wakeOutbox(other, { owner: OWNER, epoch: 1, now: NOW, online: true,
        transport: { mode: "SYNTHETIC", send: async () => ({ kind: "ACCEPTED", providerId: "fixture" }), reconcile: async () => ({ kind: "UNKNOWN" }) } }))
        .rejects.toThrow("OUTBOX_TRANSPORT_MODE_CONFLICT");
    } finally { fs.rmSync(other, { recursive: true, force: true }); }
  });
});

describe("the credential is a reference, and stays one", () => {
  it("authorizes the provider call without the secret entering arguments, results or state", async () => {
    publish("daily:2026-09-21", ["evt-routine"], "routine digest");
    const fetch = stubFetch([{ body: { id: "provider-1" } }]);
    const args = wake();
    const result = await run(args, fetch);

    expect(fetch.calls[0].init.headers.Authorization).toBe(`Bearer ${KEY}`);
    expect(JSON.stringify(result)).not.toContain(KEY);
    expect(result.outcome.credential).toBe("file:.config/catalystcash/freshness/catalystcash-freshness-resend");
    // Nothing the run wrote anywhere under the maintenance root carries the key.
    const written = [];
    const walk = (directory) => {
      for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
        const child = path.join(directory, entry.name);
        if (entry.isDirectory()) walk(child); else written.push(fs.readFileSync(child, "utf8"));
      }
    };
    walk(root);
    expect(written).not.toHaveLength(0);
    for (const contents of written) expect(contents).not.toContain(KEY);
    // What travelled is the header the resolver built from the reference; the
    // reference itself is a path, and the description derived from it is not the key.
    expect(fetch.calls[0].init.headers.Authorization).not.toBe(result.outcome.credential);
    expect(result.outcome.credential).not.toContain(KEY.slice(3));
  });

  it("refuses a credential file anything else can read, without naming its contents", async () => {
    publish("daily:2026-09-21", ["evt-routine"], "routine digest");
    const reference = credentialReference();
    fs.chmodSync(fileURLToPath(new URL(`file://${reference.slice(5)}`)), 0o644);
    const fetch = stubFetch([{ body: { id: "provider-1" } }]);
    const args = wake();
    await expect(run(args, fetch)).rejects.toThrow("CREDENTIAL_FILE_MODE_TOO_OPEN");
    expect(fetch.calls).toHaveLength(0);
  });
});

describe("it processes the intended durable outbox", () => {
  it("sends the urgent row first and keeps the routine digest for the next wake", async () => {
    publish("daily:2026-09-21", ["evt-routine"], "routine digest");
    const urgent = publish("evt-urgent", ["evt-urgent"], "urgent actionable alert", true);
    const fetch = stubFetch([{ body: { id: "provider-urgent" } }, { body: { id: "provider-routine" } }]);

    const first = await run(wake(), fetch);
    expect(first.outcome.id).toBe(urgent.id);
    expect(JSON.parse(fetch.calls[0].init.body)).toMatchObject({ to: ["michaeljacobsenn@gmail.com"], from: "catalog@catalystcash.app" });
    expect(JSON.parse(fetch.calls[0].init.body).text).toContain("urgent actionable alert");

    const second = await run(wake(), fetch);
    expect(second.outcome.status).toBe("ACCEPTED");
    expect(JSON.parse(fetch.calls[1].init.body).text).toContain("routine digest");
    expect(outboxStatus(root).messages.map((row) => row.status)).toEqual(["ACCEPTED", "ACCEPTED"]);
  });

  it("reads a task back through the same entrypoint without a transport", async () => {
    const row = publish("daily:2026-09-21", ["evt-routine"], "routine digest");
    const copied = await run(["copy", "--root", root, "--id", row.id], stubFetch([]));
    expect(copied.outcome.text).toContain("routine digest");
    expect(copied.mode).toBe("PRODUCTION_NOTIFICATION");
    const status = await run(["status", "--root", root], stubFetch([]));
    expect(status.outcome.messages).toHaveLength(1);
  });
});

describe("acceptance, delivery and bounce stay distinct", () => {
  it("records provider acceptance, then delivery, then keeps a later bounce visible", async () => {
    const row = publish("daily:2026-09-21", ["evt-routine"], "routine digest");
    const accepted = await run(wake(), stubFetch([{ body: { id: "provider-1" } }]));
    expect(accepted.outcome.status).toBe("ACCEPTED");

    const delivered = await run(wake(["--reconcile-id", row.id]),
      stubFetch([{ body: { id: "provider-1", last_event: "delivered" } }]));
    expect(delivered.outcome.status).toBe("DELIVERED");

    const bounced = await run(wake(["--reconcile-id", row.id]),
      stubFetch([{ body: { id: "provider-1", last_event: "bounced" } }]));
    expect(bounced.outcome.status).toBe("BOUNCED");
    const stored = outboxStatus(root).messages.find((item) => item.id === row.id);
    expect(stored.provider).toMatchObject({ id: "provider-1", accepted: true, delivered: true, bounced: true, synthetic: false });
    expect(stored.history.map((item) => item.event)).toEqual(expect.arrayContaining([
      "INJECTED_ACCEPTED", "INJECTED_DELIVERED", "INJECTED_BOUNCED",
    ]));
  });

  it("does not turn a 200 without a provider id into acceptance", async () => {
    publish("daily:2026-09-21", ["evt-routine"], "routine digest");
    const result = await run(wake(), stubFetch([{ body: { accepted: true } }]));
    expect(result.outcome.status).toBe("UNKNOWN");
    expect(outboxStatus(root).messages[0].provider).toBeNull();
  });
});

describe("timeout, UNKNOWN reconciliation, bounded retries and manual resend", () => {
  it("leaves a timed-out send UNKNOWN and refuses a blind resend until it is reconciled", async () => {
    const row = publish("daily:2026-09-21", ["evt-routine"], "routine digest");
    const timeout = stubFetch([() => { throw new Error("fixture timeout"); }]);
    expect((await run(wake(), timeout)).outcome).toMatchObject({ status: "UNKNOWN", id: row.id });
    expect(outboxStatus(root).messages[0]).toMatchObject({ status: "UNKNOWN", requestIdentity: row.id, attempts: 1 });

    // Not due again: the ambiguous row is never re-sent by an ordinary wake.
    expect((await run(wake(), stubFetch([{ body: { id: "provider-1" } }]))).outcome).toMatchObject({ status: "NOT_DUE", attempted: 0 });
    await expect(run(["resend", "--root", root, "--owner", OWNER, "--epoch", "1", "--now", NOW,
      "--id", row.id, "--action-key", "manual-1"], stubFetch([]))).rejects.toThrow("RETRY_FAILED_ONLY_RECONCILE_UNKNOWN");

    // Reconciliation re-posts under the original Idempotency-Key, which the
    // provider deduplicates: one identity, never a second copy.
    const reconciled = stubFetch([{ body: { id: "provider-1" } }]);
    expect((await run(wake(["--reconcile-id", row.id]), reconciled)).outcome.status).toBe("ACCEPTED");
    expect(reconciled.calls[0].init.headers["Idempotency-Key"]).toBe(row.id);
    expect(outboxStatus(root).messages[0].attempts).toBe(1);
  });

  it("refuses a reconcile once the provider deduplication window has closed", async () => {
    const row = publish("daily:2026-09-21", ["evt-routine"], "routine digest");
    await run(wake(), stubFetch([() => { throw new Error("fixture timeout"); }]));
    const late = wake(["--reconcile-id", row.id]);
    late[late.indexOf(NOW)] = "2026-09-22T13:00:00.000Z";
    await expect(run(late, stubFetch([{ body: { id: "provider-1" } }])))
      .rejects.toThrow("RECONCILE_OUTSIDE_PROVIDER_IDEMPOTENCY_WINDOW");
  });

  it("backs off a transient failure on the durable ladder and honours a manual retry", async () => {
    const row = publish("daily:2026-09-21", ["evt-routine"], "routine digest");
    const transient = stubFetch([{ status: 429, body: { error: "rate" }, headers: { "Retry-After": "17" } }]);
    expect((await run(wake(), transient)).outcome.status).toBe("RETRY");
    const stored = outboxStatus(root).messages[0];
    expect(stored).toMatchObject({ status: "RETRY", retryOrdinal: 1, attempts: 1 });
    expect(Date.parse(stored.nextAt)).toBeGreaterThan(Date.parse(NOW));

    // Not due yet, and a manual retry is an intent, not a send.
    expect((await run(wake(), stubFetch([{ body: { id: "provider-1" } }]))).outcome).toMatchObject({ status: "NOT_DUE", attempted: 0 });
    const manual = await run(["resend", "--root", root, "--owner", OWNER, "--epoch", "1", "--now", NOW,
      "--id", row.id, "--action-key", "manual-1"], stubFetch([]));
    expect(manual.outcome).toEqual({ id: row.id, deduplicated: false });
    const repeated = await run(["resend", "--root", root, "--owner", OWNER, "--epoch", "1", "--now", NOW,
      "--id", row.id, "--action-key", "manual-1"], stubFetch([]));
    expect(repeated.outcome).toEqual({ id: row.id, deduplicated: true });
  });

  it("stops retrying after the ladder is exhausted instead of sending forever", async () => {
    const row = publish("daily:2026-09-21", ["evt-routine"], "routine digest");
    const { RETRY_MS } = await import("./freshness-notification-outbox.mjs");
    let at = Date.parse(NOW);
    const statuses = [];
    for (let attempt = 0; attempt <= RETRY_MS.length; attempt += 1) {
      const args = wake();
      args[args.indexOf(NOW)] = new Date(at).toISOString();
      const result = await run(args, stubFetch([{ status: 429, body: { error: "rate" } }]));
      statuses.push(result.outcome.status);
      at = Date.parse(outboxStatus(root).messages[0].nextAt) + 1000;
    }
    // Five backoffs, then the ladder ends in a state a person has to look at —
    // never an unbounded resend loop against the provider.
    expect(statuses).toEqual([...Array(RETRY_MS.length).fill("RETRY"), "NEEDS_ATTENTION"]);
    const final = outboxStatus(root).messages.find((item) => item.id === row.id);
    expect(final).toMatchObject({ status: "NEEDS_ATTENTION", retryOrdinal: RETRY_MS.length, attempts: RETRY_MS.length + 1 });
    expect(final.history.map((item) => item.event)).toContain("RETRIES_EXHAUSTED");
    expect((await run(wake(), stubFetch([{ body: { id: "provider-1" } }]))).outcome)
      .toMatchObject({ status: "NOT_DUE", attempted: 0 });
  });
});

describe("no duplicate send across concurrent execution or restart", () => {
  it("claims once when two wakes overlap", async () => {
    publish("daily:2026-09-21", ["evt-routine"], "routine digest");
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    const fetch = stubFetch([async () => { await held; return new Response(JSON.stringify({ id: "provider-1" }), { status: 200 }); }]);
    const first = run(wake(), fetch);
    const second = await run(wake(), stubFetch([{ body: { id: "provider-2" } }]));
    expect(second.outcome).toMatchObject({ status: "NOT_DUE", attempted: 0 });
    release();
    expect((await first).outcome.status).toBe("ACCEPTED");
    expect(fetch.calls).toHaveLength(1);
    expect(outboxStatus(root).messages[0].attempts).toBe(1);
  });

  it("never resends a row a dead process already claimed until it is reconciled", async () => {
    const row = publish("daily:2026-09-21", ["evt-routine"], "routine digest");
    const bridgeUrl = new URL("./freshness-maintenance-bridge.mjs", import.meta.url).href;
    const args = wake();
    const script = `
      import { productionNotificationBridge } from ${JSON.stringify(bridgeUrl)};
      await productionNotificationBridge({
        stage: ${JSON.stringify(root)}, args: ${JSON.stringify(args)},
        verifySelection: async () => ({ selectionHash: "1".repeat(64), directory: ${JSON.stringify(root)},
          manifestFile: ${JSON.stringify(path.join(root, "manifest.json"))}, app: { checkout: ${JSON.stringify(REPO)} } }),
        verifyTuple: () => ({ digest: ${JSON.stringify(TUPLE.digest)} }),
        fetch: async () => { process.exit(23); },
      });`;
    const child = spawnSync(process.execPath, ["--input-type=module", "-e", script],
      { encoding: "utf8", timeout: 20_000, env: { ...process.env, HOME: home } });
    expect(child.status).toBe(23, child.stderr);
    expect(outboxStatus(root).messages[0]).toMatchObject({ status: "CLAIMED", attempts: 1 });

    const after = stubFetch([{ body: { id: "provider-1" } }]);
    expect((await run(wake(), after)).outcome).toMatchObject({ status: "NOT_DUE", attempted: 0 });
    expect(after.calls).toHaveLength(0);
    expect((await run(wake(["--reconcile-id", row.id]), stubFetch([{ body: { id: "provider-1" } }]))).outcome.status).toBe("ACCEPTED");
    expect(outboxStatus(root).messages[0].attempts).toBe(1);
  });
});
