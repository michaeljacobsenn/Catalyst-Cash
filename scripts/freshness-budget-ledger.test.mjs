import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  BUDGET_OUTCOME as OUTCOME, budgetState, releaseReservation, reserveBudget, settleReservation,
} from "./freshness-budget-ledger.mjs";

const MODULE_URL = new URL("./freshness-budget-ledger.mjs", import.meta.url).href;
const START = Date.parse("2026-09-06T00:00:00.000Z");
let directory;
let children;

beforeEach(() => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), "budget-ledger-"));
  children = [];
});

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(children.map((child) => new Promise((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) return resolve();
    child.once("exit", resolve);
    child.kill("SIGKILL");
  })));
  fs.rmSync(directory, { recursive: true, force: true });
});

const reserve = (overrides = {}) => reserveBudget({
  directory, runnerId: "runner", requestId: "work-1", estimate: 60, limit: 100, now: START, ...overrides,
});
const state = (now = START) => budgetState({ directory, limit: 100, now });
const settle = (token, actualCost = 32, now = START) => settleReservation({ directory, token, actualCost, now });
const release = (token, now = START) => releaseReservation({ directory, token, confirmedUnspent: true, now });
const read = () => JSON.parse(fs.readFileSync(path.join(directory, "budget.json"), "utf8"));
const write = (value) => fs.writeFileSync(path.join(directory, "budget.json"), JSON.stringify(value));

function message(child, type) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { cleanup(); reject(new Error(`worker timeout: ${type}`)); }, 12000);
    const onMessage = (event) => {
      if (event.type === "error") { cleanup(); reject(new Error(event.error)); }
      else if (event.type === type) { cleanup(); resolve(event); }
    };
    const onExit = (code, signal) => { cleanup(); reject(new Error(`worker exited: ${code}/${signal}`)); };
    const cleanup = () => {
      clearTimeout(timer);
      child.off("message", onMessage);
      child.off("exit", onExit);
    };
    child.on("message", onMessage);
    child.on("exit", onExit);
  });
}

// Every child imports first, waits at an IPC barrier, then starts its operation.
// Holding the first acquired lock briefly makes real overlap observable via
// EEXIST collisions; sequential execFileSync invocations cannot prove this.
const WORKER = `
  import fs from "node:fs";
  const ledger = await import(process.argv[1]);
  let collisions = 0;
  const mkdir = fs.mkdirSync;
  fs.mkdirSync = function (target, options) {
    try {
      const result = mkdir.call(fs, target, options);
      if (String(target).endsWith("/budget.lock")) {
        if (process.env.BUDGET_TEST_CRASH === "1") {
          process.send({ type: "locked" });
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 15000);
        } else {
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 120);
        }
      }
      return result;
    } catch (error) {
      if (error.code === "EEXIST" && String(target).endsWith("/budget.lock")) collisions += 1;
      throw error;
    }
  };
  process.once("message", ({ operation, args }) => {
    try {
      const result = ledger[operation](args);
      process.send({ type: "result", result, collisions });
    } catch (error) {
      process.send({ type: "error", error: error.message });
    }
  });
  process.send({ type: "ready" });
`;

async function worker(crash = false) {
  const child = spawn(process.execPath, ["--input-type=module", "-e", WORKER, MODULE_URL], {
    stdio: ["ignore", "ignore", "pipe", "ipc"],
    env: { ...process.env, BUDGET_TEST_CRASH: crash ? "1" : "0" },
  });
  children.push(child);
  await message(child, "ready");
  return child;
}

async function concurrent(operations) {
  const runners = await Promise.all(operations.map(() => worker()));
  const results = runners.map((child) => message(child, "result"));
  runners.forEach((child, index) => child.send(operations[index]));
  const outcomes = await Promise.all(results);
  expect(outcomes.reduce((sum, entry) => sum + entry.collisions, 0)).toBeGreaterThan(0);
  return outcomes.map((entry) => entry.result);
}

