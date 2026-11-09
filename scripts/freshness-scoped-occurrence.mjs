// Local-only durable 09:00 America/New_York occurrence wrapper. It never installs a scheduler.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { supervisedExecutableSelection } from "./option-b-protected-selection.mjs";
import { calendarStatus, latestCalendarOccurrence, verifyLocalOwnerClaim } from "./freshness-calendar-owner.mjs";
import { validateA6PilotAllocation } from "../shared/a6PilotAllocation.js";
import { EXECUTION_LOCK, withLock } from "./freshness-state-locks.mjs";
import { digest, durableWrite, instant, requireValue } from "./freshness-notification-outbox.mjs";

import { scopedClaimAuthorityEvidence, verifyPersistedScopedAuthorityEvidence, verifyScopedAttemptEvidence, verifyScopedAuthorityPairEvidence } from "./freshness-scoped-authority-evidence.mjs";
import { a6PilotScopeNameForRecords } from "../shared/a6PilotScopes.js";

import { validCurrentScopedInventoryBinding, sameScopedInventoryBinding } from "../shared/a6ScopedInventoryBinding.js";

const HASH = /^[a-f0-9]{64}$/;
const TOKEN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/;
const token = (value) => typeof value === "string" && TOKEN.test(value);

function rootPath(root) {
  requireValue(typeof root === "string" && path.isAbsolute(root), "ABSOLUTE_MAINTENANCE_ROOT_REQUIRED");
  const resolved = fs.realpathSync(root);
  requireValue(resolved === path.resolve(root) && fs.lstatSync(root).isDirectory(), "UNSAFE_MAINTENANCE_ROOT");
  return resolved;
}

function occurrence(now) {
  const selected = latestCalendarOccurrence(now);
  requireValue(instant(now) >= instant(selected.dueAt), "SCOPED_OCCURRENCE_NOT_DUE");
  return selected;
}

