// The prospective source window is distinct from every historical successor grant.
// Only a reviewed recorded entry can be selected by production. The approved inactive design records none.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { validateA6ProspectiveAcquisitionWindow } from "../shared/a6FreshnessCapacity.js";
import { validateApprovedLedgerBaseline } from "./acquisition-approved-extension.mjs";
import { freshnessReservationState } from "./acquisition-freshness-reservation.mjs";

export const RECORDED_PROSPECTIVE_ACQUISITION_WINDOWS = Object.freeze([]);
export const PROSPECTIVE_WINDOW_LAPSE_SUFFIX = ".prospective-window-lapses.jsonl";
const fail = (code, detail) => { throw Object.assign(new Error("prospective window: " + detail), { code }); };
const invalid = detail => fail("ACQUISITION_WINDOW_INVALID", detail);
const digest = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const canonicalJson = value => JSON.stringify(value, (_key, item) => item && !Array.isArray(item)
  && typeof item === "object" ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);
const instant = value => {
  const time = typeof value === "string" ? Date.parse(value) : NaN;
  return Number.isFinite(time) && new Date(time).toISOString() === value ? time : null;
};
const witnessKeys = ["baselineSha256", "expiresAt", "observedAt", "recordSha256", "schemaVersion", "type", "windowId"];
const windowId = value => typeof value === "string" && /^approved-prospective-freshness-window-[A-Za-z0-9._:-]{1,120}$/.test(value);
const hash = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);

function ledgerRows(bytes) {
  if (!Buffer.isBuffer(bytes) || !bytes.length || bytes.length > 2 * 1024 * 1024 || bytes.at(-1) !== 10)
    fail("ACQUISITION_ACCOUNTING_UNREADABLE", "complete bounded ledger bytes required");
  return bytes.toString("utf8").split("\n").slice(0, -1).map(line => {
    let row;
    try { row = JSON.parse(line); } catch { fail("ACQUISITION_ACCOUNTING_UNREADABLE", "invalid ledger line"); }
    const keys = row && Object.getPrototypeOf(row) === Object.prototype ? Object.keys(row) : [];
    const allowed = row?.type === "START" ? ["type", "at", "campaign", "host", "transport"]
      : row?.type === "BROWSER" ? ["type", "at", "campaign", "seconds", "surface"] : [];
    if (!keys.length || keys.some(key => !allowed.includes(key)) || instant(row.at) === null
      || typeof row.campaign !== "string" || !row.campaign.length
      || (row.type === "START" && ["host", "transport"].some(key => Object.hasOwn(row, key)
        && row[key] !== null && typeof row[key] !== "string"))
      || (row.type === "BROWSER" && (typeof row.seconds !== "number" || !Number.isFinite(row.seconds)
        || row.seconds < 0 || (Object.hasOwn(row, "surface") && row.surface !== null && typeof row.surface !== "string"))))
      fail("ACQUISITION_ACCOUNTING_UNREADABLE", "invalid ledger record");
    return row;
  });
}

/** Structural record + original historical/reservation prefixes. This authenticates no approval or transport. */
export function validateProspectiveWindowLedger(record, bytes, ledgerPath) {
  const window = validateA6ProspectiveAcquisitionWindow(record);
  if (ledgerPath !== window.ledgerPath) invalid("foreign ledger");
  const snapshot = Buffer.from(bytes instanceof Uint8Array ? bytes : []);
  const rows = ledgerRows(snapshot);
  validateApprovedLedgerBaseline(snapshot);
  let end = 0;
  for (let line = 0; line < window.baselineLines; line += 1) {
    const next = snapshot.indexOf(10, end);
    if (next < 0) fail("ACQUISITION_GRANT_CONTINUITY_FAILED", "884 baseline missing");
    end = next + 1;
  }
  const prefix = snapshot.subarray(0, end), baselineRows = rows.slice(0, window.baselineLines);
  if (digest(prefix) !== window.baselineSha256 || baselineRows.filter(row => row.type === "START").length !== window.baselineStarts)
    fail("ACQUISITION_GRANT_CONTINUITY_FAILED", "884 baseline altered");
  const baseline = freshnessReservationState(prefix, baselineRows);
  if (baseline.programmeStarts !== window.baselineProgrammeStarts) invalid("programme baseline changed");
  const reservation = freshnessReservationState(snapshot, rows);
  const latestAt = Math.max(...rows.map(row => instant(row.at)));
  return Object.freeze({ window, reservation, latestAt, recordSha256: digest(canonicalJson(window)) });
}

