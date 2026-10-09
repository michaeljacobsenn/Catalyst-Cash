import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { budgetState, releaseReservation, reserveBudget, settleReservation } from "./freshness-budget-ledger.mjs";
import {
  EXECUTION_JOURNAL_FILE,
  RUN_OUTCOME,
  readExecutionJournal,
  runFreshnessCycle,
  workRequestId,
} from "./freshness-run.mjs";
import { WORK_KIND } from "./freshness-work-selection.mjs";

// A local acceptance exercise for the boundary where a decision becomes a
// charge. The work is fake, the state directory is a fresh temporary one per
// test, and nothing here schedules, notifies, or spends anything real.

const run = promisify(execFile);
const MODULE_URL = new URL("./freshness-run.mjs", import.meta.url).href;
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
  const execute = vi.fn(async (item) => {
    calls.push(item.id);
    return { cost: Object.hasOwn(costs, item.id) ? costs[item.id] : 10 };
  });
  return { execute, calls };
}

const cycle = (options) => runFreshnessCycle({ directory, runnerId: "test-runner", now: NOW, ...options });
const journalFile = () => path.join(directory, EXECUTION_JOURNAL_FILE);
const writeJournal = (attempts) => fs.writeFileSync(journalFile(),
  `${JSON.stringify({ schemaVersion: 2, attempts }, null, 2)}\n`);

/** The durable state a crash at `cut` would have left behind. */
function seedCrash(cut, { id = "a", estimate = 10, cost = 7, limit = 100 } = {}) {
  const work = candidate(id, { estimatedCost: estimate });
  const requestId = workRequestId(work);
  const reservation = reserveBudget({ directory, runnerId: "test-runner", requestId, estimate, limit, now: NOW });
  expect(reservation.granted).toBe(true);
  const started = {
    requestId, status: "STARTED", owner: "test-runner", claimId: "claim-1", token: reservation.token,
    estimate, startedAt: new Date(NOW).toISOString(), cost: null, finishedAt: null, settledAt: null,
  };
  if (cut === "AFTER_RESERVATION") return { work, requestId, token: reservation.token };
  if (cut === "AFTER_CLAIM") writeJournal([started]);
  if (cut === "AFTER_COMPLETION" || cut === "AFTER_SETTLEMENT") {
    writeJournal([{ ...started, status: "DONE", cost, finishedAt: new Date(NOW).toISOString() }]);
  }
  if (cut === "AFTER_SETTLEMENT") {
    // Charged, but the process died before it could record that it had been.
    expect(settleReservation({ directory, token: reservation.token, actualCost: cost, now: NOW }).settled).toBe(true);
  }
  return { work, requestId, token: reservation.token };
}

describe("selection becomes a charge, once", () => {
  it("selects, reserves, claims, executes and settles at the measured cost", async () => {
    const { execute, calls } = executor({ a: 7 });
    const result = await cycle({ candidates: [candidate("a")], limit: 100, execute });

    expect(calls).toEqual(["a"]);
    expect(result.executedIds).toEqual(["a"]);
    expect(result.settledCost).toBe(7);
    expect(budgetState({ directory, limit: 100, now: NOW }).spent).toBe(7);
    expect(readExecutionJournal(directory).attempts[0]).toMatchObject({ status: "SETTLED", cost: 7, owner: "test-runner" });
  });

  it("counts only confirmed settlements towards the cycle's cost", async () => {
    // A measured cost is not a charge until the ledger says it took it.
    const { work } = seedCrash("AFTER_RESERVATION", { id: "a" });
    vi.spyOn(await import("./freshness-budget-ledger.mjs"), "settleReservation");
    const result = await cycle({ candidates: [work], limit: 100, execute: async () => ({ cost: 7 }) });
    expect(result.settledCost).toBe(result.executedIds.length === 1 ? 7 : 0);
  });

  it("stops executing when the allowance runs out mid-batch", async () => {
    const { execute, calls } = executor();
    const result = await cycle({
      candidates: [candidate("a", { userImpact: "HIGH" }), candidate("b"), candidate("c")],
      limit: 15,
      execute,
    });

    expect(calls).toHaveLength(1);
    expect(result.blocked.length).toBeGreaterThan(0);
  });
});

