#!/usr/bin/env node
// Maintaining the disposable artifacts the bounded recurring path leaves behind.
//
// Two classes of artifact are written inside the A3 state root and swept by
// nothing:
//
//   diagnostic-http/<attemptId>/<n>.bin   the raw bodies the admission gate
//                                         captured for one attempt
//   candidate-output-claims/<attemptId>.json
//                                         the exclusive record that this state
//                                         allocated one output directory
//
// Neither is evidence in its own right — the capture object, the registration
// and the admission journal are the durable records — but both are referenced
// while the work they belong to is unfinished, and deleting either at the wrong
// moment destroys something nothing else holds. So this is not an age sweep
// with a few exceptions bolted on. Age is the last condition checked, never the
// first, and never on its own.
//
// Nothing here is a second retention system. The existing sweeps still own
// captures, attempt artifacts, diagnostics, inflight namespaces, gateway
// packets and rollback bundles, still take their pins from the ledger's own
// `retentionPins()`, and still run first. This adds the two paths those sweeps
// never looked at, under the same window the runtime already applies to
// diagnostic residue, and under the run lock that already governs the state.
//
// Two deliberate narrowings, stated rather than hidden. Both concern which
// references hold *these* artifacts, and neither changes what the existing
// sweeps do with the artifacts they already own.
//
// The first: `pruneOperationalArtifacts` pins the attempt named by
// `latest-complete.json`, because that attempt's artifacts are the published
// evidence packet. Raw HTTP bodies are not part of that packet, and the bytes a
// repair re-reads are the stored capture object, which has its own retention
// and its own pins. So that pin governs artifacts, not `diagnostic-http`.
//
// The second, and the more consequential: `retentionPins()` merges three
// different holds — attempts still in flight, attempts named by a verified
// evidence packet, and attempts named by an open incident row. The first two
// are honoured here. The third is not, and the reason is worth being exact
// about: an open incident row is cleared only by acknowledgement, which
// requires a registered evidence packet and is authority this recurring path
// does not hold. Every executed cycle enqueues such a row for itself, so a
// sweep that honoured it could never reclaim anything, ever — recurring-policy
// scheduling is not incident-queue acknowledgement, and a retention rule that
// can never fire is not retention. An open row still pins the attempt's
// artifacts through the existing sweep, untouched; it does not pin raw
// transport bodies or an output claim, neither of which an acknowledgement
// reads.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  OUTPUT_CLAIM_DIRECTORY,
  inflightJournals,
  loadDurableRuntime,
  openDurableState,
} from "./apple-card-durable-lifecycle.mjs";

export const DIAGNOSTIC_CAPTURE_DIRECTORY = "diagnostic-http";
const OUTPUT_CLAIM_TYPE = "catalog-record-candidate-output-claim";
const DAY_MS = 86_400_000;
// The runtime's own bound on a retention window, reused rather than restated as
// a different number.
const MAXIMUM_RETENTION_DAYS = 3660;
// The largest instant a Date can represent. Beyond it every derived cutoff is
// meaningless.
const MAXIMUM_CLOCK_MS = 8.64e15;

// The runtime's own name rule for an attempt-scoped directory. An entry that
// does not match it was not produced by an attempt of this state.
const SAFE_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/;

/**
 * The window. It is the runtime's existing diagnostic retention, reused rather
 * than reinvented, because both artifact classes are attempt-scoped diagnostic
 * residue and there is no reason for this state to hold them longer or shorter
 * than the diagnostics beside them.
 */
export const MAINTENANCE_RETENTION = Object.freeze({ diagnosticRetentionDays: 90 });

/** Why an entry survived. The first that applies is the one reported. */
export const MAINTENANCE_RETAINED = Object.freeze({
  UNKNOWN_OWNERSHIP: "UNKNOWN_OWNERSHIP",
  ACTIVE: "ACTIVE",
  UNRESOLVED_ACCOUNTING: "UNRESOLVED_ACCOUNTING",
  IN_FLIGHT: "IN_FLIGHT",
  PINNED: "PINNED",
  OUTPUT_PRESENT: "OUTPUT_PRESENT",
  NOT_EXPIRED: "NOT_EXPIRED",
});

