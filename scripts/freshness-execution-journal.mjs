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

export const JOURNAL_FILE = "freshness-run-journal.json";
export const JOURNAL_SCHEMA_VERSION = 2;
export const STARTED = "STARTED";
export const DONE = "DONE";
export const SETTLED = "SETTLED";
export const STATUSES = new Set([STARTED, DONE, SETTLED]);
// Written before a restore touches either file and removed after both are in
// place. Its presence means a restore did not finish, which is exactly the state
// where the two files may disagree, so every reader refuses while it is there.
export const RESTORE_MARKER_FILE = "freshness-state-restore.inprogress.json";

const text = (value) => typeof value === "string" && value.trim() !== "";
const nonnegative = (value) => Number.isFinite(value) && value >= 0;
const isoTime = (value) => typeof value === "string" && Number.isFinite(Date.parse(value));

export function journalPath(directory) {
  return path.join(directory, JOURNAL_FILE);
}

export function restoreMarkerPath(directory) {
  return path.join(directory, RESTORE_MARKER_FILE);
}

// Separate from the ledger's accounting lock, and taken first wherever both are
// needed, so the two can never deadlock against each other. Never held across
// the executor, and never auto-deleted on age: a lock whose owner may still be
// alive is reconciled by a person, not reclaimed by a timer.
export function withExecutionLock(directory, task) {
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
 * Read the journal, or refuse.
 *
 * A record this cannot vouch for is not proof that the work never ran, so the
 * cycle stops and the bytes are left exactly as they are for reconciliation.
 * Nothing here rewrites or discards an attempt it did not understand.
 */
export function readJournal(directory) {
  if (fs.existsSync(restoreMarkerPath(directory))) {
    throw new Error("EXECUTION_JOURNAL_UNREADABLE: a restore did not finish, so the journal and the"
      + " ledger may disagree; both are preserved. Reconcile the restore before running again");
  }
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