describe("reservation accounting and durable retries", () => {
  it("holds only what fits and does not create state for an invalid request", () => {
    expect(reserve({ requestId: undefined }).outcome).toBe(OUTCOME.INVALID_REQUEST);
    expect(fs.existsSync(path.join(directory, "budget.json"))).toBe(false);
    expect(reserve().granted).toBe(true);
    expect(reserve({ requestId: "work-2", estimate: 50 }).outcome).toBe(OUTCOME.WOULD_EXCEED_LIMIT);
    expect(reserve({ requestId: "work-2", estimate: 40 }).granted).toBe(true);
    expect(state()).toMatchObject({ spent: 0, outstanding: 100, remaining: 0 });
  });

  it.each([-1, NaN, Infinity, null, "1"])("refuses invalid estimate %s and limit", (value) => {
    expect(reserve({ estimate: value }).outcome).toBe(OUTCOME.INVALID_REQUEST);
    expect(reserve({ limit: value }).outcome).toBe(OUTCOME.NO_APPROVED_LIMIT);
  });

  it.each([{ runnerId: "" }, { requestId: "" }, { now: NaN }, { now: null },
    { now: 9e15 }, { leaseMs: 0 }, { leaseMs: -1 }, { leaseMs: Infinity }, { leaseMs: 0.5 }])(
    "refuses invalid identity or clock %j", (overrides) => {
      expect(reserve(overrides).outcome).toBe(OUTCOME.INVALID_REQUEST);
    },
  );

  it("returns the same token on a matching retry without renewing the lease", () => {
    const first = reserve();
    const bytes = fs.readFileSync(path.join(directory, "budget.json"), "utf8");
    expect(reserve({ now: START + 100 })).toMatchObject({ granted: true, token: first.token, replayed: true });
    expect(fs.readFileSync(path.join(directory, "budget.json"), "utf8")).toBe(bytes);
    expect(state().outstanding).toBe(60);
    for (const change of [{ runnerId: "other" }, { estimate: 61 }, { limit: 101 }, { leaseMs: 1 }]) {
      expect(reserve(change).outcome).toBe(OUTCOME.CONFLICT);
    }
  });

  it("records actual overruns and blocks subsequent allowance", () => {
    const held = reserve();
    expect(settle(held.token, 120).settled).toBe(true);
    expect(state()).toMatchObject({ spent: 120, outstanding: 0, remaining: -20 });
    expect(reserve({ requestId: "next", estimate: 0 }).outcome).toBe(OUTCOME.WOULD_EXCEED_LIMIT);
  });

  it("does not authorize a held retry after another settlement exhausts the budget", () => {
    const held = reserve({ estimate: 40 });
    const other = reserve({ requestId: "other", estimate: 60 });
    expect(settle(other.token, 90).settled).toBe(true);
    expect(reserve({ estimate: 40 })).toMatchObject({
      granted: false, outcome: OUTCOME.WOULD_EXCEED_LIMIT, token: held.token,
    });
    expect(state()).toMatchObject({ spent: 90, outstanding: 40, remaining: -30 });
  });

  it("settles once, replays matching cost, and refuses conflicts", () => {
    const held = reserve();
    expect(settle(held.token)).toMatchObject({ settled: true, replayed: false, spent: 32 });
    expect(settle(held.token)).toMatchObject({ settled: true, replayed: true, spent: 32 });
    expect(settle(held.token, 33).outcome).toBe(OUTCOME.CONFLICT);
    expect(release(held.token).outcome).toBe(OUTCOME.CONFLICT);
    expect(reserve()).toMatchObject({ granted: false, outcome: OUTCOME.RESERVATION_COMPLETED, token: held.token });
    expect(state()).toMatchObject({ spent: 32, outstanding: 0, settlements: 1 });
  });

  it("requires explicit unspent confirmation and retains releases for retries", () => {
    const held = reserve();
    expect(releaseReservation({ directory, token: held.token }).outcome).toBe(OUTCOME.INVALID_REQUEST);
    expect(state().outstanding).toBe(60);
    expect(release(held.token)).toMatchObject({ released: true, replayed: false });
    expect(release(held.token)).toMatchObject({ released: true, replayed: true });
    expect(settle(held.token, 0).outcome).toBe(OUTCOME.CONFLICT);
    expect(reserve().outcome).toBe(OUTCOME.RESERVATION_COMPLETED);
    expect(state()).toMatchObject({ spent: 0, remaining: 100, releases: 1 });
  });

  it("rejects unknown tokens, invalid costs, invalid clocks and accounting overflow", () => {
    const held = reserve();
    expect(settle("missing").outcome).toBe(OUTCOME.UNKNOWN_RESERVATION);
    expect(release("missing").outcome).toBe(OUTCOME.UNKNOWN_RESERVATION);
    for (const cost of [-1, Infinity, NaN, null, "2"]) expect(settle(held.token, cost).outcome).toBe(OUTCOME.INVALID_REQUEST);
    expect(settle(held.token, 10, START - 1).outcome).toBe(OUTCOME.INVALID_REQUEST);
    expect(() => state(NaN)).toThrow("INVALID_REQUEST");
    const large = reserve({ requestId: "large", estimate: 1e308, limit: 1.7e308 });
    expect(settle(held.token, 1e308).outcome).toBe(OUTCOME.INVALID_REQUEST);
    expect(settle(large.token, 1e308).settled).toBe(true);
    expect(state().settlements).toBe(1);
  });
});