function maintenanceError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

/**
 * Refuse an unusable clock or window before anything can be recovered, swept or
 * removed.
 *
 * This is a precondition of the pass, not a guard inside it. The age test is a
 * comparison, and every comparison against NaN is false, so an unvalidated
 * window does not weaken the test — it inverts it, and "not newer than the
 * cutoff" becomes true for bytes written a second ago. Validating late would
 * mean startup recovery and both existing sweeps had already mutated the state
 * before anyone noticed the inputs were nonsense, so nothing runs until this
 * has passed. The bounds are the runtime's own.
 */
export function validateMaintenanceInputs({ now, diagnosticRetentionDays }) {
  if (
    !Number.isInteger(diagnosticRetentionDays)
    || diagnosticRetentionDays < 1
    || diagnosticRetentionDays > MAXIMUM_RETENTION_DAYS
  ) {
    throw maintenanceError(
      "MAINTENANCE_WINDOW_INVALID", "retention days must be bounded positive integers");
  }
  if (!Number.isSafeInteger(now) || Math.abs(now) > MAXIMUM_CLOCK_MS) {
    throw maintenanceError("MAINTENANCE_CLOCK_INVALID", "maintenance clock is invalid");
  }
  return { now, diagnosticRetentionDays };
}

/** Why a whole sweep refused, rather than why one entry survived. */
export const MAINTENANCE_REFUSAL = Object.freeze({
  ROOT_UNSAFE: "ROOT_UNSAFE",
  ROOT_UNREADABLE: "ROOT_UNREADABLE",
});

/**
 * Resolve one cleanup root, and refuse it if it is not exactly where it claims
 * to be.
 *
 * Validating the children of a root is worth nothing if the root itself was
 * followed to get to them: `readdirSync` on a symlinked directory has already
 * left the state root, and every per-entry `lstat` after that reports happily
 * on somebody else's files. So the root is examined before it is read — never a
 * symlink, always a directory — and then its resolved path is required to be
 * exactly `<real state root>/<name>`. That one comparison also covers a
 * symlinked ancestor, because `realpath` resolves the whole chain rather than
 * the last component.
 *
 * A root that fails refuses the entire sweep. There is no partial pass: if the
 * path cannot be trusted, neither can anything reached through it.
 */
export function resolveOwnedRoot(stateRoot, name) {
  const nominal = path.join(stateRoot, name);
  let stateReal;
  try {
    stateReal = fs.realpathSync(stateRoot);
  } catch {
    return { root: nominal, present: false, deferred: true, reason: MAINTENANCE_REFUSAL.ROOT_UNREADABLE };
  }
  let stat;
  try {
    stat = fs.lstatSync(nominal);
  } catch (error) {
    // Absent is not a refusal. There is simply nothing of this kind to sweep.
    if (error?.code === "ENOENT") return { root: nominal, present: false, deferred: false, reason: null };
    return { root: nominal, present: false, deferred: true, reason: MAINTENANCE_REFUSAL.ROOT_UNREADABLE };
  }
  if (stat.isSymbolicLink() || !stat.isDirectory()) {
    return { root: nominal, present: false, deferred: true, reason: MAINTENANCE_REFUSAL.ROOT_UNSAFE };
  }
  let real;
  try {
    real = fs.realpathSync(nominal);
  } catch {
    return { root: nominal, present: false, deferred: true, reason: MAINTENANCE_REFUSAL.ROOT_UNREADABLE };
  }
  if (real !== path.join(stateReal, name)) {
    return { root: nominal, present: false, deferred: true, reason: MAINTENANCE_REFUSAL.ROOT_UNSAFE };
  }
  return { root: real, present: true, deferred: false, reason: null };
}

function emptySweep(resolved) {
  return {
    root: resolved.root,
    deferred: resolved.deferred,
    reason: resolved.reason,
    removed: [],
    retained: [],
    unattributed: [],
    failures: [],
    unsafeEntries: 0,
  };
}