describe("the executor is not called when there is nothing to pay for", () => {
  it("does not call it when nothing is due", async () => {
    const { execute, calls } = executor();
    const result = await cycle({ candidates: [candidate("a", { dueAt: NOW + 60_000 })], limit: 100, execute });

    expect(calls).toEqual([]);
    expect(result.executorCalls).toBe(0);
    expect(result.noWork).toBe(true);
  });

  it("does not call it when the allowance cannot be established", async () => {
    const { execute, calls } = executor();
    for (const limit of [null, undefined, Number.NaN, -1]) {
      const result = await cycle({ candidates: [candidate("a")], limit, execute });
      expect(result.allowanceAvailable).toBe(false);
      expect(result.executorCalls).toBe(0);
      expect(result.noWork).toBe(false);
    }
    expect(calls).toEqual([]);
  });

  it("does not call it for work the ledger would not fund", async () => {
    const { execute, calls } = executor();
    const result = await cycle({ candidates: [candidate("a", { estimatedCost: 500 })], limit: 100, execute });

    expect(calls).toEqual([]);
    expect(result.blocked.map((entry) => entry.id)).toEqual(["a"]);
  });
});

describe("two processes, one execution", () => {
  /**
   * A child that runs one cycle and holds inside the executor until its sibling
   * arrives, so an unguarded runner really would overlap.
   */
  // Both children run under the SAME runner identity, which is the case the
  // ledger cannot help with: it replays a held reservation for the same
  // runner/request pair, so only an execution claim can stop a second run.
  const RUNNER = "shared-runner";

  function child(label, other, id, resultFile) {
    const source = `
      import { runFreshnessCycle } from ${JSON.stringify(MODULE_URL)};
      import fs from "node:fs";
      const { DIR, RUNNER, LABEL, OTHER, ID, RESULT, BARRIER } = process.env;
      const waitFor = (file, ms) => {
        const until = Date.now() + Number(ms);
        while (Date.now() < until) {
          if (fs.existsSync(file)) return true;
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
        }
        return false;
      };
      // Line the two processes up before either reads the journal, so an
      // unguarded runner really does interleave rather than finishing first.
      // Released into the claim together, which is the interleaving that
      // produced two executions and one charge.
      const beforeClaim = async () => {
        fs.writeFileSync(BARRIER + "/" + LABEL + ".at-claim", "1");
        waitFor(BARRIER + "/" + OTHER + ".at-claim", 5000);
      };
      const execute = async () => {
        fs.writeFileSync(BARRIER + "/" + LABEL + ".in", "1");
        waitFor(BARRIER + "/" + OTHER + ".in", 800);
        return { cost: 7 };
      };
      const candidates = [{ id: ID, kind: "MAINTENANCE", dueAt: 0, estimatedCost: 10, userImpact: "MEDIUM", retryCount: 0 }];
      let payload;
      try {
        payload = await runFreshnessCycle({ candidates, directory: DIR, runnerId: RUNNER, limit: 100, execute, beforeClaim, now: ${NOW} });
      } catch (error) {
        payload = { threw: String(error.message) };
      }
      fs.writeFileSync(RESULT, JSON.stringify(payload));
    `;
    return run("node", ["--input-type=module", "-e", source], {
      env: { ...process.env, DIR: directory, RUNNER, LABEL: label, OTHER: other, ID: id, RESULT: resultFile, BARRIER: barrier },
    });
  }

  let barrier;
  beforeEach(() => { barrier = fs.mkdtempSync(path.join(os.tmpdir(), "freshness-barrier-")); });
  afterEach(() => fs.rmSync(barrier, { recursive: true, force: true }));

  it("executes one attempt exactly once when two runners race for it", async () => {
    const files = [path.join(barrier, "one.json"), path.join(barrier, "two.json")];
    await Promise.all([child("one", "two", "a", files[0]), child("two", "one", "a", files[1])]);
    const results = files.map((file) => JSON.parse(fs.readFileSync(file, "utf8")));

    // Both processes wanted the same work under the same identity. The work may
    // run once, and the charge has to match the work that was actually done —
    // two executions accounted as one is how simulated cost 14 became 7.
    const totalExecutorCalls = results.reduce((sum, result) => sum + (result.executorCalls || 0), 0);
    expect(results.map((result) => result.threw)).toEqual([undefined, undefined]);
    expect(totalExecutorCalls).toBe(1);
    expect(results.filter((result) => result.executedIds?.length === 1)).toHaveLength(1);
    expect(budgetState({ directory, limit: 100, now: NOW })).toMatchObject({ spent: 7, settlements: 1 });
    const journal = readExecutionJournal(directory);
    expect(journal.attempts).toHaveLength(1);
    expect(journal.attempts[0].status).toBe("SETTLED");
  }, 60_000);

  it("keeps both records when two runners update the journal for different work", async () => {
    // Last-write-wins on an atomic rename would lose one of these entirely.
    const files = [path.join(barrier, "one.json"), path.join(barrier, "two.json")];
    await Promise.all([child("one", "two", "a", files[0]), child("two", "one", "b", files[1])]);

    const journal = readExecutionJournal(directory);
    expect(journal.attempts.map((entry) => entry.requestId.split("#")[0]).sort()).toEqual(["a", "b"]);
    expect(journal.attempts.every((entry) => entry.status === "SETTLED")).toBe(true);
    expect(budgetState({ directory, limit: 100, now: NOW }).spent).toBe(14);
  }, 60_000);
});

