// Content-addressed rewards-evidence history (S3h, H-a).
//
// A reconciled generation no longer embeds its parent's bytes (which embedded their parent, and so
// on): it names its parent by sha256 and byte length (`predecessorReference`). Earlier generations
// live in a content-addressed store, and a reference is accepted only if the bytes it resolves to
// hash to it, at its length. Nothing read from the store is trusted on its own.
//
// Store layout (S-1, entry-level sharing):
// - `<store>/<sha256>.json` names one generation. It holds either the generation's exact bytes, or a
//   manifest: `{ "$rewardsEvidenceHistoryManifest": 1, byteLength, serialization: "json-2-space-lf",
//   body }`, where each large array of `body` is `{ "$entries": [sha256...] }`;
// - `<store>/entries/<sha256>.json` holds one entry's exact `JSON.stringify(entry)` bytes, once for
//   every generation that carries it.
// A manifest is only ever written when it has been reconstructed to the exact bytes first; otherwise
// the whole bytes are stored. Losslessness never depends on the manifest. A manifest and an entry are
// each accepted only in the one serialization a writer produces, so a store file is either exactly
// what was published or refused.
//
// The production store is repository-tracked (`catalog/evidence/history/`, beside the canonical
// file), so once committed it survives restarts, cleanup and a move to another host; it never depends
// on a temporary worktree or an unreachable git object. Until commit its new files are untracked:
// `rewardsEvidenceHistoryCommitErrors` proves the exact referenced bytes are committed at HEAD, and
// `recoverRewardsEvidenceHistory` restores a lost file from committed bytes (verified by hash).
//
// Generations written before S3h embed their parent (`predecessorEnvelope`); they stay readable,
// losslessly, and `importRewardsEvidenceHistory` makes every embedded ancestor addressable.

import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const REWARDS_EVIDENCE_HISTORY_RELATIVE_PATH = "catalog/evidence/history";
export const DEFAULT_REWARDS_EVIDENCE_HISTORY_STORE = path.join(ROOT, REWARDS_EVIDENCE_HISTORY_RELATIVE_PATH);
export const PREDECESSOR_REFERENCE_SCHEMA = 2;
// A resource guard, not a lifetime or a performance promise: about 270 years of daily generations.
export const MAX_REWARDS_EVIDENCE_HISTORY_GENERATIONS = 100_000;
const MANIFEST_MARKER = "$rewardsEvidenceHistoryManifest";
const SERIALIZATION = "json-2-space-lf";
// The arrays that carry observations; each entry is stored once however many generations carry it.
const SHARED_ARRAY_FIELDS = Object.freeze(["observations", "retainedHistory", "policyDebt", "acquisitionAttempts",
  "retainedResolutions", "dispositions", "catalogDebt", "retainedCatalogDebt"]);
const HEX64 = /^[a-f0-9]{64}$/u;
const ENTRIES = "entries";

const sha256 = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
const asBuffer = (value) => (Buffer.isBuffer(value) ? value : Buffer.from(value));
const serialize = (value) => Buffer.from(JSON.stringify(value, null, 2) + "\n", "utf8");

/** The history store that belongs beside a repository (or packaged) root's canonical file. */
export function rewardsEvidenceHistoryStoreFor(root) {
  return path.join(path.resolve(root), REWARDS_EVIDENCE_HISTORY_RELATIVE_PATH);
}

/** The reference a child records for its parent's exact bytes. */
export function predecessorReferenceFor(parentBytes) {
  const bytes = asBuffer(parentBytes);
  return { schemaVersion: PREDECESSOR_REFERENCE_SCHEMA, parentArtifactHash: sha256(bytes), parentByteLength: bytes.length };
}

function fsyncDirectory(directory) {
  const descriptor = fs.openSync(directory, "r");
  try { fs.fsyncSync(descriptor); } finally { fs.closeSync(descriptor); }
}

function readIfPresent(file) {
  try { return fs.readFileSync(file); } catch (error) { if (error?.code === "ENOENT") return null; throw error; }
}

/**
 * Publish `bytes` as `directory/name` atomically: a temporary file (gitignored `.tmp-*`) is written
 * and fsynced, renamed over the name, and read back and compared. The directory is fsynced here
 * unless the caller fsyncs it once after a batch (`syncDirectory: false`).
 */
