// Back up the runner's durable state, and put it back without losing money or
// re-running work.
//
// The ledger and the journal are two files that only mean anything together.
// The ledger knows what was charged and what is still held; the journal knows
// which work actually ran and must never run twice. Copying either one alone
// produces a pair that has never existed.
//
// So a snapshot is the pair, taken under both locks in the order the runner
// takes them, with neither file modified — not even the lease expiry that
// `budgetState` would persist as a side effect of looking.
//
// Restoring is the part that needs the care, and two earlier versions of that
// care were not enough.
//
//   Deciding from summaries. A snapshot manifest carries an accounting and an
//   execution summary. The first version read those to decide what a restore
//   would cost, and verified only that the captured files matched their
//   recorded digests. A manifest could therefore describe newer state while
//   carrying older, perfectly intact files: replacing just those two summary
//   blocks made a restore that dropped `spent` from 20 to 10 and let already-
//   executed work run a second time report `LOSSLESS`. Every decision fact is
//   now recomputed from the captured bytes, through the same validators the
//   runner uses. The manifest's summaries are claims, compared against what the
//   bytes actually say, and a disagreement makes the snapshot unusable.
//
//   Deciding outside the lock. The first version assessed live state, then took
//   the execution lock and replaced `budget.json` under it. Accounting has its
//   own lock and did not honour the restore marker, so a reservation could be
//   granted after the assessment and erased by a restore that still reported
//   `LOSSLESS`. Assessment and replacement are now one transaction holding both
//   locks, every ordinary accounting entry point refuses while the marker is
//   up, and the pre-lock assessment is explicitly a preview with no authority.
//
// What is compared is durable facts, not set membership and a total. Two states
// with the same aggregate spend are not interchangeable: a STARTED attempt does
// not silently replace a DONE or SETTLED one, and a reservation whose cost,
// owner or held obligation differs is a loss even when the arithmetic matches.
//
// Acknowledged loss stays exact. It names the ids and the amount, it cannot be
// used to get past state that could not be read in the first place, and the
// record of it is appended to a log that is itself captured and carried across
// later restores rather than being overwritten by an older copy of itself.
//
// This is local state handling. It does not schedule anything, does not run the
// cycle, and does not make a paid executor safe. Nothing here can prove an
// executor stopped: clearing the marker and acknowledging a loss are both
// statements about files.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { parseBudgetLedger, readBudgetForCapture, replaceBudgetBytes } from "./freshness-budget-ledger.mjs";
import {
  associationProblem,
  DONE,
  JOURNAL_FILE,
  SETTLED,
  STARTED,
  journalPath,
  parseJournal,
} from "./freshness-execution-journal.mjs";
import {
  EXECUTION_LOCK,
  holdsLock,
  restoreMarkerPath,
  unfinishedRestoreProblem,
  withStateTransaction,
} from "./freshness-state-locks.mjs";

export const SNAPSHOT_SCHEMA_VERSION = 2;
export const LEDGER_FILE = "budget.json";
export const MANIFEST_FILE = "manifest.json";
// Append-only, captured with the pair, and merged rather than replaced on
// restore. An audit record an older snapshot can overwrite is not one.
export const RECONCILIATION_FILE = "freshness-state-restore-audit.json";
export const AUDIT_SCHEMA_VERSION = 1;
// The complete set of files a snapshot may hold besides its manifest. Fixed, so
// an omitted manifest entry cannot hide a file the restore would copy.
export const SNAPSHOT_PAYLOAD_FILES = Object.freeze([LEDGER_FILE, JOURNAL_FILE, RECONCILIATION_FILE]);
// Enough headroom that the copy plus its manifest cannot be the write that fills
// the disk. Failing here is the visible failure; a truncated snapshot is not.
export const FREE_SPACE_MARGIN = 4;

// How far along a record is. A restore that moves one backwards is losing a
// fact, whatever the totals say.
const JOURNAL_RANK = { [STARTED]: 0, [DONE]: 1, [SETTLED]: 2 };
const LEDGER_RANK = { HELD: 0, PENDING_RECONCILIATION: 1, SETTLED: 2, RELEASED: 2 };

