#!/usr/bin/env node
// Local accounting only: callers must enforce the reserved ceiling at execution.
// Expiry cannot prove that work was unspent. Keep that hold until reconciliation.
// Completion records and request IDs are retained for retry/replay protection.

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

import { BUDGET_LOCK, holdsLock, unfinishedRestoreProblem, withLock } from "./freshness-state-locks.mjs";

// Unchanged at 2 on purpose. Aggregate limits widen what `limit` may hold; they
// add no key and change no existing meaning, so every ledger that was valid
// before is still valid and reads identically. An aggregate ledger read by
// older code fails its validation closed rather than being misread, which is
// how this module already treats anything it cannot account for.
export const BUDGET_LEDGER_SCHEMA_VERSION = 2;
export const DEFAULT_RESERVATION_LEASE_MS = 15 * 60 * 1000;
export const BUDGET_OUTCOME = Object.freeze({
  GRANTED: "GRANTED",
  INVALID_REQUEST: "INVALID_REQUEST",
  WOULD_EXCEED_LIMIT: "WOULD_EXCEED_LIMIT",
  NO_APPROVED_LIMIT: "NO_APPROVED_LIMIT",
  UNKNOWN_RESERVATION: "UNKNOWN_RESERVATION",
  CONFLICT: "CONFLICT",
  RESERVATION_COMPLETED: "RESERVATION_COMPLETED",
  PENDING_RECONCILIATION: "PENDING_RECONCILIATION",
  UNKNOWN_ACCOUNTING: "UNKNOWN_ACCOUNTING",
});

/**
 * The UTC day and month a moment belongs to.
 *
 * One function, used for every period decision this ledger makes, so the
 * accounting and the rollover can never be computed two different ways. It is
 * pure: no directory, no ambient clock, no local time zone. Nothing derived
 * from it is stored, because each reservation already records `reservedAt` and
 * its periods are read back from that — a stored copy could drift, this cannot.
 */
export function budgetPeriods(now) {
  if (!validTime(now)) throw new Error("INVALID_REQUEST: invalid budget clock");
  const iso = new Date(now).toISOString();
  return { day: iso.slice(0, 10), month: iso.slice(0, 7) };
}

/**
 * A limit is either the scalar allowance this ledger has always taken, or the
 * daily and monthly request ceilings recurring upkeep runs under. Both are
 * described once, here, so every caller agrees on what a limit is.
 */
function normalizeLimit(limit) {
  if (nonnegative(limit)) return { kind: "scalar", total: limit };
  if (limit && typeof limit === "object" && !Array.isArray(limit)
    && Object.keys(limit).sort().join(",") === "daily,monthly"
    && nonnegative(limit.daily) && nonnegative(limit.monthly)) {
    return { kind: "aggregate", daily: limit.daily, monthly: limit.monthly };
  }
  return null;
}

/** Whether a value is a limit this ledger can enforce, in either shape. */
export function isBudgetLimit(limit) {
  return normalizeLimit(limit) !== null;
}

