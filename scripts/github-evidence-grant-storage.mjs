// Filesystem-only scoped accounting. No transport, signing, or live freshness authority.
// The transport owner must hold this exact shared lock until its attempt is reconciled.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { evaluateScopedGitHubJournal } from "./github-evidence-grant-journal.mjs";
import {
  GITHUB_EVIDENCE_GRANT_ID, GITHUB_EVIDENCE_RECEIPT_SHA256, GITHUB_EVIDENCE_PREFIX_SHA256,
  githubEvidenceHash, githubEvidenceTarget,
} from "./github-evidence-grant-scope.mjs";

const CANONICAL_LEDGER = "/Users/michaeljacobsen/Desktop/CatalystCash Docs/Testing and QA/real-source-evidence-20260910/acquisition-ledger.jsonl";
const CANONICAL_ROOT = "/Users/michaeljacobsen/Desktop/CatalystCash Docs/Testing and QA/github-synchronization-20261003/SOL61-HANDOFF-20261007/github-evidence-issued-20261008";
const CANONICAL_APPROVAL = "/Users/michaeljacobsen/Desktop/CatalystCash Docs/Testing and QA/github-synchronization-20261003/SOL61-HANDOFF-20261007/github-closeout-authorizations-20261008.json";
const NOFOLLOW = fs.constants.O_NOFOLLOW;
const HELD_STORAGE_SESSIONS = new WeakMap();
const reject = reason => { throw new TypeError("GITHUB_EVIDENCE_STORAGE_" + reason); };
const bytes = row => Buffer.from(JSON.stringify(row) + "\n");
const same = (left, right) => left.dev === right.dev && left.ino === right.ino;
const hash = githubEvidenceHash;
function ownedDirectory(name, privateDirectory = false) {
  const stat = fs.lstatSync(name);
  if (!stat.isDirectory() || stat.isSymbolicLink() || fs.realpathSync(name) !== path.resolve(name)
    || stat.uid !== process.getuid() || (stat.mode & (privateDirectory ? 0o077 : 0o022))) reject("DIRECTORY_UNSAFE");
  const fd = fs.openSync(name, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY | NOFOLLOW);
  if (!same(stat, fs.fstatSync(fd))) { fs.closeSync(fd); reject("DIRECTORY_REPLACED"); }
  return { name, stat, fd, privateDirectory };
}
function directoryPin(pin) {
  const actual = fs.lstatSync(pin.name);
  if (!same(pin.stat, actual) || !same(pin.stat, fs.fstatSync(pin.fd))
    || actual.isSymbolicLink() || fs.realpathSync(pin.name) !== pin.name
    || actual.uid !== process.getuid() || (actual.mode & (pin.privateDirectory ? 0o077 : 0o022))) reject("DIRECTORY_REPLACED");
}
function ownedFile(name, { create = false, readOnly = false, publicRead = false } = {}) {
  const flags = (readOnly ? fs.constants.O_RDONLY : fs.constants.O_RDWR | fs.constants.O_APPEND) | NOFOLLOW;
  let fd;
  try { fd = fs.openSync(name, flags); } catch (error) {
    if (!create || error.code !== "ENOENT") throw error;
    fd = fs.openSync(name, flags | fs.constants.O_CREAT | fs.constants.O_EXCL, 0o600);
  }
  const stat = fs.fstatSync(fd);
  if (!stat.isFile() || stat.uid !== process.getuid() || stat.nlink !== 1
    || (stat.mode & (publicRead ? 0o022 : 0o077)) || !same(stat, fs.lstatSync(name))) {
    fs.closeSync(fd); reject("FILE_UNSAFE");
  }
  return { name, stat, fd, publicRead };
}
function filePin(file) {
  const actual = fs.lstatSync(file.name), descriptor = fs.fstatSync(file.fd);
  if (actual.isSymbolicLink() || !same(file.stat, actual) || !same(file.stat, descriptor)
    || actual.nlink !== 1 || descriptor.nlink !== 1 || actual.uid !== process.getuid()
    || (actual.mode & (file.publicRead ? 0o022 : 0o077))) reject("FILE_REPLACED");
}
function read(file) {
  filePin(file);
  const length = fs.fstatSync(file.fd).size;
  const result = Buffer.alloc(length);
  if (fs.readSync(file.fd, result, 0, length, 0) !== length) reject("SHORT_READ");
  filePin(file); return result;
}
function append(file, content) {
  filePin(file);
  let offset = 0;
  while (offset < content.length) {
    const count = fs.writeSync(file.fd, content, offset, content.length - offset);
    if (count === 0) reject("SHORT_WRITE");
    offset += count;
  }
  fs.fsyncSync(file.fd); filePin(file);
}
function parse(content) {
  if (content.length && content.at(-1) !== 10) reject("WITNESS_TORN");
  return content.length ? content.toString("utf8").split("\n").slice(0, -1).map(line => {
    if (!line) reject("WITNESS_INVALID");
    return JSON.parse(line);
  }) : [];
}
function checkWitness(content, ledger, journal, now) {
  const rows = parse(content);
  let previousHash = null, previousAt = null;
  for (const [index, row] of rows.entries()) {
    if (Object.keys(row).sort().join("|") !== ["sequence", "at", "grantId", "approvalSHA256", "ledgerSHA256", "journalSHA256", "previousHash"].sort().join("|")
      || row.sequence !== index + 1 || row.grantId !== GITHUB_EVIDENCE_GRANT_ID
      || row.approvalSHA256 !== GITHUB_EVIDENCE_RECEIPT_SHA256 || row.previousHash !== previousHash
      || !/^[a-f0-9]{64}$/.test(row.ledgerSHA256) || !/^[a-f0-9]{64}$/.test(row.journalSHA256)
      || new Date(row.at).toISOString() !== row.at || (previousAt && row.at < previousAt)) reject("WITNESS_INVALID");
    previousHash = hash(bytes(row)); previousAt = row.at;
  }
  const last = rows.at(-1);
  if (last && (last.ledgerSHA256 !== hash(ledger) || last.journalSHA256 !== hash(journal))) reject("ROLLBACK_OR_UNRECONCILED");
  if (last && now < last.at) reject("CLOCK_ROLLBACK");
  return { sequence: rows.length, previousHash, lastAt: previousAt };
}


