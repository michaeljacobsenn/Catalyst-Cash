// One freshness cycle: choose the work, pay for it, do it, settle up.
//
// The selector already decides what is worth doing and what it would cost, and
// the ledger already owns durable, locked reservations. Nothing joined them, so
// the boundary where a decision becomes a charge had never been exercised. This
// is that join and nothing more — it adds no accounting of its own.
//
// The ledger is explicit that a reservation token "authorizes accounting only;
// it is not an execution deduper". So execution is journalled here, separately
// from the money:
//
//   STARTED  written before the executor is called
//   DONE     written after it returns, with what it actually cost
//
// A journal entry left at STARTED is an execution that may or may not have
// happened and may or may not have spent. A replay must not run it again, and
// it must not settle it at a cost nobody measured or release it as unspent.
// It stays unknown, the hold stays held, and the cycle says so.
//
// Everything here is local and bounded: no scheduler, no network, no paid call,
// and the caller supplies both the executor and an isolated state directory.

import fs from "node:fs";
import path from "node:path";

import { reserveBudget, budgetState, settleReservation } from "./freshness-budget-ledger.mjs";
import { BLOCKED_REASONS, selectFreshnessWork } from "./freshness-work-selection.mjs";

const JOURNAL_FILE = "freshness-run-journal.json";
const JOURNAL_SCHEMA_VERSION = 1;

export const RUN_OUTCOME = Object.freeze({
  EXECUTED: "EXECUTED",
  NOT_RESERVED: "NOT_RESERVED",
  ALREADY_EXECUTED: "ALREADY_EXECUTED",
  SPEND_UNKNOWN: "SPEND_UNKNOWN",
  EXECUTOR_FAILED: "EXECUTOR_FAILED",
});

function journalPath(directory) {
  return path.join(directory, JOURNAL_FILE);
}

function readJournal(directory) {
  try {
    const parsed = JSON.parse(fs.readFileSync(journalPath(directory), "utf8"));
    if (parsed?.schemaVersion !== JOURNAL_SCHEMA_VERSION || !Array.isArray(parsed.attempts)) {
      // Unreadable is not empty: forgetting attempts is how a replay
      // double-executes.
      throw new Error("EXECUTION_JOURNAL_UNREADABLE");
    }
    return parsed;
  } catch (error) {
    if (error?.code === "ENOENT") return { schemaVersion: JOURNAL_SCHEMA_VERSION, attempts: [] };
    throw error instanceof Error && error.message === "EXECUTION_JOURNAL_UNREADABLE"
      ? error
      : new Error("EXECUTION_JOURNAL_UNREADABLE");
  }
}

function writeJournal(directory, journal) {
  const target = journalPath(directory);
  const temporary = `${target}.${process.pid}.tmp`;
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(temporary, `${JSON.stringify(journal, null, 2)}\n`);
  fs.renameSync(temporary, target);
}

function recordAttempt(directory, requestId, patch) {
  const journal = readJournal(directory);
  const existing = journal.attempts.find((entry) => entry.requestId === requestId);
  if (existing) Object.assign(existing, patch);
  else journal.attempts.push({ requestId, ...patch });
  writeJournal(directory, journal);
}

/** The work attempt a candidate represents, stable across replays of that attempt. */
export function workRequestId(candidate) {
  return `${candidate.id}#${Number(candidate.retryCount) || 0}`;
}

/**
 * Run one cycle.
 *
 * `execute(candidate)` performs the work and returns `{ cost }`. It is called
 * at most once per work attempt, ever, and never at all when nothing is due or
 * the allowance cannot be established.
 */
