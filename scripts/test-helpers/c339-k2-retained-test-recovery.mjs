// Calendar and witness paths for the sealed C339 two-date TEST profile.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { canonicalCatalogJson } from "../../shared/catalogEnvelopeSignature.js";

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
  if (!c || c !== globalThis[testContextSymbol] || !Object.isFrozen(c) || !roles.includes(c.role)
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
    selectorPointerSha256: digest(historicalBytes(c.root, "protected-selector/current.json")),
    manifests: Object.fromEntries(Object.entries(manifests).map(([name, item]) => [name, item.manifestSha256])),
    evidence, executionAuthority: false, counted: false,
  });
}

const histories = new WeakMap();
const isLowerHex = value => typeof value === "string" && /^[a-f0-9]{64}$/u.test(value);

/** Only the signed predecessor hashes vary across the two historical chains. */
export async function c339RetainedPairCommonMatches(admission, execution, admissionCommon, executionCommon) {
  const c = globalThis[testContextSymbol];
  const { calendar } = historicalContext(c, ["native-driver", "scoped-wrapper", "scoped-run", "scoped-status"]);
  if (c.retainedPhase !== "SECOND" || local(Date.now()).date !== calendar.nextCivilDate) retainedRefusal();
  if (admission.authorityEpoch === 1 && execution.authorityEpoch === 1)
    return canonicalCatalogJson(admissionCommon) === canonicalCatalogJson(executionCommon);
  if (admission.authorityEpoch !== 2 || execution.authorityEpoch !== 2) retainedRefusal();
  const seal = JSON.parse(historicalBytes(c.root, "c339-retained-first-occurrence.json"));
  if (seal.type !== "C339_RETAINED_FIRST_OCCURRENCE_EVIDENCE_TEST_ONLY" || seal.contextDigest !== c.contextDigest
    || seal.sourceCommit !== c.tuple.implementation.commit || seal.firstCivilDate !== calendar.firstCivilDate
    || seal.nextCivilDate !== calendar.nextCivilDate || seal.executionAuthority !== false || seal.counted !== false)
    retainedRefusal();
  const predecessors = ["admission", "execution"].map(lane => {
    const name = "scoped-" + lane + ".json", bytes = historicalBytes(c.root, name);
    if (digest(bytes) !== seal.evidence[name]) retainedRefusal();
    return JSON.parse(bytes);
  });
  const { a6UnsignedAuthorityHash } = await import("../../shared/a6AuthorityRevocation.js");
  const predecessorHashes = await Promise.all(predecessors.map(value => a6UnsignedAuthorityHash(value)));
  if (predecessorHashes[0] === predecessorHashes[1]) retainedRefusal();
  const projected = [admission, execution].map((current, index) => {
    const prior = predecessors[index], common = index === 0 ? admissionCommon : executionCommon;
    const { supersedes, ...rest } = common;
    if (prior.authorityEpoch !== 1 || prior.mode !== current.mode || prior.stateRoot !== current.stateRoot
      || prior.lifecycleId !== current.lifecycleId || prior.scope !== current.scope || prior.policyHash !== current.policyHash
      || JSON.stringify(prior.allocation) !== JSON.stringify(current.allocation)
      || !supersedes || Object.keys(supersedes).sort().join() !== "authorityEpoch,authorityId,unsignedAuthorityHash"
      || supersedes.authorityEpoch !== 1 || supersedes.authorityId !== prior.authorityId
      || supersedes.unsignedAuthorityHash !== predecessorHashes[index]) retainedRefusal();
    return { ...rest, supersedes: { authorityEpoch: supersedes.authorityEpoch, authorityId: supersedes.authorityId } };
  });
  return canonicalCatalogJson(projected[0]) === canonicalCatalogJson(projected[1]);
}

