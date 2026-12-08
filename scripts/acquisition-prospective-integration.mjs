// One GENERAL integration target, counted by the original ledger before DNS.
// Production adoption is held; TEST substitutes are confined to a private disposable namespace.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { types } from "node:util";
import { fileURLToPath } from "node:url";
import { APPROVED_ACQUISITION_LEDGER } from "./acquisition-approved-extension.mjs";
import { RECORDED_PROSPECTIVE_ACQUISITION_WINDOWS, resolveRecordedProspectiveWindow,
  prospectiveWindowResolverUnder, inspectProspectiveWindowStartHistory, validateProspectiveWindowRecords } from "./acquisition-prospective-window.mjs";
import { PROSPECTIVE_TRANSPORT_POLICY_SHA256, prospectiveTransportTarget,
  validateProspectiveWindowTransportBinding, prospectiveWindowPolicySha256, prospectiveWindowTransportTarget, validateProspectiveWindowTransportHop } from "./acquisition-prospective-transport-policy.mjs";
import { installSharedAdmittedTransportGuard } from "./acquisition-accounted-consumers.mjs";
import { admitA6PilotStart } from "../shared/a6PilotAllocation.js";
import net from "node:net";
import { A6_INTEGRATION_SETTLED_TARGETS, A6_MAX_DIAGNOSTIC_POLICY, A6_MAX_DIAGNOSTIC_POLICY_SHA256 } from "../shared/a6FreshnessCapacity.js";
import { a6PilotScopeCampaign } from "../shared/a6PilotScopes.js";
import { runProspectiveBody } from "./acquisition-prospective-body.mjs";
import { classifyHttpStatus, requestProspectiveCancellationHop } from "./catalog-cancellation-link-audit.mjs";
import { ALLTRAILS_DIAGNOSTIC_POLICY, ALLTRAILS_DIAGNOSTIC_POLICY_SHA256 } from "./acquisition-alltrails-diagnostic-policy.mjs";
import { C321_STOPPED_SOURCE, isMicrosoftDiagnostic, MICROSOFT_DIAGNOSTIC_POLICY,
  MICROSOFT_DIAGNOSTIC_POLICY_SHA256 } from "./acquisition-microsoft-diagnostic-policy.mjs";
import { BARKBOX_DIAGNOSTIC_POLICY, BARKBOX_DIAGNOSTIC_POLICY_SHA256, BARKBOX_DIAGNOSTIC_SCHEMA } from "./acquisition-barkbox-diagnostic-policy.mjs";
import { C260_COMPLETION_SCHEMA, C260_UNTOUCHED_URLS, C260_WIX_URL, C261_COMPLETION_SCHEMA,
  C261_WIX_TERMINAL_POLICY, C261_WIX_TERMINAL_POLICY_SHA256, isCompletionSourceWindow, C263_COMPLETION_SCHEMA,
  C263_SETTLED_429_URL, C263_EXCLUDED_429_HOSTS, C265_COMPLETION_SCHEMA, C265_YMCA_URL, completionOrdinaryUrls, completionSourceCapacity } from "./acquisition-cancellation-completion-policy.mjs";
import { requireRecordedCompletionOperatorContext } from "./prospective-cancellation-refresh.mjs";
import { A6_C265_FINITE_SOURCE, isC341FinitePilotWindow } from "../shared/a6FreshnessCapacity.js";
import { C323_STOPPED_SUCCESSOR, C324_DIAGNOSTIC_POLICY, C324_DIAGNOSTIC_POLICY_SHA256,
  isC324FifthRedirectDiagnostic } from "./acquisition-c324-fifth-redirect-policy.mjs";
import { C325_STOPPED_SOURCE, C326_DIAGNOSTIC_POLICY, C326_DIAGNOSTIC_POLICY_SHA256,
  isC326FabFitFunDiagnostic } from "./acquisition-c326-fabfitfun-diagnostic-policy.mjs";
import { C322_CONSUMED_DIAGNOSTIC, C324_CONSUMED_DIAGNOSTIC, C326_CONSUMED_DIAGNOSTIC, C327_CONSUMED_SOURCE_STOP,
  C327_FABFITFUN_REDIRECT, canonicalC327FabFitFunRedirect, isC323SourceSuccessor, isC325SourceSuccessor,
  isC327SourceSuccessor, isC328SourceSuccessor, isPartialSourceSuccessor, normalizeC323FirstMicrosoftQuerySpace,
  normalizeC325FifthMicrosoftQuerySpace } from "./acquisition-c323-source-successor-policy.mjs";
import { isC265ScopedRenewal } from "./acquisition-c265-renewal-policy.mjs";

// Authenticating the exact human adoption and reviewed consumer bytes is a separate acceptance criterion.
export const RECORDED_PROSPECTIVE_INTEGRATION_ADOPTIONS = Object.freeze([]);
export const RECORDED_PROSPECTIVE_MAX_DIAGNOSTIC_ADOPTIONS = Object.freeze([]);
export const RECORDED_PROSPECTIVE_ALLTRAILS_DIAGNOSTIC_ADOPTIONS = Object.freeze([]);
export const RECORDED_PROSPECTIVE_BARKBOX_DIAGNOSTIC_ADOPTIONS = Object.freeze([]);
export const RECORDED_MICROSOFT_DIAGNOSTIC_ADOPTIONS = Object.freeze([]);
export const RECORDED_C324_FIFTH_REDIRECT_ADOPTIONS = Object.freeze([]);
export const RECORDED_C326_FABFITFUN_DIAGNOSTIC_ADOPTIONS = Object.freeze([]);
export const RECORDED_PROSPECTIVE_COMPLETION_ADOPTIONS = Object.freeze([]);
const permits = new WeakMap();
const digest = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const canonical = value => JSON.stringify(value, (_key, item) => item && !Array.isArray(item)
  && typeof item === "object" ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);
