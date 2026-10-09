// Same-host PREP transfer verification. Copied offline hosts are not globally fenced.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { EXECUTION_LOCK, withLock } from "./freshness-state-locks.mjs";
import { calendarStatus, localOwnerClaim, verifyLocalOwnerClaim } from "./freshness-calendar-owner.mjs";
import { digest, durableWrite, requireValue } from "./freshness-notification-outbox.mjs";

function inventory(root, prefix = "") {
  const entries = [];
  for (const name of fs.readdirSync(path.join(root, prefix)).sort()) {
    if (!prefix && name === EXECUTION_LOCK) continue;
    requireValue(!/credential|secret|private.key|\.pending$/i.test(name), "TRANSFER_CONTAINS_PROHIBITED_OR_UNFINISHED_FILE");
    const relative = prefix ? `${prefix}/${name}` : name;
    const file = path.join(root, relative);
    const stat = fs.lstatSync(file);
    requireValue(!stat.isSymbolicLink(), "TRANSFER_SYMLINK_REFUSED");
    if (stat.isDirectory()) entries.push({ path: relative, directory: true }, ...inventory(root, relative));
    else {
      requireValue(stat.isFile(), "TRANSFER_SPECIAL_FILE_REFUSED");
      entries.push({ path: relative, sha256: digest(fs.readFileSync(file)), bytes: stat.size });
    }
  }
  return entries;
}
function confinedRoot(value) {
  const workspace = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  requireValue(typeof value === "string" && path.isAbsolute(value) && path.resolve(value) === fs.realpathSync(value) && fs.lstatSync(value).isDirectory(), "CANONICAL_TRANSFER_ROOT_REQUIRED");
  const relative = path.relative(workspace, value);
  requireValue(relative && !relative.startsWith("..") && !path.isAbsolute(relative), "TRANSFER_OUTSIDE_WORKSPACE");
  return value;
}
function validateClosure(root, state, outbox, entries) {
  const byPath = new Map(entries.map((entry) => [entry.path, entry]));
  for (const name of ["config", "evidence", "ledger", "tasks"]) requireValue(byPath.get(name)?.directory === true, "TRANSFER_COMPONENT_TYPE_INVALID");
  for (const name of ["calendar.json", "outbox.json", "ledger/budget.json"]) requireValue(typeof byPath.get(name)?.sha256 === "string", "TRANSFER_COMPONENT_TYPE_INVALID");
  for (const row of outbox.messages) requireValue(byPath.get(`tasks/${row.revision}.txt`)?.sha256 === row.revision, "TRANSFER_TASK_CLOSURE_INVALID");
  const expectedCurrent = new Map();
  for (const row of state.occurrences) {
    const snapshot = row.result?.snapshot;
    if (!snapshot) continue;
    requireValue(snapshot.archive === `completion-snapshots/${snapshot.databaseHash}.sqlite` && byPath.get(snapshot.archive)?.sha256 === snapshot.databaseHash, "TRANSFER_COMPLETION_CLOSURE_INVALID");
    const relative = path.relative(root, snapshot.root);
    requireValue(relative && !relative.startsWith("..") && !path.isAbsolute(relative) && byPath.get(relative)?.directory === true, "EVIDENCE_PATH_NOT_PORTABLE");
    requireValue(Array.isArray(snapshot.evidence), "TRANSFER_EVIDENCE_CLOSURE_INVALID");
    for (const reference of snapshot.evidence) requireValue(byPath.get(`${relative}/${reference.path}`)?.sha256 === reference.sha256, "TRANSFER_EVIDENCE_CLOSURE_INVALID");

  }
  for (const row of outbox.messages) {
    if (!row.provenance) continue;
    const occurrence = state.occurrences.find((item) => item.id === row.provenance.occurrence);
    requireValue(occurrence?.result?.snapshot?.databaseHash === row.provenance.completedSnapshotHash, "TRANSFER_PROVENANCE_CLOSURE_INVALID");

  }
  const selections = state.transferSnapshots ?? [];
  for (const [index, selection] of selections.entries()) {
    const { snapshot, occurrence, origin, sequence } = selection;
    const completed = state.occurrences.find((row) => row.id === occurrence)?.result?.snapshot;
    requireValue(sequence === index + 1 && completed?.root === snapshot?.root && ["COMPLETION", "POST_COMPLETION_PROJECTION"].includes(origin), "TRANSFER_SELECTION_INVALID");
    if (origin === "COMPLETION") requireValue(snapshot.databaseHash === completed.databaseHash, "TRANSFER_SELECTION_INVALID");
    const relative = path.relative(root, snapshot.root);
    requireValue(relative && !relative.startsWith("..") && !path.isAbsolute(relative) && Array.isArray(snapshot.evidence), "TRANSFER_SELECTION_INVALID");
    for (const reference of snapshot.evidence) requireValue(byPath.get(`${relative}/${reference.path}`)?.sha256 === reference.sha256, "TRANSFER_EVIDENCE_CLOSURE_INVALID");
    expectedCurrent.set(relative, snapshot.databaseHash);
  }
  for (const row of state.occurrences) if (row.result?.snapshot) requireValue(expectedCurrent.has(path.relative(root, row.result.snapshot.root)), "TRANSFER_SELECTION_REQUIRED");
  for (const [relative, hash] of expectedCurrent) requireValue(byPath.get(`${relative}/catalog-control.sqlite`)?.sha256 === hash && !byPath.has(`${relative}/catalog-control.sqlite-wal`) && !byPath.has(`${relative}/catalog-control.sqlite-shm`), "TRANSFER_CURRENT_SNAPSHOT_INVALID");
}
export function migrateMaintenance({ source, destination, owner, epoch, newOwner, verifiedLocalQuiescence = false }) {
  requireValue(verifiedLocalQuiescence === true, "VERIFIED_QUIESCENCE_REQUIRED_NO_DISTRIBUTED_FENCE");
  requireValue(typeof newOwner === "string" && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/.test(newOwner) && newOwner !== owner, "NEW_OWNER_REQUIRED");
  source = confinedRoot(source);
  destination = confinedRoot(destination);
  requireValue(source !== destination && !destination.startsWith(`${source}${path.sep}`) && !source.startsWith(`${destination}${path.sep}`), "DISJOINT_TRANSFER_ROOTS_REQUIRED");
  return withLock(source, EXECUTION_LOCK, () => withLock(destination, EXECUTION_LOCK, () => {
    const state = calendarStatus(source);
    verifyLocalOwnerClaim(source, state);
    requireValue(state.owner === owner && state.epoch === epoch && state.ownership === "QUIESCED", "SOURCE_NOT_QUIESCED");
    requireValue(!state.occurrences.some((row) => row.status === "CLAIMED"), "UNRESOLVED_CALENDAR_TRANSFER");
    const outbox = JSON.parse(fs.readFileSync(path.join(source, "outbox.json"), "utf8"));
    requireValue(outbox.owner === owner && outbox.epoch === epoch && outbox.ownership === "QUIESCED" && !outbox.messages.some((row) => ["CLAIMED", "UNKNOWN"].includes(row.status)), "UNRESOLVED_OUTBOX_TRANSFER");
    const sourceInventory = inventory(source);
    validateClosure(source, state, outbox, sourceInventory);
    requireValue(JSON.stringify(sourceInventory) === JSON.stringify(inventory(destination)), "TRANSFER_INCOMPLETE_OR_CHANGED");
    const transferHash = digest(JSON.stringify(sourceInventory));
    const next = structuredClone(state);
    next.localClaim = localOwnerClaim(destination);
    next.owner = newOwner;
    next.epoch += 1;
    next.ownership = "ACTIVE";
    next.heartbeat = null;
    next.migration = { source, destination, transferHash, priorOwner: owner, priorEpoch: epoch, credentials: "SEPARATE_NOT_TRANSFERRED", distributedFence: false };
    // Only root-relative evidence paths may be rebound. External paths need a
    // separately verified complete transfer, not blind string substitution.
    const reboundSources = new Map();
    for (const row of next.occurrences) {
      const snapshot = row.result?.snapshot;
      if (!snapshot) continue;
      const relative = path.relative(source, snapshot.root);
      requireValue(relative && !relative.startsWith("..") && !path.isAbsolute(relative), "EVIDENCE_PATH_NOT_PORTABLE");
      reboundSources.set(digest(snapshot.root), digest(path.join(destination, relative)));
      snapshot.root = path.join(destination, relative);
    }
    for (const selection of next.transferSnapshots ?? []) selection.snapshot.root = path.join(destination, path.relative(source, selection.snapshot.root));
    for (const group of [...(outbox.groups ?? []), ...(outbox.completeObservations ?? [])]) {
      requireValue(reboundSources.has(group.sourceIdentity), "GROUP_EVIDENCE_PATH_NOT_PORTABLE");
      group.sourceIdentity = reboundSources.get(group.sourceIdentity);
    }
    for (const message of outbox.messages) {
      if (message.observation?.sourceIdentity) {
        requireValue(reboundSources.has(message.observation.sourceIdentity), "OBSERVATION_EVIDENCE_PATH_NOT_PORTABLE");
        message.observation.sourceIdentity = reboundSources.get(message.observation.sourceIdentity);
      }
    }
    // Disable the observed old owner durably BEFORE publishing new ownership.
    // A crash here leaves both hosts quiescent; recovery never auto-reclaims it.
    requireValue(JSON.stringify(sourceInventory) === JSON.stringify(inventory(source)) && JSON.stringify(sourceInventory) === JSON.stringify(inventory(destination)), "TRANSFER_CHANGED_DURING_VALIDATION");
    state.ownership = "TRANSFERRED";
    state.migration = { destination, transferHash, newOwner, newEpoch: next.epoch, distributedFence: false };
    durableWrite(path.join(source, "calendar.json"), JSON.stringify(state, null, 2) + "\n");
    outbox.owner = newOwner;
    outbox.epoch = next.epoch;
    outbox.ownership = "ACTIVE";
    durableWrite(path.join(destination, "outbox.json"), JSON.stringify(outbox, null, 2) + "\n");
    durableWrite(path.join(destination, "calendar.json"), JSON.stringify(next, null, 2) + "\n");
    return { status: "SIMULATED_TRANSFER_COMPLETE", owner: newOwner, epoch: next.epoch, transferHash, credentials: "SEPARATE_NOT_TRANSFERRED", distributedFence: false, ledgerRewritten: false };
  }));
}
