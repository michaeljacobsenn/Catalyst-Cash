// The durable record of which work actually ran, and the lock that serialises it.
//
// Extracted from the cycle runner because two other things now need it: the
// joint state capture that a backup has to take without mutating anything, and
// the restore path that has to put both files back. Both of those need the same
// lock and the same validation the runner uses; reimplementing either would mean
// a backup could read a journal mid-write, or a restore could write one the
// runner would refuse.
//
// Nothing here interprets accounting. A journal attempt names a reservation
// token; whether that token means what the attempt says it means is a question
// for whoever holds both files, not for this one.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import {
  EXECUTION_LOCK,
  RESTORE_MARKER_FILE,
  holdsLock,
  restoreMarkerPath,
  unfinishedRestoreProblem,
  withLock,
} from "./freshness-state-locks.mjs";

export const JOURNAL_FILE = "freshness-run-journal.json";
export const JOURNAL_SCHEMA_VERSION = 2;
export const STARTED = "STARTED";
export const DONE = "DONE";
export const SETTLED = "SETTLED";
export const STATUSES = new Set([STARTED, DONE, SETTLED]);
export { RESTORE_MARKER_FILE, restoreMarkerPath };

const text = (value) => typeof value === "string" && value.trim() !== "";
const nonnegative = (value) => Number.isFinite(value) && value >= 0;
const isoTime = (value) => typeof value === "string" && Number.isFinite(Date.parse(value));

export function journalPath(directory) {
  return path.join(directory, JOURNAL_FILE);
}

// Taken first wherever both locks are needed. The primitive itself lives in
// freshness-state-locks.mjs now that restore needs the pair; this stays as the
// name the journal's own callers use.
export function withExecutionLock(directory, task) {
  return withLock(directory, EXECUTION_LOCK, task);
}

/** For a caller that already holds it and must not ask again. */
export function holdsExecutionLock(directory) {
  return holdsLock(directory, EXECUTION_LOCK);
}

/** Every cross-field rule a persisted attempt has to satisfy. */
export function attemptProblem(attempt, seen) {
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
 * Validate journal bytes without reading a directory.
 *
 * A snapshot has to be judged by what it contains, and what it contains is
 * bytes. Returning the problem rather than throwing lets a caller hold a broken
 * snapshot for forensics while refusing to restore it.
 */
export function parseJournal(bytes) {
  if (bytes === null || bytes === undefined) {
    return { attempts: [], present: false, problem: null };
  }
  let parsed;
  try {
    parsed = JSON.parse(Buffer.isBuffer(bytes) ? bytes.toString("utf8") : String(bytes));
  } catch {
    return { attempts: null, present: true, problem: "journal is not valid JSON" };
  }
  if (parsed?.schemaVersion !== JOURNAL_SCHEMA_VERSION) {
    return { attempts: null, present: true, problem: `journal schema ${parsed?.schemaVersion} is not ${JOURNAL_SCHEMA_VERSION}` };
  }
  if (!Array.isArray(parsed.attempts)) {
    return { attempts: null, present: true, problem: "unrecognised journal shape" };
  }
  const seen = new Set();
  for (const attempt of parsed.attempts) {
    const problem = attemptProblem(attempt, seen);
    if (problem) return { attempts: null, present: true, problem };
    seen.add(attempt.requestId);
  }
  return { attempts: parsed.attempts, present: true, problem: null };
}

/**
 * Read the journal, or refuse.
 *
 * A record this cannot vouch for is not proof that the work never ran, so the
 * cycle stops and the bytes are left exactly as they are for reconciliation.
 * Nothing here rewrites or discards an attempt it did not understand.
 */
export function readJournal(directory) {
  const unfinished = unfinishedRestoreProblem(directory);
  if (unfinished) throw new Error(`EXECUTION_JOURNAL_UNREADABLE: ${unfinished}`);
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

export function writeJournal(directory, journal) {
  const target = journalPath(directory);
  const temporary = `${target}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(journal, null, 2)}\n`);
  fs.renameSync(temporary, target);
}

export function updateAttempt(directory, requestId, patch) {
  return withExecutionLock(directory, () => {
    const journal = readJournal(directory);
    const attempt = journal.attempts.find((entry) => entry.requestId === requestId);
    if (!attempt) throw new Error(`EXECUTION_JOURNAL_INVALID: ${requestId} vanished mid-cycle`);
    Object.assign(attempt, patch);
    writeJournal(directory, journal);
    return attempt;
  });
}

/** Read the journal without mutating it, for callers reconciling by hand. */
export function readExecutionJournal(directory) {
  return withExecutionLock(directory, () => readJournal(directory));
}

// Shared by the runner and snapshot validation.
export function associationProblem(attempt, reservation) {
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