describe("unknown-spend recovery", () => {
  it("persists expiry without freeing money, including a lost reservation response", () => {
    const held = reserve({ leaseMs: 1000 });
    expect(state(START + 999)).toMatchObject({ liveReservations: 1, pendingReconciliation: 0 });
    expect(state(START + 1000)).toMatchObject({
      spent: 0, outstanding: 60, remaining: 40, liveReservations: 0,
      pendingReconciliation: 1, unknownSpendHeld: 60, pendingNow: 1,
    });
    expect(state(START + 2000).pendingNow).toBe(0);
    expect(reserve({ requestId: "next", estimate: 50, now: START + 2000 }).outcome).toBe(OUTCOME.WOULD_EXCEED_LIMIT);
    expect(reserve({ leaseMs: 1000, now: START + 2000 })).toMatchObject({
      granted: false, token: held.token, outcome: OUTCOME.PENDING_RECONCILIATION,
    });
    expect(settle(held.token, 32, START + 2000).settled).toBe(true);
    expect(settle(held.token, 32, START + 3000).replayed).toBe(true);
    expect(state(START + 3000)).toMatchObject({
      spent: 32, outstanding: 0, recoveredCount: 1, pendingReconciliation: 0, settlements: 1,
    });
  });

  it("supports late settlement without a prior expiry sweep and explicit late release", () => {
    const first = reserve({ leaseMs: 1 });
    expect(settle(first.token, 20, START + 1000).settled).toBe(true);
    const second = reserve({ requestId: "next", leaseMs: 1, now: START + 1000 });
    expect(release(second.token, START + 2000).released).toBe(true);
    expect(release(second.token, START + 3000).replayed).toBe(true);
    expect(state(START + 3000)).toMatchObject({ spent: 20, recoveredCount: 2, releases: 1, remaining: 80 });
  });

  it("recovers after a real runner dies outside the lock", async () => {
    const child = await worker();
    const result = message(child, "result");
    child.send({ operation: "reserveBudget", args: {
      directory, runnerId: "killed", requestId: "killed-work", estimate: 90, limit: 100, now: START, leaseMs: 1,
    } });
    const { result: held } = await result;
    const exited = new Promise((resolve) => child.once("exit", resolve));
    child.kill("SIGKILL");
    await exited;
    expect(reserve({ estimate: 20, now: START + 2 })).toMatchObject({ granted: false, pendingNow: 1 });
    expect(state(START + 2).unknownSpendHeld).toBe(90);
    expect(settle(held.token, 85, START + 3).settled).toBe(true);
    expect(state(START + 3)).toMatchObject({ spent: 85, outstanding: 0, remaining: 15 });
  });

  it("fails closed after a process dies inside the critical section", async () => {
    reserve();
    const bytes = fs.readFileSync(path.join(directory, "budget.json"), "utf8");
    const child = await worker(true);
    const locked = message(child, "locked");
    child.send({ operation: "budgetState", args: { directory, limit: 100, now: START } });
    await locked;
    const exited = new Promise((resolve) => child.once("exit", resolve));
    child.kill("SIGKILL");
    await exited;
    expect(() => reserve({ requestId: "next" })).toThrow("BUDGET_LOCK_UNAVAILABLE");
    expect(fs.readFileSync(path.join(directory, "budget.json"), "utf8")).toBe(bytes);
    expect(fs.existsSync(path.join(directory, "budget.lock"))).toBe(true);
  }, 10000);
});