function readFirstSeal(c, root, calendar) {
  const bytes = historicalBytes(c.root, "c339-retained-first-occurrence.json");
  const seal = JSON.parse(bytes);
  if (seal.type !== "C339_RETAINED_FIRST_OCCURRENCE_EVIDENCE_TEST_ONLY" || seal.contextDigest !== c.contextDigest
    || seal.sourceCommit !== c.tuple.implementation.commit || seal.firstCivilDate !== calendar.firstCivilDate
    || seal.nextCivilDate !== calendar.nextCivilDate || seal.executionAuthority !== false || seal.counted !== false
    || ![seal.ledgerSha256, seal.reportSha256, seal.workerDatabaseSha256, seal.nativeDatabaseSha256].every(isLowerHex))
    retainedRefusal();
  const evidence = firstEvidence(c.root), manifests = witnessManifests(c, root);
  if (JSON.stringify(evidence) !== JSON.stringify(seal.evidence)
    || JSON.stringify(Object.fromEntries(Object.entries(manifests).map(([name, item]) => [name, item.manifestSha256]))) !== JSON.stringify(seal.manifests))
    retainedRefusal();
  const ledger = historicalBytes(c.root, "shared-acquisition-ledger.jsonl");
  if (digest(ledger) !== seal.ledgerSha256 || ledger.toString("utf8").trimEnd().split("\n").length !== 890) retainedRefusal();
  const database = path.join(c.anchor.stateRoot, "catalog-control.sqlite");
  if (digest(historicalBytes(c.root, path.relative(c.root, database))) !== seal.nativeDatabaseSha256) retainedRefusal();
  const workerFile = path.join(c.root, "scoped-worker-test.sqlite");
  if (seal.workerDatabase?.file !== workerFile || digest(historicalBytes(c.root, "scoped-worker-test.sqlite")) !== seal.workerDatabaseSha256)
    retainedRefusal();
  const identity = fs.lstatSync(workerFile);
  if (["dev", "ino", "uid"].some(field => identity[field] !== seal.workerDatabase.identity?.[field])) retainedRefusal();
  const read = name => JSON.parse(historicalBytes(c.root, name));
  const cold = read("c339-k2-TEST-scoped-worker-recovered.json"), pending = read("c339-k2-TEST-scoped-worker-pending.json");
  if (cold.reportSha256 !== seal.reportSha256 || pending.reportSha256 !== seal.reportSha256 || cold.status !== "COMPLETED"
    || cold.occurrence !== "daily:" + calendar.firstCivilDate || cold.attemptId !== pending.attemptId
    || cold.reads !== 1 || cold.postAttempts !== 0 || cold.dispatched !== 0 || cold.unchangedLedgerAndDatabases !== true
    || cold.pendingSha256 !== evidence["c339-k2-TEST-scoped-worker-pending.json"]
    || !Number.isFinite(Date.parse(cold.recoveredAt)) || local(Date.parse(cold.recoveredAt)).date !== calendar.firstCivilDate)
    retainedRefusal();
  return { seal, sealSha256: digest(bytes), manifests, ledger, cold, pending, read };
}

/** A passive prior report identity for the fixed children, after their ledger has advanced. */
export function readC339RetainedHistoricalReportBinding(c) {
  const { calendar } = historicalContext(c, ["native-driver", "scoped-wrapper", "scoped-run", "scoped-status"]);
  if (c.retainedPhase !== "SECOND" || local(Date.now()).date !== calendar.nextCivilDate) retainedRefusal();
  const seal = JSON.parse(historicalBytes(c.root, "c339-retained-first-occurrence.json"));
  const pendingName = "c339-k2-TEST-scoped-worker-pending.json", coldName = "c339-k2-TEST-scoped-worker-recovered.json";
  const pendingBytes = historicalBytes(c.root, pendingName), coldBytes = historicalBytes(c.root, coldName);
  const pending = JSON.parse(pendingBytes), cold = JSON.parse(coldBytes);
  if (seal.type !== "C339_RETAINED_FIRST_OCCURRENCE_EVIDENCE_TEST_ONLY" || seal.contextDigest !== c.contextDigest
    || seal.sourceCommit !== c.tuple.implementation.commit || seal.firstCivilDate !== calendar.firstCivilDate
    || seal.nextCivilDate !== calendar.nextCivilDate || seal.executionAuthority !== false || seal.counted !== false
    || digest(pendingBytes) !== seal.evidence[pendingName] || digest(coldBytes) !== seal.evidence[coldName]
    || pending.contextDigest !== seal.contextDigest || pending.sourceCommit !== seal.sourceCommit
    || pending.occurrence !== "daily:" + calendar.firstCivilDate || pending.assignmentIdentity !== cold.assignmentIdentity
    || pending.reportSha256 !== seal.reportSha256 || cold.reportSha256 !== seal.reportSha256
    || cold.pendingSha256 !== digest(pendingBytes) || cold.status !== "COMPLETED" || cold.reads !== 1
    || cold.postAttempts !== 0 || cold.dispatched !== 0 || local(Date.parse(cold.recoveredAt)).date !== calendar.firstCivilDate)
    retainedRefusal();
  for (const name of ["scoped-admission.json", "scoped-execution.json", "scoped-policy.json"]) {
    if (digest(historicalBytes(c.root, name)) !== seal.evidence[name]) retainedRefusal();
  }
  return { pending, at: cold.recoveredAt };
}