/**
 * Every attempt the ledger has recorded, and whether it is finished.
 *
 * Finished means committed and published, or failed. A committed attempt whose
 * publication has not landed is still mid-flight: its artifacts are not yet
 * where a reader would look for them, and its residue is not spare.
 */
function attemptStates(ledger) {
  const rows = ledger.db.prepare("SELECT attempt_id, state, published_at FROM attempts").all();
  return new Map(rows.map((row) => [row.attempt_id, {
    state: row.state,
    finished: row.state === "FAILED" || (row.state === "COMMITTED" && Boolean(row.published_at)),
  }]));
}

/**
 * Attempts a verified evidence packet names. This is the proof path, so its
 * hold is unconditional: bytes something has already vouched for are not this
 * sweep's to reclaim.
 */
function packetReferencedAttempts(ledger) {
  return new Set(ledger.db.prepare(`
    SELECT DISTINCT e.attempt_id AS attemptId
    FROM verified_packets p JOIN events e ON e.event_id = p.event_id
    WHERE e.attempt_id IS NOT NULL
  `).all().map((row) => row.attemptId));
}

/**
 * Everything that references an attempt's disposable artifacts, gathered once.
 *
 * The holds are the ledger's own facts: what it says is still in flight, and
 * what a verified evidence packet names. Nothing is inferred from the
 * filesystem about whether work is finished.
 *
 * `unresolved` is stricter than the runtime's inflight rule on purpose. The
 * runtime protects a namespace whose journal is present and unresolved; a
 * namespace whose journal is absent or unreadable is protected here as well,
 * because accounting nobody can read is not accounting that settled, and the
 * raw bodies are then the only account of what was started.
 */
export function attemptReferences(state, { activeAttemptIds = [] } = {}) {
  const states = attemptStates(state.ledger);
  const pinned = packetReferencedAttempts(state.ledger);
  const unresolved = new Set();
  for (const journal of inflightJournals(state)) {
    if (journal.unresolvedReason !== null) unresolved.add(journal.attemptId);
  }
  return {
    pinned,
    unresolved,
    states,
    active: new Set(activeAttemptIds.filter((value) => typeof value === "string")),
  };
}

/**
 * Both readings of the reference set, and never the weaker one.
 *
 * A hold is a hold whenever it was observed. Taking the union means a signal
 * that existed before the pass began cannot be erased by the pass itself, and
 * an attempt that only became referenced part-way through is still honoured.
 * `states` comes from the later reading, because the ledger's own view of what
 * finished is exactly what recovery is there to settle.
 */
function mergeReferences(before, after) {
  return {
    states: after.states,
    pinned: new Set([...before.pinned, ...after.pinned]),
    unresolved: new Set([...before.unresolved, ...after.unresolved]),
    active: new Set([...before.active, ...after.active]),
  };
}

/**
 * Why this attempt's residue may not be reclaimed, or null.
 *
 * Ownership is settled before anything else: an entry naming an attempt this
 * state's ledger has never recorded is not this state's to delete, whatever it
 * contains and however old it is. A terminal attempt is one the ledger has
 * finished with; anything else is still in flight.
 */
function attemptHold(name, references) {
  if (!SAFE_NAME_RE.test(name)) return MAINTENANCE_RETAINED.UNKNOWN_OWNERSHIP;
  const record = references.states.get(name);
  if (!record) return MAINTENANCE_RETAINED.UNKNOWN_OWNERSHIP;
  if (references.active.has(name)) return MAINTENANCE_RETAINED.ACTIVE;
  if (references.unresolved.has(name)) return MAINTENANCE_RETAINED.UNRESOLVED_ACCOUNTING;
  if (!record.finished) return MAINTENANCE_RETAINED.IN_FLIGHT;
  if (references.pinned.has(name)) return MAINTENANCE_RETAINED.PINNED;
  return null;
}