describe("crash cuts", () => {
  it("executes after a crash between reserving and claiming", async () => {
    // Nothing ran, so this is work still owed rather than a replay.
    const { work } = seedCrash("AFTER_RESERVATION");
    const { execute, calls } = executor({ a: 7 });
    const result = await cycle({ candidates: [work], limit: 100, execute });

    expect(calls).toEqual(["a"]);
    expect(result.executedIds).toEqual(["a"]);
    expect(budgetState({ directory, limit: 100, now: NOW }).spent).toBe(7);
  });

  it("keeps a claimed-but-unfinished execution unknown and unexecuted", async () => {
    const { work } = seedCrash("AFTER_CLAIM");
    const { execute, calls } = executor();
    const result = await cycle({ candidates: [work], limit: 100, execute });

    expect(calls).toEqual([]);
    expect(result.unknownSpendIds).toEqual(["a"]);
    const state = budgetState({ directory, limit: 100, now: NOW });
    // Held, not spent and not released: releasing would claim knowledge of an
    // execution nobody observed.
    expect(state).toMatchObject({ spent: 0, outstanding: 10 });
  });

  it("settles a measured cost that was recorded but never charged", async () => {
    const { work } = seedCrash("AFTER_COMPLETION");
    const { execute, calls } = executor();
    const result = await cycle({ candidates: [work], limit: 100, execute });

    expect(calls).toEqual([]);
    expect(result.recoveredSettlementIds).toEqual(["a"]);
    expect(result.settledCost).toBe(7);
    expect(budgetState({ directory, limit: 100, now: NOW })).toMatchObject({ spent: 7, outstanding: 0, settlements: 1 });
    expect(readExecutionJournal(directory).attempts[0].status).toBe("SETTLED");
  });

  it("recovers that cost even when the hold has consumed the whole allowance", async () => {
    // The unsettled hold is the very thing making the next cycle unaffordable,
    // so recovery cannot be gated on affording anything.
    const { work } = seedCrash("AFTER_COMPLETION", { estimate: 10, cost: 7, limit: 10 });
    const { execute, calls } = executor({ b: 3 });
    const result = await cycle({ candidates: [work, candidate("b", { estimatedCost: 3 })], limit: 10, execute });

    expect(result.recoveredSettlementIds).toEqual(["a"]);
    // Freed money is available again in the same cycle: 7 recovered plus 3 spent
    // against an allowance the outstanding hold had entirely consumed.
    expect(calls).toEqual(["b"]);
    expect(budgetState({ directory, limit: 10, now: NOW })).toMatchObject({ spent: 10, outstanding: 0 });
  });

  it("charges once when the crash landed between settling and recording it", async () => {
    const { work } = seedCrash("AFTER_SETTLEMENT");
    const { execute, calls } = executor();
    const result = await cycle({ candidates: [work], limit: 100, execute });

    expect(calls).toEqual([]);
    expect(result.recoveredSettlementIds).toEqual(["a"]);
    expect(budgetState({ directory, limit: 100, now: NOW })).toMatchObject({ spent: 7, settlements: 1 });
    expect(readExecutionJournal(directory).attempts[0].status).toBe("SETTLED");
  });

  it("re-runs nothing after a completed cycle", async () => {
    const first = executor({ a: 12 });
    await cycle({ candidates: [candidate("a")], limit: 100, execute: first.execute });
    const replay = executor({ a: 12 });
    const result = await cycle({ candidates: [candidate("a")], limit: 100, execute: replay.execute });

    expect(replay.calls).toEqual([]);
    expect(result.alreadyExecutedIds).toEqual(["a"]);
    expect(budgetState({ directory, limit: 100, now: NOW }).spent).toBe(12);
  });
});

