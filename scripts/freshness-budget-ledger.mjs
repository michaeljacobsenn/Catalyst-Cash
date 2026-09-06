#!/usr/bin/env node
// Who actually gets to spend the allowance.
//
// selectFreshnessWork can tell you a batch is affordable. It cannot stop two
// runners being told that about the same money, because it is arithmetic over a
// snapshot each of them holds. This is the durable owner: a reservation is
// issued under an exclusive lock against outstanding reservations, so the
// second runner is refused rather than both proceeding.
//
// A reservation is a hold, not a spend. It is settled with the actual cost when
// the work finishes, released when the work is abandoned, and recovered when
// the runner holding it dies — a crashed runner must not sterilise the budget
// until someone notices. Recovery is reported, never silent.
//
// Nothing here starts work, calls a paid API or activates a scheduler. It
// records who may spend what.

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

import { withLedgerLock } from "./release-preflight.mjs";

export const BUDGET_LEDGER_SCHEMA_VERSION = 1;
// A reservation whose runner has gone quiet for this long is recoverable. This
// is a lease, not a guess about liveness: the holder renews by settling or
// releasing, and anything else is reclaimed and reported.
export const DEFAULT_RESERVATION_LEASE_MS = 15 * 60 * 1000;

export const BUDGET_OUTCOME = Object.freeze({
  GRANTED: "GRANTED",
  INVALID_REQUEST: "INVALID_REQUEST",
  WOULD_EXCEED_LIMIT: "WOULD_EXCEED_LIMIT",
  NO_APPROVED_LIMIT: "NO_APPROVED_LIMIT",
  UNKNOWN_RESERVATION: "UNKNOWN_RESERVATION",
});

function isNonNegativeFinite(value) {
  return Number.isFinite(value) && value >= 0;
}

function ledgerPathFor(directory) {
  return path.join(directory, "budget.json");
}

function readBudget(directory) {
  try {
    const parsed = JSON.parse(fs.readFileSync(ledgerPathFor(directory), "utf8"));
    return {
      schemaVersion: BUDGET_LEDGER_SCHEMA_VERSION,
      spent: isNonNegativeFinite(parsed?.spent) ? parsed.spent : 0,
      reservations: Array.isArray(parsed?.reservations) ? parsed.reservations : [],
      recovered: Array.isArray(parsed?.recovered) ? parsed.recovered : [],
      settlements: Array.isArray(parsed?.settlements) ? parsed.settlements : [],
    };
  } catch {
    return { schemaVersion: BUDGET_LEDGER_SCHEMA_VERSION, spent: 0, reservations: [], recovered: [], settlements: [] };
  }
}

function writeBudget(directory, ledger) {
  // Write-then-rename, so a crash mid-write cannot leave a truncated ledger
  // that would refuse every future reservation.
  const target = ledgerPathFor(directory);
  const temporary = `${target}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(ledger, null, 2)}\n`);
  fs.renameSync(temporary, target);
}

/** Reclaim reservations whose lease expired. Returns what was reclaimed. */
function reclaimExpired(ledger, now, leaseMs) {
  const live = [];
  const reclaimed = [];
  for (const reservation of ledger.reservations) {
    if (now - Date.parse(reservation.reservedAt) > leaseMs) reclaimed.push(reservation);
    else live.push(reservation);
  }
  ledger.reservations = live;
  if (reclaimed.length > 0) {
    ledger.recovered = [
      ...ledger.recovered,
      ...reclaimed.map((entry) => ({ ...entry, recoveredAt: new Date(now).toISOString(), reason: "LEASE_EXPIRED" })),
    ];
  }
  return reclaimed;
}

function outstanding(ledger) {
  return ledger.reservations.reduce((total, entry) => total + entry.estimate, 0);
}

/**
 * Hold `estimate` against the allowance, atomically.
 *
 * Refused unless the whole amount fits in what is left after everything already
 * outstanding, so two runners reading the same remaining allowance cannot both
 * be granted it.
 */