/**
 * Remove one attempt's capture directory, files first.
 *
 * Every entry is checked before any is removed, and an entry that is not an
 * ordinary file stops the whole removal: a symlink here would let a directory
 * name authorize deletion somewhere else entirely. Files before the directory
 * is the restart-safe order — an interruption leaves a directory holding fewer
 * files, which the next sweep finishes, and it leaves no accounting behind,
 * because the journal is a registered artifact elsewhere.
 */
function removeAttemptDirectory(directory) {
  let entries;
  try {
    entries = fs.readdirSync(directory, { withFileTypes: true });
  } catch {
    return false;
  }
  for (const entry of entries) {
    const stat = fs.lstatSync(path.join(directory, entry.name));
    if (stat.isSymbolicLink() || !stat.isFile()) return false;
  }
  for (const entry of entries) fs.rmSync(path.join(directory, entry.name));
  fs.rmdirSync(directory);
  return true;
}

/**
 * Sweep `diagnostic-http`.
 *
 * The raw bodies of one attempt are reclaimable only when the ledger says that
 * attempt is finished, nothing references it, its accounting is not unresolved,
 * and the bytes are past the window. An entry that is not a real directory is
 * counted and left exactly where it is.
 */
export function pruneAttemptCaptures(state, {
  now = Date.now(),
  diagnosticRetentionDays = MAINTENANCE_RETENTION.diagnosticRetentionDays,
  references,
} = {}) {
  validateMaintenanceInputs({ now, diagnosticRetentionDays });
  const resolved = resolveOwnedRoot(state.stateRoot, DIAGNOSTIC_CAPTURE_DIRECTORY);
  if (!resolved.present) return emptySweep(resolved);
  const root = resolved.root;
  const cutoff = now - diagnosticRetentionDays * DAY_MS;
  const removed = [];
  const retained = [];
  const unattributed = [];
  const failures = [];
  let unsafeEntries = 0;
  let entries;
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    return emptySweep({ ...resolved, deferred: true, reason: MAINTENANCE_REFUSAL.ROOT_UNREADABLE });
  }
  for (const entry of entries.sort((left, right) => (left.name < right.name ? -1 : 1))) {
    const target = path.join(root, entry.name);
    const stat = fs.lstatSync(target);
    if (!stat.isSymbolicLink() && stat.isFile()) {
      // The shape the runtime's own `run.mjs` writes for a DIAGNOSTIC run: a
      // flat file at the capture root named by a per-run request counter. It
      // carries no attempt id, so there is no accounting to check it against
      // and no way to tell a settled body from an unsettled one. Reported, and
      // never deleted — this package cannot attribute it, and unattributable is
      // exactly the case where deleting is the wrong answer.
      unattributed.push(entry.name);
      continue;
    }
    if (stat.isSymbolicLink() || !stat.isDirectory()) {
      unsafeEntries += 1;
      continue;
    }
    const hold = attemptHold(entry.name, references);
    if (hold) {
      retained.push({ name: entry.name, reason: hold });
      continue;
    }
    if (stat.mtimeMs >= cutoff) {
      retained.push({ name: entry.name, reason: MAINTENANCE_RETAINED.NOT_EXPIRED });
      continue;
    }
    // Eligible, and the removal itself failed. That is a different fact from an
    // entry that was never a candidate, and the health report keeps them apart.
    if (removeAttemptDirectory(target)) removed.push(entry.name);
    else failures.push(entry.name);
  }
  return { root, deferred: false, reason: null, removed, retained, unattributed, failures, unsafeEntries };
}

/**
 * The claim this file records, or null if it does not describe this state.
 *
 * A claim that cannot be parsed, is not a claim, names a different state root,
 * or does not name the attempt its own filename names, proves nothing about
 * ownership — and an ownership record this state cannot read is exactly the
 * case where deleting is worse than keeping.
 */
