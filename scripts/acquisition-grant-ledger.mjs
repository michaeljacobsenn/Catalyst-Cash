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

import { admitGeneralFreshnessReservation } from "./acquisition-freshness-reservation.mjs";
import { enforceCatalogRefreshAdmission, transportHostOf } from "./catalog-refresh-grant-policy.mjs";
import { AsyncLocalStorage } from "node:async_hooks";
import { types } from "node:util";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { acquisitionCeilingsForLedger, ORIGINAL_ACQUISITION_CEILINGS } from "./acquisition-approved-extension.mjs";
import { createBoundedWatcherAdmission } from "./a6-bounded-watcher-admission.mjs";

/** Original ceilings; only the explicitly scoped approved extension differs. */
export const GRANT_CEILINGS = ORIGINAL_ACQUISITION_CEILINGS;

export const LEDGER_ENVIRONMENT_VARIABLE = "CC_ACQUISITION_LEDGER";

const START = "START";
const BROWSER = "BROWSER";

// One installation per process. Installing twice would wrap the wrapper, so a
// single request would append two starts — over-reporting, which is safer than
// the reverse but still a false count. Refusing keeps the number exact.
let activeInstallation = null;
// Accounted request schedulers that are open in this process. Process-wide accounting and a
// scheduler never run together, in either order, so no start is counted twice.
const liveSchedulers = new Set();
// The admission a transport start is running under, bound to the admitted attempt's own async
// context: a slot is visible only inside the attempt it was admitted for.
const admissionSlots = new AsyncLocalStorage();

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

// New acquisition metadata is structural only. It creates no grant, permit or caller START annotation.
const PROSPECTIVE_START_KEYS = ["type", "at", "campaign", "host", "transport", "acquisition"];
const PROSPECTIVE_ACQUISITION_KEYS = ["schemaVersion", "windowId", "recordSha256", "policySha256",
  "phase", "initialUrl", "url", "method", "attemptId", "ordinal"];
const PROSPECTIVE_PHASES = new Set(["integration", "registrationOnePay", "registrationPayPal", "anchor", "scoped"]);
function snapshotPlainData(value, keys) {
  if (types.isProxy(value) || !value || Object.getPrototypeOf(value) !== Object.prototype
    || Reflect.ownKeys(value).length !== keys.length) return null;
  const descriptors = Object.getOwnPropertyDescriptors(value);
  if (!keys.every(key => Object.hasOwn(descriptors, key) && descriptors[key].enumerable
    && Object.hasOwn(descriptors[key], "value"))) return null;
  return Object.fromEntries(keys.map(key => [key, descriptors[key].value]));
}
function canonicalAcquisitionUrl(value) {
  if (typeof value !== "string" || value.length > 8192) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && !url.port && !url.hash
      && url.toString() === value ? url : null;
  } catch { return null; }
}
function validateProspectiveStart(record) {
  const row = snapshotPlainData(record, PROSPECTIVE_START_KEYS);
  if (!row) return null;
  const acquisition = snapshotPlainData(row.acquisition, PROSPECTIVE_ACQUISITION_KEYS);
  const initial = canonicalAcquisitionUrl(acquisition?.initialUrl), url = canonicalAcquisitionUrl(acquisition?.url);
  const at = typeof row.at === "string" ? Date.parse(row.at) : NaN;
  if (row.type !== START || !Number.isFinite(at) || new Date(at).toISOString() !== row.at
    || typeof row.campaign !== "string" || !row.campaign.length || row.campaign.length > 256
    || !acquisition || acquisition.schemaVersion !== 1
    || typeof acquisition.windowId !== "string"
    || !/^approved-prospective-freshness-window-[A-Za-z0-9._:-]{1,120}$/.test(acquisition.windowId)
    || !["recordSha256", "policySha256"].every(key => typeof acquisition[key] === "string" && /^[a-f0-9]{64}$/.test(acquisition[key]))
    || !PROSPECTIVE_PHASES.has(acquisition.phase) || !["HEAD", "GET"].includes(acquisition.method)
    || typeof acquisition.attemptId !== "string" || !/^[a-f0-9]{32}$/.test(acquisition.attemptId) || !Number.isSafeInteger(acquisition.ordinal)
    || acquisition.ordinal < 1 || !initial || !url || row.host !== url.hostname
    || (acquisition.ordinal === 1 && acquisition.url !== acquisition.initialUrl)) return null;
  // Existing transport markers remain intact for their original evidence and reservation readers.
  if (acquisition.phase === "scoped") {
    if (typeof row.transport !== "string" || !/^watcher-pinned-https:[a-f0-9]{64}$/.test(row.transport)) return null;
  } else if (row.transport !== accountedStartAttribution(acquisition.attemptId, acquisition.ordinal)) return null;
  return { kind: START };
}
// Shared pure recognition for retained bytes; never admission or approval authentication.
export { validateRecord as validateAcquisitionRecord };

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
  if (types.isProxy(record)) return null;
  if (record === null || typeof record !== "object" || Array.isArray(record)) return null;
  if (Object.hasOwn(record, "acquisition")) return validateProspectiveStart(record);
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

