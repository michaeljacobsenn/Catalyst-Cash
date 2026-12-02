// Read-only continuity for a future fixed TEST child. This does not install a grant, loader or admission.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { CURRENT884_TEST_LEDGER } from "./current884-test-data.mjs";
import { c339RetainedPhaseRoot, verifyC339RetainedTestCalendar } from "./c339-k2-retained-test-recovery.mjs";

const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const fail = code => { throw new TypeError("current884 TEST continuity: " + code); };
const HOSTS = ["www.onepay.com", "www.paypal.com"];
const GROUP_PREFIX = "approved-option-b-two-record-pilot-20260929-group-";
const REGISTRATION_PREFIX = "pilot-real-page-registration-";
function privateRead(file, mode) {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.uid !== process.getuid()
    || (stat.mode & 0o777) !== mode || fs.realpathSync(file) !== file || stat.size > 256 * 1024) fail("PRIVATE_FILE_REQUIRED");
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const opened = fs.fstatSync(fd);
    if (opened.dev !== stat.dev || opened.ino !== stat.ino) fail("FILE_CHANGED");
    const bytes = fs.readFileSync(fd), after = fs.fstatSync(fd);
    if (bytes.length !== stat.size || after.size !== stat.size || after.mtimeMs !== stat.mtimeMs
      || after.ctimeMs !== stat.ctimeMs || after.nlink !== 1 || (after.mode & 0o777) !== mode) fail("FILE_CHANGED");
    return bytes;
  } finally { fs.closeSync(fd); }
}
function phaseOf(row) {
  const group = [0, 1].find(index => row.campaign === GROUP_PREFIX + index);
  if (group !== undefined) {
    if (row.host !== HOSTS[group] || !/^watcher-pinned-https:[a-f0-9]{64}$/.test(row.transport)) fail("PROGRAMME_ATTRIBUTION_INVALID");
    return { phase: "scoped", group };
  }
  if (row.campaign === "pilot-record-anchor-capture" && ["https.request", "https.get"].includes(row.transport)) {
    return { phase: "anchor", group: null };
  }
  const attempt = row.campaign.startsWith(REGISTRATION_PREFIX) ? row.campaign.slice(REGISTRATION_PREFIX.length) : null;
  if (/^[a-f0-9]{32}$/.test(attempt || "") && new RegExp("^accounted:" + attempt + ":[1-9][0-9]*$").test(row.transport)) {
    return { phase: "registration", group: null };
  }
  fail("UNREPRESENTED_TEST_PHASE");
}
/** Verify every byte/counter after the immutable884 seed; no recopy, reset, grant resolution or filesystem writes. */
export function verifyCurrent884TestLedgerContinuity(options) { return verifyContinuity(options, null); }
/** Explicit diagnostic TEST view only. The caller must authenticate its request; this grants no execution. */
export function verifyCurrent884OriginalFullTestLedgerContinuity(options) {
  if (!options || Object.getPrototypeOf(options) !== Object.prototype
    || Object.keys(options).sort().join() !== "fixtureAt,openingStarts,root"
    || !Number.isSafeInteger(options.openingStarts) || options.openingStarts < 884 || options.openingStarts + 4 > 913)
    fail("FULL_EXACT_OPTIONS_REQUIRED");
  return verifyContinuity({ root: options.root, fixtureAt: options.fixtureAt }, options.openingStarts);
}
/** Fixed read-only FULL→SCOPED view; the caller must independently authenticate the retained FULL prefix. */
export function verifyCurrent884OriginalFullScopedTestLedgerContinuity(options) {
  if (!options || Object.getPrototypeOf(options) !== Object.prototype
    || Object.keys(options).sort().join() !== "fixtureAt,fullAttemptMarker,fullClosingStarts,fullPrefixSha256,openingStarts,root"
    || !Number.isSafeInteger(options.openingStarts) || options.openingStarts < 884
    || !Number.isSafeInteger(options.fullClosingStarts) || options.fullClosingStarts < options.openingStarts + 2
    || options.fullClosingStarts > options.openingStarts + 4 || options.fullClosingStarts + 4 > 913
    || typeof options.fullAttemptMarker !== "string" || !/^[a-f0-9]{32}$/.test(options.fullAttemptMarker)
    || typeof options.fullPrefixSha256 !== "string" || !/^[a-f0-9]{64}$/.test(options.fullPrefixSha256)) fail("FULL_SCOPED_EXACT_OPTIONS_REQUIRED");
  return verifyContinuity({ root: options.root, fixtureAt: options.fixtureAt }, options.openingStarts,
    { closing: options.fullClosingStarts, prefixSha256: options.fullPrefixSha256, marker: options.fullAttemptMarker });
}
function verifyContinuity(options, openingStarts, scopedJoin = null, retained = null) {
  if (!options || Object.getPrototypeOf(options) !== Object.prototype
    || Object.keys(options).sort().join("\n") !== "fixtureAt\nroot") fail("EXACT_OPTIONS_REQUIRED");
  const { root, fixtureAt } = options;
  if (typeof root !== "string" || !path.isAbsolute(root) || !root.startsWith(fs.realpathSync(os.tmpdir()) + path.sep)
    || !path.basename(root).startsWith("bounded-offline-current884-") || fs.realpathSync(root) !== root) fail("PRIVATE_ROOT_REQUIRED");
  const stat = fs.lstatSync(root);
  if (!stat.isDirectory() || stat.isSymbolicLink() || stat.uid !== process.getuid() || (stat.mode & 0o777) !== 0o700) fail("PRIVATE_ROOT_REQUIRED");
  const start = typeof fixtureAt === "string" ? Date.parse(fixtureAt) : NaN, now = Date.now();
  const secondAt = retained ? start + retained.calendar.offsetMs : null;
  const windowEnd = retained ? Date.parse(retained.calendar.expiresAt) : start + 3_600_000;
  if (!Number.isFinite(start) || new Date(start).toISOString() !== fixtureAt || start > now || now >= windowEnd
    || retained && now < secondAt) {
    fail("TEST_WINDOW_INVALID");
  }
  const seedPath = path.join(root, "full884-seed.jsonl"), ledgerPath = path.join(root, "shared-acquisition-ledger.jsonl");
  const seed = privateRead(seedPath, 0o400), active = privateRead(ledgerPath, 0o600), pin = CURRENT884_TEST_LEDGER;
  if (seed.length !== pin.bytes || hash(seed) !== pin.sha256 || seed.at(-1) !== 10
    || active.length < seed.length || !active.subarray(0, seed.length).equals(seed) || active.at(-1) !== 10) {
    fail("FULL884_PREFIX_REQUIRED");
  }
  const rows = seed.toString("utf8").split("\n").filter(Boolean).map(line => JSON.parse(line));
  if (rows.length !== 884 || rows.some(row => row.type !== "START")
    || rows.some(row => Date.parse(row.at) > start)) fail("BASELINE_CLOCK_INVALID");
  const suffix = active.subarray(seed.length).toString("utf8");
  const appends = suffix === "" ? [] : suffix.slice(0, -1).split("\n").map(line => {
    try { return JSON.parse(line); } catch { fail("APPEND_UNREADABLE"); }
  });
  if (884 + appends.length > 913) fail("OPERATING_CEILING_EXCEEDED");
  if (scopedJoin) {
    const end = scopedJoin.closing - 884;
    const lines = suffix === "" ? [] : suffix.slice(0, -1).split("\n");
    const prefix = Buffer.concat([seed, Buffer.from(lines.slice(0, end).join("\n") + "\n")]);
    if (appends.length < end || hash(prefix) !== scopedJoin.prefixSha256) fail("FULL_SCOPED_PREFIX_CHANGED");
  }
  const phases = { registration: 0, anchor: 0, scoped: 0 }, groups = [0, 0], registrationAttempts = new Map();
  const secondGroups = [0, 0], secondHosts = new Set();
  let secondMarker = null;
  if (retained) {
    if (appends.length < 6 || appends.length > 10 || openingStarts !== 886 || scopedJoin?.closing !== 888) fail("RETAINED_TEST_COUNT_REFUSED");
    const endOfFirst = seed.length + Buffer.byteLength(suffix.split("\n").slice(0, 6).join("\n") + "\n");
    if (hash(active.subarray(0, endOfFirst)) !== retained.firstClosingHash) fail("RETAINED_TEST_PREFIX_CHANGED");
    if (retained.secondFull) {
      const endOfFull = seed.length + Buffer.byteLength(suffix.split("\n").slice(0, 8).join("\n") + "\n");
      if (appends.length < 8 || hash(active.subarray(0, endOfFull)) !== retained.secondFull.fullPrefixSha256)
        fail("RETAINED_TEST_FULL_PREFIX_CHANGED");
    }
  }
  if (openingStarts !== null && openingStarts > 884 + appends.length) fail("FULL_OPENING_NOT_REACHED");
  let latest = start, attributedId = null, ordinal = 0, index = 0;
  for (const row of appends) {
    if (!row || Object.getPrototypeOf(row) !== Object.prototype || Object.keys(row).sort().join("\n") !== "at\ncampaign\nhost\ntransport\ntype"
      || row.type !== "START" || typeof row.at !== "string" || typeof row.campaign !== "string"
      || typeof row.transport !== "string" || !HOSTS.includes(row.host)) fail("APPEND_SHAPE_OR_HOST_INVALID");
    const at = Date.parse(row.at);
    const nextDate = retained && index >= 6;
    if (!Number.isFinite(at) || new Date(at).toISOString() !== row.at || at < latest || at > now
      || (nextDate ? at < secondAt || at >= windowEnd : at >= start + 3_600_000)) fail("APPEND_TIME_INVALID");
    latest = at;
    let phase;
    if (nextDate && index < 8) {
      const marker = /^accounted:([a-f0-9]{32}):([12])$/u.exec(row.transport);
      if (row.campaign !== "pilot-record-anchor-capture" || !marker || Number(marker[2]) !== index - 5
        || marker[1] === scopedJoin.marker || secondMarker !== null && marker[1] !== secondMarker || secondHosts.has(row.host)
        || retained.secondFull && marker[1] !== retained.secondFull.fullAttemptMarker)
        fail("RETAINED_TEST_FULL_ATTRIBUTION_REFUSED");
      secondMarker = marker[1];
      secondHosts.add(row.host);
      phase = { phase: "anchor", group: null };
    } else if (nextDate) {
      phase = phaseOf(row);
      if (!retained.secondFull || phase.phase !== "scoped" || ++secondGroups[phase.group] !== 1)
        fail("RETAINED_TEST_SCOPED_ATTRIBUTION_REFUSED");
    } else if (openingStarts !== null && 884 + index >= openingStarts && (!scopedJoin || 884 + index < scopedJoin.closing)) {
      const marker = /^accounted:([a-f0-9]{32}):([1-4])$/.exec(row.transport);
      if (row.campaign !== "pilot-record-anchor-capture" || !marker || ++ordinal > 4
        || Number(marker[2]) !== ordinal || attributedId !== null && attributedId !== marker[1]
        || scopedJoin && marker[1] !== scopedJoin.marker)
        fail("FULL_ATTRIBUTION_TAIL_INVALID");
      attributedId = marker[1]; phase = { phase: "anchor", group: null };
    } else {
      phase = phaseOf(row);
      if (scopedJoin && 884 + index >= scopedJoin.closing && phase.phase !== "scoped") fail("FULL_SCOPED_TAIL_REFUSED");
    }
    index++; phases[phase.phase] += 1;
    if (phase.group !== null) groups[phase.group] += 1;
    if (phase.phase === "registration") {
      const number = Number(row.transport.slice(row.transport.lastIndexOf(":") + 1));
      const expected = (registrationAttempts.get(row.campaign) || 0) + 1;
      if (!Number.isSafeInteger(number) || number !== expected || number > 6) fail("REGISTRATION_COUNTER_INVALID");
      registrationAttempts.set(row.campaign, number);
    }
  }
  // These limits remain subordinate to913; this read-only view confers no programme or group allowance.
  if (groups.some(value => value > 10) || phases.scoped > 20) fail("PILOT_LIMIT_EXCEEDED");
  if (scopedJoin && (groups.some(value => value > 2) || phases.scoped > 4)) fail("FULL_SCOPED_TAIL_LIMIT_EXCEEDED");
  return Object.freeze({ type: "verified-current884-test-ledger-continuity", domain: "OFFLINE_QUALIFICATION_ONLY",
    readOnly: true, operationalAuthorization: false, authorizedStarts: 0, executionAdmission: "NOT_INSTALLED", counted: false,
    seedPath, ledgerPath, seedBytes: seed.length, seedSha256: pin.sha256, baselineStarts: 884,
    activeBytes: active.length, activeSha256: hash(active), appendedStarts: appends.length, starts: 884 + appends.length,
    nextStartOrdinal: 885 + appends.length, phaseStarts: Object.freeze(phases), groupStarts: Object.freeze(groups),
    ...(retained ? { retainedDateStarts: Object.freeze({ anchor: secondHosts.size, scoped: secondGroups.reduce((a, b) => a + b, 0),
      groupStarts: Object.freeze(secondGroups) }) } : {}),
    operatingCeiling: 913, globalCeiling: 1250, reservationStarts: 103 });
}

