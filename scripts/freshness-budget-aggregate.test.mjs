// A5 checkpoint 1: durable daily and monthly aggregate request reservation.
//
// The existing ledger accounts one scalar allowance. Recurring upkeep also has
// to stay inside a daily and a monthly ceiling that survive restarts and
// overlapping cycles, and the 40-request per-run limit says nothing about
// either. This adds those two periods to the ledger that already exists: same
// file, same lock, same reservations, same settlement. No second counter.
//
// Periods are derived from each reservation's own `reservedAt` by one pure
// function, so a reservation cannot drift into a different day than the one it
// was granted in, and the stored ledger has nothing that could disagree with
// the accounting computed from it.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { afterAll, describe, expect, it } from "vitest";

import {
  BUDGET_OUTCOME,
  budgetPeriods,
  budgetState,
  reserveBudget,
  settleReservation,
} from "./freshness-budget-ledger.mjs";
import { runFreshnessCycle } from "./freshness-run.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const LEDGER = path.join(HERE, "freshness-budget-ledger.mjs");
const temporaryDirectories = [];

function directory(prefix) {
  const created = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  temporaryDirectories.push(created);
  return created;
}

const at = (iso) => Date.parse(iso);
const KNOWN = { known: true, unresolvedRequests: 0 };

function reserve(state, { requestId, estimate = 1, limit, now, accounting = KNOWN, runnerId = "runner-a", leaseMs }) {
  return reserveBudget({
    directory: state, runnerId, requestId, estimate, limit, now, accounting,
    ...(leaseMs === undefined ? {} : { leaseMs }),
  });
}

/** One real process attempting one reservation, for the concurrency case. */
function reserveInChildProcess(state, { requestId, runnerId, estimate, limit, now }) {
  const script = `
    const { reserveBudget } = await import(${JSON.stringify(LEDGER)});
    process.stdout.write(JSON.stringify(reserveBudget(${JSON.stringify({
    directory: state, runnerId, requestId, estimate, limit, now, accounting: KNOWN,
  })})));
  `;
  return spawnSync(process.execPath, ["--input-type=module", "-e", script], {
    encoding: "utf8", timeout: 60_000,
  });
}

afterAll(() => {
  for (const created of temporaryDirectories) fs.rmSync(created, { recursive: true, force: true });
});

describe("one pure function derives both UTC periods", () => {
  it("derives the day and month a moment belongs to, in UTC and nothing else", () => {
    expect(budgetPeriods(at("2026-09-09T23:59:59.999Z"))).toEqual({ day: "2026-09-09", month: "2026-09" });
    expect(budgetPeriods(at("2026-09-10T00:00:00.000Z"))).toEqual({ day: "2026-09-10", month: "2026-09" });
    expect(budgetPeriods(at("2026-09-30T23:59:59.999Z"))).toEqual({ day: "2026-09-30", month: "2026-09" });
    expect(budgetPeriods(at("2026-10-01T00:00:00.000Z"))).toEqual({ day: "2026-10-01", month: "2026-10" });
    // Pure: no directory, no clock of its own, same answer every time.
    expect(budgetPeriods(at("2026-09-09T12:00:00.000Z")))
      .toEqual(budgetPeriods(at("2026-09-09T12:00:00.000Z")));
    expect(() => budgetPeriods(Number.NaN)).toThrow(/INVALID_REQUEST/);
  });
});