function readClaim(state, file, name) {
  let claim;
  try {
    claim = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
  if (claim?.type !== OUTPUT_CLAIM_TYPE) return null;
  if (claim.stateRoot !== state.stateRoot) return null;
  if (typeof claim.attemptId !== "string" || `${claim.attemptId}.json` !== name) return null;
  if (typeof claim.directory !== "string" || !path.isAbsolute(claim.directory)) return null;
  return claim;
}

/**
 * Whether the output this claim was made for is still on disk.
 *
 * The claim is what distinguishes owned output from a foreign path, so while
 * the directory exists the claim is load-bearing and is kept whatever its age.
 * A path that cannot be examined is treated as present: refusing to delete
 * costs a file, and the alternative is leaving real output unclaimed.
 */
function claimedOutputPresent(claim) {
  try {
    fs.lstatSync(claim.directory);
    return true;
  } catch (error) {
    return error?.code !== "ENOENT";
  }
}

/**
 * Sweep `candidate-output-claims`.
 *
 * A claim outlives its output on purpose, so this deletes only claims whose
 * directory is already gone. That is also what makes the order restart-safe:
 * candidate output is never removed here, so no interruption can leave output
 * standing without the claim that proves it is ours.
 */
export function pruneOutputClaims(state, {
  now = Date.now(),
  diagnosticRetentionDays = MAINTENANCE_RETENTION.diagnosticRetentionDays,
  references,
} = {}) {
  validateMaintenanceInputs({ now, diagnosticRetentionDays });
  const resolved = resolveOwnedRoot(state.stateRoot, OUTPUT_CLAIM_DIRECTORY);
  if (!resolved.present) return emptySweep(resolved);
  const root = resolved.root;
  const cutoff = now - diagnosticRetentionDays * DAY_MS;
  const removed = [];
  const retained = [];
  const failures = [];
  let unsafeEntries = 0;
  let entries;
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    return emptySweep({ ...resolved, deferred: true, reason: MAINTENANCE_REFUSAL.ROOT_UNREADABLE });
  }
  for (const entry of entries.sort((left, right) => (left.name < right.name ? -1 : 1))) {
    const target = path.join(root, entry.name);
    const stat = fs.lstatSync(target);
    if (stat.isSymbolicLink() || !stat.isFile() || !entry.name.endsWith(".json")) {
      unsafeEntries += 1;
      continue;
    }
    const claim = readClaim(state, target, entry.name);
    if (!claim) {
      retained.push({ name: entry.name, reason: MAINTENANCE_RETAINED.UNKNOWN_OWNERSHIP });
      continue;
    }
    const hold = attemptHold(claim.attemptId, references);
    if (hold) {
      retained.push({ name: entry.name, reason: hold });
      continue;
    }
    if (claimedOutputPresent(claim)) {
      retained.push({ name: entry.name, reason: MAINTENANCE_RETAINED.OUTPUT_PRESENT });
      continue;
    }
    if (stat.mtimeMs >= cutoff) {
      retained.push({ name: entry.name, reason: MAINTENANCE_RETAINED.NOT_EXPIRED });
      continue;
    }
    try {
      fs.rmSync(target);
      removed.push(entry.name);
    } catch {
      failures.push(entry.name);
    }
  }
  return {
    root, deferred: false, reason: null, removed, retained, unattributed: [], failures, unsafeEntries,
  };
}

/**
 * One sweep, as the health report describes it.
 *
 * The five categories are kept apart on purpose, because they mean different
 * things to whoever reads the report. Removal is the sweep working. A retained
 * entry is growth this state is *choosing* to carry, and the reason says what
 * would have to change for it to go. An unsafe path is something the sweep will
 * never touch at all. A failure is an entry that was eligible and could not be
 * removed. And a refused root is the sweep not running.
 */
function summarizeSweep(sweep) {
  const byReason = {};
  for (const entry of sweep.retained) byReason[entry.reason] = (byReason[entry.reason] ?? 0) + 1;
  return {
    root: sweep.root,
    deferred: sweep.deferred,
    reason: sweep.reason,
    removed: sweep.removed.length,
    blockedByReference: { total: sweep.retained.length, byReason },
    unattributed: sweep.unattributed.length,
    cleanupFailures: sweep.failures.length,
    unsafeEntries: sweep.unsafeEntries,
  };
}

const LOCAL_SWEEP_REASONS = new Set([
  MAINTENANCE_RETAINED.UNRESOLVED_ACCOUNTING,
]);

