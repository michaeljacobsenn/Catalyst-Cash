// The two directory locks that guard the runner's durable state, and the order
// they are taken in.
//
// They used to live in the modules that owned each file, which was fine while
// nothing needed both. Restore needs both — it replaces the journal and the
// ledger as one act — and the moment two locks exist in one call path, two
// questions have to have answers in exactly one place: which order, and what
// happens if the same process asks for a lock it already holds.
//
//   Order. Execution, then accounting. The cycle runner already takes them that
//   way, so anything else here would deadlock against a normal cycle rather
//   than against some exotic case.
//
//   Re-entry. Refused, loudly. These are `mkdir` locks with no owner counting,
//   so a nested acquisition by the same process does not block — it fails with
//   EEXIST and looks exactly like contention from somebody else, or worse,
//   succeeds against a lock the outer frame is about to remove. A caller that
//   already holds a lock has to use the already-locked path instead of asking
//   again, and this makes forgetting that a crash rather than a corruption.
//
// Neither lock is ever reclaimed on age. A lock whose owner may still be alive
// is reconciled by a person; a timer that deletes it races the very contender
// that just replaced it.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const EXECUTION_LOCK = "execution.lock";
// Written before a restore touches either file and removed after both are in
// place. Its presence means the pair may disagree, so every ordinary reader of
// either file refuses while it is there. Read-only forensic capture is the one
// exception, and says so at its call site.
export const RESTORE_MARKER_FILE = "freshness-state-restore.inprogress.json";
export const BUDGET_LOCK = "budget.lock";
// Lowest first. A caller holding a lock may only take one that sorts after it.
const LOCK_ORDER = [EXECUTION_LOCK, BUDGET_LOCK];

const DEFAULTS = {
  [EXECUTION_LOCK]: { attempts: 100, waitMs: 50, unavailable: "EXECUTION_LOCK_UNAVAILABLE: preserve the journal; reconcile lock ownership before clearing" },
  [BUDGET_LOCK]: { attempts: 50, waitMs: 100, unavailable: "BUDGET_LOCK_UNAVAILABLE: preserve ledger; reconcile lock ownership before clearing" },
};

// Per-process, not per-directory-on-disk: this is about what *this* call stack
// is already inside, which no filesystem state can answer.
const held = new Map();

const keyOf = (directory, name) => `${path.resolve(directory)}::${name}`;

export function restoreMarkerPath(directory) {
  return path.join(directory, RESTORE_MARKER_FILE);
}

/** The refusal every ordinary reader of the pair shares. */
export function unfinishedRestoreProblem(directory) {
  return fs.existsSync(restoreMarkerPath(directory))
    ? "a restore did not finish, so the journal and the ledger may disagree; both are preserved."
      + " Reconcile the restore before running again"
    : null;
}

/** Whether this process is already inside the named lock for this directory. */
export function holdsLock(directory, name) {
  return held.has(keyOf(directory, name));
}

export function withLock(directory, name, task) {
  const spec = DEFAULTS[name];
  if (!spec) throw new Error(`UNKNOWN_STATE_LOCK: ${name}`);
  const key = keyOf(directory, name);
  if (held.has(key)) {
    throw new Error(`STATE_LOCK_REENTERED: ${name} is already held by this process;`
      + " use the already-locked path rather than acquiring it again");
  }
  // Order is checked against what is held, not against what is on disk, because
  // the deadlock being prevented is this process holding one and waiting on the
  // other while somebody else does the reverse.
  const position = LOCK_ORDER.indexOf(name);
  for (const outer of LOCK_ORDER.slice(position + 1)) {
    if (held.has(keyOf(directory, outer))) {
      throw new Error(`STATE_LOCK_ORDER: ${name} must be taken before ${outer}, and ${outer} is`
        + " already held; release it and take them in order");
    }
  }
  fs.mkdirSync(directory, { recursive: true });
  const lockPath = path.join(directory, name);
  let acquired = false;
  for (let attempt = 0; attempt < spec.attempts && !acquired; attempt += 1) {
    try {
      fs.mkdirSync(lockPath);
      // Diagnostic only. Never deletion authority.
      try {
        fs.writeFileSync(path.join(lockPath, "owner"), `${process.pid}@${crypto.randomUUID()}\n`);
      } catch { /* the claim is the directory; the note is a convenience */ }
      acquired = true;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, spec.waitMs);
    }
  }
  if (!acquired) throw new Error(spec.unavailable);
  held.set(key, true);
  try {
    return task();
  } finally {
    held.delete(key);
    fs.rmSync(lockPath, { recursive: true, force: true });
  }
}

/**
 * Both locks, in order, for one indivisible change to the pair.
 *
 * Everything a restore decides on has to be read inside this, not before it: an
 * assessment taken outside is a preview of a directory anybody could still be
 * writing to.
 */
export function withStateTransaction(directory, task) {
  return withLock(directory, EXECUTION_LOCK, () => withLock(directory, BUDGET_LOCK, task));
}