function publishFile(directory, name, bytes, { syncDirectory = true } = {}) {
  if (!fs.existsSync(directory)) {
    fs.mkdirSync(directory, { recursive: true });
    fsyncDirectory(path.dirname(directory));
  }
  const target = path.join(directory, name);
  const temporary = path.join(directory, ".tmp-" + process.pid + "-" + crypto.randomUUID());
  const descriptor = fs.openSync(temporary, "wx", 0o644);
  try {
    fs.writeFileSync(descriptor, bytes);
    fs.fsyncSync(descriptor);
  } finally {
    fs.closeSync(descriptor);
  }
  fs.renameSync(temporary, target);
  if (syncDirectory) fsyncDirectory(directory);
  if (!bytes.equals(fs.readFileSync(target))) {
    throw Object.assign(new Error("REWARDS_EVIDENCE_HISTORY_PUBLISH_UNVERIFIED: " + name), { code: "REWARDS_EVIDENCE_HISTORY_PUBLISH_UNVERIFIED" });
  }
}

/**
 * Entries' exact bytes, each published once (a present file in its one serialization under its hash
 * is kept as it is); the entries directory is fsynced once, after the batch and before any manifest
 * that names them is published. Returns the number created.
 */
function putEntries(storePath, entryBytesList) {
  const directory = path.join(storePath, ENTRIES);
  let created = 0;
  for (const bytes of entryBytesList) {
    const hash = sha256(bytes);
    const existing = readIfPresent(path.join(directory, hash + ".json"));
    if (existing && existing.equals(bytes)) continue;
    publishFile(directory, hash + ".json", bytes, { syncDirectory: false });
    created += 1;
  }
  if (created > 0) fsyncDirectory(directory);
  return created;
}

/** The manifest and entry bytes for a generation, or null when its bytes cannot be reproduced from them. */
function manifestFor(bytes) {
  let value;
  try { value = JSON.parse(bytes.toString("utf8")); } catch { return null; }
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.hasOwn(value, MANIFEST_MARKER)) return null;
  const entries = new Map();
  const body = {};
  for (const [key, field] of Object.entries(value)) {
    if (!SHARED_ARRAY_FIELDS.includes(key) || !Array.isArray(field)) {
      body[key] = field;
      continue;
    }
    body[key] = { $entries: field.map((entry) => {
      const entryBytes = Buffer.from(JSON.stringify(entry), "utf8");
      const hash = sha256(entryBytes);
      entries.set(hash, entryBytes);
      return hash;
    }) };
  }
  const manifest = { [MANIFEST_MARKER]: 1, byteLength: bytes.length, serialization: SERIALIZATION, body };
  // Reconstructed exactly as a reader will, before anything is published.
  const reconstructed = reconstruct(manifest, (hash) => entries.get(hash) || null);
  if (!reconstructed.bytes || !reconstructed.bytes.equals(bytes)) return null;
  return { manifestBytes: Buffer.from(JSON.stringify(manifest) + "\n", "utf8"), entries };
}

/**
 * A generation's bytes from its manifest; `entryBytes(hash)` returns an entry's verified bytes or
 * null. Returns { bytes, entryHashes } or { missingEntry } or { invalid: true }.
 */
function reconstruct(manifest, entryBytes) {
  if (!manifest || manifest[MANIFEST_MARKER] !== 1 || manifest.serialization !== SERIALIZATION
    || !Number.isSafeInteger(manifest.byteLength) || !manifest.body || typeof manifest.body !== "object"
    || Array.isArray(manifest.body) || Object.keys(manifest).join(",") !== MANIFEST_MARKER + ",byteLength,serialization,body") {
    return { invalid: true };
  }
  const entryHashes = [];
  const body = {};
  for (const [key, field] of Object.entries(manifest.body)) {
    const shared = field && typeof field === "object" && !Array.isArray(field) && Object.hasOwn(field, "$entries");
    if (!shared) {
      // One representation only: a shared array is always stored as entries.
      if (SHARED_ARRAY_FIELDS.includes(key) && Array.isArray(field)) return { invalid: true };
      body[key] = field;
      continue;
    }
    if (!SHARED_ARRAY_FIELDS.includes(key) || Object.keys(field).length !== 1 || !Array.isArray(field.$entries)) return { invalid: true };
    const values = [];
    for (const hash of field.$entries) {
      if (typeof hash !== "string" || !HEX64.test(hash)) return { invalid: true };
      const bytes = entryBytes(hash);
      if (!bytes) return { missingEntry: hash };
      values.push(JSON.parse(bytes.toString("utf8")));
      entryHashes.push(hash);
    }
    body[key] = values;
  }
  return { bytes: serialize(body), entryHashes };
}

