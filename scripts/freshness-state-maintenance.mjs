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
  const root = path.join(state.stateRoot, DIAGNOSTIC_CAPTURE_DIRECTORY);
  const cutoff = now - diagnosticRetentionDays * DAY_MS;
  const removed = [];
  const retained = [];
  let unsafeEntries = 0;
  let entries;
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    return { root, removed, retained, unsafeEntries };
  }
  for (const entry of entries.sort((left, right) => (left.name < right.name ? -1 : 1))) {
    const target = path.join(root, entry.name);
    const stat = fs.lstatSync(target);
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
    if (removeAttemptDirectory(target)) removed.push(entry.name);
    else unsafeEntries += 1;
  }
  return { root, removed, retained, unsafeEntries };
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
  const root = path.join(state.stateRoot, OUTPUT_CLAIM_DIRECTORY);
  const cutoff = now - diagnosticRetentionDays * DAY_MS;
  const removed = [];
  const retained = [];
  let unsafeEntries = 0;
  let entries;
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    return { root, removed, retained, unsafeEntries };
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
    fs.rmSync(target);
    removed.push(entry.name);
  }
  return { root, removed, retained, unsafeEntries };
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
} = {}) {
  // Deleting is a mutation. An inspection-only state exists so that reading
  // cannot evict an owner, and it is never authority to reclaim anything.
  state.assertOwned("perform state maintenance");
  const { runtime, ledger, publisher } = state;
  const recovery = recover ? runtime.reconcileStartupAttempts({ ledger, publisher }) : null;
  const pins = ledger.retentionPins();
  const capture = runtime.pruneUntrustedCaptures(state.stateRoot, new Date(now), { pins });
  const operational = runtime.pruneOperationalArtifacts(state.stateRoot, new Date(now), {
    pins,
    activeAttemptIds,
  });
  const references = attemptReferences(state, { activeAttemptIds });
  const options = { now, diagnosticRetentionDays, references };
  const diagnosticCaptures = pruneAttemptCaptures(state, options);
  const outputClaims = pruneOutputClaims(state, options);
  return {
    stateRoot: state.stateRoot,
    checkedAt: new Date(now).toISOString(),
    diagnosticRetentionDays,
    recovery,
    capture,
    operational,
    diagnosticCaptures,
    outputClaims,
    issues: runtime.retentionIssueCodes(capture, operational),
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