const boundedWatcherAdmission = createBoundedWatcherAdmission({
  canonicalLedgerPath, withLedgerLock, readAcquisitionLedger, appendRecord, validateRecord, fail, startType: START,
});
export const { admitBoundedWatcherStart, recoverBoundedWatcherAppend, safeAcquisitionLedgerAggregate } = boundedWatcherAdmission;

/**
 * Install cumulative accounting on this process's outbound HTTPS.
 *
 * Per-start admission is serialized across processes by a lock beside the
 * ledger; that is the only cross-process guarantee. `planLocalAllowance` is a
 * planning convenience within this process and is documented as such where it
 * is defined.
 */
// Installation-local attribution is accounting metadata, never acquisition authority.
// The existing grant/reservation checks and one locked append still decide every START.
function ownedFullLedgerSnapshot(ledgerPath, identity = null) {
  const fd = fs.openSync(ledgerPath, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const before = fs.fstatSync(fd), named = fs.lstatSync(ledgerPath);
    const same = value => value.dev === before.dev && value.ino === before.ino && value.uid === before.uid
      && value.mode === before.mode && value.nlink === 1;
    if (!before.isFile() || before.nlink !== 1 || before.uid !== process.getuid() || (before.mode & 0o077)
      || before.size > 16 * 1024 * 1024 || !same(named)
      || identity && !same(identity)) throw fail("ACQUISITION_OWNED_FULL_LEDGER_CHANGED", "owned ledger identity is not stable");
    const bytes = fs.readFileSync(fd), after = fs.fstatSync(fd);
    if (!same(after) || !same(fs.lstatSync(ledgerPath)) || after.size !== before.size
      || after.mtimeMs !== before.mtimeMs || bytes.length !== before.size)
      throw fail("ACQUISITION_OWNED_FULL_LEDGER_CHANGED", "owned ledger changed during read");
    const text = bytes.toString("utf8");
    if (!Buffer.from(text, "utf8").equals(bytes) || text && !text.endsWith("\n"))
      throw fail("ACQUISITION_OWNED_FULL_LEDGER_CHANGED", "owned ledger encoding or ending is invalid");
    const records = text === "" ? [] : text.slice(0, -1).split("\n").map(line => {
      let row;
      try { row = JSON.parse(line); } catch { throw fail("ACQUISITION_OWNED_FULL_LEDGER_CHANGED", "owned ledger JSON is invalid"); }
      if (validateRecord(row) === null) throw fail("ACQUISITION_OWNED_FULL_LEDGER_CHANGED", "owned ledger record is invalid");
      return row;
    });
    return { bytes, records, starts: records.filter(row => row.type === START).length,
      identity: { dev: before.dev, ino: before.ino, uid: before.uid, mode: before.mode, nlink: before.nlink } };
  } finally { fs.closeSync(fd); }
}

