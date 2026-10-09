// Maintenance inside the bounded recurring path.
//
// The point of these cases is not that files disappear — that is covered by the
// unit-level regressions — but that performing maintenance changes nothing
// about what the recurring path charges, executes or owes.
//
// Two properties matter and pull in opposite directions. Maintenance must run
// on a cycle that does no work, because a settled policy is exactly the state
// whose residue grows unattended and never gets tidied; and it must not, by
// running, cause a second execution or a second charge for an occurrence that
// is already accounted for. So every cycle below asks for maintenance, and the
// A / replay-A / B / replay-B sequence still has to charge exactly twice.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { budgetState } from "./freshness-budget-ledger.mjs";
import { readExecutionJournal } from "./freshness-execution-journal.mjs";
import { MAINTENANCE_RETENTION, DIAGNOSTIC_CAPTURE_DIRECTORY } from "./freshness-state-maintenance.mjs";
import { OUTPUT_CLAIM_DIRECTORY, loadDurableRuntime, openDurableState } from "./apple-card-durable-lifecycle.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ENTRY = path.join(HERE, "freshness-a5-integration.mjs");
const BEFORE_EXPIRY = "2026-07-10T18:00:00.000Z";
const OCCURRENCE_A = "2026-07-10T12:00:00.000Z";
const OCCURRENCE_B = "2026-07-11T12:00:00.000Z";
const AGGREGATE = { daily: 10, monthly: 100 };
const DAY_MS = 86_400_000;
const POLICY = JSON.stringify([{
  sourceId: "synthetic-apple-card-rewards-fixture",
  surfaceId: "REWARDS_CATALOG_SYNTHETIC",
  cadenceDays: 1,
  anchorAt: OCCURRENCE_A,
  category: "RECURRING_FRESHNESS",
}]);
const temporaryDirectories = [];
let runtime;

function workspace(prefix) {
  const created = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  temporaryDirectories.push(created);
  return { base: created, stateRoot: path.join(created, "a3"), freshness: path.join(created, "freshness") };
}

function removeSealedTree(target) {
  let entries;
  try {
    fs.chmodSync(target, 0o700);
    entries = fs.readdirSync(target, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.isDirectory() && !entry.isSymbolicLink()) removeSealedTree(path.join(target, entry.name));
  }
}

function cycle(space, { args = [] } = {}) {
  const run = spawnSync(process.execPath, [ENTRY,
    "--state-root", space.stateRoot, "--freshness", space.freshness,
    "--cycle-clock", BEFORE_EXPIRY, "--fixture", JSON.stringify({ "catch-all": "2.25" }),
    ...args,
  ], { cwd: HERE, encoding: "utf8", timeout: 240_000 });
  const head = run.stdout.split("\nQUEUED FRESHNESS CYCLE")[0].trim();
  return { status: run.status, stderr: run.stderr, result: head.startsWith("{") ? JSON.parse(head) : null };
}

/** One recurring occurrence, with maintenance asked for explicitly. */
function maintainedCycle(space, now) {
  return cycle(space, { args: ["--recurring-policy", POLICY, "--recurring-now", now, "--maintain"] });
}

function durable(space) {
  const opened = openDurableState({ runtime, stateRoot: space.stateRoot, lock: false });
  try {
    return {
      captureReceipts: Number(opened.ledger.db
        .prepare("SELECT COUNT(*) AS count FROM candidate_capture_receipts").get().count),
      attempts: Number(opened.ledger.db
        .prepare("SELECT COUNT(*) AS count FROM attempts").get().count),
      claims: readExecutionJournal(space.freshness).attempts
        .map((entry) => ({ requestId: entry.requestId, status: entry.status, cost: entry.cost })),
      budget: budgetState({ directory: space.freshness, limit: AGGREGATE, now: Date.now() }),
    };
  } finally {
    opened.close();
  }
}

function listing(directory) {
  try {
    return fs.readdirSync(directory).sort();
  } catch {
    return [];
  }
}

function age(target, days) {
  const when = new Date(Date.now() - days * DAY_MS);
  fs.utimesSync(target, when, when);
}

beforeAll(async () => {
  runtime = await loadDurableRuntime();
}, 180_000);

afterAll(() => {
  for (const created of temporaryDirectories) {
    removeSealedTree(created);
    fs.rmSync(created, { recursive: true, force: true });
  }
});

