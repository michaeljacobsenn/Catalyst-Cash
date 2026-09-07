// Back up the runner's durable state, and put it back without losing money or
// re-running work.
//
// The ledger and the journal are two files that only mean anything together.
// The ledger knows what was charged and what is still held; the journal knows
// which work actually ran and must never run twice. Copying either one alone
// produces a pair that has never existed: a ledger without its journal restores
// holds nobody can attribute, and a journal without its ledger restores
// executions with no charge behind them.
//
// So a snapshot is the pair, taken under both locks in the order the runner
// takes them, with neither file modified — not even the lease expiry that
// `budgetState` would persist as a side effect of looking.
//
// Restoring is the part that needs the care. A snapshot is by definition older
// than the state it lands on, and an older state is not merely "less": it is
// missing charges that were taken and missing the record of work that ran. Put
// back unconditionally it does two specific harms.
//
//   It erases charges. Money settled after the snapshot disappears from `spent`,
//   and the allowance silently grows by the amount already paid.
//
//   It replays work. Execution deduplication lives entirely in the journal's
//   request ids. An id the snapshot does not carry is an execution the runner
//   will happily perform again, because nothing durable says it already
//   happened.
//
// Neither is allowed to happen quietly. A restore is refused unless the snapshot
// accounts for everything the live state does, and an operator who genuinely
// intends to discard live facts has to name them: the exact request ids and the
// exact settled amount. What they named is written into the restored directory
// as a reconciliation record, so the discarded charges remain visible afterwards
// rather than being absorbed into a smaller number.
//
// This is local state handling. It does not schedule anything, does not run the
// cycle, and does not make a paid executor safe.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { readBudgetForCapture } from "./freshness-budget-ledger.mjs";
import {
  DONE,
  JOURNAL_FILE,
  SETTLED,
  STARTED,
  attemptProblem,
  journalPath,
  restoreMarkerPath,
  withExecutionLock,
} from "./freshness-execution-journal.mjs";

export const SNAPSHOT_SCHEMA_VERSION = 1;
export const LEDGER_FILE = "budget.json";
export const MANIFEST_FILE = "manifest.json";
export const RECONCILIATION_FILE = "freshness-state-restore-reconciliation.json";
// Enough headroom that the copy plus its manifest cannot be the write that fills
// the disk. Failing here is the visible failure; a truncated snapshot is not.
export const FREE_SPACE_MARGIN = 4;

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

/** The journal's bytes and, when they parse and validate, its attempts. */
function readJournalForCapture(directory) {
  let bytes = null;
  try {
    bytes = fs.readFileSync(journalPath(directory));
  } catch (error) {
    if (error.code === "ENOENT") return { present: false, bytes: null, attempts: [], problem: null };
    return { present: true, bytes: null, attempts: null, problem: `cannot read journal (${error.code})` };
  }
  let parsed;
  try {
    parsed = JSON.parse(bytes.toString("utf8"));
  } catch {
    return { present: true, bytes, attempts: null, problem: "journal is not valid JSON" };
  }
  if (!Array.isArray(parsed?.attempts)) {
    return { present: true, bytes, attempts: null, problem: "unrecognised journal shape" };
  }
  const seen = new Set();
  for (const attempt of parsed.attempts) {
    const problem = attemptProblem(attempt, seen);
    if (problem) return { present: true, bytes, attempts: null, problem };
    seen.add(attempt.requestId);
  }
  return { present: true, bytes, attempts: parsed.attempts, problem: null };
}

/**
 * What the pair says, when both halves can be read.
 *
 * Reported, never enforced at capture time: state that needs reconciliation is
 * exactly the state worth backing up.
 */
