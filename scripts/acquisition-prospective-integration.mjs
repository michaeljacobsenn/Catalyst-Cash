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
  prospectiveWindowResolverUnder, inspectProspectiveWindowStartHistory } from "./acquisition-prospective-window.mjs";
import { PROSPECTIVE_TRANSPORT_POLICY_SHA256, prospectiveTransportTarget,
  validateProspectiveTransportHop, validateProspectiveWindowTransportBinding } from "./acquisition-prospective-transport-policy.mjs";
import { installSharedAdmittedTransportGuard } from "./acquisition-accounted-consumers.mjs";
import { admitA6PilotStart } from "../shared/a6PilotAllocation.js";
import { A6_INTEGRATION_SETTLED_TARGETS } from "../shared/a6FreshnessCapacity.js";
import { a6PilotScopeCampaign } from "../shared/a6PilotScopes.js";
import { runProspectiveBody } from "./acquisition-prospective-body.mjs";
import { requestProspectiveCancellationHop } from "./catalog-cancellation-link-audit.mjs";

// Authenticating the exact human adoption and reviewed consumer bytes is a separate acceptance criterion.
// QUARANTINED source-only records; never merge active acquisition registries into held main.
export const RECORDED_PROSPECTIVE_INTEGRATION_ADOPTIONS = Object.freeze([
  {
    "recordSha256": "de6f618249550f4b046842beee527aa3c2d8aeb4d93ca42ccd5ce566ebbb3b06",
    "approvalReceiptSha256": "c0f5e722d176cdf7068cf8bf4e820de4a039d8cdc831b18307fe43f505e4925d",
    "consumerSha256": "a70f06d74df79d1c7378134e73bfda0a082c318de42a7295173235ae86818d40"
  },
  {
    "recordSha256": "d575f1b70b85e03058422a6992cdc8c6d83b04e61b9c4765e6a4f43e5cb13157",
    "approvalReceiptSha256": "e4ac60536ba11f51db7ee1ed331e6cb256c19765b780934be7fe006e4eb2577c",
    "consumerSha256": "a70f06d74df79d1c7378134e73bfda0a082c318de42a7295173235ae86818d40"
  }
]);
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
function journalState(file, binding, rows) {
  const bytes = privateFile(file, true);
  const state = { claims: new Map(), targets: new Set(), requests: [], pending: null, stopped: false, lastAt: 0 };
  if (bytes && bytes.length && bytes.at(-1) !== 10) refuse("torn journal");
  const windows = binding.windows || [binding.window], records = new Map(windows.map(window => [window.windowId,
    { window, recordSha256: digest(canonical(window)) }]));
  const successor = windows.find(window => window.schemaVersion === 3);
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
  const stoppedWindows = new Set(), stoppedProgrammes = new Set();
  const isStopped = window => stoppedWindows.has(window.windowId)
    || (window.schemaVersion === 2 && stoppedProgrammes.has(window.programme.programmeId));
  const starts = rows.filter(row => row.type === "START" && records.has(row.acquisition?.windowId));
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
        : eventKind === "RESPONSE" ? ["type", "at", "windowId", "recordSha256", "attemptId", "ordinal", "status", "nextUrl"]
          : eventKind === "STOP" ? ["type", "at", "windowId", "recordSha256", "attemptId", "ordinal", "status"] : [];
    const item = fields(event, keys), at = Date.parse(item.at), eventBinding = records.get(item.windowId);
    if (!Number.isFinite(at) || new Date(at).toISOString() !== item.at || at < state.lastAt
      || !eventBinding || item.recordSha256 !== eventBinding.recordSha256
      || at < Date.parse(eventBinding.window.effectiveFrom) || at >= Date.parse(eventBinding.window.expiresAt))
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
        || item.policySha256 !== PROSPECTIVE_TRANSPORT_POLICY_SHA256 || !Array.isArray(item.documents)
        || item.documents.some(document => !claim.bodies.some(body => body.complete && body.status === 200
          && body.pass === document.phase && body.bytesSha256 === document.bodySha256 && body.byteLength === document.byteLength)
          || !/^[a-f0-9]{64}$/.test(document.receiptSha256))) refuse("anchor outcome association differs");
      claim.done = true; claim.outcome = item; continue;
    }
    if (eventKind === "REGISTRATION_OUTCOME") {
      const claim = state.claims.get(item.attemptId);
      if (!claim || claim.windowId !== item.windowId || claim.recordSha256 !== item.recordSha256 || claim.phase !== item.phase || !claim.done || claim.outcome || item.schemaVersion !== 1
        || item.policySha256 !== PROSPECTIVE_TRANSPORT_POLICY_SHA256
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
      prospectiveTransportTarget({ phase, initialUrl: item.initialUrl });
      state.targets.add(owner);
      state.claims.set(item.attemptId, { windowId: item.windowId, recordSha256: item.recordSha256, phase, initialUrl: item.initialUrl, nextUrl: item.initialUrl, ordinal: 0, done: false,
        ...(["anchor", "scoped"].includes(phase) ? { sourceId: item.sourceId, runAttemptId: item.runAttemptId, pass: "FIRST_PASS", bodies: [] } : {}) });
    } else if (eventKind === "REQUEST") {
      const row = item.record, claim = state.claims.get(row?.acquisition?.attemptId), meta = row?.acquisition;
      if (state.pending || state.stopped || !claim || claim.done || !meta || item.at !== row.at
        || meta.phase !== claim.phase || meta.windowId !== claim.windowId || item.windowId !== claim.windowId
        || meta.recordSha256 !== eventBinding.recordSha256
        || meta.policySha256 !== PROSPECTIVE_TRANSPORT_POLICY_SHA256 || meta.initialUrl !== claim.initialUrl
        || meta.ordinal !== claim.ordinal + 1 || meta.url !== claim.nextUrl
        || row.campaign !== (claim.phase === "scoped" ? a6PilotScopeCampaign(eventBinding.window.scope,
          prospectiveTransportTarget({ phase: "scoped", initialUrl: claim.initialUrl }).groupIndex)
          : campaignFor(eventBinding.window.windowId, claim.initialUrl, claim.phase))
        || (claim.phase !== "scoped" && row.transport !== "accounted:" + meta.attemptId + ":" + meta.ordinal)) refuse("invalid request history");
      validateProspectiveTransportHop(metaFields(meta));
      if (!starts.some(start => canonical(start) === canonical(row))) refuse("ambiguous uncommitted START");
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
        const targetStop = eventBinding.window.schemaVersion === 3 && claim.phase === "integration" && item.status === 403;
        if ((eventBinding.window.schemaVersion === 3 ? ![0, 301, 302, 303, 307, 308, 403, 429].includes(item.status)
          : ![403, 429].includes(item.status)) || state.stopped || claim.stopStatus !== undefined) refuse("invalid hard stop");
        claim.stopStatus = item.status;
        if (!targetStop) stoppedWindows.add(eventBinding.window.windowId);
        if (eventBinding.window.schemaVersion === 2) stoppedProgrammes.add(eventBinding.window.programme.programmeId);
        state.stopped = isStopped(eventBinding.window);
      } else {
        if (([403, 429].includes(item.status) || claim.stopStatus !== undefined)
          && claim.stopStatus !== item.status) refuse("hard stop not durably recorded");
        if (item.nextUrl !== null) {
          if (state.stopped || claim.stopStatus !== undefined || ![301, 302, 303, 307, 308].includes(item.status)) refuse("invalid continuation");
          validateProspectiveTransportHop({ phase: claim.phase, initialUrl: claim.initialUrl,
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
        } else if (eventKind !== "RESPONSE") refuse("foreign body settlement");
        claim.settlement = { ...item, finalUrl: meta.url, method: meta.method };
        claim.nextUrl = item.nextUrl; claim.done = !["anchor", "scoped"].includes(claim.phase) && item.nextUrl === null; state.pending = null;
      }
    }
  }
  if (starts.length !== state.requests.length) refuse("START/journal disagreement");
  if ([...state.claims.values()].some(claim => claim.windowId !== binding.window.windowId
    && (!claim.done || (claim.phase !== "integration" && !claim.outcome)))) refuse("prior window response/outcome unresolved");
  if (successor) {
    const rootClaims = [...state.claims.values()].filter(claim => claim.windowId === successor.integrationPredecessor.windowId);
    if (rootClaims.length !== 8 || rootClaims.some(claim => !claim.done || claim.phase !== "integration"
      || !Number.isInteger(claim.settlement?.status) || claim.settlement.status < 100)
      || starts.filter(row => row.acquisition.windowId === successor.integrationPredecessor.windowId).length !== 18)
      refuse("successor predecessor accounting unresolved");
  }
  state.stopped = isStopped(binding.window);
  return state;
}
const metaFields = meta => ({ phase: meta.phase, initialUrl: meta.initialUrl, url: meta.url, method: meta.method, ordinal: meta.ordinal });
const campaignFor = (windowId, initialUrl, phase = "integration") => phase === "anchor" ? "pilot-record-anchor-capture" : phase === "integration"
  ? "prospective-integration/v1:" + windowId + ":" + digest(initialUrl)
  : "prospective-registration/v1:" + windowId + ":" + digest(phase + "\\n" + initialUrl);

