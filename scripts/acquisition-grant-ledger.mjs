#!/usr/bin/env node
// The single cumulative accounting authority for one bounded acquisition grant.
//
// The grant is a ceiling on *this pass as a whole* — 300 HTTP request starts and
// 30 active browser minutes, counted across restarts, across every helper and
// reviewer, with redirect hops and retries counted the same as first attempts.
// Nothing in this repository counted that before: the audit scripts have
// per-run `--limit` and `MAX_REDIRECTS` bounds, and the A5 freshness ledger
// reserves daily and monthly *occurrence* allowance, but neither is a cumulative
// start count for an acquisition pass.
//
// So this is not a second budget beside those. Every pre-existing bound still
// applies and none of them is raised here; this only refuses to let the pass as
// a whole exceed what was granted. The default ceilings remain constants. The
// explicitly approved campaign extension is scoped by the imported authority;
// callers cannot raise either ceiling by argument or environment.
//
// Counting happens at the transport, not at the caller. The Node HTTP entry
// points this repository's acquisition scripts use are wrapped for the process —
// `https.request`, `https.get`, `http.request`, `http.get` and `fetch` — so a
// retry a helper makes is counted once and cannot be missed by forgetting to
// thread an option through. `https.get` and `http.get` are patched in their own
// right: Node's `get` closes over the module-local `request` binding, so
// patching `request` alone does not reach it.
//
// That coverage is broad, not universal, and the difference matters. A child
// process, a native addon, a raw `net`/`tls` socket or a transport that does not
// route through those five entry points is not counted. Nothing here claims
// otherwise, and no acquisition script in this repository uses one.
//
// Redirects are the case worth being exact about, because getting it wrong
// under-reports. A redirect that `fetch` follows internally never re-enters
// `globalThis.fetch`, so those hops would be invisible — three round trips
// recording one start. Rather than quietly miscount, the wrapper refuses a
// request whose redirect mode it cannot account for: a caller must pass
// `redirect: "manual"` or `"error"` and follow the chain itself, where each hop
// is a fresh call and is counted.
//
// **Admission is serialized across processes.** Checking the committed count,
// validating it and appending the start happen inside an exclusive lock beside
// the ledger, taken with the same `O_EXCL` create this repository already uses
// wherever exactly one writer must win. Without it two processes could each read
// the same final allowance and both proceed — a real read/read/append/append
// interleaving, reproduced offline at 299 starts ending at 301 against a ceiling
// of 300. Consumption is written before the transport runs, so an interrupted
// request overcounts rather than undercounts. A held lock is never broken
// automatically: a crash strands allowance until a person removes the lock.
//
// Two limits are stated rather than implied. The ceiling governs *the ledger it
// is given*: pointing at a different path yields a different count, so pinning
// the path for a pass is the operator's responsibility, not something this file
// can enforce. And browser time is a **caller-reported figure, not a measured
// one** — nothing here instruments a browser, so a recorded zero means no
// caller reported any, never that no browser ran.

import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { acquisitionCeilingsForLedger, ORIGINAL_ACQUISITION_CEILINGS, APPROVED_ACQUISITION_LEDGER, validateApprovedLedgerBaseline } from "./acquisition-approved-extension.mjs";

/** Original ceilings; only the explicitly scoped approved extension differs. */
export const GRANT_CEILINGS = ORIGINAL_ACQUISITION_CEILINGS;

export const LEDGER_ENVIRONMENT_VARIABLE = "CC_ACQUISITION_LEDGER";

const START = "START";
const BROWSER = "BROWSER";

// One installation per process. Installing twice would wrap the wrapper, so a
// single request would append two starts — over-reporting, which is safer than
// the reverse but still a false count. Refusing keeps the number exact.
let activeInstallation = null;

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

export function isAcquisitionAccountingError(error) {
  return typeof error?.code === "string" && error.code.startsWith("ACQUISITION_");
}

function normalizeAccountingFailure(error, operation) {
  if (isAcquisitionAccountingError(error)) return error;
  const nativeCode = typeof error?.code === "string" ? error.code : null;
  const suffix = nativeCode ? ` (${nativeCode})` : "";
  const normalized = fail(
    "ACQUISITION_ACCOUNTING_IO_FAILED",
    `${operation} failed${suffix}: ${String(error?.message || error)}`,
  );
  normalized.nativeCode = nativeCode;
  normalized.cause = error;
  return normalized;
}

