// One freshness cycle: choose the work, claim it, pay for it, do it, settle up.
//
// The selector already decides what is worth doing and what it would cost, and
// the ledger already owns durable, locked accounting. This joins them and adds
// no accounting of its own. What it does own is *execution*, which the ledger
// deliberately does not: its own comment says a reservation token "authorizes
// accounting only; it is not an execution deduper". A replayed token is never
// evidence of permission to run the work again.
//
// So execution has a durable claim of its own, and three rules fall out of it.
//
//   Exclusive. The claim is taken inside an execution lock that serialises the
//   journal's whole read-modify-write. An atomic rename does not: two callers
//   could each read an empty journal, each replay the same held reservation,
//   each write STARTED and each call the executor — two executions, one charge.
//
//   Durable before the call. STARTED is written before the executor runs, so a
//   process that dies anywhere after it leaves an execution nobody observed the
//   end of. That stays unknown: not re-run, not settled at a cost nobody
//   measured, not released as unspent.
//
//   Recoverable. A measured cost written as DONE and interrupted before
//   settlement is a *known* cost, and known costs are settled before anything
//   else happens in the next cycle — including when the outstanding hold has
//   consumed the entire allowance, since settling is what frees it.
//
// Conservative unknown spend and recoverable known cost are reported apart,
// because they need different things from a person.
//
// This is an offline fake-work integration. It is not proof of a provider
// billing ceiling, and reserving an estimate does not make an arbitrary
// executor economically bounded: a paid executor must enforce its own
// authorized limits at its own boundary.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { reserveBudget, budgetState, reservationFacts, settleReservation } from "./freshness-budget-ledger.mjs";
import { selectFreshnessWork } from "./freshness-work-selection.mjs";

const JOURNAL_FILE = "freshness-run-journal.json";
const JOURNAL_SCHEMA_VERSION = 2;
const STARTED = "STARTED";
const DONE = "DONE";
const SETTLED = "SETTLED";
const STATUSES = new Set([STARTED, DONE, SETTLED]);
// Fields that say when work is due or how often it has been tried. They change
// without changing what the work is, so they are not part of its identity.
const SCHEDULING_FIELDS = ["dueAt", "retryNotBefore", "retryCount", "pendingChange", "urgent"];

export const RUN_OUTCOME = Object.freeze({
  EXECUTED: "EXECUTED",
  SETTLEMENT_PENDING: "SETTLEMENT_PENDING",
  RECOVERED_SETTLEMENT: "RECOVERED_SETTLEMENT",
  ALREADY_EXECUTED: "ALREADY_EXECUTED",
  CLAIMED_ELSEWHERE: "CLAIMED_ELSEWHERE",
  NOT_RESERVED: "NOT_RESERVED",
  SPEND_UNKNOWN: "SPEND_UNKNOWN",
  EXECUTOR_FAILED: "EXECUTOR_FAILED",
});

const nonnegative = (value) => Number.isFinite(value) && value >= 0;
const text = (value) => typeof value === "string" && value.trim() !== "";
const isoTime = (value) => typeof value === "string" && Number.isFinite(Date.parse(value));

function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

/** What the work *is*, so changed work cannot inherit an unrelated result. */
export function workRevision(candidate) {
  if (candidate?.revision !== undefined && candidate?.revision !== null) return String(candidate.revision);
  const work = { ...candidate };
  for (const field of SCHEDULING_FIELDS) delete work[field];
  return crypto.createHash("sha256").update(canonicalJson(work)).digest("hex").slice(0, 12);
}

/** The work attempt a candidate represents, stable across replays of that attempt. */
export function workRequestId(candidate) {
  return `${candidate.id}#${Number(candidate.retryCount) || 0}@${workRevision(candidate)}`;
}

// Separate from the ledger's accounting lock, and taken first wherever both are
// needed, so the two can never deadlock against each other. Never held across
// the executor, and never auto-deleted on age: a lock whose owner may still be
// alive is reconciled by a person, not reclaimed by a timer.
function withExecutionLock(directory, task) {
  fs.mkdirSync(directory, { recursive: true });
  const lock = path.join(directory, "execution.lock");
  let held = false;
  for (let attempt = 0; attempt < 100 && !held; attempt += 1) {
    try {
      fs.mkdirSync(lock);
      fs.writeFileSync(path.join(lock, "owner"), `${process.pid}@${crypto.randomUUID()}\n`);
      held = true;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    }
  }
  if (!held) {
    throw new Error("EXECUTION_LOCK_UNAVAILABLE: preserve the journal; reconcile lock ownership before clearing");
  }
  try {
    return task();
  } finally {
    fs.rmSync(lock, { recursive: true, force: true });
  }
}