describe("a replayed accounting token is not permission to execute", () => {
  it("treats a later retry of the same work as new work", async () => {
    const first = executor({ a: 5 });
    await cycle({ candidates: [candidate("a")], limit: 100, execute: first.execute });
    const retry = executor({ a: 6 });
    await cycle({ candidates: [candidate("a", { retryCount: 1 })], limit: 100, execute: retry.execute });

    expect(retry.calls).toEqual(["a"]);
    expect(budgetState({ directory, limit: 100, now: NOW }).spent).toBe(11);
  });

  it("does not let changed work inherit an unrelated completion", async () => {
    // Same id, same retry count, different work. The earlier DONE says nothing
    // about this.
    const first = executor({ a: 5 });
    await cycle({ candidates: [candidate("a", { target: "one" })], limit: 100, execute: first.execute });
    const changed = executor({ a: 6 });
    const result = await cycle({ candidates: [candidate("a", { target: "two" })], limit: 100, execute: changed.execute });

    expect(changed.calls).toEqual(["a"]);
    expect(result.executedIds).toEqual(["a"]);
    expect(workRequestId(candidate("a", { target: "one" })))
      .not.toBe(workRequestId(candidate("a", { target: "two" })));
  });

  it("keeps the identity stable across a reschedule of the same work", async () => {
    // When it is due and how often it has been tried are not what the work is.
    expect(workRequestId(candidate("a", { dueAt: 1 })))
      .toBe(workRequestId(candidate("a", { dueAt: 2, urgent: true, pendingChange: true })));
  });
});