describe("aggregate limits are enforced before execution", () => {
  it("refuses a second request in the same UTC day and reports which period bound", () => {
    const state = directory("budget-daily-");
    const limit = { daily: 1, monthly: 10 };
    const first = reserve(state, { requestId: "r1", limit, now: at("2026-09-09T09:00:00.000Z") });
    expect(first).toMatchObject({ granted: true, outcome: BUDGET_OUTCOME.GRANTED });

    const second = reserve(state, { requestId: "r2", limit, now: at("2026-09-09T23:59:59.000Z") });
    expect(second.granted).toBe(false);
    expect(second.outcome).toBe(BUDGET_OUTCOME.WOULD_EXCEED_LIMIT);
    expect(second.exceeded).toBe("daily");

    // The reservation is what bounds the day, so it bounds it before anything
    // has been settled: nothing has been spent yet.
    const view = budgetState({ directory: state, limit, now: at("2026-09-09T23:59:59.000Z") });
    expect(view.spent).toBe(0);
    expect(view.periods.day).toMatchObject({ key: "2026-09-09", reserved: 1, remaining: 0 });
  });

  it("rolls the day over in UTC while the month keeps counting", () => {
    const state = directory("budget-rollover-");
    const limit = { daily: 1, monthly: 2 };
    expect(reserve(state, { requestId: "r1", limit, now: at("2026-09-09T23:59:59.000Z") }).granted).toBe(true);
    expect(reserve(state, { requestId: "r2", limit, now: at("2026-09-10T00:00:00.000Z") }).granted).toBe(true);

    const third = reserve(state, { requestId: "r3", limit, now: at("2026-09-11T00:00:00.000Z") });
    expect(third.granted).toBe(false);
    expect(third.exceeded).toBe("monthly");

    const october = reserve(state, { requestId: "r4", limit, now: at("2026-10-01T00:00:00.000Z") });
    expect(october.granted).toBe(true);
    const view = budgetState({ directory: state, limit, now: at("2026-10-01T00:00:00.000Z") });
    expect(view.periods.month).toMatchObject({ key: "2026-10", reserved: 1 });
    expect(view.periods.day).toMatchObject({ key: "2026-10-01", reserved: 1 });
  });

  it("keeps a reservation in the period it was granted in, not the one it settles in", () => {
    const state = directory("budget-straddle-");
    const limit = { daily: 1, monthly: 5 };
    const granted = reserve(state, { requestId: "r1", estimate: 1, limit, now: at("2026-09-09T23:59:00.000Z") });
    settleReservation({ directory: state, token: granted.token, actualCost: 1, now: at("2026-09-10T00:05:00.000Z") });
    const view = budgetState({ directory: state, limit, now: at("2026-09-10T00:05:00.000Z") });
    expect(view.periods.day).toMatchObject({ key: "2026-09-10", spent: 0, reserved: 0, remaining: 1 });
    expect(view.periods.month).toMatchObject({ key: "2026-09", spent: 1 });
  });
});

describe("concurrent runners cannot exceed a period limit", () => {
  it("grants exactly one of two real processes racing for the last daily request", () => {
    const state = directory("budget-concurrent-");
    const limit = { daily: 1, monthly: 100 };
    const now = at("2026-09-09T10:00:00.000Z");
    const runs = ["a", "b"].map((suffix) => reserveInChildProcess(state, {
      requestId: `race-${suffix}`, runnerId: `runner-${suffix}`, estimate: 1, limit, now,
    }));
    for (const run of runs) expect(run.status).toBe(0);
    const outcomes = runs.map((run) => JSON.parse(run.stdout));
    expect(outcomes.filter((outcome) => outcome.granted)).toHaveLength(1);
    const refused = outcomes.find((outcome) => !outcome.granted);
    expect(refused.outcome).toBe(BUDGET_OUTCOME.WOULD_EXCEED_LIMIT);
    expect(refused.exceeded).toBe("daily");
    expect(budgetState({ directory: state, limit, now }).periods.day.reserved).toBe(1);
  });
});