export function installAcquisitionAccounting({
  ledgerPath = process.env[LEDGER_ENVIRONMENT_VARIABLE],
  campaign = "unnamed", requireOwnedFullAttempt = false,
} = {}) {
  if (typeof requireOwnedFullAttempt !== "boolean")
    throw fail("ACQUISITION_OWNED_FULL_MODE_INVALID", "owned FULL mode must be boolean");
  if (!ledgerPath) throw fail("ACQUISITION_LEDGER_UNSET", `${LEDGER_ENVIRONMENT_VARIABLE} must name the cumulative grant ledger`);
  if (typeof campaign !== "string" || campaign.length === 0) {
    throw fail("ACQUISITION_CAMPAIGN_INVALID", "campaign must be a non-empty string");
  }
  if (activeInstallation !== null) {
    throw fail("ACQUISITION_ACCOUNTING_ALREADY_INSTALLED",
      `accounting is already installed for ${activeInstallation}; restore it before installing again`);
  }
  if (liveSchedulers.size > 0) {
    throw fail("ACQUISITION_SCHEDULER_ACTIVE",
      "an accounted request scheduler is open in this process; close it before installing process-wide accounting");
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
  const ownedFull = requireOwnedFullAttempt ? withLedgerLock(resolved, () => {
    const baseline = ownedFullLedgerSnapshot(resolved);
    if (baseline.starts !== opening.starts) throw fail("ACQUISITION_OWNED_FULL_LEDGER_CHANGED", "opening count changed");
    return { phase: "UNBOUND", fullAttemptId: null, attributionId: null, appendedStarts: 0, committedBytes: baseline.bytes, baseline };
  }) : null;
  let restored = false;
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
        enforceCatalogRefreshAdmission(resolved, committed, detail.host);
        admitGeneralFreshnessReservation(resolved, committed.records, campaign);
        const safeDetail = validatedDetail(detail, START_DETAIL_KEYS, "start detail");
        let ordinal = null;
        if (ownedFull) {
          if (ownedFull.phase !== "BOUND") throw fail("ACQUISITION_OWNED_FULL_NOT_BOUND", "owned FULL is not bound or is terminal");
          const current = ownedFullLedgerSnapshot(resolved, ownedFull.baseline.identity);
          if (!current.bytes.equals(ownedFull.committedBytes)
            || current.starts !== committed.starts) throw fail("ACQUISITION_OWNED_FULL_LEDGER_CHANGED", "owned prefix or count changed");
          const suffix = current.records.slice(ownedFull.baseline.records.length);
          if (suffix.length !== ownedFull.appendedStarts || suffix.some((row, index) => row.type !== START || row.campaign !== campaign
            || row.transport !== accountedStartAttribution(ownedFull.attributionId, index + 1)))
            throw fail("ACQUISITION_OWNED_FULL_SUFFIX_CHANGED", "every new START must belong to this FULL in order");
          ordinal = suffix.length + 1;
          if (ordinal > 4) throw fail("ACQUISITION_OWNED_FULL_ALLOWANCE_EXCEEDED", "owned two-source FULL is limited to four starts");
          safeDetail.transport = accountedStartAttribution(ownedFull.attributionId, ordinal);
        }
        const record = { ...safeDetail, type: START, at: new Date().toISOString(), campaign };
        appendRecord(resolved, record);
        if (ownedFull) {
          const expected = Buffer.concat([ownedFull.committedBytes, Buffer.from(JSON.stringify(record) + "\n")]);
          const persisted = ownedFullLedgerSnapshot(resolved, ownedFull.baseline.identity);
          if (!persisted.bytes.equals(expected))
            throw fail("ACQUISITION_OWNED_FULL_LEDGER_CHANGED", "owned append did not preserve the committed ledger");
          ownedFull.committedBytes = expected; ownedFull.appendedStarts = ordinal;
        }
      });
    } catch (error) {
      if (ownedFull && ownedFull.phase !== "CLOSED") ownedFull.phase = "REFUSED";
      throw normalizeAccountingFailure(error, "request-start accounting");
    }
  };

  for (const [scheme, module] of [["https", https], ["http", http]]) {
    module.request = function countedRequest(input, options, callback) {
      admit({ host: transportHostOf(input, options), transport: `${scheme}.request` });
      return realRequest[scheme].call(module, input, options, callback);
    };
    // Node's `get` calls the module-local `request`, not the exported property,
    // so patching `request` alone leaves `get` uncounted.
    module.get = function countedGet(input, options, callback) {
      admit({ host: transportHostOf(input, options), transport: `${scheme}.get` });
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
    ...(ownedFull ? {
      bindOwnedFullAttempt(fullAttemptId) {
        try {
          if (restored || ownedFull.phase !== "UNBOUND" || typeof fullAttemptId !== "string"
            || !/^full-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(fullAttemptId))
            throw fail("ACQUISITION_OWNED_FULL_BINDING_REFUSED", "one original FULL identity is required");
          withLedgerLock(resolved, () => {
            const current = ownedFullLedgerSnapshot(resolved, ownedFull.baseline.identity);
            if (!current.bytes.equals(ownedFull.baseline.bytes))
              throw fail("ACQUISITION_OWNED_FULL_LEDGER_CHANGED", "ledger changed before original FULL binding");
            if (current.starts + 4 > acquisitionCeilingsForLedger(resolved).requestStarts)
              throw fail("ACQUISITION_ALLOWANCE_UNAVAILABLE", "four owned FULL starts do not fit the existing grant");
            ownedFull.fullAttemptId = fullAttemptId;
            ownedFull.attributionId = fullAttemptId.slice(5).replaceAll("-", "");
            ownedFull.phase = "BOUND";
          });
        } catch (error) { ownedFull.phase = "REFUSED"; throw normalizeAccountingFailure(error, "owned FULL binding"); }
      },
      closeOwnedFullAttempt() {
        try {
          if (ownedFull.phase !== "BOUND")
            throw fail("ACQUISITION_OWNED_FULL_NOT_BOUND", "only a bound FULL can close");
          withLedgerLock(resolved, () => {
            const current = ownedFullLedgerSnapshot(resolved, ownedFull.baseline.identity);
            if (!current.bytes.equals(ownedFull.committedBytes))
              throw fail("ACQUISITION_OWNED_FULL_LEDGER_CHANGED", "owned ledger changed before terminal close");
          });
        } finally { ownedFull.phase = "CLOSED"; }
      },
      ownedFullState: () => Object.freeze({ phase: ownedFull.phase, fullAttemptId: ownedFull.fullAttemptId,
        attributionId: ownedFull.attributionId, appendedStarts: ownedFull.appendedStarts, executionAuthority: false }),
    } : {}),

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
      if (restored) return;
      restored = true;
      if (ownedFull) ownedFull.phase = "CLOSED";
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

const ATTEMPT_ID = /^[a-f0-9]{32}$/u;
const ATTRIBUTION_PREFIX = "accounted:";
const normalizedHostname = (value) => String(value || "").trim().toLowerCase().replace(/\.$/u, "");

// The optional prospective integration branch is deliberately absent from staged FULL/SCOPED.
// Loading it asynchronously avoids the pure window parser's existing dependency on this ledger.
const prospectiveDispatches = new WeakMap();
const prospectiveBodies = new WeakMap();
export function prospectiveAccountedDispatch(slot) { return prospectiveDispatches.get(slot) || null; }
// Public mutators can only consume existing permission; they cannot mint, reopen or change it.
export function consumeProspectiveAccountedDispatch(slot, connection = false) {
  const dispatch = prospectiveDispatches.get(slot);
  if (!dispatch || dispatch.closed || (connection ? !dispatch.consumed || dispatch.connections !== 0 : dispatch.consumed))
    throw fail("ACQUISITION_WINDOW_TRANSPORT_REFUSED", "prospective permission spent or retired");
  prospectiveDispatches.set(slot, Object.freeze({ ...dispatch,
    consumed: true, connections: connection ? 1 : dispatch.connections }));
}
const prospectiveIntegrationServices = Object.freeze({
  withLedgerLock, readAcquisitionLedger, appendRecord, validateRecord,
  async runAdmission(slot, dispatch, run) {
    const { onHeaders, contextMatches, ...shape } = dispatch;
    if (shape.profile === "registration-body") prospectiveBodies.set(slot, { onHeaders, contextMatches,
      response: null, status: 0, location: null, complete: false, byteLength: 0, hash: crypto.createHash("sha256") });
    prospectiveDispatches.set(slot, Object.freeze({ ...shape, hostname: new URL(dispatch.url).hostname,
      lookup: null, closed: false, consumed: false, connections: 0 }));
    try { return await admissionSlots.run(slot, run); }
    finally {
      // Keep a private tombstone: a retained async context must never become a legacy slot.
      const current = prospectiveDispatches.get(slot);
      prospectiveDispatches.set(slot, Object.freeze({ ...current, closed: true }));
    }
  },
  registrationDns(slot, rows) {
    const dispatch = prospectiveDispatches.get(slot), body = prospectiveBodies.get(slot);
    if (!dispatch || dispatch.closed || dispatch.consumed || !body || body.pinned || !body.contextMatches()
      || !Array.isArray(rows) || !rows.length || rows.some(row => !row || typeof row.address !== "string"
        || ![4, 6].includes(row.family))) throw fail("ACQUISITION_WINDOW_REFUSED", "unissued/repeated original DNS witness");
    const selected = [...rows].sort((a, b) => a.family - b.family || a.address.localeCompare(b.address))[0];
    body.pinned = Object.freeze({ address: selected.address, family: selected.family });
  },
  registrationRequest(slot, input, options) {
    const dispatch = prospectiveDispatches.get(slot), body = prospectiveBodies.get(slot);
    if (!dispatch || dispatch.closed || dispatch.consumed || dispatch.profile !== "registration-body"
      || !body || body.response || !body.contextMatches()) throw fail("ACQUISITION_WINDOW_REFUSED", "unissued body dispatch");
    const keys = ["agent", "rejectUnauthorized", "protocol", "hostname", "port", "path", "method", "servername", "headers", "lookup", "timeout"];
    const plain = (value, names) => !types.isProxy(value) && value && Object.getPrototypeOf(value) === Object.prototype
      && Reflect.ownKeys(value).length === names.length && names.every(name =>
        Object.hasOwn(Object.getOwnPropertyDescriptor(value, name) || {}, "value"));
    const url = new URL(dispatch.url);
    if (!plain(input, keys) || options !== undefined || input.agent !== false || input.rejectUnauthorized !== true
      || input.protocol !== "https:" || input.hostname !== url.hostname || input.port !== 443
      || input.path !== url.pathname + url.search || input.method !== "GET" || input.servername !== url.hostname
      || !plain(input.headers, ["user-agent", "accept", "accept-language"])
      || input.headers["user-agent"] !== "CatalystCash-Catalog-Control/19.1"
      || input.headers.accept !== "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1"
      || input.headers["accept-language"] !== "en-US,en;q=0.9" || typeof input.lookup !== "function"
      || !Number.isSafeInteger(input.timeout) || input.timeout < 1 || input.timeout > 45000)
      throw fail("ACQUISITION_WINDOW_TRANSPORT_REFUSED", "original whole-body options differ");
    if (!body.pinned) throw fail("ACQUISITION_WINDOW_TRANSPORT_REFUSED", "original DNS pin missing");
    const matches = rows => Array.isArray(rows) && rows.length === 1 && rows[0]?.address === body.pinned.address
      && rows[0]?.family === body.pinned.family;
    let calls = 0, exact = false;
    input.lookup(url.hostname, { all: true }, (error, rows) => { calls++; exact = !error && matches(rows); });
    if (calls !== 1 || !exact) throw fail("ACQUISITION_WINDOW_TRANSPORT_REFUSED", "producer lookup differs from original DNS pin");
    // Validate every actual pin callback too; a substitute cannot change its answer after the probe.
    const checkedLookup = (hostname, options, callback) => {
      if (hostname !== url.hostname) return callback(fail("ACQUISITION_WINDOW_TRANSPORT_REFUSED", "pin hostname differs"));
      input.lookup(hostname, options, (error, address, family) => {
        const valid = !error && (options?.all ? matches(address)
          : address === body.pinned.address && family === body.pinned.family);
        if (!valid) return callback(fail("ACQUISITION_WINDOW_TRANSPORT_REFUSED", "actual pin differs"));
        callback(null, address, family);
      });
    };
    this.bindLookup(slot, checkedLookup);
    return { ...input, lookup: checkedLookup };
  },
  registrationResponse(slot, response) {
    const dispatch = prospectiveDispatches.get(slot), body = prospectiveBodies.get(slot);
    if (!dispatch || dispatch.closed || !dispatch.consumed || !body || body.response || !body.contextMatches())
      throw fail("ACQUISITION_WINDOW_REFUSED", "body response is not from its dispatch");
    body.response = response; body.status = Number(response.statusCode || 0);
    body.location = typeof response.headers?.location === "string" ? response.headers.location : null;
    // Persist immutable observed headers before the original producer gets the actual response.
    body.onHeaders(Object.freeze({ status: body.status, location: body.location }));
    response.prependListener("data", chunk => { body.byteLength += chunk.length; body.hash.update(chunk); });
    response.once("end", () => { body.complete = true; body.sha256 = body.hash.digest("hex"); });
  },
  registrationBody(slot, hop) {
    const body = prospectiveBodies.get(slot);
    if (!body || !body.response || !body.complete || hop?.status !== body.status)
      throw fail("ACQUISITION_WINDOW_REFUSED", "original body did not settle");
    const redirect = [301, 302, 303, 307, 308].includes(body.status);
    const expected = redirect && body.location ? new URL(body.location, prospectiveDispatches.get(slot).url).href : null;
    if (hop.redirect !== expected || (!redirect && (!Buffer.isBuffer(hop.bytes)
      || hop.bytes.length !== body.byteLength || crypto.createHash("sha256").update(hop.bytes).digest("hex") !== body.sha256)))
      throw fail("ACQUISITION_WINDOW_REFUSED", "body/redirect differs from actual response");
    return Object.freeze({ status: body.status, nextUrl: expected, byteLength: body.byteLength, bytesSha256: body.sha256 });
  },
  bindLookup(slot, lookup) {
    const dispatch = prospectiveDispatches.get(slot);
    if (!dispatch || dispatch.closed || dispatch.consumed || dispatch.lookup || typeof lookup !== "function") throw fail("ACQUISITION_WINDOW_REFUSED", "unissued/repeated pin");
    prospectiveDispatches.set(slot, Object.freeze({ ...dispatch, lookup }));
  },
  registerScheduler() {
    if (activeInstallation !== null || liveSchedulers.size) throw fail("ACQUISITION_SCHEDULER_ACTIVE", "another accounting owner is open");
    const token = Symbol("prospective-integration"); liveSchedulers.add(token);
    return () => liveSchedulers.delete(token);
  },
});
export async function createProspectiveScopedCapture(input) {
  const module = await import("./acquisition-prospective-scoped.mjs");
  return module.createRecordedScopedCapture(prospectiveIntegrationServices, input);
}
export async function createProspectiveScopedCaptureUnder(input) {
  const module = await import("./acquisition-prospective-scoped.mjs");
  return module.createTestScopedCapture(prospectiveIntegrationServices, input);
}
export async function createProspectiveFullCapture(input) {
  const module = await import("./acquisition-prospective-full.mjs");
  return module.createRecordedFullCapture(prospectiveIntegrationServices, input);
}
export async function createProspectiveFullCaptureUnder(input) {
  const module = await import("./acquisition-prospective-full.mjs");
  return module.createTestFullCapture(prospectiveIntegrationServices, input);
}
export async function createProspectiveRegistrationCapture(input) {
  const module = await import("./acquisition-prospective-registration.mjs");
  return module.createRecordedRegistrationCapture(prospectiveIntegrationServices, input);
}
export async function createProspectiveRegistrationCaptureUnder(input) {
  const module = await import("./acquisition-prospective-registration.mjs");
  return module.createTestRegistrationCapture(prospectiveIntegrationServices, input);
}
export async function createProspectiveIntegrationCapture(input) {
  const module = await import("./acquisition-prospective-integration.mjs");
  return module.createRecordedIntegrationCapture(prospectiveIntegrationServices, input);
}
export async function createProspectiveIntegrationCaptureUnder(input) {
  const module = await import("./acquisition-prospective-integration.mjs");
  return module.createTestIntegrationCapture(prospectiveIntegrationServices, input);
}

/** The attribution a START admitted for `attemptId` carries in its `transport` field. */
export function accountedStartAttribution(attemptId, index) {
  return ATTRIBUTION_PREFIX + attemptId + ":" + index;
}

/** The admission the calling code runs under (inside an admitted attempt), or null. */
export function currentAccountedAdmission() {
  return admissionSlots.getStore() ?? null;
}

/**
 * Accounted admission for one bounded capture (P3b): a request scheduler, in the transport's
 * `requestScheduler` shape, that admits every attempt of every hop against this ledger before the
 * attempt runs.
 *
 * Each admission takes the same lock, re-reads the same ledger and appends the same START record
 * as process-wide accounting, fsync'd before the attempt starts. The START is attributable
 * without any new record key (an unknown key would make the ledger unreadable for every reader):
 * `campaign` names the capture and `transport` is `accounted:<attemptId>:<n>`. The attempt then
 * runs inside an admission slot bound to its own async context (AsyncLocalStorage), naming the
 * admitted host; a transport guard consumes the slot exactly once, so an unrelated concurrent call
 * can never spend it.
 *
 * Before anything is admitted, the whole allowance must fit under the grant as it stands, so the
 * last starts are never spent on a redirect chain that cannot finish. That preflight is not a
 * reservation: another process may spend the grant meanwhile, and each start is still checked
 * against the ceiling under the lock. Admissions are paced like the host scheduler: at least 5 s
 * between starts to one host and 2 s between any two.
 */
export function createAccountedRequestScheduler({
  ledgerPath, campaign, attemptId, maximumStarts,
  clock = () => Date.now(), wait = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
  sameHostDelayMs = 5_000, anyHostDelayMs = 2_000,
} = {}) {
  if (typeof campaign !== "string" || campaign.length === 0 || !ATTEMPT_ID.test(attemptId || "")
    || !Number.isSafeInteger(maximumStarts) || maximumStarts < 1
    || typeof clock !== "function" || typeof wait !== "function"
    || !Number.isSafeInteger(sameHostDelayMs) || sameHostDelayMs < 0
    || !Number.isSafeInteger(anyHostDelayMs) || anyHostDelayMs < 0) {
    throw fail("ACQUISITION_SCHEDULER_INVALID", "campaign, a 32-hex attempt id and a positive allowance are required");
  }
  if (activeInstallation !== null) {
    throw fail("ACQUISITION_ACCOUNTING_ALREADY_INSTALLED",
      "process-wide accounting is installed; an accounted scheduler would count its starts twice");
  }
  let resolved;
  try {
    resolved = canonicalLedgerPath(ledgerPath);
  } catch (error) {
    throw normalizeAccountingFailure(error, "accounting ledger identity resolution");
  }
  let baselineBytes;
  try {
    baselineBytes = fs.existsSync(resolved) ? fs.readFileSync(resolved) : Buffer.alloc(0);
  } catch (error) {
    throw normalizeAccountingFailure(error, "accounting ledger read");
  }
  const opening = readAcquisitionLedger(resolved);
  if (opening.malformed > 0) {
    throw fail("ACQUISITION_ACCOUNTING_UNREADABLE", `${resolved} carries ${opening.malformed} unreadable lines; acquisition is refused`);
  }
  const ceilings = acquisitionCeilingsForLedger(resolved);
  if (opening.starts + maximumStarts > ceilings.requestStarts) {
    throw fail("ACQUISITION_ALLOWANCE_UNAVAILABLE",
      `this capture's allowance of ${maximumStarts} starts does not fit the ${ceilings.requestStarts - opening.starts} remaining`);
  }
  const baseline = Object.freeze({ starts: opening.starts, byteLength: baselineBytes.length,
    prefixSha256: crypto.createHash("sha256").update(baselineBytes).digest("hex") });
  const token = Symbol(attemptId);
  liveSchedulers.add(token);
  let admitted = 0;
  let refusal = null;
  let closed = false;
  let last = null;
  const refuse = (error) => {
    refusal ??= error.code;
    throw error;
  };
  const admit = (hostname) => {
    try {
      withLedgerLock(resolved, () => {
        const committed = readAcquisitionLedger(resolved);
        const current = acquisitionCeilingsForLedger(resolved);
        if (committed.malformed > 0) {
          throw fail("ACQUISITION_ACCOUNTING_UNREADABLE", `${resolved} became unreadable mid-capture; acquisition is refused`);
        }
        if (committed.starts >= current.requestStarts) {
          throw fail("ACQUISITION_CEILING_REACHED", `grant ceiling of ${current.requestStarts} request starts is exhausted`);
        }
        enforceCatalogRefreshAdmission(resolved, committed, hostname);
        admitGeneralFreshnessReservation(resolved, committed.records, campaign);
        appendRecord(resolved, { type: START, at: new Date().toISOString(), campaign, host: hostname,
          transport: accountedStartAttribution(attemptId, admitted + 1) });
      });
    } catch (error) {
      refuse(normalizeAccountingFailure(error, "accounted request-start admission"));
    }
    admitted += 1;
  };
  const scheduler = async function accountedRequestScheduler(hostname, runAttempt) {
    if (closed) refuse(fail("ACQUISITION_SCHEDULER_CLOSED", "this capture's scheduler is closed"));
    if (typeof hostname !== "string" || !hostname || typeof runAttempt !== "function") {
      refuse(fail("ACQUISITION_SCHEDULER_INVALID", "a hostname and an attempt are required"));
    }
    if (admitted >= maximumStarts) {
      refuse(fail("ACQUISITION_START_ALLOWANCE_EXHAUSTED", `this capture's allowance of ${maximumStarts} starts is spent`));
    }
    const host = normalizedHostname(hostname);
    if (last !== null) {
      const gap = (last.host === host ? sameHostDelayMs : anyHostDelayMs) - (Number(clock()) - last.at);
      if (gap > 0) await wait(gap);
    }
    // Re-checked after the pacing wait: the scheduler may have closed, or a concurrent call spent the allowance.
    if (closed) refuse(fail("ACQUISITION_SCHEDULER_CLOSED", "this capture's scheduler is closed"));
    if (admitted >= maximumStarts) {
      refuse(fail("ACQUISITION_START_ALLOWANCE_EXHAUSTED", `this capture's allowance of ${maximumStarts} starts is spent`));
    }
    admit(host);
    last = { host, at: Number(clock()) };
    // The slot lives exactly as long as its attempt: work the attempt scheduled for later (a timer,
    // a promise continuation) still sees it, but finds it closed.
    const slot = { attemptId, index: admitted, hostname: host, consumed: false, closed: false };
    try {
      return await admissionSlots.run(slot, runAttempt);
    } finally {
      slot.closed = true;
    }
  };
  return Object.assign(scheduler, {
    ledgerPath: resolved,
    baseline: () => baseline,
    startsAdmitted: () => admitted,
    refusal: () => refusal,
    close() {
      closed = true;
      liveSchedulers.delete(token);
    },
  });
}

/**
 * Reconcile accounted captures against the ledger, read-only: the ledger still begins with each
 * attempt's recorded baseline bytes; each attempt's attributed STARTs (after its baseline) number
 * exactly what its outcome recorded, or at most its allowance while it has no outcome; and no
 * START carries an accounted attribution that names no known attempt.
 */
export function reconcileAccountedCaptures({ ledgerPath, attempts }) {
  const resolved = canonicalLedgerPath(ledgerPath);
  const bytes = fs.existsSync(resolved) ? fs.readFileSync(resolved) : Buffer.alloc(0);
  const ledger = readAcquisitionLedger(resolved);
  const violations = [];
  if (ledger.malformed > 0) violations.push("LEDGER_UNREADABLE");
  const known = new Map(attempts.map((attempt) => [attempt.attemptId, attempt]));
  const attributed = new Map();
  for (const record of ledger.records) {
    if (record.type !== START || typeof record.transport !== "string" || !record.transport.startsWith(ATTRIBUTION_PREFIX)) continue;
    const attemptId = record.transport.slice(ATTRIBUTION_PREFIX.length).split(":")[0];
    if (!known.has(attemptId)) { violations.push("UNATTRIBUTED_START:" + record.transport); continue; }
    if (record.campaign !== known.get(attemptId).campaign) violations.push("CAMPAIGN_MISMATCH:" + attemptId);
    attributed.set(attemptId, (attributed.get(attemptId) || 0) + 1);
  }
  const results = attempts.map((attempt) => {
    const starts = attributed.get(attempt.attemptId) || 0;
    const prefix = bytes.subarray(0, attempt.baseline.byteLength);
    if (prefix.length !== attempt.baseline.byteLength
      || crypto.createHash("sha256").update(prefix).digest("hex") !== attempt.baseline.prefixSha256) {
      violations.push("BASELINE_REWRITTEN:" + attempt.attemptId);
    }
    if (attempt.startsAdmitted === null) {
      if (starts > attempt.maximumStarts) violations.push("ALLOWANCE_EXCEEDED:" + attempt.attemptId);
    } else if (starts !== attempt.startsAdmitted) {
      violations.push("OUTCOME_MISMATCH:" + attempt.attemptId);
    }
    return { attemptId: attempt.attemptId, attributedStarts: starts };
  });
  return { ledgerPath: resolved, totalStarts: ledger.starts, attempts: results, violations };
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
  } else if (process.argv.includes("--safe-aggregate")) {
    const state = safeAcquisitionLedgerAggregate(ledgerPath);
    process.stdout.write(`${JSON.stringify(state)}\n`);
    if (state.malformed > 0) process.exitCode = 1;
  } else {
    const state = acquisitionState(canonicalLedgerPath(ledgerPath));
    process.stdout.write(`${JSON.stringify(state, null, 2)}\n`);
    // Unreadable accounting is never reported as spare allowance.
    if (state.malformedLines > 0) process.exitCode = 1;
  }
}

/** Once-only Max HEAD diagnostic. A future reviewed recorded adoption is mandatory. */
export async function createProspectiveMaxDiagnosticCapture() {
  if (arguments.length) throw fail("ACQUISITION_WINDOW_REFUSED", "Max diagnostic accepts no caller overrides");
  const module = await import("./acquisition-prospective-integration.mjs");
  return module.createRecordedMaxDiagnosticCapture(prospectiveIntegrationServices, {});
}
export async function createProspectiveMaxDiagnosticCaptureUnder(input) {
  const module = await import("./acquisition-prospective-integration.mjs");
  return module.createTestMaxDiagnosticCapture(prospectiveIntegrationServices, input);
}
export async function createProspectiveAllTrailsDiagnosticCapture() {
  if (arguments.length) throw new TypeError("AllTrails diagnostic accepts no overrides");
  const module = await import("./acquisition-prospective-integration.mjs");
  return module.createRecordedAllTrailsDiagnosticCapture(prospectiveIntegrationServices, {});
}
export async function createProspectiveAllTrailsDiagnosticCaptureUnder(input) {
  const module = await import("./acquisition-prospective-integration.mjs");
  return module.createTestAllTrailsDiagnosticCapture(prospectiveIntegrationServices, input);
}

export async function createProspectiveBarkBoxDiagnosticCapture() {
  if (arguments.length) throw new TypeError("BarkBox diagnostic accepts no overrides");
  const module = await import("./acquisition-prospective-integration.mjs");
  return module.createRecordedBarkBoxDiagnosticCapture(prospectiveIntegrationServices, {});
}
export async function createProspectiveBarkBoxDiagnosticCaptureUnder(input) {
  const module = await import("./acquisition-prospective-integration.mjs");
  return module.createTestBarkBoxDiagnosticCapture(prospectiveIntegrationServices, input);
}

export async function createProspectiveMicrosoftDiagnosticCapture() {
  if (arguments.length) throw new TypeError("Microsoft diagnostic accepts no overrides");
  const module = await import("./acquisition-prospective-integration.mjs");
  return module.createRecordedMicrosoftDiagnosticCapture(prospectiveIntegrationServices, {});
}

export async function createProspectiveMicrosoftDiagnosticCaptureUnder(input) {
  const module = await import("./acquisition-prospective-integration.mjs");
  return module.createTestMicrosoftDiagnosticCapture(prospectiveIntegrationServices, input);
}

export async function createProspectiveC324FifthRedirectCapture() {
  if (arguments.length) throw new TypeError("C324 fifth redirect diagnostic accepts no overrides");
  const module = await import("./acquisition-prospective-integration.mjs");
  return module.createRecordedC324FifthRedirectCapture(prospectiveIntegrationServices, {});
}
export async function createProspectiveC324FifthRedirectCaptureUnder(input) {
  const module = await import("./acquisition-prospective-integration.mjs");
  return module.createTestC324FifthRedirectCapture(prospectiveIntegrationServices, input);
}

export async function createProspectiveFabFitFunDiagnosticCapture() {
  if (arguments.length) throw new TypeError("FabFitFun diagnostic accepts no overrides");
  const module = await import("./acquisition-prospective-integration.mjs");
  return module.createRecordedFabFitFunDiagnosticCapture(prospectiveIntegrationServices, {});
}
export async function createProspectiveFabFitFunDiagnosticCaptureUnder(input) {
  const module = await import("./acquisition-prospective-integration.mjs");
  return module.createTestFabFitFunDiagnosticCapture(prospectiveIntegrationServices, input);
}