function describePair(ledger, journal) {
  if (ledger.problem || journal.problem) {
    return {
      readable: false,
      problems: [ledger.problem, journal.problem].filter(Boolean),
      accounting: null,
      execution: null,
    };
  }
  const active = ledger.reservations.filter((entry) => entry.status !== SETTLED && entry.status !== "RELEASED");
  const byToken = new Map(ledger.reservations.map((entry) => [entry.token, entry]));
  const problems = [];
  for (const attempt of journal.attempts) {
    const reservation = byToken.get(attempt.token);
    if (!reservation) problems.push(`${attempt.requestId} names a token no reservation carries`);
    else if (reservation.requestId !== attempt.requestId) {
      problems.push(`${attempt.requestId} holds a token belonging to ${reservation.requestId}`);
    }
  }
  return {
    readable: true,
    problems,
    accounting: {
      spent: ledger.spent,
      outstanding: active.reduce((sum, entry) => sum + entry.estimate, 0),
      unknownSpendHeld: ledger.reservations
        .filter((entry) => entry.status === "PENDING_RECONCILIATION")
        .reduce((sum, entry) => sum + entry.estimate, 0),
      settledCount: ledger.reservations.filter((entry) => entry.status === SETTLED).length,
      releasedCount: ledger.reservations.filter((entry) => entry.status === "RELEASED").length,
      activeCount: active.length,
    },
    execution: {
      requestIds: sorted(journal.attempts.map((attempt) => attempt.requestId)),
      tokens: sorted(ledger.reservations.map((entry) => entry.token)),
      statuses: Object.fromEntries(sorted(journal.attempts.map((attempt) => attempt.requestId))
        .map((requestId) => [requestId, journal.attempts.find((entry) => entry.requestId === requestId).status])),
      startedIds: sorted(journal.attempts.filter((attempt) => attempt.status === STARTED)
        .map((attempt) => attempt.requestId)),
      completedIds: sorted(journal.attempts.filter((attempt) => attempt.status === DONE || attempt.status === SETTLED)
        .map((attempt) => attempt.requestId)),
    },
  };
}

/**
 * Read both files as one fact, under both locks, changing neither.
 *
 * The execution lock is taken first and the accounting lock inside it, which is
 * the order the runner uses. Taking them the other way round here would be a
 * deadlock waiting for one concurrent cycle.
 */
export function readJointFreshnessState({ directory }) {
  if (!text(directory)) throw new Error("INVALID_REQUEST: a state directory is required");
  fs.mkdirSync(directory, { recursive: true });
  return withExecutionLock(directory, () => {
    const restoreInterrupted = fs.existsSync(restoreMarkerPath(directory));
    const journal = readJournalForCapture(directory);
    const ledger = readBudgetForCapture({ directory });
    const description = describePair(ledger, journal);
    return {
      ledger,
      journal,
      restoreInterrupted,
      ...description,
      problems: restoreInterrupted
        ? ["a previous restore did not finish; both files are preserved", ...description.problems]
        : description.problems,
    };
  });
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
      + ` free space before backing up rather than filling the disk under the runner`);
  }
  return { measured: true, freeBytes };
}

/**
 * Copy the pair into a new immutable snapshot directory.
 *
 * Bytes are copied verbatim, including bytes that do not validate: what makes a
 * snapshot useful is that it is what was there, not a tidied version of it.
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
  const files = [];
  const payload = [[LEDGER_FILE, state.ledger.bytes], [JOURNAL_FILE, state.journal.bytes]]
    .filter(([, bytes]) => bytes !== null);
  requireCapacity(backupDirectory, payload.reduce((sum, [, bytes]) => sum + bytes.length, 0) + 4096);
  try {
    fs.mkdirSync(target);
  } catch (error) {
    if (error.code === "EEXIST") {
      throw new Error(`SNAPSHOT_EXISTS: ${id} is already captured and is never overwritten`, { cause: error });
    }
    throw error;
  }
  for (const [name, bytes] of payload) {
    fs.writeFileSync(path.join(target, name), bytes);
    files.push([name, sha256(bytes)]);
  }
  const manifest = {
    schemaVersion: SNAPSHOT_SCHEMA_VERSION,
    snapshotId: id,
    capturedAt,
    label,
    sourceDirectory: path.resolve(directory),
    files: sorted(files.map(([name, digest]) => `${name}:${digest}`)).map((entry) => entry.split(":")),
    // One identity for the pair. Either file changing changes it, which is what
    // makes "these two belong together" checkable later.
    jointIdentity: sha256(canonical({ files: sorted(files.map(([name, digest]) => [name, digest])) })),
    coherence: { readable: state.readable, restoreInterrupted: state.restoreInterrupted, problems: state.problems },
    accounting: state.accounting,
    execution: state.execution,
    limitation: "local state copy only: it does not preserve provider-side billing, and restoring it"
      + " cannot undo work an external executor already performed",
  };
  writeJsonAtomically(path.join(target, MANIFEST_FILE), manifest);
  return manifest;
}

/** Every snapshot in a backup directory, newest first, with its integrity rechecked. */
export function listSnapshots({ backupDirectory } = {}) {
  if (!text(backupDirectory)) throw new Error("INVALID_REQUEST: a backup directory is required");
  if (!fs.existsSync(backupDirectory)) return [];
  const snapshots = [];
  for (const name of fs.readdirSync(backupDirectory).sort()) {
    const target = path.join(backupDirectory, name);
    if (!fs.statSync(target).isDirectory()) continue;
    let manifest;
    try {
      manifest = JSON.parse(fs.readFileSync(path.join(target, MANIFEST_FILE), "utf8"));
    } catch {
      snapshots.push({ snapshotId: name, manifest: null, intact: false, problems: ["no readable manifest"] });
      continue;
    }
    const problems = [];
    if (manifest.schemaVersion !== SNAPSHOT_SCHEMA_VERSION) {
      problems.push(`snapshot schema ${manifest.schemaVersion} is not ${SNAPSHOT_SCHEMA_VERSION}`);
    }
    for (const [file, digest] of manifest.files || []) {
      try {
        if (sha256(fs.readFileSync(path.join(target, file))) !== digest) problems.push(`${file} does not match its digest`);
      } catch {
        problems.push(`${file} is named by the manifest and missing`);
      }
    }
    const recomputed = sha256(canonical({ files: sorted((manifest.files || []).map(([name_, digest]) => [name_, digest])) }));
    if (recomputed !== manifest.jointIdentity) problems.push("the pair does not hash to its recorded joint identity");
    snapshots.push({ snapshotId: name, manifest, intact: problems.length === 0, problems });
  }
  return snapshots.sort((a, b) => String(b.manifest?.capturedAt ?? "").localeCompare(String(a.manifest?.capturedAt ?? "")));
}