function sameLimit(left, right) {
  const a = normalizeLimit(left);
  const b = normalizeLimit(right);
  if (a === null || b === null) return left === right;
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * What a period has already committed: settled spend plus every hold still
 * outstanding in it, including holds whose lease lapsed and whose real spend is
 * therefore unknown. Unknown spend is charged, never forgiven.
 */
function periodUsage(ledger, key, field) {
  const inPeriod = ledger.reservations.filter((entry) => budgetPeriods(Date.parse(entry.reservedAt))[field] === key);
  return {
    key,
    spent: total(inPeriod.filter((entry) => entry.status === "SETTLED"), "actualCost"),
    reserved: total(inPeriod.filter(active), "estimate"),
  };
}

/**
 * Whether either period a held reservation was granted in is now overdrawn.
 *
 * `remaining` is deliberately clamped at zero, because it answers how much may
 * still be granted and a negative allowance grants nothing. That makes it the
 * wrong thing to ask whether a period has been *exceeded*: a day that is over
 * by two reads the same as a day that is exactly full. This asks the signed
 * question directly, against the reservation's own granting periods rather than
 * whichever period the retry happens to fall in, because that is the allowance
 * the hold was authorized against.
 */
function overdrawnGrantingPeriod(ledger, normalized, reservedAt) {
  if (!normalized || normalized.kind !== "aggregate") return null;
  const periods = budgetPeriods(Date.parse(reservedAt));
  const day = periodUsage(ledger, periods.day, "day");
  const month = periodUsage(ledger, periods.month, "month");
  if (normalized.daily - day.spent - day.reserved < 0) return "daily";
  if (normalized.monthly - month.spent - month.reserved < 0) return "monthly";
  return null;
}

function aggregateStateOf(ledger, normalized, now) {
  if (!normalized || normalized.kind !== "aggregate") return null;
  const periods = budgetPeriods(now);
  const day = { ...periodUsage(ledger, periods.day, "day"), limit: normalized.daily };
  const month = { ...periodUsage(ledger, periods.month, "month"), limit: normalized.monthly };
  for (const period of [day, month]) {
    period.remaining = Math.max(0, period.limit - period.spent - period.reserved);
  }
  return { day, month, remaining: Math.min(day.remaining, month.remaining) };
}

const HELD = "HELD";
const PENDING = BUDGET_OUTCOME.PENDING_RECONCILIATION;
const TERMINAL = new Set(["SETTLED", "RELEASED"]);
const nonnegative = (value) => Number.isFinite(value) && value >= 0;
const text = (value) => typeof value === "string" && value.trim() !== "";
const validTime = (value) => Number.isSafeInteger(value) && Number.isFinite(new Date(value).getTime());
const isoTime = (value) => typeof value === "string" && Number.isFinite(Date.parse(value))
  && new Date(value).toISOString() === value;
const validLease = (value) => Number.isSafeInteger(value) && value > 0;
const active = (entry) => !TERMINAL.has(entry.status);
const total = (entries, field) => entries.reduce((sum, entry) => sum + entry[field], 0);
const ledgerPathFor = (directory) => path.join(directory, "budget.json");

function invalidLedger(detail) {
  const error = new Error(`INVALID_BUDGET_LEDGER: ${detail}; preserve state and reconcile before retrying`);
  error.code = "INVALID_BUDGET_LEDGER";
  throw error;
}

function keysAre(value, names) {
  return value && typeof value === "object" && !Array.isArray(value)
    && Object.keys(value).sort().join(",") === names.split(" ").sort().join(",");
}

function validateLegacyEntry(entry, kind) {
  const fields = kind === "settlements"
    ? "token runnerId estimate actualCost variance settledAt"
    : `token runnerId estimate reservedAt${kind === "recovered" ? " recoveredAt reason" : ""}`;
  if (!keysAre(entry, fields) || !text(entry.token) || !text(entry.runnerId) || !nonnegative(entry.estimate)) {
    invalidLedger(`invalid legacy ${kind} entry`);
  }
  if (kind === "settlements") {
    if (!nonnegative(entry.actualCost) || !Number.isFinite(entry.variance) || !isoTime(entry.settledAt)
      || entry.variance !== Number((entry.actualCost - entry.estimate).toFixed(6))) invalidLedger("invalid legacy settlement");
  } else if (!isoTime(entry.reservedAt) || (kind === "recovered"
    && (!isoTime(entry.recoveredAt) || entry.recoveredAt < entry.reservedAt || entry.reason !== "LEASE_EXPIRED"))) {
    invalidLedger("invalid legacy reservation");
  }
}

// v1 discarded released tokens, which cannot be reconstructed. It did retain
// expired tokens: restore all of those as unknown holds, never as free allowance.
function migrateLegacy(ledger) {
  if (!keysAre(ledger, "schemaVersion spent reservations recovered settlements")
    || !nonnegative(ledger.spent)
    || !["reservations", "recovered", "settlements"].every((key) => Array.isArray(ledger[key]))) {
    invalidLedger("invalid legacy structure");
  }
  const reservations = [];
  for (const kind of ["reservations", "recovered", "settlements"]) {
    for (const entry of ledger[kind]) {
      validateLegacyEntry(entry, kind);
      reservations.push({
        token: entry.token, runnerId: entry.runnerId, requestId: null, estimate: entry.estimate,
        limit: null, leaseMs: DEFAULT_RESERVATION_LEASE_MS,
        reservedAt: entry.reservedAt ?? entry.settledAt,
        status: kind === "settlements" ? "SETTLED" : kind === "recovered" ? PENDING : HELD,
        pendingAt: entry.recoveredAt ?? null,
        actualCost: entry.actualCost ?? null, completedAt: entry.settledAt ?? null,
      });
    }
  }
  return { schemaVersion: BUDGET_LEDGER_SCHEMA_VERSION, spent: ledger.spent, reservations };
}

function validateLedger(ledger) {
  if (!keysAre(ledger, "schemaVersion spent reservations")
    || ledger.schemaVersion !== BUDGET_LEDGER_SCHEMA_VERSION
    || !nonnegative(ledger.spent) || !Array.isArray(ledger.reservations)) invalidLedger("invalid structure or schema");
  const tokens = new Set();
  const requests = new Set();
  for (const entry of ledger.reservations) {
    if (!keysAre(entry, "token runnerId requestId estimate limit leaseMs reservedAt status pendingAt actualCost completedAt")
      || !text(entry.token) || tokens.has(entry.token) || !text(entry.runnerId)
      || !nonnegative(entry.estimate) || !validLease(entry.leaseMs) || !isoTime(entry.reservedAt)
      || !validTime(Date.parse(entry.reservedAt) + entry.leaseMs)
      || ![HELD, PENDING, ...TERMINAL].includes(entry.status)) invalidLedger("invalid or duplicate reservation");
    tokens.add(entry.token);
    if (entry.requestId === null) {
      if (entry.limit !== null) invalidLedger("invalid legacy request binding");
    } else {
      const bound = normalizeLimit(entry.limit);
      if (!text(entry.requestId) || requests.has(entry.requestId) || bound === null
        || entry.estimate > (bound.kind === "scalar" ? bound.total : Math.min(bound.daily, bound.monthly))) {
        invalidLedger("invalid or duplicate request binding");
      }
      requests.add(entry.requestId);
    }
    if (entry.pendingAt !== null && (!isoTime(entry.pendingAt) || entry.pendingAt < entry.reservedAt)) {
      invalidLedger("invalid reconciliation time");
    }
    if ((entry.status === HELD && entry.pendingAt !== null) || (entry.status === PENDING && entry.pendingAt === null)) {
      invalidLedger("invalid reconciliation status");
    }
    if (active(entry)) {
      if (entry.actualCost !== null || entry.completedAt !== null) invalidLedger("active hold has completion data");
    } else if (!nonnegative(entry.actualCost) || !isoTime(entry.completedAt)
      || entry.completedAt < (entry.pendingAt ?? entry.reservedAt)
      || (entry.status === "RELEASED" && entry.actualCost !== 0)) invalidLedger("invalid completion");
  }
  const spent = total(ledger.reservations.filter((entry) => entry.status === "SETTLED"), "actualCost");
  const outstanding = total(ledger.reservations.filter(active), "estimate");
  if (spent !== ledger.spent || !nonnegative(spent + outstanding)) invalidLedger("inconsistent or overflowing accounting");
  return ledger;
}

/**
 * Validate ledger bytes without reading a directory.
 *
 * The same validation `readBudget` applies, reported rather than thrown, so a
 * snapshot's contents can be judged on their own terms.
 */
export function parseBudgetLedger(bytes) {
  if (bytes === null || bytes === undefined) {
    return { ledger: { schemaVersion: BUDGET_LEDGER_SCHEMA_VERSION, spent: 0, reservations: [] }, present: false, problem: null };
  }
  let parsed;
  try {
    parsed = JSON.parse(Buffer.isBuffer(bytes) ? bytes.toString("utf8") : String(bytes));
  } catch {
    return { ledger: null, present: true, problem: "ledger is not valid JSON" };
  }
  try {
    return { ledger: validateLedger(parsed?.schemaVersion === 1 ? migrateLegacy(parsed) : parsed), present: true, problem: null };
  } catch (error) {
    return { ledger: null, present: true, problem: error?.message || String(error) };
  }
}

function readBudget(directory) {
  const target = ledgerPathFor(directory);
  if (fs.readdirSync(directory).includes("budget.json.tmp")) invalidLedger("interrupted write");
  let stat;
  try {
    stat = fs.lstatSync(target);
  } catch (error) {
    if (error.code !== "ENOENT") invalidLedger(`cannot inspect ledger (${error.code})`);
    return { schemaVersion: BUDGET_LEDGER_SCHEMA_VERSION, spent: 0, reservations: [] };
  }
  if (!stat.isFile()) invalidLedger("ledger must be a regular file");
  let ledger;
  try {
    ledger = JSON.parse(fs.readFileSync(target, "utf8"));
  } catch (error) {
    invalidLedger(`cannot read ledger (${error.code ?? "invalid JSON"})`);
  }
  return validateLedger(ledger?.schemaVersion === 1 ? migrateLegacy(ledger) : ledger);
}

function writeBudget(directory, ledger) {
  validateLedger(ledger);
  const target = ledgerPathFor(directory);
  const temporary = `${target}.tmp`;
  const descriptor = fs.openSync(temporary, "wx");
  try {
    fs.writeFileSync(descriptor, `${JSON.stringify(ledger, null, 2)}\n`);
    fs.fsyncSync(descriptor);
  } finally {
    fs.closeSync(descriptor);
  }
  fs.renameSync(temporary, target);
  const directoryDescriptor = fs.openSync(directory, "r");
  try {
    fs.fsyncSync(directoryDescriptor);
  } finally {
    fs.closeSync(directoryDescriptor);
  }
}

// The primitive lives in freshness-state-locks.mjs, which also owns the order
// this lock is taken in relative to the execution lock and refuses a recursive
// acquisition. It still never auto-deletes an abandoned lock: competing
// dead-owner reclaimers can delete a newly acquired one. A crash INSIDE this
// short critical section fails closed for operator reconciliation; a crash
// during work retains a hold.
function withBudgetLock(directory, task) {
  return withLock(directory, BUDGET_LOCK, task);
}

/**
 * Run under the accounting lock, taking it only if this caller does not already
 * hold it.
 *
 * Restore holds both locks for the whole transaction and then needs the
 * ledger's own reader and writer. Asking for the lock again would be refused as
 * re-entrant, and silently skipping the lock would leave every other caller
 * unprotected, so the choice is made here, once.
 */
function underBudgetLock(directory, task) {
  return holdsLock(directory, BUDGET_LOCK) ? task() : withBudgetLock(directory, task);
}

/** Every ordinary accounting entry point refuses while a restore is unfinished. */
function refuseDuringUnfinishedRestore(directory) {
  const unfinished = unfinishedRestoreProblem(directory);
  if (unfinished) invalidLedger(unfinished);
}

function markExpired(ledger, now) {
  let count = 0;
  for (const entry of ledger.reservations) {
    if (entry.status === HELD && now >= Date.parse(entry.reservedAt) + entry.leaseMs) {
      entry.status = PENDING;
      entry.pendingAt = new Date(now).toISOString();
      count += 1;
    }
  }
  return count;
}

function stateOf(ledger, limit, now = Date.now()) {
  const outstanding = total(ledger.reservations.filter(active), "estimate");
  const pending = ledger.reservations.filter((entry) => entry.status === PENDING);
  const normalized = normalizeLimit(limit);
  const periods = aggregateStateOf(ledger, normalized, now);
  return {
    spent: ledger.spent, outstanding, periods,
    // The scalar `remaining` every existing caller reads keeps its meaning. For
    // an aggregate limit it is the tighter of the two periods, which is exactly
    // how much this ledger will grant next.
    remaining: periods ? periods.remaining
      : normalized ? normalized.total - ledger.spent - outstanding : null,
    liveReservations: ledger.reservations.filter((entry) => entry.status === HELD).length,
    pendingReconciliation: pending.length, unknownSpendHeld: total(pending, "estimate"),
    recoveredCount: ledger.reservations.filter((entry) => entry.pendingAt !== null).length,
    settlements: ledger.reservations.filter((entry) => entry.status === "SETTLED").length,
    releases: ledger.reservations.filter((entry) => entry.status === "RELEASED").length,
  };
}

/**
 * Which period, if any, the request would overrun. Reported by name so a caller
 * can tell "today is full" from "this month is full" without recomputing it.
 */
function periodShortfall(state, cost) {
  if (state.periods) {
    if (cost > state.periods.day.remaining) return "daily";
    if (cost > state.periods.month.remaining) return "monthly";
    return null;
  }
  return cost > state.remaining ? "total" : null;
}

/**
 * A scalar limit keeps its existing contract and needs no qualification. An
 * aggregate limit requires the caller to state that the requests already made
 * are known, and how many were started without a settlement that could be read
 * back; those are charged as an additional debit, because a request that may
 * have reached a source has to be paid for either way.
 */
function qualifyAccounting(normalized, accounting) {
  if (normalized.kind !== "aggregate") return { known: true, unresolvedRequests: 0 };
  if (!accounting || typeof accounting !== "object" || Array.isArray(accounting)
    || accounting.known !== true || !nonnegative(accounting.unresolvedRequests)) {
    return { known: false, unresolvedRequests: 0 };
  }
  return { known: true, unresolvedRequests: accounting.unresolvedRequests };
}

/** requestId identifies ONE work attempt. Retrying it never creates a new hold.
 * A returned token authorizes accounting only; it is not an execution deduper.
 */
export function reserveBudget({
  directory, runnerId, requestId, estimate, limit, now = Date.now(),
  leaseMs = DEFAULT_RESERVATION_LEASE_MS, accounting = null,
}) {
  const normalized = normalizeLimit(limit);
  if (normalized === null) return { granted: false, outcome: BUDGET_OUTCOME.NO_APPROVED_LIMIT };
  // A period ceiling is only meaningful if the requests already made against it
  // are known. A caller that cannot say so is refused here, before any hold
  // exists, rather than reserving against a count nobody can vouch for. The
  // scalar path keeps its existing signature and its existing behaviour.
  const qualified = qualifyAccounting(normalized, accounting);
  if (!qualified.known) return { granted: false, outcome: BUDGET_OUTCOME.UNKNOWN_ACCOUNTING };
  if (!nonnegative(estimate) || !text(runnerId) || !text(requestId)
    || !validTime(now) || !validLease(leaseMs) || !validTime(now + leaseMs)) {
    return { granted: false, outcome: BUDGET_OUTCOME.INVALID_REQUEST };
  }
  return withBudgetLock(directory, () => {
    refuseDuringUnfinishedRestore(directory);
    const ledger = readBudget(directory);
    const pendingNow = markExpired(ledger, now);
    const prior = ledger.reservations.find((entry) => entry.requestId === requestId);
    const state = stateOf(ledger, limit, now);
    const shortfall = periodShortfall(state, estimate + qualified.unresolvedRequests);
    if (prior) {
      if (pendingNow) writeBudget(directory, ledger);
      if (prior.runnerId !== runnerId || prior.estimate !== estimate
        || !sameLimit(prior.limit, limit) || prior.leaseMs !== leaseMs) {
        return { granted: false, outcome: BUDGET_OUTCOME.CONFLICT };
      }
      // Holding a reservation is not a standing authorization. Measured spend
      // by other work can overdraw the period this hold was granted in, and a
      // retry must not be waved through on the strength of a token issued when
      // the allowance still existed. The hold itself is left exactly as it is,
      // so it can still be settled or released.
      const overdrawn = prior.status === HELD
        ? overdrawnGrantingPeriod(ledger, normalized, prior.reservedAt)
        : null;
      if (prior.status === HELD && (state.remaining < 0 || overdrawn)) {
        return { granted: false, outcome: BUDGET_OUTCOME.WOULD_EXCEED_LIMIT, token: prior.token,
          remaining: 0, ...(overdrawn ? { exceeded: overdrawn } : {}) };
      }
      const outcome = prior.status === HELD ? BUDGET_OUTCOME.GRANTED
        : prior.status === PENDING ? PENDING : BUDGET_OUTCOME.RESERVATION_COMPLETED;
      return { granted: prior.status === HELD, outcome, token: prior.token, status: prior.status,
        replayed: true, remaining: state.remaining, pendingNow };
    }
    if (shortfall) {
      if (pendingNow) writeBudget(directory, ledger);
      return { granted: false, outcome: BUDGET_OUTCOME.WOULD_EXCEED_LIMIT,
        exceeded: shortfall, remaining: Math.max(0, state.remaining), pendingNow };
    }
    const token = crypto.randomUUID();
    ledger.reservations.push({
      token, runnerId, requestId, estimate, limit, leaseMs, reservedAt: new Date(now).toISOString(),
      status: HELD, pendingAt: null, actualCost: null, completedAt: null,
    });
    writeBudget(directory, ledger);
    return { granted: true, outcome: BUDGET_OUTCOME.GRANTED, token,
      remaining: state.remaining - estimate, pendingNow, replayed: false };
  });
}

function completeReservation({ directory, token, actualCost, now, status }) {
  const resultKey = status === "SETTLED" ? "settled" : "released";
  const result = (ok, outcome, extras = {}) => ({ [resultKey]: ok, outcome, ...extras });
  if (!text(token) || !nonnegative(actualCost) || !validTime(now)) return result(false, BUDGET_OUTCOME.INVALID_REQUEST);
  return withBudgetLock(directory, () => {
    refuseDuringUnfinishedRestore(directory);
    const ledger = readBudget(directory);
    const held = ledger.reservations.find((entry) => entry.token === token);
    if (!held) return result(false, BUDGET_OUTCOME.UNKNOWN_RESERVATION);
    if (TERMINAL.has(held.status)) {
      return held.status === status && held.actualCost === actualCost
        ? result(true, BUDGET_OUTCOME.GRANTED, { spent: ledger.spent, replayed: true })
        : result(false, BUDGET_OUTCOME.CONFLICT);
    }
    if (now < Date.parse(held.pendingAt ?? held.reservedAt)
      || !nonnegative(ledger.spent + actualCost + total(ledger.reservations.filter((entry) => active(entry) && entry !== held), "estimate"))) {
      return result(false, BUDGET_OUTCOME.INVALID_REQUEST);
    }
    markExpired(ledger, now);
    held.status = status;
    held.actualCost = actualCost;
    held.completedAt = new Date(now).toISOString();
    ledger.spent = total(ledger.reservations.filter((entry) => entry.status === "SETTLED"), "actualCost");
    writeBudget(directory, ledger);
    return result(true, BUDGET_OUTCOME.GRANTED, { spent: ledger.spent, replayed: false });
  });
}

/** Actual spend is recorded even above estimate/limit; further grants then block. */
export function settleReservation({ directory, token, actualCost, now = Date.now() }) {
  return completeReservation({ directory, token, actualCost, now, status: "SETTLED" });
}

/** Trusted caller must reconcile that NO spend occurred; lease expiry is not proof. */
export function releaseReservation({ directory, token, confirmedUnspent, now = Date.now() }) {
  if (confirmedUnspent !== true) return { released: false, outcome: BUDGET_OUTCOME.INVALID_REQUEST };
  return completeReservation({ directory, token, actualCost: 0, now, status: "RELEASED" });
}

/**
 * A read-only view of what the ledger holds, for callers that must check their
 * own records agree with it.
 *
 * Deliberately narrow and deliberately not the ledger's JSON: a caller reading
 * the file itself would be reading unvalidated bytes and reimplementing the
 * accounting it is supposed to be checking against. This validates and returns
 * the identity of each reservation and nothing derived.
 */
export function reservationFacts({ directory }) {
  return underBudgetLock(directory, () => {
    refuseDuringUnfinishedRestore(directory);
    return readBudget(directory).reservations.map((entry) => ({
      token: entry.token,
      requestId: entry.requestId,
      runnerId: entry.runnerId,
      estimate: entry.estimate,
      status: entry.status,
      actualCost: entry.actualCost,
    }));
  });
}

/**
 * The ledger's bytes and, when they are valid, what they say — without changing
 * either.
 *
 * A backup has to be able to copy state that is broken; refusing to read a
 * corrupt ledger would mean the one moment you most want a copy is the moment
 * you cannot take one. So an unreadable ledger comes back as bytes plus the
 * reason it could not be interpreted, and the caller decides. Nothing here
 * expires a lease or writes anything: `budgetState` marks expiry and persists
 * it, which is a mutation a capture must not make.
 */
export function readBudgetForCapture({ directory }) {
  // No `refuseDuringUnfinishedRestore` here, deliberately: this reads and never
  // writes, and an unfinished restore is exactly when a forensic copy is worth
  // taking. Callers that must not act on such a pair check the marker
  // themselves; `readJointFreshnessState` reports it.
  return underBudgetLock(directory, () => {
    const target = ledgerPathFor(directory);
    let bytes = null;
    try {
      bytes = fs.readFileSync(target);
    } catch (error) {
      if (error.code !== "ENOENT") {
        return { present: true, bytes: null, reservations: null, spent: null, problem: `cannot read ledger (${error.code})` };
      }
      return { present: false, bytes: null, reservations: [], spent: 0, problem: null };
    }
    try {
      const ledger = readBudget(directory);
      return {
        present: true,
        bytes,
        spent: ledger.spent,
        reservations: ledger.reservations.map((entry) => ({
          token: entry.token, requestId: entry.requestId, runnerId: entry.runnerId,
          estimate: entry.estimate, status: entry.status, actualCost: entry.actualCost,
        })),
        problem: null,
      };
    } catch (error) {
      return { present: true, bytes, reservations: null, spent: null, problem: error?.message || String(error) };
    }
  });
}

/**
 * Replace the ledger with bytes a caller has already validated, under the lock
 * it already holds.
 *
 * Only the restore path uses this, and only inside the state transaction. It
 * revalidates before writing anyway: bytes that would not survive `readBudget`
 * are not put where the next reader will find them.
 */
export function replaceBudgetBytes({ directory, bytes }) {
  if (!holdsLock(directory, BUDGET_LOCK)) {
    throw new Error("BUDGET_REPLACE_UNLOCKED: replacing the ledger requires the accounting lock");
  }
  if (bytes === null) {
    fs.rmSync(ledgerPathFor(directory), { force: true });
    return { present: false };
  }
  const parsed = parseBudgetLedger(bytes);
  if (parsed.problem) invalidLedger(`refusing to write an invalid ledger (${parsed.problem})`);
  fs.writeFileSync(ledgerPathFor(directory), bytes);
  return { present: true };
}

/** Invalid state throws. Unknown allowance is null; unknown spending remains held. */
export function budgetState({ directory, limit, now = Date.now() }) {
  if (!validTime(now)) throw new Error("INVALID_REQUEST: invalid budget clock");
  return withBudgetLock(directory, () => {
    refuseDuringUnfinishedRestore(directory);
    const ledger = readBudget(directory);
    const pendingNow = markExpired(ledger, now);
    if (pendingNow) writeBudget(directory, ledger);
    return { ...stateOf(ledger, limit, now), pendingNow };
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [directory, runnerId, estimate, limit, requestId] = process.argv.slice(2);
  const outcome = reserveBudget({ directory, runnerId, requestId, estimate: Number(estimate), limit: Number(limit) });
  process.stdout.write(`${JSON.stringify(outcome)}\n`);
}
