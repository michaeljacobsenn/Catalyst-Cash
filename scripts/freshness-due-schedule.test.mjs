// A5 checkpoint 2: deterministic due-work scheduling through the real runner.
//
// Call chain under test, all existing except the one pure scheduling step:
//   runFreshnessCycle
//     -> withExecutionLock / readJournal / associationProblems
//     -> recoverKnownCosts
//     -> isBudgetLimit -> budgetState -> aggregateStateOf -> budgetPeriods
//     -> scheduleFreshnessWork   (normalize queue timestamps, bounded jitter)
//     -> selectFreshnessWork     (existing cadence, eligibility, priority)
//     -> workRequestId -> reserveBudget -> execution-journal claim
//     -> execute -> settleReservation -> summarise
//
// Scheduling decides *when* a candidate is due. It does not decide whether the
// work may run: the budget ledger still reserves before execution and the
// execution journal still deduplicates the claim. Nothing here adds a second
// scheduler, queue, ledger or counter — the jitter is a pure function of work
// identity and the occurrence, recomputed rather than stored.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { afterAll, describe, expect, it } from "vitest";

import { budgetState } from "./freshness-budget-ledger.mjs";
import { SCHEDULE_REASON, scheduleFreshnessWork } from "./freshness-due-schedule.mjs";
import { runFreshnessCycle } from "./freshness-run.mjs";
import { NOT_SELECTED } from "./freshness-work-selection.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RUN = path.join(HERE, "freshness-run.mjs");
const temporaryDirectories = [];

function directory(prefix) {
  const created = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  temporaryDirectories.push(created);
  return created;
}

const at = (iso) => Date.parse(iso);
const NOW = at("2026-09-09T12:00:00.000Z");
const KNOWN = { known: true, unresolvedRequests: 0 };
const AGGREGATE = { daily: 10, monthly: 100 };

function candidate(id, overrides = {}) {
  return { id, revision: `rev-${id}`, estimatedCost: 1, kind: "MAINTENANCE", dueAt: NOW, ...overrides };
}

async function cycle(state, options = {}) {
  const executed = [];
  const summary = await runFreshnessCycle({
    directory: state,
    runnerId: "runner-a",
    limit: AGGREGATE,
    accounting: KNOWN,
    now: NOW,
    execute: async (item) => {
      executed.push(item.id);
      return { cost: 1 };
    },
    ...options,
  });
  return { summary, executed };
}

/** One real process running one cycle, for restart and contention cases. */
function cycleInChildProcess(state, { candidates, now = NOW, jitterMs = 0, runnerId = "runner-a" }) {
  const script = `
    const { runFreshnessCycle } = await import(${JSON.stringify(RUN)});
    const executed = [];
    const summary = await runFreshnessCycle(${JSON.stringify({
    directory: state, runnerId, limit: AGGREGATE, accounting: KNOWN, now, jitterMs, candidates,
  })
    .replace(/}$/, "")}, execute: async (item) => { executed.push(item.id); return { cost: 1 }; } });
    process.stdout.write(JSON.stringify({ executed, executorCalls: summary.executorCalls,
      schedule: summary.schedule, executedIds: summary.executedIds,
      alreadyExecutedIds: summary.alreadyExecutedIds }));
  `;
  return spawnSync(process.execPath, ["--input-type=module", "-e", script], {
    encoding: "utf8", timeout: 120_000,
  });
}

afterAll(() => {
  for (const created of temporaryDirectories) fs.rmSync(created, { recursive: true, force: true });
});