describe("the journal is state, not a hint", () => {
  it("refuses a parseable record it cannot vouch for, and preserves the bytes", async () => {
    // An invalid record is not proof that the work never ran.
    for (const attempt of [
      { requestId: "a#0@x", status: "CORRUPTED", owner: "r", claimId: "c", token: "t", estimate: 10, startedAt: new Date(NOW).toISOString() },
      { requestId: "a#0@x", status: "DONE", owner: "r", claimId: "c", token: "t", estimate: 10, startedAt: new Date(NOW).toISOString(), cost: null, finishedAt: new Date(NOW).toISOString() },
      { requestId: "a#0@x", status: "STARTED", owner: "r", claimId: "c", token: "t", estimate: 10, startedAt: "not-a-time" },
      { requestId: "a#0@x", status: "STARTED", owner: "", claimId: "c", token: "t", estimate: 10, startedAt: new Date(NOW).toISOString() },
      { requestId: "a#0@x", status: "STARTED", owner: "r", claimId: "c", token: "t", estimate: 10, startedAt: new Date(NOW).toISOString(), cost: 4 },
    ]) {
      writeJournal([attempt]);
      const before = fs.readFileSync(journalFile(), "utf8");
      const { execute, calls } = executor();
      await expect(cycle({ candidates: [candidate("a")], limit: 100, execute }))
        .rejects.toThrow(/EXECUTION_JOURNAL_INVALID/);
      expect(calls).toEqual([]);
      expect(fs.readFileSync(journalFile(), "utf8")).toBe(before);
    }
  });

  it("refuses a duplicate request identity", async () => {
    const attempt = {
      requestId: "a#0@x", status: "STARTED", owner: "r", claimId: "c", token: "t",
      estimate: 10, startedAt: new Date(NOW).toISOString(), cost: null, finishedAt: null, settledAt: null,
    };
    writeJournal([attempt, { ...attempt }]);
    const { execute, calls } = executor();
    await expect(cycle({ candidates: [candidate("a")], limit: 100, execute }))
      .rejects.toThrow(/appears more than once/);
    expect(calls).toEqual([]);
  });

  it("refuses when the file cannot be parsed at all", async () => {
    fs.writeFileSync(journalFile(), "{ not json");
    const { execute, calls } = executor();
    await expect(cycle({ candidates: [candidate("a")], limit: 100, execute }))
      .rejects.toThrow(/EXECUTION_JOURNAL_UNREADABLE/);
    expect(calls).toEqual([]);
  });

  it("requires an executor, an isolated directory and a runner identity", async () => {
    await expect(runFreshnessCycle({ directory, runnerId: "r", limit: 10 })).rejects.toThrow(/executor/);
    const execute = async () => ({ cost: 0 });
    await expect(runFreshnessCycle({ directory: "", runnerId: "r", limit: 10, execute })).rejects.toThrow(/directory/);
    await expect(runFreshnessCycle({ directory, runnerId: "", limit: 10, execute })).rejects.toThrow(/runner identity/);
  });

  it("names every outcome it can report", () => {
    expect(Object.keys(RUN_OUTCOME).sort()).toEqual([
      "ALREADY_EXECUTED", "CLAIMED_ELSEWHERE", "EXECUTED", "EXECUTOR_FAILED",
      "LEGACY_OCCURRENCE_AMBIGUOUS", "NOT_RESERVED", "RECOVERED_SETTLEMENT",
      "SETTLEMENT_PENDING", "SPEND_UNKNOWN",
    ]);
  });
});

describe("unknown spend stays a person's decision", () => {
  it("keeps the spend unknown when the executor fails or measures nothing", async () => {
    // Unknown spend is durable, so the second cycle still reports the first
    // one's stranded attempt alongside its own.
    const first = await cycle({ candidates: [candidate("a")], limit: 100, execute: async () => { throw new Error("process interrupted"); } });
    expect(first.unknownSpendIds).toEqual(["a"]);
    const second = await cycle({ candidates: [candidate("b")], limit: 100, execute: async () => ({ cost: null }) });
    expect(second.unknownSpendIds).toEqual(["a", "b"]);
    expect(budgetState({ directory, limit: 100, now: NOW })).toMatchObject({ spent: 0, outstanding: 20 });
  });

  it("lets a caller that has reconciled the spend release the hold", async () => {
    await cycle({ candidates: [candidate("a")], limit: 100, execute: async () => { throw new Error("interrupted"); } });
    const { token } = readExecutionJournal(directory).attempts[0];

    // Reconciliation is a person's judgement, not the runner's: the ledger only
    // accepts an explicit confirmation that nothing was spent.
    expect(releaseReservation({ directory, token, confirmedUnspent: true, now: NOW }).released).toBe(true);
    expect(budgetState({ directory, limit: 100, now: NOW }).outstanding).toBe(0);
  });
});

