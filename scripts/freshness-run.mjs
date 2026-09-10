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

import {
  budgetState, isBudgetLimit, reservationFacts, reserveBudget, settleReservation,
} from "./freshness-budget-ledger.mjs";
import {
  DEFAULT_JITTER_MS, OCCURRENCE_FIELD, occurrenceKey, scheduleFreshnessWork,
} from "./freshness-due-schedule.mjs";
import {
  associationProblem,
  DONE,
  JOURNAL_FILE,
  SETTLED,
  STARTED,
  readExecutionJournal,
  readJournal,
  updateAttempt,
  withExecutionLock,
  writeJournal,
} from "./freshness-execution-journal.mjs";
import { selectFreshnessWork } from "./freshness-work-selection.mjs";

// Fields that say when work is due or how often it has been tried. They change
// without changing what the work is, so they are not part of its identity.
const SCHEDULING_FIELDS = ["dueAt", "retryNotBefore", "retryCount", "pendingChange", "urgent",
  OCCURRENCE_FIELD];

export const RUN_OUTCOME = Object.freeze({
  LEGACY_OCCURRENCE_AMBIGUOUS: "LEGACY_OCCURRENCE_AMBIGUOUS",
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

function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

/** What the work *is*, so changed work cannot inherit an unrelated result. */
/**
 * The accounting figure for one reservation.
 *
 * A function is evaluated at each reservation rather than once per cycle,
 * because exposure changes as this cycle's own requests start; a figure read at
 * the top would be stale by the second candidate.
 */
function accountingNow(accounting) {
  return typeof accounting === "function" ? accounting() : accounting;
}

/** An aggregate reservation may only proceed on a request count the caller can vouch for. */
function qualifiedAccounting(accounting) {
  return Boolean(accounting) && typeof accounting === "object" && !Array.isArray(accounting)
    && accounting.known === true && nonnegative(accounting.unresolvedRequests);
}

export function workRevision(candidate) {
  if (candidate?.revision !== undefined && candidate?.revision !== null) return String(candidate.revision);
  const work = { ...candidate };
  for (const field of SCHEDULING_FIELDS) delete work[field];
  return crypto.createHash("sha256").update(canonicalJson(work)).digest("hex").slice(0, 12);
}

/**
 * The identity of one work attempt, without an occurrence.
 *
 * This is the shape every execution record written before occurrences existed
 * carries, so it stays exactly as it was and is still what an unscheduled
 * caller gets.
 */
export function legacyWorkRequestId(candidate) {
  return `${candidate.id}#${Number(candidate.retryCount) || 0}@${workRevision(candidate)}`;
}

/**
 * The work attempt a candidate represents, stable across replays of that
 * attempt and distinct between occurrences of the same work.
 *
 * Without the occurrence, today's due date and tomorrow's produce the same
 * string, so the second one is suppressed as already executed and never runs.
 * The occurrence comes from the nominal due instant the scheduler recorded, so
 * equivalent timestamp representations give the same identity and neither
 * jitter nor a retry backoff can move it.
 */
export function workRequestId(candidate) {
  const key = occurrenceKey(candidate?.[OCCURRENCE_FIELD]);
  const base = legacyWorkRequestId(candidate);
  return key === null ? base : `${base}~${key}`;
}

/**
 * An execution record that already covers this attempt.
 *
 * The exact identity is checked first. Failing that, a record written before
 * occurrences existed is honoured for the occurrences it could plausibly have
 * covered — those due at or before the moment it was claimed — so migration
 * cannot re-run work that already ran. A later occurrence is genuinely new work
 * and is not blocked by it. Nothing historical is rewritten or discarded.
 */
/**
 * The record that already accounts for this exact occurrence, if there is one.
 *
 * Only an occurrence-bearing identity can answer this. A record written before
 * occurrences existed names no occurrence, so no comparison against it — least
 * of all a timestamp comparison — can establish which one it completed.
 */
function existingAttempt(attempts, requestId) {
  return attempts.find((entry) => entry.requestId === requestId) ?? null;
}

/**
 * A record whose work this occurrence cannot be told apart from.
 *
 * Ordering a nominal due time against a legacy claim time was never coverage:
 * it reported every earlier occurrence as already executed, so two distinct
 * occurrences were both called done and neither ever ran. An unbound legacy
 * record makes every occurrence of its work identity ambiguous — earlier,
 * later, or exactly equal, completed or interrupted — and ambiguity is refused
 * rather than guessed. It is resolved by a person reconciling that record, not
 * by this cycle inventing a binding for it.
 */
function ambiguousLegacyAttempt(attempts, candidate, requestId) {
  if (!Number.isSafeInteger(candidate?.[OCCURRENCE_FIELD])) return null;
  if (existingAttempt(attempts, requestId)) return null;
  return attempts.find((entry) => entry.requestId === legacyWorkRequestId(candidate)) ?? null;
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

export const EXECUTION_JOURNAL_FILE = JOURNAL_FILE;
export { readExecutionJournal };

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
/**
 * Work this state is still carrying, read from the journal and the ledger.
 *
 * Exported so a caller that refuses a cycle before selecting anything can
 * report what is actually outstanding instead of an empty shape.
 */
export function durablePendingWork(directory) {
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
  accounting = null,
  execute,
  now = Date.now(),
  batchSize = 10,
  discoveryReserve = 2,
  jitterMs = DEFAULT_JITTER_MS,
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
      { allowanceAvailable: isBudgetLimit(limit), executorCalls: 0, reconciliation: problems });
  }

  const recovered = await recoverKnownCosts({ directory, now });
  const allowanceAvailable = isBudgetLimit(limit);
  const state = allowanceAvailable ? budgetState({ directory, limit, now }) : null;
  // A period ceiling cannot be enforced against requests nobody can count. The
  // ledger refuses such a reservation; the cycle refuses to select work at all,
  // so an unknown count never even reaches the claim.
  if (state?.periods && !qualifiedAccounting(accountingNow(accounting))) {
    return summarise(null, [], recovered, durablePendingWork(directory),
      { allowanceAvailable: false, executorCalls: 0, reconciliation: ["UNKNOWN_ACCOUNTING"],
        schedule: scheduleFreshnessWork({ candidates, now, jitterMs }) });
  }
  // Placing work on the clock happens before selection and before any
  // reservation: a row whose timestamps cannot be read is refused here rather
  // than treated as due, and the selector receives ordinary candidates whose
  // cadence, backoff and priority rules are unchanged.
  const schedule = scheduleFreshnessWork({ candidates, now, jitterMs });
  const selection = selectFreshnessWork({
    candidates: schedule.scheduled,
    now,
    batchSize,
    discoveryReserve,
    // The selector works in one scalar allowance and stays that way. An
    // aggregate limit is presented as the allowance it actually grants next:
    // what is already committed, plus whichever period has least room left.
    allowance: allowanceAvailable
      ? {
        limit: state.periods ? state.spent + state.outstanding + state.periods.remaining : limit,
        spent: state.spent,
        reservedByOthers: state.outstanding,
      }
      : null,
  });
  if (!allowanceAvailable || selection.selected.length === 0) {
    return summarise(selection, [], recovered, durablePendingWork(directory),
      { allowanceAvailable, executorCalls: 0, reconciliation: [], schedule });
  }

  const cycleAttempts = [];
  let executorCalls = 0;
  for (const candidate of selection.selected) {
    const requestId = workRequestId(candidate);
    // Refused before anything is reserved or claimed, so an ambiguous
    // occurrence costs nothing and changes nothing.
    const ambiguous = ambiguousLegacyAttempt(attempts, candidate, requestId);
    if (ambiguous) {
      cycleAttempts.push({
        id: candidate.id, requestId, outcome: RUN_OUTCOME.LEGACY_OCCURRENCE_AMBIGUOUS,
        reason: `occurrence cannot be distinguished from ${ambiguous.requestId}`, cost: null,
      });
      continue;
    }
    // A rendezvous point for concurrency tests, and nothing else: it lets two
    // processes be released into the claim together, which is the interleaving
    // that produced two executions and one charge. Unset in every other caller.
    if (beforeClaim) await beforeClaim(candidate);
    const reservation = reserveBudget({
      directory, runnerId, requestId, estimate: candidate.estimatedCost, limit, now,
      accounting: accountingNow(accounting),
      ...(leaseMs === undefined ? {} : { leaseMs }),
    });
    // The claim, not the token, decides whether this process may run the work.
    const claim = withExecutionLock(directory, () => {
      const journal = readJournal(directory);
      const existing = existingAttempt(journal.attempts, requestId);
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
      result = await execute(candidate, { requestId, token: reservation.token });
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
    { allowanceAvailable: true, executorCalls, reconciliation: [], schedule });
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

function summarise(selection, cycleAttempts, recovered, pending,
  { allowanceAvailable, executorCalls, reconciliation, schedule = null }) {
  const all = [...recovered.map((entry) => ({ ...entry, id: entry.requestId.split("#")[0] })), ...cycleAttempts];
  const of = (outcome) => all.filter((entry) => entry.outcome === outcome).map((entry) => entry.id).sort();
  const idOf = (entry) => entry.requestId.split("#")[0];
  const needsReconciliation = reconciliation.length > 0
    || all.some((entry) => entry.outcome === RUN_OUTCOME.LEGACY_OCCURRENCE_AMBIGUOUS)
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
    // Occurrences that a record predating occurrence identity might or might
    // not already cover. Nothing was reserved, claimed, executed or charged for
    // these, and nothing was released; a person has to reconcile that record.
    legacyAmbiguousIds: of(RUN_OUTCOME.LEGACY_OCCURRENCE_AMBIGUOUS),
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
    // Local status for this cycle: why each candidate is waiting, which ones
    // could not be read, how late the late ones are, and when there will next
    // be something to do. Reported, not delivered anywhere.
    schedule: {
      jitterMs: schedule?.jitterMs ?? 0,
      deferred: schedule?.deferred ?? [],
      invalid: schedule?.invalid ?? [],
      overdue: schedule?.overdue ?? [],
      nextEligibleAt: schedule?.nextEligibleAt ?? null,
    },
    // Nothing was due. Distinct from nothing needing attention.
    noWork: Boolean(selection?.noWork) && allowanceAvailable,
    // Nothing happened at all this cycle: no execution and no recovery.
    idle: executorCalls === 0 && recovered.length === 0 && (selection?.selected.length ?? 0) === 0,
    settledCost: all
      .filter((entry) => entry.outcome === RUN_OUTCOME.EXECUTED || entry.outcome === RUN_OUTCOME.RECOVERED_SETTLEMENT)
      .reduce((sum, entry) => sum + entry.cost, 0),
  };
}
