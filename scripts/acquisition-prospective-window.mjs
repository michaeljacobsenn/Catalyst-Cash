// The prospective source window is distinct from every historical successor grant.
// Only a reviewed recorded entry can be selected by production. The approved inactive design records none.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { validateA6ProspectiveAcquisitionWindow } from "../shared/a6FreshnessCapacity.js";
import { validateApprovedLedgerBaseline } from "./acquisition-approved-extension.mjs";
import { freshnessReservationState } from "./acquisition-freshness-reservation.mjs";
import { validateAcquisitionRecord } from "./acquisition-grant-ledger.mjs";
import { a6PilotScope, a6PilotScopeCampaign } from "../shared/a6PilotScopes.js";
import { PROSPECTIVE_TRANSPORT_POLICY_SHA256, validateProspectiveTransportHop,
  validateProspectiveWindowTransportBinding } from "./acquisition-prospective-transport-policy.mjs";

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
    if (validateAcquisitionRecord(row) === null)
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


/**
 * Exact accounting at each recorded START, independent of today's expiry. This proves neither
 * human approval nor redirect/response provenance nor the original signed SCOPED request.
 * Future admission still requires the recorded resolver, durable journal and private transport.
 */
export function inspectProspectiveWindowStartHistory(record, bytes, ledgerPath) {
  const snapshot = Buffer.from(bytes instanceof Uint8Array ? bytes : []);
  const binding = validateProspectiveWindowLedger(record, snapshot, ledgerPath), window = binding.window;
  validateProspectiveWindowTransportBinding(window);
  const rows = ledgerRows(snapshot), later = rows.slice(window.baselineLines);
  const counts = { integration: 0, registrationOnePay: 0, registrationPayPal: 0, anchor: 0, scoped: 0 };
  const groups = [0, 0], attempts = new Map(), targets = new Set();
  const scope = a6PilotScope(window.scope);
  let lastAt = Math.max(...rows.slice(0, window.baselineLines).map(row => instant(row.at)));
  for (const row of later) {
    const meta = row.acquisition, at = instant(row.at);
    if (row.type !== "START" || !meta || meta.windowId !== window.windowId
      || meta.recordSha256 !== binding.recordSha256 || meta.policySha256 !== PROSPECTIVE_TRANSPORT_POLICY_SHA256
      || at < instant(window.effectiveFrom) || at >= instant(window.expiresAt) || at < lastAt)
      invalid("historical START does not match exact window/time/prefix");
    const hop = validateProspectiveTransportHop({ phase: meta.phase, initialUrl: meta.initialUrl,
      url: meta.url, method: meta.method, ordinal: meta.ordinal });
    if (meta.phase === "scoped") {
      if (row.campaign !== a6PilotScopeCampaign(window.scope, hop.groupIndex))
        invalid("historical SCOPED campaign differs; signed request remains separately required");
      groups[hop.groupIndex] += 1;
      if (groups[hop.groupIndex] > window.phaseMaxima.scopedGroups[hop.groupIndex]) invalid("historical group ceiling");
    } else if (row.campaign.startsWith(scope.campaignPrefix)) invalid("GENERAL cannot claim programme attribution");
    const key = meta.phase + "\n" + meta.initialUrl, prior = attempts.get(meta.attemptId);
    if (!prior) {
      if (meta.ordinal !== 1 || targets.has(key)) invalid("historical repeated target or missing first hop");
      targets.add(key);
    } else if (prior.key !== key || prior.campaign !== row.campaign || prior.ordinal + 1 !== meta.ordinal)
      invalid("historical attempt reused or hop sequence changed");
    attempts.set(meta.attemptId, { key, campaign: row.campaign, ordinal: meta.ordinal });
    counts[meta.phase] += 1;
    if (counts[meta.phase] > window.phaseMaxima[meta.phase]) invalid("historical phase ceiling");
    lastAt = at;
  }
  const reservation = binding.reservation;
  if (later.length > 249 || reservation.totalStarts > window.operatingCeiling
    || reservation.totalStarts > window.globalCeiling
    || reservation.nonProgrammeStarts - window.baselineStarts > 245
    || reservation.nonProgrammeStarts > reservation.generalCeiling)
    invalid("historical aggregate/operating/GENERAL/reservation ceiling");
  return Object.freeze({ type: "prospective-start-history-metadata", status: "HISTORICAL_WINDOW_START_BINDINGS_ONLY",
    windowId: window.windowId, recordSha256: binding.recordSha256, policySha256: PROSPECTIVE_TRANSPORT_POLICY_SHA256,
    starts: later.length, phaseStarts: Object.freeze(counts), scopedGroups: Object.freeze(groups), attempts: attempts.size,
    executionAuthority: false, approvalAuthenticated: false, redirectProvenanceVerified: false,
    signedProgrammeAuthorityVerified: false });
}
/** Only reviewed production records can enter recorded inspection. Empty means held, without I/O. */
export function inspectRecordedProspectiveStartHistory(bytes, { ledgerPath } = {}) {
  if (!RECORDED_PROSPECTIVE_ACQUISITION_WINDOWS.length)
    return Object.freeze({ status: "HELD_NOT_RECORDED", executionAuthority: false });
  return inspectProspectiveWindowStartHistory(RECORDED_PROSPECTIVE_ACQUISITION_WINDOWS[0], bytes, ledgerPath);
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
    if (fs.realpathSync(file) !== file || [after, fs.lstatSync(file)].some(current =>
      ["dev", "ino", "size", "mtimeMs", "ctimeMs", "nlink", "mode", "uid"].some(key => before[key] !== current[key])))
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
function windowState(windows, bytes, ledgerPath, now, file) {
  if (windows.length === 0) return Object.freeze({ status: "HELD_NOT_RECORDED", window: null, executionAuthority: false });
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) invalid("unreadable clock");
  const binding = validateProspectiveWindowLedger(windows[0], bytes, ledgerPath), window = binding.window;
  const witnessed = readWitnesses(file).get(window.windowId);
  if (witnessed && (witnessed.recordSha256 !== binding.recordSha256 || witnessed.expiresAt !== window.expiresAt
    || witnessed.baselineSha256 !== window.baselineSha256)) fail("ACQUISITION_WINDOW_WITNESS_UNREADABLE", "witness does not match recorded window");
  const expiryClock = Math.max(now.getTime(), binding.latestAt), expired = !!witnessed || expiryClock >= instant(window.expiresAt);
  return { binding, witnessed, expiryClock, status: expired ? "EXPIRED" : now.getTime() < instant(window.effectiveFrom) ? "FUTURE"
    : "RECORDED_WINDOW_BOUND_METADATA", window, reservation: binding.reservation,
    recordSha256: binding.recordSha256, lapseWitnessed: !!witnessed, executionAuthority: false };
}
function bindWindowResolver(records, lapseWitnessFileFor) {
  if (!Array.isArray(records) || records.length > 1) invalid("only the initial reviewed window is modeled");
  const windows = Object.freeze(records.map(record => validateA6ProspectiveAcquisitionWindow(record)));
  const resolve = (bytes, { ledgerPath, now = new Date() } = {}) => {
    if (!windows.length) return windowState(windows);
    const file = lapseWitnessFileFor(ledgerPath), state = windowState(windows, bytes, ledgerPath, now, file);
    if (state.status === "EXPIRED" && !state.witnessed) witnessLapse(file, state.binding, state.expiryClock);
    const { binding: _binding, witnessed: _witnessed, expiryClock: _expiryClock, ...metadata } = state;
    return Object.freeze({ ...metadata, lapseWitnessed: state.status === "EXPIRED" });
  };
  // Read-only inspection shares exact ledger/time/lapse checks; it never records or renews a lapse.
  // The original locked resolver still owns durable lapse persistence before any future START admission.
  Object.defineProperty(resolve, "inspect", { value: (bytes, { ledgerPath, now = new Date() } = {}) => {
    if (!windows.length) return windowState(windows);
    const state = windowState(windows, bytes, ledgerPath, now, lapseWitnessFileFor(ledgerPath));
    const history = inspectProspectiveWindowStartHistory(windows[0], bytes, ledgerPath);
    const { binding: _binding, witnessed: _witnessed, expiryClock: _expiryClock, ...metadata } = state;
    return Object.freeze({ ...metadata, history, readOnly: true, approvalAuthenticated: false,
      lapseRecordingRequired: state.status === "EXPIRED" && !state.witnessed });
  } });
  return Object.freeze(resolve);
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
  const verify = () => {
    const current = qualificationDirectory(identity.directory);
    if (current.dev !== identity.dev || current.ino !== identity.ino)
      fail("ACQUISITION_WINDOW_QUALIFICATION_REQUIRED", "disposable witness directory replaced");
  };
  const confined = (bytes, input) => { verify(); return resolve(bytes, input); };
  Object.defineProperty(confined, "inspect", { value: (bytes, input) => { verify(); return resolve.inspect(bytes, input); } });
  return Object.freeze(confined);
}
export const resolveRecordedProspectiveWindow = bindWindowResolver(RECORDED_PROSPECTIVE_ACQUISITION_WINDOWS,
  ledgerPath => ledgerPath + PROSPECTIVE_WINDOW_LAPSE_SUFFIX);

/** Actual-clock, fixed recorded-window inspection only; caller records/clocks cannot authorize production. */
export function inspectRecordedProspectiveWindow(bytes, { ledgerPath } = {}) {
  return resolveRecordedProspectiveWindow.inspect(bytes, { ledgerPath, now: new Date() });
}