const fail = (code, message) => { throw Object.assign(new Error("prospective integration: " + message), { code }); };
const refuse = message => fail("ACQUISITION_WINDOW_REFUSED", message);
function fields(input, keys) {
  if (!input || types.isProxy(input) || Object.getPrototypeOf(input) !== Object.prototype
    || Reflect.ownKeys(input).length !== keys.length) refuse("plain exact data required");
  const result = {};
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(input, key);
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, "value")) refuse("data fields required");
    result[key] = descriptor.value;
  }
  return result;
}
function privateFile(file, missing = false, privateMode = true) {
  let fd;
  try { fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW); }
  catch (error) { if (missing && error.code === "ENOENT") return null; refuse("private state unreadable"); }
  try {
    const before = fs.fstatSync(fd);
    if (!before.isFile() || before.nlink !== 1 || before.uid !== process.getuid()
      || (privateMode && (before.mode & 0o077) !== 0) || before.size > 2 * 1024 * 1024) refuse("private regular owner file required");
    const bytes = fs.readFileSync(fd), after = fs.fstatSync(fd);
    if (before.dev !== after.dev || before.ino !== after.ino || before.size !== after.size
      || before.mtimeMs !== after.mtimeMs) refuse("state changed during read");
    return bytes;
  } finally { fs.closeSync(fd); }
}
function privateRoot(root) {
  if (typeof root !== "string" || !path.isAbsolute(root) || path.resolve(root) !== root
    || !root.startsWith(fs.realpathSync(os.tmpdir()) + path.sep)
    || !path.basename(root).startsWith("prospective-integration-TEST-")
    || fs.realpathSync(root) !== root) refuse("canonical disposable TEST root required");
  const stat = fs.lstatSync(root);
  if (!stat.isDirectory() || stat.uid !== process.getuid() || (stat.mode & 0o777) !== 0o700)
    refuse("private owned TEST directory required");
  return { dev: stat.dev, ino: stat.ino };
}
function appendEvent(file, event) {
  const bytes = Buffer.from(JSON.stringify(event) + "\n");
  let fd, created = false;
  try {
    try { fd = fs.openSync(file, fs.constants.O_WRONLY | fs.constants.O_APPEND | fs.constants.O_NOFOLLOW); }
    catch (error) {
      if (error.code !== "ENOENT") throw error;
      fd = fs.openSync(file, fs.constants.O_WRONLY | fs.constants.O_APPEND | fs.constants.O_NOFOLLOW
        | fs.constants.O_CREAT | fs.constants.O_EXCL, 0o600); created = true;
    }
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.nlink !== 1 || stat.uid !== process.getuid() || (stat.mode & 0o077) !== 0)
      refuse("unsafe journal");
    let offset = 0;
    while (offset < bytes.length) {
      const written = fs.writeSync(fd, bytes, offset, bytes.length - offset);
      if (!Number.isSafeInteger(written) || written < 1) refuse("journal append made no progress");
      offset += written;
    }
    fs.fsyncSync(fd);
    if (created) {
      const parent = fs.openSync(path.dirname(file), fs.constants.O_RDONLY);
      try { fs.fsyncSync(parent); } finally { fs.closeSync(parent); }
    }
  } finally { if (fd !== undefined) fs.closeSync(fd); }
}
function pendingAppend(ledgerPath, bytes, record) {
  const ownerPath = path.join(ledgerPath + ".lock", "owner.json");
  const owner = JSON.parse(fs.readFileSync(ownerPath));
  const pending = { ...owner, pending: { offset: bytes.length, prefixHash: digest(bytes),
    recordBase64: Buffer.from(JSON.stringify(record) + "\n").toString("base64") } };
  const fd = fs.openSync(ownerPath, "w");
  try { fs.writeFileSync(fd, JSON.stringify(pending)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  const directory = fs.openSync(ledgerPath + ".lock", fs.constants.O_RDONLY);
  try { fs.fsyncSync(directory); } finally { fs.closeSync(directory); }
}
const malformedHttpsReference = raw => /\\|%(?![0-9a-f]{2})/iu.test(raw)
  || (/^https:/iu.test(raw) && !/^https:\/\/[^/?#]+/iu.test(raw))
  || (raw.startsWith("//") && !/^\/\/[^/?#]+/u.test(raw));
const locationHasControlsOrSpace = raw => [...raw].some(character => character.charCodeAt(0) <= 32 || character.charCodeAt(0) === 127);
// Only Location is retained, in an owner-only local receipt outside all source artifacts.
// Public output deliberately suppresses every path segment as well as query/userinfo/fragment.
function diagnosticLocation(raw, status, policy = A6_MAX_DIAGNOSTIC_POLICY, baseUrl = policy.initialUrl) {
  const strict = policy === BARKBOX_DIAGNOSTIC_POLICY || policy === C261_WIX_TERMINAL_POLICY
    || policy === MICROSOFT_DIAGNOSTIC_POLICY || policy === C324_DIAGNOSTIC_POLICY || policy === C326_DIAGNOSTIC_POLICY;
  const bytes = raw === null ? null : Buffer.from(raw, "utf8"), hasLocation = raw !== null;
  let reason = status === 0 ? "TRANSPORT_OUTCOME_UNKNOWN" : "MISSING_LOCATION", safeLocation = null;
  if (hasLocation) {
    reason = "INVALID_LOCATION";
    if (strict && raw.trim().length === 0) reason = "EMPTY_LOCATION";
    else if (strict && ![301, 302, 303, 307, 308].includes(status))
      reason = "LOCATION_WITHOUT_REDIRECT_STATUS";
    else if (bytes.length > 8192) reason = "LOCATION_OVERSIZE";
    else if (locationHasControlsOrSpace(raw)) reason = "LOCATION_CONTROLS_OR_SPACE";
    // WHATWG URL parsing can repair malformed HTTPS references into plausible destinations.
    else if (strict && malformedHttpsReference(raw)) reason = "INVALID_LOCATION";
    else {
      try {
        const url = new URL(raw, baseUrl);
        if (url.protocol !== "https:") reason = "NON_HTTPS_LOCATION";
        else if (url.username || url.password) reason = "LOCATION_CREDENTIALS";
        else if (url.hash) reason = "LOCATION_FRAGMENT";
        else if (url.port) reason = "LOCATION_ALTERNATE_PORT";
        else if (net.isIP(url.hostname.replace(/^\[|\]$/gu, "")) || !url.hostname.includes(".")
          || /(?:^|\.)(?:localhost|local|internal|test|invalid)$/u.test(url.hostname)) reason = "LOCATION_NON_PUBLIC_LITERAL";
        else {
          reason = url.search ? "QUERY_REDACTED_NO_FOLLOW" : "LOCATION_REDACTED_NO_FOLLOW";
          safeLocation = { scheme: "https", host: url.hostname, path: "/[REDACTED]" };
        }
      } catch { /* bounded private bytes remain available for human review */ }
    }
  }
  return { rawLocationBase64: bytes?.subarray(0, policy.maximumRetainedLocationBytes).toString("base64") ?? null,
    rawLocationTruncated: Boolean(bytes && bytes.length > policy.maximumRetainedLocationBytes),
    summary: { hasLocation, locationSha256: bytes ? digest(bytes) : null, locationBytes: bytes?.length ?? 0,
      safeLocation, reason, followed: false } };
}
function readDiagnosticReceipt(file, missing = false) {
  let fd;
  try { fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW); }
  catch (error) { if (missing && error.code === "ENOENT") return null; refuse("diagnostic private receipt unreadable"); }
  try {
    const before = fs.fstatSync(fd);
    if (!before.isFile() || before.nlink !== 1 || before.uid !== process.getuid()
      || (before.mode & 0o777) !== 0o600 || before.size > 2 * 1024 * 1024) refuse("diagnostic private owner-only receipt required");
    const bytes = fs.readFileSync(fd);
    if (fs.realpathSync(file) !== file || [fs.fstatSync(fd), fs.lstatSync(file)].some(current =>
      ["dev", "ino", "uid", "mode", "nlink", "size", "mtimeMs", "ctimeMs"].some(key => current[key] !== before[key])))
      refuse("diagnostic private receipt changed during read");
    return bytes;
  } finally { fs.closeSync(fd); }
}
function writeDiagnosticReceipt(file, value) {
  const bytes = Buffer.from(JSON.stringify(value) + "\n");
  let fd;
  try {
    fd = fs.openSync(file, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, 0o600);
    let offset = 0;
    while (offset < bytes.length) {
      const written = fs.writeSync(fd, bytes, offset, bytes.length - offset);
      if (!Number.isSafeInteger(written) || written < 1) refuse("diagnostic receipt append made no progress");
      offset += written;
    }
    fs.fsyncSync(fd);
    const directory = fs.openSync(path.dirname(file), fs.constants.O_RDONLY);
    try { fs.fsyncSync(directory); } finally { fs.closeSync(directory); }
  } finally { if (fd !== undefined) fs.closeSync(fd); }
  if (!readDiagnosticReceipt(file).equals(bytes)) refuse("diagnostic private receipt identity differs");
  return digest(bytes);
}
const isLocationDiagnostic = window => isMicrosoftDiagnostic(window) || isC324FifthRedirectDiagnostic(window)
  || isC326FabFitFunDiagnostic(window) || [4, 7, BARKBOX_DIAGNOSTIC_SCHEMA].includes(window?.schemaVersion);
const isBoundSourceWindow = window => isCompletionSourceWindow(window) || isC265ScopedRenewal(window) || isPartialSourceSuccessor(window);
const supportsTargetStops = window => [3, 5, 8].includes(window.schemaVersion) || isBoundSourceWindow(window);
const healthAccepted = status => ["REACHABLE", "ACCESS_RESTRICTED"].includes(classifyHttpStatus(status));
const claimsFor = (state, window) => [...state.claims.values()].filter(claim => claim.windowId === window.windowId);
const firstPartialTarget = window => isC328SourceSuccessor(window) ? window.partialPlan.targets[0].initialUrl
  : isC327SourceSuccessor(window) ? C327_FABFITFUN_REDIRECT.initialUrl : MICROSOFT_DIAGNOSTIC_POLICY.initialUrl;
const wixLastReady = (state, window) => claimsFor(state, window)
  .filter(claim => claim.done && completionOrdinaryUrls(window).includes(claim.initialUrl)).length === completionOrdinaryUrls(window).length;
const requiresWixLast = window => [C261_COMPLETION_SCHEMA, C263_COMPLETION_SCHEMA, C265_COMPLETION_SCHEMA].includes(window.schemaVersion);
const wixTerminalDiagnostic = (window, initialUrl, status, nextUrl) => requiresWixLast(window)
  && initialUrl === C260_WIX_URL && [301, 302, 303, 307, 308].includes(status) && nextUrl === null;
const diagnosticSpec = window => requiresWixLast(window)
  ? { policy: C261_WIX_TERMINAL_POLICY, hash: C261_WIX_TERMINAL_POLICY_SHA256,
    suffix: ".wix-terminal-location-private.json", type: "WIX_TERMINAL_LOCATION_PRIVATE_RECEIPT" }
  : isC326FabFitFunDiagnostic(window)
  ? { policy: C326_DIAGNOSTIC_POLICY, hash: C326_DIAGNOSTIC_POLICY_SHA256,
    suffix: ".fabfitfun-head-location-private.json", type: "C326_FABFITFUN_HEAD_PRIVATE_RECEIPT" }
  : isC324FifthRedirectDiagnostic(window)
  ? { policy: C324_DIAGNOSTIC_POLICY, hash: C324_DIAGNOSTIC_POLICY_SHA256,
    suffix: ".microsoft-fifth-redirect-private.json", type: "C324_FIFTH_REDIRECT_PRIVATE_RECEIPT" }
  : isMicrosoftDiagnostic(window)
  ? { policy: MICROSOFT_DIAGNOSTIC_POLICY, hash: MICROSOFT_DIAGNOSTIC_POLICY_SHA256,
    suffix: ".microsoft-get-location-private.json", type: "MICROSOFT_GET_DIAGNOSTIC_PRIVATE_RECEIPT" }
  : window.schemaVersion === BARKBOX_DIAGNOSTIC_SCHEMA
  ? { policy: BARKBOX_DIAGNOSTIC_POLICY, hash: BARKBOX_DIAGNOSTIC_POLICY_SHA256,
    suffix: ".barkbox-location-private.json", type: "BARKBOX_HEAD_DIAGNOSTIC_PRIVATE_RECEIPT" }
  : window.schemaVersion === 7
  ? { policy: ALLTRAILS_DIAGNOSTIC_POLICY, hash: ALLTRAILS_DIAGNOSTIC_POLICY_SHA256,
    suffix: ".alltrails-get-location-private.json", type: "ALLTRAILS_GET_DIAGNOSTIC_PRIVATE_RECEIPT" }
  : { policy: A6_MAX_DIAGNOSTIC_POLICY, hash: A6_MAX_DIAGNOSTIC_POLICY_SHA256,
    suffix: ".max-location-private.json", type: "MAX_LOCATION_DIAGNOSTIC_PRIVATE_RECEIPT" };
function validateDiagnosticReceipt(file, item, window) {
  const bytes = readDiagnosticReceipt(file);
  if (fs.realpathSync(file) !== file || !bytes.length || bytes.at(-1) !== 10 || digest(bytes) !== item.receiptSha256)
    refuse("diagnostic receipt changed or missing");
  let receipt;
  try { receipt = JSON.parse(bytes.toString("utf8")); } catch { refuse("diagnostic receipt unreadable"); }
  const spec = diagnosticSpec(window);
  if (receipt.type !== spec.type || receipt.windowId !== item.windowId
    || receipt.recordSha256 !== item.recordSha256 || receipt.attemptId !== item.attemptId || receipt.at !== item.at
    || receipt.status !== item.status || receipt.diagnosticPolicySha256 !== spec.hash
    || receipt.exclusion !== "PRIVATE_LOCAL_NO_GIT_NO_BACKUP_NO_CONSOLE") refuse("diagnostic receipt binding changed");
}
function allocationLedgerPrefix(allocation, bytes) {
  let end = 0;
  for (let index = 0; index < allocation.ledgerPrefixRecords; index++) {
    const next = bytes.indexOf(10, end);
    if (next < 0) refuse("allocation prefix missing");
    end = next + 1;
  }
  return bytes.subarray(0, end);
}

function assertProspectiveAllocationPrefix(allocation, binding, prefix) {
  const observed = inspectProspectiveWindowStartHistory(binding.window, prefix, APPROVED_ACQUISITION_LEDGER, binding.windows);
  if (![5, 6].includes(allocation.schemaVersion) || allocation.ledgerPrefixSha256 !== digest(prefix)
    || allocation.globalConsumedStarts !== prefix.toString("utf8").trimEnd().split("\n").map(JSON.parse).filter(row => row.type === "START").length
    || allocation.pilotConsumedStarts !== observed.cumulativeScopedStarts
    || canonical(allocation.groupConsumedStarts) !== canonical(observed.cumulativeScopedGroups)
    || (allocation.schemaVersion === 5 && (allocation.windowConsumedStarts !== observed.phaseStarts.scoped
      || canonical(allocation.windowGroupConsumedStarts) !== canonical(observed.scopedGroups)))
    || (allocation.schemaVersion === 6 && observed.windows.some(window =>
      binding.windows.some(record => [2, 6, 9, 15].includes(record.schemaVersion) && record.windowId === window.windowId)
      && window.phaseStarts.scoped !== 0)))
    refuse("signed allocation prefix or consumed counters differ from observed history");
}

/** Read-only prefix fence shared with SCOPED charging. The caller verifies the signature and window chain. */
export function assertC265FiniteAllocationPrefix(allocation, binding, bytes) {
  if (allocation?.schemaVersion !== 6 || binding.window?.schemaVersion !== 15)
    refuse("exact finite allocation and active window required");
  assertProspectiveAllocationPrefix(allocation, binding, allocationLedgerPrefix(allocation, bytes));
}

function journalState(file, binding, rows) {
  const bytes = privateFile(file, true);
  const state = { claims: new Map(), targets: new Set(), requests: [], pending: null, stopped: false, lastAt: 0 };
  if (bytes && bytes.length && bytes.at(-1) !== 10) refuse("torn journal");
  const windows = binding.windows || [binding.window], records = new Map(windows.map(window => [window.windowId,
    { window, recordSha256: digest(canonical(window)) }]));
  const successor = windows.find(window => window.schemaVersion === 3);
  const diagnostic = windows.find(window => window.schemaVersion === 4);
  const capacitySource = windows.find(window => window.schemaVersion === 5);
  const allTrails = windows.find(window => window.schemaVersion === 7);
  const refresh = windows.find(window => window.schemaVersion === 8);
  const barkBox = windows.find(window => window.schemaVersion === BARKBOX_DIAGNOSTIC_SCHEMA);
  const completion = windows.find(window => window.schemaVersion === C260_COMPLETION_SCHEMA);
  const wixLast = windows.find(window => window.schemaVersion === C261_COMPLETION_SCHEMA);
  const post429 = windows.find(window => window.schemaVersion === C263_COMPLETION_SCHEMA);
  const finalTwo = windows.find(window => window.schemaVersion === C265_COMPLETION_SCHEMA);
  const finite = windows.find(window => window.schemaVersion === 15);
  const renewal = windows.find(isC265ScopedRenewal), microsoft = windows.find(isMicrosoftDiagnostic);
  const partial = windows.find(isC323SourceSuccessor), fifth = windows.find(isC324FifthRedirectDiagnostic);
  const afterFifth = windows.find(isC325SourceSuccessor);
  const fabfitfun = windows.find(isC326FabFitFunDiagnostic);
  const remainder = windows.find(isC327SourceSuccessor);
  const afterRateLimit = windows.find(isC328SourceSuccessor);
  if (renewal) {
    const original = A6_C265_FINITE_SOURCE, prefix = bytes?.subarray(0, original.journalBytes);
    const renewedEnd = microsoft?.refreshPredecessor.journalPrefixBytes ?? finite?.sourceBasis?.journalBytes ?? bytes?.length;
    if (!prefix || prefix.length !== original.journalBytes || prefix.at(-1) !== 10 || digest(prefix) !== original.journalSha256
      || bytes.subarray(original.journalBytes, renewedEnd).toString("utf8").trimEnd().split("\n").filter(Boolean)
        .some(line => JSON.parse(line).windowId !== renewal.windowId))
      refuse("scoped renewal changed immutable source journal or appended a foreign event");
  }
  if (microsoft) {
    const prior = C321_STOPPED_SOURCE;
    const prefix = bytes?.subarray(0, prior.journalBytes);
    if (!prefix || prefix.length !== prior.journalBytes || prefix.at(-1) !== 10 || digest(prefix) !== prior.journalSha256)
      refuse("Microsoft diagnostic C321 journal prefix changed");
    const events = prefix.toString("utf8").trimEnd().split("\n").map(JSON.parse);
    const stop = events.at(-2), response = events.at(-1);
    if (stop?.type !== "STOP" || response?.type !== "RESPONSE"
      || [stop, response].some(event => event.windowId !== prior.windowId || event.recordSha256 !== prior.recordSha256
        || event.status !== 302 || event.ordinal !== 1)
      || response.at !== stop.at || response.attemptId !== stop.attemptId || response.nextUrl !== null)
      refuse("Microsoft diagnostic requires the exact durable C321 STOP");
  }
  if (partial) {
    const prior = C322_CONSUMED_DIAGNOSTIC, prefix = bytes?.subarray(0, prior.journalBytes);
    if (!prefix || prefix.length !== prior.journalBytes || prefix.at(-1) !== 10 || digest(prefix) !== prior.journalSha256)
      refuse("C323 requires the exact C322 diagnostic STOP prefix");
  }
  if (fifth) {
    const prior = C323_STOPPED_SUCCESSOR, prefix = bytes?.subarray(0, prior.journalBytes);
    if (!prefix || prefix.length !== prior.journalBytes || prefix.at(-1) !== 10 || digest(prefix) !== prior.journalSha256)
      refuse("C324 requires the exact C323 durable STOP prefix");
  }
  if (afterFifth) {
    const prior = C324_CONSUMED_DIAGNOSTIC, prefix = bytes?.subarray(0, prior.journalBytes);
    if (!prefix || prefix.length !== prior.journalBytes || prefix.at(-1) !== 10 || digest(prefix) !== prior.journalSha256)
      refuse("C325 requires the exact C324 diagnostic STOP prefix");
  }
  if (fabfitfun) {
    const prior = C325_STOPPED_SOURCE, prefix = bytes?.subarray(0, prior.journalBytes);
    if (!prefix || prefix.length !== prior.journalBytes || prefix.at(-1) !== 10 || digest(prefix) !== prior.journalSha256)
      refuse("C326 requires the exact C325 durable STOP prefix");
  }
  if (remainder) {
    const prior = C326_CONSUMED_DIAGNOSTIC, prefix = bytes?.subarray(0, prior.journalBytes);
    if (!prefix || prefix.length !== prior.journalBytes || prefix.at(-1) !== 10 || digest(prefix) !== prior.journalSha256)
      refuse("C327 requires the exact consumed C326 journal prefix");
  }
  if (afterRateLimit) {
    const prior = C327_CONSUMED_SOURCE_STOP, prefix = bytes?.subarray(0, prior.journalBytes);
    if (!prefix || prefix.length !== prior.journalBytes || prefix.at(-1) !== 10 || digest(prefix) !== prior.journalSha256)
      refuse("C328 requires the exact consumed C327 journal prefix");
    const events = prefix.toString("utf8").trimEnd().split("\n").map(JSON.parse);
    const stop = events.at(-2), response = events.at(-1);
    if (stop?.type !== "STOP" || response?.type !== "RESPONSE"
      || [stop, response].some(event => event.windowId !== prior.windowId || event.recordSha256 !== prior.recordSha256
        || event.status !== 429 || event.ordinal !== 3 || event.at !== prior.terminalAt)
      || stop.attemptId !== response.attemptId || response.nextUrl !== null)
      refuse("C328 requires the exact C327 terminal 429 STOP");
  }
  if (finite) {
    const source = finite.sourceBasis ?? A6_C265_FINITE_SOURCE, prefix = bytes?.subarray(0, source.journalBytes);
    if (!prefix || prefix.length !== source.journalBytes || prefix.at(-1) !== 10
      || digest(prefix) !== source.journalSha256) refuse("C265 immutable source journal prefix changed");
    const sourceEvents = prefix.toString("utf8").trimEnd().split("\n").map(JSON.parse);
    const suffixEvents = bytes.subarray(source.journalBytes).toString("utf8").trimEnd();
    const finiteIds = new Set(windows.filter(window => window.schemaVersion === 15).map(window => window.windowId));
    if (sourceEvents.filter(event => event.type === "REQUEST").length !== source.journalRequests
      || sourceEvents.some(event => Date.parse(event.at) >= Date.parse(finite.approvedAt))
      || (suffixEvents && suffixEvents.split("\n").map(JSON.parse).some(event => !finiteIds.has(event.windowId))))
      refuse("C265 source journal boundary or finite-only suffix changed");
  }
  if (finalTwo) {
    const prior = finalTwo.refreshPredecessor, prefix = bytes?.subarray(0, prior.journalPrefixBytes);
    if (!prefix || prefix.length !== prior.journalPrefixBytes || prefix.at(-1) !== 10
      || digest(prefix) !== prior.journalPrefixSha256) refuse("final-two retained journal prefix changed");
    const events = prefix.toString("utf8").trimEnd().split("\n").map(line => JSON.parse(line));
    if (events.filter(event => event.type === "REQUEST").length !== 479
      || events.some(event => Date.parse(event.at) >= Date.parse(finalTwo.effectiveFrom)))
      refuse("final-two requires exact479-request cap-HOLD prefix");
  }

  if (post429) {
    const prior = post429.refreshPredecessor, prefix = bytes?.subarray(0, prior.journalPrefixBytes);
    if (!prefix || prefix.length !== prior.journalPrefixBytes || prefix.at(-1) !== 10
      || digest(prefix) !== prior.journalPrefixSha256) refuse("post429 retained journal prefix changed");
    const events = prefix.toString("utf8").trimEnd().split("\n").map(line => JSON.parse(line));
    const stop = events.at(-2), response = events.at(-1);
    if (events.filter(event => event.type === "REQUEST").length !== 367
      || response?.type !== "RESPONSE" || response.windowId !== prior.windowId
      || response.recordSha256 !== prior.recordSha256 || response.status !== 429 || response.ordinal !== 3 || response.nextUrl !== null
      || stop?.type !== "STOP" || stop.status !== 429 || stop.attemptId !== response.attemptId
      || Date.parse(response.at) >= Date.parse(post429.effectiveFrom))
      refuse("post429 requires exact C261 terminal429 STOP");
  }
  if (wixLast) {
    const prior = wixLast.refreshPredecessor, prefix = bytes?.subarray(0, prior.journalPrefixBytes);
    if (!prefix || prefix.length !== prior.journalPrefixBytes || prefix.at(-1) !== 10
      || digest(prefix) !== prior.journalPrefixSha256) refuse("Wix-last retained journal prefix changed");
    const events = prefix.toString("utf8").trimEnd().split("\n").map(line => JSON.parse(line));
    const first = events.at(-4), stop = events.at(-2), response = events.at(-1);
    if (events.filter(event => event.type === "REQUEST").length !== 364
      || response?.type !== "RESPONSE" || response.windowId !== prior.windowId
      || response.recordSha256 !== prior.recordSha256 || response.status !== 302 || response.ordinal !== 2 || response.nextUrl !== null
      || first?.type !== "RESPONSE" || first.status !== 302 || first.ordinal !== 1 || first.attemptId !== response.attemptId
      || stop?.type !== "STOP" || stop.status !== 302 || stop.attemptId !== response.attemptId
      || Date.parse(response.at) >= Date.parse(wixLast.effectiveFrom))
      refuse("Wix-last requires the exact C260 second-302 STOP");
  }
  if (completion) {
    const prior = completion.refreshPredecessor;
    const prefix = bytes?.subarray(0, prior.journalPrefixBytes);
    if (!prefix || prefix.length !== prior.journalPrefixBytes || prefix.at(-1) !== 10
      || digest(prefix) !== prior.journalPrefixSha256) refuse("completion retained journal prefix changed");
    const events = prefix.toString("utf8").trimEnd().split("\n").map(line => JSON.parse(line));
    const stop = events.at(-2), response = events.at(-1);
    if (events.filter(event => event.type === "REQUEST").length !== 362
      || response?.type !== "DIAGNOSTIC_RESPONSE" || response.windowId !== prior.windowId
      || response.recordSha256 !== prior.recordSha256 || response.status !== 403 || response.nextUrl !== null
      || stop?.type !== "STOP" || stop.status !== 403 || stop.attemptId !== response.attemptId
      || Date.parse(response.at) >= Date.parse(completion.effectiveFrom))
      refuse("completion requires exact consumed BarkBox HEAD403");
  }
  if (barkBox) {
    const prior = barkBox.refreshPredecessor;
    if (!bytes || bytes.length < prior.journalPrefixBytes || bytes[prior.journalPrefixBytes - 1] !== 10
      || digest(bytes.subarray(0, prior.journalPrefixBytes)) !== prior.journalPrefixSha256)
      refuse("BarkBox diagnostic retained journal prefix changed");
    const events = bytes.subarray(0, prior.journalPrefixBytes).toString("utf8").trimEnd().split("\n").map(JSON.parse);
    const response = events.at(-1), stop = events.at(-2);
    const claim = events.find(event => event.type === "CLAIM" && event.attemptId === response?.attemptId);
    if (stop?.type !== "STOP" || response?.type !== "RESPONSE" || response.windowId !== prior.windowId
      || stop.windowId !== prior.windowId || stop.attemptId !== response.attemptId || stop.status !== 301
      || response.status !== 301 || response.nextUrl !== null || claim?.initialUrl !== BARKBOX_DIAGNOSTIC_POLICY.initialUrl
      || Date.parse(response.at) >= Date.parse(barkBox.effectiveFrom))
      refuse("BarkBox diagnostic requires its exact predecessor terminal 301");
  }
  if (successor) {
    const prior = successor.integrationPredecessor;
    if (!bytes || bytes.length < prior.journalPrefixBytes || bytes[prior.journalPrefixBytes - 1] !== 10
      || digest(bytes.subarray(0, prior.journalPrefixBytes)) !== prior.journalPrefixSha256)
      refuse("successor retained journal prefix changed");
    const rootEvents = bytes.subarray(0, prior.journalPrefixBytes).toString("utf8").trim().split("\n").map(line => JSON.parse(line));
    const claims = rootEvents.filter(event => event.type === "CLAIM");
    const stops = rootEvents.filter(event => event.type === "STOP");
    const tail = rootEvents.at(-1);
    if (rootEvents.some(event => event.windowId !== prior.windowId || event.recordSha256 !== prior.recordSha256)
      || claims.length !== 8 || new Set(claims.map(event => event.initialUrl)).size !== 8
      || claims.some(event => !A6_INTEGRATION_SETTLED_TARGETS.includes(event.initialUrl))
      || rootEvents.filter(event => event.type === "REQUEST").length !== 18 || stops.length !== 1
      || stops[0].status !== 403 || stops[0].attemptId !== claims.at(-1)?.attemptId
      || claims.at(-1)?.initialUrl !== "https://account.tidal.com/subscription"
      || tail?.type !== "RESPONSE" || tail.status !== 403 || tail.attemptId !== stops[0].attemptId
      || Date.parse(tail.at) >= Date.parse(successor.effectiveFrom)) refuse("successor requires exact settled terminal403 predecessor");
  }
  if (diagnostic) {
    const prior = diagnostic.diagnosticPredecessor;
    if (!bytes || bytes.length < prior.journalPrefixBytes || bytes[prior.journalPrefixBytes - 1] !== 10
      || digest(bytes.subarray(0, prior.journalPrefixBytes)) !== prior.journalPrefixSha256)
      refuse("diagnostic retained journal prefix changed");
    const events = bytes.subarray(0, prior.journalPrefixBytes).toString("utf8").trim().split("\n").map(line => JSON.parse(line));
    const tail = events.at(-1), stops = events.filter(event => event.type === "STOP" && event.windowId === prior.windowId);
    const claims = events.filter(event => event.type === "CLAIM" && event.windowId === prior.windowId);
    const expectedTargets = ["https://account.uber.com/membership", "https://accounts.intuit.com/",
      "https://admin.shopify.com/settings/billing", "https://app.dashlane.com/settings/subscription",
      "https://app.whoop.com/account", "https://apps.apple.com/account/subscriptions", A6_MAX_DIAGNOSTIC_POLICY.initialUrl];
    if (events.some(event => ![successor.windowId, successor.integrationPredecessor.windowId].includes(event.windowId))
      || events.filter(event => event.type === "REQUEST" && event.windowId === prior.windowId).length !== 10
      || claims.length !== 7 || claims.some((claim, index) => claim.initialUrl !== expectedTargets[index])
      || stops.length !== 3 || stops[0].status !== 403 || stops[1].status !== 403 || stops[2].status !== 301
      || tail?.type !== "RESPONSE" || tail.windowId !== prior.windowId || tail.recordSha256 !== prior.recordSha256
      || tail.status !== 301 || tail.nextUrl !== null || tail.attemptId !== claims.at(-1)?.attemptId
      || Date.parse(tail.at) >= Date.parse(diagnostic.effectiveFrom)) refuse("diagnostic requires exact terminal301 predecessor");
  }
  if (capacitySource) {
    const prior = capacitySource.sourcePredecessor;
    if (!bytes || bytes.length < prior.journalPrefixBytes || bytes[prior.journalPrefixBytes - 1] !== 10
      || digest(bytes.subarray(0, prior.journalPrefixBytes)) !== prior.journalPrefixSha256)
      refuse("capacity source retained journal prefix changed");
    const events = bytes.subarray(0, prior.journalPrefixBytes).toString("utf8").trim().split("\n").map(line => JSON.parse(line));
    const tail = events.at(-1), stop = events.at(-2);
    if (events.filter(event => event.type === "REQUEST").length !== 29
      || tail?.type !== "DIAGNOSTIC_RESPONSE" || tail.status !== 301 || tail.nextUrl !== null
      || tail.windowId !== prior.windowId || tail.recordSha256 !== prior.recordSha256
      || stop?.type !== "STOP" || stop.status !== 301 || stop.attemptId !== tail.attemptId
      || Date.parse(tail.at) >= Date.parse(capacitySource.effectiveFrom)) refuse("capacity source requires exact stopped diagnostic history");
  }
  if (allTrails) {
    const prior = allTrails.sourcePredecessor;
    if (!bytes || bytes.length < prior.journalPrefixBytes || bytes[prior.journalPrefixBytes - 1] !== 10
      || digest(bytes.subarray(0, prior.journalPrefixBytes)) !== prior.journalPrefixSha256)
      refuse("AllTrails diagnostic predecessor journal changed");
    const events = bytes.subarray(0, prior.journalPrefixBytes).toString("utf8").trim().split("\n").map(JSON.parse);
    const claims = events.filter(event => event.type === "CLAIM" && event.windowId === prior.windowId);
    const failed = claims.find(event => event.initialUrl === ALLTRAILS_DIAGNOSTIC_POLICY.initialUrl);
    const requests = events.filter(event => event.type === "REQUEST" && event.record.acquisition.attemptId === failed?.attemptId);
    const response = events.filter(event => event.type === "RESPONSE" && event.attemptId === failed?.attemptId).at(-1);
    if (events.filter(event => event.type === "REQUEST").length !== 239 || claims.length !== 123
      || requests.length !== 1 || requests[0].record.acquisition.method !== "HEAD"
      || response?.status !== 404 || response.nextUrl !== null
      || Date.parse(events.at(-1).at) >= Date.parse(allTrails.effectiveFrom))
      refuse("AllTrails diagnostic requires the completely settled C237 and its exact HEAD404");
  }
  if (refresh) {
    const prior = refresh.refreshPredecessor;
    if (!bytes || bytes.length < prior.journalPrefixBytes || bytes[prior.journalPrefixBytes - 1] !== 10
      || digest(bytes.subarray(0, prior.journalPrefixBytes)) !== prior.journalPrefixSha256)
      refuse("refresh retained journal prefix changed");
    const events = bytes.subarray(0, prior.journalPrefixBytes).toString("utf8").trim().split("\n").map(JSON.parse);
    const tail = events.at(-1), stop = events.at(-2);
    if (events.filter(event => event.type === "REQUEST").length !== 240
      || tail?.type !== "DIAGNOSTIC_RESPONSE" || tail.windowId !== prior.windowId
      || tail.recordSha256 !== prior.recordSha256 || tail.status !== 403 || tail.nextUrl !== null
      || stop?.type !== "STOP" || stop.status !== 403 || stop.attemptId !== tail.attemptId
      || Date.parse(tail.at) >= Date.parse(refresh.effectiveFrom))
      refuse("refresh requires exact terminal AllTrails GET403 and retained240START history");
  }
  const stoppedWindows = new Set(), stoppedProgrammes = new Set();
  const isStopped = window => stoppedWindows.has(window.windowId)
    || ([2, 6, 9, 15].includes(window.schemaVersion) && stoppedProgrammes.has(window.programme.programmeId));
  const starts = rows.filter(row => row.type === "START" && records.has(row.acquisition?.windowId));
  // Match each committed START at most once while replaying the entire journal.
  const unmatchedStarts = new Map();
  for (const start of starts) {
    const key = canonical(start);
    unmatchedStarts.set(key, (unmatchedStarts.get(key) ?? 0) + 1);
  }
  for (const line of bytes?.toString("utf8").split("\n").filter(Boolean) || []) {
    let event;
    try { event = JSON.parse(line); } catch { refuse("malformed journal"); }
    const eventKind = event?.type?.replace(/^SCOPED_/u, "ANCHOR_");
    const keys = eventKind === "ANCHOR_OUTCOME" ? ["type", "at", "windowId", "recordSha256", "schemaVersion", "phase", "attemptId", "policySha256", "bodySha256", "byteLength", "receiptSha256", "error", "sourceId", "runAttemptId", "documents"]
      : eventKind === "ANCHOR_CONFIRMATION" ? ["type", "at", "windowId", "recordSha256", "attemptId", "schemaVersion"]
      : eventKind === "ANCHOR_CLAIM" ? ["type", "at", "windowId", "recordSha256", "attemptId", "initialUrl", "phase", "schemaVersion", "sourceId", "runAttemptId"]
      : eventKind === "REGISTRATION_OUTCOME" ? ["type", "at", "windowId", "recordSha256", "schemaVersion", "phase", "attemptId", "policySha256", "bodySha256", "byteLength", "receiptSha256", "error"]
      : eventKind === "HEADERS" ? ["type", "at", "windowId", "recordSha256", "attemptId", "ordinal", "status", "location"]
      : eventKind === "RESPONSE_BODY" ? ["type", "at", "windowId", "recordSha256", "attemptId", "ordinal", "status", "nextUrl", "bytesSha256", "byteLength", "complete"]
      : eventKind === "REGISTRATION_CLAIM" ? ["type", "at", "windowId", "recordSha256", "attemptId", "initialUrl", "phase", "schemaVersion"]
      : eventKind === "CLAIM" ? ["type", "at", "windowId", "recordSha256", "attemptId", "initialUrl"]
      : eventKind === "REQUEST" ? ["type", "at", "windowId", "recordSha256", "record"]
        : eventKind === "DIAGNOSTIC_RESPONSE" ? ["type", "at", "windowId", "recordSha256", "attemptId", "ordinal", "status", "nextUrl", "receiptSha256"]
        : eventKind === "RESPONSE" ? ["type", "at", "windowId", "recordSha256", "attemptId", "ordinal", "status", "nextUrl"]
          : eventKind === "STOP" ? ["type", "at", "windowId", "recordSha256", "attemptId", "ordinal", "status"] : [];
    const item = fields(event, keys), at = Date.parse(item.at), eventBinding = records.get(item.windowId);
    if (!Number.isFinite(at) || new Date(at).toISOString() !== item.at || at < state.lastAt
      || !eventBinding || item.recordSha256 !== eventBinding.recordSha256
      || at < Date.parse(eventBinding.window.effectiveFrom)
      || (at >= Date.parse(eventBinding.window.expiresAt)
        && !(isLocationDiagnostic(eventBinding.window) && ["STOP", "DIAGNOSTIC_RESPONSE"].includes(eventKind))))
      refuse("foreign/rollback journal");
    state.stopped = isStopped(eventBinding.window);
    state.lastAt = at;
    if (eventKind === "ANCHOR_CONFIRMATION") {
      const claim = state.claims.get(item.attemptId);
      if (!claim || claim.windowId !== item.windowId || claim.recordSha256 !== item.recordSha256 || claim.phase !== (item.type === "SCOPED_CONFIRMATION" ? "scoped" : "anchor") || claim.done || state.pending || state.stopped
        || item.schemaVersion !== 1 || claim.pass !== "FIRST_PASS" || claim.nextUrl !== null
        || !claim.body?.complete || claim.body.status !== 200 || claim.ordinal !== 1)
        refuse("confirmation exceeds the original source allowance or first pass did not settle");
      claim.pass = "CONFIRMATION_PASS"; claim.nextUrl = claim.initialUrl; continue;
    }
    if (eventKind === "ANCHOR_OUTCOME") {
      const claim = state.claims.get(item.attemptId);
      if (!claim || claim.windowId !== item.windowId || claim.recordSha256 !== item.recordSha256 || claim.phase !== (item.type === "SCOPED_OUTCOME" ? "scoped" : "anchor") || state.pending || claim.outcome || item.schemaVersion !== 1
        || item.phase !== claim.phase || item.sourceId !== claim.sourceId || item.runAttemptId !== claim.runAttemptId
        || item.policySha256 !== prospectiveWindowPolicySha256(eventBinding.window) || !Array.isArray(item.documents)
        || item.documents.some(document => !claim.bodies.some(body => body.complete && body.status === 200
          && body.pass === document.phase && body.bytesSha256 === document.bodySha256 && body.byteLength === document.byteLength)
          || !/^[a-f0-9]{64}$/.test(document.receiptSha256))) refuse("anchor outcome association differs");
      claim.done = true; claim.outcome = item; continue;
    }
    if (eventKind === "REGISTRATION_OUTCOME") {
      const claim = state.claims.get(item.attemptId);
      if (!claim || claim.windowId !== item.windowId || claim.recordSha256 !== item.recordSha256 || claim.phase !== item.phase || !claim.done || claim.outcome || item.schemaVersion !== 1
        || item.policySha256 !== prospectiveWindowPolicySha256(eventBinding.window)
        || (item.receiptSha256 !== null && (!/^[a-f0-9]{64}$/.test(item.receiptSha256)
          || item.bodySha256 !== claim.body?.bytesSha256 || item.byteLength !== claim.body?.byteLength)))
        refuse("registration outcome association differs");
      claim.outcome = item; continue;
    }
    if (["CLAIM", "REGISTRATION_CLAIM", "ANCHOR_CLAIM"].includes(eventKind)) {
      const phase = eventKind === "CLAIM" ? "integration" : item.phase;
      if (eventKind === "REGISTRATION_CLAIM" && (item.schemaVersion !== 1
        || !["registrationOnePay", "registrationPayPal"].includes(phase))) refuse("registration claim version/phase");
      if (eventKind === "ANCHOR_CLAIM" && (phase !== (item.type === "SCOPED_CLAIM" ? "scoped" : "anchor") || item.schemaVersion !== 1
        || typeof item.sourceId !== "string" || !item.sourceId || typeof item.runAttemptId !== "string" || !item.runAttemptId))
        refuse("anchor source/run identity required");
      const owner = item.windowId + "\\n" + phase + "\\n" + item.initialUrl;
      if (!/^[a-f0-9]{32}$/.test(item.attemptId || "") || state.claims.has(item.attemptId) || state.targets.has(owner))
        refuse("duplicate claim");
      if (isBoundSourceWindow(eventBinding.window))
        prospectiveWindowTransportTarget(eventBinding.window, { phase, initialUrl: item.initialUrl });
      else prospectiveTransportTarget({ phase, initialUrl: item.initialUrl });
      if (requiresWixLast(eventBinding.window) && item.initialUrl === C260_WIX_URL
        && !wixLastReady(state, eventBinding.window)) refuse("Wix claimed before 64 settled targets");
      state.targets.add(owner);
      state.claims.set(item.attemptId, { windowId: item.windowId, recordSha256: item.recordSha256, phase, initialUrl: item.initialUrl, nextUrl: item.initialUrl, ordinal: 0, done: false,
        ...(["anchor", "scoped"].includes(phase) ? { sourceId: item.sourceId, runAttemptId: item.runAttemptId, pass: "FIRST_PASS", bodies: [] } : {}) });
    } else if (eventKind === "REQUEST") {
      const row = item.record, claim = state.claims.get(row?.acquisition?.attemptId), meta = row?.acquisition;
      if (state.pending || state.stopped || !claim || claim.done || !meta || item.at !== row.at
        || meta.phase !== claim.phase || meta.windowId !== claim.windowId || item.windowId !== claim.windowId
        || meta.recordSha256 !== eventBinding.recordSha256
        || meta.policySha256 !== prospectiveWindowPolicySha256(eventBinding.window) || meta.initialUrl !== claim.initialUrl
        || meta.ordinal !== claim.ordinal + 1 || meta.url !== claim.nextUrl
        || row.campaign !== (claim.phase === "scoped" ? a6PilotScopeCampaign(eventBinding.window.scope,
          prospectiveTransportTarget({ phase: "scoped", initialUrl: claim.initialUrl }).groupIndex)
          : campaignFor(eventBinding.window.windowId, claim.initialUrl, claim.phase))
        || (claim.phase !== "scoped" && row.transport !== "accounted:" + meta.attemptId + ":" + meta.ordinal)) refuse("invalid request history");
      validateProspectiveWindowTransportHop(eventBinding.window, metaFields(meta));
      const startKey = canonical(row), remaining = unmatchedStarts.get(startKey);
      if (!remaining) refuse("ambiguous uncommitted START");
      if (remaining === 1) unmatchedStarts.delete(startKey);
      else unmatchedStarts.set(startKey, remaining - 1);
      claim.ordinal = meta.ordinal; claim.nextUrl = null;
      state.pending = row; state.headers = null; state.requests.push(row);
    } else {
      const meta = state.pending?.acquisition, claim = state.claims.get(item.attemptId);
      if (!meta || !claim || item.windowId !== claim.windowId || item.recordSha256 !== claim.recordSha256
        || item.attemptId !== meta.attemptId || item.ordinal !== meta.ordinal
        || !Number.isInteger(item.status) || item.status < 0 || item.status > 599) refuse("response has no pending request");
      if (eventKind === "HEADERS") {
        if (claim.phase === "integration" || state.headers || (item.location !== null && typeof item.location !== "string"))
          refuse("invalid body headers");
        state.headers = item;
      } else if (eventKind === "STOP") {
        const targetStop = supportsTargetStops(eventBinding.window) && claim.phase === "integration" && item.status === 403;
        if ((isLocationDiagnostic(eventBinding.window) ? false : supportsTargetStops(eventBinding.window) ? ![0, 301, 302, 303, 307, 308, 403, 429].includes(item.status)
          : ![403, 429].includes(item.status)) || state.stopped || claim.stopStatus !== undefined) refuse("invalid hard stop");
        claim.stopStatus = item.status;
        if (!targetStop) stoppedWindows.add(eventBinding.window.windowId);
        if ([2, 6, 9, 15].includes(eventBinding.window.schemaVersion)) stoppedProgrammes.add(eventBinding.window.programme.programmeId);
        state.stopped = isStopped(eventBinding.window);
      } else {
        if (([403, 429].includes(item.status) || claim.stopStatus !== undefined)
          && claim.stopStatus !== item.status) refuse("hard stop not durably recorded");
        if (item.nextUrl !== null) {
          if (state.stopped || claim.stopStatus !== undefined || ![301, 302, 303, 307, 308].includes(item.status)) refuse("invalid continuation");
          if (isC327SourceSuccessor(eventBinding.window) && claim.initialUrl === C327_FABFITFUN_REDIRECT.initialUrl
            && item.status !== C327_FABFITFUN_REDIRECT.status) refuse("C327 FabFitFun redirect status differs");
          if ((isBoundSourceWindow(eventBinding.window) || isC324FifthRedirectDiagnostic(eventBinding.window))
            && state.requests.some(row => row.acquisition.attemptId === item.attemptId && row.acquisition.url === item.nextUrl))
            refuse("repeated completion redirect");
          validateProspectiveWindowTransportHop(eventBinding.window, { phase: claim.phase, initialUrl: claim.initialUrl,
            url: item.nextUrl, method: meta.method, ordinal: meta.ordinal + 1 });
        }
        if (claim.phase !== "integration") {
          if (eventKind !== "RESPONSE_BODY" || (state.headers && state.headers.status !== item.status)
            || (item.complete && (!state.headers || !/^[a-f0-9]{64}$/.test(item.bytesSha256)
              || !Number.isSafeInteger(item.byteLength) || item.byteLength < 0))
            || (!item.complete && (item.nextUrl !== null || item.bytesSha256 !== null || item.byteLength !== null)))
            refuse("body settlement differs from observed headers");
          claim.body = item;
          if (["anchor", "scoped"].includes(claim.phase)) claim.bodies.push({ ...item, pass: claim.pass });
        } else if (isLocationDiagnostic(eventBinding.window)
          && !(isC324FifthRedirectDiagnostic(eventBinding.window) && item.nextUrl !== null)
          || wixTerminalDiagnostic(eventBinding.window, claim.initialUrl, item.status, item.nextUrl)) {
          if (eventKind !== "DIAGNOSTIC_RESPONSE" || item.nextUrl !== null || claim.stopStatus !== item.status)
            refuse("diagnostic response must be terminal");
          validateDiagnosticReceipt(file + diagnosticSpec(eventBinding.window).suffix, item, eventBinding.window);
        } else if (eventKind !== "RESPONSE") refuse("foreign body settlement");
        claim.settlement = { ...item, finalUrl: meta.url, method: meta.method };
        claim.nextUrl = item.nextUrl; claim.done = !["anchor", "scoped"].includes(claim.phase) && item.nextUrl === null; state.pending = null;
      }
    }
  }
  if (unmatchedStarts.size) refuse("START/journal disagreement");
  if ([...state.claims.values()].some(claim => claim.windowId !== binding.window.windowId
    && (!claim.done || (claim.phase !== "integration" && !claim.outcome)))) refuse("prior window response/outcome unresolved");
  if (successor) {
    const rootClaims = [...state.claims.values()].filter(claim => claim.windowId === successor.integrationPredecessor.windowId);
    if (rootClaims.length !== 8 || rootClaims.some(claim => !claim.done || claim.phase !== "integration"
      || !Number.isInteger(claim.settlement?.status) || claim.settlement.status < 100)
      || starts.filter(row => row.acquisition.windowId === successor.integrationPredecessor.windowId).length !== 18)
      refuse("successor predecessor accounting unresolved");
  }
  if (diagnostic) {
    const priorClaims = [...state.claims.values()].filter(claim =>
      [diagnostic.diagnosticPredecessor.windowId, successor.integrationPredecessor.windowId].includes(claim.windowId));
    if (priorClaims.length !== 15 || priorClaims.some(claim => !claim.done || claim.phase !== "integration"
      || !Number.isInteger(claim.settlement?.status) || claim.settlement.status < 100))
      refuse("diagnostic predecessor history unresolved");
  }
  if (diagnostic) {
    const receiptPath = file + ".max-location-private.json", receipt = readDiagnosticReceipt(receiptPath, true);
    if (receipt && (fs.realpathSync(receiptPath) !== receiptPath
      || ![...state.claims.values()].some(claim => claim.windowId === diagnostic.windowId
        && claim.done && claim.settlement?.type === "DIAGNOSTIC_RESPONSE"))) refuse("orphan diagnostic receipt requires reconciliation");
  }
  if (allTrails) {
    const sourceClaims = [...state.claims.values()].filter(claim => claim.windowId === capacitySource.windowId);
    if (sourceClaims.length !== 123 || sourceClaims.some(claim => !claim.done || claim.phase !== "integration"))
      refuse("AllTrails diagnostic predecessor source remains unresolved");
    const receiptPath = file + diagnosticSpec(allTrails).suffix, receipt = readDiagnosticReceipt(receiptPath, true);
    if (receipt && ![...state.claims.values()].some(claim => claim.windowId === allTrails.windowId
      && claim.done && claim.settlement?.type === "DIAGNOSTIC_RESPONSE")) refuse("orphan AllTrails diagnostic receipt");
  }
  if (barkBox) {
    const prior = barkBox.refreshPredecessor;
    const claims = [...state.claims.values()].filter(claim => claim.windowId === prior.windowId);
    if (!refresh || !isStopped(refresh) || claims.length !== BARKBOX_DIAGNOSTIC_POLICY.predecessorClaims
      || claims.some(claim => !claim.done || claim.phase !== "integration")
      || starts.filter(row => row.acquisition.windowId === prior.windowId).length !== BARKBOX_DIAGNOSTIC_POLICY.predecessorStarts)
      refuse("BarkBox diagnostic predecessor accounting unresolved");
    const receipt = readDiagnosticReceipt(file + diagnosticSpec(barkBox).suffix, true);
    if (receipt && ![...state.claims.values()].some(claim => claim.windowId === barkBox.windowId
      && claim.done && claim.settlement?.type === "DIAGNOSTIC_RESPONSE")) refuse("orphan BarkBox diagnostic receipt");
  }
  if (microsoft) {
    const prior = C321_STOPPED_SOURCE;
    const claims = claimsFor(state, renewal), terminal = claims.at(-1);
    const started = starts.filter(row => row.acquisition.windowId === prior.windowId).length;
    const diagnosticClaims = claimsFor(state, microsoft);
    if (!isStopped(renewal) || started !== prior.newStarts || claims.length !== 3
      || claims.slice(0, 2).some(claim => !claim.done || !healthAccepted(claim.settlement?.status))
      || terminal?.initialUrl !== MICROSOFT_DIAGNOSTIC_POLICY.initialUrl
      || !terminal.done || terminal.settlement?.status !== 302 || terminal.settlement.method !== "GET")
      refuse("Microsoft diagnostic C321 predecessor is not settled through the exact STOP");
    const receipt = readDiagnosticReceipt(file + diagnosticSpec(microsoft).suffix, true);
    if (receipt && !diagnosticClaims.some(claim => claim.done && claim.settlement?.type === "DIAGNOSTIC_RESPONSE"))
      refuse("orphan Microsoft diagnostic receipt requires reconciliation");
  }
  if (partial) {
    const prior = C322_CONSUMED_DIAGNOSTIC, diagnostic = claimsFor(state, microsoft);
    if (!isStopped(microsoft) || diagnostic.length !== 1 || !diagnostic[0].done
      || diagnostic[0].settlement?.status !== 302 || diagnostic[0].settlement?.receiptSha256 !== prior.receiptSha256
      || starts.filter(row => row.acquisition.windowId === microsoft.windowId).length !== 1
      || !privateFile(file + diagnosticSpec(microsoft).suffix).length)
      refuse("C323 cannot replace the exact consumed diagnostic");
  }
  if (fifth) {
    const priorClaims = claimsFor(state, partial), terminal = priorClaims[0];
    const requests = state.requests.filter(row => row.acquisition.windowId === partial.windowId);
    if (!isStopped(partial) || priorClaims.length !== 1 || terminal?.initialUrl !== C324_DIAGNOSTIC_POLICY.initialUrl
      || !terminal.done || terminal.stopStatus !== 302 || terminal.settlement?.status !== 302
      || terminal.settlement.ordinal !== 5 || terminal.settlement.nextUrl !== null || requests.length !== 5)
      refuse("C324 requires the reconciled C323 fifth 302 STOP");
    const receipt = readDiagnosticReceipt(file + diagnosticSpec(fifth).suffix, true);
    if (receipt && !claimsFor(state, fifth).some(claim => claim.done && claim.settlement?.type === "DIAGNOSTIC_RESPONSE"))
      refuse("orphan C324 terminal receipt requires reconciliation");
  }
  if (afterFifth) {
    const prior = C324_CONSUMED_DIAGNOSTIC, claims = claimsFor(state, fifth), settlement = claims[0]?.settlement;
    if (!isStopped(fifth) || claims.length !== 1 || !claims[0].done || claims[0].stopStatus !== 302
      || settlement?.type !== "DIAGNOSTIC_RESPONSE" || settlement.ordinal !== 5 || settlement.status !== 302
      || settlement.nextUrl !== null || settlement.receiptSha256 !== prior.receiptSha256
      || starts.filter(row => row.acquisition.windowId === fifth.windowId).length !== 5
      || digest(readDiagnosticReceipt(file + diagnosticSpec(fifth).suffix)) !== prior.receiptSha256)
      refuse("C325 cannot replace the exact consumed fifth diagnostic");
  }
  if (fabfitfun) {
    const priorClaims = claimsFor(state, afterFifth);
    const last = priorClaims.at(-1);
    if (!isStopped(afterFifth) || priorClaims.length !== 29 || last?.initialUrl !== C326_DIAGNOSTIC_POLICY.initialUrl
      || !last.done || last.stopStatus !== 301 || last.settlement?.type !== "RESPONSE"
      || last.settlement.ordinal !== 1 || last.settlement.method !== "HEAD" || last.settlement.nextUrl !== null
      || starts.filter(row => row.acquisition.windowId === afterFifth.windowId).length !== 45)
      refuse("C326 requires the reconciled C325 FabFitFun HEAD 301 STOP");
    if (readDiagnosticReceipt(file + diagnosticSpec(fabfitfun).suffix, true)
      && !claimsFor(state, fabfitfun).some(claim => claim.done && claim.settlement?.type === "DIAGNOSTIC_RESPONSE"))
      refuse("orphan C326 terminal receipt requires reconciliation");
  }
  if (remainder) {
    const prior = C326_CONSUMED_DIAGNOSTIC, diagnostic = claimsFor(state, fabfitfun);
    const settlement = diagnostic[0]?.settlement;
    if (!isStopped(fabfitfun) || diagnostic.length !== 1 || !diagnostic[0].done || diagnostic[0].stopStatus !== 301
      || settlement?.type !== "DIAGNOSTIC_RESPONSE" || settlement.ordinal !== 1 || settlement.method !== "HEAD"
      || settlement.nextUrl !== null || settlement.receiptSha256 !== prior.receiptSha256
      || starts.filter(row => row.acquisition.windowId === fabfitfun.windowId).length !== 1
      || digest(readDiagnosticReceipt(file + diagnosticSpec(fabfitfun).suffix)) !== prior.receiptSha256)
      refuse("C327 exact C326 diagnostic STOP is unresolved");
    const attempted = claimsFor(state, afterFifth);
    const settled = attempted.slice(0, -1);
    const horizon = Date.parse(remainder.partialPlan.requiredThrough);
    if (settled.length !== 28 || settled.some(claim => !claim.done || !healthAccepted(claim.settlement?.status)
      || Date.parse(claim.settlement.at) + 7 * 86_400_000 <= horizon))
      refuse("C327 retained source proof is incomplete or stale");
    const visited = new Set(attempted.map(claim => claim.initialUrl));
    const untouched = afterFifth.partialPlan.targets.filter(target => !visited.has(target.initialUrl));
    if (canonical(remainder.partialPlan.targets.slice(1)) !== canonical(untouched))
      refuse("C327 untouched target plan differs from C325 history");
  }
  if (afterRateLimit) {
    const attempted = claimsFor(state, remainder), last = attempted.at(-1);
    const requests = state.requests.filter(row => row.acquisition.windowId === remainder.windowId);
    const limited = requests.filter(row => row.acquisition.attemptId === last?.settlement?.attemptId);
    if (!isStopped(remainder) || attempted.length !== 43 || requests.length !== 75
      || last?.initialUrl !== C263_SETTLED_429_URL || !last.done || last.stopStatus !== 429
      || last.settlement?.status !== 429 || last.settlement?.method !== "HEAD" || last.settlement?.ordinal !== 3
      || last.settlement?.nextUrl !== null || last.settlement.at !== C327_CONSUMED_SOURCE_STOP.terminalAt
      || canonical(limited.map(row => row.host)) !== canonical(C263_EXCLUDED_429_HOSTS))
      refuse("C328 predecessor does not prove the exact rate-limited target");
    const horizon = Date.parse(afterRateLimit.partialPlan.requiredThrough);
    const retained = [...claimsFor(state, renewal).slice(0, 2), ...claimsFor(state, afterFifth).slice(0, -1), ...attempted];
    if (retained.length !== 73 || retained.some(claim => !claim.done || !healthAccepted(claim.settlement?.status)
      || Date.parse(claim.settlement.at) + 7 * 86_400_000 <= horizon))
      refuse("C328 retained source proof is incomplete or stale");
    const visited = new Set(attempted.map(claim => claim.initialUrl));
    const untouched = remainder.partialPlan.targets.filter(target => !visited.has(target.initialUrl));
    if (canonical(afterRateLimit.partialPlan.targets) !== canonical(untouched))
      refuse("C328 untouched target plan differs from C327 history");
  }
  for (const window of windows.filter(isPartialSourceSuccessor)) {
    const claims = claimsFor(state, window), first = claims[0];
    if (first && first.initialUrl !== firstPartialTarget(window)
      || claims.length > 1 && (!first.done || !healthAccepted(first.settlement?.status)
        || isStopped(window) && first.stopStatus !== undefined && first.stopStatus !== 403))
      refuse("first source settlement order changed");
  }
  if (completion) {
    const refreshClaims = claimsFor(state, refresh), diagnosticClaims = claimsFor(state, barkBox);
    const diagnostic = diagnosticClaims[0];
    const wix = refreshClaims.find(claim => claim.initialUrl === C260_WIX_URL);
    if (diagnosticClaims.length !== 1 || !isStopped(barkBox) || !diagnostic?.done
      || diagnostic.initialUrl !== BARKBOX_DIAGNOSTIC_POLICY.initialUrl || diagnostic.settlement?.method !== "HEAD"
      || diagnostic.settlement?.status !== 403
      || starts.filter(row => row.acquisition.windowId === barkBox.windowId).length !== 1
      || wix?.settlement?.status !== 404 || wix.settlement.method !== "HEAD"
      || refreshClaims.some(claim => C260_UNTOUCHED_URLS.includes(claim.initialUrl)
        || (![C260_WIX_URL, BARKBOX_DIAGNOSTIC_POLICY.initialUrl].includes(claim.initialUrl)
          && !healthAccepted(claim.settlement?.status))))
      refuse("completion predecessor target or health differs");
  }
  if (wixLast) {
    const priorClaims = claimsFor(state, completion), wix = priorClaims[0];
    const requests = state.requests.filter(row => row.acquisition.windowId === completion.windowId);
    if (!isStopped(completion) || priorClaims.length !== 1 || !wix?.done || wix.initialUrl !== C260_WIX_URL
      || wix.settlement?.status !== 302 || wix.settlement.method !== "GET" || requests.length !== 2
      || requests[0].host !== "manage.wix.com" || requests[1].host !== "users.wix.com")
      refuse("exact stopped C260 Wix chain required");
    const terminalOwner = finalTwo ?? post429 ?? wixLast, receipt = readDiagnosticReceipt(file + diagnosticSpec(terminalOwner).suffix, true);
    if (receipt && !claimsFor(state, terminalOwner).some(claim => claim.done && claim.settlement?.type === "DIAGNOSTIC_RESPONSE"))
      refuse("orphan Wix terminal receipt");
  }
  if (post429) {
    const priorClaims = claimsFor(state, wixLast), target = priorClaims[0];
    const requests = state.requests.filter(row => row.acquisition.windowId === wixLast.windowId);
    if (!isStopped(wixLast) || priorClaims.length !== 1 || !target?.done || target.initialUrl !== C263_SETTLED_429_URL
      || target.settlement?.status !== 429 || target.settlement.method !== "HEAD" || requests.length !== 3
      || requests.some((row, i) => row.host !== C263_EXCLUDED_429_HOSTS[i]))
      refuse("post429 predecessor target or exact three-hop history differs");
  }
  if (finalTwo) {
    const priorClaims = claimsFor(state, post429), requests = state.requests.filter(row => row.acquisition.windowId === post429.windowId);
    const expected = completionOrdinaryUrls(post429).filter(url => url !== C265_YMCA_URL);
    if (isStopped(post429) || priorClaims.length !== 62 || requests.length !== 112
      || priorClaims.some(claim => !claim.done || claim.phase !== "integration" || !healthAccepted(claim.settlement?.status))
      || canonical(priorClaims.map(claim => claim.initialUrl).sort()) !== canonical([...expected].sort()))
      refuse("final-two predecessor requires exact62 settled healthy claims and112START cap-HOLD");
  }
  if (refresh && [8, 9].includes(binding.window.schemaVersion)) {
    if (state.requests.filter(row => row.acquisition.windowId !== refresh.windowId
      && row.acquisition.windowId !== binding.window.windowId).length < 240)
      refuse("refresh prior START accounting missing");
    if (binding.window.schemaVersion === 9) {
      const claims = [...state.claims.values()].filter(claim => claim.windowId === refresh.windowId);
      if (isStopped(refresh) || claims.length !== 137 || claims.some(claim => !claim.done || claim.phase !== "integration"
        || !Number.isInteger(claim.settlement?.status) || claim.settlement.status < 100))
        refuse("finite programme requires complete settled refresh without global STOP");
    }
  }
  if (finite) {
    const sourceClaims = new Map([...state.claims].filter(([, claim]) => !windows.some(window =>
      window.schemaVersion === 15 && window.windowId === claim.windowId)));
    const sourceState = { ...state, claims: sourceClaims };
    const sourceResults = completionResults(sourceState, { window: finalTwo, windows });
    if (isStopped(finalTwo) || sourceResults.settled.length !== 2
      || sourceResults.settled.some(item => !healthAccepted(item.status))
      || sourceResults.retained.length + 1 + sourceResults.settled.length !== 137)
      refuse("C265 source union must remain complete and settled before finite programme");
    if (renewal) {
      const terminalSource = afterRateLimit ?? remainder ?? afterFifth ?? partial ?? renewal;
      const claims = claimsFor(state, terminalSource);
      const targets = (terminalSource.partialPlan ?? terminalSource.renewalPlan).targets;
      if (isStopped(terminalSource) || claims.length !== targets.length
        || claims.some(claim => !claim.done || !healthAccepted(claim.settlement?.status))
        || Math.max(...claims.map(claim => Date.parse(claim.settlement.at))) !== Date.parse(finite.sourceBasis.lastSettledAt))
        refuse("scoped renewal union must remain complete and settled before finite programme");
    }
  }
  state.stopped = isStopped(binding.window);
  return state;
}
function completionResults(state, binding) {
  const current = binding.window, prior = binding.windows[5], diagnostic = binding.windows[6];
  const targetUrls = Object.freeze([...completionOrdinaryUrls(current), C260_WIX_URL]);
  const project = claim => {
    const { settlement } = claim;
    const requests = state.requests.filter(row => row.acquisition.attemptId === settlement.attemptId);
    const redirectHosts = requests.map(row => row.host), privateMax = claim.initialUrl === A6_MAX_DIAGNOSTIC_POLICY.initialUrl;
    return Object.freeze({ initialUrl: claim.initialUrl, status: settlement.status, method: settlement.method,
      finalUrl: privateMax ? null : settlement.finalUrl,
      ...(privateMax ? { privateProvenanceSha256: digest(canonical(requests.at(-1))) } : {}),
      finalHost: redirectHosts.at(-1), redirectCount: redirectHosts.length - 1, redirectHosts: Object.freeze(redirectHosts),
      settledAt: settlement.at,
      windowExpiresAt: binding.windows.find(window => window.windowId === claim.windowId).expiresAt });
  };
  if ([...state.claims.values()].some(claim => !claim.done)) refuse("completion attempt outcome unresolved");
  const retained = claimsFor(state, prior).filter(claim =>
    ![C260_WIX_URL, BARKBOX_DIAGNOSTIC_POLICY.initialUrl].includes(claim.initialUrl)).map(project);
  if ([C263_COMPLETION_SCHEMA, C265_COMPLETION_SCHEMA].includes(current.schemaVersion))
    retained.push(project(claimsFor(state, binding.windows[8])[0]));
  if (current.schemaVersion === C265_COMPLETION_SCHEMA) retained.push(...claimsFor(state, binding.windows[9]).map(project));
  const barkBox = project(claimsFor(state, diagnostic)[0]);
  const retainedExpected = current.schemaVersion === C265_COMPLETION_SCHEMA ? 134 : current.schemaVersion === C263_COMPLETION_SCHEMA ? 72 : 71;
  if (retained.length !== retainedExpected || new Set([...retained.map(item => item.initialUrl), barkBox.initialUrl, ...targetUrls]).size !== 137)
    refuse("exact retained completion target union differs");
  return Object.freeze({ retained: Object.freeze(retained), barkBox, targetUrls,
    settled: Object.freeze(claimsFor(state, current).map(project)) });
}
const metaFields = meta => ({ phase: meta.phase, initialUrl: meta.initialUrl, url: meta.url, method: meta.method, ordinal: meta.ordinal });
const campaignFor = (windowId, initialUrl, phase = "integration") => phase === "anchor" ? "pilot-record-anchor-capture" : phase === "integration"
  ? "prospective-integration/v1:" + windowId + ":" + digest(initialUrl)
  : "prospective-registration/v1:" + windowId + ":" + digest(phase + "\\n" + initialUrl);

export function bindProspectiveCapture(services, configuration, initialUrl, registration = null) {
  const phase = registration?.phase || "integration";
  let target = prospectiveTransportTarget({ phase, initialUrl });
  const { ledgerPath, journalPath, resolve, now, qualification } = configuration;
  configuration.checkIdentity(); privateFile(ledgerPath);
  const ledgerIdentity = fs.lstatSync(ledgerPath);
  const checkIdentity = () => {
    configuration.checkIdentity();
    const current = fs.lstatSync(ledgerPath);
    if (ledgerIdentity.dev !== current.dev || ledgerIdentity.ino !== current.ino) refuse("ledger identity replaced");
  };
  const permit = Object.freeze({ type: qualification ? "TEST-prospective-integration-permit" : "prospective-integration-permit" });
  const attemptId = crypto.randomBytes(16).toString("hex");
  permits.set(permit, { target, attemptId });
  let invoked = false, issuedWindowId = null;
  const snapshot = (settlingDiagnostic = false) => {
    checkIdentity();
    const bytes = privateFile(ledgerPath), committed = services.readAcquisitionLedger(ledgerPath);
    if (committed.malformed) refuse("unreadable original ledger");
    const observedAt = now();
    if (!Number.isSafeInteger(observedAt)) refuse("unreadable clock");
    const binding = resolve(bytes, { ledgerPath: APPROVED_ACQUISITION_LEDGER, now: new Date(observedAt) });
    if (binding.status !== "RECORDED_WINDOW_BOUND_METADATA"
      && !(settlingDiagnostic && configuration.diagnostic && isLocationDiagnostic(binding.window)
        && binding.status === "EXPIRED")) refuse("recorded window not open");
    if (issuedWindowId !== null && issuedWindowId !== binding.window.windowId) refuse("permit belongs to an old window");
    validateProspectiveWindowTransportBinding(binding.window);
    configuration.verifyBinding?.(binding.window);
    if (Boolean(configuration.diagnostic) !== isLocationDiagnostic(binding.window)) refuse("diagnostic and integration permissions are separate");
    const state = journalState(journalPath, binding, committed.records);
    if (observedAt < state.lastAt) refuse("clock rollback");
    const history = inspectProspectiveWindowStartHistory(binding.window, bytes, APPROVED_ACQUISITION_LEDGER,
      binding.windows || [binding.window]);
    return { bytes, committed, binding, state, observedAt, history };
  };
  const inLock = callback => {
    checkIdentity();
    return services.withLedgerLock(ledgerPath, callback, { retainOnFailure: true });
  };
  const admitHop = (expectedUrl, scopedInput = null) => inLock(() => {
    registration?.verify();
    if (!permits.has(permit)) refuse("unissued permit");
    const { bytes, committed, binding, state, observedAt, history } = snapshot();
    if (issuedWindowId === null) issuedWindowId = binding.window.windowId;
    target = prospectiveWindowTransportTarget(binding.window, { phase, initialUrl });
    if (state.stopped || state.pending) refuse("whole window stopped or response unresolved");
    if (isBoundSourceWindow(binding.window)
      && [...state.claims].some(([owner, claim]) => owner !== attemptId && !claim.done))
      refuse("another completion attempt is unfinished");
    if (isPartialSourceSuccessor(binding.window) && initialUrl !== firstPartialTarget(binding.window)) {
      const first = claimsFor(state, binding.window)[0];
      if (first?.initialUrl !== firstPartialTarget(binding.window) || !first.done || !healthAccepted(first.settlement?.status))
        refuse(isC328SourceSuccessor(binding.window) ? "other targets require the first untouched target to settle"
          : isC327SourceSuccessor(binding.window) ? "other targets require the FabFitFun terminal settlement first"
            : "other targets require the Microsoft terminal settlement first");
    }
    if (requiresWixLast(binding.window)) {
      if (initialUrl === C260_WIX_URL && !wixLastReady(state, binding.window))
        refuse("Wix requires " + completionOrdinaryUrls(binding.window).length + " settled targets");
      if (initialUrl !== C260_WIX_URL && history.starts >= completionSourceCapacity(binding.window).untouchedMaximum)
        refuse("Wix-last untouched aggregate ceiling");
    }
    if (isLocationDiagnostic(binding.window)) {
      const policy = diagnosticSpec(binding.window).policy;
      if (phase !== "integration" || initialUrl !== policy.initialUrl
        || state.requests.filter(row => row.acquisition.windowId === binding.window.windowId).length >= policy.maximumStarts)
        refuse("diagnostic fixed request limit reached");
    }
    if (binding.window.schemaVersion === 3 && (phase !== "integration" || A6_INTEGRATION_SETTLED_TARGETS.includes(initialUrl)))
      refuse("target already settled or successor phase held");
    const claim = state.claims.get(attemptId);
    if ((!claim && state.targets.has(binding.window.windowId + "\\n" + phase + "\\n" + initialUrl)) || claim?.done) refuse("target already attempted");
    const ordinal = (claim?.ordinal || 0) + 1, url = claim?.nextUrl || initialUrl;
    if (["anchor", "scoped"].includes(phase) && claim && !claim.nextUrl) refuse("explicit original confirmation required");
    if (expectedUrl !== undefined && expectedUrl !== url) refuse("producer URL differs before DNS");
    const hop = validateProspectiveWindowTransportHop(binding.window, { phase, initialUrl, url, method: target.method, ordinal });
    const allRows = committed.records.slice(binding.window.baselineLines).filter(row => row.type === "START" && row.acquisition);
    const rows = allRows.filter(row => row.acquisition.windowId === binding.window.windowId);
    const finite = [2, 6, 9, 15].includes(binding.window.schemaVersion);
    const programmeWindows = new Set((binding.windows || [binding.window]).filter(window => [2, 6, 9, 15].includes(window.schemaVersion)).map(window => window.windowId));
    const programmeRows = allRows.filter(row => programmeWindows.has(row.acquisition.windowId));
    if (committed.starts >= binding.window.operatingCeiling
      || (finite ? programmeRows.length >= 56
        || (phase !== "scoped" && programmeRows.filter(row => row.acquisition.phase !== "scoped").length >= 36)
        : committed.starts - binding.window.baselineStarts >= 249)
      || (phase !== "scoped" && binding.reservation.nonProgrammeStarts >= binding.reservation.generalCeiling)
      || rows.filter(row => row.acquisition.phase === phase).length >= binding.window.phaseMaxima[phase]
      || rows.filter(row => row.acquisition.initialUrl === initialUrl && row.acquisition.phase === phase).length >= target.maximumStarts)
      refuse("operating/window/reservation/phase/target ceiling");
    const last = state.requests.at(-1);
    if (last && observedAt - Date.parse(last.at) < (last.host === new URL(url).hostname ? 5000 : 2000))
      fail("ACQUISITION_WINDOW_PACING_REQUIRED", "durable pacing required");
    if (phase === "scoped") {
      registration.validateScoped({ input: scopedInput, binding, committed, bytes, url, groupIndex: target.groupIndex });
      const programme = allRows.filter(row => row.acquisition.phase === "scoped");
      const currentProgramme = rows.filter(row => row.acquisition.phase === "scoped");
      if (currentProgramme.filter(row => prospectiveTransportTarget({ phase: "scoped", initialUrl: row.acquisition.initialUrl }).groupIndex
        === target.groupIndex).length >= binding.window.phaseMaxima.scopedGroups[target.groupIndex]
        || binding.reservation.programmeStarts >= (finite ? 20 : binding.window.programmeStarts)
        || (finite && history.cumulativeScopedGroups[target.groupIndex] >= 10)
        || committed.starts >= binding.window.globalCeiling - binding.window.reserveStarts) refuse("programme/group/reserve ceiling");
      const prefix = allocationLedgerPrefix(scopedInput.allocation, bytes);
      if (finite) assertProspectiveAllocationPrefix(scopedInput.allocation, binding, prefix);
      admitA6PilotStart(scopedInput.allocation, { globalStarts: committed.starts,
        pilotStarts: binding.reservation.programmeStarts, groupIndex: target.groupIndex,
        groupStarts: programme.filter(row => row.campaign === a6PilotScopeCampaign(binding.window.scope, target.groupIndex)).length,
        ledgerPrefixSha256: digest(prefix),
        ...(finite ? { windowId: binding.window.windowId, windowStarts: history.phaseStarts.scoped,
          windowGroupStarts: history.scopedGroups[target.groupIndex] } : {}) });
    }
    const at = new Date(observedAt).toISOString(), record = { type: "START", at, campaign: phase === "scoped" ? a6PilotScopeCampaign(binding.window.scope, target.groupIndex) : campaignFor(binding.window.windowId, initialUrl, phase),
      host: new URL(url).hostname, transport: phase === "scoped" ? "watcher-pinned-https:" + digest(JSON.stringify(scopedInput.request)) : "accounted:" + attemptId + ":" + ordinal,
      acquisition: { schemaVersion: 1, windowId: binding.window.windowId, recordSha256: binding.recordSha256,
        policySha256: hop.policySha256, phase, initialUrl, url, method: target.method, attemptId, ordinal } };
    if (services.validateRecord(record) === null) refuse("invalid internally generated START");
    configuration.checkBeforeStart?.();
    pendingAppend(ledgerPath, bytes, record);
    const base = { at, windowId: binding.window.windowId, recordSha256: binding.recordSha256 };
    if (!claim) appendEvent(journalPath, { type: registration?.scoped ? "SCOPED_CLAIM" : registration?.anchor ? "ANCHOR_CLAIM" : registration ? "REGISTRATION_CLAIM" : "CLAIM", ...base, attemptId, initialUrl,
      ...(registration ? { phase, schemaVersion: 1 } : {}),
      ...(registration?.anchor ? { sourceId: registration.sourceId, runAttemptId: registration.runAttemptId } : {}) });
    appendEvent(journalPath, { type: "REQUEST", ...base, record });
    services.appendRecord(ledgerPath, record);
    return phase === "scoped" ? { record, cumulative: { ledgerPath, offset: bytes.length,
      recordHash: digest(Buffer.from(JSON.stringify(record) + "\n")), request: structuredClone(scopedInput.request) } } : record;
  });
  const finishHop = (record, response) => inLock(() => {
    const { binding, state, observedAt, history } = snapshot(Boolean(configuration.diagnostic)), meta = record.acquisition;
    if (!state.pending || canonical(state.pending) !== canonical(record)) refuse("response ownership changed");
    let nextUrl = null;
    const status = response?.status || 0;
    const fifthDiagnostic = isC324FifthRedirectDiagnostic(binding.window);
    const diagnosticCanContinue = fifthDiagnostic && meta.ordinal < C324_DIAGNOSTIC_POLICY.maximumStarts
      && binding.status === "RECORDED_WINDOW_BOUND_METADATA";
    if ((!configuration.diagnostic || diagnosticCanContinue) && [301, 302, 303, 307, 308].includes(status)) {
      const rawLocation = response.headers.get("location");
      const normalizationWindow = fifthDiagnostic || isC325SourceSuccessor(binding.window) ? binding.windows[13] : binding.window;
      const redirect = { phase, initialUrl, method: target.method, url: meta.url, ordinal: meta.ordinal, status, location: rawLocation };
      const location = isC327SourceSuccessor(binding.window) && initialUrl === C327_FABFITFUN_REDIRECT.initialUrl
        ? canonicalC327FabFitFunRedirect(redirect)
        : normalizeC323FirstMicrosoftQuerySpace({ ...redirect, window: normalizationWindow })
          ?? normalizeC325FifthMicrosoftQuerySpace({ ...redirect, window: binding.window }) ?? rawLocation;
      const completion = isBoundSourceWindow(binding.window) || fifthDiagnostic;
      if (location && !(completion && (locationHasControlsOrSpace(location) || malformedHttpsReference(location)))) {
        try {
          const candidate = new URL(location, meta.url).toString();
          validateProspectiveWindowTransportHop(binding.window, { phase, initialUrl, url: candidate,
            method: target.method, ordinal: meta.ordinal + 1 });
          if (!completion || !state.requests.some(row => row.acquisition.attemptId === attemptId && row.acquisition.url === candidate))
            nextUrl = candidate;
        }
        catch { nextUrl = null; }
      }
    }
    const untouchedLimit = requiresWixLast(binding.window) && initialUrl !== C260_WIX_URL
      && history.starts >= completionSourceCapacity(binding.window).untouchedMaximum;
    if (isBoundSourceWindow(binding.window) && (untouchedLimit || history.starts >= binding.window.phaseMaxima.integration))
      nextUrl = null;
    const base = { at: new Date(observedAt).toISOString(), windowId: binding.window.windowId,
      recordSha256: binding.recordSha256, attemptId, ordinal: meta.ordinal, status };
    const ownerPath = path.join(ledgerPath + ".lock", "owner.json");
    const owner = JSON.parse(fs.readFileSync(ownerPath));
    const ownerFd = fs.openSync(ownerPath, "w");
    try {
      fs.writeFileSync(ownerFd, JSON.stringify({ ...owner, pending: { prospectiveJournal: true, attemptId,
        ordinal: meta.ordinal, status } })); fs.fsyncSync(ownerFd);
    } finally { fs.closeSync(ownerFd); }
    const lockFd = fs.openSync(ledgerPath + ".lock", fs.constants.O_RDONLY);
    try { fs.fsyncSync(lockFd); } finally { fs.closeSync(lockFd); }
    const wixTerminal = wixTerminalDiagnostic(binding.window, initialUrl, status, nextUrl);
    if ((configuration.diagnostic && (!fifthDiagnostic || nextUrl === null)) || wixTerminal) {
      const spec = diagnosticSpec(binding.window);
      const location = diagnosticLocation(response?.headers.get("location") ?? null, status, spec.policy, wixTerminal || fifthDiagnostic ? meta.url : undefined);
      const receiptSha256 = writeDiagnosticReceipt(journalPath + spec.suffix, {
        type: spec.type, ...base,
        diagnosticPolicySha256: spec.hash,
        exclusion: "PRIVATE_LOCAL_NO_GIT_NO_BACKUP_NO_CONSOLE", ...location });
      appendEvent(journalPath, { type: "STOP", ...base });
      appendEvent(journalPath, { type: "DIAGNOSTIC_RESPONSE", ...base, nextUrl: null, receiptSha256 });
      return { status, nextUrl: null, stopScope: "WINDOW", diagnostic: Object.freeze({ ...location.summary, receiptSha256 }) };
    }
    const targetStops = supportsTargetStops(binding.window);
    const stopped = [403, 429].includes(status)
      || (targetStops && (status === 0 || ([301, 302, 303, 307, 308].includes(status) && nextUrl === null)));
    if (stopped) appendEvent(journalPath, { type: "STOP", ...base });
    appendEvent(journalPath, { type: "RESPONSE", ...base, nextUrl });
    return { status, nextUrl, stopScope: targetStops && status === 403 ? "TARGET"
      : state.stopped || stopped ? "WINDOW" : null };
  });
  const journalUncertain = () => {
    const ownerPath = path.join(ledgerPath + ".lock", "owner.json");
    const owner = JSON.parse(fs.readFileSync(ownerPath)), fd = fs.openSync(ownerPath, "w");
    try { fs.writeFileSync(fd, JSON.stringify({ ...owner, pending: { prospectiveRegistration: true, attemptId } })); fs.fsyncSync(fd); }
    finally { fs.closeSync(fd); }
    const directory = fs.openSync(ledgerPath + ".lock", fs.constants.O_RDONLY);
    try { fs.fsyncSync(directory); } finally { fs.closeSync(directory); }
  };
  const registrationHeaders = (record, headers) => inLock(() => {
    const { binding, state, observedAt } = snapshot(), meta = record.acquisition;
    if (canonical(state.pending) !== canonical(record) || state.headers) refuse("headers ownership changed");
    const base = { at: new Date(observedAt).toISOString(), windowId: binding.window.windowId,
      recordSha256: binding.recordSha256, attemptId, ordinal: meta.ordinal, status: headers.status };
    journalUncertain();
    appendEvent(journalPath, { type: "HEADERS", ...base, location: headers.location });
    if ([403, 429].includes(headers.status)) appendEvent(journalPath, { type: "STOP", ...base });
  });
  const registrationFinish = (record, body = null) => inLock(() => {
    const { binding, state, observedAt } = snapshot(), meta = record.acquisition;
    if (canonical(state.pending) !== canonical(record)) refuse("body ownership changed");
    const status = state.headers?.status || 0;
    let nextUrl = null;
    if (body?.nextUrl && !state.stopped) {
      try { validateProspectiveWindowTransportHop(binding.window, { phase, initialUrl, url: body.nextUrl,
        method: target.method, ordinal: meta.ordinal + 1 }); nextUrl = body.nextUrl; } catch { /* terminal cap or host refusal */ }
    }
    journalUncertain();
    appendEvent(journalPath, { type: "RESPONSE_BODY", at: new Date(observedAt).toISOString(),
      windowId: binding.window.windowId, recordSha256: binding.recordSha256, attemptId,
      ordinal: meta.ordinal, status, nextUrl, bytesSha256: body?.bytesSha256 || null,
      byteLength: body?.byteLength ?? null, complete: Boolean(body) });
    return Boolean(body?.nextUrl && !nextUrl);
  });
  const confirmPass = pass => {
    if (!registration?.anchor || pass !== "CONFIRMATION_PASS") refuse("original confirmation identity required");
    return inLock(() => {
      registration.verify(); const { binding, state, observedAt } = snapshot(), claim = state.claims.get(attemptId);
      if (!claim || state.pending || state.stopped || claim.done || claim.pass !== "FIRST_PASS"
        || claim.nextUrl !== null || claim.ordinal !== 1 || !claim.body?.complete || claim.body.status !== 200)
        refuse("confirmation exceeds original two-START source allowance");
      journalUncertain();
      appendEvent(journalPath, { type: registration.scoped ? "SCOPED_CONFIRMATION" : "ANCHOR_CONFIRMATION", schemaVersion: 1,
        at: new Date(observedAt).toISOString(), windowId: binding.window.windowId, recordSha256: binding.recordSha256, attemptId });
    });
  };
  // Bind every issued permit to its current recorded window. Legacy issuance stays
  // lazy, while finite successors must not reuse an uninvoked prior-window permit.
  if (configuration.finite) inLock(() => { issuedWindowId = snapshot().binding.window.windowId; });
  const capture = Object.freeze({ permitType: permit.type, get method() { return target.method; },
    eligibility() { return inLock(() => {
      const { binding, state, history } = snapshot();
      if (state.stopped || state.pending) refuse("whole window stopped or response unresolved");
      if (isCompletionSourceWindow(binding.window)) {
        const result = completionResults(state, binding);
        return Object.freeze({ settledTargets: result.settled, completion: Object.freeze({
          retained: result.retained, barkBox: result.barkBox, targetUrls: result.targetUrls,
          schemaVersion: binding.window.schemaVersion,
          remainingStarts: binding.window.phaseMaxima.integration - history.starts,
          priorArtifactSha256: configuration.completionPriorArtifactSha256 ?? null,
          wixLast: requiresWixLast(binding.window),
        }) });
      }
      if ([3, 5, 8].includes(binding.window.schemaVersion) && [...state.claims.values()].some(claim => !claim.done))
        refuse("attempt outcome unresolved");
      const settled = [3, 5, 8].includes(binding.window.schemaVersion)
        ? [...state.claims.values()].filter(claim => claim.phase === "integration"
          && (binding.window.schemaVersion !== 8 || claim.windowId === binding.window.windowId)
          && !(binding.window.schemaVersion === 5 && claim.initialUrl === A6_MAX_DIAGNOSTIC_POLICY.initialUrl
            && claim.windowId !== binding.window.windowId)).map(claim => Object.freeze({
          initialUrl: claim.initialUrl, status: claim.settlement.status, method: claim.settlement.method,
          finalUrl: [5, 8].includes(binding.window.schemaVersion) && claim.initialUrl === A6_MAX_DIAGNOSTIC_POLICY.initialUrl ? null : claim.settlement.finalUrl, settledAt: claim.settlement.at })) : [];
      return Object.freeze({ settledTargets: Object.freeze(settled) });
    }); }, async run() {
    if (invoked) refuse("one invocation per permit");
    invoked = true;
    const guard = registration?.guard || installSharedAdmittedTransportGuard({ label: "prospective-integration",
      codes: { unadmitted: "ACQUISITION_WINDOW_TRANSPORT_REFUSED", concurrent: "ACQUISITION_WINDOW_CONCURRENT" },
      inProcessOnly: qualification, registrationServices: registration ? services : null });
    let release = () => {};
    let last = null, redirectCount = 0; const redirectHosts = [];
    try {
      if (!registration?.guard) release = services.registerScheduler();
      if (registration) return await runProspectiveBody({ guard, services, registration, configuration, attemptId, phase,
        initialUrl, ledgerPath, admitHop, registrationHeaders, registrationFinish, inLock, snapshot, journalUncertain,
        appendEvent, policySha256: prospectiveWindowPolicySha256(snapshot().binding.window), refuse, confirmPass });
      for (;;) {
        let record;
        for (;;) {
          try { record = admitHop(); break; }
          catch (error) {
            if (error.code !== "ACQUISITION_WINDOW_PACING_REQUIRED") throw error;
            await configuration.wait(5000);
          }
        }
        const dispatch = { url: record.acquisition.url, method: target.method, lookup: null };
        const slot = { attemptId, index: record.acquisition.ordinal, hostname: record.host,
          consumed: false, closed: false };
        let response;
        try {
          response = await services.runAdmission(slot, dispatch, () => requestProspectiveCancellationHop(dispatch.url, target.method,
            AbortSignal.timeout(20000), lookup => {
              inLock(() => snapshot()); services.bindLookup(slot, lookup);
            }));
          if (guard.violations().length || !slot.consumed) refuse("transport did not consume its exact slot");
        } catch (error) {
          finishHop(record, null); throw error;
        } finally { slot.closed = true; }
        if (configuration.diagnostic) {
          try { last = finishHop(record, response); } finally { if (response.body) await response.body.cancel(); }
        } else {
          if (response.body) await response.body.cancel();
          last = finishHop(record, response);
        }
        redirectHosts.push(record.host);
        if (!last.nextUrl) return Object.freeze({ status: last.status, method: target.method,
          finalUrl: target.initialUrl === A6_MAX_DIAGNOSTIC_POLICY.initialUrl && record.acquisition.policySha256 !== PROSPECTIVE_TRANSPORT_POLICY_SHA256
            ? null : dispatch.url, finalHost: record.host,
          ...(target.initialUrl === A6_MAX_DIAGNOSTIC_POLICY.initialUrl && record.acquisition.policySha256 !== PROSPECTIVE_TRANSPORT_POLICY_SHA256
            ? { privateProvenanceSha256: digest(canonical(record)) } : {}), redirectCount, redirectHosts: Object.freeze([...redirectHosts]),
          ...(last.diagnostic ? { diagnostic: last.diagnostic } : {}), stopScope: last.stopScope, startsAdmitted: redirectHosts.length, actualSourceAuthority: !qualification });
        redirectCount += 1;
      }
    } finally { release(); if (!registration?.guard) guard.restore(); permits.delete(permit); }
  } });
  return capture;
}

/** Fixed production registries only; an inactive metadata record never issues transport authority. */
export function createRecordedIntegrationCapture(services, input) {
  const windows = RECORDED_PROSPECTIVE_ACQUISITION_WINDOWS, selected = windows.at(-1);
  const consumer = fileURLToPath(new URL("./catalog-cancellation-link-audit.mjs", import.meta.url));
  if (isBoundSourceWindow(selected)) {
    const { initialUrl, completionContext } = fields(input, ["initialUrl", "completionContext"]);
    const checkBeforeStart = requireRecordedCompletionOperatorContext(completionContext);
    const operator = fileURLToPath(new URL("./prospective-cancellation-refresh.mjs", import.meta.url));
    const verify = () => validateCompletionAdoptionMetadata(windows, RECORDED_PROSPECTIVE_COMPLETION_ADOPTIONS,
      privateFile(consumer, false, false), privateFile(operator, false, false));
    const reviewed = verify();
    prospectiveWindowTransportTarget(selected, { phase: "integration", initialUrl });
    return bindProspectiveCapture(services, { ledgerPath: APPROVED_ACQUISITION_LEDGER,
      journalPath: APPROVED_ACQUISITION_LEDGER + ".prospective-integration-attempts.jsonl",
      resolve: resolveRecordedProspectiveWindow, now: () => Date.now(), wait: ms => new Promise(resolve => setTimeout(resolve, ms)),
      checkIdentity: () => { privateFile(APPROVED_ACQUISITION_LEDGER); },
      verifyBinding(window) {
        if (digest(canonical(window)) !== verify().selectedRecordSha256) refuse("completion window not selected");
      }, checkBeforeStart, completionPriorArtifactSha256: reviewed.priorArtifactSha256, qualification: false }, initialUrl);
  }
  const { initialUrl } = fields(input, ["initialUrl"]);
  if (!windows.length || !RECORDED_PROSPECTIVE_INTEGRATION_ADOPTIONS.length)
    fail("ACQUISITION_WINDOW_NOT_AUTHORIZED", "explicit authenticated adoption not recorded");
  validateIntegrationAdoptionMetadata(RECORDED_PROSPECTIVE_ACQUISITION_WINDOWS,
    RECORDED_PROSPECTIVE_INTEGRATION_ADOPTIONS, privateFile(consumer, false, false));
  return bindProspectiveCapture(services, { ledgerPath: APPROVED_ACQUISITION_LEDGER,
    journalPath: APPROVED_ACQUISITION_LEDGER + ".prospective-integration-attempts.jsonl",
    resolve: resolveRecordedProspectiveWindow, now: () => Date.now(), wait: ms => new Promise(resolve => setTimeout(resolve, ms)),
    checkIdentity: () => { privateFile(APPROVED_ACQUISITION_LEDGER); },
    verifyBinding(window) {
      const adoption = RECORDED_PROSPECTIVE_INTEGRATION_ADOPTIONS.find(item => item.recordSha256 === digest(canonical(window)));
      if (!adoption || adoption.approvalReceiptSha256 !== window.approvalReceiptSha256
        || adoption.consumerSha256 !== digest(privateFile(consumer, false, false))) refuse("selected window adoption missing or changed");
    }, qualification: false }, initialUrl);
}

/** Pure comparison only; fixed production literals are supplied only by the issuer above. */
export function validateIntegrationAdoptionMetadata(records, adoptions, consumerBytes) {
  const windows = validateProspectiveWindowRecords(records);
  if (!Array.isArray(adoptions) || !adoptions.length || !Buffer.isBuffer(consumerBytes)) refuse("consumer/adoption metadata required");
  // A new source window adopts only its own consumer. Retained stopped predecessors
  // must not require renewed/adopted source permission merely to authenticate history.
  const source = windows.find(window => window.schemaVersion === 8)
    || windows.find(window => window.schemaVersion === 5);
  const record = source || windows[0];
  if (!record || (source && (windows.length !== (source.schemaVersion === 8 ? 6 : 4) || adoptions.length !== 1))) refuse("exact source adoption required");
  const adoption = adoptions.find(item => item.recordSha256 === digest(canonical(record)));
  if (!adoption || adoption.approvalReceiptSha256 !== record.approvalReceiptSha256
    || adoption.consumerSha256 !== digest(consumerBytes)) refuse("consumer/adoption pin mismatch");
  return Object.freeze({ metadataMatches: true, executionAuthority: false, selectedRecordSha256: digest(canonical(record)) });
}

/** Separate fixed consumer and durable observation writer binding for the exact completion. */
export function validateCompletionAdoptionMetadata(records, adoptions, consumerBytes, operatorBytes) {
  const windows = validateProspectiveWindowRecords(records), record = windows.at(-1);
  if (!isBoundSourceWindow(record)
    || !Array.isArray(adoptions) || adoptions.length !== 1
    || !Buffer.isBuffer(consumerBytes) || !Buffer.isBuffer(operatorBytes))
    fail("ACQUISITION_WINDOW_NOT_AUTHORIZED", "exact completion adoption not recorded");
  const adoption = fields(adoptions[0], ["recordSha256", "approvalReceiptSha256", "consumerSha256",
    "operatorSha256", "priorArtifactSha256"]);
  validateProspectiveWindowTransportBinding(record);
  if (adoption.recordSha256 !== digest(canonical(record)) || adoption.approvalReceiptSha256 !== record.approvalReceiptSha256
    || adoption.consumerSha256 !== digest(consumerBytes) || adoption.operatorSha256 !== digest(operatorBytes)
    || !/^[a-f0-9]{64}$/u.test(adoption.priorArtifactSha256)
    || ((isC265ScopedRenewal(record) || isPartialSourceSuccessor(record))
      && adoption.priorArtifactSha256 !== A6_C265_FINITE_SOURCE.artifactSha256)) {
    refuse("completion adoption pin mismatch");
  }
  return Object.freeze({ selectedRecordSha256: adoption.recordSha256,
    priorArtifactSha256: adoption.priorArtifactSha256, executionAuthority: false });
}

/** Isolated qualification only. No path, record, clock or substitute from here enters production issuance. */
export function createTestIntegrationCapture(services, input) {
  const { configuration, initialUrl } = testProspectiveConfiguration(input);
  prospectiveTransportTarget({ phase: "integration", initialUrl });
  return bindProspectiveCapture(services, configuration, initialUrl);
}
export function testProspectiveConfiguration(input) {
  const finiteInput = Object.hasOwn(input || {}, "records");
  const value = fields(input, ["root", finiteInput ? "records" : "record", "initialUrl", "clock", "wait"]);
  if (typeof value.clock !== "function" || typeof value.wait !== "function") refuse("TEST clock/wait required");
  const identity = privateRoot(value.root);
  const records = finiteInput ? value.records : [value.record];
  if (types.isProxy(records) || !Array.isArray(records)) refuse("plain TEST record list required");
  for (const record of records) {
    if (types.isProxy(record) || types.isProxy(Object.getOwnPropertyDescriptor(record || {}, "phaseMaxima")?.value))
      refuse("proxy TEST record refused");
    validateProspectiveWindowTransportBinding(record);
  }
  const resolverRoot = path.join(value.root, "prospective-window-TEST-lapse");
  if (!fs.existsSync(resolverRoot)) fs.mkdirSync(resolverRoot, { mode: 0o700 });
  const resolve = prospectiveWindowResolverUnder(records, { witnessDirectory: resolverRoot });
  return { initialUrl: value.initialUrl, configuration: { ledgerPath: path.join(value.root, "TEST-acquisition-ledger.jsonl"),
    journalPath: path.join(value.root, "TEST-integration-attempts.jsonl"), resolve, now: value.clock, wait: value.wait,
    qualification: true, finite: finiteInput, checkIdentity: () => {
      const current = privateRoot(value.root);
      if (identity.dev !== current.dev || identity.ino !== current.ino) refuse("TEST root replaced");
    } } };
}

/** Separate held production issuer. No caller paths/record/clock can reach operational state. */
export function createRecordedMaxDiagnosticCapture(services, input) {
  fields(input, []);
  if (RECORDED_PROSPECTIVE_ACQUISITION_WINDOWS.length !== 3 || RECORDED_PROSPECTIVE_MAX_DIAGNOSTIC_ADOPTIONS.length !== 1)
    fail("ACQUISITION_WINDOW_NOT_AUTHORIZED", "Max diagnostic authenticated new approval/adoption not recorded");
  const record = RECORDED_PROSPECTIVE_ACQUISITION_WINDOWS[2];
  const consumer = fileURLToPath(new URL("./prospective-max-location-diagnostic.mjs", import.meta.url));
  const adoption = RECORDED_PROSPECTIVE_MAX_DIAGNOSTIC_ADOPTIONS[0];
  validateMaxDiagnosticAdoption(adoption, record, privateFile(consumer, false, false));
  return bindProspectiveCapture(services, { ledgerPath: APPROVED_ACQUISITION_LEDGER,
    journalPath: APPROVED_ACQUISITION_LEDGER + ".prospective-integration-attempts.jsonl",
    resolve: resolveRecordedProspectiveWindow, now: () => Date.now(), wait: ms => new Promise(resolve => setTimeout(resolve, ms)),
    checkIdentity: () => { privateFile(APPROVED_ACQUISITION_LEDGER); }, diagnostic: true,
    verifyBinding(window) { validateMaxDiagnosticAdoption(adoption, window, privateFile(consumer, false, false)); },
    qualification: false }, A6_MAX_DIAGNOSTIC_POLICY.initialUrl);
}
/** Pure adoption metadata comparison only; never issues permission or reads operational state. */
export function validateMaxDiagnosticAdoption(input, record, consumerBytes) {
  const adoption = fields(input, ["recordSha256", "approvalReceiptSha256", "diagnosticPolicySha256", "consumerSha256"]);
  if (record?.schemaVersion !== 4 || adoption.recordSha256 !== digest(canonical(record))
    || adoption.approvalReceiptSha256 !== record.approvalReceiptSha256
    || adoption.diagnosticPolicySha256 !== A6_MAX_DIAGNOSTIC_POLICY_SHA256 || !Buffer.isBuffer(consumerBytes)
    || adoption.consumerSha256 !== digest(consumerBytes)) refuse("Max diagnostic adoption binding changed");
  return Object.freeze({ executionAuthority: false, metadataMatches: true });
}
export function createTestMaxDiagnosticCapture(services, input) {
  const { configuration, initialUrl } = testProspectiveConfiguration(input);
  if (initialUrl !== A6_MAX_DIAGNOSTIC_POLICY.initialUrl) refuse("diagnostic fixed Max URL only");
  return bindProspectiveCapture(services, { ...configuration, diagnostic: true }, initialUrl);
}

/** Fixed one-GET issuer; empty adoption stays closed before any operational file access. */
export function createRecordedAllTrailsDiagnosticCapture(services, input) {
  fields(input, []);
  if (RECORDED_PROSPECTIVE_ACQUISITION_WINDOWS.length !== 5 || RECORDED_PROSPECTIVE_ALLTRAILS_DIAGNOSTIC_ADOPTIONS.length !== 1)
    fail("ACQUISITION_WINDOW_NOT_AUTHORIZED", "AllTrails diagnostic new approval/adoption not recorded");
  const adoption = RECORDED_PROSPECTIVE_ALLTRAILS_DIAGNOSTIC_ADOPTIONS[0];
  const consumer = fileURLToPath(new URL("./prospective-alltrails-get-diagnostic.mjs", import.meta.url));
  validateAllTrailsDiagnosticAdoption(adoption, RECORDED_PROSPECTIVE_ACQUISITION_WINDOWS[4], privateFile(consumer, false, false));
  return bindProspectiveCapture(services, { ledgerPath: APPROVED_ACQUISITION_LEDGER,
    journalPath: APPROVED_ACQUISITION_LEDGER + ".prospective-integration-attempts.jsonl",
    resolve: resolveRecordedProspectiveWindow, now: () => Date.now(), wait: ms => new Promise(resolve => setTimeout(resolve, ms)),
    checkIdentity: () => { privateFile(APPROVED_ACQUISITION_LEDGER); }, diagnostic: true,
    verifyBinding(window) { validateAllTrailsDiagnosticAdoption(adoption, window, privateFile(consumer, false, false)); },
    qualification: false }, ALLTRAILS_DIAGNOSTIC_POLICY.initialUrl);
}
export function validateAllTrailsDiagnosticAdoption(input, record, consumerBytes) {
  const adoption = fields(input, ["recordSha256", "approvalReceiptSha256", "diagnosticPolicySha256", "consumerSha256"]);
  validateProspectiveWindowTransportBinding(record);
  if (record.schemaVersion !== 7 || adoption.recordSha256 !== digest(canonical(record))
    || adoption.approvalReceiptSha256 !== record.approvalReceiptSha256
    || adoption.diagnosticPolicySha256 !== ALLTRAILS_DIAGNOSTIC_POLICY_SHA256 || !Buffer.isBuffer(consumerBytes)
    || adoption.consumerSha256 !== digest(consumerBytes)) refuse("AllTrails diagnostic adoption binding changed");
  return Object.freeze({ executionAuthority: false, metadataMatches: true });
}
export function createTestAllTrailsDiagnosticCapture(services, input) {
  const { configuration, initialUrl } = testProspectiveConfiguration(input);
  if (initialUrl !== ALLTRAILS_DIAGNOSTIC_POLICY.initialUrl) refuse("one fixed AllTrails diagnostic URL required");
  return bindProspectiveCapture(services, { ...configuration, diagnostic: true }, initialUrl);
}

/** Separate BarkBox issuer. Inactive registries fail before reading operational files. */
export function createRecordedBarkBoxDiagnosticCapture(services, input) {
  fields(input, []);
  if (RECORDED_PROSPECTIVE_ACQUISITION_WINDOWS.length !== 7 || RECORDED_PROSPECTIVE_BARKBOX_DIAGNOSTIC_ADOPTIONS.length !== 1)
    fail("ACQUISITION_WINDOW_NOT_AUTHORIZED", "BarkBox diagnostic new approval/adoption not recorded");
  const adoption = RECORDED_PROSPECTIVE_BARKBOX_DIAGNOSTIC_ADOPTIONS[0];
  const consumer = fileURLToPath(new URL("./prospective-barkbox-head-diagnostic.mjs", import.meta.url));
  const verifyBinding = window => validateBarkBoxDiagnosticAdoption(adoption, window, privateFile(consumer, false, false));
  verifyBinding(RECORDED_PROSPECTIVE_ACQUISITION_WINDOWS[6]);
  return bindProspectiveCapture(services, { ledgerPath: APPROVED_ACQUISITION_LEDGER,
    journalPath: APPROVED_ACQUISITION_LEDGER + ".prospective-integration-attempts.jsonl",
    resolve: resolveRecordedProspectiveWindow, now: () => Date.now(), wait: ms => new Promise(resolve => setTimeout(resolve, ms)),
    checkIdentity: () => { privateFile(APPROVED_ACQUISITION_LEDGER); }, diagnostic: true, verifyBinding,
    qualification: false }, BARKBOX_DIAGNOSTIC_POLICY.initialUrl);
}

export function validateBarkBoxDiagnosticAdoption(input, record, consumerBytes) {
  const adoption = fields(input, ["recordSha256", "approvalReceiptSha256", "diagnosticPolicySha256", "consumerSha256"]);
  validateProspectiveWindowTransportBinding(record);
  if (record.schemaVersion !== BARKBOX_DIAGNOSTIC_SCHEMA || adoption.recordSha256 !== digest(canonical(record))
    || adoption.approvalReceiptSha256 !== record.approvalReceiptSha256
    || adoption.diagnosticPolicySha256 !== BARKBOX_DIAGNOSTIC_POLICY_SHA256 || !Buffer.isBuffer(consumerBytes)
    || adoption.consumerSha256 !== digest(consumerBytes)) refuse("BarkBox diagnostic adoption binding changed");
  return Object.freeze({ executionAuthority: false, metadataMatches: true });
}

export function createTestBarkBoxDiagnosticCapture(services, input) {
  const { configuration, initialUrl } = testProspectiveConfiguration(input);
  if (initialUrl !== BARKBOX_DIAGNOSTIC_POLICY.initialUrl) refuse("one fixed BarkBox diagnostic URL required");
  return bindProspectiveCapture(services, { ...configuration, diagnostic: true }, initialUrl);
}

/** Empty fixed registries keep this issuer held before accessing the operational ledger. */
export function createRecordedMicrosoftDiagnosticCapture(services, input) {
  fields(input, []);
  const window = RECORDED_PROSPECTIVE_ACQUISITION_WINDOWS.at(-1);
  if (!isMicrosoftDiagnostic(window) || RECORDED_MICROSOFT_DIAGNOSTIC_ADOPTIONS.length !== 1)
    fail("ACQUISITION_WINDOW_NOT_AUTHORIZED", "Microsoft diagnostic approval/adoption not recorded");
  validateProspectiveWindowRecords(RECORDED_PROSPECTIVE_ACQUISITION_WINDOWS);
  const adoption = RECORDED_MICROSOFT_DIAGNOSTIC_ADOPTIONS[0];
  const consumer = fileURLToPath(new URL("./prospective-microsoft-get-diagnostic.mjs", import.meta.url));
  const verifyBinding = selected => validateMicrosoftDiagnosticAdoption(adoption, selected, privateFile(consumer, false, false));
  verifyBinding(window);
  return bindProspectiveCapture(services, { ledgerPath: APPROVED_ACQUISITION_LEDGER,
    journalPath: APPROVED_ACQUISITION_LEDGER + ".prospective-integration-attempts.jsonl",
    resolve: resolveRecordedProspectiveWindow, now: () => Date.now(), wait: ms => new Promise(resolve => setTimeout(resolve, ms)),
    checkIdentity: () => { privateFile(APPROVED_ACQUISITION_LEDGER); }, diagnostic: true, verifyBinding,
    qualification: false }, MICROSOFT_DIAGNOSTIC_POLICY.initialUrl);
}

export function validateMicrosoftDiagnosticAdoption(input, record, consumerBytes) {
  const adoption = fields(input, ["recordSha256", "approvalReceiptSha256", "diagnosticPolicySha256", "consumerSha256"]);
  validateProspectiveWindowTransportBinding(record);
  if (!isMicrosoftDiagnostic(record) || adoption.recordSha256 !== digest(canonical(record))
    || adoption.approvalReceiptSha256 !== record.approvalReceiptSha256
    || adoption.diagnosticPolicySha256 !== MICROSOFT_DIAGNOSTIC_POLICY_SHA256 || !Buffer.isBuffer(consumerBytes)
    || adoption.consumerSha256 !== digest(consumerBytes)) refuse("Microsoft diagnostic adoption binding changed");
  return Object.freeze({ executionAuthority: false, metadataMatches: true });
}

export function createTestMicrosoftDiagnosticCapture(services, input) {
  const { configuration, initialUrl } = testProspectiveConfiguration(input);
  if (initialUrl !== MICROSOFT_DIAGNOSTIC_POLICY.initialUrl) refuse("one fixed Microsoft diagnostic URL required");
  return bindProspectiveCapture(services, { ...configuration, diagnostic: true }, initialUrl);
}

/** Fixed C324 issuer. Its empty registry stays held before operational reads. */
export function createRecordedC324FifthRedirectCapture(services, input) {
  fields(input, []);
  const record = RECORDED_PROSPECTIVE_ACQUISITION_WINDOWS.at(-1);
  if (!isC324FifthRedirectDiagnostic(record) || RECORDED_C324_FIFTH_REDIRECT_ADOPTIONS.length !== 1)
    fail("ACQUISITION_WINDOW_NOT_AUTHORIZED", "C324 diagnostic approval/adoption not recorded");
  validateProspectiveWindowRecords(RECORDED_PROSPECTIVE_ACQUISITION_WINDOWS);
  const adoption = RECORDED_C324_FIFTH_REDIRECT_ADOPTIONS[0];
  const consumer = fileURLToPath(new URL("./prospective-microsoft-fifth-redirect-diagnostic.mjs", import.meta.url));
  const verifyBinding = selected => validateC324DiagnosticAdoption(adoption, selected, privateFile(consumer, false, false));
  verifyBinding(record);
  return bindProspectiveCapture(services, { ledgerPath: APPROVED_ACQUISITION_LEDGER,
    journalPath: APPROVED_ACQUISITION_LEDGER + ".prospective-integration-attempts.jsonl",
    resolve: resolveRecordedProspectiveWindow, now: () => Date.now(), wait: ms => new Promise(resolve => setTimeout(resolve, ms)),
    checkIdentity: () => { privateFile(APPROVED_ACQUISITION_LEDGER); }, diagnostic: true, verifyBinding,
    qualification: false }, C324_DIAGNOSTIC_POLICY.initialUrl);
}
export function validateC324DiagnosticAdoption(input, record, consumerBytes) {
  const adoption = fields(input, ["recordSha256", "approvalReceiptSha256", "diagnosticPolicySha256", "consumerSha256"]);
  validateProspectiveWindowTransportBinding(record);
  if (!isC324FifthRedirectDiagnostic(record) || adoption.recordSha256 !== digest(canonical(record))
    || adoption.approvalReceiptSha256 !== record.approvalReceiptSha256
    || adoption.diagnosticPolicySha256 !== C324_DIAGNOSTIC_POLICY_SHA256 || !Buffer.isBuffer(consumerBytes)
    || adoption.consumerSha256 !== digest(consumerBytes)) refuse("C324 diagnostic adoption binding changed");
  return Object.freeze({ executionAuthority: false, metadataMatches: true });
}
export function createTestC324FifthRedirectCapture(services, input) {
  const { configuration, initialUrl } = testProspectiveConfiguration(input);
  if (initialUrl !== C324_DIAGNOSTIC_POLICY.initialUrl) refuse("one fixed C324 Microsoft diagnostic target required");
  return bindProspectiveCapture(services, { ...configuration, diagnostic: true }, initialUrl);
}

export function createRecordedFabFitFunDiagnosticCapture(services, input) {
  fields(input, []);
  const record = RECORDED_PROSPECTIVE_ACQUISITION_WINDOWS.at(-1);
  if (!isC326FabFitFunDiagnostic(record) || RECORDED_C326_FABFITFUN_DIAGNOSTIC_ADOPTIONS.length !== 1)
    fail("ACQUISITION_WINDOW_NOT_AUTHORIZED", "C326 diagnostic approval/adoption not recorded");
  validateProspectiveWindowRecords(RECORDED_PROSPECTIVE_ACQUISITION_WINDOWS);
  const adoption = RECORDED_C326_FABFITFUN_DIAGNOSTIC_ADOPTIONS[0];
  const consumer = fileURLToPath(new URL("./prospective-fabfitfun-head-diagnostic.mjs", import.meta.url));
  const verifyBinding = selected => validateC326DiagnosticAdoption(adoption, selected, privateFile(consumer, false, false));
  verifyBinding(record);
  return bindProspectiveCapture(services, { ledgerPath: APPROVED_ACQUISITION_LEDGER,
    journalPath: APPROVED_ACQUISITION_LEDGER + ".prospective-integration-attempts.jsonl",
    resolve: resolveRecordedProspectiveWindow, now: () => Date.now(), wait: ms => new Promise(resolve => setTimeout(resolve, ms)),
    checkIdentity: () => { privateFile(APPROVED_ACQUISITION_LEDGER); }, diagnostic: true, verifyBinding,
    qualification: false }, C326_DIAGNOSTIC_POLICY.initialUrl);
}

export function validateC326DiagnosticAdoption(input, record, consumerBytes) {
  const adoption = fields(input, ["recordSha256", "approvalReceiptSha256", "diagnosticPolicySha256", "consumerSha256"]);
  validateProspectiveWindowTransportBinding(record);
  if (!isC326FabFitFunDiagnostic(record) || adoption.recordSha256 !== digest(canonical(record))
    || adoption.approvalReceiptSha256 !== record.approvalReceiptSha256
    || adoption.diagnosticPolicySha256 !== C326_DIAGNOSTIC_POLICY_SHA256 || !Buffer.isBuffer(consumerBytes)
    || adoption.consumerSha256 !== digest(consumerBytes)) refuse("C326 diagnostic adoption binding changed");
  return Object.freeze({ executionAuthority: false, metadataMatches: true });
}

export function createTestFabFitFunDiagnosticCapture(services, input) {
  const { configuration, initialUrl } = testProspectiveConfiguration(input);
  if (initialUrl !== C326_DIAGNOSTIC_POLICY.initialUrl) refuse("one fixed C326 FabFitFun target required");
  return bindProspectiveCapture(services, { ...configuration, diagnostic: true }, initialUrl);
}

/** Read-only settled source closeout inspection. Creates no permit, grant, lapse or START.
 * The production admission builder pins the complete accepted ledger/journal bytes separately.
 */
export function inspectSettledCapacitySourceHistory(records, ledgerBytes, journalPath) {
  if (!Array.isArray(records) || ![4, 5, 6].includes(records.length) || records[3]?.schemaVersion !== 5
    || (records.length >= 5 && records[4]?.schemaVersion !== 7)
    || (records.length === 6 && records[5]?.schemaVersion !== 8))
    refuse("exact four-record capacity source history required");
  const selected = records.length === 6 ? records[5] : records[3], history = inspectProspectiveWindowStartHistory(selected, ledgerBytes,
    APPROVED_ACQUISITION_LEDGER, records);
  const rows = ledgerBytes.toString("utf8").trimEnd().split("\n").map(line => JSON.parse(line));
  const state = journalState(journalPath, { window: selected, windows: records }, rows);
  if (state.pending || [...state.claims.values()].some(claim => !claim.done || claim.phase !== "integration"
    || !Number.isInteger(claim.settlement?.status) || claim.settlement.status < 100)) refuse("source closeout settlement unresolved");
  const sourceClaims = [...state.claims.values()].filter(claim => claim.windowId === selected.windowId);
  const expectedTargets = selected.schemaVersion === 8 ? 137 : 123;
  if (!state.stopped && sourceClaims.length !== expectedTargets) refuse("source window not terminal or completely settled");
  return Object.freeze({ type: "settled-capacity-source-history", recordSha256: digest(canonical(selected)),
    starts: rows.length, sourceStarts: history.starts, requests: state.requests.length,
    settledTargets: state.claims.size, sourceSettledTargets: sourceClaims.length,
    closure: state.stopped ? "DURABLY_STOPPED" : "ALL_" + expectedTargets + "_TARGETS_SETTLED",
    programmeStarts: history.cumulativeScopedStarts, executionAuthority: false });
}

/** Read-only union intake. A complete source closeout supplies no pilot authority. */
export function inspectSettledCancellationCompletion(records, ledgerBytes, journalPath) {
  const windows = validateProspectiveWindowRecords(records), window = windows.at(-1);
  if (!isCompletionSourceWindow(window))
    refuse("exact completion history required");
  const history = inspectProspectiveWindowStartHistory(window, ledgerBytes, APPROVED_ACQUISITION_LEDGER, windows);
  const journal = privateFile(journalPath);
  const rows = ledgerBytes.toString("utf8").trimEnd().split("\n").map(line => JSON.parse(line));
  const binding = { window, windows }, state = journalState(journalPath, binding, rows);
  if (state.stopped || state.pending || !privateFile(journalPath).equals(journal)
    || history.cumulativeScopedStarts !== 0) refuse("completion is stopped, changed or unsettled");
  const { retained, barkBox, settled } = completionResults(state, binding);
  if (settled.length !== completionOrdinaryUrls(window).length + 1 || settled.some(item => !healthAccepted(item.status)))
    refuse("completion union is incomplete or unhealthy");
  return Object.freeze({ observations: Object.freeze([...retained, barkBox, ...settled]),
    recordSha256: history.recordSha256, ledgerSha256: digest(ledgerBytes), journalSha256: digest(journal),
    baselineStarts: rows.length, sourceStarts: history.starts, executionAuthority: false });
}

/** Verify a scoped renewal's spent, complete journal. This grants no future STARTs. */
export function inspectC265ScopedRenewalSettlement(records, ledgerBytes, journalPath) {
  const windows = validateProspectiveWindowRecords(records), window = windows.at(-1);
  const partial = isPartialSourceSuccessor(window);
  if (!isC265ScopedRenewal(window) && !partial) refuse("exact scoped renewal history required");
  const history = inspectProspectiveWindowStartHistory(window, ledgerBytes, APPROVED_ACQUISITION_LEDGER, windows);
  const journal = privateFile(journalPath);
  const rows = ledgerBytes.toString("utf8").trimEnd().split("\n").map(JSON.parse);
  const state = journalState(journalPath, { windows, window }, rows);
  const claims = claimsFor(state, window);
  const planned = (partial ? window.partialPlan : window.renewalPlan).targets;
  if (state.stopped || state.pending || !privateFile(journalPath).equals(journal)
    || history.cumulativeScopedStarts !== 0 || claims.length !== planned.length
    || claims.some(claim => !claim.done || !healthAccepted(claim.settlement?.status))) refuse("scoped renewal is not completely and healthily settled");
  const retained = partial ? claimsFor(state, windows[11]).slice(0, 2) : [];
  const rateLimitSuccessor = isC328SourceSuccessor(window);
  if (rateLimitSuccessor || isC327SourceSuccessor(window)) retained.push(...claimsFor(state, windows[15]).slice(0, -1));
  if (rateLimitSuccessor) retained.push(...claimsFor(state, windows[17]));
  const retainedOwners = new Map(windows.map(item => [item.windowId, item.expiresAt]));
  if ((rateLimitSuccessor || isC327SourceSuccessor(window)) && (retained.length !== (rateLimitSuccessor ? 73 : 30)
    || new Set([...retained, ...claims].map(item => item.initialUrl)).size !== 137))
    refuse("complete distinct 137-source union required");
  const observations = [...retained, ...claims].map(claim => {
    const { settlement } = claim;
    const requests = state.requests.filter(row => row.acquisition.attemptId === settlement.attemptId);
    const redirectHosts = requests.map(row => row.host);
    const privateDestination = claim.initialUrl === A6_MAX_DIAGNOSTIC_POLICY.initialUrl
      || (rateLimitSuccessor || isC327SourceSuccessor(window)) && claim.initialUrl === C327_FABFITFUN_REDIRECT.initialUrl
      || rateLimitSuccessor && claim.initialUrl === C263_SETTLED_429_URL;
    return { initialUrl: claim.initialUrl, status: settlement.status, method: settlement.method,
      finalUrl: privateDestination ? null : settlement.finalUrl,
      ...(privateDestination ? { privateProvenanceSha256: digest(canonical(requests.at(-1))) } : {}),
      finalHost: redirectHosts.at(-1), redirectCount: redirectHosts.length - 1, redirectHosts,
      settledAt: settlement.at, windowExpiresAt: retainedOwners.get(claim.windowId) };
  });
  return Object.freeze({ type: partial ? "c323-partial-source-settlement" : "c265-scoped-renewal-settlement", observations,
    acquiredSourceCount: claims.length, retainedSourceCount: retained.length,
    recordSha256: history.recordSha256, ledgerSha256: digest(ledgerBytes), journalSha256: digest(journal),
    ledgerByteLength: ledgerBytes.length, journalByteLength: journal.length,
    baselineStarts: rows.length, sourceStarts: history.starts, executionAuthority: false });
}

/** Read-only reconciliation after any finite START; immutable source and authenticated event chains remain distinct. */
export function inspectC265FinitePilotAccounting(records, ledgerBytes, journalPath) {
  const windows = validateProspectiveWindowRecords(records);
  const first = windows.find(candidate => candidate.schemaVersion === 15);
  if (!first || windows.at(-1).schemaVersion !== 15) refuse("exact C265 finite history required");
  const source = first.sourceBasis ?? A6_C265_FINITE_SOURCE;
  const rows = ledgerBytes.toString("utf8").trimEnd().split("\n").map(JSON.parse);
  const selectedId = rows.at(-1).acquisition?.windowId;
  const window = windows.find(candidate => candidate.schemaVersion === 15 && candidate.windowId === selectedId) || first;
  const history = inspectProspectiveWindowStartHistory(window, ledgerBytes, APPROVED_ACQUISITION_LEDGER, windows);
  const before = privateFile(journalPath);
  const state = journalState(journalPath, { window, windows }, rows);
  if (!privateFile(journalPath).equals(before)) refuse("finite journal changed during inspection");
  return Object.freeze({ type: "c265-finite-pilot-accounting", sourceRecordSha256: source.recordSha256,
    sourceStarts: source.starts, sourceRequests: source.journalRequests, programmeStarts: rows.length - source.starts,
    scopedStarts: history.cumulativeScopedStarts, scopedGroups: history.cumulativeScopedGroups,
    ledgerSha256: digest(ledgerBytes), journalSha256: digest(before), lastEventAt: new Date(state.lastAt).toISOString(),
    pending: Boolean(state.pending), stopped: state.stopped,
    unsettledClaims: [...state.claims.values()].filter(claim => !claim.done || (claim.phase !== "integration" && !claim.outcome)).length,
    executionAuthority: false, approvalAuthenticated: false, signedProgrammeAuthorityVerified: false });
}

// A read-only registration witness from the same complete replay used for finite
// accounting. Individual outcome JSON lines cannot stand in for this replay.
export function inspectFiniteBootstrapRegistration(records, ledgerBytes, journalPath) {
  const windows = validateProspectiveWindowRecords(records);
  const window = windows.find(candidate => candidate.schemaVersion === 15 && candidate.windowIndex === 0);
  if (!isC341FinitePilotWindow(window)) refuse("exact C341 bootstrap history required");
  const before = privateFile(journalPath);
  const history = inspectProspectiveWindowStartHistory(window, ledgerBytes, APPROVED_ACQUISITION_LEDGER, windows);
  const rows = ledgerBytes.toString("utf8").trimEnd().split("\n").map(JSON.parse);
  const state = journalState(journalPath, { window, windows }, rows);
  if (state.pending || state.stopped || !privateFile(journalPath).equals(before)) refuse("bootstrap settlement held");
  const receipts = [];
  for (const phase of ["registrationOnePay", "registrationPayPal"]) {
    const claims = claimsFor(state, window).filter(claim => claim.phase === phase);
    const [claim] = claims;
    const outcome = claim?.outcome;
    if (claims.length !== 1 || !claim.done || !outcome || outcome.error !== null || !outcome.receiptSha256
      || claim.body?.status !== 200 || claim.ordinal !== history.phaseStarts[phase]) refuse("bootstrap registration not settled");
    receipts.push(Object.freeze({
      initialUrl: claim.initialUrl, receiptHash: outcome.receiptSha256, contentHash: outcome.bodySha256,
      byteLength: outcome.byteLength,
    }));
  }
  return Object.freeze(receipts);
}
