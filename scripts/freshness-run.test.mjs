import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { budgetState, releaseReservation } from "./freshness-budget-ledger.mjs";
import { RUN_OUTCOME, runFreshnessCycle, workRequestId } from "./freshness-run.mjs";
import { WORK_KIND } from "./freshness-work-selection.mjs";

// A local acceptance exercise for the boundary where a decision becomes a
// charge. The work is fake, the state directory is a fresh temporary one per
// test, and nothing here schedules, notifies, or spends anything real.

const NOW = Date.parse("2026-09-07T00:00:00.000Z");
let directory;

beforeEach(() => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), "freshness-run-"));
});

afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(directory, { recursive: true, force: true });
});

function candidate(id, overrides = {}) {
  return {
    id,
    kind: WORK_KIND.MAINTENANCE,
    dueAt: NOW - 1_000,
    estimatedCost: 10,
    userImpact: "MEDIUM",
    retryCount: 0,
    ...overrides,
  };
}

function executor(costs = {}) {
  const calls = [];
  const run = vi.fn(async (item) => {
    calls.push(item.id);
    return { cost: Object.hasOwn(costs, item.id) ? costs[item.id] : 10 };
  });
  return { run, calls };
}

const cycle = (options) => runFreshnessCycle({ directory, runnerId: "test-runner", now: NOW, ...options });

describe("selection becomes a charge, once", () => {
  it("selects, reserves, executes and settles at the measured cost", async () => {
    const { run, calls } = executor({ a: 7 });
    const result = await cycle({ candidates: [candidate("a")], limit: 100, execute: run });

    expect(calls).toEqual(["a"]);
    expect(result.executedIds).toEqual(["a"]);
    expect(result.settledCost).toBe(7);
    // Settled at what it cost, not at what it was estimated to cost.
    expect(budgetState({ directory, limit: 100, now: NOW }).spent).toBe(7);
  });

  it("records a cost above the estimate and lets the ledger block the next grant", async () => {
    const { run } = executor({ a: 95 });
    await cycle({ candidates: [candidate("a")], limit: 100, execute: run });
    expect(budgetState({ directory, limit: 100, now: NOW }).spent).toBe(95);

    const second = executor();
    const result = await cycle({ candidates: [candidate("b")], limit: 100, execute: second.run });
    expect(second.calls).toEqual([]);
    expect(result.executorCalls).toBe(0);
  });

  it("stops executing when the allowance runs out mid-batch", async () => {
    const { run, calls } = executor();
    const result = await cycle({
      candidates: [candidate("a", { userImpact: "HIGH" }), candidate("b"), candidate("c")],
      limit: 15,
      execute: run,
    });

    // One fits; the selector refuses the rest rather than overspending.
    expect(calls).toHaveLength(1);
    expect(result.executedIds).toHaveLength(1);
    expect(result.blocked.length).toBeGreaterThan(0);
  });
});

describe("the executor is not called when there is nothing to pay for", () => {
  it("does not call it when nothing is due", async () => {
    const { run, calls } = executor();
    const result = await cycle({
      candidates: [candidate("a", { dueAt: NOW + 60_000 })],
      limit: 100,
      execute: run,
    });

    expect(calls).toEqual([]);
    expect(result.executorCalls).toBe(0);
    expect(result.noWork).toBe(true);
  });

  it("does not call it when the allowance cannot be established", async () => {
    const { run, calls } = executor();
    for (const limit of [null, undefined, Number.NaN, -1]) {
      const result = await cycle({ candidates: [candidate("a")], limit, execute: run });
      expect(result.allowanceAvailable).toBe(false);
      expect(result.executorCalls).toBe(0);
      // Work is due; this is an operator-actionable state, not an idle cycle.
      expect(result.noWork).toBe(false);
    }
    expect(calls).toEqual([]);
  });

  it("does not call it for work the ledger would not fund", async () => {
    const { run, calls } = executor();
    const result = await cycle({ candidates: [candidate("a", { estimatedCost: 500 })], limit: 100, execute: run });

    expect(calls).toEqual([]);
    expect(result.executedIds).toEqual([]);
    expect(result.blocked.map((entry) => entry.id)).toEqual(["a"]);
  });
});