describe("interrupted reservations stay unresolved and block conservatively", () => {
  it("holds an expired reservation against its period until it is reconciled", () => {
    const state = directory("budget-interrupted-");
    const limit = { daily: 2, monthly: 10 };
    const reservedAt = at("2026-09-09T09:00:00.000Z");
    const granted = reserve(state, { requestId: "r1", estimate: 2, limit, now: reservedAt, leaseMs: 1000 });
    expect(granted.granted).toBe(true);

    // The lease lapses. Expiry is not evidence that nothing was spent, so the
    // allowance stays held and the day stays full.
    const afterLease = reservedAt + 60_000;
    const view = budgetState({ directory: state, limit, now: afterLease });
    expect(view.pendingReconciliation).toBe(1);
    expect(view.unknownSpendHeld).toBe(2);
    expect(view.periods.day).toMatchObject({ reserved: 2, remaining: 0 });

    const blocked = reserve(state, { requestId: "r2", estimate: 1, limit, now: afterLease });
    expect(blocked.granted).toBe(false);
    expect(blocked.exceeded).toBe("daily");
  });

  it("settles a retried reservation once and charges the measured cost to its period", () => {
    const state = directory("budget-retry-");
    const limit = { daily: 5, monthly: 20 };
    const now = at("2026-09-09T09:00:00.000Z");
    const granted = reserve(state, { requestId: "r1", estimate: 3, limit, now });
    // Retrying the same work reuses the hold rather than taking a second one.
    const replayed = reserve(state, { requestId: "r1", estimate: 3, limit, now: now + 1000 });
    expect(replayed).toMatchObject({ granted: true, replayed: true, token: granted.token });

    const settled = settleReservation({ directory: state, token: granted.token, actualCost: 2, now: now + 2000 });
    expect(settled.settled).toBe(true);
    const again = settleReservation({ directory: state, token: granted.token, actualCost: 2, now: now + 3000 });
    expect(again).toMatchObject({ settled: true, replayed: true });

    const view = budgetState({ directory: state, limit, now: now + 4000 });
    expect(view.periods.day).toMatchObject({ spent: 2, reserved: 0, remaining: 3 });
    expect(view.periods.month).toMatchObject({ spent: 2, remaining: 18 });
  });
});

describe("a held reservation cannot be replayed into an overdrawn period", () => {
  it("refuses the retry once measured spend has overdrawn its granting day", () => {
    const state = directory("budget-overdrawn-");
    const limit = { daily: 1, monthly: 10 };
    const now = at("2026-09-09T09:00:00.000Z");
    const a = reserve(state, { requestId: "A", estimate: 1, limit, now });
    expect(a.granted).toBe(true);
    const b = reserve(state, { requestId: "B", estimate: 0, limit, now: now + 1000 });
    expect(b.granted).toBe(true);

    // B started two requests where it estimated none. The day is now overdrawn
    // by more than A's own hold, so A's authorization no longer stands.
    expect(settleReservation({ directory: state, token: b.token, actualCost: 2, now: now + 2000 }).settled).toBe(true);

    const retry = reserve(state, { requestId: "A", estimate: 1, limit, now: now + 3000 });
    expect(retry.granted).toBe(false);
    expect(retry.outcome).toBe(BUDGET_OUTCOME.WOULD_EXCEED_LIMIT);
    expect(retry.exceeded).toBe("daily");
    // Refusing the replay must not strand the hold: it is still A's, and A can
    // still be reconciled.
    expect(retry.token).toBe(a.token);
    expect(settleReservation({ directory: state, token: a.token, actualCost: 0, now: now + 4000 }).settled).toBe(true);
  });
});

describe("unknown accounting refuses before any reservation is made", () => {
  it("refuses an aggregate reservation that cannot qualify its own accounting", () => {
    const state = directory("budget-unknown-");
    const limit = { daily: 5, monthly: 20 };
    const now = at("2026-09-09T09:00:00.000Z");
    for (const accounting of [undefined, null, { known: false, unresolvedRequests: 0 }, { known: true }]) {
      const refused = reserveBudget({
        directory: state, runnerId: "runner-a", requestId: "r1", estimate: 1, limit, now,
        ...(accounting === undefined ? {} : { accounting }),
      });
      expect(refused.granted).toBe(false);
      expect(refused.outcome).toBe(BUDGET_OUTCOME.UNKNOWN_ACCOUNTING);
    }
    // Nothing was written: a refusal before reservation leaves no hold behind.
    expect(budgetState({ directory: state, limit, now }).periods.day.reserved).toBe(0);
  });

  it("charges qualified unresolved requests against the period as a conservative debit", () => {
    const state = directory("budget-unresolved-");
    const limit = { daily: 2, monthly: 20 };
    const now = at("2026-09-09T09:00:00.000Z");
    const refused = reserve(state, {
      requestId: "r1", estimate: 1, limit, now,
      accounting: { known: true, unresolvedRequests: 2 },
    });
    expect(refused.granted).toBe(false);
    expect(refused.exceeded).toBe("daily");
    const granted = reserve(state, {
      requestId: "r1", estimate: 1, limit, now,
      accounting: { known: true, unresolvedRequests: 1 },
    });
    expect(granted.granted).toBe(true);
  });
});