export async function runFreshnessCycle({
  candidates = [],
  directory,
  runnerId,
  limit = null,
  execute,
  now = Date.now(),
  batchSize = 10,
  discoveryReserve = 2,
  leaseMs,
} = {}) {
  if (typeof execute !== "function") throw new Error("INVALID_REQUEST: an executor is required");
  if (typeof directory !== "string" || directory.trim() === "") {
    throw new Error("INVALID_REQUEST: an isolated state directory is required");
  }
  const allowanceAvailable = Number.isFinite(limit) && limit >= 0;
  const state = allowanceAvailable ? budgetState({ directory, limit, now }) : null;
  const selection = selectFreshnessWork({
    candidates,
    now,
    batchSize,
    discoveryReserve,
    allowance: allowanceAvailable ? { limit, spent: state.spent, reservedByOthers: state.outstanding } : null,
  });

  // Nothing due, or no allowance to charge against: the executor is not called
  // at all, and that is reported rather than dressed up as a completed cycle.
  if (!allowanceAvailable) {
    return summarise(selection, [], { allowanceAvailable: false, executorCalls: 0 });
  }
  if (selection.selected.length === 0) {
    return summarise(selection, [], { allowanceAvailable: true, executorCalls: 0 });
  }

  const attempts = [];
  let executorCalls = 0;
  for (const candidate of selection.selected) {
    const requestId = workRequestId(candidate);
    const journalled = readJournal(directory).attempts.find((entry) => entry.requestId === requestId);
    if (journalled?.status === "DONE") {
      // Already performed. The ledger settles idempotently, so this is a replay
      // and not a second charge.
      attempts.push({ id: candidate.id, requestId, outcome: RUN_OUTCOME.ALREADY_EXECUTED, cost: journalled.cost });
      continue;
    }
    if (journalled?.status === "STARTED") {
      // An execution interrupted between the call and its result. Nobody knows
      // whether it ran or what it spent; the hold stays held until a person
      // reconciles it.
      attempts.push({ id: candidate.id, requestId, outcome: RUN_OUTCOME.SPEND_UNKNOWN, cost: null });
      continue;
    }
    const reservation = reserveBudget({
      directory, runnerId, requestId, estimate: candidate.estimatedCost, limit, now,
      ...(leaseMs === undefined ? {} : { leaseMs }),
    });
    if (!reservation.granted) {
      attempts.push({ id: candidate.id, requestId, outcome: RUN_OUTCOME.NOT_RESERVED, reason: reservation.outcome });
      continue;
    }
    recordAttempt(directory, requestId, { status: "STARTED", token: reservation.token, startedAt: new Date(now).toISOString() });
    let result;
    try {
      executorCalls += 1;
      result = await execute(candidate);
    } catch (error) {
      // The executor reported a failure, but not that it spent nothing. Leaving
      // the hold is the honest outcome; only a caller that has reconciled the
      // spend may release it.
      attempts.push({ id: candidate.id, requestId, outcome: RUN_OUTCOME.EXECUTOR_FAILED,
        reason: error?.message || String(error), cost: null });
      continue;
    }
    const cost = result?.cost;
    // `Number(null)` is zero, and zero is a measurement. An absent cost is not.
    if (typeof cost !== "number" || !Number.isFinite(cost) || cost < 0) {
      // An unmeasured cost is unavailable, not zero.
      attempts.push({ id: candidate.id, requestId, outcome: RUN_OUTCOME.SPEND_UNKNOWN, cost: null });
      continue;
    }
    recordAttempt(directory, requestId, { status: "DONE", cost, finishedAt: new Date(now).toISOString() });
    const settlement = settleReservation({ directory, token: reservation.token, actualCost: cost, now });
    attempts.push({ id: candidate.id, requestId, outcome: RUN_OUTCOME.EXECUTED, cost, settled: settlement.settled });
  }
  return summarise(selection, attempts, { allowanceAvailable: true, executorCalls });
}

function summarise(selection, attempts, { allowanceAvailable, executorCalls }) {
  const of = (outcome) => attempts.filter((entry) => entry.outcome === outcome).map((entry) => entry.id).sort();
  return {
    allowanceAvailable,
    executorCalls,
    selectedIds: selection.selectedIds,
    executedIds: of(RUN_OUTCOME.EXECUTED),
    alreadyExecutedIds: of(RUN_OUTCOME.ALREADY_EXECUTED),
    // Held money nobody can account for. Named, never quietly released.
    unknownSpendIds: [...of(RUN_OUTCOME.SPEND_UNKNOWN), ...of(RUN_OUTCOME.EXECUTOR_FAILED)].sort(),
    notReservedIds: of(RUN_OUTCOME.NOT_RESERVED),
    attempts,
    // Due work waiting on money or a measurement, from the selector's own view.
    blocked: selection.blocked,
    noWork: selection.noWork && allowanceAvailable,
    settledCost: attempts.filter((entry) => entry.outcome === RUN_OUTCOME.EXECUTED)
      .reduce((sum, entry) => sum + entry.cost, 0),
  };
}

export const __journalForTests = { read: readJournal, blockedReasons: BLOCKED_REASONS };