/** Whether entry bytes are the one serialization a writer produces for them (`JSON.stringify` of their value). */
function canonicalEntry(bytes) {
  try { return JSON.stringify(JSON.parse(bytes.toString("utf8"))) === bytes.toString("utf8"); } catch { return false; }
}

/** An entry's verified bytes from the first store that has them: { bytes, storePath } | { corrupt: true } | null. */
function readEntry(storePaths, hash) {
  let corrupt = false;
  for (const storePath of storePaths) {
    const bytes = readIfPresent(path.join(storePath, ENTRIES, hash + ".json"));
    if (bytes && sha256(bytes) === hash && canonicalEntry(bytes)) return { bytes, storePath };
    if (bytes) corrupt = true;
  }
  return corrupt ? { corrupt: true } : null;
}

/**
 * The exact bytes a reference names: first from the caller's map, then from each store in order.
 * Accepted only on a sha256 and byte-length match. Returns { bytes, files } where `files` are the
 * store files used ({ storePath, name }), or { error } where the error is
 * `RECONCILIATION_PREDECESSOR_UNAVAILABLE:<hash>` (a named file is missing everywhere; for an entry
 * the hash is `<generation>/entries/<entry>`) or `RECONCILIATION_PREDECESSOR_CORRUPT:<hash>` (present,
 * but not the named bytes). Nothing is substituted.
 */
export function resolveRewardsEvidenceHistoryBytes({ hash, byteLength = null }, { historyBytesBySha256 = null, historyStorePaths = [] } = {}) {
  if (!HEX64.test(hash || "")) return { error: "RECONCILIATION_PREDECESSOR_ALTERED" };
  const matches = (bytes) => sha256(bytes) === hash && (byteLength === null || bytes.length === byteLength);
  let corrupt = false;
  let missingEntry = null;
  let corruptEntry = null;
  const fromMap = historyBytesBySha256 instanceof Map ? historyBytesBySha256.get(hash) : null;
  if (fromMap) {
    const bytes = asBuffer(fromMap);
    if (matches(bytes)) return { bytes, files: [] };
    corrupt = true;
  }
  const stores = historyStorePaths || [];
  for (const storePath of stores) {
    const stored = readIfPresent(path.join(storePath, hash + ".json"));
    if (!stored) continue;
    if (matches(stored)) return { bytes: stored, files: [{ storePath, name: hash + ".json" }] };
    let manifest = null;
    try { manifest = JSON.parse(stored.toString("utf8")); } catch { /* not a manifest */ }
    if (manifest && typeof manifest === "object" && Object.hasOwn(manifest, MANIFEST_MARKER)) {
      const used = [];
      const rebuilt = reconstruct(manifest, (entryHash) => {
        const found = readEntry(stores, entryHash);
        if (found?.corrupt) corruptEntry = entryHash;
        if (found?.bytes) used.push({ storePath: found.storePath, name: ENTRIES + "/" + entryHash + ".json" });
        return found?.bytes || null;
      });
      if (rebuilt.missingEntry) {
        if (corruptEntry !== rebuilt.missingEntry) missingEntry = rebuilt.missingEntry;
        continue;
      }
      // Exact both ways: the generation's bytes, and the manifest's own bytes (its one serialization),
      // so a store file is either exactly what a writer publishes for this generation or refused.
      if (rebuilt.bytes && manifest.byteLength === rebuilt.bytes.length && matches(rebuilt.bytes)
        && Buffer.from(JSON.stringify(manifest) + "\n", "utf8").equals(stored)) {
        return { bytes: rebuilt.bytes, files: [{ storePath, name: hash + ".json" }, ...used] };
      }
    }
    corrupt = true;
  }
  if (corruptEntry && !missingEntry) return { error: "RECONCILIATION_PREDECESSOR_CORRUPT:" + hash + "/" + ENTRIES + "/" + corruptEntry };
  if (corrupt) return { error: "RECONCILIATION_PREDECESSOR_CORRUPT:" + hash };
  return { error: "RECONCILIATION_PREDECESSOR_UNAVAILABLE:" + hash + (missingEntry ? "/" + ENTRIES + "/" + missingEntry : "") };
}