const sha256 = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
const text = (value) => typeof value === "string" && value.trim() !== "";
const sorted = (values) => [...values].sort();

function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

function writeJsonAtomically(target, value) {
  const temporary = `${target}.${process.pid}.${crypto.randomUUID()}.tmp`;
  const descriptor = fs.openSync(temporary, "wx");
  try {
    fs.writeFileSync(descriptor, `${JSON.stringify(value, null, 2)}\n`);
    fs.fsyncSync(descriptor);
  } finally {
    fs.closeSync(descriptor);
  }
  fs.renameSync(temporary, target);
}

function readBytes(target) {
  try {
    return fs.readFileSync(target);
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

/**
 * What a validated pair says.
 *
 * Derived only from parsed records — never from a manifest — so the same
 * function describes live state and a snapshot's contents, and the two are
 * comparable because they were computed the same way.
 */
function describePair(ledger, journal) {
  if (ledger.problem || journal.problem) {
    return {
      readable: false,
      problems: [ledger.problem, journal.problem].filter(Boolean),
      accounting: null,
      execution: null,
      records: null,
    };
  }
  const reservations = ledger.ledger.reservations;
  const attempts = journal.attempts;
  const active = reservations.filter((entry) => entry.status !== SETTLED && entry.status !== "RELEASED");
  const byToken = new Map(reservations.map((entry) => [entry.token, entry]));
  const problems = [];
  for (const attempt of attempts) {
    const reservation = byToken.get(attempt.token);
    const problem = associationProblem(attempt, reservation);
    if (problem) problems.push(`${attempt.requestId}: ${problem}`);
  }
  return {
    readable: problems.length === 0,
    problems,
    accounting: {
      spent: ledger.ledger.spent,
      outstanding: active.reduce((sum, entry) => sum + entry.estimate, 0),
      unknownSpendHeld: reservations
        .filter((entry) => entry.status === "PENDING_RECONCILIATION")
        .reduce((sum, entry) => sum + entry.estimate, 0),
      settledCount: reservations.filter((entry) => entry.status === SETTLED).length,
      releasedCount: reservations.filter((entry) => entry.status === "RELEASED").length,
      activeCount: active.length,
    },
    execution: {
      requestIds: sorted(attempts.map((attempt) => attempt.requestId)),
      tokens: sorted(reservations.map((entry) => entry.token)),
      statuses: Object.fromEntries(sorted(attempts.map((attempt) => attempt.requestId))
        .map((requestId) => [requestId, attempts.find((entry) => entry.requestId === requestId).status])),
      startedIds: sorted(attempts.filter((attempt) => attempt.status === STARTED).map((attempt) => attempt.requestId)),
      completedIds: sorted(attempts.filter((attempt) => attempt.status === DONE || attempt.status === SETTLED)
        .map((attempt) => attempt.requestId)),
    },
    // The durable facts themselves, for a comparison that is not just counting.
    records: {
      attempts: new Map(attempts.map((attempt) => [attempt.requestId, {
        status: attempt.status,
        cost: attempt.cost ?? null,
        owner: attempt.owner,
        claimId: attempt.claimId,
        token: attempt.token,
        estimate: attempt.estimate,
      }])),
      reservations: new Map(reservations.map((entry) => [entry.token, {
        status: entry.status,
        actualCost: entry.actualCost ?? null,
        estimate: entry.estimate,
        runnerId: entry.runnerId,
        requestId: entry.requestId,
      }])),
    },
  };
}

/** Read both files' bytes and describe them, assuming the caller holds the locks. */
function readJointStateLocked(directory) {
  const restoreInterrupted = Boolean(unfinishedRestoreProblem(directory));
  const journalBytes = readBytes(journalPath(directory));
  const journal = { ...parseJournal(journalBytes), bytes: journalBytes };
  const ledgerCapture = readBudgetForCapture({ directory });
  const ledgerBytes = ledgerCapture.bytes ?? null;
  const ledger = { ...parseBudgetLedger(ledgerBytes), bytes: ledgerBytes };
  const auditBytes = readBytes(path.join(directory, RECONCILIATION_FILE));
  const description = describePair(ledger, journal);
  const auditProblem = auditProblemOf(auditBytes);
  if (auditProblem) description.problems.push(auditProblem);
  description.readable = description.readable && !restoreInterrupted && !auditProblem;
  return {
    ledger,
    journal,
    auditBytes,
    restoreInterrupted,
    ...description,
    problems: restoreInterrupted
      ? [unfinishedRestoreProblem(directory), ...description.problems]
      : description.problems,
  };
}

/**
 * Read both files as one fact, under both locks, changing neither.
 *
 * The execution lock is taken first and the accounting lock inside it, which is
 * the order the runner uses. Taking them the other way round here would be a
 * deadlock waiting for one concurrent cycle.
 */
export function readJointFreshnessState({ directory } = {}) {
  if (!text(directory)) throw new Error("INVALID_REQUEST: a state directory is required");
  fs.mkdirSync(directory, { recursive: true });
  if (holdsLock(directory, EXECUTION_LOCK)) return readJointStateLocked(directory);
  return withStateTransaction(directory, () => readJointStateLocked(directory));
}

function requireCapacity(targetDirectory, bytes) {
  let stats;
  try {
    stats = fs.statfsSync(targetDirectory);
  } catch {
    // Capacity could not be measured. That is not permission to write blindly,
    // but neither is it a reason to refuse on a filesystem that cannot answer;
    // the write below still fails visibly if it runs out.
    return { measured: false, freeBytes: null };
  }
  const freeBytes = Number(stats.bavail) * Number(stats.bsize);
  if (freeBytes < bytes * FREE_SPACE_MARGIN) {
    throw new Error(`SNAPSHOT_SPACE_UNAVAILABLE: ${freeBytes} free bytes for a ${bytes}-byte snapshot;`
      + " free space before backing up rather than filling the disk under the runner");
  }
  return { measured: true, freeBytes };
}

/**
 * Copy the pair into a new immutable snapshot directory.
 *
 * Bytes are copied verbatim, including bytes that do not validate: what makes a
 * snapshot useful is that it is what was there, not a tidied version of it. The
 * audit log travels with them, so a restore two steps later still carries every
 * acknowledged loss that came before it.
 */
export function captureFreshnessState({
  directory,
  backupDirectory,
  now = Date.now(),
  label = null,
  snapshotId = null,
} = {}) {
  if (!text(backupDirectory)) throw new Error("INVALID_REQUEST: a backup directory is required");
  const state = readJointFreshnessState({ directory });
  const capturedAt = new Date(now).toISOString();
  const id = snapshotId ?? `freshness-state-${capturedAt.replace(/[:.]/g, "-")}-${crypto.randomUUID().slice(0, 8)}`;
  const target = path.join(backupDirectory, id);
  fs.mkdirSync(backupDirectory, { recursive: true });
  const payload = [
    [LEDGER_FILE, state.ledger.bytes],
    [JOURNAL_FILE, state.journal.bytes],
    [RECONCILIATION_FILE, state.auditBytes],
  ].filter(([, bytes]) => bytes !== null && bytes !== undefined);
  requireCapacity(backupDirectory, payload.reduce((sum, [, bytes]) => sum + bytes.length, 0) + 4096);
  try {
    fs.mkdirSync(target);
  } catch (error) {
    if (error.code === "EEXIST") {
      throw new Error(`SNAPSHOT_EXISTS: ${id} is already captured and is never overwritten`, { cause: error });
    }
    throw error;
  }
  const files = [];
  for (const [name, bytes] of payload) {
    fs.writeFileSync(path.join(target, name), bytes);
    files.push([name, sha256(bytes)]);
  }
  files.sort(([a], [b]) => a.localeCompare(b));
  const manifest = {
    schemaVersion: SNAPSHOT_SCHEMA_VERSION,
    snapshotId: id,
    capturedAt,
    label,
    sourceDirectory: path.resolve(directory),
    files,
    // One identity for the set. Any file changing changes it.
    jointIdentity: sha256(canonical({ files })),
    // Descriptive. Every restore decision is recomputed from the bytes beside
    // this, and a disagreement here makes the snapshot unusable rather than
    // being believed.
    coherence: { readable: state.readable, restoreInterrupted: state.restoreInterrupted, problems: state.problems },
    accounting: state.accounting,
    execution: state.execution,
    summariesAreClaims: "accounting and execution describe the captured bytes; they are compared"
      + " against those bytes at restore and never used in place of them",
    limitation: "local state copy only: it does not preserve provider-side billing, and restoring it"
      + " cannot undo work an external executor already performed",
  };
  writeJsonAtomically(path.join(target, MANIFEST_FILE), manifest);
  return manifest;
}

/**
 * Everything a snapshot actually contains, recomputed.
 *
 * `intact` is about bytes: the listed files hash to their digests, the directory
 * holds nothing the manifest does not list, and every file present is one this
 * format allows. `usable` is stricter and is what a restore needs: the bytes
 * must also parse, and the manifest's summaries must agree with them.
 */
export function readSnapshot({ backupDirectory, snapshotId } = {}) {
  const target = path.join(backupDirectory, snapshotId);
  const problems = [];
  let manifest = null;
  try {
    manifest = JSON.parse(fs.readFileSync(path.join(target, MANIFEST_FILE), "utf8"));
  } catch {
    return {
      snapshotId, manifest: null, intact: false, usable: false,
      problems: ["no readable manifest"], state: null, bytes: null,
    };
  }
  if (manifest.schemaVersion !== SNAPSHOT_SCHEMA_VERSION) {
    problems.push(`snapshot schema ${manifest.schemaVersion} is not ${SNAPSHOT_SCHEMA_VERSION}`);
  }
  const listed = new Map((manifest.files || []).map(([name, digest]) => [name, digest]));
  // Both directions. A file the manifest forgot is a file a restore would
  // otherwise carry unverified.
  let present;
  try {
    present = fs.readdirSync(target).filter((name) => name !== MANIFEST_FILE).sort();
  } catch (error) {
    return {
      snapshotId, manifest, intact: false, usable: false,
      problems: [`snapshot directory unreadable (${error.code})`], state: null, bytes: null,
    };
  }
  for (const name of present) {
    if (!SNAPSHOT_PAYLOAD_FILES.includes(name)) {
      problems.push(`${name} is in the snapshot and the format does not allow it`);
    } else if (!listed.has(name)) {
      problems.push(`${name} is in the snapshot and not in the manifest`);
    }
  }
  const bytes = {};
  for (const [name, digest] of listed) {
    if (!SNAPSHOT_PAYLOAD_FILES.includes(name)) {
      problems.push(`the manifest lists ${name}, which the format does not allow`);
      continue;
    }
    const content = readBytes(path.join(target, name));
    if (content === null) {
      problems.push(`${name} is named by the manifest and missing`);
      continue;
    }
    if (sha256(content) !== digest) problems.push(`${name} does not match its digest`);
    else bytes[name] = content;
  }
  // Rebuilt exactly the way capture built it: name-sorted pairs, canonicalised.
  const recomputedIdentity = sha256(canonical({
    files: [...listed].map(([name, digest]) => [name, digest]).sort(([a], [b]) => a.localeCompare(b)),
  }));
  if (recomputedIdentity !== manifest.jointIdentity) problems.push("the pair does not hash to its recorded joint identity");
  const intact = problems.length === 0;

  // Recomputed from the captured bytes, through the runner's own validators.
  const ledger = { ...parseBudgetLedger(bytes[LEDGER_FILE] ?? null), bytes: bytes[LEDGER_FILE] ?? null };
  const journal = { ...parseJournal(bytes[JOURNAL_FILE] ?? null), bytes: bytes[JOURNAL_FILE] ?? null };
  const state = describePair(ledger, journal);
  const usableProblems = [...problems];
  const auditProblem = auditProblemOf(bytes[RECONCILIATION_FILE] ?? null);
  if (auditProblem) usableProblems.push(auditProblem);
  if (manifest.coherence?.restoreInterrupted) usableProblems.push("snapshot captured an unfinished restore");
  if (!state.readable) usableProblems.push(...state.problems.map((problem) => `captured ${problem}`));
  else {
    // The manifest's own account of itself, checked. This is the comparison
    // whose absence let an edited summary drive a restore.
    if (canonical(manifest.accounting) !== canonical(state.accounting)) {
      usableProblems.push("the manifest's accounting summary does not describe the captured ledger");
    }
    if (canonical(manifest.execution) !== canonical(state.execution)) {
      usableProblems.push("the manifest's execution summary does not describe the captured journal");
    }
  }
  return {
    snapshotId,
    manifest,
    intact,
    // Broken snapshots stay listed and stay readable for forensics; they are
    // just never called usable.
    usable: intact && usableProblems.length === 0,
    problems: usableProblems,
    state: { ...state, ledger, journal },
    bytes: {
      [LEDGER_FILE]: bytes[LEDGER_FILE] ?? null,
      [JOURNAL_FILE]: bytes[JOURNAL_FILE] ?? null,
      [RECONCILIATION_FILE]: bytes[RECONCILIATION_FILE] ?? null,
    },
  };
}

/** Every snapshot in a backup directory, newest first, with its contents rechecked. */
export function listSnapshots({ backupDirectory } = {}) {
  if (!text(backupDirectory)) throw new Error("INVALID_REQUEST: a backup directory is required");
  if (!fs.existsSync(backupDirectory)) return [];
  const snapshots = [];
  for (const name of fs.readdirSync(backupDirectory).sort()) {
    if (!fs.statSync(path.join(backupDirectory, name)).isDirectory()) continue;
    const read = readSnapshot({ backupDirectory, snapshotId: name });
    snapshots.push({
      snapshotId: read.snapshotId,
      manifest: read.manifest,
      intact: read.intact,
      usable: read.usable,
      problems: read.problems,
    });
  }
  return snapshots.sort((a, b) =>
    String(b.manifest?.capturedAt ?? "").localeCompare(String(a.manifest?.capturedAt ?? "")));
}

/**
 * What restoring this snapshot over this live state would actually discard.
 *
 * Set membership is the easy half. The other half is that a record present in
 * both is not therefore the same record: a snapshot that has an attempt as
 * STARTED does not get to replace a live DONE, and a reservation whose measured
 * cost or owner differs is a different fact wearing the same token.
 */
function compareStates(live, snapshot) {
  const discarded = { requestIds: [], tokens: [] };
  const regressed = [];
  for (const [requestId, liveRecord] of live.records.attempts) {
    const snapshotRecord = snapshot.records.attempts.get(requestId);
    if (!snapshotRecord) {
      discarded.requestIds.push(requestId);
      continue;
    }
    if ((JOURNAL_RANK[snapshotRecord.status] ?? -1) < (JOURNAL_RANK[liveRecord.status] ?? -1)) {
      regressed.push({ kind: "EXECUTION", id: requestId, from: liveRecord.status, to: snapshotRecord.status });
      continue;
    }
    for (const field of ["cost", "owner", "claimId", "token", "estimate"]) {
      if (snapshotRecord[field] !== liveRecord[field]) {
        regressed.push({ kind: "EXECUTION", id: requestId, field, from: liveRecord[field], to: snapshotRecord[field] });
        break;
      }
    }
  }
  for (const [token, liveRecord] of live.records.reservations) {
    const snapshotRecord = snapshot.records.reservations.get(token);
    if (!snapshotRecord) {
      discarded.tokens.push(token);
      continue;
    }
    if ((LEDGER_RANK[snapshotRecord.status] ?? -1) < (LEDGER_RANK[liveRecord.status] ?? -1)) {
      regressed.push({ kind: "ACCOUNTING", id: token, from: liveRecord.status, to: snapshotRecord.status });
      continue;
    }
    for (const field of ["actualCost", "estimate", "runnerId", "requestId"]) {
      if (snapshotRecord[field] !== liveRecord[field]) {
        regressed.push({ kind: "ACCOUNTING", id: token, field, from: liveRecord[field], to: snapshotRecord[field] });
        break;
      }
    }
  }
  return {
    requestIds: sorted(discarded.requestIds),
    tokens: sorted(discarded.tokens),
    regressed: regressed.sort((a, b) => `${a.kind}${a.id}`.localeCompare(`${b.kind}${b.id}`)),
    settledCost: Number((live.accounting.spent - snapshot.accounting.spent).toFixed(6)),
  };
}

function assessAgainst(live, read, snapshotId) {
  const blockers = [];
  if (!read.usable) blockers.push(...read.problems.map((problem) => `snapshot ${problem}`));
  // Unreadable live state cannot be compared, so nothing can be shown to be
  // preserved. Acknowledgement never gets past this: it is a statement about
  // known losses, not a licence to overwrite state nobody could read.
  if (!live.readable) blockers.push(...live.problems.map((problem) => `live state ${problem}`));

  const discardable = { requestIds: [], tokens: [], regressed: [], settledCost: 0 };
  if (blockers.length === 0) {
    Object.assign(discardable, compareStates(live, read.state));
    if (discardable.settledCost < 0) {
      blockers.push(`the snapshot records ${read.state.accounting.spent} spent and the live ledger only`
        + ` ${live.accounting.spent}; restoring would invent charges rather than restore them`);
    }
  }
  const lossless = blockers.length === 0
    && discardable.requestIds.length === 0
    && discardable.tokens.length === 0
    && discardable.regressed.length === 0
    && discardable.settledCost === 0;
  return {
    snapshotId,
    snapshot: read.manifest,
    live: { readable: live.readable, accounting: live.accounting, execution: live.execution, problems: live.problems },
    blockers,
    discardable,
    // Exactly what an operator has to hand back, in the terms it is reported.
    acknowledgementRequired: lossless ? null : {
      requestIds: discardable.requestIds,
      tokens: discardable.tokens,
      regressed: discardable.regressed,
      settledCost: discardable.settledCost,
    },
    // Work that was running when this was assessed. A restore says nothing about
    // whether it stopped, and its completion can still arrive afterwards.
    inFlightExecutions: live.readable ? live.execution.startedIds : [],
    lossless,
  };
}

/**
 * A preview. Never authority.
 *
 * It reads live state under the locks, but it releases them before returning,
 * so by the time a caller acts on it the directory may have moved. The restore
 * repeats all of this inside its own transaction and uses that result.
 */
export function assessRestore({ directory, backupDirectory, snapshotId } = {}) {
  if (!text(backupDirectory)) throw new Error("INVALID_REQUEST: a backup directory is required");
  if (!fs.existsSync(path.join(backupDirectory, String(snapshotId)))) {
    throw new Error(`UNKNOWN_SNAPSHOT: ${snapshotId} is not in ${backupDirectory}`);
  }
  const read = readSnapshot({ backupDirectory, snapshotId });
  const live = readJointFreshnessState({ directory });
  return { ...assessAgainst(live, read, snapshotId), preview: true };
}

function auditProblemOf(bytes) {
  if (bytes == null) return null;
  try {
    const parsed = JSON.parse(bytes.toString("utf8"));
    if (parsed?.schemaVersion !== AUDIT_SCHEMA_VERSION || !Array.isArray(parsed.entries)
      || parsed.entries.some((entry) => !entry || typeof entry !== "object" || Array.isArray(entry))) {
      return "reconciliation history has an unrecognised schema or entries";
    }
    return null;
  } catch {
    return "reconciliation history is not valid JSON";
  }
}

function auditEntriesOf(bytes) {
  if (bytes == null) return [];
  const problem = auditProblemOf(bytes);
  if (problem) throw new Error(problem);
  return JSON.parse(bytes.toString("utf8")).entries;
}

/**
 * Live entries first, then the snapshot's, then the new one.
 *
 * An older snapshot carries an older copy of this log. Replacing the live log
 * with it would delete records of losses that were already acknowledged, which
 * is the same class of disappearance the whole restore path exists to prevent.
 */
function mergeAuditLog(liveBytes, snapshotBytes, entry) {
  const seen = new Set();
  const entries = [];
  for (const existing of [...auditEntriesOf(liveBytes), ...auditEntriesOf(snapshotBytes), ...(entry ? [entry] : [])]) {
    const key = canonical(existing);
    if (seen.has(key)) continue;
    seen.add(key);
    entries.push(existing);
  }
  return { schemaVersion: AUDIT_SCHEMA_VERSION, entries };
}

/**
 * Put a snapshot back, as one transaction.
 *
 * Both locks are held across validation, assessment, acknowledgement and the
 * write, so nothing can be granted or settled in between and then erased. The
 * bytes written are the ones verified here, held in memory, so a backup
 * directory that changes after verification cannot substitute anything.
 */
export function restoreFreshnessState({
  directory,
  backupDirectory,
  snapshotId,
  now = Date.now(),
  actor = null,
  discard = null,
} = {}) {
  if (!text(directory)) throw new Error("INVALID_REQUEST: a state directory is required");
  if (!text(backupDirectory)) throw new Error("INVALID_REQUEST: a backup directory is required");
  if (!fs.existsSync(path.join(backupDirectory, String(snapshotId)))) {
    throw new Error(`UNKNOWN_SNAPSHOT: ${snapshotId} is not in ${backupDirectory}`);
  }
  fs.mkdirSync(directory, { recursive: true });
  return withStateTransaction(directory, () => {
    // Read inside the transaction, both of them: a snapshot verified before the
    // locks could have been replaced since, and live state assessed before the
    // locks is a preview of a directory somebody else could still write to.
    const read = readSnapshot({ backupDirectory, snapshotId });
    const live = readJointStateLocked(directory);
    const assessment = { ...assessAgainst(live, read, snapshotId), preview: false };
    if (assessment.blockers.length > 0) return { restored: false, reason: "BLOCKED", assessment };
    if (!assessment.lossless) {
      // An acknowledgement cannot make a callback cease to exist. Keep every
      // running claim and its hold unchanged until completion is reconciled.
      const changedRunning = live.journal.attempts.filter((attempt) => attempt.status === STARTED)
        .some((attempt) => {
          const captured = read.state.journal.attempts.find((entry) => entry.requestId === attempt.requestId);
          const held = live.ledger.ledger.reservations.find((entry) => entry.token === attempt.token);
          const capturedHold = read.state.ledger.ledger.reservations.find((entry) => entry.token === attempt.token);
          return canonical(attempt) !== canonical(captured) || canonical(held) !== canonical(capturedHold);
        });
      if (changedRunning && discard) return { restored: false, reason: "IN_FLIGHT_RECONCILIATION_REQUIRED", assessment };
      if (!discard) return { restored: false, reason: "ACKNOWLEDGEMENT_REQUIRED", assessment };
      if (!text(actor)) return { restored: false, reason: "ACTOR_REQUIRED", assessment };
      const given = {
        requestIds: sorted(discard.requestIds || []),
        tokens: sorted(discard.tokens || []),
        regressed: discard.regressed || [],
        settledCost: Number(discard.settledCost),
      };
      if (canonical(given) !== canonical(assessment.acknowledgementRequired)) {
        return { restored: false, reason: "ACKNOWLEDGEMENT_MISMATCH", assessment };
      }
    }
    const marker = {
      startedAt: new Date(now).toISOString(),
      snapshotId,
      actor,
      replacing: { accounting: assessment.live.accounting, execution: assessment.live.execution },
    };
    // Written first. Until both files are in place the pair may disagree, and
    // every ordinary reader of either file refuses while this exists.
    writeJsonAtomically(restoreMarkerPath(directory), marker);
    const auditEntry = assessment.lossless ? null : {
      restoredAt: new Date(now).toISOString(),
      snapshotId,
      actor,
      discardedRequestIds: assessment.discardable.requestIds,
      discardedTokens: assessment.discardable.tokens,
      regressedRecords: assessment.discardable.regressed,
      discardedSettledCost: assessment.discardable.settledCost,
      inFlightAtRestore: assessment.inFlightExecutions,
      note: "these executions and charges existed before the restore and are not in the restored"
        + " state; the work may have been performed and the money may have been spent."
        + " Restoring does not stop an in-flight executor, and its completion may still arrive",
    };
    // Merged before either file moves, so an interrupted restore cannot lose a
    // record it had already decided to keep.
    const audit = mergeAuditLog(live.auditBytes, read.bytes[RECONCILIATION_FILE], auditEntry);
    if (audit.entries.length > 0) writeJsonAtomically(path.join(directory, RECONCILIATION_FILE), audit);
    // From memory, not from the backup directory: these are the bytes verified a
    // moment ago under these locks.
    replaceBudgetBytes({ directory, bytes: read.bytes[LEDGER_FILE] });
    if (read.bytes[JOURNAL_FILE]) fs.writeFileSync(journalPath(directory), read.bytes[JOURNAL_FILE]);
    else fs.rmSync(journalPath(directory), { force: true });
    fs.rmSync(restoreMarkerPath(directory), { force: true });
    return {
      restored: true,
      reason: assessment.lossless ? "LOSSLESS" : "ACKNOWLEDGED_LOSS",
      assessment,
      inFlightExecutions: assessment.inFlightExecutions,
      limitation: "clearing the marker does not prove an in-flight executor stopped",
    };
  });
}

/**
 * Drop old snapshots, never the ones still doing a job.
 *
 * Pinned: the newest, anything not usable (a damaged snapshot is evidence, and
 * deleting evidence to save space is the wrong trade), and the newest snapshot
 * taken before the live state's outstanding work — that is the one a
 * reconciliation would actually reach for.
 */
export function pruneSnapshots({ backupDirectory, keep = 5, directory = null, now = Date.now() } = {}) {
  if (!Number.isSafeInteger(keep) || keep < 1) throw new Error("INVALID_REQUEST: keep at least one snapshot");
  const snapshots = listSnapshots({ backupDirectory });
  const pinned = new Set();
  if (snapshots.length > 0) pinned.add(snapshots[0].snapshotId);
  for (const snapshot of snapshots) if (!snapshot.usable) pinned.add(snapshot.snapshotId);
  if (directory) {
    const live = readJointFreshnessState({ directory });
    if (live.readable && (live.accounting.activeCount > 0 || live.execution.startedIds.length > 0)) {
      const reference = snapshots.find((snapshot) => snapshot.manifest?.accounting
        && snapshot.manifest.accounting.activeCount === 0);
      if (reference) pinned.add(reference.snapshotId);
    }
  }
  const removed = [];
  // Newest first, so `keep` is the newest `keep` snapshots and everything pinned
  // survives regardless of its age.
  for (const [index, snapshot] of snapshots.entries()) {
    if (index < keep || pinned.has(snapshot.snapshotId)) continue;
    fs.rmSync(path.join(backupDirectory, snapshot.snapshotId), { recursive: true, force: true });
    removed.push(snapshot.snapshotId);
  }
  return {
    removed,
    retained: sorted(snapshots.map((snapshot) => snapshot.snapshotId)).filter((id) => !removed.includes(id)),
    prunedAt: new Date(now).toISOString(),
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [mode, directory, backupDirectory, snapshotId] = process.argv.slice(2);
  if (mode === "capture") {
    process.stdout.write(`${JSON.stringify(captureFreshnessState({ directory, backupDirectory }), null, 2)}\n`);
  } else if (mode === "list") {
    process.stdout.write(`${JSON.stringify(listSnapshots({ backupDirectory }), null, 2)}\n`);
  } else if (mode === "assess") {
    process.stdout.write(`${JSON.stringify(assessRestore({ directory, backupDirectory, snapshotId }), null, 2)}\n`);
  } else {
    // Restoring is deliberately not a one-liner: an acknowledgement of the exact
    // discarded ids, regressed records and cost cannot be supplied here.
    console.error("Usage: freshness-state-retention.mjs <capture|list|assess> <directory> <backupDirectory> [snapshotId]");
    process.exit(2);
  }
}