/**
 * Keep a caller's annotation to the fields it owns.
 *
 * Spreading `detail` after the authoritative fields let it overwrite them:
 * reporting 1000 browser seconds with `{ seconds: 0 }` charged the ceiling for
 * 1000 and wrote 0, and `{ type: "START" }` turned a browser report into a
 * request start. Worse, an innocuous unknown key wrote a line this module's own
 * validator rejects, which permanently refuses the rest of the grant. So an
 * unexpected key is refused at the call, before anything is written.
 */
function validatedDetail(detail, allowed, field) {
  if (detail === null || typeof detail !== "object" || Array.isArray(detail)) {
    throw fail("ACQUISITION_DETAIL_INVALID", `${field} must be a plain object`);
  }
  const entries = Object.entries(detail);
  for (const [key, value] of entries) {
    if (!allowed.has(key)) {
      throw fail("ACQUISITION_DETAIL_INVALID",
        `${field}.${key} is not a recordable field (allowed: ${[...allowed].join(", ")})`);
    }
    if (value !== null && typeof value !== "string") {
      throw fail("ACQUISITION_DETAIL_INVALID", `${field}.${key} must be a string or null`);
    }
  }
  return Object.fromEntries(entries);
}

function appendRecord(ledgerPath, record) {
  if (validateRecord(record) === null) {
    throw fail("ACQUISITION_RECORD_INVALID", "refusing to persist an invalid accounting record");
  }
  const directory = path.dirname(ledgerPath);
  fs.mkdirSync(directory, { recursive: true });
  const isNew = !fs.existsSync(ledgerPath);
  const descriptor = fs.openSync(ledgerPath, "a", 0o600);
  try {
    const bytes = Buffer.from(`${JSON.stringify(record)}\n`, "utf8");
    let offset = 0;
    while (offset < bytes.length) {
      const written = fs.writeSync(descriptor, bytes, offset, bytes.length - offset);
      if (!Number.isSafeInteger(written) || written < 1) {
        throw fail("ACQUISITION_PERSISTENCE_FAILED", "accounting append made no progress");
      }
      offset += written;
    }
    fs.fsyncSync(descriptor);
  } finally {
    fs.closeSync(descriptor);
  }
  if (!isNew) return;
  // A file's own fsync does not make its directory entry durable, so the very
  // first record of a ledger needs the parent synced too.
  const directoryDescriptor = fs.openSync(directory, fs.constants.O_RDONLY);
  try {
    fs.fsyncSync(directoryDescriptor);
  } finally {
    fs.closeSync(directoryDescriptor);
  }
}

const START_KEYS = new Set(["type", "at", "campaign", "host", "transport"]);
const BROWSER_KEYS = new Set(["type", "at", "campaign", "seconds", "surface"]);
// What a caller may contribute to a record. `type`, `at`, `campaign` and
// `seconds` are this module's to decide, never a caller's to supply.
const START_DETAIL_KEYS = new Set(["host", "transport"]);
const BROWSER_DETAIL_KEYS = new Set(["surface"]);
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/;

/**
 * Whether one parsed line is an accounting record this ledger recognises.
 *
 * Parsing as JSON is not the same as being accounting. A record with an
 * unknown type, a missing timestamp, or `seconds` that is negative, NaN or
 * non-finite would otherwise pass straight through — and the last of those is
 * the dangerous one, because `total + NaN` is NaN and every ceiling comparison
 * against NaN is false, so a single malformed line would silently remove the
 * browser ceiling. Own-property checks are used throughout, so a
 * `__proto__` key in the JSON cannot dress one record up as another.
 */
function validateRecord(record) {
  if (record === null || typeof record !== "object" || Array.isArray(record)) return null;
  const own = (key) => Object.hasOwn(record, key);
  const type = own("type") ? record.type : null;
  // Shape and instant. "2026-99-99T99:99:99.999Z" has the right shape and is
  // not a time, and accounting that cannot be placed in time is not accounting.
  if (!own("at") || typeof record.at !== "string" || !ISO.test(record.at)) return null;
  const at = Date.parse(record.at);
  if (!Number.isFinite(at) || new Date(at).toISOString() !== record.at) return null;
  if (!own("campaign") || typeof record.campaign !== "string" || record.campaign.length === 0) return null;
  const keys = Object.keys(record);
  if (type === START) {
    if (keys.some((key) => !START_KEYS.has(key))) return null;
    if (own("host") && record.host !== null && typeof record.host !== "string") return null;
    if (own("transport") && record.transport !== null && typeof record.transport !== "string") return null;
    return { kind: START };
  }
  if (type === BROWSER) {
    if (keys.some((key) => !BROWSER_KEYS.has(key))) return null;
    if (!own("seconds") || typeof record.seconds !== "number"
      || !Number.isFinite(record.seconds) || record.seconds < 0) return null;
    if (own("surface") && record.surface !== null && typeof record.surface !== "string") return null;
    return { kind: BROWSER, seconds: record.seconds };
  }
  return null;
}