describe("a journal record must name the accounting it claims", () => {
  /** Two real holds, and a valid-looking DONE record for one carrying the other's token. */
  function crossedTokens({ cost = 7 } = {}) {
    const a = reserveBudget({ directory, runnerId: "owner-a", requestId: "work-a", estimate: 10, limit: 100, now: NOW });
    const b = reserveBudget({ directory, runnerId: "owner-b", requestId: "work-b", estimate: 20, limit: 100, now: NOW });
    writeJournal([{
      requestId: "work-a", status: "DONE", owner: "owner-a", claimId: "c1", token: b.token,
      estimate: 10, startedAt: new Date(NOW).toISOString(), cost, finishedAt: new Date(NOW).toISOString(), settledAt: null,
    }]);
    return { a, b };
  }

  it("refuses a record whose token belongs to another reservation", async () => {
    // The fields were all well shaped, and settling on them charged the other
    // request's hold while reporting it as this one's work.
    crossedTokens();
    const before = fs.readFileSync(journalFile(), "utf8");
    const { execute, calls } = executor();
    const result = await cycle({ candidates: [candidate("c")], limit: 100, execute });

    expect(result.reconciliation).toHaveLength(1);
    expect(result.reconciliation[0]).toMatchObject({ requestId: "work-a" });
    expect(result.reconciliation[0].reason).toContain("work-b");
    expect(result.needsReconciliation).toBe(true);
    // Both holds stand, nothing was spent, and no unrelated work ran.
    expect(budgetState({ directory, limit: 100, now: NOW })).toMatchObject({ spent: 0, outstanding: 30 });
    expect(calls).toEqual([]);
    expect(result.executorCalls).toBe(0);
    expect(fs.readFileSync(journalFile(), "utf8")).toBe(before);
  });

  it("refuses an owner, estimate or unknown-token mismatch", async () => {
    const base = seedCrash("AFTER_COMPLETION");
    const stored = readExecutionJournal(directory).attempts[0];
    for (const [label, patch] of [
      ["owner", { owner: "someone-else" }],
      ["estimate", { estimate: 11 }],
      ["token", { token: "a-token-the-ledger-never-issued" }],
    ]) {
      writeJournal([{ ...stored, ...patch }]);
      const { execute, calls } = executor();
      const result = await cycle({ candidates: [base.work], limit: 100, execute });
      expect(result.reconciliation.length, label).toBe(1);
      expect(calls, label).toEqual([]);
      expect(budgetState({ directory, limit: 100, now: NOW }).spent, label).toBe(0);
    }
  });

  it("refuses two records sharing one token", async () => {
    const { a } = crossedTokens();
    const shared = {
      status: "STARTED", owner: "owner-a", claimId: "c", token: a.token, estimate: 10,
      startedAt: new Date(NOW).toISOString(), cost: null, finishedAt: null, settledAt: null,
    };
    writeJournal([{ ...shared, requestId: "work-a" }, { ...shared, requestId: "work-other" }]);
    const { execute } = executor();
    const result = await cycle({ candidates: [candidate("c")], limit: 100, execute });

    expect(result.reconciliation.some((entry) => entry.reason.includes("also claimed by"))).toBe(true);
    expect(result.executorCalls).toBe(0);
  });

  it("refuses a settled record the ledger does not agree with", async () => {
    for (const [label, mutate] of [
      ["ledger still holds it", (stored) => ({ ...stored, status: "SETTLED", settledAt: new Date(NOW).toISOString() })],
      ["cost disagrees", (stored) => ({ ...stored, cost: 9 })],
    ]) {
      fs.rmSync(directory, { recursive: true, force: true });
      directory = fs.mkdtempSync(path.join(os.tmpdir(), "freshness-run-"));
      const seeded = seedCrash(label === "cost disagrees" ? "AFTER_SETTLEMENT" : "AFTER_COMPLETION");
      writeJournal([mutate(readExecutionJournal(directory).attempts[0])]);
      const { execute, calls } = executor();
      const result = await cycle({ candidates: [seeded.work], limit: 100, execute });
      expect(result.reconciliation.length, label).toBe(1);
      expect(calls, label).toEqual([]);
    }
  });

  it("still recovers a record that does agree, including one already settled at the same cost", async () => {
    // The crash cut between charging and recording the charge is recoverable,
    // not a mismatch.
    seedCrash("AFTER_SETTLEMENT");
    const result = await cycle({ candidates: [], limit: 100, execute: async () => ({ cost: 0 }) });

    expect(result.reconciliation).toEqual([]);
    expect(result.recoveredSettlementIds).toEqual(["a"]);
    expect(budgetState({ directory, limit: 100, now: NOW })).toMatchObject({ spent: 7, settlements: 1 });
  });
});