/**
 * Put one generation's exact bytes into a store, idempotently: its entries first, then its manifest
 * (or its whole bytes, when a manifest does not reproduce them), each atomically. The generation is
 * then resolved back from this store alone and compared. A present file that does not resolve is
 * replaced with the correct bytes (content addressing makes that safe) and reported as repaired.
 * Returns { hash, byteLength, created, repaired, format, entriesCreated }.
 */
export function putRewardsEvidenceHistoryGeneration(storePath, generationBytes) {
  const bytes = asBuffer(generationBytes);
  const hash = sha256(bytes);
  const reference = { hash, byteLength: bytes.length };
  const present = fs.existsSync(path.join(storePath, hash + ".json"));
  const before = present ? resolveRewardsEvidenceHistoryBytes(reference, { historyStorePaths: [storePath] }) : null;
  if (before?.bytes) return { hash, byteLength: bytes.length, created: false, repaired: false, format: null, entriesCreated: 0 };
  const manifest = manifestFor(bytes);
  let entriesCreated = 0;
  if (manifest) {
    entriesCreated = putEntries(storePath, [...manifest.entries.values()]);
    publishFile(storePath, hash + ".json", manifest.manifestBytes);
  } else {
    publishFile(storePath, hash + ".json", bytes);
  }
  const after = resolveRewardsEvidenceHistoryBytes(reference, { historyStorePaths: [storePath] });
  if (!after.bytes || !after.bytes.equals(bytes)) {
    throw Object.assign(new Error("REWARDS_EVIDENCE_HISTORY_PUBLISH_UNVERIFIED: " + hash), { code: "REWARDS_EVIDENCE_HISTORY_PUBLISH_UNVERIFIED" });
  }
  return { hash, byteLength: bytes.length, created: !present, repaired: present, format: manifest ? "manifest" : "whole", entriesCreated };
}

/**
 * How a generation names its parent: a reference (S3h), an embedded envelope (S3e–S3g; decoded and
 * hash-checked here), or neither. Returns { kind: "reference", hash, byteLength } |
 * { kind: "embedded", hash, bytes } | { kind: "missing" } | { kind: "altered" }.
 */
export function predecessorLinkOf(artifact) {
  const reference = artifact?.predecessorReference;
  const envelope = artifact?.predecessorEnvelope;
  if (reference !== undefined && envelope !== undefined) return { kind: "altered" };
  if (reference !== undefined) {
    if (!reference || typeof reference !== "object" || Array.isArray(reference)
      || Object.keys(reference).sort().join(",") !== "parentArtifactHash,parentByteLength,schemaVersion"
      || reference.schemaVersion !== PREDECESSOR_REFERENCE_SCHEMA || !HEX64.test(reference.parentArtifactHash || "")
      || !Number.isSafeInteger(reference.parentByteLength) || reference.parentByteLength < 2) return { kind: "altered" };
    return { kind: "reference", hash: reference.parentArtifactHash, byteLength: reference.parentByteLength };
  }
  if (envelope === undefined || envelope === null) return { kind: "missing" };
  if (typeof envelope !== "object" || envelope.schemaVersion !== 1 || !HEX64.test(envelope.parentArtifactHash || "")
    || typeof envelope.parentArtifactBytesBase64 !== "string") return { kind: "altered" };
  const bytes = Buffer.from(envelope.parentArtifactBytesBase64, "base64");
  if (bytes.toString("base64") !== envelope.parentArtifactBytesBase64 || sha256(bytes) !== envelope.parentArtifactHash) return { kind: "altered" };
  return { kind: "embedded", hash: envelope.parentArtifactHash, bytes };
}

/**
 * Walk a lineage from the top down, iteratively. `step(current, index)` judges one generation and
 * returns { record, parent: { hash, value } | null }; only the records are kept, never the earlier
 * generations, so memory does not grow with the lineage's bytes. Refuses a cycle (a parent hash seen
 * before) and a lineage longer than `maxGenerations`. Returns { records, error }.
 */