/**
 * What restoring this snapshot over the current state would cost.
 *
 * Every finding names a durable fact the live directory holds and the snapshot
 * does not. There is no aggregate "is it safe" shortcut: the caller has to
 * acknowledge the actual ids and the actual amount.
 */
export function assessRestore({ directory, backupDirectory, snapshotId } = {}) {
  const found = listSnapshots({ backupDirectory }).find((entry) => entry.snapshotId === snapshotId);
  if (!found) throw new Error(`UNKNOWN_SNAPSHOT: ${snapshotId} is not in ${backupDirectory}`);
  const live = readJointFreshnessState({ directory });
  const blockers = [];
  if (!found.intact) blockers.push(...found.problems.map((problem) => `snapshot ${problem}`));
  if (!live.readable) {
    // A live pair that cannot be interpreted cannot be compared, so nothing can
    // be shown to be preserved. Capture it first, then reconcile deliberately.
    blockers.push(...live.problems.map((problem) => `live state ${problem}`));
  }
  const snapshot = found.manifest;
  if (snapshot && !snapshot.coherence?.readable) blockers.push("the snapshot itself was captured from state that does not validate");

  const discardable = { requestIds: [], settledCost: 0, tokens: [] };
  if (live.readable && snapshot?.execution && snapshot?.accounting) {
    const known = new Set(snapshot.execution.requestIds);
    // Execution deduplication: an id only the live journal knows is work the
    // restored journal would let the runner do a second time.
    discardable.requestIds = sorted(live.execution.requestIds.filter((requestId) => !known.has(requestId)));
    const knownTokens = new Set(snapshot.execution.tokens);
    discardable.tokens = sorted(live.execution.tokens.filter((token) => !knownTokens.has(token)));
    // Accounting history: charges taken after the snapshot.
    discardable.settledCost = Number((live.accounting.spent - snapshot.accounting.spent).toFixed(6));
    if (discardable.settledCost < 0) {
      blockers.push(`the snapshot records ${snapshot.accounting.spent} spent and the live ledger only`
        + ` ${live.accounting.spent}; restoring would invent charges rather than restore them`);
    }
    // Held unknown spend: a hold the live state carries and the snapshot does
    // not is money that stays owed whatever the journal says.
    const heldOnly = live.accounting.unknownSpendHeld - snapshot.accounting.unknownSpendHeld;
    if (heldOnly > 0 && discardable.tokens.length === 0 && discardable.requestIds.length === 0) {
      blockers.push(`the live ledger holds ${live.accounting.unknownSpendHeld} in unknown spend against the`
        + ` snapshot's ${snapshot.accounting.unknownSpendHeld}, with no newer record to explain it`);
    }
  }
  return {
    snapshotId,
    snapshot,
    live: { readable: live.readable, accounting: live.accounting, execution: live.execution, problems: live.problems },
    blockers,
    discardable,
    // Nothing durable would be lost. This is the only case a restore takes
    // without an explicit acknowledgement.
    lossless: blockers.length === 0
      && discardable.requestIds.length === 0
      && discardable.tokens.length === 0
      && discardable.settledCost === 0,
  };
}

/**
 * Put a snapshot back.
 *
 * `discard` is the operator saying, in the same terms the assessment reports
 * them, exactly which executions and how much settled cost they are choosing to
 * drop. A mismatch refuses: an approximate acknowledgement is not one.
 */