function hashMembers(members) { return digest(JSON.stringify([...members].sort())); }
function verifyBinding(root, owner, epoch, now, assignment, authority) {
  const calendar = calendarStatus(root);
  verifyLocalOwnerClaim(root, calendar);
  requireValue(calendar.owner === owner && calendar.epoch === epoch && calendar.ownership === "ACTIVE", "STALE_CALENDAR_OWNER");
  requireValue(assignment && HASH.test(assignment.selectionHash) && typeof assignment.stageRoot === "string" && path.isAbsolute(assignment.stageRoot) && Array.isArray(assignment.cohort) && assignment.cohort.every(token) && a6PilotScopeNameForRecords(assignment.cohort) !== null, "SCOPED_ASSIGNMENT_REQUIRED");
  requireValue(authority && token(authority.id) && Number.isSafeInteger(authority.epoch) && authority.epoch > 0 && authority.selectionHash === assignment.selectionHash && authority.cohortHash === hashMembers(assignment.cohort) && instant(authority.validFrom) <= instant(now) && instant(now) < instant(authority.validUntil), "SCOPED_AUTHORITY_REQUIRED");
  const allocation = validateA6PilotAllocation(authority.allocation, { scope: a6PilotScopeNameForRecords(assignment.cohort), selectionHash: assignment.selectionHash, manifestDigest: authority.manifestDigest, runtimeRootHash: authority.runtimeRootHash, appSnapshotCommit: authority.appSnapshotCommit, sourceGroupsHash: authority.sourceGroupsHash, releaseBindingHash: authority.releaseBindingHash, ledgerPath: authority.allocation?.ledgerPath });
  // The accounting that binds this run is `validateA6PilotAllocation` above (group sums,
  // ceiling, ledger-prefix binding). A genesis allocation legitimately records zero pilot
  // starts consumed — the retained ledger has none — so consumption is not required here;
  // what is required is that there is something left to grant.
  requireValue(allocation.globalConsumedStarts + allocation.futurePilotStarts <= allocation.globalCeiling && allocation.futurePilotStarts > 0, "SCOPED_BUDGET_ADMISSION_REQUIRED");
}
const LANES = ["liveness", "capture", "compilation", "delivery"], LANE_STATUS = ["completed", "failed", "unavailable"];
// A refusal thrown by the executor may say which lanes actually completed (an executor
// that ran the child and lost only the compile step is not "liveness failed"); anything
// else is the whole-run refusal shape.
function laneStatuses(code, lanes) {
  // A refusal may narrow which lane failed; it can never present a run that threw as one
  // whose every lane completed — that would let the Worker mark COMPLETED a day the row
  // holds as FAILED.
  if (lanes && typeof lanes === "object" && LANES.every((lane) => LANE_STATUS.includes(lanes[lane])) && Object.keys(lanes).length === 4
    && !(code !== 0 && LANES.every((lane) => lanes[lane] === "completed"))) return lanes;
  const refused = code !== 0;
  return { liveness: refused ? "failed" : "completed", capture: refused ? "unavailable" : "completed", compilation: refused ? "unavailable" : "completed", delivery: "completed" };
}
function reportPayload(claim, assignment, authority, outcomes, code, lanes = null) {
  const status = laneStatuses(code, lanes);
  return { occurrence: claim.occurrence, assignmentIdentity: digest(JSON.stringify([authority.id, authority.epoch, assignment.selectionHash, authority.cohortHash])), authority: { id: authority.id, epoch: authority.epoch, cohortHash: authority.cohortHash }, owner: claim.owner, selectionHash: assignment.selectionHash, cohort: [...assignment.cohort].sort(), denominator: assignment.inventoryBinding ? 341 : 339, ...(assignment.inventoryBinding ? { inventoryBinding: structuredClone(assignment.inventoryBinding) } : {}), outcomes, status: "SCOPED", liveness: { status: status.liveness }, capture: { status: status.capture }, compilation: { status: status.compilation }, delivery: { status: status.delivery } };
}
function refusalOutcomes(assignment, reason) {
  return assignment.cohort.map((recordId) => ({ recordId, status: "debt", reasons: [reason], evidenceHash: digest(JSON.stringify({ recordId, reason })) }));
}
function verifyReportClaim(value, claim, executionEvidence) {
  const capability = value?.reportCapability, actual = capability?.occurrence;
  const expected = { occurrence: claim.occurrence, claimToken: claim.claimToken, owner: claim.owner,
    ownerEpoch: claim.ownerEpoch, selectionHash: claim.selectionHash, authorityEpoch: claim.authority.epoch,
    cohortHash: claim.authority.cohortHash };
  if (claim.authorityEvidence) {
    const evidence = verifyScopedAttemptEvidence(capability?.authorityEvidence, { attemptId: executionEvidence?.attemptId, expected: actual, claim });
    requireValue(JSON.stringify(evidence) === JSON.stringify(executionEvidence)
      && capability.scopedObservation?.attemptId === evidence.attemptId
      && value.provenance?.attemptId === evidence.attemptId, "SCOPED_AUTHORITY_EVIDENCE_MISMATCH");
  }
  // This is association, not signature authentication. The selector/compiler
  // authenticate the exact attempt and signed authority bytes before projection.
  requireValue(capability?.type === "private-scoped-report-projection" && capability.publicationAuthorization === false
    && HASH.test(actual?.authorityHash || "") && Object.entries(expected).every(([key, expectedValue]) => actual?.[key] === expectedValue),
  "SCOPED_REPORT_CLAIM_MISMATCH");
}
function normalizeExecution(value, assignment, claim, executionEvidence) {
  if (claim.authorityEvidence || value?.nativeOutcomes || value?.reportCapability) verifyReportClaim(value, claim, executionEvidence);
  if (value?.nativeOutcomes) {
    requireValue(Number.isSafeInteger(value.code) && Array.isArray(value.nativeOutcomes) && value.nativeOutcomes.length === assignment.cohort.length && new Set(value.nativeOutcomes.map((row) => row?.recordId)).size === assignment.cohort.length && value.nativeOutcomes.every((row) => token(row?.recordId) && typeof row.runtimeBindingPrepared === "boolean" && Array.isArray(row.reasonCodes) && row.reasonCodes.every(token) && (row.runtimeBindingPrepared || row.reasonCodes.length > 0)) && hashMembers(value.nativeOutcomes.map((row) => row.recordId)) === hashMembers(assignment.cohort), "SCOPED_NATIVE_OUTCOME_REQUIRED");
    return { code: value.code, signal: value.signal ?? null, outcomes: value.nativeOutcomes.map((row) => ({ recordId: row.recordId, status: row.runtimeBindingPrepared ? "eligible" : "debt", reasons: [...row.reasonCodes].sort(), evidenceHash: digest(JSON.stringify({ recordId: row.recordId, runtimeBindingPrepared: row.runtimeBindingPrepared, reasonCodes: [...row.reasonCodes].sort() })) })) };
  }
  requireValue(value && Number.isSafeInteger(value.code) && Array.isArray(value.outcomes) && value.outcomes.length === assignment.cohort.length && new Set(value.outcomes.map((row) => row?.recordId)).size === assignment.cohort.length && value.outcomes.every((row) => token(row?.recordId) && ["eligible", "debt"].includes(row.status) && Array.isArray(row.reasons) && row.reasons.every(token) && HASH.test(row.evidenceHash)) && hashMembers(value.outcomes.map((row) => row.recordId)) === hashMembers(assignment.cohort), "SCOPED_EXECUTION_EVIDENCE_REQUIRED");
  return { code: value.code, signal: value.signal ?? null, outcomes: value.outcomes.map((row) => ({ recordId: row.recordId, status: row.status, reasons: [...row.reasons].sort(), evidenceHash: row.evidenceHash })) };
}