// The critical section is a bounded file read and one append. Contenders wait
// briefly, then refuse; elapsed time never authorizes automatic lock removal.
const LOCK_WAIT_MS = 2_000;

function sleepBriefly(milliseconds) {
  // A real synchronous pause: the critical section must not be left by yielding
  // to this process's own event loop while another process holds the lock.
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, milliseconds);
}

/**
 * Run `critical` while holding exclusive ownership of one ledger.
 *
 * `mkdir` is the atomic primitive — the same exactly-one-writer-wins idiom this
 * repository already uses for immutable artifacts — so the winner is decided by
 * the filesystem rather than by any check this process performs.
 *
 * **A held lock is never broken automatically, and that is deliberate.** The
 * obvious convenience — decide a lock is stale, delete it, take it — cannot be
 * made safe here: deciding and deleting are separate steps, so two contenders
 * that both judge the same abandoned lock will both delete, the second removing
 * the lock the first just took, and both enter the critical section. An
 * independent probe reached 301 starts against a 300 ceiling exactly that way.
 * The same flaw runs in reverse on release, where an unconditional remove can
 * delete somebody else's lock.
 *
 * So a lock left behind by a crash **denies** allowance until a person removes
 * it. That is the conservative direction and the one this grant requires: a
 * crash must never hand out allowance, and an operator clearing a lock they can
 * see no process holding is a smaller risk than two processes silently sharing
 * the last start. The refusal names the path so that is actionable.
 *
 * Release also checks the random token written by this owner immediately after
 * acquisition. A cooperating contender cannot replace a held lock because its
 * exclusive `mkdir` fails; if some external actor nevertheless replaces the
 * directory, the changed token makes release leave that successor lock alone.
 */
function withLedgerLock(ledgerPath, critical, { retainOnFailure = false } = {}) {
  const lockPath = `${ledgerPath}.lock`;
  const ownerToken = crypto.randomUUID();
  const deadline = Date.now() + LOCK_WAIT_MS;
  for (;;) {
    try {
      fs.mkdirSync(path.dirname(lockPath), { recursive: true });
      fs.mkdirSync(lockPath);
      break;
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
      if (Date.now() > deadline) {
        throw fail("ACQUISITION_LOCK_HELD",
          `another process holds the accounting lock at ${lockPath};`
          + " if no acquisition is running, remove that directory to release the grant");
      }
      sleepBriefly(5);
    }
  }
  let completed = false;
  try {
    fs.writeFileSync(path.join(lockPath, "owner.json"),
      JSON.stringify({ pid: process.pid, at: new Date().toISOString(), token: ownerToken }), { mode: 0o600 });
    const result = critical();
    completed = true;
    return result;
  } finally {
    let pending = false;
    try { pending = Boolean(JSON.parse(fs.readFileSync(path.join(lockPath, 'owner.json'))).pending); } catch { pending = retainOnFailure; }
    if (!(retainOnFailure && !completed && pending)) {
    try {
      const owner = JSON.parse(fs.readFileSync(path.join(lockPath, "owner.json"), "utf8"));
      if (owner?.token === ownerToken) fs.rmSync(lockPath, { recursive: true, force: true });
    } catch {
      // Leaving it is the conservative failure: the next caller refuses rather
      // than proceeding against accounting nobody is guarding.
    }
    }
  }
}

/**
 * The ledger's canonical identity.
 *
 * Exclusion keyed on a path *spelling* is no exclusion at all: two names for one
 * file — a symlink, a differently-spelled parent — yield two disjoint locks and
 * both processes proceed. Symlinks are resolved so aliases share one lock. A
 * hardlink to the same inode under a different name is not resolvable this way
 * and remains the operator's responsibility, as the path pinning itself is.
 */