export function restoreFreshnessState({
  directory,
  backupDirectory,
  snapshotId,
  now = Date.now(),
  actor = null,
  discard = null,
} = {}) {
  const assessment = assessRestore({ directory, backupDirectory, snapshotId });
  if (assessment.blockers.length > 0) {
    return { restored: false, reason: "BLOCKED", assessment };
  }
  if (!assessment.lossless) {
    if (!discard) return { restored: false, reason: "ACKNOWLEDGEMENT_REQUIRED", assessment };
    if (!text(actor)) return { restored: false, reason: "ACTOR_REQUIRED", assessment };
    const named = sorted(discard.requestIds || []);
    if (canonical(named) !== canonical(assessment.discardable.requestIds)
      || Number(discard.settledCost) !== assessment.discardable.settledCost) {
      return { restored: false, reason: "ACKNOWLEDGEMENT_MISMATCH", assessment };
    }
  }
  const target = path.join(backupDirectory, snapshotId);
  const marker = {
    startedAt: new Date(now).toISOString(),
    snapshotId,
    actor,
    replacing: { accounting: assessment.live.accounting, execution: assessment.live.execution },
  };
  return withExecutionLock(directory, () => {
    // Written first. Until both files are in place the pair may disagree, and
    // every reader refuses while this exists rather than running on half a
    // restore.
    writeJsonAtomically(restoreMarkerPath(directory), marker);
    for (const name of [LEDGER_FILE, JOURNAL_FILE]) {
      const source = path.join(target, name);
      if (fs.existsSync(source)) fs.copyFileSync(source, path.join(directory, name));
      else fs.rmSync(path.join(directory, name), { force: true });
    }
    if (!assessment.lossless) {
      // The discarded facts stay visible in the restored directory. A smaller
      // `spent` with no record of why is the thing this exists to prevent.
      writeJsonAtomically(path.join(directory, RECONCILIATION_FILE), {
        restoredAt: new Date(now).toISOString(),
        snapshotId,
        actor,
        discardedRequestIds: assessment.discardable.requestIds,
        discardedTokens: assessment.discardable.tokens,
        discardedSettledCost: assessment.discardable.settledCost,
        note: "these executions and charges existed before the restore and are not in the restored"
          + " state; the work may have been performed and the money may have been spent",
      });
    }
    fs.rmSync(restoreMarkerPath(directory), { force: true });
    return { restored: true, reason: assessment.lossless ? "LOSSLESS" : "ACKNOWLEDGED_LOSS", assessment };
  });
}

/**
 * Drop old snapshots, never the ones still doing a job.
 *
 * Pinned: the newest, anything not intact (a damaged snapshot is evidence, and
 * deleting evidence to save space is the wrong trade), and the newest snapshot
 * taken before the live state's oldest unsettled hold — that is the one a
 * reconciliation would actually reach for.
 */
export function pruneSnapshots({ backupDirectory, keep = 5, directory = null, now = Date.now() } = {}) {
  if (!Number.isSafeInteger(keep) || keep < 1) throw new Error("INVALID_REQUEST: keep at least one snapshot");
  const snapshots = listSnapshots({ backupDirectory });
  const pinned = new Set();
  if (snapshots.length > 0) pinned.add(snapshots[0].snapshotId);
  for (const snapshot of snapshots) if (!snapshot.intact) pinned.add(snapshot.snapshotId);
  if (directory) {
    const live = readJointFreshnessState({ directory });
    if (live.readable && (live.accounting.activeCount > 0 || live.execution.startedIds.length > 0)) {
      // Something is outstanding right now, so keep the most recent snapshot
      // that predates it as a reconciliation reference.
      const reference = snapshots.find((snapshot) => snapshot.manifest?.accounting
        && snapshot.manifest.accounting.activeCount === 0);
      if (reference) pinned.add(reference.snapshotId);
    }
  }
  const removed = [];
  // Newest first, so `keep` is the newest `keep` snapshots and everything
  // pinned survives regardless of its age.
  for (const [index, snapshot] of snapshots.entries()) {
    if (index < keep || pinned.has(snapshot.snapshotId)) continue;
    fs.rmSync(path.join(backupDirectory, snapshot.snapshotId), { recursive: true, force: true });
    removed.push(snapshot.snapshotId);
  }
  return { removed, retained: sorted(snapshots.map((s) => s.snapshotId)).filter((id) => !removed.includes(id)), prunedAt: new Date(now).toISOString() };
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
    // Restoring is deliberately not a one-liner: an acknowledgement of the
    // exact discarded ids and cost cannot be supplied on this command line.
    console.error("Usage: freshness-state-retention.mjs <capture|list|assess> <directory> <backupDirectory> [snapshotId]");
    process.exit(2);
  }
}