/** Read-only adapter for the authenticated runtime context; the sidecar grants no execution. */
export function readCurrent884OriginalFullScopedBoundary(context) {
  const c=context,a=c?.anchor;
  if(c?.mode!=="OFFLINE_QUALIFICATION"||c.operationalAuthorization!==false||c.counted!==false
    ||a?.originalFullRegistrationTest!==true||typeof c.root!=="string"
    ||!c.root.startsWith(fs.realpathSync(os.tmpdir())+path.sep)||!a.stateRoot?.startsWith(c.root+path.sep))fail("FULL_SCOPED_CONTEXT_REQUIRED");
  const evidenceRoot = c339RetainedPhaseRoot(c);
  const boundary=JSON.parse(privateRead(path.join(evidenceRoot,"original-full-TEST-completion-prefix.json"),0o600));
  const ticket=JSON.parse(privateRead(path.join(evidenceRoot,"native-anchor-child-ticket.json"),0o600)),request=JSON.parse(ticket.fullRequest);
  if(Object.keys(boundary).sort().join()!=="canonicalClaimSha256,captureAttemptId,civilDate,contextDigest,fullAttemptMarker,fullClosingStarts,fullPrefixSha256,openingStarts,sourceCommit,type"
    ||boundary.type!=="ORIGINAL_FULL_SCOPED_PREFIX_TEST_ONLY"||boundary.contextDigest!==c.contextDigest
    ||boundary.sourceCommit!==c.tuple.implementation.commit||boundary.openingStarts!==request.openingStarts
    ||ticket.contextDigest!==c.contextDigest||ticket.type!=="fixed-current884-native-anchor-child"
    ||!/^\d{4}-\d{2}-\d{2}$/.test(boundary.civilDate)||!/^full-[a-f0-9-]{36}$/.test(boundary.captureAttemptId)
    ||hash(privateRead(path.join(a.stateRoot,"pilot-anchor-renewal/cycle-days",boundary.civilDate+".claim.json"),0o600))!==boundary.canonicalClaimSha256)
    fail("FULL_SCOPED_CONTEXT_REQUIRED");
  return Object.freeze(boundary);
}
export function verifyCurrent884OriginalFullScopedRuntimeContinuity(context) {
  if (context?.retainedPhase === "SECOND") {
    const phaseRoot = c339RetainedPhaseRoot(context);
    const { fixtureAt, retainedK2Calendar } = context.data.descriptor;
    const calendar = verifyC339RetainedTestCalendar(retainedK2Calendar, fixtureAt);
    const first = readCurrent884OriginalFullScopedBoundary({ ...context, retainedPhase: undefined });
    const seal = JSON.parse(privateRead(path.join(context.root, "c339-retained-first-occurrence.json"), 0o600));
    const secondFull = fs.existsSync(path.join(phaseRoot, "original-full-TEST-completion-prefix.json"))
      ? readCurrent884OriginalFullScopedBoundary(context) : null;
    if (seal.type !== "C339_RETAINED_FIRST_OCCURRENCE_EVIDENCE_TEST_ONLY" || seal.contextDigest !== context.contextDigest
      || seal.sourceCommit !== context.tuple.implementation.commit || seal.firstCivilDate !== calendar.firstCivilDate
      || seal.nextCivilDate !== calendar.nextCivilDate || seal.executionAuthority !== false || seal.counted !== false
      || first.civilDate !== calendar.firstCivilDate || !/^[a-f0-9]{64}$/u.test(seal.ledgerSha256)
      || secondFull && (secondFull.civilDate !== calendar.nextCivilDate || secondFull.openingStarts !== 890 || secondFull.fullClosingStarts !== 892))
      fail("RETAINED_TEST_LEDGER_CONTEXT_REFUSED");
    return verifyContinuity({ root: context.root, fixtureAt }, first.openingStarts,
      { closing: first.fullClosingStarts, prefixSha256: first.fullPrefixSha256, marker: first.fullAttemptMarker },
      { calendar, firstClosingHash: seal.ledgerSha256, secondFull });
  }
  const boundary=readCurrent884OriginalFullScopedBoundary(context);
  return verifyCurrent884OriginalFullScopedTestLedgerContinuity({root:context.root,fixtureAt:context.data.descriptor.fixtureAt,
    openingStarts:boundary.openingStarts,fullClosingStarts:boundary.fullClosingStarts,
    fullPrefixSha256:boundary.fullPrefixSha256,fullAttemptMarker:boundary.fullAttemptMarker});
}