function canonicalPathIdentity(absolute, seen) {
  if (seen.has(absolute)) {
    throw fail("ACQUISITION_LEDGER_IDENTITY_UNRESOLVED", `ledger path contains a symlink cycle at ${absolute}`);
  }
  seen.add(absolute);
  try {
    return fs.realpathSync(absolute);
  } catch (error) {
    if (error?.code !== "ENOENT" && error?.code !== "ELOOP") throw error;
  }

  try {
    const entry = fs.lstatSync(absolute);
    if (entry.isSymbolicLink()) {
      const target = fs.readlinkSync(absolute);
      return canonicalPathIdentity(path.resolve(path.dirname(absolute), target), seen);
    }
    throw fail("ACQUISITION_LEDGER_IDENTITY_UNRESOLVED", `cannot resolve ledger identity at ${absolute}`);
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }

  const parent = path.dirname(absolute);
  if (parent === absolute) return absolute;
  return path.join(canonicalPathIdentity(parent, seen), path.basename(absolute));
}

function canonicalLedgerPath(ledgerPath) {
  if (typeof ledgerPath !== "string" || ledgerPath.length === 0) {
    throw fail("ACQUISITION_LEDGER_INVALID", "ledger path must be a non-empty string");
  }
  return canonicalPathIdentity(path.resolve(ledgerPath), new Set());
}

export function readAcquisitionLedger(ledgerPath) {
  let text = "";
  try {
    text = fs.readFileSync(ledgerPath, "utf8");
  } catch (error) {
    if (error?.code !== "ENOENT") throw normalizeAccountingFailure(error, "accounting ledger read");
  }
  const records = [];
  let malformed = 0;
  let starts = 0;
  let reportedBrowserSeconds = 0;
  if (text !== "" && !text.endsWith("\n")) malformed += 1;
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    let parsed;
    try {
      parsed = JSON.parse(line);
    } catch {
      // A torn append is the one thing that must never be read as "cheaper than
      // it was". It is counted as an unreadable line and reported.
      malformed += 1;
      continue;
    }
    const validated = validateRecord(parsed);
    if (validated === null) {
      malformed += 1;
      continue;
    }
    records.push(parsed);
    if (validated.kind === START) starts += 1;
    else reportedBrowserSeconds += validated.seconds;
  }
  // Per-record finiteness is not enough: two finite maxima sum to Infinity, and
  // a total that is not a number is unreadable accounting, not a large one.
  if (!Number.isFinite(reportedBrowserSeconds)) {
    return { records, malformed: malformed + 1, starts, reportedBrowserSeconds: 0 };
  }
  return { records, malformed, starts, reportedBrowserSeconds };
}

export function acquisitionState(ledgerPath) {
  const ledger = readAcquisitionLedger(ledgerPath);
  const ceilings = acquisitionCeilingsForLedger(ledgerPath);
  const accountingKnown = ledger.malformed === 0;
  return {
    ledgerPath,
    accountingKnown,
    starts: ledger.starts,
    remainingStarts: accountingKnown
      ? Math.max(0, ceilings.requestStarts - ledger.starts)
      : null,
    // Named for what it is: what callers reported, not what was measured.
    reportedBrowserSeconds: ledger.reportedBrowserSeconds,
    remainingReportedBrowserSeconds: accountingKnown
      ? Math.max(0, ceilings.browserSeconds - ledger.reportedBrowserSeconds)
      : null,
    malformedLines: ledger.malformed,
    ceilings,
  };
}

const PILOT_PREFIX = "approved-option-b-supervised-pilot-20260912-group-";
const PILOT_BASELINE_HASH = "7595f1ca65b4f5dbbc4b2576e4810d4e0146f2b634264f5e70f1471efcf87525";
const digest = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
function pilotLedgerBytes(resolved, qualification) {
  if (resolved !== APPROVED_ACQUISITION_LEDGER && !(qualification === true
    && resolved.startsWith(fs.realpathSync(osTemporaryDirectory()) + path.sep)
    && resolved.split(path.sep).some(part => part.startsWith("bounded-offline-")))) {
    throw fail("ACQUISITION_PILOT_LEDGER_UNAUTHORIZED", "bounded ledger must be the approved ledger or an isolated offline qualification copy");
  }
  const stat = fs.lstatSync(resolved);
  if (!stat.isFile() || stat.nlink !== 1) throw fail("ACQUISITION_LEDGER_IDENTITY_UNRESOLVED", "regular single-link ledger required");
  const bytes = fs.readFileSync(resolved);
  validateApprovedLedgerBaseline(bytes);
  let end = 0;
  for (let i = 0; i < 429; i++) { end = bytes.indexOf(10, end) + 1; if (!end) throw fail("ACQUISITION_GRANT_CONTINUITY_FAILED", "pilot baseline missing"); }
  if (digest(bytes.subarray(0, end)) !== PILOT_BASELINE_HASH) throw fail("ACQUISITION_GRANT_CONTINUITY_FAILED", "429-start pilot prefix differs");
  return { bytes, stat };
}
function osTemporaryDirectory() { return os.tmpdir(); }