function read(root) {
  const file = path.join(rootPath(root), "scoped-occurrences.json");
  const state = JSON.parse(fs.readFileSync(file, "utf8"));
  requireValue(state.schemaVersion === 1 && state.mode === "LOCAL_ONLY" && token(state.owner) && Number.isSafeInteger(state.epoch) && state.epoch > 0 && Array.isArray(state.rows), "INVALID_SCOPED_OCCURRENCE_STATE");
  const ids = new Set();
  for (const row of state.rows) {
    requireValue(/^daily:\d{4}-\d\d-\d\d$/.test(row.id) && !ids.has(row.id) && ["CLAIMED", "COMPLETED", "FAILED", "REPORT_PENDING", "REPORT_CONFLICT"].includes(row.status) && HASH.test(row.selectionHash) && Array.isArray(row.cohort) && row.cohort.every(token) && a6PilotScopeNameForRecords(row.cohort) !== null, "INVALID_SCOPED_OCCURRENCE_ROW");
    if (row.inventoryBinding) {
      requireValue(validCurrentScopedInventoryBinding(row.inventoryBinding, { ...row.inventoryBinding,
        cohort: row.cohort, selectionHash: row.selectionHash, authorityId: row.authority.id,
        authorityEpoch: row.authority.epoch, manifestDigest: row.authority.manifestDigest,
        appSnapshotCommit: row.authority.appSnapshotCommit, cohortHash: row.authority.cohortHash, authorityHash: row.admissionAuthorityHash })
        && row.claimEvidence && row.claimEvidence.admissionCanonicalHash === row.inventoryBinding.authorityHash
        && row.claimEvidence.executionCanonicalHash === row.inventoryBinding.authorityHash
        && (!row.report || row.report.payload.denominator === 341
          && sameScopedInventoryBinding(row.report.payload.inventoryBinding, row.inventoryBinding)),
      "SCOPED_INVENTORY_BINDING_REQUIRED");
    } else requireValue(!row.report || row.report.payload.denominator === 339
      && row.report.payload.inventoryBinding === undefined, "SCOPED_INVENTORY_BINDING_REQUIRED");
    verifyPersistedScopedAuthorityEvidence(row);
    ids.add(row.id);
  }
  return state;
}

function transact(root, operation) {
  root = rootPath(root);
  return withLock(root, EXECUTION_LOCK, () => {
    const state = read(root);
    const result = operation(state);
    durableWrite(path.join(root, "scoped-occurrences.json"), JSON.stringify(state, null, 2) + "\n");
    return result;
  });
}

export function initializeScopedOccurrenceState(root, { owner, now }) {
  instant(now);
  requireValue(token(owner), "INVALID_SCOPED_OWNER");
  root = rootPath(root);
  return withLock(root, EXECUTION_LOCK, () => {
    const file = path.join(root, "scoped-occurrences.json");
    requireValue(!fs.existsSync(file), "SCOPED_OCCURRENCE_ALREADY_EXISTS");
    const state = { schemaVersion: 1, mode: "LOCAL_ONLY", owner, epoch: 1, rows: [] };
    durableWrite(file, JSON.stringify(state, null, 2) + "\n");
    return state;
  });
}

export function scopedOccurrenceStatus(root) { return read(root); }

