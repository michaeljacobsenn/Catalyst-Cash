// Civil calendar PREP only: never installs a timer or invokes acquisition.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFileSync } from "node:child_process";
import { EXECUTION_LOCK, withLock } from "./freshness-state-locks.mjs";
import { parseBudgetLedger } from "./freshness-budget-ledger.mjs";
import { digest, durableWrite, instant, requireValue } from "./freshness-notification-outbox.mjs";

const TOKEN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/;
const token = (value) => typeof value === "string" && TOKEN.test(value);
const HASH = /^[a-f0-9]{64}$/;
export const CALENDAR_PREP_CONFIG = Object.freeze({ schemaVersion: 1, mode: "PREP_ONLY", enabled: false, timeZone: "America/New_York", hour: 9, minute: 0, runtimeAI: 0 });
function regular(file) {
  const stat = fs.lstatSync(file);
  requireValue(stat.isFile() && !stat.isSymbolicLink() && stat.size <= 32 * 1024 * 1024, "UNSAFE_CALENDAR_FILE");
  return fs.readFileSync(file);
}
function rootPath(root) {
  requireValue(typeof root === "string" && path.isAbsolute(root) && fs.realpathSync(root) === path.resolve(root), "UNSAFE_CALENDAR_ROOT");
  return root;
}
export function localOwnerClaim(root) {
  rootPath(root);
  const stat = fs.statSync(root);
  return { root, host: os.hostname(), device: String(stat.dev), inode: String(stat.ino) };
}
export function verifyLocalOwnerClaim(root, state) {
  requireValue(JSON.stringify(state.localClaim) === JSON.stringify(localOwnerClaim(root)), "IMPORTED_OWNER_ROOT_REFUSED");
}
function captureTransferSnapshot(source) {
  const database = path.join(source, "catalog-control.sqlite");
  requireValue(!fs.existsSync(`${database}-wal`) && !fs.existsSync(`${database}-shm`), "IMMUTABLE_REPAIR_SNAPSHOT_REQUIRED");
  const databaseHash = digest(regular(database));
  const rows = JSON.parse(execFileSync("sqlite3", ["-json", `file:${database}?mode=ro&immutable=1`, "select a.attempt_id as attemptId,a.name,a.sha256,t.run_kind as runKind from artifacts a join attempts t on t.attempt_id=a.attempt_id order by a.attempt_id,a.name"], { encoding: "utf8", timeout: 30_000 }) || "[]");
  const evidence = rows.map((row) => {
    const namespace = row.runKind === "FULL" ? "attempts" : row.runKind === "DIAGNOSTIC" ? "diagnostics" : null;
    requireValue(namespace && /^[A-Za-z0-9_-]+$/.test(row.attemptId) && /^[A-Za-z0-9._-]+$/.test(row.name) && !row.name.includes("..") && HASH.test(row.sha256), "UNSAFE_COMPLETION_EVIDENCE");
    const relative = `artifacts/${namespace}/${row.attemptId}/${row.name}`;
    const file = path.join(source, relative);
    requireValue(fs.realpathSync(file) === file && digest(regular(file)) === row.sha256, "TRANSFER_EVIDENCE_CLOSURE_INVALID");
    return { path: relative, sha256: row.sha256 };
  });
  requireValue(digest(regular(database)) === databaseHash && !fs.existsSync(`${database}-wal`) && !fs.existsSync(`${database}-shm`), "PROJECTION_CHANGED_DURING_READ");
  return { root: source, databaseHash, evidence };
}
function selectTransferSnapshot(state, snapshot, origin, occurrence) {
  state.transferSnapshots ??= [];
  const last = [...state.transferSnapshots].reverse().find((item) => item.snapshot.root === snapshot.root);
  if (last && JSON.stringify(last.snapshot) === JSON.stringify(snapshot)) return;
  state.transferSnapshots.push({ sequence: state.transferSnapshots.length + 1, origin, occurrence, snapshot });
}
function read(root) {
  const state = JSON.parse(regular(path.join(rootPath(root), "calendar.json")));
  requireValue(state.schemaVersion === 1 && JSON.stringify(state.config) === JSON.stringify(CALENDAR_PREP_CONFIG) && token(state.owner) && Number.isSafeInteger(state.epoch) && state.epoch > 0 && Array.isArray(state.occurrences) && ["ACTIVE", "QUIESCED", "TRANSFERRED"].includes(state.ownership), "INVALID_CALENDAR_STATE");
  requireValue(new Set(state.occurrences.map((row) => row.id)).size === state.occurrences.length, "DUPLICATE_CALENDAR_OCCURRENCE");
  for (const row of state.occurrences) requireValue(/^daily:\d{4}-\d\d-\d\d$/.test(row.id) && ["CLAIMED", "SIMULATED_COMPLETED", "SIMULATED_FAILED"].includes(row.status), "INVALID_CALENDAR_OCCURRENCE");
  return state;
}
function transaction(root, callback) {
  return withLock(rootPath(root), EXECUTION_LOCK, () => {
    const state = read(root);
    verifyLocalOwnerClaim(root, state);
    const result = callback(state);
    durableWrite(path.join(root, "calendar.json"), JSON.stringify(state, null, 2) + "\n");
    return result;
  });
}
function own(state, owner, epoch, quiesced = false) {
  requireValue(state.owner === owner && state.epoch === epoch, "STALE_CALENDAR_OWNER");
  requireValue(state.ownership === (quiesced ? "QUIESCED" : "ACTIVE"), "CALENDAR_OWNER_NOT_ACTIVE");
}
function civil(now) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(instant(now)));
  const fields = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return { date: `${fields.year}-${fields.month}-${fields.day}`, hour: Number(fields.hour) };
}
export function latestCalendarOccurrence(now) {
  const local = civil(now);
  // Date arithmetic here changes the civil label, never a UTC execution interval.
  const day = new Date(`${local.date}T12:00:00.000Z`);
  if (local.hour < 9) day.setUTCDate(day.getUTCDate() - 1);
  const date = day.toISOString().slice(0, 10);
  let due = new Date(`${date}T14:00:00.000Z`);
  if (civil(due.toISOString()).hour === 10) due = new Date(`${date}T13:00:00.000Z`);
  return { id: `daily:${date}`, civilDate: date, dueAt: due.toISOString(), timeZone: "America/New_York" };
}
export function initializeCalendar(root, { owner, now }) {
  instant(now);
  requireValue(token(owner), "INVALID_CALENDAR_OWNER");
  return withLock(rootPath(root), EXECUTION_LOCK, () => {
    requireValue(!fs.existsSync(path.join(root, "calendar.json")), "CALENDAR_ALREADY_EXISTS");
    const state = { schemaVersion: 1, config: CALENDAR_PREP_CONFIG, localClaim: localOwnerClaim(root), owner, epoch: 1, ownership: "ACTIVE", createdAt: now, occurrences: [], audit: [], heartbeat: null, migration: null };
    durableWrite(path.join(root, "calendar.json"), JSON.stringify(state, null, 2) + "\n");
    return state;
  });
}
function preflight(now, authority, budgetBytes, estimate) {
  requireValue(authority?.mode === "SIMULATED" && token(authority.id), "SIMULATED_AUTHORITY_REQUIRED");
  const issued = instant(authority.issuedAt);
  const expires = instant(authority.expiresAt);
  requireValue(expires > issued && expires - issued <= 25 * 60_000 && instant(now) >= issued && instant(now) < expires, "AUTHORITY_EXPIRED_OR_INVALID");
  const parsed = parseBudgetLedger(budgetBytes);
  requireValue(parsed.present && !parsed.problem && Number.isSafeInteger(estimate) && estimate > 0, "BUDGET_UNAVAILABLE_OR_INVALID");
  const held = parsed.ledger.reservations.filter((row) => !["SETTLED", "RELEASED"].includes(row.status)).reduce((sum, row) => sum + row.estimate, 0);
  requireValue(parsed.ledger.spent + held + estimate <= 600 && estimate <= 50, "BUDGET_EXHAUSTED");
  return { authorityId: authority.id, authorityExpiresAt: authority.expiresAt, budgetHash: digest(budgetBytes), spent: parsed.ledger.spent, held, estimate };
}
export function claimCalendar(root, { owner, epoch, now, online, awake, authority, budgetPath, estimate = 1 }) {
  instant(now);
  return transaction(root, (state) => {
    own(state, owner, epoch);
    if (awake !== true || online !== true) return { status: "OFFLINE_OR_ASLEEP", dispatched: 0 };
    const unresolved = state.occurrences.find((row) => row.status === "CLAIMED");
    if (unresolved) return { status: "RECONCILIATION_REQUIRED", occurrence: unresolved.id, dispatched: 0 };
    const occurrence = latestCalendarOccurrence(now);
    if (instant(occurrence.dueAt) < instant(state.createdAt)) return { status: "NOT_DUE", dispatched: 0 };
    const existing = state.occurrences.find((row) => row.id === occurrence.id);
    if (existing) return { status: existing.status, occurrence: existing.id, dispatched: 0 };
    const eligibility = preflight(now, authority, regular(budgetPath), estimate);
    const claim = { token: crypto.randomUUID(), owner, epoch };
    const row = { ...occurrence, status: "CLAIMED", claim, eligibility, claimedAt: now, result: null };
    state.occurrences.push(row);
    return { status: "SIMULATED_DISPATCH", occurrence: row.id, claim, dispatched: 0, acquisition: "PROHIBITED", eligibility };
  });
}
export function completeCalendar(root, { owner, epoch, now, occurrence, claimToken, outcome, repairStateRoot = null }) {
  instant(now);
  return transaction(root, (state) => {
    own(state, owner, epoch);
    const row = state.occurrences.find((item) => item.id === occurrence);
    requireValue(row?.status === "CLAIMED" && row.claim.token === claimToken && row.claim.epoch === epoch && row.claim.owner === owner, "STALE_CALENDAR_CLAIM");
    requireValue(["SIMULATED_COMPLETED", "SIMULATED_FAILED"].includes(outcome), "SIMULATED_RESULT_REQUIRED");
    requireValue(instant(now) >= instant(row.claimedAt) && (outcome === "SIMULATED_FAILED" || instant(now) < instant(row.eligibility.authorityExpiresAt)), "AUTHORITY_EXPIRED_OR_INVALID");
    let snapshot = null;
    if (outcome === "SIMULATED_COMPLETED") {
      const source = fs.realpathSync(repairStateRoot);
      const database = path.join(source, "catalog-control.sqlite");
      requireValue(!fs.existsSync(`${database}-wal`) && !fs.existsSync(`${database}-shm`), "IMMUTABLE_REPAIR_SNAPSHOT_REQUIRED");
      const bytes = regular(database);
      const databaseHash = digest(bytes);
      const archiveDirectory = path.join(root, "completion-snapshots");
      fs.mkdirSync(archiveDirectory, { recursive: true, mode: 0o700 });
      requireValue(fs.realpathSync(archiveDirectory) === archiveDirectory, "UNSAFE_COMPLETION_ARCHIVE");
      const archive = `completion-snapshots/${databaseHash}.sqlite`;
      if (fs.existsSync(path.join(root, archive))) requireValue(digest(regular(path.join(root, archive))) === databaseHash, "COMPLETION_ARCHIVE_CHANGED");
      else durableWrite(path.join(root, archive), bytes);
      const captured = captureTransferSnapshot(source);
      requireValue(captured.databaseHash === databaseHash, "PROJECTION_CHANGED_DURING_READ");
      snapshot = { ...captured, archive };
      selectTransferSnapshot(state, captured, "COMPLETION", occurrence);
    }
    row.status = outcome;
    row.result = { at: now, synthetic: true, snapshot, authoritativeCredit: "NONE" };
    state.heartbeat = { identity: digest(JSON.stringify([state.owner, epoch, row.id, digest(JSON.stringify(row.result))])), occurrence: row.id, at: now, owner, epoch, resultHash: digest(JSON.stringify(row.result)), synthetic: true };
    return { status: outcome, occurrence: row.id, heartbeat: state.heartbeat };
  });
}
export function requireCompletedOccurrence(root, { owner, epoch, occurrence, repairStateRoot }) {
  const state = read(root);
  verifyLocalOwnerClaim(root, state);
  own(state, owner, epoch);
  const row = state.occurrences.find((item) => item.id === occurrence);
  const source = fs.realpathSync(repairStateRoot);
  const database = path.join(source, "catalog-control.sqlite");
  requireValue(row?.status === "SIMULATED_COMPLETED" && row.result?.snapshot?.root === source && !fs.existsSync(`${database}-wal`) && !fs.existsSync(`${database}-shm`), "COMPLETED_OCCURRENCE_SNAPSHOT_REQUIRED");
  regular(database);
  return { occurrence, synthetic: true, completedSnapshotHash: row.result.snapshot.databaseHash, currentSnapshotHash: digest(regular(database)) };
}
export function recordProjectionSelection(root, { owner, epoch, occurrence, repairStateRoot, expectedHash }) {
  return transaction(root, (state) => {
    own(state, owner, epoch);
    const row = state.occurrences.find((item) => item.id === occurrence);
    const source = fs.realpathSync(repairStateRoot);
    requireValue(row?.status === "SIMULATED_COMPLETED" && row.result.snapshot.root === source, "COMPLETED_OCCURRENCE_SNAPSHOT_REQUIRED");
    const snapshot = captureTransferSnapshot(source);
    requireValue(snapshot.databaseHash === expectedHash, "PROJECTION_CHANGED_DURING_READ");
    selectTransferSnapshot(state, snapshot, "POST_COMPLETION_PROJECTION", occurrence);
  });
}
export function calendarStatus(root) { return read(root); }
export function missedRunSimulation({ now, expectedOwner, expectedEpoch, heartbeat = null, independentTick = false }) {
  const occurrence = latestCalendarOccurrence(now);
  requireValue(independentTick === true, "INDEPENDENT_SIMULATED_TICK_REQUIRED");
  const qualifies = heartbeat?.synthetic === true && HASH.test(heartbeat.resultHash) && heartbeat.identity === digest(JSON.stringify([heartbeat.owner, heartbeat.epoch, heartbeat.occurrence, heartbeat.resultHash])) && heartbeat.owner === expectedOwner && heartbeat.epoch === expectedEpoch && heartbeat.occurrence === occurrence.id && instant(heartbeat.at) <= instant(now) && instant(heartbeat.at) >= instant(occurrence.dueAt);
  return { status: qualifies ? "SIMULATED_HEARTBEAT_PRESENT" : "SIMULATED_MISSED_RUN", occurrence: occurrence.id, localAsleepDetection: false, provisioned: false };
}
export function quiesceCalendar(root, { owner, epoch, now }) {
  instant(now);
  return transaction(root, (state) => {
    own(state, owner, epoch);
    requireValue(!state.occurrences.some((row) => row.status === "CLAIMED"), "RECONCILE_CALENDAR_CLAIMS_FIRST");
    const outbox = JSON.parse(regular(path.join(root, "outbox.json")));
    requireValue(outbox.owner === owner && outbox.epoch === epoch && !outbox.messages.some((row) => ["CLAIMED", "UNKNOWN"].includes(row.status)), "RECONCILE_OUTBOX_CLAIMS_FIRST");
    outbox.ownership = "QUIESCED";
    durableWrite(path.join(root, "outbox.json"), JSON.stringify(outbox, null, 2) + "\n");
    state.ownership = "QUIESCED";
    state.audit.push({ at: now, event: "QUIESCED", owner, epoch });
    return { status: "QUIESCED", owner, epoch, distributedFence: false };
  });
}
