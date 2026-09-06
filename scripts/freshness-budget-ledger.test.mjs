import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  BUDGET_OUTCOME,
  budgetState,
  releaseReservation,
  reserveBudget,
  settleReservation,
} from "./freshness-budget-ledger.mjs";

const LEDGER_CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), "freshness-budget-ledger.mjs");

let directory;

beforeEach(() => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), "budget-ledger-"));
});

afterEach(() => {
  fs.rmSync(directory, { recursive: true, force: true });
});

describe("holding the money, not just costing it", () => {
  it("grants a reservation within the limit and refuses one beyond it", () => {
    const first = reserveBudget({ directory, runnerId: "a", estimate: 60, limit: 100 });
    expect(first.granted).toBe(true);
    const second = reserveBudget({ directory, runnerId: "b", estimate: 50, limit: 100 });
    expect(second.granted).toBe(false);
    expect(second.outcome).toBe(BUDGET_OUTCOME.WOULD_EXCEED_LIMIT);
    expect(reserveBudget({ directory, runnerId: "b", estimate: 40, limit: 100 }).granted).toBe(true);
  });

  it("refuses invalid requests rather than letting them create budget", () => {
    expect(reserveBudget({ directory, runnerId: "a", estimate: -5, limit: 100 }).outcome)
      .toBe(BUDGET_OUTCOME.INVALID_REQUEST);
    expect(reserveBudget({ directory, runnerId: "", estimate: 5, limit: 100 }).outcome)
      .toBe(BUDGET_OUTCOME.INVALID_REQUEST);
    expect(reserveBudget({ directory, runnerId: "a", estimate: 5, limit: null }).outcome)
      .toBe(BUDGET_OUTCOME.NO_APPROVED_LIMIT);
    expect(budgetState({ directory, limit: 100 }).outstanding).toBe(0);
  });

  it("stops two isolated runners from both spending the same allowance", () => {
    // Two processes, not two calls: this is the case the pure affordability
    // calculation cannot decide, because each holds its own snapshot showing
    // the full remaining allowance.
    const run = (runnerId) => JSON.parse(execFileSync(
      "node",
      [LEDGER_CLI, directory, runnerId, "80", "100"],
      { encoding: "utf8" },
    ));
    const outcomes = [run("runner-one"), run("runner-two")];
    expect(outcomes.filter((entry) => entry.granted)).toHaveLength(1);
    expect(outcomes.filter((entry) => !entry.granted)[0].outcome).toBe(BUDGET_OUTCOME.WOULD_EXCEED_LIMIT);
    expect(budgetState({ directory, limit: 100 }).outstanding).toBe(80);
  });
});

describe("settlement and release", () => {
  it("records the actual cost, not the estimate", () => {
    // An estimate that was wrong must not silently become the recorded spend.
    const held = reserveBudget({ directory, runnerId: "a", estimate: 50, limit: 100 });
    settleReservation({ directory, token: held.token, actualCost: 32 });
    const state = budgetState({ directory, limit: 100 });
    expect(state.spent).toBe(32);
    expect(state.outstanding).toBe(0);
    expect(state.remaining).toBe(68);
  });

  it("refuses to settle an unknown or already-settled reservation", () => {
    const held = reserveBudget({ directory, runnerId: "a", estimate: 10, limit: 100 });
    settleReservation({ directory, token: held.token, actualCost: 10 });
    expect(settleReservation({ directory, token: held.token, actualCost: 10 }).outcome)
      .toBe(BUDGET_OUTCOME.UNKNOWN_RESERVATION);
    expect(settleReservation({ directory, token: "made-up", actualCost: 1 }).outcome)
      .toBe(BUDGET_OUTCOME.UNKNOWN_RESERVATION);
  });

  it("refuses a nonsensical actual cost", () => {
    const held = reserveBudget({ directory, runnerId: "a", estimate: 10, limit: 100 });
    expect(settleReservation({ directory, token: held.token, actualCost: -1 }).outcome)
      .toBe(BUDGET_OUTCOME.INVALID_REQUEST);
    expect(budgetState({ directory, limit: 100 }).spent).toBe(0);
  });

  it("gives an abandoned hold back without spending it", () => {
    const held = reserveBudget({ directory, runnerId: "a", estimate: 40, limit: 100 });
    expect(releaseReservation({ directory, token: held.token }).released).toBe(true);
    const state = budgetState({ directory, limit: 100 });
    expect(state.spent).toBe(0);
    expect(state.remaining).toBe(100);
  });
});

describe("crash recovery", () => {
  it("reclaims a hold whose runner never came back, and says so", () => {
    // A crashed runner must not sterilise the budget until a person notices.
    const start = Date.parse("2026-09-06T00:00:00.000Z");
    reserveBudget({ directory, runnerId: "crashed", estimate: 90, limit: 100, now: start });
    const later = start + 20 * 60 * 1000;
    const next = reserveBudget({ directory, runnerId: "fresh", estimate: 90, limit: 100, now: later });
    expect(next.granted).toBe(true);
    expect(next.reclaimed).toBe(1);
    // Recovery is recorded, never silent.
    expect(budgetState({ directory, limit: 100, now: later }).recoveredCount).toBe(1);
  });

  it("does not reclaim a hold that is still inside its lease", () => {
    const start = Date.parse("2026-09-06T00:00:00.000Z");
    reserveBudget({ directory, runnerId: "working", estimate: 90, limit: 100, now: start });
    const soon = start + 60 * 1000;
    const next = reserveBudget({ directory, runnerId: "other", estimate: 90, limit: 100, now: soon });
    expect(next.granted).toBe(false);
    expect(next.reclaimed).toBe(0);
  });

  it("survives an unreadable ledger rather than refusing every future run", () => {
    fs.writeFileSync(path.join(directory, "budget.json"), "{ truncated");
    expect(reserveBudget({ directory, runnerId: "a", estimate: 10, limit: 100 }).granted).toBe(true);
  });
});