export async function reconcileScopedOccurrence({ root, owner, epoch, now, occurrence, report, status }) {
  instant(now);
  requireValue(/^daily:\d{4}-\d\d-\d\d$/.test(occurrence) && typeof report === "function" && typeof status === "function", "SCOPED_REPORT_RECONCILIATION_REQUIRED");
  const pending = transact(root, (state) => {
    requireValue(state.owner === owner && state.epoch === epoch, "STALE_SCOPED_OWNER");
    const row = state.rows.find((item) => item.id === occurrence);
    requireValue(["CLAIMED", "REPORT_PENDING"].includes(row?.status) && row.report?.digest === digest(JSON.stringify(row.report.payload)), "SCOPED_REPORT_RECONCILIATION_REQUIRED");
    return structuredClone(row);
  });
  let remote;
  try { remote = await status({ occurrence, assignmentIdentity: pending.assignmentIdentity }); } catch { remote = null; }
  const storedRemote = remote?.report?.payload_json ?? remote?.payload ?? null;
  const remotePayload = typeof storedRemote === "string" ? (() => { try { return JSON.parse(storedRemote); } catch { return "INVALID_REMOTE_PAYLOAD"; } })() : storedRemote;
  const remoteAccepted = remotePayload !== null && (remote?.accepted === true || ["COMPLETED", "INCOMPLETE"].includes(remote?.report?.status));
  const remoteAbsent = remote !== null && remote !== undefined && (remote.report === null || remote.payload === null && remote.accepted === false);
  if (remotePayload !== null && digest(JSON.stringify(remotePayload)) !== pending.report.digest) {
    return transact(root, (state) => {
      requireValue(state.owner === owner && state.epoch === epoch, "STALE_SCOPED_OWNER");
      const row = state.rows.find((item) => item.id === occurrence);
      requireValue(["CLAIMED", "REPORT_PENDING"].includes(row?.status) && row.report?.digest === pending.report.digest, "STALE_SCOPED_REPORT_RECONCILIATION");
      row.status = "REPORT_CONFLICT"; row.report.conflict = true;
      return { status: row.status, occurrence, dispatched: 0 };
    });
  }
  let accepted = remoteAccepted;
  if (!accepted && remoteAbsent) { try { await report(pending.report.payload); accepted = true; } catch { accepted = false; } }
  return transact(root, (state) => {
    requireValue(state.owner === owner && state.epoch === epoch, "STALE_SCOPED_OWNER");
    const row = state.rows.find((item) => item.id === occurrence);
    requireValue(["CLAIMED", "REPORT_PENDING"].includes(row?.status) && row.report?.digest === pending.report.digest, "STALE_SCOPED_REPORT_RECONCILIATION");
    if (accepted) {
      row.status = row.result?.code === 0 ? "COMPLETED" : "FAILED";
      row.report.accepted = true;
      if (row.result) row.result.reported = true;
      delete row.claimToken;
    }
    return { status: row.status, occurrence, dispatched: 0, reconciled: accepted };
  });
}