describe("fail-closed storage and legacy reconciliation", () => {
  it.each(["{ truncated", "null", "[]", "{}", '{"schemaVersion":99}', ""])(
    "refuses malformed state unchanged: %s", (bytes) => {
      fs.writeFileSync(path.join(directory, "budget.json"), bytes);
      expect(() => reserve()).toThrow("INVALID_BUDGET_LEDGER");
      expect(() => state()).toThrow("INVALID_BUDGET_LEDGER");
      expect(fs.readFileSync(path.join(directory, "budget.json"), "utf8")).toBe(bytes);
    },
  );

  it.each([
    (ledger) => { ledger.spent = -1; },
    (ledger) => { ledger.spent = "0"; },
    (ledger) => { ledger.spent = null; },
    (ledger) => { ledger.spent = 1; },
    (ledger) => { ledger.reservations = {}; },
    (ledger) => { ledger.reservations[0].estimate = -1; },
    (ledger) => { ledger.reservations[0].estimate = null; },
    (ledger) => { ledger.reservations[0].reservedAt = "garbage"; },
    (ledger) => { ledger.reservations[0].status = "EXPIRED"; },
    (ledger) => { ledger.reservations[0].pendingAt = new Date(START).toISOString(); },
    (ledger) => { ledger.reservations[0].actualCost = 0; },
    (ledger) => { ledger.reservations[0].runnerId = ""; },
    (ledger) => { ledger.reservations[0].leaseMs = -1; },
    (ledger) => { ledger.reservations.push({ ...ledger.reservations[0] }); },
    (ledger) => { ledger.reservations.push({ ...ledger.reservations[0], token: "second" }); },
  ])("refuses malformed accounting across every API without rewriting it (%#)", (mutate) => {
    const held = reserve();
    const ledger = read();
    mutate(ledger);
    write(ledger);
    const bytes = fs.readFileSync(path.join(directory, "budget.json"), "utf8");
    for (const action of [() => reserve(), () => state(), () => settle(held.token), () => release(held.token)]) {
      expect(action).toThrow("INVALID_BUDGET_LEDGER");
      expect(fs.readFileSync(path.join(directory, "budget.json"), "utf8")).toBe(bytes);
    }
  });

  it("refuses unreadable and non-file ledgers and interrupted initial writes", () => {
    reserve();
    const realRead = fs.readFileSync;
    const spy = vi.spyOn(fs, "readFileSync").mockImplementation((target, ...args) => {
      if (target === path.join(directory, "budget.json")) throw Object.assign(new Error("denied"), { code: "EACCES" });
      return realRead(target, ...args);
    });
    expect(() => reserve()).toThrow("cannot read ledger (EACCES)");
    spy.mockRestore();
    fs.unlinkSync(path.join(directory, "budget.json"));
    fs.mkdirSync(path.join(directory, "budget.json"));
    expect(() => reserve()).toThrow("regular file");
    fs.rmdirSync(path.join(directory, "budget.json"));
    fs.symlinkSync(path.join(directory, "absent"), path.join(directory, "budget.json"));
    expect(() => reserve()).toThrow("regular file");
    fs.unlinkSync(path.join(directory, "budget.json"));
    fs.writeFileSync(path.join(directory, "budget.json.tmp"), "{}");
    expect(() => reserve()).toThrow("interrupted write");
  });

  it("preserves old bytes on a failed replacement and does not ignore its temporary state", () => {
    const held = reserve();
    const bytes = fs.readFileSync(path.join(directory, "budget.json"), "utf8");
    const spy = vi.spyOn(fs, "renameSync").mockImplementation(() => { throw new Error("simulated disk failure"); });
    expect(() => settle(held.token)).toThrow("simulated disk failure");
    spy.mockRestore();
    expect(fs.readFileSync(path.join(directory, "budget.json"), "utf8")).toBe(bytes);
    expect(() => state()).toThrow("interrupted write");
    expect(() => reserve()).toThrow("interrupted write");
    expect(() => settle(held.token)).toThrow("interrupted write");
  });

  const legacy = () => ({
    schemaVersion: 1, spent: 20,
    reservations: [{ token: "live", runnerId: "old", estimate: 10, reservedAt: new Date(START).toISOString() }],
    recovered: [{ token: "lost", runnerId: "old", estimate: 60, reservedAt: new Date(START - 1000000).toISOString(),
      recoveredAt: new Date(START).toISOString(), reason: "LEASE_EXPIRED" }],
    settlements: [{ token: "paid", runnerId: "old", estimate: 30, actualCost: 20, variance: -10,
      settledAt: new Date(START).toISOString() }],
  });

  it("restores legacy recovered holds without losing spending or late-settlement tokens", () => {
    write(legacy());
    expect(state()).toMatchObject({ spent: 20, outstanding: 70, remaining: 10, unknownSpendHeld: 60 });
    expect(reserve({ estimate: 11 }).outcome).toBe(OUTCOME.WOULD_EXCEED_LIMIT);
    expect(settle("lost", 55).settled).toBe(true);
    expect(read().schemaVersion).toBe(2);
    expect(settle("paid", 20).replayed).toBe(true);
    expect(release("live").released).toBe(true);
    expect(state()).toMatchObject({ spent: 75, outstanding: 0, recoveredCount: 1 });
  });

  it.each([
    (ledger) => { ledger.spent = -1; },
    (ledger) => { ledger.spent = 0; },
    (ledger) => { ledger.recovered = null; },
    (ledger) => { ledger.recovered[0].reservedAt = "invalid"; },
    (ledger) => { ledger.recovered[0].reason = "unknown"; },
    (ledger) => { ledger.reservations.push({ ...ledger.recovered[0] }); },
    (ledger) => { ledger.settlements[0].actualCost = -1; },
    (ledger) => { ledger.settlements[0].variance = 0; },
  ])("refuses corrupt legacy data instead of migrating guessed values (%#)", (mutate) => {
    const ledger = legacy();
    mutate(ledger);
    write(ledger);
    expect(() => reserve()).toThrow("INVALID_BUDGET_LEDGER");
    expect(read()).toEqual(ledger);
  });
});