function checkPrivateRegular(fd) {
  const stat = fs.fstatSync(fd);
  if (!stat.isFile() || stat.nlink !== 1 || stat.uid !== process.getuid() || (stat.mode & 0o077) !== 0
    || stat.size > 2 * 1024 * 1024) fail("ACQUISITION_WINDOW_WITNESS_UNREADABLE", "witness must be private regular owner file");
  return stat;
}
function readWitnesses(file) {
  let fd;
  try { fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW); }
  catch (error) {
    if (error.code === "ENOENT") return new Map();
    fail("ACQUISITION_WINDOW_WITNESS_UNREADABLE", "witness cannot be opened");
  }
  let text;
  try {
    const before = checkPrivateRegular(fd);
    text = fs.readFileSync(fd, "utf8");
    const after = checkPrivateRegular(fd);
    if (before.size !== after.size || before.mtimeMs !== after.mtimeMs)
      fail("ACQUISITION_WINDOW_WITNESS_UNREADABLE", "witness changed during read");
  } finally { fs.closeSync(fd); }
  if (text && !text.endsWith("\n")) fail("ACQUISITION_WINDOW_WITNESS_UNREADABLE", "torn witness");
  const result = new Map();
  for (const line of text.split("\n").filter(Boolean)) {
    let row;
    try { row = JSON.parse(line); } catch { fail("ACQUISITION_WINDOW_WITNESS_UNREADABLE", "invalid witness JSON"); }
    if (!row || Object.getPrototypeOf(row) !== Object.prototype || Object.keys(row).sort().join("\n") !== witnessKeys.join("\n")
      || row.schemaVersion !== 1 || row.type !== "a6-prospective-window-lapse" || !windowId(row.windowId)
      || !hash(row.recordSha256) || !hash(row.baselineSha256) || instant(row.expiresAt) === null
      || instant(row.observedAt) === null || instant(row.observedAt) < instant(row.expiresAt))
      fail("ACQUISITION_WINDOW_WITNESS_UNREADABLE", "malformed witness");
    const prior = result.get(row.windowId);
    if (prior && (prior.recordSha256 !== row.recordSha256 || prior.expiresAt !== row.expiresAt
      || prior.baselineSha256 !== row.baselineSha256)) fail("ACQUISITION_WINDOW_WITNESS_UNREADABLE", "conflicting witness");
    result.set(row.windowId, row);
  }
  return result;
}
function witnessLapse(file, binding, observedAt) {
  const window = binding.window;
  const bytes = Buffer.from(JSON.stringify({ schemaVersion: 1, type: "a6-prospective-window-lapse",
    windowId: window.windowId, expiresAt: window.expiresAt, observedAt: new Date(observedAt).toISOString(),
    baselineSha256: window.baselineSha256, recordSha256: binding.recordSha256 }) + "\n");
  let fd, created = false;
  try {
    try { fd = fs.openSync(file, fs.constants.O_WRONLY | fs.constants.O_APPEND | fs.constants.O_NOFOLLOW); }
    catch (error) {
      if (error.code !== "ENOENT") throw error;
      try {
        fd = fs.openSync(file, fs.constants.O_WRONLY | fs.constants.O_APPEND | fs.constants.O_NOFOLLOW
          | fs.constants.O_CREAT | fs.constants.O_EXCL, 0o600);
        created = true;
      } catch (race) {
        if (race.code !== "EEXIST") throw race;
        fd = fs.openSync(file, fs.constants.O_WRONLY | fs.constants.O_APPEND | fs.constants.O_NOFOLLOW);
      }
    }
    checkPrivateRegular(fd);
    let offset = 0;
    while (offset < bytes.length) {
      const written = fs.writeSync(fd, bytes, offset, bytes.length - offset);
      if (!Number.isSafeInteger(written) || written < 1) throw new Error("no append progress");
      offset += written;
    }
    fs.fsyncSync(fd);
    if (created) {
      const directory = fs.openSync(path.dirname(file), fs.constants.O_RDONLY);
      try { fs.fsyncSync(directory); } finally { fs.closeSync(directory); }
    }
  } catch (error) {
    fail("ACQUISITION_WINDOW_WITNESS_UNWRITABLE", "expiry could not be durably witnessed: " + String(error.code || error.message));
  } finally { if (fd !== undefined) fs.closeSync(fd); }
}