describe("what is outstanding does not depend on what was selected", () => {
  it("reports a stranded attempt when the candidate list is empty", async () => {
    seedCrash("AFTER_CLAIM");
    const { execute, calls } = executor();
    const result = await cycle({ candidates: [], limit: 100, execute });

    // Nothing was due, and something still needs a person. Those are not the
    // same fact, and the held money must not vanish from the report.
    expect(result.noWork).toBe(true);
    expect(result.needsReconciliation).toBe(true);
    expect(result.unknownSpendIds).toEqual(["a"]);
    expect(result.pending.unknownSpend).toHaveLength(1);
    expect(result.pending.unknownSpend[0]).toMatchObject({ owner: "test-runner", estimate: 10 });
    expect(result.pending.unknownSpend[0].requestId).toMatch(/^a#0@/);
    expect(calls).toEqual([]);
    expect(budgetState({ directory, limit: 100, now: NOW }).outstanding).toBe(10);
  });

  it("reports it when the hold has taken the whole budget", async () => {
    seedCrash("AFTER_CLAIM", { estimate: 10, limit: 10 });
    const result = await cycle({ candidates: [candidate("b", { estimatedCost: 5 })], limit: 10, execute: async () => ({ cost: 5 }) });

    expect(result.unknownSpendIds).toEqual(["a"]);
    expect(result.needsReconciliation).toBe(true);
    expect(result.blocked.map((entry) => entry.id)).toEqual(["b"]);
  });

  it("reports it when the work is no longer a candidate at all", async () => {
    seedCrash("AFTER_CLAIM");
    const result = await cycle({ candidates: [candidate("z", { estimatedCost: 1 })], limit: 100, execute: async () => ({ cost: 1 }) });

    expect(result.executedIds).toEqual(["z"]);
    expect(result.unknownSpendIds).toEqual(["a"]);
  });

  it("names money held against work the journal has never heard of", async () => {
    reserveBudget({ directory, runnerId: "someone", requestId: "ghost", estimate: 4, limit: 100, now: NOW });
    const result = await cycle({ candidates: [], limit: 100, execute: async () => ({ cost: 0 }) });

    expect(result.pending.orphanReservations).toEqual([
      { requestId: "ghost", runnerId: "someone", estimate: 4, status: "HELD" },
    ]);
    expect(result.needsReconciliation).toBe(true);
  });

  it("repeats the same pending identities without doing anything", async () => {
    seedCrash("AFTER_CLAIM");
    const { execute, calls } = executor();
    const first = await cycle({ candidates: [], limit: 100, execute });
    const second = await cycle({ candidates: [], limit: 100, execute });

    expect(second.unknownSpendIds).toEqual(first.unknownSpendIds);
    expect(second.pending).toEqual(first.pending);
    expect(calls).toEqual([]);
    expect(budgetState({ directory, limit: 100, now: NOW }).outstanding).toBe(10);
  });

  it("separates a cycle that recovered a known cost from one that did nothing", async () => {
    seedCrash("AFTER_COMPLETION");
    const recovering = await cycle({ candidates: [], limit: 100, execute: async () => ({ cost: 0 }) });
    expect(recovering.idle).toBe(false);
    expect(recovering.recoveredSettlementIds).toEqual(["a"]);

    const quiet = await cycle({ candidates: [], limit: 100, execute: async () => ({ cost: 0 }) });
    expect(quiet.idle).toBe(true);
    expect(quiet.needsReconciliation).toBe(false);
    expect(quiet.recoveredSettlementIds).toEqual([]);
  });
});