/** Every cross-field rule a persisted attempt has to satisfy. */
function attemptProblem(attempt, seen) {
  if (!attempt || typeof attempt !== "object" || Array.isArray(attempt)) return "attempt is not an object";
  if (!text(attempt.requestId)) return "attempt has no request identity";
  if (seen.has(attempt.requestId)) return `${attempt.requestId} appears more than once`;
  if (!STATUSES.has(attempt.status)) return `${attempt.requestId} has unrecognised status ${JSON.stringify(attempt.status)}`;
  if (!text(attempt.owner) || !text(attempt.claimId)) return `${attempt.requestId} has no execution claim owner`;
  if (!text(attempt.token)) return `${attempt.requestId} has no accounting token`;
  if (!nonnegative(attempt.estimate)) return `${attempt.requestId} has no reserved estimate`;
  if (!isoTime(attempt.startedAt)) return `${attempt.requestId} has no valid start time`;
  const measured = attempt.status === DONE || attempt.status === SETTLED;
  if (measured && !nonnegative(attempt.cost)) return `${attempt.requestId} is ${attempt.status} without a measured cost`;
  if (measured && !isoTime(attempt.finishedAt)) return `${attempt.requestId} is ${attempt.status} without a finish time`;
  if (!measured && attempt.cost !== null && attempt.cost !== undefined) {
    return `${attempt.requestId} is ${attempt.status} but carries a cost`;
  }
  if (attempt.status === SETTLED && !isoTime(attempt.settledAt)) return `${attempt.requestId} is settled without a settlement time`;
  if (attempt.status !== SETTLED && attempt.settledAt != null) return `${attempt.requestId} is not settled but carries a settlement time`;
  return null;
}

/**
 * Whether a journal attempt and the reservation it names are the same fact.
 *
 * The fields being well-shaped says nothing about whose money they point at. A
 * valid-looking DONE record carrying another request's token settled that other
 * request's hold and reported it as this one's work — cross-record corruption
 * accepted as a confirmed settlement.
 */
function associationProblem(attempt, reservation) {
  if (!reservation) return `token names no reservation in the ledger`;
  if (reservation.requestId !== attempt.requestId) {
    return `token belongs to ${reservation.requestId}, not ${attempt.requestId}`;
  }
  if (reservation.runnerId !== attempt.owner) {
    return `claim owner ${attempt.owner} disagrees with the reservation's ${reservation.runnerId}`;
  }
  if (reservation.estimate !== attempt.estimate) {
    return `estimate ${attempt.estimate} disagrees with the reserved ${reservation.estimate}`;
  }
  if (attempt.status === SETTLED) {
    if (reservation.status !== SETTLED) return `is settled here but ${reservation.status} in the ledger`;
    if (reservation.actualCost !== attempt.cost) {
      return `settled at ${attempt.cost} but the ledger recorded ${reservation.actualCost}`;
    }
  }
  if (attempt.status === DONE) {
    if (reservation.status === "RELEASED") return `is complete here but released as unspent in the ledger`;
    // A ledger that already settled this at the same cost is the crash cut
    // between charging and recording it, which is recoverable rather than wrong.
    if (reservation.status === SETTLED && reservation.actualCost !== attempt.cost) {
      return `measured ${attempt.cost} but the ledger settled ${reservation.actualCost}`;
    }
  }
  return null;
}

/**
 * Check every persisted attempt against the accounting it claims, under the
 * ledger's own lock and through its own validated view.
 */
function associationProblems(attempts, directory) {
  const facts = new Map(reservationFacts({ directory }).map((entry) => [entry.token, entry]));
  const tokenOwners = new Map();
  const problems = [];
  for (const attempt of attempts) {
    const claimed = tokenOwners.get(attempt.token);
    if (claimed && claimed !== attempt.requestId) {
      problems.push({ requestId: attempt.requestId, reason: `token is also claimed by ${claimed}` });
      continue;
    }
    tokenOwners.set(attempt.token, attempt.requestId);
    const problem = associationProblem(attempt, facts.get(attempt.token));
    if (problem) problems.push({ requestId: attempt.requestId, reason: problem });
  }
  return problems;
}