describe("a replay must not run the work again", () => {
  it("re-runs nothing after a completed cycle", async () => {
    const first = executor({ a: 12 });
    await cycle({ candidates: [candidate("a")], limit: 100, execute: first.run });

    const replay = executor({ a: 12 });
    const result = await cycle({ candidates: [candidate("a")], limit: 100, execute: replay.run });

    expect(replay.calls).toEqual([]);
    expect(result.alreadyExecutedIds).toEqual(["a"]);
    // Charged once, not twice.
    expect(budgetState({ directory, limit: 100, now: NOW }).spent).toBe(12);
  });

  it("treats a later retry of the same work as new work", async () => {
    const first = executor({ a: 5 });
    await cycle({ candidates: [candidate("a")], limit: 100, execute: first.run });

    const retry = executor({ a: 6 });
    await cycle({ candidates: [candidate("a", { retryCount: 1 })], limit: 100, execute: retry.run });

    expect(retry.calls).toEqual(["a"]);
    expect(workRequestId(candidate("a"))).not.toBe(workRequestId(candidate("a", { retryCount: 1 })));
    expect(budgetState({ directory, limit: 100, now: NOW }).spent).toBe(11);
  });
});

describe("an interrupted execution keeps its spend unknown", () => {
  /** The executor never returns, standing in for a process that died mid-work. */
  async function interrupt(id) {
    const died = vi.fn(async () => { throw new Error("process interrupted"); });
    const result = await cycle({ candidates: [candidate(id)], limit: 100, execute: died });
    expect(result.unknownSpendIds).toEqual([id]);
    return died;
  }

  it("neither settles nor releases a hold nobody can account for", async () => {
    await interrupt("a");
    const state = budgetState({ directory, limit: 100, now: NOW });

    // Nothing was spent as far as the books go, but the money is still held:
    // releasing it would claim knowledge of an execution nobody observed.
    expect(state.spent).toBe(0);
    expect(state.outstanding).toBe(10);
    expect(state.remaining).toBe(90);
  });

  it("does not re-execute the interrupted attempt on the next cycle", async () => {
    await interrupt("a");
    const { run, calls } = executor();
    const result = await cycle({ candidates: [candidate("a")], limit: 100, execute: run });

    expect(calls).toEqual([]);
    expect(result.unknownSpendIds).toEqual(["a"]);
    expect(result.executorCalls).toBe(0);
  });

  it("keeps the spend unknown when the executor returns no measured cost", async () => {
    // An unmeasured cost is unavailable, not zero.
    const vague = vi.fn(async () => ({ cost: null }));
    const result = await cycle({ candidates: [candidate("a")], limit: 100, execute: vague });

    expect(vague).toHaveBeenCalledOnce();
    expect(result.unknownSpendIds).toEqual(["a"]);
    expect(budgetState({ directory, limit: 100, now: NOW }).spent).toBe(0);
  });

  it("lets a caller that has reconciled the spend release the hold", async () => {
    await interrupt("a");
    const journal = JSON.parse(fs.readFileSync(path.join(directory, "freshness-run-journal.json"), "utf8"));
    const { token } = journal.attempts.find((entry) => entry.requestId === "a#0");

    // Reconciliation is a person's judgement, not the runner's: the ledger only
    // accepts an explicit confirmation that nothing was spent.
    expect(releaseReservation({ directory, token, confirmedUnspent: true, now: NOW }).released).toBe(true);
    expect(budgetState({ directory, limit: 100, now: NOW }).outstanding).toBe(0);
  });
});

describe("the journal is state, not a hint", () => {
  it("refuses to run when it cannot be read, rather than starting over", async () => {
    // An unreadable journal that read as empty would re-execute everything.
    fs.writeFileSync(path.join(directory, "freshness-run-journal.json"), "{ not json");
    const { run, calls } = executor();

    await expect(cycle({ candidates: [candidate("a")], limit: 100, execute: run }))
      .rejects.toThrow(/EXECUTION_JOURNAL_UNREADABLE/);
    expect(calls).toEqual([]);
  });

  it("requires an executor and an isolated directory", async () => {
    await expect(runFreshnessCycle({ directory, runnerId: "r", limit: 10 })).rejects.toThrow(/executor/);
    await expect(runFreshnessCycle({ directory: "", runnerId: "r", limit: 10, execute: async () => ({ cost: 0 }) }))
      .rejects.toThrow(/directory/);
  });

  it("names every outcome it can report", () => {
    expect(Object.keys(RUN_OUTCOME).sort()).toEqual([
      "ALREADY_EXECUTED", "EXECUTED", "EXECUTOR_FAILED", "NOT_RESERVED", "SPEND_UNKNOWN",
    ]);
  });
});