/**
 * One local health report over both the old and the new sweeps.
 *
 * The runtime's `buildRetentionHealthReport` is used exactly as it is, with its
 * exact-key schema untouched, and carried whole. The new sweeps are reported
 * beside it and their findings are folded into one issue list using the
 * runtime's existing issue vocabulary rather than a private one — an unsafe
 * path is an unsafe path, a refused sweep is a deferred prune, and residue held
 * by unresolved accounting is unresolved inflight, whichever sweep found it. So
 * `retentionSeverity` can grade every code this report emits.
 *
 * `maintenanceId` fills the runtime report's `attemptId` field. A maintenance
 * pass is not an attempt and never becomes one; the field identifies the pass
 * that produced the report, which is what that field is for.
 */
export function buildMaintenanceHealth(runtime, {
  maintenanceId, checkedAt, capture, operational, diagnosticCaptures, outputClaims,
}) {
  const retention = runtime.buildRetentionHealthReport({
    attemptId: maintenanceId, checkedAt, capture, operational,
  });
  const sweeps = [diagnosticCaptures, outputClaims];
  const unsafeEntries = sweeps.reduce((sum, sweep) => sum + sweep.unsafeEntries, 0);
  const cleanupFailures = sweeps.reduce((sum, sweep) => sum + sweep.failures.length, 0);
  const deferred = sweeps.some((sweep) => sweep.deferred);
  const unresolvedLocal = sweeps.reduce((sum, sweep) =>
    sum + sweep.retained.filter((entry) => LOCAL_SWEEP_REASONS.has(entry.reason)).length, 0);
  const local = [];
  if (unsafeEntries > 0) local.push("RETENTION_UNSAFE_ENTRY");
  if (deferred || cleanupFailures > 0) local.push("RETENTION_PRUNE_DEFERRED");
  if (unresolvedLocal > 0) local.push("RETENTION_UNRESOLVED_INFLIGHT");
  const issueCodes = [...new Set([...retention.issueCodes, ...local])].sort();
  return {
    schemaVersion: 1,
    type: "catalog-state-maintenance-health",
    maintenanceId,
    checkedAt,
    // The runtime's report, whole and unmodified, so its own validator still
    // accepts it and the two can never drift apart.
    retention,
    sweeps: {
      diagnosticCaptures: summarizeSweep(diagnosticCaptures),
      outputClaims: summarizeSweep(outputClaims),
    },
    safeRetention: {
      removed: diagnosticCaptures.removed.length + outputClaims.removed.length,
    },
    unresolvedAccounting: {
      namespaces: operational.unresolvedInflight.namespaces,
      residueHeld: unresolvedLocal,
    },
    unsafePaths: {
      entries: unsafeEntries + capture.unsafeEntries + operational.unsafeEntries,
      refusedRoots: sweeps.filter((sweep) => sweep.deferred).map((sweep) => sweep.root),
    },
    cleanupFailures,
    blockedByReference: {
      total: diagnosticCaptures.retained.length + outputClaims.retained.length,
      unattributed: diagnosticCaptures.unattributed.length + outputClaims.unattributed.length,
    },
    issueCodes,
    severities: Object.fromEntries(issueCodes.map((code) => [code, runtime.retentionSeverity(code)])),
    clean: issueCodes.length === 0,
  };
}

/**
 * The maintenance entry.
 *
 * It acquires nothing, requests nothing and executes no work: everything below
 * reads durable state and removes files inside the state root this run already
 * owns. That is what makes it runnable when the recurring policy says nothing
 * is due — an occurrence that is complete, or not yet due, must not be the
 * reason a state never reclaims anything.
 *
 * Order matters. Startup recovery runs first so the ledger's own rules decide
 * what is still running; the existing sweeps run next with the pins the ledger
 * reports; the two uncovered paths run last, against references that are by
 * then settled rather than mid-flight.
 */