/**
 * Read the journal, or refuse.
 *
 * A record this cannot vouch for is not proof that the work never ran, so the
 * cycle stops and the bytes are left exactly as they are for reconciliation.
 * Nothing here rewrites or discards an attempt it did not understand.
 */
function readJournal(directory) {
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(journalPath(directory), "utf8"));
  } catch (error) {
    if (error?.code === "ENOENT") return { schemaVersion: JOURNAL_SCHEMA_VERSION, attempts: [] };
    throw new Error("EXECUTION_JOURNAL_UNREADABLE: the journal is preserved; reconcile it before running again",
      { cause: error });
  }
  if (parsed?.schemaVersion !== JOURNAL_SCHEMA_VERSION || !Array.isArray(parsed.attempts)) {
    throw new Error("EXECUTION_JOURNAL_UNREADABLE: unrecognised journal shape; the journal is preserved");
  }
  const seen = new Set();
  for (const attempt of parsed.attempts) {
    const problem = attemptProblem(attempt, seen);
    if (problem) throw new Error(`EXECUTION_JOURNAL_INVALID: ${problem}; the journal is preserved`);
    seen.add(attempt.requestId);
  }
  return parsed;
}

function journalPath(directory) {
  return path.join(directory, JOURNAL_FILE);
}

function writeJournal(directory, journal) {
  const target = journalPath(directory);
  const temporary = `${target}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(journal, null, 2)}\n`);
  fs.renameSync(temporary, target);
}

function updateAttempt(directory, requestId, patch) {
  return withExecutionLock(directory, () => {
    const journal = readJournal(directory);
    const attempt = journal.attempts.find((entry) => entry.requestId === requestId);
    if (!attempt) throw new Error(`EXECUTION_JOURNAL_INVALID: ${requestId} vanished mid-cycle`);
    Object.assign(attempt, patch);
    writeJournal(directory, journal);
    return attempt;
  });
}

export const EXECUTION_JOURNAL_FILE = JOURNAL_FILE;

/** Read the journal without mutating it, for callers reconciling by hand. */
export function readExecutionJournal(directory) {
  return withExecutionLock(directory, () => readJournal(directory));
}

/**
 * Settle every completion whose cost is known and whose money is still held.
 *
 * Runs before selection and before the allowance is even read, because an
 * unsettled hold can be the very thing making the next cycle unaffordable.
 */
async function recoverKnownCosts({ directory, now }) {
  const pending = withExecutionLock(directory, () => readJournal(directory).attempts
    .filter((attempt) => attempt.status === DONE)
    .map((attempt) => ({ requestId: attempt.requestId, token: attempt.token, cost: attempt.cost })));
  const recovered = [];
  for (const attempt of pending) {
    // Idempotent by construction: the ledger replays a terminal reservation at
    // the same cost, so a crash between settling and recording it settles once.
    const settlement = settleReservation({ directory, token: attempt.token, actualCost: attempt.cost, now });
    if (!settlement.settled) {
      recovered.push({ ...attempt, outcome: RUN_OUTCOME.SETTLEMENT_PENDING, reason: settlement.outcome });
      continue;
    }
    updateAttempt(directory, attempt.requestId, { status: SETTLED, settledAt: new Date(now).toISOString() });
    recovered.push({ ...attempt, outcome: RUN_OUTCOME.RECOVERED_SETTLEMENT });
  }
  return recovered;
}

/**
 * What is outstanding, whatever this cycle chose to do.
 *
 * A persisted interrupted attempt is operational state even when the candidate
 * list is empty, unaffordable, or no longer contains that work. Reporting it
 * only when selection happened to reach it made held money disappear from view
 * while it was still held.
 */