export function bindProspectiveCapture(services, configuration, initialUrl, registration = null) {
  const phase = registration?.phase || "integration";
  const target = prospectiveTransportTarget({ phase, initialUrl });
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
  const snapshot = () => {
    checkIdentity();
    const bytes = privateFile(ledgerPath), committed = services.readAcquisitionLedger(ledgerPath);
    if (committed.malformed) refuse("unreadable original ledger");
    const observedAt = now();
    if (!Number.isSafeInteger(observedAt)) refuse("unreadable clock");
    const binding = resolve(bytes, { ledgerPath: APPROVED_ACQUISITION_LEDGER, now: new Date(observedAt) });
    if (binding.status !== "RECORDED_WINDOW_BOUND_METADATA") refuse("recorded window not open");
    if (issuedWindowId !== null && issuedWindowId !== binding.window.windowId) refuse("permit belongs to an old window");
    validateProspectiveWindowTransportBinding(binding.window);
    configuration.verifyBinding?.(binding.window);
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
    if (state.stopped || state.pending) refuse("whole window stopped or response unresolved");
    if (binding.window.schemaVersion === 3 && (phase !== "integration" || A6_INTEGRATION_SETTLED_TARGETS.includes(initialUrl)))
      refuse("target already settled or successor phase held");
    const claim = state.claims.get(attemptId);
    if ((!claim && state.targets.has(binding.window.windowId + "\\n" + phase + "\\n" + initialUrl)) || claim?.done) refuse("target already attempted");
    const ordinal = (claim?.ordinal || 0) + 1, url = claim?.nextUrl || initialUrl;
    if (["anchor", "scoped"].includes(phase) && claim && !claim.nextUrl) refuse("explicit original confirmation required");
    if (expectedUrl !== undefined && expectedUrl !== url) refuse("producer URL differs before DNS");
    const hop = validateProspectiveTransportHop({ phase, initialUrl, url, method: target.method, ordinal });
    const allRows = committed.records.slice(binding.window.baselineLines).filter(row => row.type === "START" && row.acquisition);
    const rows = allRows.filter(row => row.acquisition.windowId === binding.window.windowId);
    const finite = binding.window.schemaVersion === 2;
    const programmeWindows = new Set((binding.windows || [binding.window]).filter(window => window.schemaVersion === 2).map(window => window.windowId));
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
      let end = 0;
      for (let index = 0; index < scopedInput.allocation.ledgerPrefixRecords; index++) {
        const next = bytes.indexOf(10, end);
        if (next < 0) refuse("allocation prefix missing");
        end = next + 1;
      }
      if (finite) {
        const allocation = scopedInput.allocation, prefix = bytes.subarray(0, end);
        const observed = inspectProspectiveWindowStartHistory(binding.window, prefix, APPROVED_ACQUISITION_LEDGER, binding.windows);
        if (![5, 6].includes(allocation.schemaVersion) || allocation.globalConsumedStarts !== prefix.toString("utf8").split("\n").slice(0, -1).map(line => JSON.parse(line)).filter(row => row.type === "START").length
          || allocation.pilotConsumedStarts !== observed.cumulativeScopedStarts
          || canonical(allocation.groupConsumedStarts) !== canonical(observed.cumulativeScopedGroups)
          || (allocation.schemaVersion === 5 && (allocation.windowConsumedStarts !== observed.phaseStarts.scoped
            || canonical(allocation.windowGroupConsumedStarts) !== canonical(observed.scopedGroups)))
          || (allocation.schemaVersion === 6 && observed.windows.some(window =>
            binding.windows.some(record => record.schemaVersion === 2 && record.windowId === window.windowId)
              && window.phaseStarts.scoped !== 0)))
          refuse("signed allocation consumed counters differ from observed history");
      }
      admitA6PilotStart(scopedInput.allocation, { globalStarts: committed.starts,
        pilotStarts: binding.reservation.programmeStarts, groupIndex: target.groupIndex,
        groupStarts: programme.filter(row => row.campaign === a6PilotScopeCampaign(binding.window.scope, target.groupIndex)).length,
        ledgerPrefixSha256: digest(bytes.subarray(0, end)),
        ...(finite ? { windowId: binding.window.windowId, windowStarts: history.phaseStarts.scoped,
          windowGroupStarts: history.scopedGroups[target.groupIndex] } : {}) });
    }
    const at = new Date(observedAt).toISOString(), record = { type: "START", at, campaign: phase === "scoped" ? a6PilotScopeCampaign(binding.window.scope, target.groupIndex) : campaignFor(binding.window.windowId, initialUrl, phase),
      host: new URL(url).hostname, transport: phase === "scoped" ? "watcher-pinned-https:" + digest(JSON.stringify(scopedInput.request)) : "accounted:" + attemptId + ":" + ordinal,
      acquisition: { schemaVersion: 1, windowId: binding.window.windowId, recordSha256: binding.recordSha256,
        policySha256: hop.policySha256, phase, initialUrl, url, method: target.method, attemptId, ordinal } };
    if (services.validateRecord(record) === null) refuse("invalid internally generated START");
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
    const { binding, state, observedAt } = snapshot(), meta = record.acquisition;
    if (!state.pending || canonical(state.pending) !== canonical(record)) refuse("response ownership changed");
    let nextUrl = null;
    const status = response?.status || 0;
    if ([301, 302, 303, 307, 308].includes(status)) {
      const location = response.headers.get("location");
      if (location) {
        const candidate = new URL(location, meta.url).toString();
        try { validateProspectiveTransportHop({ phase, initialUrl, url: candidate,
          method: target.method, ordinal: meta.ordinal + 1 }); nextUrl = candidate; }
        catch { nextUrl = null; }
      }
    }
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
    if ([403, 429].includes(status) || (binding.window.schemaVersion === 3
      && (status === 0 || ([301, 302, 303, 307, 308].includes(status) && nextUrl === null))))
      appendEvent(journalPath, { type: "STOP", ...base });
    appendEvent(journalPath, { type: "RESPONSE", ...base, nextUrl });
    return { status, nextUrl, stopScope: binding.window.schemaVersion === 3 && status === 403 ? "TARGET"
      : state.stopped || [403, 429].includes(status) || (binding.window.schemaVersion === 3
        && (status === 0 || ([301, 302, 303, 307, 308].includes(status) && nextUrl === null))) ? "WINDOW" : null };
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
      try { validateProspectiveTransportHop({ phase, initialUrl, url: body.nextUrl,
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
  const capture = Object.freeze({ permitType: permit.type, method: target.method,
    eligibility() { return inLock(() => {
      const { binding, state } = snapshot();
      if (state.stopped || state.pending) refuse("whole window stopped or response unresolved");
      if (binding.window.schemaVersion === 3 && [...state.claims.values()].some(claim => !claim.done))
        refuse("attempt outcome unresolved");
      const settled = binding.window.schemaVersion === 3
        ? [...state.claims.values()].filter(claim => claim.phase === "integration").map(claim => Object.freeze({
          initialUrl: claim.initialUrl, status: claim.settlement.status, method: claim.settlement.method,
          finalUrl: claim.settlement.finalUrl, settledAt: claim.settlement.at })) : [];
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
        appendEvent, policySha256: PROSPECTIVE_TRANSPORT_POLICY_SHA256, refuse, confirmPass });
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
        if (response.body) await response.body.cancel();
        last = finishHop(record, response); redirectHosts.push(record.host);
        if (!last.nextUrl) return Object.freeze({ status: last.status, method: target.method,
          finalUrl: dispatch.url, redirectCount, redirectHosts: Object.freeze([...redirectHosts]),
          stopScope: last.stopScope, startsAdmitted: redirectHosts.length, actualSourceAuthority: !qualification });
        redirectCount += 1;
      }
    } finally { release(); if (!registration?.guard) guard.restore(); permits.delete(permit); }
  } });
  return capture;
}

/** Fixed production registries only; an inactive metadata record never issues transport authority. */
export function createRecordedIntegrationCapture(services, input) {
  const { initialUrl } = fields(input, ["initialUrl"]);
  if (!RECORDED_PROSPECTIVE_ACQUISITION_WINDOWS.length || !RECORDED_PROSPECTIVE_INTEGRATION_ADOPTIONS.length)
    fail("ACQUISITION_WINDOW_NOT_AUTHORIZED", "explicit authenticated adoption not recorded");
  const adopted = RECORDED_PROSPECTIVE_INTEGRATION_ADOPTIONS[0], record = RECORDED_PROSPECTIVE_ACQUISITION_WINDOWS[0];
  const consumer = fileURLToPath(new URL("./catalog-cancellation-link-audit.mjs", import.meta.url));
  if (adopted.recordSha256 !== digest(canonical(record)) || adopted.approvalReceiptSha256 !== record.approvalReceiptSha256
    || adopted.consumerSha256 !== digest(privateFile(consumer, false, false))) refuse("consumer/adoption pin mismatch");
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