// An admission describes only a genuine, presently held storage callback.
// Clones, snapshots, proxies and borrowed methods cannot create this identity.
// Each read rechecks the physical lock, approval, clock and complete accounting.
export function readHeldScopedGitHubStorageAdmission(session) {
  const profile = HELD_STORAGE_SESSIONS.get(session);
  if (!profile) reject("HELD_SESSION_REQUIRED");
  return Object.freeze({
    grantId: GITHUB_EVIDENCE_GRANT_ID,
    approvalReceiptSHA256: GITHUB_EVIDENCE_RECEIPT_SHA256,
    ledgerPrefixSHA256: GITHUB_EVIDENCE_PREFIX_SHA256,
    canonicalPaths: profile.canonicalPaths,
    state: session.snapshot(),
    filesystemOnly: true,
    operationalAuthorization: false,
  });
}

// TEST clocks are confined to an owned temporary fixture; never the canonical ledger.
export async function withScopedGitHubJournalStorage({ ledgerPath, evidenceRoot, approvalPath, testClock } = {}, operation) {
  if (typeof operation !== "function") reject("OPERATION_REQUIRED");
  const ledgerName = path.resolve(ledgerPath), rootName = path.resolve(evidenceRoot);
  if (testClock !== undefined) {
    const temporary = fs.realpathSync(os.tmpdir());
    const relative = path.relative(temporary, ledgerName).split(path.sep);
    if (typeof testClock !== "function" || ledgerName === CANONICAL_LEDGER
      || !relative[0]?.startsWith("github-evidence-storage-test-") || relative.includes("..")) reject("TEST_CLOCK_FORBIDDEN");
    const fixtureRoot = path.join(temporary, relative[0]);
    for (const name of [rootName, path.resolve(approvalPath)]) {
      if (!name.startsWith(fixtureRoot + path.sep)) reject("TEST_PATH_FORBIDDEN");
    }
  } else if (ledgerName !== CANONICAL_LEDGER || rootName !== CANONICAL_ROOT
    || path.resolve(approvalPath) !== CANONICAL_APPROVAL) reject("CANONICAL_PATHS_REQUIRED");
  const clock = testClock ?? (() => new Date().toISOString());
  const now = () => { const at = clock(); if (new Date(at).toISOString() !== at) reject("CLOCK_INVALID"); return at; };
  const parent = ownedDirectory(path.dirname(ledgerName));
  let root, lock, owner, ledger, approval, journal, localWitness, mirrorWitness, halt;
  let complete = false, acquired = false;
  const lockName = ledgerName + ".lock", token = crypto.randomUUID();
  const createdFiles = [];
  const pinAll = () => {
    directoryPin(parent); directoryPin(root); directoryPin(lock);
    filePin(owner); filePin(ledger); filePin(approval); filePin(journal);
    filePin(localWitness); filePin(mirrorWitness); filePin(halt);
    if (JSON.parse(read(owner)).token !== token) reject("LOCK_OWNER_REPLACED");
  };
  try {
    // Same exclusive mkdir/owner token protocol as the existing acquisition ledger.
    fs.mkdirSync(lockName, { mode: 0o700 }); acquired = true;
    lock = ownedDirectory(lockName, true);
    owner = ownedFile(path.join(lockName, "owner.json"), { create: true });
    append(owner, bytes({ pid: process.pid, at: now(), token, pending: true }));
    fs.fsyncSync(lock.fd); fs.fsyncSync(parent.fd);
    try { fs.mkdirSync(rootName, { mode: 0o700 }); } catch (error) { if (error.code !== "EEXIST") throw error; }
    root = ownedDirectory(rootName, true);
    ledger = ownedFile(ledgerName);
    approval = ownedFile(path.resolve(approvalPath), { readOnly: true, publicRead: true });
    if (hash(read(approval)) !== GITHUB_EVIDENCE_RECEIPT_SHA256) reject("APPROVAL_DRIFT");
    const open = name => { const file = ownedFile(name, { create: true }); createdFiles.push(file); return file; };
    journal = open(path.join(rootName, "journal.jsonl"));
    localWitness = open(path.join(rootName, "checkpoints.jsonl"));
    mirrorWitness = open(ledgerName + "." + GITHUB_EVIDENCE_GRANT_ID + ".checkpoints.jsonl");
    halt = open(ledgerName + "." + GITHUB_EVIDENCE_GRANT_ID + ".halt.jsonl");
    fs.fsyncSync(root.fd); fs.fsyncSync(parent.fd);
    // Retain each observed byte prefix in memory while this process owns the lock.
    // A simultaneous restoration of every witness after process restart is outside
    // this filesystem-only proof; the shared crash lock requires manual reconciliation.
    let observed = null;
    const observe = current => {
      if (observed && Object.keys(current).some(key => current[key].length < observed[key].length
        || !current[key].subarray(0, observed[key].length).equals(observed[key]))) reject("ACTIVE_SESSION_ROLLBACK");
      observed = Object.fromEntries(Object.entries(current).map(([key, value]) => [key, Buffer.from(value)]));
    };
    const verifyApproval = () => {
      if (hash(read(approval)) !== GITHUB_EVIDENCE_RECEIPT_SHA256) reject("APPROVAL_DRIFT");
    };
    const state = () => {
      pinAll(); verifyApproval();
      if (read(halt).length) reject("HALTED");
      const ledgerBytes = read(ledger), journalBytes = read(journal), local = read(localWitness), mirror = read(mirrorWitness), at = now();
      if (!local.equals(mirror)) reject("WITNESS_MISMATCH");
      let witness;
      try { witness = checkWitness(local, ledgerBytes, journalBytes, at); } catch (error) {
        if (error.message === "GITHUB_EVIDENCE_STORAGE_CLOCK_ROLLBACK") {
          append(halt, bytes({ at, reason: "CLOCK_ROLLBACK", checkpointSHA256: hash(local) })); fs.fsyncSync(parent.fd);
        }
        throw error;
      }
      observe({ ledger: ledgerBytes, journal: journalBytes, checkpoints: local });
      const evaluated = evaluateScopedGitHubJournal({ ledgerBytes, journalBytes, now: at });
      if (!local.length && journalBytes.length) reject("WITNESS_MISSING");
      return { ledgerBytes, journalBytes, witness, evaluated, at };
    };
    const checkpoint = () => {
      pinAll(); verifyApproval();
      const local = read(localWitness), mirror = read(mirrorWitness);
      if (!local.equals(mirror)) reject("WITNESS_MISMATCH");
      observe({ ledger: read(ledger), journal: read(journal), checkpoints: local });
      const rows = parse(local), last = rows.at(-1), at = now();
      if (last && at < last.at) reject("CLOCK_ROLLBACK");
      const row = { sequence: rows.length + 1, at, grantId: GITHUB_EVIDENCE_GRANT_ID,
        approvalSHA256: GITHUB_EVIDENCE_RECEIPT_SHA256, ledgerSHA256: hash(read(ledger)),
        journalSHA256: hash(read(journal)), previousHash: last ? hash(bytes(last)) : null };
      append(localWitness, bytes(row)); append(mirrorWitness, bytes(row));
      fs.fsyncSync(root.fd); fs.fsyncSync(parent.fd);
      observe({ ledger: read(ledger), journal: read(journal), checkpoints: read(localWitness) });
    };
    const initial = state();
    if (!["UNISSUED", "RECONCILED"].includes(initial.evaluated.status)) reject("STATE_NOT_ADMISSIBLE");
    if (initial.evaluated.status === "UNISSUED") {
      if (hash(initial.ledgerBytes) !== GITHUB_EVIDENCE_PREFIX_SHA256) reject("PREFIX_DRIFT");
      const issue = bytes({ event: "ISSUED", at: initial.at, grantId: GITHUB_EVIDENCE_GRANT_ID,
        approvalReceiptSHA256: GITHUB_EVIDENCE_RECEIPT_SHA256, ledgerPrefixSHA256: GITHUB_EVIDENCE_PREFIX_SHA256 });
      evaluateScopedGitHubJournal({ ledgerBytes: initial.ledgerBytes, journalBytes: issue, now: initial.at });
      append(journal, issue);
      checkpoint();
    }
    const session = Object.freeze({
      snapshot: () => Object.freeze({ ...state().evaluated, filesystemOnly: true }),
      appendEvent: detail => {
        const before = state(), row = { ...detail, at: before.at };
        let candidateLedger = before.ledgerBytes;
        let physicalStart = null;
        if (row.event === "START") {
          const events = parse(before.journalBytes), pending = events.at(-1);
          const attempt = events.find(event => event.event === "ATTEMPT" && event.attemptId === row.attemptId);
          if (!attempt || pending.event !== "PENDING" || pending.attemptId !== row.attemptId) reject("START_PENDING_REQUIRED");
          const target = githubEvidenceTarget(attempt.targetId);
          row.ledgerOrdinal = before.evaluated.totalStarts + 1;
          physicalStart = { type: "START", at: row.at, campaign: GITHUB_EVIDENCE_GRANT_ID + ":" + target.id,
            host: new URL(pending.url).hostname, transport: "github-evidence:" + row.attemptId + ":" + row.hop };
          candidateLedger = Buffer.concat([candidateLedger, bytes(physicalStart)]);
        }
        // Dry-run the complete pinned history before any durable mutation.
        const result = evaluateScopedGitHubJournal({ ledgerBytes: candidateLedger,
          journalBytes: Buffer.concat([before.journalBytes, bytes(row)]), now: before.at });
        if (physicalStart) append(ledger, bytes(physicalStart)); // consumption before the journal START and transport
        append(journal, bytes(row)); checkpoint();
        return Object.freeze({ ...result, filesystemOnly: true, operationalAuthorization: false });
      },
    });
    HELD_STORAGE_SESSIONS.set(session, Object.freeze({ canonicalPaths: testClock === undefined }));
    try {
      const result = await operation(session);
      if (state().evaluated.uncertain !== false) reject("UNFINISHED_ATTEMPT");
      complete = true; return result;
    } finally {
      HELD_STORAGE_SESSIONS.delete(session);
    }
  } finally {
    // Any uncertainty, I/O failure, rollback or torn checkpoint retains the shared lock.
    if (complete && acquired && owner && lock) {
      try {
        pinAll();
        fs.unlinkSync(owner.name); fs.fsyncSync(lock.fd);
        fs.rmdirSync(lockName); fs.fsyncSync(parent.fd);
      } catch { /* A replaced or unreleased lock refuses the next admission. */ }
    }
    const descriptors = new Set([parent, root, lock, owner, ledger, approval, ...createdFiles].filter(Boolean).map(file => file.fd));
    for (const fd of descriptors) fs.closeSync(fd);
  }
}