describe("maintenance runs inside the recurring path without changing what it owes", () => {
  let space;
  let runs;

  beforeAll(() => {
    space = workspace("a5-maintained-");
    expect(cycle(space, { args: ["--seed-synthetic-registry"] }).status).toBe(0);
    runs = {
      first: maintainedCycle(space, OCCURRENCE_A),
      replayA: maintainedCycle(space, OCCURRENCE_A),
      second: maintainedCycle(space, OCCURRENCE_B),
      replayB: maintainedCycle(space, OCCURRENCE_B),
    };
  }, 480_000);

  it("executes each occurrence once and charges exactly twice", () => {
    expect(runs.first.result.executorCalls).toBe(1);
    expect(runs.replayA.result.executorCalls).toBe(0);
    expect(runs.second.result.executorCalls).toBe(1);
    expect(runs.replayB.result.executorCalls).toBe(0);
    const state = durable(space);
    expect(state.claims).toHaveLength(2);
    expect(state.claims.map((claim) => claim.requestId)).toEqual([
      expect.stringContaining(`~${OCCURRENCE_A}`), expect.stringContaining(`~${OCCURRENCE_B}`),
    ]);
    expect(state.budget.spent).toBe(2);
  });

  it("performs maintenance on the replay cycles, which acquire nothing", () => {
    for (const run of [runs.replayA, runs.replayB]) {
      expect(run.status).toBe(0);
      expect(run.result.maintenance).not.toBeNull();
      expect(run.result.maintenance.requests).toBe(0);
    }
  });

  it("leaves no outstanding hold and no unsettled claim behind", () => {
    const state = durable(space);
    expect(state.budget.outstanding).toBe(0);
    expect(state.claims.every((claim) => claim.status === "SETTLED")).toBe(true);
  });
});

describe("a cycle with nothing due still maintains, and still charges nothing", () => {
  it("reclaims eligible residue on an occurrence that is already complete", () => {
    const space = workspace("a5-maintained-notdue-");
    expect(cycle(space, { args: ["--seed-synthetic-registry"] }).status).toBe(0);
    expect(maintainedCycle(space, OCCURRENCE_A).result.executorCalls).toBe(1);
    const before = durable(space);
    expect(before.budget.spent).toBe(1);

    const captures = path.join(space.stateRoot, DIAGNOSTIC_CAPTURE_DIRECTORY);
    const attemptId = listing(captures)[0];
    expect(attemptId).toBeTruthy();
    age(path.join(captures, attemptId), MAINTENANCE_RETENTION.diagnosticRetentionDays + 5);

    // The same occurrence again: nothing to execute, nothing to reserve, and
    // maintenance is the only thing this cycle does.
    const replay = maintainedCycle(space, OCCURRENCE_A);
    expect(replay.status).toBe(0);
    expect(replay.result.executorCalls).toBe(0);
    expect(replay.result.maintenance.diagnosticCaptures.removed).toEqual([attemptId]);
    expect(listing(captures)).not.toContain(attemptId);

    // No claim was removed, because the output each one names is still there.
    expect(replay.result.maintenance.outputClaims.removed).toEqual([]);

    const after = durable(space);
    expect(after.budget.spent).toBe(before.budget.spent);
    expect(after.budget.outstanding).toBe(0);
    expect(after.claims).toEqual(before.claims);
    expect(after.captureReceipts).toBe(before.captureReceipts);
    // No attempt was begun to do the maintenance.
    expect(after.attempts).toBe(before.attempts);
  }, 480_000);

  it("maintains a policy occurrence that has not come round yet", () => {
    const space = workspace("a5-maintained-early-");
    expect(cycle(space, { args: ["--seed-synthetic-registry"] }).status).toBe(0);
    const early = cycle(space, {
      args: ["--recurring-policy", POLICY, "--recurring-now", "2026-07-09T12:00:00.000Z", "--maintain"],
    });
    expect(early.status).toBe(0);
    expect(early.result.executorCalls).toBe(0);
    expect(early.result.maintenance).not.toBeNull();
    expect(early.result.maintenance.requests).toBe(0);
    const state = durable(space);
    expect(state.budget.spent).toBe(0);
    expect(state.budget.outstanding).toBe(0);
    expect(state.attempts).toBe(0);
    expect(listing(path.join(space.stateRoot, OUTPUT_CLAIM_DIRECTORY))).toEqual([]);
  }, 300_000);
});