export function walkRewardsEvidenceHistory(top, step, { maxGenerations = MAX_REWARDS_EVIDENCE_HISTORY_GENERATIONS, topHash = null } = {}) {
  const visited = new Set(topHash ? [topHash] : []);
  const records = [];
  let current = top;
  for (;;) {
    const { record, parent } = step(current, records.length);
    records.push(record);
    if (!parent) return { records, error: null };
    if (visited.has(parent.hash)) return { records, error: "RECONCILIATION_PREDECESSOR_CYCLE" };
    if (records.length + 1 > maxGenerations) return { records, error: "RECONCILIATION_PREDECESSOR_CHAIN_TOO_LONG" };
    visited.add(parent.hash);
    current = parent.value;
  }
}

/**
 * Every store file a lineage needs, walking from `artifactBytes` down to its root: the ancestors'
 * hashes, and the files ({ storePath, name }) their resolution used. An embedded ancestor needs no
 * file. Returns { ancestors, files, error }.
 */
export function rewardsEvidenceHistoryClosure({ artifactBytes, historyStorePaths = [DEFAULT_REWARDS_EVIDENCE_HISTORY_STORE], historyBytesBySha256 = null }) {
  const bytes = asBuffer(artifactBytes);
  const ancestors = [];
  const files = [];
  const walked = walkRewardsEvidenceHistory(JSON.parse(bytes.toString("utf8")), (artifact) => {
    const link = predecessorLinkOf(artifact);
    if (link.kind === "missing") return { record: null, parent: null };
    if (link.kind === "altered") return { record: { error: "RECONCILIATION_PREDECESSOR_ALTERED" }, parent: null };
    const resolved = link.kind === "embedded" ? { bytes: link.bytes, files: [] }
      : resolveRewardsEvidenceHistoryBytes(link, { historyBytesBySha256, historyStorePaths });
    if (resolved.error) return { record: { error: resolved.error }, parent: null };
    ancestors.push(link.hash);
    files.push(...resolved.files);
    return { record: null, parent: { hash: link.hash, value: JSON.parse(resolved.bytes.toString("utf8")) } };
  }, { topHash: sha256(bytes) });
  const error = walked.error || walked.records.find((record) => record?.error)?.error || null;
  return { ancestors, files, error };
}

/**
 * Make every ancestor of a generation (either format) addressable in a store, losslessly: each
 * ancestor's exact bytes are put under their own hash; nothing is re-encoded. Idempotent. Returns
 * the ancestors' hashes, top-down.
 */
export function importRewardsEvidenceHistory({ artifactBytes, storePath, historyBytesBySha256 = null }) {
  const bytes = asBuffer(artifactBytes);
  const hashes = [];
  const walked = walkRewardsEvidenceHistory(JSON.parse(bytes.toString("utf8")), (artifact) => {
    const link = predecessorLinkOf(artifact);
    if (link.kind === "missing") return { record: null, parent: null };
    if (link.kind === "altered") return { record: "RECONCILIATION_PREDECESSOR_ALTERED", parent: null };
    const resolved = link.kind === "embedded" ? { bytes: link.bytes }
      : resolveRewardsEvidenceHistoryBytes(link, { historyBytesBySha256, historyStorePaths: [storePath] });
    if (resolved.error) return { record: resolved.error, parent: null };
    putRewardsEvidenceHistoryGeneration(storePath, resolved.bytes);
    hashes.push(link.hash);
    return { record: null, parent: { hash: link.hash, value: JSON.parse(resolved.bytes.toString("utf8")) } };
  }, { topHash: sha256(bytes) });
  const error = walked.error || walked.records.find(Boolean) || null;
  if (error) throw Object.assign(new Error("history import refused: " + error), { code: error });
  return hashes;
}

/** A git blob id in the repository's own object format (sha1 or sha256). */
function gitBlobId(bytes, objectFormat = "sha1") {
  return crypto.createHash(objectFormat).update(Buffer.concat([Buffer.from("blob " + bytes.length + "\0"), bytes])).digest("hex");
}