/** One durable START in the existing ledger, never a second accounting truth.
 * Qualification copies cannot be selected by the operational runner; its offline
 * branch installs deterministic transport before permitting this option.
 */
export function admitBoundedWatcherStart({ ledgerPath, groupIndex, request, qualification = false, identity } = {}) {
  const resolved = canonicalLedgerPath(ledgerPath);
  if (!Number.isSafeInteger(groupIndex) || groupIndex < 0 || groupIndex > 9
    || !request || !/^[a-f0-9-]{36}$/.test(request.requestId || "")
    || !/^[a-f0-9]{64}$/.test(request.manifestDigest || "")
    || !/^[a-f0-9]{40}$/.test(request.appSnapshotCommit || "")
    || typeof request.sourceId !== "string" || !request.sourceId
    || typeof request.attemptId !== "string" || !request.attemptId
    || new URL(request.url).protocol !== "https:") throw fail("ACQUISITION_PILOT_INPUT_INVALID", "exact dispatch identity required");
  return withLedgerLock(resolved, () => {
    const { bytes, stat } = pilotLedgerBytes(resolved, qualification);
    if (identity && (identity.dev !== stat.dev || identity.ino !== stat.ino)) throw fail("ACQUISITION_LEDGER_IDENTITY_UNRESOLVED", "ledger replaced since authority validation");
    const committed = readAcquisitionLedger(resolved);
    if (committed.malformed) throw fail("ACQUISITION_ACCOUNTING_UNREADABLE", "torn or malformed ledger; dispatch refused");
    const campaign = PILOT_PREFIX + groupIndex;
    const pilot = committed.records.filter(r => r.type === START && r.campaign.startsWith(PILOT_PREFIX));
    if (committed.starts >= 600) throw fail("ACQUISITION_CEILING_REACHED", "global 600 starts exhausted");
    if (pilot.length >= 50) throw fail("ACQUISITION_PILOT_CEILING_REACHED", "pilot 50 starts exhausted");
    if (pilot.filter(r => r.campaign === campaign).length >= 5) throw fail("ACQUISITION_SOURCE_CEILING_REACHED", "source cumulative five starts exhausted");
    const bindingBytes = Buffer.from(JSON.stringify(request));
    const record = { type: START, at: new Date().toISOString(), campaign,
      host: new URL(request.url).hostname, transport: "watcher-pinned-https:" + digest(bindingBytes) };
    const recordBytes = Buffer.from(JSON.stringify(record) + "\n");
    // The existing lock is a pending append journal, not evidence of refunded
    // allowance. Crash/failure retains it until an operator completes these bytes.
    const ownerPath = path.join(resolved + ".lock", "owner.json");
    const owner = JSON.parse(fs.readFileSync(ownerPath));
    const pending = { ...owner, pending: { offset: bytes.length, prefixHash: digest(bytes),
      recordBase64: recordBytes.toString("base64") } };
    const fd = fs.openSync(ownerPath, "w");
    try { fs.writeFileSync(fd, JSON.stringify(pending)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    const lockFd = fs.openSync(resolved + ".lock", "r");
    try { fs.fsyncSync(lockFd); } finally { fs.closeSync(lockFd); }
    appendRecord(resolved, record);
    return { ledgerPath: resolved, offset: bytes.length, recordHash: digest(recordBytes), request: structuredClone(request) };
  }, { retainOnFailure: true });
}

/** Explicit completion of an uncertain append. Never truncate or refund.
 * No transport/receipt is resumed from this consumed reservation.
 */
export function recoverBoundedWatcherAppend({ ledgerPath, ownerToken, qualification = false } = {}) {
  const resolved = canonicalLedgerPath(ledgerPath);
  pilotLedgerBytes(resolved, qualification);
  const ownerPath = path.join(resolved + ".lock", "owner.json");
  const owner = JSON.parse(fs.readFileSync(ownerPath));
  if (owner.token !== ownerToken || !owner.pending) throw fail("ACQUISITION_RECOVERY_REFUSED", "exact abandoned lock owner and pending append required");
  if (!qualification) throw fail('ACQUISITION_RECOVERY_AUTHORITY_REQUIRED', 'operational recovery requires separately authorized protected repair; this private API qualifies disposable recovery only');
  try { process.kill(owner.pid, 0); throw fail('ACQUISITION_RECOVERY_LIVE_WRITER', 'LIVE_WRITER: recovery cannot race the admission owner'); }
  catch (error) { if (error.code !== 'ESRCH') throw error; }
  const claim = path.join(resolved + '.lock', 'recovery');
  try { fs.mkdirSync(claim); } catch { throw fail('ACQUISITION_RECOVERY_REFUSED', 'another recovery holds the original lock'); }
  if (JSON.parse(fs.readFileSync(ownerPath)).token !== ownerToken) throw fail('ACQUISITION_RECOVERY_REFUSED', 'original lock changed');
  const bytes = fs.readFileSync(resolved), pending = owner.pending;
  const record = Buffer.from(pending.recordBase64, "base64");
  if (!Number.isSafeInteger(pending.offset) || digest(bytes.subarray(0, pending.offset)) !== pending.prefixHash
    || !record.toString().endsWith("\n") || validateRecord(JSON.parse(record)) === null
    || bytes.length < pending.offset || bytes.length > pending.offset + record.length
    || !bytes.subarray(pending.offset).equals(record.subarray(0, bytes.length - pending.offset))) {
    throw fail("ACQUISITION_RECOVERY_REFUSED", "pending bytes do not exactly extend retained ledger");
  }
  const fd = fs.openSync(resolved, "a");
  try {
    const suffix = record.subarray(bytes.length - pending.offset);
    let offset = 0;
    while (offset < suffix.length) { const n = fs.writeSync(fd, suffix, offset, suffix.length - offset); if (!n) throw fail("ACQUISITION_RECOVERY_REFUSED", "write made no progress"); offset += n; }
    fs.fsyncSync(fd);
  } finally { fs.closeSync(fd); }
  if (JSON.parse(fs.readFileSync(ownerPath)).token !== ownerToken) throw fail("ACQUISITION_RECOVERY_REFUSED", "lock owner changed");
  fs.rmSync(resolved + ".lock", { recursive: true });
  return { consumed: true, transportResumed: false, offset: pending.offset, recordHash: digest(record) };
}

/**
 * Install cumulative accounting on this process's outbound HTTPS.
 *
 * Per-start admission is serialized across processes by a lock beside the
 * ledger; that is the only cross-process guarantee. `planLocalAllowance` is a
 * planning convenience within this process and is documented as such where it
 * is defined.
 */
export function installAcquisitionAccounting({
  ledgerPath = process.env[LEDGER_ENVIRONMENT_VARIABLE],
  campaign = "unnamed",
} = {}) {
  if (!ledgerPath) throw fail("ACQUISITION_LEDGER_UNSET", `${LEDGER_ENVIRONMENT_VARIABLE} must name the cumulative grant ledger`);
  if (typeof campaign !== "string" || campaign.length === 0) {
    throw fail("ACQUISITION_CAMPAIGN_INVALID", "campaign must be a non-empty string");
  }
  if (activeInstallation !== null) {
    throw fail("ACQUISITION_ACCOUNTING_ALREADY_INSTALLED",
      `accounting is already installed for ${activeInstallation}; restore it before installing again`);
  }
  let resolved;
  try {
    resolved = canonicalLedgerPath(ledgerPath);
  } catch (error) {
    throw normalizeAccountingFailure(error, "accounting ledger identity resolution");
  }
  const opening = readAcquisitionLedger(resolved);
  if (opening.malformed > 0) {
    // Accounting nobody can read is not accounting that says the grant is
    // unspent. Refuse rather than resume against an unknown count.
    throw fail("ACQUISITION_ACCOUNTING_UNREADABLE",
      `${resolved} carries ${opening.malformed} unreadable lines; acquisition is refused`);
  }
  acquisitionCeilingsForLedger(resolved);
  activeInstallation = resolved;
  let outstanding = 0;
  const realRequest = { https: https.request, http: http.request };
  const realGet = { https: https.get, http: http.get };
  const realFetch = globalThis.fetch;

  /**
   * Admit one start, or refuse.
   *
   * The committed count is re-read from the ledger every time rather than kept
   * in a variable. Holding it in memory made two processes sharing one ledger
   * each believe the opening count was still current, so between them they
   * could pass the ceiling while both thought they were inside it. Re-reading
   * costs a bounded file read per request and closes that.
   */
  const admit = (detail) => {
    // Read, validate, decide and append as one serialized step. Splitting them
    // is exactly the interleaving that let two processes spend the same final
    // start, and no amount of re-reading outside a lock closes it.
    try {
      withLedgerLock(resolved, () => {
        const committed = readAcquisitionLedger(resolved);
        const ceilings = acquisitionCeilingsForLedger(resolved);
        if (committed.malformed > 0) {
          throw fail("ACQUISITION_ACCOUNTING_UNREADABLE",
            `${resolved} became unreadable mid-pass; acquisition is refused`);
        }
        if (committed.starts >= ceilings.requestStarts) {
          throw fail("ACQUISITION_CEILING_REACHED",
            `grant ceiling of ${ceilings.requestStarts} request starts is exhausted`);
        }
        // Caller annotation first; this module's authoritative fields last, so
        // they cannot be overwritten however the annotation is spelled.
        appendRecord(resolved, {
          ...validatedDetail(detail, START_DETAIL_KEYS, "start detail"),
          type: START,
          at: new Date().toISOString(),
          campaign,
        });
      });
    } catch (error) {
      throw normalizeAccountingFailure(error, "request-start accounting");
    }
  };

  const hostOf = (input, options) => {
    if (typeof input === "string" || input instanceof URL) {
      try {
        return new URL(String(input)).hostname;
      } catch {
        return null;
      }
    }
    return (typeof options === "object" ? options?.hostname : null)
      ?? (typeof input === "object" ? input?.hostname : null) ?? null;
  };

  for (const [scheme, module] of [["https", https], ["http", http]]) {
    module.request = function countedRequest(input, options, callback) {
      admit({ host: hostOf(input, options), transport: `${scheme}.request` });
      return realRequest[scheme].call(module, input, options, callback);
    };
    // Node's `get` calls the module-local `request`, not the exported property,
    // so patching `request` alone leaves `get` uncounted.
    module.get = function countedGet(input, options, callback) {
      admit({ host: hostOf(input, options), transport: `${scheme}.get` });
      return realGet[scheme].call(module, input, options, callback);
    };
  }

  globalThis.fetch = async function countedFetch(input, init) {
    const redirect = init?.redirect ?? (input instanceof Request ? input.redirect : undefined) ?? "follow";
    if (redirect !== "manual" && redirect !== "error") {
      // Undici follows redirects below this wrapper, so those hops would never
      // be counted. Refusing is the only honest option that keeps the ceiling
      // meaningful; a caller that wants the chain follows it a hop at a time.
      throw fail("ACQUISITION_REDIRECT_MODE_UNCOUNTABLE",
        "fetch must use redirect \"manual\" or \"error\" so every hop is counted against the grant");
    }
    const target = input instanceof Request ? input.url : String(input);
    admit({ host: (() => {
      try {
        return new URL(target).hostname;
      } catch {
        return null;
      }
    })(), transport: "fetch" });
    return realFetch.call(globalThis, input, init);
  };

  return Object.freeze({
    ledgerPath: resolved,
    state: () => acquisitionState(resolved),
    /**
     * A **process-local** planning check, and nothing more.
     *
     * It refuses to begin a logical acquisition this process cannot finish
     * within the grant as it stands right now — which is what stops a redirect
     * chain from discovering halfway through that the allowance is gone. It
     * writes nothing, holds nothing durable, and another process may consume
     * the same allowance a moment later. The only guarantee that crosses
     * processes is per-start admission above, which is serialized.
     *
     * It is named `planLocalAllowance` rather than `reserve` because a method
     * called reserve that reserves nothing outside its own process is worse
     * than no method at all.
     */
    planLocalAllowance(worstCase, reason) {
      if (!Number.isSafeInteger(worstCase) || worstCase < 1) {
        throw fail("ACQUISITION_PLAN_INVALID", "worst-case hop count must be a positive integer");
      }
      let ledger;
      let ceilings;
      try {
        ledger = readAcquisitionLedger(resolved);
        ceilings = acquisitionCeilingsForLedger(resolved);
      } catch (error) {
        throw normalizeAccountingFailure(error, "local allowance accounting");
      }
      if (ledger.malformed > 0) {
        throw fail("ACQUISITION_ACCOUNTING_UNREADABLE",
          `${resolved} became unreadable mid-pass; local allowance is unknown`);
      }
      const committed = ledger.starts;
      if (committed + outstanding + worstCase > ceilings.requestStarts) {
        throw fail("ACQUISITION_CEILING_REACHED",
          `planning ${worstCase} starts for ${reason} would exceed the grant ceiling`
          + ` (${committed} consumed, ${outstanding} planned locally, ${ceilings.requestStarts} granted)`);
      }
      outstanding += worstCase;
      let open = true;
      return {
        release() {
          if (!open) return;
          open = false;
          outstanding -= worstCase;
        },
      };
    },
    /**
     * Active browser time **as reported by a caller**, held to the same grant.
     *
     * Nothing here measures a browser. This records a figure somebody hands it,
     * under the same ceiling and the same lock, and the state it returns is
     * named `reportedBrowserSeconds` so a reader cannot mistake it for a
     * measurement.
     */
    recordReportedBrowserSeconds(seconds, detail = {}) {
      if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds < 0) {
        throw fail("ACQUISITION_BROWSER_TIME_INVALID",
          "reported browser seconds must be a finite non-negative number");
      }
      // Refused before the lock is taken, so a bad annotation cannot leave a
      // line the validator will reject for the rest of the grant.
      const safeDetail = validatedDetail(detail, BROWSER_DETAIL_KEYS, "browser detail");
      try {
        withLedgerLock(resolved, () => {
          const committed = readAcquisitionLedger(resolved);
          const ceilings = acquisitionCeilingsForLedger(resolved);
          if (committed.malformed > 0) {
            throw fail("ACQUISITION_ACCOUNTING_UNREADABLE",
              `${resolved} became unreadable mid-pass; acquisition is refused`);
          }
          if (committed.reportedBrowserSeconds + seconds > ceilings.browserSeconds) {
            throw fail("ACQUISITION_CEILING_REACHED",
              `recording ${seconds}s would exceed the granted ${ceilings.browserSeconds}s of active browser time`);
          }
          appendRecord(resolved, {
            ...safeDetail,
            type: BROWSER,
            at: new Date().toISOString(),
            campaign,
            seconds,
          });
        });
      } catch (error) {
        throw normalizeAccountingFailure(error, "browser-time accounting");
      }
    },
    /**
     * Return the process to uncounted transports.
     *
     * Deliberately public, because a long-lived process must be able to stop
     * counting when its campaign ends — and deliberately explicit, because any
     * traffic after it is outside the grant's accounting.
     */
    restore() {
      if (activeInstallation === null) return;
      activeInstallation = null;
      // Local plans belong to the installation that made them.
      outstanding = 0;
      https.request = realRequest.https;
      http.request = realRequest.http;
      https.get = realGet.https;
      http.get = realGet.http;
      globalThis.fetch = realFetch;
    },
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // `indexOf` returns -1 when the flag is absent, and argv[0] is the node
  // binary — reading that as the ledger reported an untouched grant for a
  // ledger that had already been spent. Under-reporting consumption is the one
  // failure this file exists to prevent, so the flag is read explicitly.
  const flagIndex = process.argv.indexOf("--ledger");
  const flagValue = flagIndex >= 0 ? process.argv[flagIndex + 1] : null;
  // The explicit flag wins. A stale environment variable silently overriding
  // an operator's `--ledger` is the same class of mistake as reading argv[0]:
  // it reports one ledger's count while another is being spent.
  const ledgerPath = flagValue || process.env[LEDGER_ENVIRONMENT_VARIABLE];
  if (!ledgerPath || ledgerPath.startsWith("--")) {
    process.stderr.write(`${LEDGER_ENVIRONMENT_VARIABLE} or --ledger is required\n`);
    process.exitCode = 1;
  } else {
    const state = acquisitionState(canonicalLedgerPath(ledgerPath));
    process.stdout.write(`${JSON.stringify(state, null, 2)}\n`);
    // Unreadable accounting is never reported as spare allowance.
    if (state.malformedLines > 0) process.exitCode = 1;
  }
}
