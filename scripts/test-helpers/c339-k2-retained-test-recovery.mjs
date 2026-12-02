// Calendar and witness paths for the sealed C339 two-date TEST profile.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const C339_RETAINED_TEST_SCENARIO = "RETAINED_TWO_DATES";
const HOUR = 60 * 60 * 1000;
const calendarType = "C339_K2_TWO_DATE_CALENDAR_TEST_ONLY";
const eastern = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});
function refuse() { throw new Error("C339_RETAINED_TEST_CALENDAR_REFUSED"); }
function local(instant) {
  const fields = Object.fromEntries(eastern.formatToParts(instant).map(({ type, value }) => [type, value]));
  return { date: [fields.year, fields.month, fields.day].join("-"), time: [fields.hour, fields.minute, fields.second].join(":") };
}

export function makeC339RetainedTestCalendar(fixtureAt) {
  const start = Date.parse(fixtureAt);
  if (!Number.isFinite(start) || new Date(start).toISOString() !== fixtureAt) refuse();
  const first = local(start);
  const tomorrow = new Date(first.date + "T12:00:00.000Z");
  tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
  const nextCivilDate = tomorrow.toISOString().slice(0, 10);
  if (first.time < "09:00:00" || local(start + 10 * 60 * 1000).date !== first.date) refuse();
  const offsets = [23, 24, 25].map(hours => hours * HOUR).filter(offset => {
    const next = local(start + offset);
    return next.date === nextCivilDate && next.time === first.time;
  });
  if (offsets.length !== 1) refuse();
  const [offsetMs] = offsets;
  return Object.freeze({ type: calendarType, fixtureAt, firstCivilDate: first.date, nextCivilDate, offsetMs,
    expiresAt: new Date(start + offsetMs + HOUR).toISOString() });
}

export function verifyC339RetainedTestCalendar(value, fixtureAt) {
  const expected = makeC339RetainedTestCalendar(fixtureAt);
  if (value === null || typeof value !== "object" || Object.getPrototypeOf(value) !== Object.prototype
    || Reflect.ownKeys(value).length !== Object.keys(expected).length
    || Object.entries(expected).some(([key, v]) => {
      const prop = Object.getOwnPropertyDescriptor(value, key);
      return !prop?.enumerable || !Object.hasOwn(prop, "value") || prop.value !== v;
    })) refuse();
  return expected;
}

/** This locates passive witness bytes inside the exact disposable fixture. */
export function c339RetainedWitnessRoot(root, stateRoot) {
  const temporaryRoot = fs.realpathSync(os.tmpdir());
  if (!path.isAbsolute(root) || path.dirname(root) !== temporaryRoot
    || !path.basename(root).startsWith("bounded-offline-current884-") || fs.realpathSync(root) !== root
    || !stateRoot.startsWith(root + path.sep) || fs.realpathSync(stateRoot) !== stateRoot) refuse();
  for (const directory of [root, stateRoot]) {
    const info = fs.lstatSync(directory);
    if (!info.isDirectory() || info.isSymbolicLink() || info.uid !== process.getuid() || (info.mode & 0o777) !== 0o700) refuse();
  }
  return path.join(root, "c339-retained-first-witnesses");
}


const WITNESS_NAMES = ["before-full", "before-registration", "before-scoped"];
const FIRST_EVIDENCE = [
  "original-full-TEST-comparison-inputs.json",
  "original-full-TEST-completion-prefix.json",
  "original-full-TEST-registration-request.json",
  "original-full-TEST-registration-execution.json",
  "original-full-TEST-registration-frame.json",
  "c339-k2-TEST-scoped-handoff.json",
  "c339-k2-TEST-scoped-pause.json",
  "c339-k2-TEST-scoped-pause-state.json",
  "c339-k2-TEST-scoped-terminal.json",
  "c339-k2-TEST-scoped-terminal-state.json",
  "c339-k2-TEST-scoped-worker-pending.json",
  "c339-k2-TEST-scoped-worker-recovered.json",
  "scoped-admission.json", "scoped-execution.json", "scoped-policy.json",
];
const testContextSymbol = Symbol.for("CatalystCash.current884.runtimeTest");
const digest = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const retainedRefusal = () => { throw new Error("C339_RETAINED_TEST_HISTORICAL_WITNESS_REFUSED"); };

function historicalContext(c, roles) {
  if (c !== globalThis[testContextSymbol] || !Object.isFrozen(c) || !roles.includes(c.role)
    || c.mode !== "OFFLINE_QUALIFICATION" || c.operationalAuthorization !== false || c.counted !== false
    || c.authorizedStarts !== 0 || c.anchor?.k2ObservedFullRegistration !== true
    || c.anchor.k2TestScenario !== "SCOPED_REPORT" || c.anchor.k2RetainedTestProfile !== C339_RETAINED_TEST_SCENARIO)
    retainedRefusal();
  const calendar = verifyC339RetainedTestCalendar(c.data.descriptor.retainedK2Calendar, c.data.descriptor.fixtureAt);
  return { calendar, root: c339RetainedWitnessRoot(c.root, c.anchor.stateRoot) };
}