export function reserveBudget({
  directory,
  runnerId,
  estimate,
  limit,
  now = Date.now(),
  leaseMs = DEFAULT_RESERVATION_LEASE_MS,
}) {
  if (!isNonNegativeFinite(limit)) {
    return { granted: false, outcome: BUDGET_OUTCOME.NO_APPROVED_LIMIT, detail: "no approved numeric limit" };
  }
  if (!isNonNegativeFinite(estimate) || typeof runnerId !== "string" || runnerId.trim() === "") {
    return { granted: false, outcome: BUDGET_OUTCOME.INVALID_REQUEST, detail: "runnerId and a non-negative finite estimate are required" };
  }
  fs.mkdirSync(directory, { recursive: true });
  return withLedgerLock(directory, () => {
    const ledger = readBudget(directory);
    const reclaimed = reclaimExpired(ledger, now, leaseMs);
    const remaining = limit - ledger.spent - outstanding(ledger);
    if (estimate > remaining) {
      writeBudget(directory, ledger);
      return {
        granted: false,
        outcome: BUDGET_OUTCOME.WOULD_EXCEED_LIMIT,
        detail: `estimate ${estimate} exceeds remaining ${Math.max(0, remaining)}`,
        remaining: Math.max(0, remaining),
        reclaimed: reclaimed.length,
      };
    }
    const token = `${runnerId}-${crypto.randomUUID()}`;
    ledger.reservations.push({ token, runnerId, estimate, reservedAt: new Date(now).toISOString() });
    writeBudget(directory, ledger);
    return {
      granted: true,
      outcome: BUDGET_OUTCOME.GRANTED,
      token,
      remaining: remaining - estimate,
      reclaimed: reclaimed.length,
    };
  }, { lockName: "budget.lock" });
}

/**
 * Convert a hold into spend, at what it actually cost.
 *
 * Reconciling against the real figure is the point: an estimate that was wrong
 * must not silently become the recorded spend in either direction.
 */
export function settleReservation({ directory, token, actualCost, now = Date.now() }) {
  if (!isNonNegativeFinite(actualCost)) {
    return { settled: false, outcome: BUDGET_OUTCOME.INVALID_REQUEST, detail: "actualCost must be a non-negative finite number" };
  }
  return withLedgerLock(directory, () => {
    const ledger = readBudget(directory);
    const held = ledger.reservations.find((entry) => entry.token === token);
    if (!held) {
      return { settled: false, outcome: BUDGET_OUTCOME.UNKNOWN_RESERVATION, detail: `no live reservation ${token}` };
    }
    ledger.reservations = ledger.reservations.filter((entry) => entry.token !== token);
    ledger.spent += actualCost;
    ledger.settlements.push({
      token,
      runnerId: held.runnerId,
      estimate: held.estimate,
      actualCost,
      variance: Number((actualCost - held.estimate).toFixed(6)),
      settledAt: new Date(now).toISOString(),
    });
    writeBudget(directory, ledger);
    return { settled: true, outcome: BUDGET_OUTCOME.GRANTED, spent: ledger.spent };
  }, { lockName: "budget.lock" });
}

/** Give back an unspent hold. */
export function releaseReservation({ directory, token }) {
  return withLedgerLock(directory, () => {
    const ledger = readBudget(directory);
    if (!ledger.reservations.some((entry) => entry.token === token)) {
      return { released: false, outcome: BUDGET_OUTCOME.UNKNOWN_RESERVATION };
    }
    ledger.reservations = ledger.reservations.filter((entry) => entry.token !== token);
    writeBudget(directory, ledger);
    return { released: true, outcome: BUDGET_OUTCOME.GRANTED };
  }, { lockName: "budget.lock" });
}

/** What the budget looks like right now, including anything reclaimed. */
export function budgetState({ directory, limit, now = Date.now(), leaseMs = DEFAULT_RESERVATION_LEASE_MS }) {
  return withLedgerLock(directory, () => {
    const ledger = readBudget(directory);
    const reclaimed = reclaimExpired(ledger, now, leaseMs);
    if (reclaimed.length > 0) writeBudget(directory, ledger);
    return {
      spent: ledger.spent,
      outstanding: outstanding(ledger),
      remaining: isNonNegativeFinite(limit) ? limit - ledger.spent - outstanding(ledger) : null,
      liveReservations: ledger.reservations.length,
      recoveredCount: ledger.recovered.length,
      settlements: ledger.settlements.length,
      reclaimedNow: reclaimed.length,
    };
  }, { lockName: "budget.lock" });
}

// A minimal runner face, so the concurrency test can drive two isolated
// processes rather than two calls in one.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [directory, runnerId, estimate, limit] = process.argv.slice(2);
  const outcome = reserveBudget({
    directory,
    runnerId,
    estimate: Number(estimate),
    limit: Number(limit),
  });
  process.stdout.write(`${JSON.stringify(outcome)}\n`);
}