describe("existing scalar behaviour is unchanged", () => {
  it("reserves, replays and settles a scalar limit without any period accounting", () => {
    const state = directory("budget-scalar-");
    const now = at("2026-09-09T09:00:00.000Z");
    const granted = reserveBudget({
      directory: state, runnerId: "runner-a", requestId: "r1", estimate: 4, limit: 10, now,
    });
    expect(granted).toMatchObject({ granted: true, remaining: 6 });
    const replayed = reserveBudget({
      directory: state, runnerId: "runner-a", requestId: "r1", estimate: 4, limit: 10, now,
    });
    expect(replayed).toMatchObject({ granted: true, replayed: true, token: granted.token });
    expect(settleReservation({ directory: state, token: granted.token, actualCost: 4, now }).settled).toBe(true);
    const view = budgetState({ directory: state, limit: 10, now });
    expect(view).toMatchObject({ spent: 4, outstanding: 0, remaining: 6 });
    expect(view.periods).toBeNull();
  });
});

describe("runFreshnessCycle reserves against the aggregate limit before executing", () => {
  const candidate = (id) => ({
    id, revision: "rev-1", estimatedCost: 1, dueAt: "2026-09-09T00:00:00.000Z", kind: "REFRESH",
  });

  it("executes only what the daily limit allows and settles what it measured", async () => {
    const state = directory("budget-cycle-");
    const limit = { daily: 1, monthly: 10 };
    const now = at("2026-09-09T09:00:00.000Z");
    const executed = [];
    const summary = await runFreshnessCycle({
      candidates: [candidate("one"), candidate("two")],
      directory: state,
      runnerId: "runner-a",
      limit,
      now,
      accounting: KNOWN,
      execute: async (item) => {
        executed.push(item.id);
        return { cost: 1 };
      },
    });
    expect(summary.allowanceAvailable).toBe(true);
    expect(executed).toHaveLength(1);
    expect(summary.executorCalls).toBe(1);
    const view = budgetState({ directory: state, limit, now });
    expect(view.periods.day).toMatchObject({ spent: 1, reserved: 0, remaining: 0 });

    // A second cycle in the same day reserves nothing and executes nothing.
    const again = await runFreshnessCycle({
      candidates: [candidate("three")],
      directory: state, runnerId: "runner-a", limit, now, accounting: KNOWN,
      execute: async () => { throw new Error("must not execute"); },
    });
    expect(again.executorCalls).toBe(0);
  }, 60_000);

  it("refuses the whole cycle when accounting is unknown", async () => {
    const state = directory("budget-cycle-unknown-");
    const summary = await runFreshnessCycle({
      candidates: [candidate("one")],
      directory: state,
      runnerId: "runner-a",
      limit: { daily: 5, monthly: 20 },
      now: at("2026-09-09T09:00:00.000Z"),
      accounting: { known: false, unresolvedRequests: 1 },
      execute: async () => { throw new Error("must not execute"); },
    });
    expect(summary.executorCalls).toBe(0);
    expect(summary.allowanceAvailable).toBe(false);
    expect(summary.reconciliation).toContain("UNKNOWN_ACCOUNTING");
  }, 60_000);
});

it("TEMPORARY: fails on purpose to prove that freshness-kernel-qualification turns red", () => {
  expect("this test").toBe("failing on purpose");
});