function durablePendingWork(directory) {
  const attempts = withExecutionLock(directory, () => readJournal(directory).attempts);
  const journalled = new Set(attempts.map((attempt) => attempt.token));
  const held = reservationFacts({ directory })
    .filter((entry) => entry.status !== SETTLED && entry.status !== "RELEASED");
  return {
    // Claimed, started, and never seen to finish. Never released, never called zero.
    unknownSpend: attempts.filter((attempt) => attempt.status === STARTED)
      .map((attempt) => ({ requestId: attempt.requestId, owner: attempt.owner, estimate: attempt.estimate })),
    // A measured cost the ledger has not taken yet.
    settlementPending: attempts.filter((attempt) => attempt.status === DONE)
      .map((attempt) => ({ requestId: attempt.requestId, cost: attempt.cost })),
    // Money held against work this journal knows nothing about.
    orphanReservations: held.filter((entry) => !journalled.has(entry.token))
      .map((entry) => ({ requestId: entry.requestId, runnerId: entry.runnerId, estimate: entry.estimate, status: entry.status })),
  };
}

/**
 * Run one cycle.
 *
 * `execute(candidate)` performs the work and returns `{ cost }`. It is called at
 * most once per work attempt, ever, across processes; never when nothing is due
 * or the allowance cannot be established; and never on the strength of a
 * replayed accounting token.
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
  beforeClaim,
} = {}) {
  if (typeof execute !== "function") throw new Error("INVALID_REQUEST: an executor is required");
  if (!text(directory)) throw new Error("INVALID_REQUEST: an isolated state directory is required");
  if (!text(runnerId)) throw new Error("INVALID_REQUEST: a runner identity is required");

  // Nothing is settled or executed until the journal and the accounting agree.
  const attempts = withExecutionLock(directory, () => readJournal(directory).attempts);
  const problems = associationProblems(attempts, directory);
  if (problems.length > 0) {
    // Both records are left exactly as they are, both holds stand, and no
    // unrelated work runs until a person has reconciled this.
    return summarise(null, [], [], durablePendingWork(directory),
      { allowanceAvailable: nonnegative(limit), executorCalls: 0, reconciliation: problems });
  }

  const recovered = await recoverKnownCosts({ directory, now });
  const allowanceAvailable = nonnegative(limit);
  const state = allowanceAvailable ? budgetState({ directory, limit, now }) : null;
  const selection = selectFreshnessWork({
    candidates,
    now,
    batchSize,
    discoveryReserve,
    allowance: allowanceAvailable ? { limit, spent: state.spent, reservedByOthers: state.outstanding } : null,
  });
  if (!allowanceAvailable || selection.selected.length === 0) {
    return summarise(selection, [], recovered, durablePendingWork(directory),
      { allowanceAvailable, executorCalls: 0, reconciliation: [] });
  }

  const cycleAttempts = [];
  let executorCalls = 0;
  for (const candidate of selection.selected) {
    const requestId = workRequestId(candidate);
    // A rendezvous point for concurrency tests, and nothing else: it lets two
    // processes be released into the claim together, which is the interleaving
    // that produced two executions and one charge. Unset in every other caller.
    if (beforeClaim) await beforeClaim(candidate);
    const reservation = reserveBudget({
      directory, runnerId, requestId, estimate: candidate.estimatedCost, limit, now,
      ...(leaseMs === undefined ? {} : { leaseMs }),
    });
    // The claim, not the token, decides whether this process may run the work.
    const claim = withExecutionLock(directory, () => {
      const journal = readJournal(directory);
      const existing = journal.attempts.find((entry) => entry.requestId === requestId);
      if (existing) return { claimed: false, existing };
      if (!reservation.granted) return { claimed: false, existing: null };
      journal.attempts.push({
        requestId, status: STARTED, owner: runnerId, claimId: crypto.randomUUID(),
        token: reservation.token, estimate: candidate.estimatedCost,
        startedAt: new Date(now).toISOString(), cost: null, finishedAt: null, settledAt: null,
      });
      writeJournal(directory, journal);
      return { claimed: true };
    });
    if (!claim.claimed) {
      cycleAttempts.push(unclaimed(candidate, requestId, claim.existing, reservation, runnerId));
      continue;
    }
    let result;
    try {
      executorCalls += 1;
      result = await execute(candidate);
    } catch (error) {
      // A failure is not a report that nothing was spent. The hold stays.
      cycleAttempts.push({ id: candidate.id, requestId, outcome: RUN_OUTCOME.EXECUTOR_FAILED,
        reason: error?.message || String(error), cost: null });
      continue;
    }
    const cost = result?.cost;
    // `Number(null)` is zero, and zero is a measurement an absent cost has not earned.
    if (typeof cost !== "number" || !Number.isFinite(cost) || cost < 0) {
      cycleAttempts.push({ id: candidate.id, requestId, outcome: RUN_OUTCOME.SPEND_UNKNOWN, cost: null });
      continue;
    }
    updateAttempt(directory, requestId, { status: DONE, cost, finishedAt: new Date(now).toISOString() });
    const settlement = settleReservation({ directory, token: reservation.token, actualCost: cost, now });
    if (!settlement.settled) {
      // Durably complete, not yet charged. The next cycle recovers it.
      cycleAttempts.push({ id: candidate.id, requestId, outcome: RUN_OUTCOME.SETTLEMENT_PENDING, cost, reason: settlement.outcome });
      continue;
    }
    updateAttempt(directory, requestId, { status: SETTLED, settledAt: new Date(now).toISOString() });
    cycleAttempts.push({ id: candidate.id, requestId, outcome: RUN_OUTCOME.EXECUTED, cost });
  }
  return summarise(selection, cycleAttempts, recovered, durablePendingWork(directory),
    { allowanceAvailable: true, executorCalls, reconciliation: [] });
}

function unclaimed(candidate, requestId, existing, reservation, runnerId) {
  const base = { id: candidate.id, requestId, cost: existing?.cost ?? null };
  if (!existing) return { ...base, outcome: RUN_OUTCOME.NOT_RESERVED, reason: reservation.outcome };
  if (existing.status === SETTLED) return { ...base, outcome: RUN_OUTCOME.ALREADY_EXECUTED };
  // DONE is handled by the recovery pass; reaching here means it did not settle.
  if (existing.status === DONE) return { ...base, outcome: RUN_OUTCOME.SETTLEMENT_PENDING };
  if (existing.owner !== runnerId) return { ...base, outcome: RUN_OUTCOME.CLAIMED_ELSEWHERE, owner: existing.owner };
  return { ...base, outcome: RUN_OUTCOME.SPEND_UNKNOWN };
}

function summarise(selection, cycleAttempts, recovered, pending, { allowanceAvailable, executorCalls, reconciliation }) {
  const all = [...recovered.map((entry) => ({ ...entry, id: entry.requestId.split("#")[0] })), ...cycleAttempts];
  const of = (outcome) => all.filter((entry) => entry.outcome === outcome).map((entry) => entry.id).sort();
  const idOf = (entry) => entry.requestId.split("#")[0];
  const needsReconciliation = reconciliation.length > 0
    || pending.unknownSpend.length > 0
    || pending.settlementPending.length > 0
    || pending.orphanReservations.length > 0;
  return {
    allowanceAvailable,
    executorCalls,
    selectedIds: selection?.selectedIds ?? [],
    executedIds: of(RUN_OUTCOME.EXECUTED),
    alreadyExecutedIds: of(RUN_OUTCOME.ALREADY_EXECUTED),
    recoveredSettlementIds: of(RUN_OUTCOME.RECOVERED_SETTLEMENT),
    claimedElsewhereIds: of(RUN_OUTCOME.CLAIMED_ELSEWHERE),
    notReservedIds: of(RUN_OUTCOME.NOT_RESERVED),
    // Durable, not incidental: these come from what is persisted, so work this
    // cycle never looked at is still reported.
    settlementPendingIds: [...new Set(pending.settlementPending.map(idOf))].sort(),
    unknownSpendIds: [...new Set(pending.unknownSpend.map(idOf))].sort(),
    pending,
    // Records that do not agree with the accounting they name. Nothing was
    // settled or executed this cycle while any of these stand.
    reconciliation,
    // Something is outstanding, whether or not anything was due.
    needsReconciliation,
    attempts: all,
    blocked: selection?.blocked ?? [],
    // Nothing was due. Distinct from nothing needing attention.
    noWork: Boolean(selection?.noWork) && allowanceAvailable,
    // Nothing happened at all this cycle: no execution and no recovery.
    idle: executorCalls === 0 && recovered.length === 0 && (selection?.selected.length ?? 0) === 0,
    settledCost: all
      .filter((entry) => entry.outcome === RUN_OUTCOME.EXECUTED || entry.outcome === RUN_OUTCOME.RECOVERED_SETTLEMENT)
      .reduce((sum, entry) => sum + entry.cost, 0),
  };
}