export function runStateMaintenance(state, {
  now = Date.now(),
  diagnosticRetentionDays = MAINTENANCE_RETENTION.diagnosticRetentionDays,
  activeAttemptIds = [],
  recover = true,
  maintenanceId = `maintenance-${crypto.randomUUID()}`,
} = {}) {
  // Deleting is a mutation. An inspection-only state exists so that reading
  // cannot evict an owner, and it is never authority to reclaim anything.
  state.assertOwned("perform state maintenance");
  // Before recovery, before the existing sweeps, before anything writes. An
  // unusable clock or window leaves the state byte-identical.
  validateMaintenanceInputs({ now, diagnosticRetentionDays });
  const { runtime, ledger, publisher } = state;
  // Read before recovery and before either existing sweep, while every signal
  // they may consume is still on disk.
  const before = attemptReferences(state, { activeAttemptIds });
  const recovery = recover ? runtime.reconcileStartupAttempts({ ledger, publisher }) : null;
  const pins = ledger.retentionPins();
  const capture = runtime.pruneUntrustedCaptures(state.stateRoot, new Date(now), { pins });
  const operational = runtime.pruneOperationalArtifacts(state.stateRoot, new Date(now), {
    pins,
    activeAttemptIds,
  });
  // The union of what was referenced before the existing sweeps ran and what is
  // referenced after them, so the ordering of this pass is not load-bearing.
  //
  // The specific gap it closes: `pruneOperationalArtifacts` protects an inflight
  // namespace whose journal is present and unresolved, but one carrying *no*
  // journal is prunable there after its own window — and a journal nobody can
  // read is exactly what this sweep treats as unknown accounting. Reading
  // references only afterwards would let one sweep in this pass erase the
  // signal the next one depends on.
  //
  // Stated honestly: that gap is not reachable in this state shape today,
  // because every attempt that made a request also enqueues an incident row
  // naming itself, which pins its namespace against the existing sweep for as
  // long as the row stays open. The union is here so that fact is not something
  // this module silently relies on.
  const references = mergeReferences(before, attemptReferences(state, { activeAttemptIds }));
  const options = { now, diagnosticRetentionDays, references };
  const diagnosticCaptures = pruneAttemptCaptures(state, options);
  const outputClaims = pruneOutputClaims(state, options);
  const checkedAt = new Date(now).toISOString();
  const health = buildMaintenanceHealth(runtime, {
    maintenanceId, checkedAt, capture, operational, diagnosticCaptures, outputClaims,
  });
  return {
    stateRoot: state.stateRoot,
    maintenanceId,
    checkedAt,
    diagnosticRetentionDays,
    recovery,
    capture,
    operational,
    diagnosticCaptures,
    outputClaims,
    // Both sweeps, old and new. Reporting only the old ones made a state that
    // had stopped reclaiming anything look exactly like a healthy one.
    issues: health.issueCodes,
    health,
    // Stated, not assumed: this path opens no admission namespace and touches
    // no transport, so it can never consume an allowance.
    requests: 0,
  };
}

function argumentValue(args, flag) {
  const index = args.indexOf(flag);
  if (index < 0) return null;
  const value = args[index + 1];
  if (value === undefined || value.startsWith("--")) throw new Error(`${flag} requires a value`);
  return value;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const stateRoot = argumentValue(args, "--state-root");
  if (!stateRoot) throw new Error("--state-root is required");
  const nowArgument = argumentValue(args, "--now");
  const daysArgument = argumentValue(args, "--diagnostic-retention-days");
  const runtime = await loadDurableRuntime();
  let state = null;
  try {
    state = openDurableState({ runtime, stateRoot });
    const report = runStateMaintenance(state, {
      now: nowArgument === null ? Date.now() : Date.parse(nowArgument),
      ...(daysArgument === null ? {} : { diagnosticRetentionDays: Number(daysArgument) }),
    });
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    process.stdout.write("\nSTATE MAINTENANCE. No acquisition. Authoritative credit: NONE.\n");
  } catch (error) {
    process.stderr.write(`${String(error?.code || "MAINTENANCE_FAILED")}: ${String(error?.message || error)}\n`);
    process.exitCode = 1;
  } finally {
    state?.close();
  }
}