describe("due boundaries decide eligibility, and nothing else does", () => {
  it("runs work due before and exactly at now, and defers work due after it", async () => {
    const state = directory("schedule-boundary-");
    const { summary, executed } = await cycle(state, {
      candidates: [
        candidate("before", { dueAt: NOW - 1 }),
        candidate("exactly", { dueAt: NOW }),
        candidate("after", { dueAt: NOW + 1 }),
      ],
    });
    expect(executed.sort()).toEqual(["before", "exactly"]);
    const deferred = summary.schedule.deferred.find((entry) => entry.id === "after");
    expect(deferred).toMatchObject({ reason: NOT_SELECTED.NOT_YET_DUE });
    expect(deferred.nextEligibleAt).toBe(new Date(NOW + 1).toISOString());
    expect(summary.schedule.nextEligibleAt).toBe(new Date(NOW + 1).toISOString());
  }, 60_000);

  it("accepts the queue's ISO timestamps and refuses anything it cannot read", async () => {
    const state = directory("schedule-timestamps-");
    const { summary, executed } = await cycle(state, {
      candidates: [
        candidate("iso", { dueAt: new Date(NOW - 1000).toISOString() }),
        candidate("bad-due", { dueAt: "yesterday" }),
        candidate("bad-retry", { dueAt: NOW, retryNotBefore: "soon" }),
      ],
    });
    expect(executed).toEqual(["iso"]);
    expect(summary.schedule.invalid).toEqual([
      { id: "bad-due", reason: SCHEDULE_REASON.INVALID_DUE_AT },
      { id: "bad-retry", reason: SCHEDULE_REASON.INVALID_RETRY_AT },
    ]);
    // Unreadable scheduling is never executed and never charged.
    expect(summary.executorCalls).toBe(1);
  }, 60_000);

  it("keeps retry backoff and pending change exactly as they were", async () => {
    const state = directory("schedule-eligibility-");
    const { summary, executed } = await cycle(state, {
      candidates: [
        candidate("backoff", { dueAt: NOW - 1000, retryNotBefore: NOW + 5000 }),
        candidate("pending", { dueAt: NOW + 10_000, pendingChange: true }),
      ],
    });
    expect(executed).toEqual(["pending"]);
    expect(summary.schedule.deferred.find((entry) => entry.id === "backoff"))
      .toMatchObject({ reason: NOT_SELECTED.IN_RETRY_BACKOFF });
  }, 60_000);
});

describe("jitter is bounded, deterministic and never early", () => {
  it("derives the same offset from work identity and occurrence on every call", () => {
    const candidates = [candidate("a"), candidate("b"), candidate("c")];
    const first = scheduleFreshnessWork({ candidates, now: NOW, jitterMs: 60_000 });
    const second = scheduleFreshnessWork({ candidates, now: NOW, jitterMs: 60_000 });
    expect(second.scheduled.map((entry) => entry.dueAt)).toEqual(first.scheduled.map((entry) => entry.dueAt));
    for (const entry of first.scheduled) {
      // Only ever later than nominal, and never by more than the bound.
      expect(entry.dueAt).toBeGreaterThanOrEqual(NOW);
      expect(entry.dueAt).toBeLessThanOrEqual(NOW + 60_000);
    }
    // A different occurrence of the same work gets its own offset.
    const later = scheduleFreshnessWork({
      candidates: [candidate("a", { dueAt: NOW + 86_400_000 })], now: NOW, jitterMs: 60_000,
    });
    expect(later.scheduled[0].dueAt - (NOW + 86_400_000))
      .not.toBe(first.scheduled.find((entry) => entry.id === "a").dueAt - NOW);
  });

  it("does not reroll across a process restart", () => {
    const state = directory("schedule-restart-");
    const candidates = [candidate("a", { dueAt: NOW + 30_000 }), candidate("b", { dueAt: NOW + 30_000 })];
    const runs = [0, 1].map(() => cycleInChildProcess(state, { candidates, jitterMs: 120_000 }));
    for (const run of runs) expect(run.status).toBe(0);
    const [first, second] = runs.map((run) => JSON.parse(run.stdout));
    expect(second.schedule.deferred).toEqual(first.schedule.deferred);
    expect(first.executorCalls).toBe(0);
  }, 120_000);

  it("zero jitter leaves the schedule exactly as the queue stated it", () => {
    const candidates = [candidate("a", { dueAt: NOW + 1000 }), candidate("b", { dueAt: NOW - 1000 })];
    const scheduled = scheduleFreshnessWork({ candidates, now: NOW, jitterMs: 0 });
    expect(scheduled.scheduled.map((entry) => entry.dueAt)).toEqual([NOW + 1000, NOW - 1000]);
  });

  it("never makes work eligible before its nominal due time", async () => {
    const state = directory("schedule-not-early-");
    const { executed, summary } = await cycle(state, {
      jitterMs: 600_000,
      candidates: [candidate("soon", { dueAt: NOW + 1 })],
    });
    expect(executed).toEqual([]);
    expect(Date.parse(summary.schedule.deferred[0].nextEligibleAt)).toBeGreaterThanOrEqual(NOW + 1);
  }, 60_000);
});

