// Local-only durable notification state. Transports remain explicit and injected.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { EXECUTION_LOCK, withLock } from "./freshness-state-locks.mjs";

// Defined once, in shared/, because the Worker validates against the same three values.
import { LEGACY_RECIPIENT, RECIPIENT, SENDER } from "../shared/catalogEmailNotice.js";
export { LEGACY_RECIPIENT, RECIPIENT, SENDER };
export const RETRY_MS = Object.freeze([60_000, 300_000, 900_000, 3_600_000, 14_400_000]);
const HASH = /^[a-f0-9]{64}$/;
const TOKEN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/;
const token = (value) => typeof value === "string" && TOKEN.test(value);
const STATES = new Set(["QUEUED", "CLAIMED", "UNKNOWN", "RETRY", "ACCEPTED", "DELIVERED", "BOUNCED", "NEEDS_ATTENTION", "SUPERSEDED"]);
// Which kind of transport has ever driven this outbox. Sealed on the first wake
// and never changed: a row carries `provider.synthetic`, but only if it reached
// a provider at all, so a fixture run that produced nothing but UNKNOWN left no
// trace and the same durable state could later be woken for real. One outbox is
// a fixture outbox or a production outbox, decided once, by what actually ran.
// There is deliberately no reset: a seal that can be cleared proves nothing about
// what drove the rows underneath it. An outbox sealed by mistake is abandoned and
// a new maintenance root is initialized; `status` reports the seal so the mistake
// is visible rather than inferred.
const TRANSPORT_MODES = ["SYNTHETIC", "INJECTED"];
export const digest = (value) => crypto.createHash("sha256").update(value).digest("hex");
export function requireValue(condition, code) { if (!condition) throw new Error(code); }
export function instant(value) {
  requireValue(typeof value === "string" && /^\d{4}-\d\d-\d\dT.*Z$/.test(value) && Number.isFinite(Date.parse(value)), "INVALID_INSTANT");
  return Date.parse(value);
}
function syncDirectory(directory) { const fd = fs.openSync(directory, "r"); try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); } }
function regular(file) { const stat = fs.lstatSync(file); requireValue(stat.isFile() && !stat.isSymbolicLink(), "UNSAFE_STATE_FILE"); }
export function durableWrite(file, bytes) {
  const temporary = `${file}.${crypto.randomUUID()}.pending`;
  const fd = fs.openSync(temporary, "wx", 0o600);
  try { fs.writeFileSync(fd, bytes); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  fs.renameSync(temporary, file); syncDirectory(path.dirname(file));
}
function rootPath(root) {
  requireValue(typeof root === "string" && path.isAbsolute(root), "ABSOLUTE_MAINTENANCE_ROOT_REQUIRED");
  const resolved = fs.realpathSync(root);
  requireValue(resolved === path.resolve(root) && fs.lstatSync(root).isDirectory(), "UNSAFE_MAINTENANCE_ROOT");
  return resolved;
}
function identity(group, revision, recipient, generation) { return digest(JSON.stringify([group, revision, recipient, generation])); }
function validRecipient(value) { return value === LEGACY_RECIPIENT || value === RECIPIENT; }
function readState(root) {
  const file = path.join(root, "outbox.json"); regular(file);
  const state = JSON.parse(fs.readFileSync(file, "utf8"));
  requireValue([1, 2].includes(state.schemaVersion) && state.mode === "LOCAL_ONLY" && token(state.owner) && Number.isSafeInteger(state.epoch) && state.epoch > 0 && Array.isArray(state.messages) && Array.isArray(state.actions) && (state.transportMode === undefined || TRANSPORT_MODES.includes(state.transportMode)), "INVALID_OUTBOX");
  const ids = new Set();
  for (const row of state.messages) {
    requireValue(HASH.test(row.id) && HASH.test(row.revision) && validRecipient(row.recipient) && STATES.has(row.status) && Array.isArray(row.history) && Number.isSafeInteger(row.attempts) && row.attempts >= 0 && !ids.has(row.id), "INVALID_OUTBOX_ROW");
    requireValue(token(row.group) && Number.isSafeInteger(row.generation) && row.generation >= 0 && row.id === identity(row.group, row.revision, row.recipient, row.generation) && Number.isSafeInteger(row.retryOrdinal) && row.retryOrdinal >= 0 && row.retryOrdinal <= RETRY_MS.length && Array.isArray(row.members) && row.members.every(token) && new Set(row.members).size === row.members.length && (row.requestIdentity === undefined || row.requestIdentity === row.id) && (row.unknownSince === undefined || (() => { try { instant(row.unknownSince); return true; } catch { return false; } })()) && (state.schemaVersion === 1 ? row.recipient === LEGACY_RECIPIENT : row.sender === undefined || row.sender === SENDER), "INVALID_OUTBOX_IDENTITY");
    instant(row.nextAt); ids.add(row.id);
  }
  return state;
}
function transaction(root, operation) {
  root = rootPath(root);
  return withLock(root, EXECUTION_LOCK, () => {
    const state = readState(root), calendarFile = path.join(root, "calendar.json");
    if (fs.existsSync(calendarFile)) {
      regular(calendarFile); const calendar = JSON.parse(fs.readFileSync(calendarFile, "utf8")); const stat = fs.statSync(root);
      requireValue(calendar.localClaim?.root === root && calendar.localClaim.host === os.hostname() && calendar.localClaim.device === String(stat.dev) && calendar.localClaim.inode === String(stat.ino), "IMPORTED_OWNER_ROOT_REFUSED");
      requireValue(calendar.ownership === "ACTIVE" && calendar.owner === state.owner && calendar.epoch === state.epoch, "OUTBOX_OWNER_QUIESCED");
    }
    const result = operation(state); durableWrite(path.join(root, "outbox.json"), JSON.stringify(state, null, 2) + "\n"); return result;
  });
}
export function initializeOutbox(root, owner) {
  requireValue(token(owner), "INVALID_OWNER"); root = rootPath(root);
  return withLock(root, EXECUTION_LOCK, () => {
    requireValue(!fs.existsSync(path.join(root, "outbox.json")), "OUTBOX_ALREADY_EXISTS");
    const artifacts = path.join(root, "tasks"); fs.mkdirSync(artifacts, { mode: 0o700 }); syncDirectory(root);
    durableWrite(path.join(root, "outbox.json"), JSON.stringify({ schemaVersion: 2, mode: "LOCAL_ONLY", owner, epoch: 1, messages: [], actions: [] }, null, 2) + "\n");
    return { status: "INITIALIZED", owner, epoch: 1, transport: "UNCONFIGURED" };
  });
}
function own(state, owner, epoch) { requireValue(state.owner === owner && state.epoch === epoch, "STALE_OWNER"); requireValue(!state.ownership || state.ownership === "ACTIVE", "OUTBOX_OWNER_QUIESCED"); }
function artifact(root, revision) {
  requireValue(HASH.test(revision), "INVALID_ARTIFACT_ID"); const directory = path.join(root, "tasks"); requireValue(fs.realpathSync(directory) === directory, "UNSAFE_ARTIFACT_DIRECTORY");
  const file = path.join(directory, `${revision}.txt`); regular(file); const bytes = fs.readFileSync(file, "utf8"); requireValue(digest(bytes) === revision, "ARTIFACT_HASH_MISMATCH"); return bytes;
}
export function outboxStatus(root) { return readState(rootPath(root)); }
export function copyTask(root, id) { const row = outboxStatus(root).messages.find((item) => item.id === id); requireValue(row, "MESSAGE_NOT_FOUND"); return artifact(root, row.revision); }
function history(row, at, event) { row.history.push({ at, event }); }
export function prepareNotificationGroup(root, { owner, epoch, group, sourceIdentity }) {
  requireValue(token(group) && HASH.test(sourceIdentity), "INVALID_NOTIFICATION_GROUP");
  return transaction(root, (state) => {
    own(state, owner, epoch); state.groups ??= []; let entry = state.groups.find((item) => item.id === group);
    if (entry) { requireValue(entry.sourceIdentity === sourceIdentity, "GROUP_SOURCE_CONFLICT"); return structuredClone(entry.baseline); }
    const predecessor = [...(state.completeObservations ?? [])].reverse().find((item) => item.sourceIdentity === sourceIdentity), selected = state.messages.find((item) => item.id === predecessor?.messageId);
    const baseline = selected?.observation?.complete ? { messageId: selected.id, activeMembers: [...selected.observation.activeMembers] } : { messageId: null, activeMembers: [] };
    entry = { id: group, sourceIdentity, baseline, selectedId: null }; state.groups.push(entry); return structuredClone(baseline);
  });
}
export function publishTask(root, { owner, epoch, group, members, text, now, urgent = false, observation = null, provenance = null }) {
  instant(now); requireValue(token(group) && Array.isArray(members) && members.length <= 2000 && members.every(token) && new Set(members).size === members.length, "INVALID_TASK_MEMBERSHIP"); requireValue(typeof text === "string" && text.length > 0 && Buffer.byteLength(text) <= 16 * 1024 * 1024, "INVALID_TASK_TEXT");
  if (observation !== null) requireValue(observation.complete === true && Array.isArray(observation.activeMembers) && observation.activeMembers.every(token) && observation.activeMembers.length <= 2000, "INVALID_OBSERVATION");
  if (provenance !== null) requireValue(provenance.synthetic === true && /^daily:\d{4}-\d\d-\d\d$/.test(provenance.occurrence) && HASH.test(provenance.completedSnapshotHash) && HASH.test(provenance.currentSnapshotHash), "INVALID_PUBLICATION_PROVENANCE");
  const provenanceText = provenance === null ? "" : `Completed snapshot H1: ${provenance.completedSnapshotHash}\nPost-completion projection H2: ${provenance.currentSnapshotHash}\nOccurrence: ${provenance.occurrence} (SIMULATED). H2 is a post-completion projection, not an executed snapshot.\n`, ordered = [...members].sort(), content = `LOCAL ONLY. Transport unverified. No execution authority.\nGroup: ${group}\nMembers: ${ordered.join(", ")}\n\n${provenanceText}${text}`, revision = digest(content);
  return transaction(root, (state) => {
    own(state, owner, epoch); if (state.schemaVersion === 1) state.schemaVersion = 2; const id = identity(group, revision, RECIPIENT, 0), existing = state.messages.find((row) => row.id === id), file = path.join(root, "tasks", `${revision}.txt`);
    requireValue(fs.realpathSync(path.dirname(file)) === path.dirname(file), "UNSAFE_ARTIFACT_DIRECTORY"); if (fs.existsSync(file)) artifact(root, revision); else durableWrite(file, content);
    const retained = state.messages.find((row) => row.group === group && row.revision === revision && row.generation === 0);
    if (!existing && retained) return structuredClone(retained);
    for (const previous of state.messages) if (previous.group === group && previous.id !== id && previous.generation === 0 && ["QUEUED", "RETRY"].includes(previous.status)) { previous.resumeStatus = previous.status; previous.status = "SUPERSEDED"; history(previous, now, "SUPERSEDED_BY_REVISION"); }
    const selection = state.groups?.find((item) => item.id === group); if (selection) selection.selectedId = id;
    if (observation?.complete) { state.completeObservations ??= []; const prior = [...state.completeObservations].reverse().find((item) => item.sourceIdentity === observation.sourceIdentity); if (prior?.messageId !== id) state.completeObservations.push({ sourceIdentity: observation.sourceIdentity, messageId: id }); }
    if (existing) { if (existing.status === "SUPERSEDED") { requireValue(["QUEUED", "RETRY"].includes(existing.resumeStatus) && !existing.provider?.accepted, "UNSAFE_REVISION_REACTIVATION"); existing.status = existing.resumeStatus; history(existing, now, "REVISION_RESELECTED"); } return structuredClone(existing); }
    const row = { id, group, revision, members: ordered, recipient: RECIPIENT, sender: SENDER, generation: 0, urgent, observation, provenance, status: "QUEUED", attempts: 0, retryOrdinal: 0, nextAt: now, claim: null, provider: null, history: [{ at: now, event: "PUBLISHED" }] }; state.messages.push(row); return structuredClone(row);
  });
}
function retry(row, now, retryAfterMs) {
  const delay = RETRY_MS[row.retryOrdinal]; if (delay === undefined) { row.status = "NEEDS_ATTENTION"; history(row, now, "RETRIES_EXHAUSTED"); return; }
  if (retryAfterMs !== undefined && (!Number.isSafeInteger(retryAfterMs) || retryAfterMs < 0 || retryAfterMs > 86_400_000)) { row.status = "NEEDS_ATTENTION"; history(row, now, "INVALID_RETRY_AFTER"); return; }
  const jitter = 1 + Number.parseInt(digest(`${row.id}:${row.attempts}`).slice(0, 8), 16) % Math.floor(delay / 10); row.nextAt = new Date(instant(now) + Math.max(delay + jitter, retryAfterMs ?? 0)).toISOString(); row.retryOrdinal += 1; row.status = "RETRY";
}
function applyResult(row, result, now, reconcile, synthetic) {
  const kind = result?.kind;
  if (row.provider?.accepted && (!["ACCEPTED", "DELIVERED", "BOUNCED"].includes(kind) || result.providerId !== row.provider.id)) { row.status = row.provider.bounced ? "BOUNCED" : row.provider.delivered ? "DELIVERED" : "ACCEPTED"; history(row, now, "RECONCILIATION_CONFLICT_NEEDS_ATTENTION"); return; }
  const known = ["ACCEPTED", "DELIVERED", "BOUNCED", "PERMANENT_AUTH", "PERMANENT_RECIPIENT", "TRANSIENT", "NOT_ACCEPTED"].includes(kind);
  const expired = !known && reconcile && row.unknownSince && instant(now) - instant(row.unknownSince) >= 86_400_000;
  if (["ACCEPTED", "DELIVERED", "BOUNCED"].includes(kind) && typeof result.providerId === "string" && TOKEN.test(result.providerId)) { row.status = kind; row.provider = { id: result.providerId, accepted: true, delivered: row.provider?.delivered === true || kind === "DELIVERED", bounced: row.provider?.bounced === true || kind === "BOUNCED", synthetic }; } else if (kind === "PERMANENT_AUTH" || kind === "PERMANENT_RECIPIENT") row.status = "NEEDS_ATTENTION"; else if (kind === "TRANSIENT" && !reconcile || kind === "NOT_ACCEPTED" && reconcile) retry(row, now, result.retryAfterMs); else { row.status = expired ? "NEEDS_ATTENTION" : "UNKNOWN"; row.unknownSince ??= now; row.ambiguity = true; }
  if (reconcile && kind === "NOT_ACCEPTED" || ["ACCEPTED", "DELIVERED", "BOUNCED"].includes(row.status)) row.ambiguity = false;
  if (row.status !== "UNKNOWN" && !row.ambiguity) delete row.unknownSince;
  history(row, now, expired ? "UNKNOWN_RECONCILIATION_EXPIRED" : known ? `${synthetic ? "SYNTHETIC" : "INJECTED"}_${kind}` : "UNKNOWN_RESULT");
}
export async function wakeOutbox(root, { owner, epoch, now, online, transport = null, reconcileId = null }) {
  instant(now); if (online !== true) return { status: "OFFLINE", attempted: 0 }; if (!transport) return { status: "TRANSPORT_UNCONFIGURED", attempted: 0 };
  requireValue(["SYNTHETIC", "RESEND_INJECTED"].includes(transport.mode) && typeof transport.send === "function" && typeof transport.reconcile === "function", "LIVE_TRANSPORT_PROHIBITED");
  const mode = transport.mode === "SYNTHETIC" ? "SYNTHETIC" : "INJECTED";
  const claimed = transaction(root, (state) => {
    own(state, owner, epoch);
    requireValue(state.transportMode === undefined || state.transportMode === mode, "OUTBOX_TRANSPORT_MODE_CONFLICT");
    state.transportMode = mode; const row = reconcileId ? state.messages.find((item) => item.id === reconcileId) : state.messages.filter((item) => ["QUEUED", "RETRY"].includes(item.status) && instant(item.nextAt) <= instant(now)).sort((a, b) => Number(b.urgent) - Number(a.urgent) || a.nextAt.localeCompare(b.nextAt) || a.id.localeCompare(b.id))[0]; if (!row) return null;
    if (reconcileId) { requireValue(["UNKNOWN", "CLAIMED", "ACCEPTED", "DELIVERED", "BOUNCED"].includes(row.status) || row.status === "NEEDS_ATTENTION" && row.ambiguity === true, "RECONCILIATION_NOT_ALLOWED"); if (row.status === "CLAIMED") { requireValue(Number.isSafeInteger(row.claim?.pid) && row.claim.pid > 0, "CLAIM_OWNER_RECONCILIATION_REQUIRED"); let stopped = false; try { process.kill(row.claim.pid, 0); } catch (error) { stopped = error.code === "ESRCH"; } requireValue(stopped, "CLAIM_OWNER_STILL_ACTIVE"); } }
    const text = artifact(root, row.revision), claim = { token: crypto.randomUUID(), epoch, owner, pid: process.pid, at: now, reconcile: Boolean(reconcileId) }; row.claim = claim; row.requestIdentity = row.id; row.status = "CLAIMED"; if (!reconcileId) row.attempts += 1; history(row, now, reconcileId ? "RECONCILE_CLAIMED" : "SEND_CLAIMED"); return { row: structuredClone(row), text };
  });
  if (!claimed) return { status: "NOT_DUE", attempted: 0 }; let result;
  try { result = await transport[reconcileId ? "reconcile" : "send"]({ idempotencyKey: claimed.row.requestIdentity, recipient: claimed.row.recipient, sender: claimed.row.sender ?? SENDER, text: claimed.text, provider: claimed.row.provider }); } catch { result = { kind: "UNKNOWN" }; }
  return transaction(root, (state) => { own(state, owner, epoch); const row = state.messages.find((item) => item.id === claimed.row.id); requireValue(row?.claim?.token === claimed.row.claim.token && row.claim.epoch === epoch, "STALE_CLAIM"); applyResult(row, result, now, Boolean(reconcileId), transport.mode === "SYNTHETIC"); row.claim = null; return { status: row.status, id: row.id, attempted: reconcileId ? 0 : 1, synthetic: transport.mode === "SYNTHETIC" }; });
}
export function manualResend(root, { owner, epoch, id, actionKey, now, extraCopy = false, confirmed = false }) {
  instant(now); requireValue(token(actionKey), "INVALID_ACTION_KEY");
  return transaction(root, (state) => {
    own(state, owner, epoch); const request = digest(JSON.stringify([id, extraCopy, confirmed])), prior = state.actions.find((action) => action.key === actionKey); if (prior) { requireValue(prior.request === request, "ACTION_KEY_CONFLICT"); return { id: prior.id, deduplicated: true }; }
    const row = state.messages.find((item) => item.id === id); requireValue(row, "MESSAGE_NOT_FOUND"); artifact(root, row.revision); let target = row;
    if (extraCopy) { requireValue(confirmed === true && ["ACCEPTED", "DELIVERED", "BOUNCED"].includes(row.status), "CONFIRMED_ACCEPTED_COPY_REQUIRED"); const generation = Math.max(...state.messages.filter((item) => item.group === row.group && item.revision === row.revision).map((item) => item.generation)) + 1; target = { ...structuredClone(row), id: identity(row.group, row.revision, row.recipient, generation), generation, status: "QUEUED", attempts: 0, retryOrdinal: 0, claim: null, provider: null, requestIdentity: undefined, nextAt: now, history: [{ at: now, event: "CONFIRMED_ADDITIONAL_COPY" }] }; state.messages.push(target); } else { requireValue(["RETRY", "NEEDS_ATTENTION"].includes(row.status) && row.ambiguity !== true, "RETRY_FAILED_ONLY_RECONCILE_UNKNOWN"); row.status = "RETRY"; row.nextAt = new Date(Math.max(instant(now), instant(row.nextAt))).toISOString(); history(row, now, "MANUAL_RETRY_INTENT"); }
    state.actions.push({ key: actionKey, request, id: target.id, at: now }); return { id: target.id, deduplicated: false };
  });
}