function gitTopLevel(directory) {
  return execFileSync("git", ["rev-parse", "--show-toplevel"], { cwd: directory, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
}

function gitObjectFormat(repository) {
  try {
    const format = execFileSync("git", ["rev-parse", "--show-object-format"], { cwd: repository, encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"] }).trim();
    return format === "sha256" ? "sha256" : "sha1";
  } catch {
    return "sha1";
  }
}

/** A path as git reports it (symlinked prefixes such as macOS `/tmp` resolved); unresolvable paths are kept. */
function realPathOf(file) {
  try { return fs.realpathSync(file); } catch { return path.resolve(file); }
}

/** { relativePath -> blob id } for the files under `relativeDirectory` in HEAD's tree. */
function headBlobs(repository, relativeDirectory) {
  const listing = execFileSync("git", ["ls-tree", "-r", "-z", "HEAD", "--", relativeDirectory],
    { cwd: repository, maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] }).toString("utf8");
  const blobs = new Map();
  for (const line of listing.split("\0")) {
    const match = /^\d+ blob ([a-f0-9]{40,64})\t(.+)$/u.exec(line);
    if (match) blobs.set(match[2], match[1]);
  }
  return blobs;
}

/**
 * The adoption prerequisite (C-3): every store file the artifact's lineage uses is committed at HEAD
 * with exactly the bytes on disk (tracking alone is not enough: the working file must be the
 * committed blob). Returns [] when it holds, otherwise the refusals:
 * `REWARDS_EVIDENCE_HISTORY_UNAVAILABLE:<error>` (the lineage does not resolve),
 * `REWARDS_EVIDENCE_HISTORY_UNTRACKED:<file>` (not in HEAD's tree), or
 * `REWARDS_EVIDENCE_HISTORY_UNCOMMITTED_BYTES:<file>` (in HEAD, with other bytes).
 */
export function rewardsEvidenceHistoryCommitErrors({ artifactBytes, storePath = DEFAULT_REWARDS_EVIDENCE_HISTORY_STORE }) {
  const closure = rewardsEvidenceHistoryClosure({ artifactBytes, historyStorePaths: [storePath] });
  if (closure.error) return ["REWARDS_EVIDENCE_HISTORY_UNAVAILABLE:" + closure.error];
  if (closure.files.length === 0) return [];
  let repository;
  let blobs;
  let objectFormat;
  try {
    repository = gitTopLevel(storePath);
    objectFormat = gitObjectFormat(repository);
    blobs = headBlobs(repository, path.relative(repository, realPathOf(storePath)));
  } catch {
    return ["REWARDS_EVIDENCE_HISTORY_UNTRACKED:" + storePath];
  }
  const errors = new Set();
  const seen = new Set();
  for (const file of closure.files) {
    // A shared entry is named by many generations; it is read and compared once.
    const absolute = path.join(realPathOf(file.storePath), file.name);
    if (seen.has(absolute)) continue;
    seen.add(absolute);
    const relative = path.relative(repository, absolute).split(path.sep).join("/");
    const committed = blobs.get(relative);
    if (!committed) errors.add("REWARDS_EVIDENCE_HISTORY_UNTRACKED:" + relative);
    else if (committed !== gitBlobId(fs.readFileSync(absolute), objectFormat)) errors.add("REWARDS_EVIDENCE_HISTORY_UNCOMMITTED_BYTES:" + relative);
  }
  return [...errors].sort();
}

/**
 * The write-time durability prerequisite: the canonical parent a write is about to extend is the
 * committed HEAD blob, and every store file its lineage uses is committed. Then the only uncommitted
 * state a write creates is the new canonical file and the parent's put, and the parent's exact
 * bytes stay recoverable from HEAD (see `recoverRewardsEvidenceHistory`) whatever happens to the
 * working tree before the next commit. Returns [] or the refusals.
 */
export function rewardsEvidenceHistoryWriteDurabilityErrors({ artifactPath, parentBytes, storePath = DEFAULT_REWARDS_EVIDENCE_HISTORY_STORE }) {
  const errors = [];
  try {
    const repository = gitTopLevel(path.dirname(artifactPath));
    const relative = path.relative(repository, realPathOf(artifactPath)).split(path.sep).join("/");
    const committed = headBlobs(repository, relative).get(relative);
    if (committed !== gitBlobId(asBuffer(parentBytes), gitObjectFormat(repository))) {
      errors.push("REWARDS_EVIDENCE_HISTORY_PARENT_UNCOMMITTED:" + relative);
    }
  } catch {
    errors.push("REWARDS_EVIDENCE_HISTORY_PARENT_UNCOMMITTED:" + artifactPath);
  }
  return [...errors, ...rewardsEvidenceHistoryCommitErrors({ artifactBytes: parentBytes, storePath })];
}

/**
 * Restore a lineage's lost store files from committed bytes: HEAD's canonical file (the parent of
 * any write made under the durability prerequisite) and HEAD's own store files. Every candidate is
 * checked before anything is written (a generation by its hash, a committed manifest by resolving it
 * against its entries, an entry by its hash and serialization). First, every committed store file
 * missing from the working store is restored in one verified batch; then the lineage is walked and
 * whatever it still names is restored one file at a time (HEAD's canonical file as the parent, a
 * corrupt present file). It stops as soon as an attempt restores nothing new. Returns
 * { restored: [name...], error }.
 */
export function recoverRewardsEvidenceHistory({ artifactBytes, artifactPath, storePath = DEFAULT_REWARDS_EVIDENCE_HISTORY_STORE }) {
  const repository = gitTopLevel(path.dirname(artifactPath));
  // S3h-ops: restoring one file per lineage walk is quadratic when many files are lost (a deleted
  // working store took 94 s at 7 generations); the missing committed files go back in one pass first.
  const bulk = restoreMissingCommittedStoreFiles(repository, storePath);
  const result = recoverOneAtATime({ artifactBytes, artifactPath, storePath, repository });
  return { restored: [...bulk, ...result.restored], error: result.error };
}

/**
 * The bulk pass of recovery: every store file committed at HEAD and missing from the working store is
 * read from HEAD in one batch and published only once it verifies: an entry by its hash and its one
 * serialization, a whole generation by its hash, a manifest by resolving it (in a staging directory)
 * against the entries. Present files are never replaced here, and a file that does not verify is not
 * published (the per-error pass then reports it). Returns the names restored.
 */
function restoreMissingCommittedStoreFiles(repository, storePath) {
  const storeRelative = path.relative(repository, realPathOf(storePath)).split(path.sep).join("/");
  let listing;
  try {
    listing = execFileSync("git", ["ls-tree", "-r", "-z", "HEAD", "--", storeRelative], { cwd: repository, maxBuffer: 256 * 1024 * 1024,
      stdio: ["ignore", "pipe", "ignore"] }).toString("utf8");
  } catch {
    return [];
  }
  const missing = [];
  for (const line of listing.split("\0")) {
    const match = /^\d+ blob ([a-f0-9]{40,64})\t(.+)$/u.exec(line);
    if (!match) continue;
    const name = path.posix.relative(storeRelative, match[2]);
    if (/^(?:entries\/)?[a-f0-9]{64}\.json$/u.test(name) && !fs.existsSync(path.join(storePath, name))) missing.push({ name, blob: match[1] });
  }
  if (missing.length === 0) return [];
  let output;
  try {
    output = execFileSync("git", ["cat-file", "--batch"], { cwd: repository, input: missing.map((file) => file.blob).join("\n") + "\n",
      maxBuffer: 2 * 1024 * 1024 * 1024, stdio: ["pipe", "pipe", "ignore"] });
  } catch {
    // The batch is an optimisation: on any failure, the per-file pass below restores what the lineage names.
    return [];
  }
  const bytesByBlob = new Map();
  for (let offset = 0; offset < output.length;) {
    const newline = output.indexOf(10, offset);
    const [blob, type, size] = output.subarray(offset, newline).toString("utf8").split(" ");
    offset = newline + 1;
    if (type !== "blob") continue;
    bytesByBlob.set(blob, output.subarray(offset, offset + Number(size)));
    offset += Number(size) + 1;
  }
  const restored = [];
  const entries = missing.filter((file) => file.name.startsWith(ENTRIES + "/"));
  for (const file of entries) {
    const bytes = bytesByBlob.get(file.blob);
    const hash = path.posix.basename(file.name, ".json");
    if (!bytes || sha256(bytes) !== hash || !canonicalEntry(bytes)) continue;
    publishFile(path.join(storePath, ENTRIES), hash + ".json", Buffer.from(bytes), { syncDirectory: false });
    restored.push(ENTRIES + "/" + hash);
  }
  if (restored.length > 0) fsyncDirectory(path.join(storePath, ENTRIES));
  const generations = missing.filter((file) => !file.name.startsWith(ENTRIES + "/"));
  if (generations.length === 0) return restored;
  fs.mkdirSync(storePath, { recursive: true });
  const staging = fs.mkdtempSync(path.join(realPathOf(storePath), ".tmp-recover-"));
  let published = 0;
  try {
    for (const file of generations) {
      const bytes = bytesByBlob.get(file.blob);
      const hash = path.posix.basename(file.name, ".json");
      if (!bytes) continue;
      if (sha256(bytes) !== hash) {
        // A manifest: accepted only if it reconstructs exactly the generation it names.
        fs.writeFileSync(path.join(staging, file.name), bytes);
        const check = resolveRewardsEvidenceHistoryBytes({ hash }, { historyStorePaths: [staging, storePath] });
        fs.rmSync(path.join(staging, file.name));
        if (!check.bytes) continue;
      }
      publishFile(storePath, hash + ".json", Buffer.from(bytes), { syncDirectory: false });
      restored.push(hash);
      published += 1;
    }
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
  if (published > 0) fsyncDirectory(storePath);
  return restored;
}

/** Restore what the lineage walk names, one file per walk, from HEAD's canonical file and store (the S3h path). */
function recoverOneAtATime({ artifactBytes, artifactPath, storePath, repository }) {
  const show = (relative) => {
    try {
      return execFileSync("git", ["show", "HEAD:" + relative], { cwd: repository, maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] });
    } catch {
      return null;
    }
  };
  const storeRelative = path.relative(repository, realPathOf(storePath)).split(path.sep).join("/");
  const canonicalRelative = path.relative(repository, realPathOf(artifactPath)).split(path.sep).join("/");
  const committedCanonical = show(canonicalRelative);
  const restored = [];
  const attempted = new Set();
  for (;;) {
    const closure = rewardsEvidenceHistoryClosure({ artifactBytes, historyStorePaths: [storePath] });
    if (!closure.error) return { restored, error: null };
    // The same failure twice means nothing committed can repair it.
    if (attempted.has(closure.error)) return { restored, error: closure.error };
    attempted.add(closure.error);
    const match = /^RECONCILIATION_PREDECESSOR_(?:UNAVAILABLE|CORRUPT):([a-f0-9]{64})(?:\/entries\/([a-f0-9]{64}))?$/u.exec(closure.error);
    if (!match) return { restored, error: closure.error };
    const [, generation, entry] = match;
    if (entry) {
      const bytes = show(storeRelative + "/" + ENTRIES + "/" + entry + ".json");
      if (!bytes || sha256(bytes) !== entry || !canonicalEntry(bytes)) return { restored, error: closure.error };
      publishFile(path.join(storePath, ENTRIES), entry + ".json", bytes);
      restored.push(ENTRIES + "/" + entry);
      continue;
    }
    const exact = [committedCanonical, show(storeRelative + "/" + generation + ".json")].find((bytes) => bytes && sha256(bytes) === generation);
    if (exact) {
      const put = putRewardsEvidenceHistoryGeneration(storePath, exact);
      if (!put.created && !put.repaired) return { restored, error: closure.error };
      restored.push(generation);
      continue;
    }
    const committedManifest = show(storeRelative + "/" + generation + ".json");
    const present = readIfPresent(path.join(storePath, generation + ".json"));
    if (!committedManifest || (present && present.equals(committedManifest))) return { restored, error: closure.error };
    // A committed manifest: resolved first against the entries this store already has. When one of
    // its entries is still missing it is published anyway (reads stay hash-checked) and the next
    // round restores that entry from HEAD.
    fs.mkdirSync(storePath, { recursive: true });
    const staging = fs.mkdtempSync(path.join(realPathOf(storePath), ".tmp-recover-"));
    try {
      fs.writeFileSync(path.join(staging, generation + ".json"), committedManifest);
      const check = resolveRewardsEvidenceHistoryBytes({ hash: generation }, { historyStorePaths: [staging, storePath] });
      const missingEntry = check.error && /\/entries\/[a-f0-9]{64}$/u.test(check.error);
      if (check.error && !missingEntry) return { restored, error: closure.error };
    } finally {
      fs.rmSync(staging, { recursive: true, force: true });
    }
    publishFile(storePath, generation + ".json", committedManifest);
    restored.push(generation);
  }
}