/**
 * Qualification can bind disposable records to this same resolver. No admission accepts the resulting
 * function or its caller-supplied records. Production below closes over the reviewed empty registry.
 * Call inside the existing ledger lock when later used for admission; this never appends a START.
 */
function bindWindowResolver(records, lapseWitnessFileFor) {
  if (!Array.isArray(records) || records.length > 1) invalid("only the initial reviewed window is modeled");
  const windows = Object.freeze(records.map(record => validateA6ProspectiveAcquisitionWindow(record)));
  return function resolve(bytes, { ledgerPath, now = new Date() } = {}) {
    if (windows.length === 0) return Object.freeze({ status: "HELD_NOT_RECORDED", window: null, executionAuthority: false });
    if (!(now instanceof Date) || !Number.isFinite(now.getTime())) invalid("unreadable clock");
    const binding = validateProspectiveWindowLedger(windows[0], bytes, ledgerPath);
    const window = binding.window, file = lapseWitnessFileFor(ledgerPath);
    const witnessed = readWitnesses(file).get(window.windowId);
    if (witnessed && (witnessed.recordSha256 !== binding.recordSha256 || witnessed.expiresAt !== window.expiresAt
      || witnessed.baselineSha256 !== window.baselineSha256)) fail("ACQUISITION_WINDOW_WITNESS_UNREADABLE", "witness does not match recorded window");
    const expiryClock = Math.max(now.getTime(), binding.latestAt);
    const expired = !!witnessed || expiryClock >= instant(window.expiresAt);
    if (expired && !witnessed) witnessLapse(file, binding, expiryClock);
    return Object.freeze({ status: expired ? "EXPIRED" : now.getTime() < instant(window.effectiveFrom) ? "FUTURE"
      : "RECORDED_WINDOW_BOUND_METADATA", window, reservation: binding.reservation,
      recordSha256: binding.recordSha256, lapseWitnessed: expired, executionAuthority: false });
  };
}
function qualificationDirectory(directory) {
  if (typeof directory !== "string" || !path.isAbsolute(directory))
    fail("ACQUISITION_WINDOW_QUALIFICATION_REQUIRED", "explicit disposable witness directory required");
  const temporary = fs.realpathSync(os.tmpdir()), resolved = path.resolve(directory);
  if (!resolved.startsWith(temporary + path.sep) || !path.basename(resolved).startsWith("prospective-window-TEST-"))
    fail("ACQUISITION_WINDOW_QUALIFICATION_REQUIRED", "witness must be confined to disposable TEMP");
  let fd;
  try {
    if (fs.realpathSync(resolved) !== resolved) throw new Error("linked directory");
    fd = fs.openSync(resolved, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    const stat = fs.fstatSync(fd);
    if (!stat.isDirectory() || stat.uid !== process.getuid() || (stat.mode & 0o777) !== 0o700)
      throw new Error("nonprivate directory");
    return { directory: resolved, dev: stat.dev, ino: stat.ino };
  } catch {
    fail("ACQUISITION_WINDOW_QUALIFICATION_REQUIRED", "canonical private owned TEMP directory required");
  } finally { if (fd !== undefined) fs.closeSync(fd); }
}
/** Disposable-only factory. A caller cannot select the operational witness or provide a path callback. */
export function prospectiveWindowResolverUnder(records, options) {
  if (!options || Object.getPrototypeOf(options) !== Object.prototype
    || Reflect.ownKeys(options).length !== 1 || !Object.hasOwn(options, "witnessDirectory")
    || !Object.hasOwn(Object.getOwnPropertyDescriptor(options, "witnessDirectory"), "value"))
    fail("ACQUISITION_WINDOW_QUALIFICATION_REQUIRED", "only a disposable witness directory is accepted");
  const identity = qualificationDirectory(options.witnessDirectory);
  const resolve = bindWindowResolver(records, () => path.join(identity.directory, "TEST-window-lapses.jsonl"));
  return (bytes, input) => {
    const current = qualificationDirectory(identity.directory);
    if (current.dev !== identity.dev || current.ino !== identity.ino)
      fail("ACQUISITION_WINDOW_QUALIFICATION_REQUIRED", "disposable witness directory replaced");
    return resolve(bytes, input);
  };
}
export const resolveRecordedProspectiveWindow = bindWindowResolver(RECORDED_PROSPECTIVE_ACQUISITION_WINDOWS,
  ledgerPath => ledgerPath + PROSPECTIVE_WINDOW_LAPSE_SUFFIX);