describe("isolated overlapping processes", () => {
  const operation = (requestId) => ({ operation: "reserveBudget", args: {
    directory, runnerId: "process-runner", requestId, estimate: 80, limit: 100, now: START,
  } });

  it("allows only one of four different overlapping requests", async () => {
    const results = await concurrent(["one", "two", "three", "four"].map(operation));
    expect(results.filter((entry) => entry.granted)).toHaveLength(1);
    expect(results.filter((entry) => entry.outcome === OUTCOME.WOULD_EXCEED_LIMIT)).toHaveLength(3);
    expect(state().outstanding).toBe(80);
  });

  it("reserves and settles matching concurrent retries exactly once", async () => {
    const held = await concurrent([operation("same"), operation("same"), operation("same")]);
    expect(new Set(held.map((entry) => entry.token)).size).toBe(1);
    expect(held.filter((entry) => !entry.replayed)).toHaveLength(1);
    const results = await concurrent(held.map((entry) => ({ operation: "settleReservation", args: {
      directory, token: entry.token, actualCost: 70, now: START,
    } })));
    expect(results.every((entry) => entry.settled)).toBe(true);
    expect(results.filter((entry) => !entry.replayed)).toHaveLength(1);
    expect(state()).toMatchObject({ spent: 70, outstanding: 0, settlements: 1 });
  });

  it("releases concurrent retries once and rejects racing contradictory completion", async () => {
    const held = reserve();
    const op = { operation: "releaseReservation", args: { directory, token: held.token, confirmedUnspent: true, now: START } };
    const results = await concurrent([op, op]);
    expect(results.filter((entry) => !entry.replayed)).toHaveLength(1);
    expect(state()).toMatchObject({ releases: 1, spent: 0 });
    const next = reserve({ requestId: "next" });
    const raced = await concurrent([
      { ...op, args: { ...op.args, token: next.token } },
      { operation: "settleReservation", args: { directory, token: next.token, actualCost: 10, now: START } },
    ]);
    expect(raced.filter((entry) => entry.outcome === OUTCOME.GRANTED)).toHaveLength(1);
    expect(raced.filter((entry) => entry.outcome === OUTCOME.CONFLICT)).toHaveLength(1);
    expect(state().outstanding).toBe(0);
    expect(state().settlements + state().releases).toBe(2);
  });
});