/** Rebuild the older private prediction from the retained, originally observed witnesses. No claim or writer is returned. */
export async function reconstructC339RetainedHistoricalPrediction(c) {
  const { calendar, root } = historicalContext(c, ["native-driver"]);
  if (c.retainedPhase !== "SECOND" || histories.has(c)
    || local(Date.now()).date !== calendar.nextCivilDate) retainedRefusal();
  const historical = readFirstSeal(c, root, calendar);
  const { manifests, read, pending } = historical;
  const full = read("original-full-TEST-comparison-inputs.json");
  const pause = read("c339-k2-TEST-scoped-pause.json"), terminal = read("c339-k2-TEST-scoped-terminal.json");
  const pauseState = read("c339-k2-TEST-scoped-pause-state.json"), finalState = read("c339-k2-TEST-scoped-terminal-state.json");
  const handoff = read("c339-k2-TEST-scoped-handoff.json");
  const request = read("original-full-TEST-registration-request.json"), execution = read("original-full-TEST-registration-execution.json");
  const registrationFrame = read("original-full-TEST-registration-frame.json");
  const originalFullBoundary = read("original-full-TEST-completion-prefix.json");
  const requestDigest = historical.seal.evidence["original-full-TEST-registration-request.json"];
  const compareInput = full.comparisonInput;
  const sortedFiles = rows => JSON.stringify([...rows].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
  if (full.counted !== false || full.executionAuthority !== false
    || sortedFiles(compareInput.filesBefore) !== sortedFiles(manifests["before-full"].files)
    || handoff.civilDate !== calendar.firstCivilDate || handoff.contextDigest !== c.contextDigest
    || handoff.canonicalClaimSha256 !== request.claimSha256 || handoff.canonicalClaimSha256 !== originalFullBoundary.canonicalClaimSha256
    || handoff.registrationFrameSha256 !== historical.seal.evidence["original-full-TEST-registration-frame.json"]
    || request.releaseBundleHash !== handoff.releaseBundleHash || request.runtimeRootHash !== c.anchor.runtimeRootHash
    || execution.status !== 0 || execution.signal !== null || execution.requestSha256 !== requestDigest
    || registrationFrame.requestSha256 !== requestDigest || registrationFrame.nonce !== request.nonce
    || registrationFrame.parentPid !== request.parentPid || registrationFrame.closed !== true
    || pause.nonce !== handoff.nonce || terminal.nonce !== handoff.nonce || terminal.diagnosticError !== null
    || terminal.retentionAcknowledgments !== 1 || terminal.ledgerClosed !== true || terminal.released !== true
    || pause.attemptId !== pending.attemptId || terminal.attempt?.attemptId !== pending.attemptId
    || pause.canonicalClaimSha256 !== handoff.canonicalClaimSha256 || terminal.canonicalClaimSha256 !== handoff.canonicalClaimSha256)
    retainedRefusal();
  // The sealed retained preload loads this entire native model graph once, under its canonical URLs.
  const firstFull = await import("../freshness-k1-full-prediction-connection.mjs");
  const registrar = await import("../freshness-k1-full-native-views.mjs");
  const scoped = await import("../freshness-k1-scoped-native-reference.mjs");
  const witness = await import("../freshness-k1-scoped-witness-inputs.mjs");
  const fullComparison = await firstFull.assertOriginalFullPredictionConnection(compareInput);
  const beforeRegistration = manifests["before-registration"];
  const reg = await registrar.prepareOriginalHistoricalRegistrationReference({
    comparison: fullComparison, directory: request.releaseDirectory, beforeFiles: beforeRegistration.files,
    witnessSnapshotRoot: beforeRegistration.witnessSnapshotRoot,
  });
  let ticket;
  try {
    const registration = await registrar.deriveOriginalFullRegistrationReference({ ticket: reg, clocks: registrationFrame.clocks });
    if (registration.summary.recordDenominator !== 341
      || registration.summary.registrationReceiptCanonicalHash !== handoff.registrationReceiptHash) retainedRefusal();
    const beforeScoped = manifests["before-scoped"];
    ticket = scoped.prepareOriginalHistoricalScopedNativeReference({ registration, beforeFiles: beforeScoped.files,
      witnessSnapshotRoot: beforeScoped.witnessSnapshotRoot });
    const witnesses = await witness.verifyOriginalScopedObservedWitnesses({ registration, frame: pause });
    const prefix = await scoped.deriveOriginalScopedPreRetentionReference({ frame: pause, ticket, witnesses });
    scoped.compareOriginalScopedPreRetentionReference(prefix, pauseState.logical);
    scoped.compareOriginalScopedPreRetentionFiles({ prefix, files: pauseState.files });
    const expectation = scoped.deriveOriginalScopedPublishedReference({ prefix, frame: terminal, retentionInventory: pauseState.files });
    const comparison = scoped.compareOriginalScopedPublishedReference({ reference: expectation, sql: finalState.logical, files: finalState.files });
    const { inspectPilotReadonlyLogicalState } = await import("../freshness-pilot-readonly-snapshot.mjs");
    const current = await inspectPilotReadonlyLogicalState(c.anchor.stateRoot);
    if (comparison.comparedTables !== 23 || JSON.stringify(current.logicalState) !== JSON.stringify(expectation.expectedSql))
      retainedRefusal();
    const fresh = readFirstSeal(c, root, calendar);
    if (fresh.sealSha256 !== historical.sealSha256 || !fresh.ledger.equals(historical.ledger)) retainedRefusal();
    const handle = Object.freeze({});
    histories.set(c, { handle, comparison, historical, calendar });
    return handle;
  } finally {
    if (ticket) scoped.discardOriginalScopedNativeReference(ticket);
    registrar.discardOriginalFullRegistrationReference(reg);
  }
}

export function readC339RetainedHistoricalPrediction(c, handle) {
  const { calendar } = historicalContext(c, ["native-driver"]);
  const saved = histories.get(c);
  if (!saved || handle !== saved.handle || c.retainedPhase !== "SECOND" || local(Date.now()).date !== calendar.nextCivilDate)
    retainedRefusal();
  return Object.freeze({ comparison: saved.comparison,
    pending: Object.freeze(structuredClone(saved.historical.pending)), cold: Object.freeze(structuredClone(saved.historical.cold)),
    firstEvidenceSha256: saved.historical.sealSha256, ledgerSha256: saved.historical.seal.ledgerSha256,
    selectorPointerSha256: saved.historical.seal.selectorPointerSha256,
    firstCivilDate: calendar.firstCivilDate, nextCivilDate: calendar.nextCivilDate, executionAuthority: false, counted: false });
}


/** Prove the previous report again after the next-date process attaches to the retained TEST fixture. */
export async function verifyC339RetainedPreviousWorkerReport(c, handle) {
  const previous = readC339RetainedHistoricalPrediction(c, handle), saved = histories.get(c);
  if (saved.workerStatusAttempted) retainedRefusal();
  saved.workerStatusAttempted = true;
  const { pending } = previous;
  const { reconstructC339ScopedStatusReadAssociation } = await import("./scoped-qualification-bootstrap.mjs");
  const { inventoryBinding, manifest: pilot, admission } =
    await reconstructC339ScopedStatusReadAssociation(c, pending, handle);
  const { createScopedWorkerPipeline } = await import("./scoped-worker-pipeline.mjs");
  const { scopedOccurrenceStatus } = await import("../freshness-scoped-occurrence.mjs");
  const worker = createScopedWorkerPipeline({ context: { occurrence: pending.occurrence, owner: pending.owner,
    selectionHash: inventoryBinding.selectionHash, cohortHash: inventoryBinding.cohortHash },
  authority: admission, pilot, inventoryBinding, databaseRoot: c.root, resumeDatabase: pending.databaseReference, readOnlyStatus: true });
  try {
    const rows = scopedOccurrenceStatus(path.join(c.root, "maintenance")).rows;
    const prior = rows[0];
    if (rows.length !== 1 || prior.id !== pending.occurrence || prior.status !== "COMPLETED"
      || prior.report.digest !== pending.reportSha256 || prior.assignmentIdentity !== pending.assignmentIdentity
      || prior.report.accepted !== true || prior.executionEvidence.attemptId !== pending.attemptId) retainedRefusal();
    const response = await worker.status({ occurrence: pending.occurrence, assignmentIdentity: pending.assignmentIdentity });
    const content = response.report?.payload_json;
    if (response.report?.status !== "COMPLETED" || typeof content !== "string" || digest(content) !== pending.reportSha256
      || JSON.parse(content).denominator !== 341 || worker.snapshot().reports.length !== 1
      || digest(historicalBytes(c.root, "scoped-worker-test.sqlite")) !== pending.workerDatabaseSha256) retainedRefusal();
    saved.workerStatusVerified = true;
    return Object.freeze({ occurrence: pending.occurrence, reportSha256: pending.reportSha256,
      status: "COMPLETED", reads: 1, posts: 0, counted: false, executionAuthority: false });
  } finally { worker.close(); }
}

export function requireC339RetainedStatusBeforeEpochChange(c, handle) {
  const previous = readC339RetainedHistoricalPrediction(c, handle), saved = histories.get(c);
  if (!saved.workerStatusVerified || saved.epochSwitchAttempted) retainedRefusal();
  const { root, calendar } = historicalContext(c, ["native-driver"]);
  const fresh = readFirstSeal(c, root, calendar);
  if (fresh.sealSha256 !== previous.firstEvidenceSha256) retainedRefusal();
  saved.epochSwitchAttempted = true;
  return previous;
}


/** Fixed local paths for ephemeral, one-use second-date launch artifacts. */
export function c339RetainedPhaseRoot(c) {
  if (c.retainedPhase === undefined) return c.root;
  if (c.retainedPhase !== "SECOND" || c.anchor?.k2RetainedTestProfile !== C339_RETAINED_TEST_SCENARIO
    || c.anchor.k2ObservedFullRegistration !== true || c.anchor.k2TestScenario !== "SCOPED_REPORT"
    || c.mode !== "OFFLINE_QUALIFICATION" || c.operationalAuthorization !== false || c.authorizedStarts !== 0 || c.counted !== false)
    retainedRefusal();
  verifyC339RetainedTestCalendar(c.data.descriptor.retainedK2Calendar, c.data.descriptor.fixtureAt);
  return path.join(c.root, "c339-retained-second-date");
}

/** Keep the distinct successor execution authority beside the exact shared TEST ledger. */
export function c339ScopedExecutionPath(c) {
  c339RetainedPhaseRoot(c);
  return path.join(c.root, c.retainedPhase === "SECOND" ? "scoped-execution-epoch-2.json" : "scoped-execution.json");
}

/** Called by the sealed preload after kernel, exact role, checkout and context validation. */
export function installC339RetainedTestClock(c) {
  const root = c339RetainedPhaseRoot(c);
  if (c.retainedPhase !== "SECOND" || process.env.CC_CURRENT884_RETAINED_PHASE !== "SECOND" || root === c.root)
    retainedRefusal();
  const info = fs.lstatSync(root);
  if (!info.isDirectory() || info.isSymbolicLink() || info.uid !== process.getuid() || fs.realpathSync(root) !== root
    || (info.mode & 0o777) !== 0o700) retainedRefusal();
  const calendar = verifyC339RetainedTestCalendar(c.data.descriptor.retainedK2Calendar, c.data.descriptor.fixtureAt);
  const seal = JSON.parse(historicalBytes(c.root, "c339-retained-first-occurrence.json"));
  if (seal.type !== "C339_RETAINED_FIRST_OCCURRENCE_EVIDENCE_TEST_ONLY" || seal.contextDigest !== c.contextDigest
    || seal.sourceCommit !== c.tuple.implementation.commit || seal.firstCivilDate !== calendar.firstCivilDate
    || seal.nextCivilDate !== calendar.nextCivilDate || seal.executionAuthority !== false || seal.counted !== false)
    retainedRefusal();
  const RealDate = Date, wall = RealDate.now(), shifted = wall + calendar.offsetMs;
  if (wall < Date.parse(calendar.fixtureAt) || shifted >= Date.parse(calendar.expiresAt)
    || local(wall).date !== calendar.firstCivilDate || local(shifted).date !== calendar.nextCivilDate)
    retainedRefusal();
  const clock = class C339SealedRetainedTestDate extends RealDate {
    constructor(...args) { super(...(args.length ? args : [RealDate.now() + calendar.offsetMs])); }
    static now() { return RealDate.now() + calendar.offsetMs; }
  };
  if (RealDate.name !== "Date") retainedRefusal();
  Object.defineProperty(globalThis, "Date", { value: clock, configurable: false, writable: false });
}