describe("overdue work runs once, not once per missed occurrence", () => {
  it("schedules only the current occurrence and reports how late it is", async () => {
    const state = directory("schedule-overdue-");
    const tenDays = 10 * 86_400_000;
    const { summary, executed } = await cycle(state, {
      candidates: [candidate("stale", { dueAt: NOW - tenDays })],
    });
    // One occurrence, one execution, one charge. Missed occurrences are not
    // queued up behind it, so a long outage cannot produce a catch-up burst.
    expect(executed).toEqual(["stale"]);
    expect(summary.executorCalls).toBe(1);
    expect(summary.schedule.overdue).toEqual([{ id: "stale", overdueByMs: tenDays }]);
    expect(budgetState({ directory: state, limit: AGGREGATE, now: NOW }).periods.day.spent).toBe(1);
  }, 60_000);
});

describe("scheduling does not weaken ownership, budgets or replay", () => {
  it("lets exactly one of two competing processes execute the same occurrence", () => {
    const state = directory("schedule-contention-");
    const candidates = [candidate("shared", { dueAt: NOW - 1000 })];
    const runs = ["a", "b"].map((suffix) =>
      cycleInChildProcess(state, { candidates, runnerId: `runner-${suffix}` }));
    for (const run of runs) expect(run.status).toBe(0);
    const outcomes = runs.map((run) => JSON.parse(run.stdout));
    expect(outcomes.reduce((sum, outcome) => sum + outcome.executorCalls, 0)).toBe(1);
    expect(budgetState({ directory: state, limit: AGGREGATE, now: NOW }).periods.day.spent).toBe(1);
  }, 120_000);

  it("replays completed work without executing or charging it again", async () => {
    const state = directory("schedule-replay-");
    const candidates = [candidate("once", { dueAt: NOW - 1000 })];
    const first = await cycle(state, { candidates });
    expect(first.executed).toEqual(["once"]);
    const second = await cycle(state, { candidates });
    expect(second.executed).toEqual([]);
    expect(second.summary.alreadyExecutedIds).toEqual(["once"]);
    expect(budgetState({ directory: state, limit: AGGREGATE, now: NOW }).periods.day.spent).toBe(1);
  }, 60_000);

  it("still refuses when the day is full and when accounting is unknown", async () => {
    const state = directory("schedule-budget-");
    const limit = { daily: 1, monthly: 50 };
    const candidates = [candidate("one", { dueAt: NOW - 2000 }), candidate("two", { dueAt: NOW - 1000 })];
    const bounded = await cycle(state, { candidates, limit });
    expect(bounded.executed).toHaveLength(1);

    const unknown = await cycle(state, {
      candidates: [candidate("three", { dueAt: NOW - 1000 })],
      accounting: { known: false, unresolvedRequests: 0 },
    });
    expect(unknown.executed).toEqual([]);
    expect(unknown.summary.reconciliation).toContain("UNKNOWN_ACCOUNTING");
    // Scheduling never substitutes a zero, and journal presence never implies
    // the count is known.
    expect(unknown.summary.allowanceAvailable).toBe(false);
  }, 60_000);

  it("recovers an interrupted execution without running it a second time", async () => {
    const state = directory("schedule-interrupted-");
    const candidates = [candidate("crashy", { dueAt: NOW - 1000 })];
    let calls = 0;
    const interrupted = await runFreshnessCycle({
      directory: state, runnerId: "runner-a", limit: AGGREGATE, accounting: KNOWN, now: NOW, candidates,
      execute: async () => {
        calls += 1;
        throw new Error("interrupted mid-execution");
      },
    });
    expect(calls).toBe(1);
    expect(interrupted.needsReconciliation).toBe(true);

    // The hold stands and the claim stands, so the next cycle does not re-run it.
    const next = await cycle(state, { candidates });
    expect(next.executed).toEqual([]);
    expect(next.summary.executorCalls).toBe(0);
  }, 60_000);

  it("keeps scalar budgets working with scheduling enabled", async () => {
    const state = directory("schedule-scalar-");
    const { executed, summary } = await cycle(state, {
      limit: 10,
      accounting: null,
      candidates: [candidate("scalar", { dueAt: NOW - 1000 })],
    });
    expect(executed).toEqual(["scalar"]);
    expect(summary.allowanceAvailable).toBe(true);
    expect(budgetState({ directory: state, limit: 10, now: NOW }).periods).toBeNull();
  }, 60_000);
});