function historicalBytes(root, relative) {
  const file = path.join(root, relative);
  if (path.resolve(file) !== file || !file.startsWith(root + path.sep) || fs.realpathSync(file) !== file) retainedRefusal();
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const before = fs.fstatSync(fd, { bigint: true });
    if (!before.isFile() || before.uid !== BigInt(process.getuid()) || before.nlink !== 1n
      || (before.mode & 0o077n) !== 0n || before.size < 1n || before.size > 4n * 1024n * 1024n) retainedRefusal();
    const content = fs.readFileSync(fd), after = fs.fstatSync(fd, { bigint: true }), linked = fs.lstatSync(file, { bigint: true });
    for (const name of ["dev", "ino", "size", "mode", "uid", "nlink", "ctimeNs", "mtimeNs"])
      if (before[name] !== after[name] || before[name] !== linked[name]) retainedRefusal();
    if (BigInt(content.length) !== before.size) retainedRefusal();
    return content;
  } finally { fs.closeSync(fd); }
}

function witnessManifests(c, root) {
  return Object.fromEntries(WITNESS_NAMES.map(name => {
    const directory = path.join(root, name);
    const info = fs.lstatSync(directory);
    if (!info.isDirectory() || info.isSymbolicLink() || info.uid !== process.getuid()
      || fs.realpathSync(directory) !== directory || (info.mode & 0o077) !== 0) retainedRefusal();
    const bytes = historicalBytes(root, name + "-files.json"), manifest = JSON.parse(bytes);
    if (manifest.schemaVersion !== 1 || manifest.type !== "ORIGINAL_HISTORICAL_WITNESS_NAMESPACE_DATA"
      || manifest.stateRoot !== c.anchor.stateRoot || manifest.executionAuthority !== false || manifest.counted !== false
      || !Array.isArray(manifest.files) || manifest.files.length < 1 || manifest.files.length > 20000) retainedRefusal();
    return [name, { witnessSnapshotRoot: directory, files: manifest.files, manifestSha256: digest(bytes) }];
  }));
}

function firstEvidence(root) {
  return Object.fromEntries(FIRST_EVIDENCE.map(name => [name, digest(historicalBytes(root, name))]));
}

/** Seal the already completed first TEST occurrence after an actual cold, GET-only readback. */
export function makeC339RetainedFirstOccurrenceEvidence(c, recovered) {
  const { calendar, root } = historicalContext(c, ["scoped-status"]);
  const cold = historicalBytes(c.root, "c339-k2-TEST-scoped-worker-recovered.json");
  const status = JSON.parse(cold);
  if (status.type !== "C339_K2_SCOPED_COLD_GET_RECOVERY_TEST_ONLY" || status.status !== "COMPLETED"
    || status.contextDigest !== c.contextDigest || status.sourceCommit !== c.tuple.implementation.commit
    || status.recoveryPid !== process.pid || status.claimPid === process.pid
    || status.occurrence !== "daily:" + calendar.firstCivilDate || status.reads !== 1 || status.postAttempts !== 0
    || status.dispatched !== 0 || status.counted !== false || status.executionAuthority !== false
    || status.reportSha256 !== recovered?.reportSha256 || status.attemptId !== recovered?.attemptId
    || status.unchangedLedgerAndDatabases !== true) retainedRefusal();
  const manifests = witnessManifests(c, root), evidence = firstEvidence(c.root);
  const saved = JSON.parse(historicalBytes(c.root, "c339-k2-TEST-scoped-worker-pending.json"));
  if (saved.reportSha256 !== status.reportSha256 || status.pendingSha256 !== evidence["c339-k2-TEST-scoped-worker-pending.json"])
    retainedRefusal();
  const ledger = historicalBytes(c.root, "shared-acquisition-ledger.jsonl");
  if (digest(ledger) !== saved.ledgerSha256) retainedRefusal();
  return Object.freeze({
    type: "C339_RETAINED_FIRST_OCCURRENCE_EVIDENCE_TEST_ONLY", contextDigest: c.contextDigest,
    sourceCommit: c.tuple.implementation.commit, firstCivilDate: calendar.firstCivilDate, nextCivilDate: calendar.nextCivilDate,
    ledgerSha256: saved.ledgerSha256, reportSha256: saved.reportSha256, workerDatabase: saved.databaseReference,
    workerDatabaseSha256: saved.workerDatabaseSha256, nativeDatabaseSha256: saved.nativeDatabaseSha256,
    manifests: Object.fromEntries(Object.entries(manifests).map(([name, item]) => [name, item.manifestSha256])),
    evidence, executionAuthority: false, counted: false,
  });
}