export async function runScopedOccurrence({ root, owner, epoch, now, assignment, authority, execute = supervisedExecutableSelection, report = null, completedAt = now, admissionAuthorityHash = null, authorityEvidence = null }) {
  instant(now);
  instant(completedAt);
  requireValue(typeof execute === "function" && typeof report === "function", "SCOPED_EXECUTOR_REQUIRED");
  verifyBinding(root, owner, epoch, now, assignment, authority);
  const pair = authorityEvidence === null ? null : verifyScopedAuthorityPairEvidence(authorityEvidence, admissionAuthorityHash);
  requireValue(admissionAuthorityHash === null || HASH.test(admissionAuthorityHash), "SCOPED_AUTHORITY_EVIDENCE_MISMATCH");
  if (assignment.inventoryBinding !== undefined) requireValue(
    validCurrentScopedInventoryBinding(assignment.inventoryBinding, { ...authority, cohort: assignment.cohort,
      authorityId: authority.id, authorityEpoch: authority.epoch, authorityHash: admissionAuthorityHash })
      && pair && pair.admissionCanonicalHash === admissionAuthorityHash && pair.executionCanonicalHash === admissionAuthorityHash,
    "SCOPED_INVENTORY_BINDING_REQUIRED");
  if (assignment.inventoryBinding) assignment = { ...assignment, cohort: [...assignment.cohort],
    inventoryBinding: structuredClone(assignment.inventoryBinding) };
  const claim = transact(root, (state) => {
    requireValue(state.owner === owner && state.epoch === epoch, "STALE_SCOPED_OWNER");
    const unresolved = state.rows.find((row) => row.status === "CLAIMED");
    if (unresolved) return { status: "RECONCILIATION_REQUIRED", occurrence: unresolved.id, dispatched: 0 };
    const selected = occurrence(now);
    const existing = state.rows.find((row) => row.id === selected.id);
    if (existing) return { status: existing.status, occurrence: existing.id, dispatched: 0 };
    // `claimPid` is what interrupted-claim recovery checks: a claim whose process is gone
    // can never finish, and is the one CLAIMED row that reconciliation cannot resolve.
    const row = { ...selected, status: "CLAIMED", owner, epoch, attempt: 1, selectionHash: assignment.selectionHash, cohort: [...assignment.cohort].sort(), authority: { id: authority.id, epoch: authority.epoch, cohortHash: authority.cohortHash }, assignmentIdentity: digest(JSON.stringify([authority.id, authority.epoch, assignment.selectionHash, authority.cohortHash])), claimToken: crypto.randomUUID(), claimedAt: now, claimPid: process.pid };
    if (assignment.inventoryBinding) {
      row.inventoryBinding = structuredClone(assignment.inventoryBinding);
      row.authority.manifestDigest = authority.manifestDigest;
      row.authority.appSnapshotCommit = authority.appSnapshotCommit;
    }
    if (admissionAuthorityHash !== null) row.admissionAuthorityHash = admissionAuthorityHash;
    if (pair) {
      row.claimEvidence = scopedClaimAuthorityEvidence({ occurrence: row.id, claimToken: row.claimToken, owner,
        ownerEpoch: epoch, selectionHash: row.selectionHash, authority, admissionAuthorityHash, authorityEvidence: pair });
      row.executionEvidence = null;
    }
    state.rows.push(row);
    return { status: "CLAIMED", occurrence: row.id, claimToken: row.claimToken, owner: row.owner, dispatched: 1 };
  });
  if (claim.status !== "CLAIMED") return claim;
  const executionClaim = Object.freeze({ ...claim, ownerEpoch: epoch, selectionHash: assignment.selectionHash, authority: Object.freeze(structuredClone(authority)),
    admissionAuthorityHash, ...(pair ? { authorityEvidence: pair } : {}) });
  let executionEvidence = null;
  const retainExecution = execution => {
    if (!pair) return;
    requireValue(executionEvidence === null, "SCOPED_AUTHORITY_EVIDENCE_MISMATCH");
    const evidence = verifyScopedAttemptEvidence(execution?.authorityEvidence, { attemptId: execution?.attemptId, expected: execution?.expected, claim: executionClaim });
    transact(root, state => {
      const row = state.rows.find(item => item.id === claim.occurrence);
      requireValue(state.owner === owner && state.epoch === epoch && row?.status === "CLAIMED"
        && row.claimToken === claim.claimToken && row.executionEvidence === null, "STALE_SCOPED_CLAIM");
      row.executionEvidence = evidence;
    });
    executionEvidence = evidence;
  };
  let result;
  try { result = normalizeExecution(await execute(assignment.stageRoot, executionClaim, retainExecution), assignment, executionClaim, executionEvidence); } catch (error) { const reason = token(error?.message) ? error.message : "SCOPED_EXECUTOR_ERROR"; result = { code: 78, signal: reason, outcomes: refusalOutcomes(assignment, reason), lanes: laneStatuses(78, error?.lanes) }; }
  const payload = reportPayload(claim, assignment, authority, result.outcomes, result.code, result.lanes ?? null);
  if (payload) transact(root, (state) => {
    requireValue(state.owner === owner && state.epoch === epoch, "STALE_SCOPED_OWNER");
    const row = state.rows.find((item) => item.id === claim.occurrence);
    requireValue(row?.status === "CLAIMED" && row.claimToken === claim.claimToken, "STALE_SCOPED_CLAIM");
    if (pair) payload.authorityEvidence = structuredClone(row.executionEvidence ?? { ...row.claimEvidence, attemptId: null });
    row.report = { payload, digest: digest(JSON.stringify(payload)), accepted: false };
    row.result = { code: result.code, signal: result.signal ?? null, reported: false, resultHash: digest(JSON.stringify(result)) };
    row.completedAt = completedAt;
  });
  let reported = false;
  if (payload) { try { await report(payload); reported = true; } catch { reported = false; } }
  return transact(root, (state) => {
    requireValue(state.owner === owner && state.epoch === epoch, "STALE_SCOPED_OWNER");
    const row = state.rows.find((item) => item.id === claim.occurrence);
    requireValue(row?.status === "CLAIMED" && row.claimToken === claim.claimToken, "STALE_SCOPED_CLAIM");
    row.status = result?.code === 0 && reported ? "COMPLETED" : payload && !reported ? "REPORT_PENDING" : "FAILED";
    row.completedAt = completedAt;
    if (row.report) row.report.accepted = reported;
    row.result = { code: Number.isSafeInteger(result?.code) ? result.code : 78, signal: result?.signal ?? null, reported, resultHash: digest(JSON.stringify(result ?? null)) };
    delete row.claimToken;
    return { status: row.status, occurrence: row.id, dispatched: 1, result: structuredClone(row.result) };
  });
}

function processAlive(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (error) { return error?.code === "EPERM"; }
}
// A claim whose process died before it persisted a report is the one row neither the
// run (RECONCILIATION_REQUIRED) nor reconciliation (no report digest) can move. It is
// closed here as an interrupted attempt — never re-executed, because the child may
// already have spent starts the ledger keeps — and reported to the Worker as a refusal
// so the day is INCOMPLETE rather than silently MISSING. Refused while the claiming
// process is still alive: a live claim is a running occurrence, not an interrupted one.
export async function recoverInterruptedScopedOccurrence({ root, owner, epoch, now, occurrence, report, isAlive = processAlive }) {
  instant(now);
  requireValue(/^daily:\d{4}-\d\d-\d\d$/.test(occurrence) && typeof report === "function" && typeof isAlive === "function", "SCOPED_INTERRUPTED_RECOVERY_REQUIRED");
  const pending = transact(root, (state) => {
    requireValue(state.owner === owner && state.epoch === epoch, "STALE_SCOPED_OWNER");
    const row = state.rows.find((item) => item.id === occurrence);
    requireValue(row?.status === "CLAIMED" && !row.report && token(row.claimToken), "SCOPED_INTERRUPTED_RECOVERY_REQUIRED");
    if (isAlive(row.claimPid)) return { status: "CLAIMED", occurrence, live: true, dispatched: 0 };
    const claim = { occurrence: row.id, claimToken: row.claimToken, owner: row.owner, ownerEpoch: row.epoch };
    const assignment = { selectionHash: row.selectionHash, cohort: row.cohort, ...(row.inventoryBinding ? { inventoryBinding: row.inventoryBinding } : {}) };
    const reason = "SCOPED_EXECUTION_INTERRUPTED";
    const result = { code: 78, signal: reason, outcomes: refusalOutcomes(assignment, reason) };
    const payload = reportPayload(claim, assignment, row.authority, result.outcomes, result.code);
    if (row.claimEvidence) payload.authorityEvidence = structuredClone(row.executionEvidence ?? { ...row.claimEvidence, attemptId: null });
    row.report = { payload, digest: digest(JSON.stringify(payload)), accepted: false };
    row.result = { code: 78, signal: reason, reported: false, interrupted: true, resultHash: digest(JSON.stringify(result)) };
    row.completedAt = now;
    return { status: "INTERRUPTED", occurrence, live: false, payload: structuredClone(payload), digest: row.report.digest };
  });
  if (pending.live) return pending;
  let reported = false;
  try { await report(pending.payload); reported = true; } catch { reported = false; }
  return transact(root, (state) => {
    requireValue(state.owner === owner && state.epoch === epoch, "STALE_SCOPED_OWNER");
    const row = state.rows.find((item) => item.id === occurrence);
    requireValue(row?.status === "CLAIMED" && row.report?.digest === pending.digest, "STALE_SCOPED_CLAIM");
    row.status = reported ? "FAILED" : "REPORT_PENDING";
    row.report.accepted = reported;
    row.result.reported = reported;
    delete row.claimToken;
    return { status: row.status, occurrence, live: false, interrupted: true, dispatched: 0, result: structuredClone(row.result) };
  });
}
