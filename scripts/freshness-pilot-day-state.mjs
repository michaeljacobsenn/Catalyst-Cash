// Durable composed-day evidence. Existing acquisition/signing/registration executors keep authority.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { types } from "node:util";
import { civilDateOf, renewalInternals, RENEWAL_JOURNAL_DIRECTORY, readAnchorRenewalConfiguration, inspectC339K2TestDelegation } from "./freshness-pilot-anchor-renewal.mjs";
import { canonicalCatalogJson } from "../shared/catalogEnvelopeSignature.js";
import { assertObservedFiniteJournalContinuation, projectProtectedPreclaimChallengeContext, collectProductionK1DayPreparation, collectProductionK1ExternalPreparation, collectProductionK1RegisteredAssociation, inspectProtectedPreclaimObservationOrigin, waitForWorkerAdoptionReplacement, workerSuccessorMatches } from "./freshness-pilot-protected-context.mjs";
import { K1_TOUCHID_KEY_ID, validateK1PresenceChallenge, inspectK1PresenceSignature, inspectK1KeylessApprovalTransportForTest, dispatchProductionK1Presence } from "./freshness-k1-presence.mjs";
import { assertAnchorCaptureMetered, assertOriginalPilotAnchorReceipt } from "./freshness-pilot-anchor-build.mjs";
import { A6_PILOT_SCOPES, a6PilotScopeCampaign } from "../shared/a6PilotScopes.js";
import { inspectPilotReadonlyLogicalState } from "./freshness-pilot-readonly-snapshot.mjs";
import { assertK1OriginalFailedStartupFiles } from "./freshness-k1-startup-files.mjs";
import { inspectPilotReadonlyRetentionBoundary } from "./freshness-pilot-readonly-snapshot.mjs";
import { assertK1OriginalFiniteFullStartSuffix, assertK1OriginalFiniteStart, assertK1OriginalFullStartSuffix } from "./freshness-k1-full-starts.mjs";
import { inspectOriginalFullInputTrace, inspectOriginalFullHttpsInputTrace, inspectOriginalScopedHttpsInputTrace, copyOriginalFullInputData, assertOriginalFullJournalSources } from "./freshness-k1-original-full-input-contract.mjs";
import { loadVerifiedEnvironmentModule } from "./freshness-pilot-environment-loader.mjs";
import { copyOriginalScopedCumulativeReceipt } from "./freshness-k1-full-artifact-bytes.mjs";
import { a6UnsignedAuthorityHash } from "../shared/a6AuthorityRevocation.js";
import { countedInventoryMatches } from "./freshness-counted-inventory.mjs";
import { evaluateCountedCycle } from "./freshness-cycle-acceptance.mjs";
import { CYCLE_STEPS } from "./freshness-daily-cycle.mjs";
import { prepareOriginalFullRegistrationReference,deriveOriginalFullRegistrationReference,assertOriginalFullRegistrationReference,discardOriginalFullRegistrationReference } from "./freshness-k1-full-native-views.mjs";
import { predictK1TestRecordReservation, predictK1ProductionRecordReservation, predictK1TestSigningJournalAppend, predictK1ProductionSigningJournalAppend, predictK1TestSignedReleaseWrite, assertK1TestSigningFiles, predictK2TestRecordReservation, predictK2TestSigningJournalAppend, predictK2RetainedTestSigningJournalAppend } from "./freshness-k1-signing-files.mjs";
import {predictK1RetainedProductionSigningJournalAppend} from "./freshness-k1-signing-files.mjs";
import { readRecordSigningReservationWriterReceipt } from "./freshness-record-signing-reservation.mjs";
import { readOriginalSigningJournalWriterReceipt, readOriginalObservedRenewalOutcome } from "./freshness-pilot-anchor-renewal.mjs";
import { assertK1TestSignedBridgeSeal } from "./freshness-k1-signed-bridge.mjs";
import { readPilotScopedRecordReleaseProducerSeal, readPilotScopedRecordReleaseWriterReceipt } from "./freshness-pilot-record-release.mjs";

const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const json = value => JSON.stringify(value, null, 2) + "\n";
const fail = code => { throw Object.assign(new Error("pilot day state: " + code), { code }); };
const plain = value => value !== null && typeof value === "object" && !Array.isArray(value);
const alive = pid => {
  if (!Number.isSafeInteger(pid) || pid < 1) return false;
  try { process.kill(pid, 0); return true; } catch (error) { return error.code === "EPERM"; }
};
function directory(file, optional = false) {
  let stat;
  try { stat = fs.lstatSync(file); } catch (error) {
    if (optional && error.code === "ENOENT") return false;
    fail("DAY_DIRECTORY_UNREADABLE");
  }
  if (!stat.isDirectory() || stat.isSymbolicLink() || stat.uid !== process.getuid()
    || (stat.mode & 0o077) !== 0 || fs.realpathSync(file) !== file) fail("DAY_DIRECTORY_UNSAFE");
  return true;
}
function read(file) {
  let fd;
  try { fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW); }
  catch (error) { if (error.code === "ENOENT") return null; fail("DAY_EVIDENCE_UNREADABLE"); }
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.uid !== process.getuid() || stat.nlink !== 1 || (stat.mode & 0o077) !== 0
      || stat.size < 2 || stat.size > 4 * 1024 * 1024) fail("DAY_EVIDENCE_UNSAFE");
    const bytes = fs.readFileSync(fd), after = fs.fstatSync(fd);
    if (stat.dev !== after.dev || stat.ino !== after.ino || stat.size !== after.size
      || stat.mtimeMs !== after.mtimeMs || stat.nlink !== after.nlink || stat.mode !== after.mode)
      fail("DAY_EVIDENCE_CHANGED");
    let value;
    try { value = JSON.parse(bytes); } catch { fail("DAY_EVIDENCE_INVALID"); }
    if (!plain(value)) fail("DAY_EVIDENCE_INVALID");
    return { value, sha256: hash(bytes) };
  } finally { fs.closeSync(fd); }
}
function create(file, value) {
  const bytes = json(value);
  if (Buffer.byteLength(bytes) > 4 * 1024 * 1024) fail("DAY_EVIDENCE_TOO_LARGE");
  const fd = fs.openSync(file, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, 0o600);
  try {
    const buffer = Buffer.from(bytes);
    for (let offset = 0; offset < buffer.length;) {
      const count = fs.writeSync(fd, buffer, offset, buffer.length - offset);
      if (!Number.isSafeInteger(count) || count < 1) fail("DAY_WRITE_FAILED");
      offset += count;
    }
    fs.fsyncSync(fd);
  } finally { fs.closeSync(fd); }
  syncDirectory(path.dirname(file));
}
function syncDirectory(folder) {
  const fd = fs.openSync(folder, fs.constants.O_RDONLY);
  try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}
function locations(config, when) {
  if (!plain(config) || typeof config.stateRoot !== "string" || !path.isAbsolute(config.stateRoot)
    || path.resolve(config.stateRoot) !== config.stateRoot || !/^[a-f0-9]{64}$/.test(config.configSha256 ?? "")
    || !/^[a-f0-9]{40}$/.test(config.appSnapshotCommit ?? "")
    || !Number.isSafeInteger(config.ownerEpoch) || config.ownerEpoch < 1
    || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(config.ownerPrincipalId ?? "")) fail("DAY_CONFIG_INVALID");
  directory(config.stateRoot);
  const civilDate = civilDateOf(when);
  const journal = path.join(config.stateRoot, RENEWAL_JOURNAL_DIRECTORY);
  const cycles = path.join(journal, "cycle-days");
  const anchors = path.join(journal, "anchor-days");
  const prefix = path.join(cycles, civilDate);
  return { civilDate, journal, cycles, anchors, claim: prefix + ".claim.json", outcome: prefix + ".outcome.json",
    presenceAttempt: prefix + ".k1-attempt.json", presenceNonces: path.join(journal, "k1-nonces"),
    progress: index => prefix + ".step-" + (index + 1) + "-" + CYCLE_STEPS[index] + ".json" };
}
function binding(value, config, civilDate) {
  return value.schemaVersion === 1 && value.civilDate === civilDate && value.configSha256 === config.configSha256
    && value.appSnapshotCommit === config.appSnapshotCommit && value.ownerPrincipalId === config.ownerPrincipalId
    && value.ownerEpoch === config.ownerEpoch;
}
const decision = (state, action, paths, evidence = {}) => Object.freeze({
  schemaVersion: 1, type: "pilot-day-state", civilDate: paths.civilDate, state,
  newDayAllowed: state === "NEW", action, ...evidence,
});



const k1Challenges = new WeakMap();
const productionContexts = new WeakMap(), productionPresenceDispatches = new WeakMap();
function assertK1OwnedConfig(config) {
  const production = productionContexts.get(config);
  if (!production) return assertPilotTestDayConfinement(config, {});
  const current = readAnchorRenewalConfiguration(production.root);
  if (current.configSha256 !== config.configSha256 || config.activation !== "ACTIVE"
    || config.signingPath !== "K1_SUPERVISED" || ownerKeys.some(key => current[key] !== config[key]))
    fail("DAY_K1_PRODUCTION_CONFIGURATION_CHANGED");
  locations(config, new Date());
  return config;
}
const k1Fields = ["stageDigest", "manifestDigest", "tupleDigest", "authorityDigest", "floorDigest",
  "sourceWindowDigest", "implementationCommit", "protectedContextDigest"];
function k1Data(value, fields) {
  if (!plain(value) || types.isProxy(value) || Object.getPrototypeOf(value) !== Object.prototype) fail("DAY_K1_DATA_REQUIRED");
  const descriptors = Object.getOwnPropertyDescriptors(value);
  if (Reflect.ownKeys(descriptors).length !== fields.length || !fields.every(key =>
    descriptors[key]?.enumerable && Object.hasOwn(descriptors[key], "value"))) fail("DAY_K1_DATA_REQUIRED");
  return Object.freeze(Object.fromEntries(fields.map(key => [key, descriptors[key].value])));
}
function k1Identity(config) {
  return [config.stateRoot, config.ledgerPath].map(file => {
    const stat = fs.lstatSync(file);
    return [file, stat.dev, stat.ino, stat.uid, stat.mode];
  });
}
function k1Ledger(config) {
  assertK1OwnedConfig(config);
  const named = fs.lstatSync(config.ledgerPath);
  const fd = fs.openSync(config.ledgerPath, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const before = fs.fstatSync(fd);
    if (!before.isFile() || before.uid !== process.getuid() || (before.mode & 0o077) !== 0
      || before.nlink !== 1 || before.size > 4 * 1024 * 1024
      || before.ino !== named.ino || before.dev !== named.dev || fs.realpathSync(config.ledgerPath) !== config.ledgerPath)
      fail("DAY_K1_LEDGER_CHANGED");
    const bytes = fs.readFileSync(fd), after = fs.fstatSync(fd), current = fs.lstatSync(config.ledgerPath);
    if ([after, current].some(row => row.ino !== before.ino || row.dev !== before.dev || row.size !== before.size
      || row.mtimeMs !== before.mtimeMs || row.ctimeMs !== before.ctimeMs || row.nlink !== 1 || row.mode !== before.mode))
      fail("DAY_K1_LEDGER_CHANGED");
    return bytes;
  } finally { fs.closeSync(fd); }
}
/** TEST protocol only: declared protected-context projection is not a production authority witness. */
export function preparePilotK1TestChallenge(input) {
  const { config, qualification, context, route } = k1Data(input, ["config", "qualification", "context", "route"]);
  const stable = assertPilotTestDayConfinement(config, qualification), projection = k1Data(context, k1Fields);
  if (stable.signingPath !== "K1_SUPERVISED" || !["DAILY", "STANDALONE_ANCHOR"].includes(route)) fail("DAY_K1_ROUTE");
  for (const field of k1Fields) if (typeof projection[field] !== "string"
    || !(field === "implementationCommit" ? /^[a-f0-9]{40}$/ : /^[a-f0-9]{64}$/).test(projection[field])) fail("DAY_K1_CONTEXT");
  const descriptors = Object.getOwnPropertyDescriptors(config);
  const metering = Object.fromEntries(["expectedSourceCount", "expectedHosts", "maximumStarts"].map(key => {
    const entry = descriptors[key];
    if (!entry?.enumerable || !Object.hasOwn(entry, "value")) fail("DAY_K1_METERING_POLICY");
    return [key, entry.value];
  }));
  if (metering.expectedSourceCount !== 2 || metering.maximumStarts !== 4 || !Array.isArray(metering.expectedHosts)
    || types.isProxy(metering.expectedHosts) || metering.expectedHosts.length !== 2) fail("DAY_K1_METERING_POLICY");
  const hosts = Object.getOwnPropertyDescriptors(metering.expectedHosts);
  if (Reflect.ownKeys(hosts).sort().join() !== "0,1,length" || ![0, 1].every(index =>
    hosts[index]?.enumerable && Object.hasOwn(hosts[index], "value") && typeof hosts[index].value === "string"))
    fail("DAY_K1_METERING_POLICY");
  metering.expectedHosts = Object.freeze([hosts[0].value, hosts[1].value]);
  const ownedContext = Object.freeze({ domain: "K1_CANONICAL_DAY_TEST_ONLY", ...stable, route,
    projection, identity: k1Identity(stable), ledgerPrefixSha256: hash(k1Ledger(stable)), metering });
  const now = new Date();
  const challenge = validateK1PresenceChallenge({ schemaVersion: 2, type: "pilot-k1-presence-challenge",
    purpose: "APPROVE_ONE_TODAY_CYCLE_AND_TWO_ANCHOR_RECORDS", signingPath: stable.signingPath,
    scope: "EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY", civilDate: civilDateOf(now),
    ownerPrincipalId: stable.ownerPrincipalId, ownerEpoch: stable.ownerEpoch, configSha256: stable.configSha256,
    ...Object.fromEntries(k1Fields.filter(key => key !== "protectedContextDigest").map(key => [key, projection[key]])),
    contextDigest: hash(canonicalCatalogJson(ownedContext)), nonce: crypto.randomBytes(32).toString("hex"),
    appSnapshotCommit: stable.appSnapshotCommit, issuedAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + 20 * 60000).toISOString() }, now);
  const challengeHandle = Object.freeze({});
  k1Challenges.set(challengeHandle, { domain: "TEST", config: stable, route, ownedContext, challenge, attempted: false,
    presenceReservationAttempted: false, presenceAttempt: null });
  return Object.freeze({ challengeHandle, challenge, executionAuthority: false, humanPresenceQualified: false, claimAllowed: false });
}


export function k1ManagedInventory(root) {
  const rows = new Map(); let total = 0;
  const fields = stat => ["dev", "ino", "uid", "mode", "nlink", "size", "mtimeNs", "ctimeNs"].map(key => String(stat[key]));
  const walk = file => {
    const stat = fs.lstatSync(file, { bigint: true }), stable = fields(stat);
    if (fs.realpathSync(file) !== file || stat.uid !== BigInt(process.getuid()) || (stat.mode & 0o022n)
      || stat.isSymbolicLink() || !stat.isDirectory() && !stat.isFile() || rows.size >= 20000)
      fail("DAY_K1_MANAGED_STATE_UNSAFE");
    if (stat.isDirectory()) {
      rows.set(file, { kind: "directory", identity: stable });
      for (const name of fs.readdirSync(file).sort()) walk(path.join(file, name));
    } else {
      total += Number(stat.size);
      if (stat.nlink !== 1n || total > 256 * 1024 * 1024) fail("DAY_K1_MANAGED_STATE_TOO_LARGE");
      const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
      try {
        if (json(fields(fs.fstatSync(fd, { bigint: true }))) !== json(stable)) fail("DAY_K1_MANAGED_STATE_CHANGED");
        const bytes = fs.readFileSync(fd);
        if (BigInt(bytes.length) !== stat.size || json(fields(fs.fstatSync(fd, { bigint: true }))) !== json(stable))
          fail("DAY_K1_MANAGED_STATE_CHANGED");
        rows.set(file, { kind: "file", identity: stable, sha256: hash(bytes) });
      } finally { fs.closeSync(fd); }
    }
    if (json(fields(fs.lstatSync(file, { bigint: true }))) !== json(stable)) fail("DAY_K1_MANAGED_STATE_CHANGED");
  };
  walk(root); return rows;
}
const inventoryDigest = rows => hash(canonicalCatalogJson([...rows].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)));
function verifyK1ManagedBaseline(prepared) {
  if (!prepared.observedBaseline) return;
  const baseline = prepared.observedBaseline, now = Date.now();
  if (now < baseline.wall || Math.abs(now - baseline.wall - Number(process.hrtime.bigint() - baseline.monotonic) / 1e6) > 1000)
    fail("DAY_K1_LOGICAL_CONTEXT_CHANGED");
  if (inventoryDigest(k1ManagedInventory(prepared.config.stateRoot)) !== inventoryDigest(prepared.observedBaseline.files))
    fail("DAY_K1_MANAGED_STATE_CHANGED");
}
function advanceK1ManagedBaseline(prepared, addedFiles, touchedDirectories) {
  const baseline = prepared.observedBaseline;
  if (!baseline) return;
  const current = k1ManagedInventory(prepared.config.stateRoot), expected = new Map(baseline.files);
  for (const folder of touchedDirectories) {
    const entry = current.get(folder), prior = expected.get(folder);
    if (entry?.kind !== "directory" || prior && (prior.kind !== "directory"
      || json(prior.identity.slice(0, 4)) !== json(entry.identity.slice(0, 4)))) fail("DAY_K1_MANAGED_STATE_CHANGED");
    expected.set(folder, entry); // Only original operation's parent-directory metadata may change.
  }
  for (const [file, evidence] of addedFiles) {
    const entry = current.get(file);
    if (expected.has(file) || entry?.kind !== "file" || entry.sha256 !== evidence.sha256
      || presenceRead(file).identity !== evidence.identity) fail("DAY_K1_MANAGED_STATE_CHANGED");
    expected.set(file, entry); // Exact original name/value and retained inode, never an unmodeled file.
  }
  if (inventoryDigest(current) !== inventoryDigest(expected)) fail("DAY_K1_MANAGED_STATE_CHANGED");
  baseline.files = expected;
}
async function verifyK1LogicalBaseline(prepared) {
  if (!prepared.observedBaseline) return;
  verifyK1ManagedBaseline(prepared);
  const wall = Date.now(), monotonic = process.hrtime.bigint();
  const observation = await inspectPilotReadonlyLogicalState(prepared.config.stateRoot);
  verifyK1ManagedBaseline(prepared);
  if (observation.logicalStateSha256 !== prepared.observedBaseline.logicalStateSha256
    || Math.abs(Date.now() - wall - Number(process.hrtime.bigint() - monotonic) / 1e6) > 1000)
    fail("DAY_K1_LOGICAL_CONTEXT_CHANGED");
  validateK1PresenceChallenge(prepared.challenge, new Date());
}
/** Confined TEST only. Original challenge/owner, internally captured SQL/files; no production observation is authenticated. */
export async function preparePilotK1ObservedTestChallenge(input) {
  const preparedPublic = preparePilotK1TestChallenge(input), prepared = k1Challenges.get(preparedPublic.challengeHandle);
  if (prepared.route !== "DAILY") fail("DAY_K1_ROUTE");
  prepared.observedBaseline = { files: k1ManagedInventory(prepared.config.stateRoot), logicalStateSha256: null,
    wall: Date.now(), monotonic: process.hrtime.bigint() };
  const wall = Date.now(), monotonic = process.hrtime.bigint();
  const logical = await inspectPilotReadonlyLogicalState(prepared.config.stateRoot);
  verifyK1ManagedBaseline(prepared);
  if (Math.abs(Date.now() - wall - Number(process.hrtime.bigint() - monotonic) / 1e6) > 1000)
    fail("DAY_K1_LOGICAL_CONTEXT_CHANGED");
  prepared.observedBaseline.logicalStateSha256 = logical.logicalStateSha256;
  prepared.observedBaseline.logicalState = logical.logicalState;
  prepared.ownedContext = Object.freeze({ ...prepared.ownedContext, nativeLogicalStateSha256: logical.logicalStateSha256,
    managedFileInventorySha256: inventoryDigest(prepared.observedBaseline.files) });
  prepared.challenge = validateK1PresenceChallenge({ ...prepared.challenge,
    contextDigest: hash(canonicalCatalogJson(prepared.ownedContext)) }, new Date());
  return Object.freeze({ ...preparedPublic, challenge: prepared.challenge });
}


/** Complete genuine observed TEST facts, internally projected into the original challenge and observed baseline. */
export async function preparePilotK1MappedObservedTestChallenge(input) {
  const { qualification, observation } = k1Data(input, ["qualification", "observation"]);
  const projection = projectProtectedPreclaimChallengeContext(observation), config = projection.config;
  assertPilotTestDayConfinement(config, qualification);
  const prepared = await preparePilotK1ObservedTestChallenge({ config, qualification, context: projection.context, route: "DAILY" });
  projectProtectedPreclaimChallengeContext(observation); // Revalidate the original facts after the real logical-snapshot await.
  return prepared;
}

function presenceIdentity(file) {
  const row = fs.lstatSync(file, { bigint: true });
  if (!row.isFile() || row.isSymbolicLink() || row.nlink !== 1n || row.uid !== BigInt(process.getuid())
    || (row.mode & 0o077n) !== 0n || fs.realpathSync(file) !== file) fail("DAY_K1_PRESENCE_UNSAFE");
  return ["dev", "ino", "uid", "mode", "nlink", "size", "mtimeNs", "ctimeNs"].map(key => String(row[key])).join("|");
}
function presenceRead(file) {
  const before = presenceIdentity(file), evidence = read(file);
  if (!evidence || before !== presenceIdentity(file)) fail("DAY_K1_PRESENCE_CHANGED");
  return { ...evidence, identity: before };
}
function assertPresenceAttempt(reserved) {
  for (const [file, expected] of [[reserved.files.presenceAttempt, reserved.intent],
    [reserved.nonceFile, reserved.nonce]]) {
    const current = presenceRead(file);
    if (current.sha256 !== expected.sha256 || current.identity !== expected.identity)
      fail("DAY_K1_PRESENCE_CHANGED");
  }
  return reserved;
}
/** Confined TEST preparation only; no helper is invoked and no execution ownership is returned. */
export function reservePilotK1TestPresenceAttempt(input) {
  const { challengeHandle } = k1Data(input, ["challengeHandle"]), prepared = k1Challenges.get(challengeHandle);
  if (!prepared || prepared.domain !== "TEST") fail("DAY_K1_PRESENCE_CHALLENGE_REQUIRED");
  assertPilotTestDayConfinement(prepared.config, {});
  return reserveK1PresenceAttempt(prepared);
}
function reserveK1PresenceAttempt(prepared) {
  if (prepared.attempted || prepared.presenceReservationAttempted || prepared.route !== "DAILY")
    fail("DAY_K1_PRESENCE_CHALLENGE_REQUIRED");
  assertK1OwnedConfig(prepared.config);
  validateK1PresenceChallenge(prepared.challenge, new Date());
  if (json(k1Identity(prepared.config)) !== json(prepared.ownedContext.identity)
    || hash(k1Ledger(prepared.config)) !== prepared.ownedContext.ledgerPrefixSha256) fail("DAY_K1_CONTEXT_CHANGED");
  verifyK1ManagedBaseline(prepared);
  const files = locations(prepared.config, new Date());
  if (files.civilDate !== prepared.challenge.civilDate || !readPilotDayState(prepared.config).newDayAllowed)
    fail("DAY_ALREADY_OWNED");
  prepareDayDirectories(files);
  prepared.presenceReservationAttempted = true; // Any later partial/ambiguous write permanently consumes this challenge.
  const intent = { schemaVersion: 1, type: prepared.domain === "PRODUCTION" ? "pilot-K1-PRODUCTION-presence-attempt" : "pilot-K1-TEST-presence-attempt", civilDate: files.civilDate,
    configSha256: prepared.config.configSha256, ownerPrincipalId: prepared.config.ownerPrincipalId,
    ownerEpoch: prepared.config.ownerEpoch, route: prepared.route, pid: process.pid,
    challenge: prepared.challenge, reservedAt: new Date().toISOString(),
    executionAuthority: false, humanPresenceQualified: false, helperInvoked: false };
  create(files.presenceAttempt, intent); // Day burn precedes the nonce index and any possible future helper dispatch.
  const stored = presenceRead(files.presenceAttempt);
  if (json(stored.value) !== json(intent)) fail("DAY_K1_PRESENCE_CHANGED");
  if (!directory(files.presenceNonces, true)) {
    try { fs.mkdirSync(files.presenceNonces, { mode: 0o700 }); } catch (error) { if (error.code !== "EEXIST") throw error; }
    syncDirectory(files.journal);
  }
  directory(files.presenceNonces);
  const nonceFile = path.join(files.presenceNonces, prepared.challenge.nonce + ".json");
  create(nonceFile, { schemaVersion: 1, type: prepared.domain === "PRODUCTION" ? "pilot-K1-PRODUCTION-presence-nonce" : "pilot-K1-TEST-presence-nonce", civilDate: files.civilDate,
    nonce: prepared.challenge.nonce, intentSha256: stored.sha256, executionAuthority: false });
  const nonce = presenceRead(nonceFile);
  prepared.presenceAttempt = Object.freeze({ files, intent: stored, nonceFile, nonce });
  assertPresenceAttempt(prepared.presenceAttempt);
  advanceK1ManagedBaseline(prepared, [[files.presenceAttempt, stored], [nonceFile, nonce]],
    [prepared.config.stateRoot, files.journal, files.cycles, files.presenceNonces]);
  return Object.freeze({ type: prepared.domain === "PRODUCTION" ? "pilot-K1-PRODUCTION-presence-reservation" : "pilot-K1-TEST-presence-reservation", intentSha256: stored.sha256,
    nonceConsumed: true, dayConsumed: true, helperInvoked: false, executionAuthority: false, humanPresenceQualified: false });
}

/** One original reserved TEST attempt joins the fixed keyless approval transport; failure permanently consumes its return. */
export async function dispatchPilotK1ReservedKeylessTestApproval(input) {
  const { challengeHandle, providerRoot, signal } = k1Data(input, ["challengeHandle", "providerRoot", "signal"]);
  const prepared = k1Challenges.get(challengeHandle);
  if (!prepared || prepared.attempted || !prepared.presenceReservationAttempted || !prepared.presenceAttempt || prepared.route !== "DAILY")
    fail("DAY_K1_PRESENCE_CHALLENGE_REQUIRED");
  assertPilotTestDayConfinement(prepared.config, {});
  assertPresenceAttempt(prepared.presenceAttempt); verifyK1ManagedBaseline(prepared);
  validateK1PresenceChallenge(prepared.challenge, new Date());
  prepared.attempted = true; // Before launch: no concurrent supplied receipt, second prompt or retry after any failure.
  const requestBytes = canonicalCatalogJson(prepared.challenge);
  const result = await inspectK1KeylessApprovalTransportForTest(providerRoot, requestBytes, signal);
  assertPresenceAttempt(prepared.presenceAttempt); verifyK1ManagedBaseline(prepared);
  validateK1PresenceChallenge(prepared.challenge, new Date());
  return Object.freeze({ ...result, presenceAttemptSha256: prepared.presenceAttempt.intent.sha256,
    nonceConsumed: true, dayConsumed: true, canonicalClaimCreated: false });
}

function readPresenceState(files, config) {
  try { fs.lstatSync(files.presenceAttempt); } catch (error) { if (error.code === "ENOENT") return null; throw error; }
  try {
    const intent = presenceRead(files.presenceAttempt), value = intent.value;
    const production = value.type === "pilot-K1-PRODUCTION-presence-attempt";
    if (value.schemaVersion !== 1 || !["pilot-K1-TEST-presence-attempt", "pilot-K1-PRODUCTION-presence-attempt"].includes(value.type)
      || value.civilDate !== files.civilDate || value.configSha256 !== config.configSha256
      || value.ownerPrincipalId !== config.ownerPrincipalId || value.ownerEpoch !== config.ownerEpoch
      || value.route !== "DAILY" || !Number.isSafeInteger(value.pid) || value.pid < 1
      || value.executionAuthority !== false || value.humanPresenceQualified !== false || value.helperInvoked !== false)
      fail("DAY_K1_PRESENCE_INVALID");
    const challenge = validateK1PresenceChallenge(value.challenge);
    if (challenge.civilDate !== files.civilDate || challenge.configSha256 !== config.configSha256
      || challenge.ownerPrincipalId !== config.ownerPrincipalId || challenge.ownerEpoch !== config.ownerEpoch)
      fail("DAY_K1_PRESENCE_INVALID");
    directory(files.presenceNonces);
    const nonce = presenceRead(path.join(files.presenceNonces, challenge.nonce + ".json"));
    if (nonce.value.type !== (production ? "pilot-K1-PRODUCTION-presence-nonce" : "pilot-K1-TEST-presence-nonce") || nonce.value.nonce !== challenge.nonce
      || nonce.value.civilDate !== files.civilDate || nonce.value.intentSha256 !== intent.sha256
      || nonce.value.executionAuthority !== false) fail("DAY_K1_PRESENCE_INVALID");
    return { intent, nonce, valid: true };
  } catch { return { valid: false }; }
}

/** Genuine TEST signature -> the original exclusive canonical claim, never production permission. */
export async function claimPilotK1TestDay(input) {
  const { challengeHandle, receiptBytes, pinnedKeys } = k1Data(input, ["challengeHandle", "receiptBytes", "pinnedKeys"]);
  const prepared = k1Challenges.get(challengeHandle);
  if (!prepared || prepared.attempted) fail("DAY_K1_CHALLENGE_REQUIRED");
  const presenceAttempt = prepared.presenceAttempt;
  if (prepared.presenceReservationAttempted) {
    prepared.attempted = true; // Native return, cancellation or malformed receipt never permits a second return/approval attempt.
    if (!presenceAttempt) fail("DAY_K1_PRESENCE_INCOMPLETE");
    assertPresenceAttempt(presenceAttempt);
  }
  const pins = k1Data(pinnedKeys, [K1_TOUCHID_KEY_ID]);
  if (typeof pins[K1_TOUCHID_KEY_ID] !== "string" || typeof receiptBytes !== "string"
    || Buffer.byteLength(receiptBytes) > 4096) fail("DAY_K1_RECEIPT_REQUIRED");
  const receipt = JSON.parse(receiptBytes);
  if (canonicalCatalogJson(receipt) !== receiptBytes) fail("DAY_K1_CANONICAL_RECEIPT");
  const checked = await inspectK1PresenceSignature({ receipt, expectedChallenge: prepared.challenge, now: new Date(), pinnedKeys: pins });
  if (!checked.valid) fail("DAY_K1_SIGNATURE_REFUSED");
  if (prepared.observedBaseline) {
    if (!presenceAttempt) fail("DAY_K1_PRESENCE_INCOMPLETE");
    await verifyK1LogicalBaseline(prepared);
    verifyK1ManagedBaseline(prepared); // Recheck in this continuation, after the validation await itself.
  }
  validateK1PresenceChallenge(prepared.challenge, new Date());
  if ((!presenceAttempt && prepared.attempted) || json(k1Identity(prepared.config)) !== json(prepared.ownedContext.identity)
    || hash(k1Ledger(prepared.config)) !== prepared.ownedContext.ledgerPrefixSha256) fail("DAY_K1_CONTEXT_CHANGED");
  if (presenceAttempt) assertPresenceAttempt(presenceAttempt);
  prepared.attempted = true; // Failed/ambiguous exclusive persistence never reopens this challenge.
  const k1 = { type: "pilot-K1-TEST-claim-evidence", ownedContext: prepared.ownedContext,
    challenge: prepared.challenge, receipt, receiptSha256: hash(receiptBytes),
    publicKeySpki: pins[K1_TOUCHID_KEY_ID], ...(presenceAttempt ? { presenceAttemptSha256: presenceAttempt.intent.sha256 } : {}),
    executionAuthority: false, humanPresenceQualified: false };
  const handle = createTestDayClaim({ config: prepared.config, qualification: {}, route: prepared.route,
    expectedCivilDate: prepared.challenge.civilDate, k1, presenceAttempt });
  try {
    if (prepared.observedBaseline) {
      const owner = owners.get(handle), claim = presenceRead(owner.files.claim);
      if (claim.sha256 !== owner.claimSha256) fail("DAY_K1_MANAGED_STATE_CHANGED");
      advanceK1ManagedBaseline(prepared, [[owner.files.claim, claim]], [owner.files.cycles]);
      owner.observedPreclaim = prepared.observedBaseline;
      owner.observedPhase = "CANONICAL_CLAIM";
    }
    return handle;
  } catch (error) { closePilotTestDayOwnership(handle); throw error; }
}
function validK1Claim(value, config, production = false) {
  const evidence = value.k1;
  try {
    const challenge = validateK1PresenceChallenge(evidence.challenge);
    return evidence.type === (production ? "pilot-K1-PRODUCTION-claim-evidence" : "pilot-K1-TEST-claim-evidence") && evidence.executionAuthority === false
      && evidence.humanPresenceQualified === production
      && (!production || evidence.ownedContext.domain === "K1_CANONICAL_DAY_PRODUCTION") && hash(canonicalCatalogJson(evidence.receipt)) === evidence.receiptSha256
      && Object.entries(challenge).every(([key, item]) => evidence.receipt[key] === item)
      && challenge.contextDigest === hash(canonicalCatalogJson(evidence.ownedContext))
      && evidence.ownedContext.stateRoot === config.stateRoot && evidence.ownedContext.ledgerPath === config.ledgerPath
      && challenge.configSha256 === config.configSha256 && challenge.appSnapshotCommit === config.appSnapshotCommit
      && challenge.ownerPrincipalId === config.ownerPrincipalId && challenge.ownerEpoch === config.ownerEpoch
      && challenge.civilDate === value.civilDate && evidence.ownedContext.route === value.route;
  } catch { return false; }
}
/** Bind the already verified single published FULL to this claim; original metering checks stay authoritative. */
export function bindPilotTestMeteredAttempt({ handle, attemptId }) {
  const owner = liveOwner(handle);
  if (owner.observedPreclaim) {
    if (!owner.fullCompared || owner.observedPhase !== "FULL_RENEWAL_HANDOFF"
      || attemptId !== owner.fullCompared.attemptId) fail("DAY_K1_NEXT_PHASE_NOT_QUALIFIED");
    assertPilotTestComparedFullRenewal(handle, owner.fullCompared.binding, owner.fullCompared.comparison);
  }
  if (!owner.value.k1 && !owner.k2Test) return null;
  if (!owner.anchorClaimSha256 || owner.meteredAttemptId !== null
    || typeof attemptId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(attemptId)) fail("DAY_K1_METERED_ATTEMPT");
  const context = observedOwnedContext(owner);
  assertAnchorCaptureMetered({ ledgerPath: owner.config.ledgerPath, beforeBytesSha256: context.ledgerPrefixSha256, ...context.metering });
  owner.meteredAttemptId = attemptId;
  owner.meteredLedgerSha256 = hash(k1Ledger(owner.config));
  if (owner.fullCompared) owner.observedPhase = "FULL_RENEWAL_METER_BOUND";
  return Object.freeze({ attemptId, executionAuthority: false });
}

const owners = new WeakMap();
// Same-process lineage only. A fresh process must reconstruct authenticated original evidence;
// neither caller JSON nor the target database can install a comparison in this map.
const retainedK1ScopedModels = new Map();

/** A warm comparison is usable only for the newest prior durably completed daily claim. */
export function assertK1RetainedDayCompleted(config, retainedDate, currentDate) {
  if (typeof retainedDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(retainedDate)
    || typeof currentDate !== "string" || retainedDate >= currentDate) fail("DAY_K1_RETAINED_BASELINE_UNAVAILABLE");
  const noonUTC = new Date(retainedDate + "T12:00:00.000Z");
  const files = locations(config, noonUTC);
  const state = readPilotDayState(config, noonUTC);
  directory(files.cycles);
  const previous = fs.readdirSync(files.cycles)
    .filter(name => /^\d{4}-\d{2}-\d{2}\.claim\.json$/.test(name) && name.slice(0, 10) < currentDate).sort();
  if (files.civilDate !== retainedDate || previous.at(-1) !== retainedDate + ".claim.json"
    || state.receipt?.stoppedAt !== null || json(state.completedSteps) !== json(CYCLE_STEPS)
    || json(state.receipt.completedSteps) !== json(CYCLE_STEPS)) fail("DAY_K1_RETAINED_BASELINE_UNAVAILABLE");
}
// Historical witness bytes only. Keys remain outside the native state namespace, and the target
// SQLite/WAL/SHM files are never copied into a reference snapshot or accepted as expected SQL.
function preserveK1ReplaySnapshot(owner,label,files){
  if (!["before-full", "before-registration", "before-scoped"].includes(label)) fail("DAY_K1_REPLAY_SNAPSHOT_REFUSED");
  const source = owner.config.stateRoot;
  const testWitness = owner.domain === "TEST" ? owner.k2Test?.fullEvidence.k2HistoricalTestWitness : null;
  const root = owner.domain === "PRODUCTION" ? owner.productionPrepared.evidenceRoot : testWitness?.root;
  if (!root || testWitness && (owner.files.civilDate !== testWitness.calendar.firstCivilDate
    || !source.startsWith(path.dirname(root) + path.sep))) fail("DAY_K1_REPLAY_SNAPSHOT_REFUSED");
  directory(root);const destination=path.join(root,label);fs.mkdirSync(destination,{mode:0o700});
  const rows=[...files],folders=[];
  for(const[name,entry]of rows.sort((a,b)=>a[0].length-b[0].length||a[0].localeCompare(b[0]))){
    if(name!==source&&!name.startsWith(source+path.sep)||path.resolve(name)!==name)
      fail("DAY_K1_REPLAY_SNAPSHOT_REFUSED");
    if(path.dirname(name)===source&&/^catalog-control\.sqlite(?:-(?:wal|shm|journal))?$/.test(path.basename(name)))continue;
    const target=destination+name.slice(source.length),stat=fs.lstatSync(name,{bigint:true});
    const identity=["dev","ino","uid","mode","nlink","size","mtimeNs","ctimeNs"].map(key=>String(stat[key]));
    if(json(identity)!==json(entry.identity)||stat.isSymbolicLink()||stat.uid!==BigInt(process.getuid()))
      fail("DAY_K1_REPLAY_SNAPSHOT_CHANGED");
    if(entry.kind==="directory"){
      if(!stat.isDirectory())fail("DAY_K1_REPLAY_SNAPSHOT_REFUSED");
      if(target!==destination)fs.mkdirSync(target,{mode:0o700});folders.push([target,Number(stat.mode)&0o777]);
    }else{
      if(entry.kind!=="file"||!stat.isFile()||stat.nlink!==1n||stat.size>8*1024*1024)
        fail("DAY_K1_REPLAY_SNAPSHOT_REFUSED");
      const fd=fs.openSync(name,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);let bytes;
      try{
        bytes=fs.readFileSync(fd);const after=fs.fstatSync(fd,{bigint:true});
        if(hash(bytes)!==entry.sha256||json(identity)!==json(["dev","ino","uid","mode","nlink","size","mtimeNs","ctimeNs"].map(k=>String(after[k]))))
          fail("DAY_K1_REPLAY_SNAPSHOT_CHANGED");
      }finally{fs.closeSync(fd);}
      const mode = Number(stat.mode) & 0o777;
      const out=fs.openSync(target,fs.constants.O_WRONLY|fs.constants.O_CREAT|fs.constants.O_EXCL|fs.constants.O_NOFOLLOW,mode);
      try {
        fs.writeFileSync(out,bytes);
        // The retained TEST model checks the recorded source mode, even with a stricter fixture umask.
        if (testWitness) fs.fchmodSync(out, mode);
        fs.fsyncSync(out);
      } finally { fs.closeSync(out); }
    }
  }
  for(const[folder,mode]of folders.reverse()){fs.chmodSync(folder,mode);syncDirectory(folder);}
  create(path.join(root,label+"-files.json"),{schemaVersion:1,type:"ORIGINAL_HISTORICAL_WITNESS_NAMESPACE_DATA",
    stateRoot:source,files:rows,executionAuthority:false,counted:false});
}
const ownerKeys = ["activation", "stateRoot", "ledgerPath", "configSha256", "appSnapshotCommit",
  "ownerEpoch", "ownerPrincipalId", "signingPath"];
/** TEST ownership only; production must still return HOLD before binding any environment. */
export function assertPilotTestDayConfinement(config, qualification) {
  if (!plain(config) || types.isProxy(config) || !plain(qualification) || types.isProxy(qualification))
    fail("DAY_TEST_OWNERSHIP_REQUIRED");
  const descriptors = Object.getOwnPropertyDescriptors(config);
  const stable = Object.freeze(Object.fromEntries(ownerKeys.map(key => {
    const item = descriptors[key];
    if (!item || !Object.hasOwn(item, "value") || !item.enumerable) fail("DAY_CONFIG_INVALID");
    return [key, item.value];
  })));
  if (ownerKeys.some(key => key !== "ownerEpoch" && typeof stable[key] !== "string"))
    fail("DAY_CONFIG_INVALID");
  if (stable.activation !== "INACTIVE" || !["K1_SUPERVISED", "K2_DELEGATED"].includes(stable.signingPath))
    fail("DAY_TEST_OWNERSHIP_REQUIRED");
  renewalInternals.assertInvocationMode(stable, qualification);
  locations(stable, new Date());
  const temporary = fs.realpathSync(os.tmpdir()) + path.sep;
  if (![stable.stateRoot, stable.ledgerPath].every(file => typeof file === "string"
    && path.resolve(file) === file && file.startsWith(temporary) && fs.realpathSync(file) === file))
    fail("DAY_TEST_PATH_UNSAFE");
  directory(path.dirname(stable.ledgerPath));
  const fd = fs.openSync(stable.ledgerPath, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.uid !== process.getuid() || stat.nlink !== 1 || (stat.mode & 0o077) !== 0)
      fail("DAY_TEST_LEDGER_UNSAFE");
  } finally { fs.closeSync(fd); }
  return stable;
}
const K2_TEST_OBSERVED_SCOPE = "K2_DELEGATED_TEST_OBSERVED_OWNER_ONLY";
const k2RegistrationHolds = new WeakMap();

export async function claimPilotK2TestObservedDay(root, environment, retainedHistory = null) {
  const { readOriginalPilotK2TestPreparedFull } = await import("./freshness-pilot-environment.mjs");
  const fullEvidence = readOriginalPilotK2TestPreparedFull(root, environment);
  const config = readAnchorRenewalConfiguration(root);
  const stable = assertPilotTestDayConfinement(config, {});
  if (stable.signingPath !== "K2_DELEGATED" || config.expectedSourceCount !== 2 || config.maximumStarts !== 4)
    fail("DAY_K2_TEST_CONFIG_REFUSED");
  const delegation = await inspectC339K2TestDelegation(root, fullEvidence);
  const now = new Date(), files = locations(stable, now);
  if (!readPilotDayState(stable, now).newDayAllowed) fail("DAY_ALREADY_OWNED");
  const prefix = k1Ledger(stable);
  const identity = k1Identity(stable);
  let retained = null;
  if (fullEvidence.retainedTestPhase === "SECOND") {
    const { readC339RetainedHistoricalPrediction } = await import("./test-helpers/c339-k2-retained-test-recovery.mjs");
    const c = globalThis[Symbol.for("CatalystCash.current884.runtimeTest")];
    retained = readC339RetainedHistoricalPrediction(c, retainedHistory);
    if (retained.nextCivilDate !== files.civilDate || hash(prefix) !== retained.ledgerSha256
      || fullEvidence.contextDigest !== c.contextDigest || fullEvidence.stateRoot !== stable.stateRoot)
      fail("DAY_K2_TEST_RETAINED_BASELINE_CHANGED");
    const previous = readPilotDayState(stable, new Date(retained.firstCivilDate + "T12:00:00.000Z"));
    if (previous.newDayAllowed || previous.receipt?.stoppedAt !== "K2_TEST_FULL_REGISTERED_HOLD"
      || JSON.stringify(previous.completedSteps) !== JSON.stringify(CYCLE_STEPS.slice(0, 3)))
      fail("DAY_K2_TEST_RETAINED_BASELINE_CHANGED");
  } else if (retainedHistory !== null) fail("DAY_K2_TEST_RETAINED_BASELINE_CHANGED");
  prepareDayDirectories(files);
  const observedBaseline = { files: k1ManagedInventory(stable.stateRoot), wall: Date.now(), monotonic: process.hrtime.bigint() };
  const logical = await inspectPilotReadonlyLogicalState(stable.stateRoot);
  observedBaseline.logicalState = logical.logicalState;
  observedBaseline.logicalStateSha256 = logical.logicalStateSha256;
  verifyK1ManagedBaseline({ config: stable, observedBaseline });
  delegation.check();
  if (json(k1Identity(stable)) !== json(identity) || !k1Ledger(stable).equals(prefix)) fail("DAY_K2_TEST_CONTEXT_CHANGED");
  const ownedContext = { identity, ledgerPrefixSha256: hash(prefix), contextDigest: fullEvidence.contextDigest,
    delegationSha256: delegation.delegationSha256, floorSha256: delegation.floorSha256,
    logicalStateSha256: logical.logicalStateSha256, managedInventorySha256: inventoryDigest(observedBaseline.files),
    ...(retained ? { retainedFirstEvidenceSha256: retained.firstEvidenceSha256 } : {}),
    metering: { expectedSourceCount: config.expectedSourceCount, expectedHosts: [...config.expectedHosts],
      maximumStarts: config.maximumStarts } };
  const k2 = { type: "pilot-K2-observed-TEST-claim-evidence", ownedContext,
    contextSha256: hash(canonicalCatalogJson(ownedContext)), executionAuthority: false };
  const handle = persistCanonicalDayClaim({ stable, route: "DAILY", expectedCivilDate: files.civilDate, k2 });
  const owner = owners.get(handle);
  try {
    advanceK1ManagedBaseline({ config: stable, observedBaseline }, [[files.claim, presenceRead(files.claim)]], [files.cycles]);
    owner.k2Test = { delegation, fullEvidence, retained };
    owner.observedPreclaim = observedBaseline;
    owner.observedPhase = "CANONICAL_CLAIM";
    return handle;
  } catch (error) { closePilotTestDayOwnership(handle); throw error; }
}
export function isPilotK2TestObservedOwner(handle) {
  return owners.get(handle)?.k2Test !== undefined;
}
/** Only an already bound Phase B TEST owner can identify the paired floor for renewal. */
export function readPilotK2ScopedTestRevocation(handle) {
  const owner = liveOwner(handle);
  if (owner.domain !== "TEST" || !owner.k2Test) fail("DAY_K2_TEST_OWNER_REFUSED");
  if (owner.k2Test.fullEvidence.phaseBScopedTest !== true) return null;
  return async () => {
    try {
      await owner.k2Test.delegation.refresh();
      return Object.freeze({ revoked: false, detail: "verified paired TEST floors" });
    } catch (error) {
      return Object.freeze({ revoked: null, detail: error.code ?? "K2_TEST_PAIRED_FLOOR_UNKNOWN" });
    }
  };
}

export async function refreshPilotK2TestObservedOwner(handle) {
  const owner = liveOwner(handle);
  if (owner.domain !== "TEST" || !owner.k2Test) fail("DAY_K2_TEST_OWNER_REFUSED");
  await owner.k2Test.delegation.refresh();
  if (liveOwner(handle) !== owner) fail("DAY_K2_TEST_OWNER_REFUSED");
  verifyK1ManagedBaseline(observedOwnerContext(owner));
}
function assertObservedAuthority(owner) {
  if (owner.k2Test) owner.k2Test.delegation.check();
  else validateK1PresenceChallenge(owner.value.k1.challenge, new Date());
}
const observedOwnedContext = owner => (owner.value.k2 ?? owner.value.k1).ownedContext;

function ownershipContext(config, civilDate, route, production = productionContexts.has(config), k2 = false) {
  return { scope: production ? "K1_SUPERVISED_PRODUCTION_OWNERSHIP_ONLY" : k2 ? K2_TEST_OBSERVED_SCOPE : "TEST_OWNERSHIP_ONLY", stateRoot: config.stateRoot, ledgerPath: config.ledgerPath,
    configSha256: config.configSha256, appSnapshotCommit: config.appSnapshotCommit,
    ownerPrincipalId: config.ownerPrincipalId, ownerEpoch: config.ownerEpoch,
    signingPath: config.signingPath, civilDate, route };
}
function versionedClaim(value, config, civilDate) {
  const production = value.scope === "K1_SUPERVISED_PRODUCTION_OWNERSHIP_ONLY"; // Recovery shape only; never creates a private production owner.
  const k2 = value.scope === K2_TEST_OBSERVED_SCOPE;
  if (k2 && (value.schemaVersion !== 2 || config.signingPath !== "K2_DELEGATED" || config.activation !== "INACTIVE"
    || value.route !== "DAILY" || value.k2?.type !== "pilot-K2-observed-TEST-claim-evidence"
    || value.k2.executionAuthority !== false || !plain(value.k2.ownedContext)
    || value.k2.contextSha256 !== hash(canonicalCatalogJson(value.k2.ownedContext)))) return false;
  return Object.entries(ownershipContext(config, civilDate, value.route, production, k2)).every(([key, item]) => value[key] === item)
    && (value.schemaVersion === 2 && !production && !Object.hasOwn(value, "k1")
      && (k2 || !Object.hasOwn(value, "k2")) || value.schemaVersion === 3 && !k2 && validK1Claim(value, config, production))
    && value.type === "pilot-cycle-day-claim"
    && ["DAILY", "STANDALONE_ANCHOR"].includes(value.route) && (!production || value.route === "DAILY")
    && /^[a-f0-9-]{36}$/.test(value.claimToken ?? "") && value.pid > 0 && Number.isSafeInteger(value.pid)
    && value.ownershipContextSha256 === hash(json(ownershipContext(config, civilDate, value.route, production, k2)))
    && value.executionAuthority === false && value.humanPresenceQualified === production && value.claimAllowed === false;
}
function prepareDayDirectories(files) {
  for (const folder of [files.journal, files.cycles]) {
    if (!directory(folder, true)) {
      try { fs.mkdirSync(folder, { mode: 0o700 }); } catch (error) { if (error.code !== "EEXIST") throw error; }
    }
    directory(folder); syncDirectory(path.dirname(folder));
  }
}
/** Returns an in-memory identity only after the one shared day file is durable. */
export function claimPilotTestDay({ config, qualification, route, expectedCivilDate = null }) {
  return createTestDayClaim({ config, qualification, route, expectedCivilDate });
}
function createTestDayClaim({ config, qualification, route, expectedCivilDate = null, k1 = null, presenceAttempt = null }) {
  const stable = assertPilotTestDayConfinement(config, qualification);
  return persistCanonicalDayClaim({ stable, route, expectedCivilDate, k1, presenceAttempt });
}
function persistCanonicalDayClaim({ stable, route, expectedCivilDate = null, k1 = null, k2 = null, presenceAttempt = null }) {
  assertK1OwnedConfig(stable);
  const production = productionContexts.has(stable);
  if (!["DAILY", "STANDALONE_ANCHOR"].includes(route) || production && (!k1 || route !== "DAILY")) fail("DAY_ROUTE_INVALID");
  const started = new Date(), files = locations(stable, started);
  if (expectedCivilDate !== null && expectedCivilDate !== files.civilDate) fail("DAY_OWNERSHIP_EXPIRED");
  const state = readPilotDayState(stable, started);
  if (presenceAttempt) {
    assertPresenceAttempt(presenceAttempt);
    if (!k1 || presenceAttempt.files.presenceAttempt !== files.presenceAttempt
      || k1.presenceAttemptSha256 !== presenceAttempt.intent.sha256 || state.state !== "K1_PRESENCE_RESERVED")
      fail("DAY_K1_PRESENCE_CHANGED");
  } else if (!state.newDayAllowed) fail("DAY_ALREADY_OWNED");
  prepareDayDirectories(files);
  const value = { schemaVersion: k1 ? 3 : 2, ...(k1 ? { k1 } : {}), type: "pilot-cycle-day-claim", ...(k2 ? { k2 } : {}), ...ownershipContext(stable, files.civilDate, route, production, k2 !== null),
    ownershipContextSha256: hash(json(ownershipContext(stable, files.civilDate, route, production, k2 !== null))),
    claimToken: crypto.randomUUID(), pid: process.pid, claimedAt: started.toISOString(),
    executionAuthority: false, humanPresenceQualified: production, claimAllowed: false };
  create(files.claim, value);
  const claim = read(files.claim);
  if (json(claim.value) !== json(value)) fail("DAY_CLAIM_CHANGED");
  const handle = Object.freeze({});
  owners.set(handle, { domain: production ? "PRODUCTION" : "TEST", config: stable, files, claimSha256: claim.sha256, value, active: true,
    anchorConsumed: false, anchorClaimSha256: null, cycleConsumed: false, meteredAttemptId: null, presenceAttempt });
  return handle;
}
function liveOwner(handle) {
  const owner = owners.get(handle);
  if (!owner?.active) fail("DAY_LIVE_OWNERSHIP_REQUIRED");
  if (owner.domain === "PRODUCTION") assertK1OwnedConfig(owner.config);
  else assertPilotTestDayConfinement(owner.config, {});
  if (civilDateOf(new Date()) !== owner.files.civilDate) fail("DAY_OWNERSHIP_EXPIRED");
  directory(owner.files.journal); directory(owner.files.cycles);
  if (read(owner.files.claim)?.sha256 !== owner.claimSha256) fail("DAY_CLAIM_CHANGED");
  if (owner.presenceAttempt) assertPresenceAttempt(owner.presenceAttempt);
  if (owner.k2Test) owner.k2Test.delegation.check();
  return owner;
}
function ownerAssociation(owner) {
  return Object.freeze({ canonicalClaimSha256: owner.claimSha256, claimToken: owner.value.claimToken,
    ownershipContextSha256: owner.value.ownershipContextSha256, route: owner.value.route,
    scope: owner.value.scope, executionAuthority: false, ...(owner.value.k1 ? {
      k1ReceiptSha256: owner.value.k1.receiptSha256, k1ContextDigest: owner.value.k1.challenge.contextDigest,
      k1Nonce: owner.value.k1.challenge.nonce } : owner.k2Test ? {
      k2ContextSha256: owner.value.k2.contextSha256, k2DelegationSha256: owner.k2Test.delegation.delegationSha256,
      k2FloorSha256: owner.k2Test.delegation.floorSha256 } : {}) });
}
export function inspectPilotTestDayOwnership({ handle, config, qualification, route }) {
  const stable = assertPilotTestDayConfinement(config, qualification), owner = liveOwner(handle);
  if (json(stable) !== json(owner.config) || owner.value.route !== route) fail("DAY_OWNERSHIP_FOREIGN");
  if (owner.observedPreclaim) verifyK1ManagedBaseline(observedOwnerContext(owner));
  return ownerAssociation(owner);
}

function observedOwnerContext(owner) {
  const compared = owner.fullCompared;
  const postFull = compared && ["FULL_RENEWAL_HANDOFF", "FULL_RENEWAL_METER_BOUND", "SCOPED_ATTEMPTED"].includes(owner.observedPhase);
  return { config: owner.config, observedBaseline: postFull ? compared.baseline : owner.observedPreclaim };
}
function verifyObservedOwnerPhase(owner, phase) {
  if (owner.observedPhase !== phase) fail("DAY_K1_PHASE_INVALID");
  verifyK1ManagedBaseline(observedOwnerContext(owner));
  assertObservedAuthority(owner);
}
/** Original TEST owner only: prepare the exact anchor directory before its original subclaim write. */
export function preparePilotTestObservedAnchorDirectory(handle) {
  const owner = liveOwner(handle);
  if (!owner.observedPreclaim) return false;
  if (!owner.cycleConsumed) fail("DAY_K1_PHASE_INVALID");
  verifyObservedOwnerPhase(owner, "LEDGER_PREFIX_RECORDED");
  if (!directory(owner.files.anchors, true)) {
    fs.mkdirSync(owner.files.anchors, { mode: 0o700 }); syncDirectory(owner.files.journal);
  }
  directory(owner.files.anchors);
  advanceK1ManagedBaseline(observedOwnerContext(owner), [], [owner.files.journal, owner.files.anchors]);
  owner.observedPhase = "ANCHOR_DIRECTORY_PREPARED";
  return true;
}
/** Persist the existing anchor subclaim through the original journal helper; no new owner or journal. */
export function createPilotTestObservedAnchorSubclaim(handle, input) {
  const owner = liveOwner(handle);
  if (!owner.observedPreclaim) return null;
  verifyObservedOwnerPhase(owner, "ANCHOR_RESERVED");
  const value = k1Data(input, ["schemaVersion", "type", "civilDate", "claimedAt", "pid", "mode", "signingPath",
    "configSha256", "delegationSha256", "supervisor", "dayOwnership"]);
  const expected = ownerAssociation(owner), association = k1Data(value.dayOwnership, Object.keys(expected));
  if (value.schemaVersion !== 2 || value.type !== "pilot-anchor-day-claim" || value.civilDate !== owner.files.civilDate
    || value.pid !== process.pid || value.mode !== (owner.domain === "PRODUCTION" && owner.fullWorkflow ? "PRODUCTION" : "QUALIFICATION") || value.signingPath !== owner.config.signingPath
    || value.configSha256 !== owner.config.configSha256
    || value.delegationSha256 !== (owner.k2Test?.delegation.delegationSha256 ?? null)
    || owner.k2Test && value.supervisor !== null
    || !(value.supervisor === null || typeof value.supervisor === "string" && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value.supervisor))
    || typeof value.claimedAt !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value.claimedAt)
    || !Number.isFinite(Date.parse(value.claimedAt)) || new Date(value.claimedAt).toISOString() !== value.claimedAt
    || Date.parse(value.claimedAt) < Date.parse(owner.value.k1?.challenge.issuedAt ?? owner.value.claimedAt) || Date.parse(value.claimedAt) > Date.now()
    || canonicalCatalogJson(association) !== canonicalCatalogJson(expected)) fail("DAY_K1_ANCHOR_OPERATION_INVALID");
  const stable = Object.freeze({ ...value, dayOwnership: association });
  const file = path.join(owner.files.anchors, owner.files.civilDate + ".claim.json");
  owner.observedPhase = "ANCHOR_WRITE_ATTEMPTED"; // A partial write or failed fsync never reopens the day.
  try {
    create(file, stable);
    const stored = presenceRead(file);
    if (stored.sha256 !== hash(json(stable))) fail("DAY_K1_MANAGED_STATE_CHANGED");
    advanceK1ManagedBaseline(observedOwnerContext(owner), [[file, stored]], [owner.files.anchors]);
    owner.expectedObservedAnchor = stored;
    owner.observedPhase = "ANCHOR_SUBCLAIM_CREATED";
    return bindPilotTestAnchorSubclaim(handle);
  } catch (error) { owner.active = false; throw error; }
}


/** Same observed owner, fixed original capture brand only. The legacy observed barrier remains for every other callback. */
export async function runPilotTestObservedCapture(handle, environment) {
  const owner = liveOwner(handle), capture = environment.captureAttempt;
  if (!owner.observedPreclaim) return environment.captureAttempt();
  let original;
  try {
    verifyObservedOwnerPhase(owner, "ANCHOR_BOUND");
    original = await import("./freshness-pilot-environment.mjs");
    if (owner.domain === "PRODUCTION" && owner.productionContinuation) {
      original.assertOriginalPilotTestFullEnvironmentPair(environment, capture);
      return await capture(handle);
    }
    if (original.isOriginalPilotTestFullCapture(capture)) original.assertOriginalPilotTestFullEnvironmentPair(environment, capture);
    if (!original.isOriginalPilotTestStartupCapture(capture) && !original.isOriginalPilotTestFullCapture(capture)) fail("DAY_K1_NEXT_PHASE_NOT_QUALIFIED");
    return await capture(handle);
  }
  finally { if (!original?.hasOriginalPilotTestFullRenewalHandoff(environment, handle)) closePilotTestDayOwnership(handle); }
}
export async function preparePilotK1OriginalStartup(handle, binding, proofPath) {
  const owner = liveOwner(handle);
  try {
  verifyObservedOwnerPhase(owner, "ANCHOR_BOUND");
  if (!owner.observedPreclaim?.logicalState || !owner.cycleConsumed || !owner.anchorClaimSha256) fail("DAY_K1_PHASE_INVALID");
  owner.observedPhase = "STARTUP_PROBE_ATTEMPTED";
  const original = await import("./freshness-pilot-environment.mjs");
  const metadata = original.inspectOriginalPilotTestStartupBinding(binding);
  if (json(owner.config) !== json(metadata.config) || metadata.config.signingPath !== "K1_SUPERVISED"
    || owner.observedPreclaim.files.get(path.join(owner.config.stateRoot, "catalog-control.sqlite"))?.sha256 !== metadata.databaseSha256
    || hash(k1Ledger(owner.config)) !== owner.value.k1.ownedContext.ledgerPrefixSha256
    || path.dirname(proofPath) !== path.join(owner.files.journal, "capture-proofs")
    || !/^accounting-proof-[0-9TZ.-]+-[a-f0-9]{8}\.json$/.test(path.basename(proofPath))) fail("DAY_K1_STARTUP_BINDING_CHANGED");
  const observed = await inspectPilotReadonlyLogicalState(owner.config.stateRoot);
  verifyK1ManagedBaseline(observedOwnerContext(owner));
  if (observed.logicalStateSha256 !== owner.observedPreclaim.logicalStateSha256) fail("DAY_K1_LOGICAL_CONTEXT_CHANGED");
  validateK1PresenceChallenge(owner.value.k1.challenge, new Date());
  const request = Object.freeze({ schemaVersion: 1, domain: "ORIGINAL_FAILED_STARTUP_TEST_ONLY",
    runtimeRoot: metadata.runtimeRoot, runtimeRootHash: metadata.runtimeRootHash, stateRoot: owner.config.stateRoot,
    ledgerPath: owner.config.ledgerPath, proofPath, sourceIds: metadata.sourceIds, nonce: crypto.randomBytes(32).toString("hex"),
    instrumentationSha256: "fd463e10a5ac9362569f12f30e789d1f044da8568aa0a9312ab2b24ec3d9a9c2", openingStarts: metadata.openingStarts });
  owner.startupProbe = { binding, request, wall: Date.now(), monotonic: process.hrtime.bigint() };
  return request;
  } catch (error) { closePilotTestDayOwnership(handle); throw error; }
}
/** Successful comparison remains a terminal TEST stop. No baseline is advanced toward FULL or signing. */
export async function completePilotK1OriginalStartup(handle, binding, request, result) {
  const owner = liveOwner(handle), probe = owner.startupProbe;
  if (owner.observedPhase !== "STARTUP_PROBE_ATTEMPTED" || !probe || probe.binding !== binding || probe.request !== request)
    fail("DAY_K1_PHASE_INVALID");
  owner.observedPhase = "STARTUP_SETTLEMENT_ATTEMPTED";
  try {
    const frame = k1Data(result?.startupFrame, ["schemaVersion", "type", "nonce", "pid", "ppid", "runtimeRootHash", "lockInput",
      "attemptInput", "attempt", "failureAt", "namespace", "proofBytes", "failureSucceeded", "ledgerClosed", "released", "executionAuthority", "captureAllowed"]);
    if (result.status !== 78 || result.signal !== null || result.timedOut || result.spawnFailed || result.proofError
      || result.startupProtocolError || result.settlementUnknown || result.startupFrameCount !== 1
      || frame.schemaVersion !== 1 || frame.type !== "K1_ORIGINAL_FAILED_STARTUP_TEST" || frame.nonce !== request.nonce
      || frame.runtimeRootHash !== request.runtimeRootHash || frame.pid !== result.pid || frame.ppid !== process.pid
      || !Number.isSafeInteger(frame.pid) || frame.pid < 1) fail("DAY_K1_STARTUP_CHILD_REFUSED");
    const lock = k1Data(frame.lockInput, ["pid", "token", "acquiredAt"]);
    const proof = k1Data(JSON.parse(frame.proofBytes), ["schemaVersion", "type", "installedAt", "pid", "ledgerPath", "campaign",
      "accountingModule", "maximumStarts", "openingStarts"]);
    const time = value => {
      if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)
        || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString() !== value) fail("DAY_K1_STARTUP_CLOCK_REFUSED");
      return Date.parse(value);
    };
    const now = Date.now(), times = [probe.wall, time(proof.installedAt), time(lock.acquiredAt), time(frame.attempt?.startedAt), time(frame.failureAt), now];
    if (times.some((value, index) => index > 0 && value < times[index - 1])
      || Math.abs(now - probe.wall - Number(process.hrtime.bigint() - probe.monotonic) / 1e6) > 1000)
      fail("DAY_K1_STARTUP_CLOCK_REFUSED");
    if (lock.pid !== result.pid || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(lock.token)
      || proof.schemaVersion !== 1 || proof.type !== "anchor-child-accounting-proof" || proof.pid !== result.pid
      || proof.ledgerPath !== request.ledgerPath || proof.campaign !== "pilot-record-anchor-capture"
      || proof.accountingModule !== path.join(request.runtimeRoot, "lib/acquisition-grant-ledger.mjs")
      || proof.maximumStarts !== 4 || proof.openingStarts !== request.openingStarts
      || frame.proofBytes !== json(proof) || json(result.proof) !== json({ ...proof, capRefusals: [] }))
      fail("DAY_K1_STARTUP_PROOF_REFUSED");
    if (hash(k1Ledger(owner.config)) !== owner.value.k1.ownedContext.ledgerPrefixSha256
      || json(k1Identity(owner.config)) !== json(owner.value.k1.ownedContext.identity)) fail("DAY_K1_CONTEXT_CHANGED");
    const files = k1ManagedInventory(owner.config.stateRoot);
    const logical = await inspectPilotReadonlyLogicalState(owner.config.stateRoot);
    if (inventoryDigest(k1ManagedInventory(owner.config.stateRoot)) !== inventoryDigest(files)
      || logical.databaseSnapshot.databaseSha256 !== files.get(path.join(owner.config.stateRoot, "catalog-control.sqlite"))?.sha256
      || hash(k1Ledger(owner.config)) !== owner.value.k1.ownedContext.ledgerPrefixSha256)
      fail("DAY_K1_MANAGED_STATE_CHANGED");
    if (json(k1Identity(owner.config)) !== json(owner.value.k1.ownedContext.identity)) fail("DAY_K1_CONTEXT_CHANGED");
    validateK1PresenceChallenge(owner.value.k1.challenge, new Date());
    if (Math.abs(Date.now() - probe.wall - Number(process.hrtime.bigint() - probe.monotonic) / 1e6) > 1000
      || Math.abs(Date.now() - owner.observedPreclaim.wall - Number(process.hrtime.bigint() - owner.observedPreclaim.monotonic) / 1e6) > 1000)
      fail("DAY_K1_STARTUP_CLOCK_REFUSED");
    assertK1OriginalFailedStartupFiles({ before: owner.observedPreclaim.files, after: files, stateRoot: owner.config.stateRoot,
      proofPath: request.proofPath, frame, logicalBefore: owner.observedPreclaim.logicalState, logicalAfter: logical.logicalState,
      sourceIds: request.sourceIds });
    return Object.freeze({ type: "original-failed-startup-TEST-comparison", status: "VALIDATED_HELD", attemptId: frame.attempt.attemptId,
      appendedStarts: 0, sqlAndFilesExact: true, ownerClosed: true, executionAuthority: false, captureAllowed: false, counted: false });
  } finally { closePilotTestDayOwnership(handle); }
}

// One original TEST owner and request identity; diagnostics never advance its managed baseline.
const fullDiagnosticRequests = new WeakMap();
export async function preparePilotK1OriginalFull(handle, binding, proofPath) {
  const owner = liveOwner(handle);
  try {
    verifyObservedOwnerPhase(owner, "ANCHOR_BOUND");
    if (!owner.observedPreclaim?.logicalState || !owner.cycleConsumed || !owner.anchorClaimSha256) fail("DAY_K1_PHASE_INVALID");
    owner.observedPhase = "FULL_DIAGNOSTIC_ATTEMPTED";
    const production = owner.domain === "PRODUCTION" && owner.fullWorkflow;
    const original = await import("./freshness-pilot-environment.mjs"), metadata = production
      ? original.inspectOriginalPilotProductionFullBinding(binding) : original.inspectOriginalPilotTestFullBinding(binding);
    const prefix = k1Ledger(owner.config);
    if (json(owner.config) !== json(metadata.config) || metadata.config.signingPath !== (owner.k2Test ? "K2_DELEGATED" : "K1_SUPERVISED")
      || owner.observedPreclaim.files.get(path.join(owner.config.stateRoot, "catalog-control.sqlite"))?.sha256 !== metadata.databaseSha256
      || hash(prefix) !== observedOwnedContext(owner).ledgerPrefixSha256
      || path.dirname(proofPath) !== path.join(owner.files.journal, "capture-proofs")
      || !/^accounting-proof-[0-9TZ.-]+-[a-f0-9]{8}\.json$/.test(path.basename(proofPath))) fail("DAY_K1_FULL_BINDING_CHANGED");
    if (production) {
      // The original launcher creates this fixed directory before dispatch. Record
      // that owned operation first so the final launch guard still checks every byte.
      const proofs = path.dirname(proofPath);
      if (!directory(proofs, true)) {
        fs.mkdirSync(proofs, { mode: 0o700 }); syncDirectory(owner.files.journal);
      }
      directory(proofs);
      advanceK1ManagedBaseline(observedOwnerContext(owner), [], [owner.files.journal, proofs]);
    }
    const fullEvidence = production ? original.recheckOriginalPilotProductionFullBinding(binding) : await original.recheckOriginalPilotTestFullBinding(binding);
    const checkEvidence = production ? () => original.recheckOriginalPilotProductionFullBinding(binding)
      : original.assertOriginalPilotTestFullEvidence;
    if (owner.k2Test && fullEvidence !== owner.k2Test.fullEvidence) fail("DAY_K2_TEST_CONTEXT_CHANGED");
    if (production) await refreshProductionK1Prepared(owner.productionPrepared);
    if (fullEvidence.stateRoot !== owner.config.stateRoot || fullEvidence.runtimeRoot !== metadata.runtimeRoot) fail("DAY_K1_FULL_BINDING_CHANGED");
    const logical = await inspectPilotReadonlyLogicalState(owner.config.stateRoot);
    verifyK1ManagedBaseline(observedOwnerContext(owner));
    if (logical.logicalStateSha256 !== owner.observedPreclaim.logicalStateSha256) fail("DAY_K1_LOGICAL_CONTEXT_CHANGED");
    assertObservedAuthority(owner);
    const request = Object.freeze({ schemaVersion: 1, domain: production ? "ORIGINAL_FULL_PRODUCTION_OBSERVATION_V1" : "ORIGINAL_FULL_DIAGNOSTIC_TEST_ONLY",
      runtimeRoot: metadata.runtimeRoot, runtimeRootHash: metadata.runtimeRootHash, stateRoot: owner.config.stateRoot,
      ledgerPath: owner.config.ledgerPath, proofPath, sourceIds: metadata.sourceIds, nonce: crypto.randomBytes(32).toString("hex"),
      ...(production ? { observationProtocolHash: metadata.observationProtocolHash, sourceUrls: metadata.sourceUrls }
        : { runOverlay: metadata.runOverlay }), openingStarts: metadata.openingStarts });
    const retainedTest = Boolean(owner.k2Test?.retained);
    const probe = { production, retainedTest, handle, owner, binding, request, prefix, fullEvidence, checkEvidence, sourceUrls: metadata.sourceUrls, wall: Date.now(), monotonic: process.hrtime.bigint(), pause: null };
    owner.fullDiagnostic=probe;
    if (production || owner.k2Test?.fullEvidence.k2HistoricalTestWitness)
      preserveK1ReplaySnapshot(owner, "before-full", owner.observedPreclaim.files);
    if (retainedTest) {
      if (fullEvidence.retainedTestPhase !== "SECOND" || owner.value.civilDate !== owner.k2Test.retained.nextCivilDate
        || request.openingStarts !== 890 || hash(prefix) !== owner.k2Test.retained.ledgerSha256)
        fail("DAY_K2_TEST_RETAINED_BASELINE_CHANGED");
      const model = await import("./freshness-k1-scoped-native-reference.mjs");
      probe.retainedReference = model.prepareOriginalRetainedFullBaseline({
        comparison: owner.k2Test.retained.comparison, files: [...owner.observedPreclaim.files],
      });
      probe.discardRetainedReference = () => {
        if (probe.retainedReference) {
          model.discardOriginalScopedNativeReference(probe.retainedReference);
          probe.retainedReference = null;
        }
      };
      const baseline = model.readOriginalRetainedFullBaseline(probe.retainedReference);
      if (hash(JSON.stringify(baseline.expectedSql)) !== logical.logicalStateSha256)
        fail("DAY_K2_TEST_RETAINED_BASELINE_CHANGED");
    } else if(production){
      let prior=retainedK1ScopedModels.get(owner.config.stateRoot);
      const nonempty=logical.logicalState.tables.find(table=>table.name==="attempts")?.rows.length;
      if(nonempty){
        if(prior) {
          if(!prior.windowZero) assertK1RetainedDayCompleted(owner.config, prior.civilDate, owner.value.civilDate);
        } else {
          const recovery=await import("./freshness-k1-retained-recovery.mjs");
          const result=await recovery.reconstructK1RetainedHistory(owner.productionPrepared.root);
          prior=recovery.readRecoveredK1RetainedHistory(result);
          if(prior.stateRoot!==owner.config.stateRoot||prior.logicalStateSha256!==logical.logicalStateSha256)
            fail("DAY_K1_RETAINED_BASELINE_CHANGED");
          retainedK1ScopedModels.set(owner.config.stateRoot,prior);
        }
        if(!prior||prior.civilDate>=owner.value.civilDate||prior.appSnapshotCommit!==owner.config.appSnapshotCommit
          ||prior.runtimeRootHash!==request.runtimeRootHash||prior.ownerPrincipalId!==owner.config.ownerPrincipalId
          ||prior.ownerEpoch!==owner.config.ownerEpoch||!prefix.equals(prior.ledger))fail("DAY_K1_RETAINED_BASELINE_UNAVAILABLE");
        const model=await import("./freshness-k1-scoped-native-reference.mjs");
        probe.retainedReference=prior.windowZero
          ? await model.prepareOriginalWindowZeroRetainedFullBaseline({comparison:prior.comparison,files:[...owner.observedPreclaim.files]})
          : model.prepareOriginalRetainedFullBaseline({comparison:prior.comparison,files:[...owner.observedPreclaim.files]});
        probe.discardRetainedReference=()=>{if(probe.retainedReference){model.discardOriginalScopedNativeReference(probe.retainedReference);probe.retainedReference=null;}};
        const baseline=model.readOriginalRetainedFullBaseline(probe.retainedReference);
        if(hash(JSON.stringify(baseline.expectedSql))!==logical.logicalStateSha256)fail("DAY_K1_RETAINED_BASELINE_CHANGED");
      }
    }
    fullDiagnosticRequests.set(request, probe); owner.fullDiagnostic = probe;
    return request;
  } catch (error) { closePilotTestDayOwnership(handle); throw error; }
}
function originalFullDiagnosticProbe(request) {
  const probe = fullDiagnosticRequests.get(request);
  if (!probe || liveOwner(probe.handle) !== probe.owner || probe.owner.fullDiagnostic !== probe
    || probe.owner.observedPhase !== "FULL_DIAGNOSTIC_ATTEMPTED") fail("DAY_K1_FULL_REQUEST_REFUSED");
  assertObservedAuthority(probe.owner);
  if (Math.abs(Date.now() - probe.wall - Number(process.hrtime.bigint() - probe.monotonic) / 1e6) > 1000
    || json(k1Identity(probe.owner.config)) !== json(observedOwnedContext(probe.owner).identity)) fail("DAY_K1_FULL_CONTEXT_CHANGED");
  return probe;
}
/** Consumes one private original request before dispatch; no returned execution permission. */
export function assertPilotK1OriginalFullLaunch(request) {
  const probe = originalFullDiagnosticProbe(request);
  if (probe.production || probe.dispatched) fail("DAY_K1_FULL_LAUNCH_REUSED");
  probe.checkEvidence(probe.fullEvidence);
  probe.dispatched = true;
}
/** Only the original production owner/request can consume this dispatch. TEST requests cannot cross domains. */
export async function revalidatePilotK1OriginalFullProductionLaunch(request) {
  const probe = originalFullDiagnosticProbe(request);
  if (!probe.production || probe.launchPreparationAttempted || probe.dispatched) fail("DAY_K1_FULL_PRODUCTION_LAUNCH_REFUSED");
  probe.launchPreparationAttempted = true;
  try {
    probe.launchObservation = await refreshProductionK1Prepared(probe.owner.productionPrepared);
    originalFullDiagnosticProbe(request); probe.checkEvidence(probe.fullEvidence);
    verifyK1ManagedBaseline(observedOwnerContext(probe.owner));
  } catch (error) { closePilotTestDayOwnership(probe.handle); throw error; }
}
/** Synchronous final custody check: the launcher performs no await between this and spawn. */
export function assertPilotK1OriginalFullProductionLaunch(request) {
  const probe = originalFullDiagnosticProbe(request);
  if (!probe.production || probe.owner.domain !== "PRODUCTION" || !probe.owner.fullWorkflow
    || request.domain !== "ORIGINAL_FULL_PRODUCTION_OBSERVATION_V1" || !probe.launchObservation || probe.dispatched)
    fail("DAY_K1_FULL_PRODUCTION_LAUNCH_REFUSED");
  try {
    probe.checkEvidence(probe.fullEvidence); verifyK1ManagedBaseline(observedOwnerContext(probe.owner));
    assertK1OwnedConfig(probe.owner.config); assertPresenceAttempt(probe.owner.productionPrepared.presenceAttempt);
    assertProductionK1ObservationCurrent(probe.owner.productionPrepared, probe.launchObservation);
    probe.dispatched = true;
  } catch (error) { closePilotTestDayOwnership(probe.handle); throw error; }
}
async function revalidateProductionFullPause(probe, ledger, files, frame) {
  const owner = probe.owner, prepared = owner.productionPrepared;
  const recordedWindow = probe.launchObservation.observation.stableBindings.window;
  const starts = assertK1OriginalFiniteFullStartSuffix({ beforeBytes: probe.prefix, afterBytes: ledger,
    attemptId: frame.attemptId, startedAt: new Date(probe.wall).toISOString(), completedAt: frame.pausedAt,
    expectedHosts: prepared.ownedContext.metering.expectedHosts, expectedSources: probe.sourceUrls, recordedWindow });
  const observed = inspectOriginalFullHttpsInputTrace({ inputTrace: frame.inputTrace, trace: frame.trace,
    attemptId: frame.attemptId, stateRoot: owner.config.stateRoot, prefix: frame.inputPrefix,
    terminal: false, starts, bindings: probe.sourceUrls });
  const nativeDocuments = frame.trace.filter(row => row.method === "recordObservation").map(row => ({
    sourceId: row.arguments?.[1]?.sourceId,
    documents: row.arguments?.[1]?.evidence?.documents?.map(document => ({
      phase: document.phase, bodySha256: document.rawContentHash, byteLength: document.rawByteLength,
      receiptSha256: document.receiptCanonicalHash,
    })),
  }));
  if (nativeDocuments.length !== 2 || nativeDocuments.some(source =>
    source.documents?.length !== 1 || !observed.transportProfile.records.some(record =>
      record.sourceId === source.sourceId && record.rawBodyHash === source.documents[0].bodySha256
      && record.rawBodyByteLength === source.documents[0].byteLength)))
    fail("DAY_K1_FULL_BODY_JOURNAL_ASSOCIATION_REFUSED");
  const next = await collectProductionK1ExternalPreparation(prepared.root);
  originalFullDiagnosticProbe(probe.request); probe.checkEvidence(probe.fullEvidence);
  assertK1OwnedConfig(owner.config); assertPresenceAttempt(prepared.presenceAttempt);
  const missing = next.missing.filter(code => !["PILOT_DAY_ALREADY_OWNED", "PRODUCTION_FULL_ALLOWANCE_UNAVAILABLE"].includes(code));
  if (prepared.ownerHandle !== probe.handle || owner.productionPrepared !== prepared
    || presenceRead(owner.files.claim).sha256 !== owner.claimSha256 || missing.length
    || next.type !== "PRODUCTION_EXTERNAL_TRANSITION_DATA_ONLY" || next.nativeLogicalStateSha256 !== null
    || next.config.configSha256 !== owner.config.configSha256
    || next.transitionFactsSha256 !== prepared.transitionFactsSha256
    || next.transitionIdentitySha256 !== prepared.transitionIdentitySha256
    || next.acquisitionLedgerSha256 !== hash(ledger)
    || next.observation.stableBindings.window.recordSha256 !== recordedWindow.recordSha256
    || inventoryDigest(k1ManagedInventory(owner.config.stateRoot)) !== inventoryDigest(files)
    || !k1Ledger(owner.config).equals(ledger)) fail("DAY_K1_PRODUCTION_FULL_CONTEXT_CHANGED");
  assertProductionK1ObservationCurrent(prepared, next);
  assertObservedFiniteJournalContinuation(probe.launchObservation.observation, next.observation, {
    phase: "anchor", windowId: recordedWindow.window.windowId, attemptId: frame.attemptId, pausedAt: frame.pausedAt,
    sources: probe.sourceUrls, starts, nativeDocuments,
  });
  return next;
}
/** One synchronous ACK fence over the exact paused observation; data returned by collectors never grants ACK authority. */
export function assertPilotK1OriginalFullProductionRetentionAck(request) {
  const probe = originalFullDiagnosticProbe(request), prepared = probe.owner.productionPrepared;
  try {
    if (!probe.production || !probe.pause?.externalObservation || probe.retentionAckAttempted)
      fail("DAY_K1_FULL_PRODUCTION_ACK_REFUSED");
    probe.retentionAckAttempted = true;
    probe.checkEvidence(probe.fullEvidence); assertK1OwnedConfig(probe.owner.config); assertPresenceAttempt(prepared.presenceAttempt);
    if (presenceRead(probe.owner.files.claim).sha256 !== probe.owner.claimSha256
      || inventoryDigest(k1ManagedInventory(probe.owner.config.stateRoot)) !== inventoryDigest(probe.pause.files)
      || hash(k1Ledger(probe.owner.config)) !== probe.pause.ledgerSha256) fail("DAY_K1_FULL_PAUSE_STATE_CHANGED");
    assertProductionK1ObservationCurrent(prepared, probe.pause.externalObservation);
  } catch (error) { closePilotTestDayOwnership(probe.handle); throw error; }
}
function fullProtocolField(probe) { return probe.production ? "observationProtocolHash" : "runOverlay"; }
function retainProductionFullInput(probe, name, value) {
  const root = probe.owner.productionPrepared.evidenceRoot; directory(root);
  const file = path.join(root, name + ".json");
  create(file, { schemaVersion: 1, type: "ORIGINAL_PRODUCTION_FULL_UNQUALIFIED_INPUTS", value,
    executionAuthority: false, captureAllowed: false, counted: false });
  return file;
}
/** Fixed launcher-internal observation. A returned undefined value is not an execution permit. */
export async function observePilotK1OriginalFullRetention(request, message, childPid) {
  const probe = originalFullDiagnosticProbe(request), owner = probe.owner;
  try {
    if (probe.pause !== null) fail("DAY_K1_FULL_PAUSE_REUSED");
    probe.pause = { attempted: true };
    const messageKeys = ["schemaVersion", "type", "nonce", "pid", "ppid", "attemptId", "atRestRuntimeRootHash",
      fullProtocolField(probe), "inputPrefix", "pausedAt", "executionAuthority"];
    const notice = k1Data(message, [...messageKeys, ...(probe.production ? ["trace", "inputTrace"] : [])]);
    let frame = notice;
    if (probe.retainedTest) {
      const target = path.join(probe.fullEvidence.phaseRoot, "c339-retained-TEST-full-pause.json");
      const observed = k1Data(presenceRead(target).value, [...messageKeys, "trace", "inputTrace"]);
      if (messageKeys.some(key => json(observed[key]) !== json(notice[key]))) fail("DAY_K2_TEST_RETAINED_PAUSE_REFUSED");
      frame = observed;
    }
    const inputPrefix = k1Data(frame.inputPrefix, ["count", "sha256"]);
    if (!Number.isSafeInteger(inputPrefix.count) || inputPrefix.count < 3 || inputPrefix.count > 512
      || !/^[a-f0-9]{64}$/.test(inputPrefix.sha256)) fail("DAY_K1_FULL_INPUT_PREFIX_REFUSED");
    const wall = Date.now();
    if (frame.schemaVersion !== 1 || frame.type !== (probe.production ? "K1_ORIGINAL_FULL_RETENTION_PAUSE_PRODUCTION" : "K1_ORIGINAL_FULL_RETENTION_PAUSE_TEST") || frame.nonce !== request.nonce
      || frame.pid !== childPid || frame.ppid !== process.pid || !Number.isSafeInteger(childPid) || childPid < 1
      || !/^full-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(frame.attemptId)
      || frame.atRestRuntimeRootHash !== request.runtimeRootHash || json(frame[fullProtocolField(probe)]) !== json(request[fullProtocolField(probe)])
      || frame.executionAuthority !== false || typeof frame.pausedAt !== "string"
      || !Number.isFinite(Date.parse(frame.pausedAt)) || new Date(frame.pausedAt).toISOString() !== frame.pausedAt
      || Date.parse(frame.pausedAt) < probe.wall || wall - Date.parse(frame.pausedAt) < 0
      || wall - Date.parse(frame.pausedAt) > 10000) fail("DAY_K1_FULL_PAUSE_REFUSED");
    const ledger = k1Ledger(owner.config), files = k1ManagedInventory(owner.config.stateRoot);
    if (!probe.production) assertK1OriginalFullStartSuffix({ beforeBytes: probe.prefix, afterBytes: ledger, attemptId: frame.attemptId,
      startedAt: new Date(probe.wall).toISOString(), completedAt: frame.pausedAt, expectedHosts: ["paypal.com", "onepay.com"] });
    const logical = await inspectPilotReadonlyRetentionBoundary(owner.config.stateRoot);
    const externalObservation = probe.production ? await revalidateProductionFullPause(probe, ledger, files, frame) : null;
    if (probe.retainedTest) {
      const c = globalThis[Symbol.for("CatalystCash.current884.runtimeTest")];
      const { verifyCurrent884OriginalFullScopedRuntimeContinuity } = await import("./test-helpers/current884-test-ledger-continuity.mjs");
      const matched = verifyCurrent884OriginalFullScopedRuntimeContinuity(c);
      if (matched.starts !== 892 || matched.retainedDateStarts?.anchor !== 2 || matched.retainedDateStarts.scoped !== 0
        || matched.activeSha256 !== hash(ledger)) fail("DAY_K2_TEST_RETAINED_FULL_METER_REFUSED");
      inspectOriginalFullHttpsInputTrace({ inputTrace: frame.inputTrace, trace: frame.trace, attemptId: frame.attemptId,
        stateRoot: owner.config.stateRoot, prefix: frame.inputPrefix, terminal: false, starts: null, bindings: probe.sourceUrls });
    }
    if(probe.retainedReference){
      const model=await import("./freshness-k1-scoped-native-reference.mjs"),baseline=model.readOriginalRetainedFullBaseline(probe.retainedReference),e=probe.fullEvidence;
      probe.retainedPrefix=await model.deriveOriginalRetainedFullPreRetentionReference({ticket:probe.retainedReference,frame,
        proofPath:request.proofPath,proofBytes:fs.readFileSync(request.proofPath,"utf8"),witnessInput:{
          attemptId:frame.attemptId,before:baseline.expectedSql,trace:frame.trace,completedAt:frame.pausedAt,
          stateRoot:owner.config.stateRoot,witnessRoot:owner.config.stateRoot,gatewayWitnessRoot:owner.config.stateRoot,
          runtimeRoot:e.runtimeRoot,runtimeRootHash:e.runtimeRootHash,...e.policies,expectedAppCommit:owner.config.appSnapshotCommit,
          provider:{kind:"ORIGINAL_FINITE_HTTPS_PREWRITE_INPUTS",inputTrace:frame.inputTrace,prefix:frame.inputPrefix},
          governedBundleRoot:e.governedBundleRoot,governedReceiptPath:e.governedReceiptPath,
          maxBundleAgeSeconds:e.governedMaxBundleAgeSeconds}});
      model.compareOriginalScopedPreRetentionReference(probe.retainedPrefix,logical.logicalState);
      model.compareOriginalScopedPreRetentionFiles({prefix:probe.retainedPrefix,files:[...files]});
    }
    // The original reader's TEMP cleanup has finished before these whole-inventory checks.
    if (inventoryDigest(k1ManagedInventory(owner.config.stateRoot)) !== inventoryDigest(files)
      || !k1Ledger(owner.config).equals(ledger)) fail("DAY_K1_FULL_PAUSE_STATE_CHANGED");
    originalFullDiagnosticProbe(request);
    probe.pause = { frame, logical, files, ledgerSha256: hash(ledger), externalObservation, observedAt: new Date().toISOString() };
    if(probe.production)create(path.join(owner.productionPrepared.evidenceRoot,"original-full-pause.json"),frame);
  } catch (error) { closePilotTestDayOwnership(probe.handle); throw error; }
}
/** Retains observations only; complete SQL/files modeling remains mandatory before any owner continuation. */
export async function completePilotK1OriginalFull(handle, binding, request, result) {
  // A failed pause guard closes its owner before the settled child is returned.
  // Preserve that original request's rejected result without reopening the owner.
  const retainedProbe = fullDiagnosticRequests.get(request);
  if (retainedProbe?.production && retainedProbe.handle === handle && retainedProbe.binding === binding
    && retainedProbe.owner.fullDiagnostic === retainedProbe) retainProductionFullInput(retainedProbe, "raw-child-observation", result);
  const probe = originalFullDiagnosticProbe(request), owner = liveOwner(handle);
  try {
    if (probe.handle !== handle || probe.binding !== binding || !probe.pause?.logical) fail("DAY_K1_FULL_SETTLEMENT_REFUSED");
    const frame = k1Data(result?.fullFrame, ["schemaVersion", "type", "nonce", "pid", "ppid", "atRestRuntimeRootHash",
      fullProtocolField(probe), "attempt", "namespace", "trace", "inputTrace", "inputPrefix", "diagnosticError", "accounting", "ledgerClosed", "released",
      "retentionAcknowledgments", "completedAt", "executionAuthority", "captureAllowed", "counted"]);
    if (result.status !== 4 || result.signal !== null || result.timedOut || result.spawnFailed || result.proofError
      || result.fullProtocolError || result.settlementUnknown || result.fullPauseCount !== 1 || result.fullFrameCount !== 1
      || frame.schemaVersion !== 1 || frame.type !== (probe.production ? "K1_ORIGINAL_FULL_OBSERVATION_PRODUCTION" : "K1_ORIGINAL_FULL_DIAGNOSTIC_TEST") || frame.nonce !== request.nonce
      || frame.pid !== result.pid || frame.ppid !== process.pid || frame.atRestRuntimeRootHash !== request.runtimeRootHash
      || json(frame[fullProtocolField(probe)]) !== json(request[fullProtocolField(probe)]) || frame.attempt?.attemptId !== probe.pause.frame.attemptId
      || frame.namespace !== path.join(owner.config.stateRoot, "artifacts", "inflight", frame.attempt.attemptId)
      || json(frame.inputPrefix) !== json(probe.pause.frame.inputPrefix)
      || frame.diagnosticError !== null || frame.ledgerClosed !== true || frame.released !== true
      || frame.retentionAcknowledgments !== 1 || frame.executionAuthority !== false || frame.captureAllowed !== false || frame.counted !== false)
      fail("DAY_K1_FULL_SETTLEMENT_REFUSED");
    if ((probe.production || probe.retainedTest) && (json(frame.trace.slice(0, probe.pause.frame.trace.length)) !== json(probe.pause.frame.trace)
      || json(frame.inputTrace.slice(0, probe.pause.frame.inputTrace.length)) !== json(probe.pause.frame.inputTrace)))
      fail("DAY_K1_FULL_PAUSE_PREFIX_CHANGED");
    const accounting = k1Data(frame.accounting, ["phase", "fullAttemptId", "attributionId", "appendedStarts", "executionAuthority"]);
    if (accounting.phase !== "CLOSED" || accounting.fullAttemptId !== frame.attempt.attemptId
      || accounting.attributionId !== frame.attempt.attemptId.slice(5).replaceAll("-", "")
      || accounting.executionAuthority !== false || !Number.isSafeInteger(accounting.appendedStarts)
      || accounting.appendedStarts < 2 || accounting.appendedStarts > 4) fail("DAY_K1_FULL_ACCOUNTING_REFUSED");
    if (!Array.isArray(frame.trace) || frame.trace.length > 256 || Buffer.byteLength(JSON.stringify([frame.trace, frame.inputTrace])) > 2 * 1024 * 1024
      || frame.trace.some((row, index) => row.index !== index || row.completed !== true)) fail("DAY_K1_FULL_TRACE_REFUSED");
    const proof = k1Data(result.proof, ["schemaVersion", "type", "installedAt", "pid", "ledgerPath", "campaign",
      "accountingModule", "maximumStarts", "openingStarts", "capRefusals"]);
    const time = value => {
      if (typeof value !== "string" || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString() !== value)
        fail("DAY_K1_FULL_CLOCK_REFUSED");
      return Date.parse(value);
    };
    const begins = frame.trace.filter(row => row.method === "beginAttempt");
    const begin = begins.length === 1 ? begins[0] : null;
    const input = k1Data(begin?.arguments?.[0], ["runKind", "epoch", "sourceIds"]);
    const attempt = k1Data(frame.attempt, ["attemptId", "runKind", "epoch", "startedAt", "registryHash", "surfaceHash", "registrySourceCount", "scopedSourceCount"]);
    const times = [probe.wall, time(proof.installedAt), time(attempt.startedAt), time(probe.pause.frame.pausedAt), time(frame.completedAt), Date.now()];
    if (times.some((at, i) => i > 0 && at < times[i - 1]) || proof.schemaVersion !== 1 || proof.type !== "anchor-child-accounting-proof"
      || proof.pid !== result.pid || proof.ledgerPath !== request.ledgerPath || proof.campaign !== "pilot-record-anchor-capture"
      || proof.accountingModule !== path.join(request.runtimeRoot, "lib/acquisition-grant-ledger.mjs")
      || proof.maximumStarts !== 4 || proof.openingStarts !== request.openingStarts || !Array.isArray(proof.capRefusals)
      || proof.capRefusals.length !== 0 || !begin || begin.arguments.length !== 1 || begin.uuids?.length !== 1
      || attempt.attemptId !== "full-" + begin.uuids[0] || begin.clocks?.length !== 1 || begin.clocks[0] !== attempt.startedAt
      || json(begin.returned) !== json(attempt) || input.runKind !== "FULL" || attempt.runKind !== "FULL"
      || input.epoch !== attempt.startedAt.slice(0, 10) || attempt.epoch !== input.epoch
      || !Array.isArray(input.sourceIds) || json([...input.sourceIds].sort()) !== json([...request.sourceIds].sort())
      || attempt.registrySourceCount !== 2 || attempt.scopedSourceCount !== 2
      || !/^[a-f0-9]{64}$/.test(attempt.registryHash) || !/^[a-f0-9]{64}$/.test(attempt.surfaceHash))
      fail("DAY_K1_FULL_PROOF_REFUSED");
    const observations = frame.trace.filter(row => row.method === "recordObservation");
    if (observations.length !== 2 || new Set(observations.map(row => row.arguments?.[1]?.sourceId)).size !== 2
      || observations.some(row => !request.sourceIds.includes(row.arguments?.[1]?.sourceId))) fail("DAY_K1_FULL_TRACE_REFUSED");
    const ledger = k1Ledger(owner.config), files = k1ManagedInventory(owner.config.stateRoot);
    const ledgerInput = { beforeBytes: probe.prefix, afterBytes: ledger, attemptId: frame.attempt.attemptId,
      startedAt: new Date(probe.wall).toISOString(), completedAt: frame.completedAt, expectedHosts: ["paypal.com", "onepay.com"] };
    if (probe.production) {
      assertK1OriginalFiniteFullStartSuffix({ ...ledgerInput, expectedSources: probe.sourceUrls,
        recordedWindow: probe.pause.externalObservation.observation.stableBindings.window });
    } else {
      assertK1OriginalFullStartSuffix(ledgerInput);
    }
    if (hash(ledger) !== probe.pause.ledgerSha256) fail("DAY_K1_FULL_AFTER_PAUSE_START_REFUSED");
    const starts = ledger.subarray(probe.prefix.length).toString("utf8").trimEnd().split("\n").map(line => JSON.parse(line));
    const finite = probe.production || probe.retainedTest;
    const inputObservation = (finite ? inspectOriginalFullHttpsInputTrace : inspectOriginalFullInputTrace)({ inputTrace: frame.inputTrace, trace: frame.trace, attemptId: frame.attempt.attemptId,
      stateRoot: owner.config.stateRoot, prefix: frame.inputPrefix, terminal: true, starts, ...(finite ? { bindings: probe.sourceUrls } : {}) });
    assertOriginalFullJournalSources(frame.inputTrace, probe.sourceUrls);
    const logical = await inspectPilotReadonlyLogicalState(owner.config.stateRoot);
    if (inventoryDigest(k1ManagedInventory(owner.config.stateRoot)) !== inventoryDigest(files)
      || !k1Ledger(owner.config).equals(ledger)) fail("DAY_K1_FULL_SETTLEMENT_STATE_CHANGED");
    for (const suffix of ["-wal", "-shm", "-journal"]) if (fs.existsSync(path.join(owner.config.stateRoot, "catalog-control.sqlite") + suffix))
      fail("DAY_K1_FULL_DATABASE_NOT_CLOSED");
    if (fs.existsSync(path.join(owner.config.stateRoot, ".run-lock"))) fail("DAY_K1_FULL_LOCK_RETAINED");
    const original = await import("./freshness-pilot-environment.mjs");
    if ((probe.production ? original.recheckOriginalPilotProductionFullBinding(binding) : await original.recheckOriginalPilotTestFullBinding(binding)) !== probe.fullEvidence) fail("DAY_K1_FULL_BINDING_CHANGED");
    const proofBefore = presenceRead(request.proofPath), fd = fs.openSync(request.proofPath, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    let proofBytes;
    try { proofBytes = fs.readFileSync(fd); } finally { fs.closeSync(fd); }
    const proofAfter = presenceRead(request.proofPath), { capRefusals: unused, ...rawProof } = proof; void unused;
    if (proofBefore.identity !== proofAfter.identity || proofBefore.sha256 !== proofAfter.sha256
      || hash(proofBytes) !== proofBefore.sha256 || canonicalCatalogJson(proofBefore.value) !== canonicalCatalogJson(rawProof))
      fail("DAY_K1_FULL_PROOF_BYTES_CHANGED");
    const e = probe.fullEvidence, { assertOriginalFullPredictionConnection } = await import("./freshness-k1-full-prediction-connection.mjs");
    if (e.runtimeRootHash !== request.runtimeRootHash) fail("DAY_K1_FULL_BINDING_CHANGED");
    const comparisonInput = { witnessInput: {
      attemptId: attempt.attemptId, before: owner.observedPreclaim.logicalState, trace: frame.trace, completedAt: frame.completedAt,
      stateRoot: owner.config.stateRoot, witnessRoot: owner.config.stateRoot, gatewayWitnessRoot: owner.config.stateRoot,
      runtimeRoot: e.runtimeRoot, runtimeRootHash: e.runtimeRootHash, ...e.policies,
      ...(probe.production ? { expectedAppCommit: owner.config.appSnapshotCommit }
        : owner.k2Test ? { expectedAppCommit: e.appSnapshotCommit } : {}),
      provider: finite ? { kind: "ORIGINAL_FINITE_HTTPS_PREWRITE_INPUTS", inputTrace: frame.inputTrace, prefix: frame.inputPrefix } : e.provider, governedBundleRoot: e.governedBundleRoot, governedReceiptPath: e.governedReceiptPath },
      originalInputs: inputObservation.originalInputs, policies: e.policies,
      logicalAtRetention: probe.pause.logical.logicalState, logicalAfter: logical.logicalState,
      filesBefore: [...owner.observedPreclaim.files], filesAtRetention: [...probe.pause.files], filesAfter: [...files],
      proofPath: request.proofPath, proofBytes: proofBytes.toString("utf8") };
    // Retain actual owner observations before composition can refuse; this is never a continuation permit.
    probe.checkEvidence(e);
    const privateRoot = probe.production ? owner.productionPrepared.evidenceRoot : e.phaseRoot ?? path.dirname(e.contextFile), privateStat = fs.lstatSync(privateRoot);
    const privateBytes = Buffer.from(JSON.stringify({ schemaVersion: 1, type: probe.production ? "ORIGINAL_FULL_COMPARISON_INPUTS_PRODUCTION_UNQUALIFIED" : "ORIGINAL_FULL_COMPARISON_INPUTS_TEST_ONLY",
      qualification: "UNQUALIFIED_OWNER_OBSERVATIONS_NOT_EXECUTION_PROOF", comparisonInput,
      executionAuthority: false, captureAllowed: false, counted: false }) + "\n");
    if (!privateStat.isDirectory() || privateStat.isSymbolicLink() || privateStat.uid !== process.getuid()
      || (privateStat.mode & 0o777) !== 0o700 || fs.realpathSync(privateRoot) !== privateRoot || privateBytes.length > 4 * 1024 * 1024)
      fail("DAY_K1_FULL_PRIVATE_INPUTS_REFUSED");
    const privateFd = fs.openSync(path.join(privateRoot, probe.production ? "original-full-production-comparison-inputs.json" : "original-full-TEST-comparison-inputs.json"),
      fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, 0o600);
    try { fs.writeFileSync(privateFd, privateBytes); fs.fsyncSync(privateFd); } finally { fs.closeSync(privateFd); }
    let comparison;
    if(probe.retainedReference){
      const model=await import("./freshness-k1-scoped-native-reference.mjs");
      const predicted=model.deriveOriginalRetainedFullPublishedReference({prefix:probe.retainedPrefix,frame,
        retentionInventory:[...probe.pause.files],proofPath:request.proofPath,proofBytes:proofBytes.toString("utf8")});
      comparison=model.compareOriginalScopedPublishedReference({reference:predicted,sql:logical.logicalState,files:[...files]});
      model.discardOriginalScopedNativeReference(probe.retainedReference);probe.retainedReference=null;
    }else comparison=await assertOriginalFullPredictionConnection(comparisonInput);
    probe.checkEvidence(e);
    originalFullDiagnosticProbe(request);
    if (probe.production) {
      const { readOriginalFullComparedModel } = await import("./freshness-k1-full-prediction-connection.mjs");
      const predicted = readOriginalFullComparedModel(comparison), prepared = owner.productionPrepared;
      const next = await collectProductionK1DayPreparation(prepared.root);
      originalFullDiagnosticProbe(request); probe.checkEvidence(e);
      const missing = next.missing.filter(code => !["PILOT_DAY_ALREADY_OWNED", "PRODUCTION_FULL_ALLOWANCE_UNAVAILABLE"].includes(code));
      if (presenceRead(owner.files.claim).sha256 !== owner.claimSha256 || missing.length
        || next.transitionFactsSha256 !== prepared.transitionFactsSha256
        || next.transitionIdentitySha256 !== prepared.transitionIdentitySha256
        || next.acquisitionLedgerSha256 !== hash(ledger)
        || next.nativeLogicalStateSha256 !== hash(JSON.stringify(predicted.sqlModel.expected))
        || inventoryDigest(k1ManagedInventory(owner.config.stateRoot)) !== inventoryDigest(files)
        || !k1Ledger(owner.config).equals(ledger) || presenceRead(request.proofPath).identity !== proofAfter.identity)
        fail("DAY_K1_PRODUCTION_FULL_CONTEXT_CHANGED");
      inspectProtectedPreclaimObservationOrigin(next.observation);
      assertObservedFiniteJournalContinuation(probe.pause.externalObservation.observation, next.observation);
      if (owner.productionContinuation) {
        owner.fullCompared = { binding, comparison, retained:Boolean(probe.retainedPrefix), attemptId: attempt.attemptId, ledgerSha256: hash(ledger),
          proofPath: request.proofPath, proofIdentity: proofAfter.identity, proofSha256: proofAfter.sha256,
          checkEvidence: probe.checkEvidence, evidence: e,
          baseline: { files, logicalState: predicted.sqlModel.expected,
            logicalStateSha256: hash(JSON.stringify(predicted.sqlModel.expected)),
            wall: owner.observedPreclaim.wall, monotonic: owner.observedPreclaim.monotonic } };
        owner.observedPhase = "FULL_RENEWAL_HANDOFF";
        owner.productionObservation = next;
      }
      return Object.freeze({ type: "original-full-production-diagnostics", status: owner.productionContinuation ? "COMPARED_PRIVATE_CONTINUATION" : "COMPARED_HOLD",
        atRestRuntimeRootHash: request.runtimeRootHash, observationProtocolHash: request.observationProtocolHash,
        attemptId: attempt.attemptId, appendedStarts: accounting.appendedStarts, retentionObserved: true,
        ownerClosed: !owner.productionContinuation, sqlAndFilesExact: true, comparison: Object.freeze({ comparedTables: comparison.comparedTables,
          artifactCount: comparison.artifactCount, zeroDeletionPredicted: comparison.zeroDeletionPredicted }),
        evidenceRoot: prepared.evidenceRoot, executionAuthority: false, captureAllowed: false, counted: false });
    }
    if (original.isOriginalPilotTestFullRenewalBinding(binding)) {
      const { readOriginalFullComparedModel } = await import("./freshness-k1-full-prediction-connection.mjs");
      const predicted = readOriginalFullComparedModel(comparison);
      if (predicted.stateRoot !== owner.config.stateRoot || predicted.attemptId !== attempt.attemptId
        || predicted.appSnapshotCommit !== owner.config.appSnapshotCommit
        || inventoryDigest(k1ManagedInventory(owner.config.stateRoot)) !== inventoryDigest(files)
        || !k1Ledger(owner.config).equals(ledger) || presenceRead(request.proofPath).identity !== proofAfter.identity)
        fail("DAY_K1_FULL_SETTLEMENT_STATE_CHANGED");
      // The SQL baseline comes only from the independently compared prediction, never the target reader.
      owner.fullCompared = { binding, comparison, retained:Boolean(probe.retainedPrefix), attemptId: attempt.attemptId, ledgerSha256: hash(ledger),
        proofPath: request.proofPath, proofIdentity: proofAfter.identity, proofSha256: proofAfter.sha256,
        checkEvidence: probe.checkEvidence, evidence: e,
        baseline: { files, logicalState: predicted.sqlModel.expected,
          logicalStateSha256: hash(JSON.stringify(predicted.sqlModel.expected)),
          wall: owner.observedPreclaim.wall, monotonic: owner.observedPreclaim.monotonic } };
      owner.observedPhase = "FULL_RENEWAL_HANDOFF";
      return Object.freeze({ type: "original-full-TEST-diagnostics", status: "COMPARED_FOR_NORMAL_RENEWAL_TEST_ONLY",
        atRestRuntimeRootHash: request.runtimeRootHash, runOverlay: request.runOverlay, attemptId: attempt.attemptId,
        appendedStarts: accounting.appendedStarts, retentionObserved: true, ownerClosed: false, sqlAndFilesExact: true,
        comparison: Object.freeze({ comparedTables: comparison.comparedTables, artifactCount: comparison.artifactCount,
          zeroDeletionPredicted: comparison.zeroDeletionPredicted }), executionAuthority: false, captureAllowed: false, counted: false });
    }
    const { deriveOriginalFullComparedUnsignedAssembly } = await import("./freshness-k1-full-native-views.mjs");
    // One new TEST evaluation instant, declared here; these are not recovered original assembly clocks.
    const generatedAt = new Date().toISOString();
    const unsignedAssembly = await deriveOriginalFullComparedUnsignedAssembly({ comparison, generatedAt,
      evaluationClocks: Array(12).fill(generatedAt), ...e.assembly });
    probe.checkEvidence(probe.fullEvidence);
    if (inventoryDigest(k1ManagedInventory(owner.config.stateRoot)) !== inventoryDigest(files)
      || !k1Ledger(owner.config).equals(ledger) || proofAfter.identity !== presenceRead(request.proofPath).identity)
      fail("DAY_K1_FULL_SETTLEMENT_STATE_CHANGED");
    originalFullDiagnosticProbe(request);
    const unsignedSummary = { schemaVersion: 1, type: "DIRECT_PRIVATE_FULL_UNSIGNED_ASSEMBLY_TEST_ONLY",
      qualification: "UNQUALIFIED_DIRECT_OBSERVATION_PENDING_CONFIGURED_ACCEPTANCE",
      route: "DIRECT_PRIVATE_FULL_COMPLETION", normalRenewalRouteConnected: false, ownerContinuationAllowed: false,
      sameAuthenticatedOwnerObserved: true, attemptId: attempt.attemptId, contextDigest: e.contextDigest,
      evaluation: { type: "NEW_DECLARED_TEST_EVALUATION_INSTANT", generatedAt, clockInputs: 12 },
      component: unsignedAssembly, executionAuthority: false, captureAllowed: false, counted: false };
    const unsignedBytes = Buffer.from(JSON.stringify(unsignedSummary) + "\n");
    if (unsignedBytes.length > 16384) fail("DAY_K1_FULL_PRIVATE_INPUTS_REFUSED");
    const unsignedFd = fs.openSync(path.join(privateRoot, "original-full-TEST-unsigned-assembly.json"),
      fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, 0o600);
    try { fs.writeFileSync(unsignedFd, unsignedBytes); fs.fsyncSync(unsignedFd); } finally { fs.closeSync(unsignedFd); }
    return Object.freeze({ type: "original-full-TEST-diagnostics", status: "DIAGNOSTIC_RETAINED_HELD",
      atRestRuntimeRootHash: request.runtimeRootHash, runOverlay: request.runOverlay, attemptId: frame.attempt.attemptId,
      appendedStarts: accounting.appendedStarts, retentionObserved: true, ownerClosed: true, sqlAndFilesExact: true,
      comparison: Object.freeze({ comparedTables: comparison.comparedTables, artifactCount: comparison.artifactCount, zeroDeletionPredicted: comparison.zeroDeletionPredicted }),
      executionAuthority: false, captureAllowed: false, counted: false, diagnostic: { request, frame, proof: result.proof,
        logicalBefore: owner.observedPreclaim.logicalState, logicalAtRetention: probe.pause.logical, logicalAfter: logical,
        filesBefore: [...owner.observedPreclaim.files], filesAtRetention: [...probe.pause.files], filesAfter: [...files] } });
  } finally {
    fullDiagnosticRequests.delete(request);
    if (owner.fullCompared?.binding !== binding || owner.observedPhase !== "FULL_RENEWAL_HANDOFF") closePilotTestDayOwnership(handle);
  }
}

/** A private same-owner association only; it cannot enroll, reserve, sign or reopen capture. */
export function assertPilotTestComparedFullRenewal(handle, binding, comparison) {
  const owner = liveOwner(handle), compared = owner.fullCompared;
  if (!compared || compared.binding !== binding || compared.comparison !== comparison
    || !["FULL_RENEWAL_HANDOFF", "FULL_RENEWAL_METER_BOUND"].includes(owner.observedPhase)) fail("DAY_K1_FULL_RENEWAL_REFUSED");
  verifyK1ManagedBaseline(observedOwnerContext(owner));
  assertObservedAuthority(owner);
  const proof = presenceRead(compared.proofPath);
  if (hash(k1Ledger(owner.config)) !== compared.ledgerSha256 || proof.identity !== compared.proofIdentity
    || proof.sha256 !== compared.proofSha256
    || json(k1Identity(owner.config)) !== json(observedOwnedContext(owner).identity)) fail("DAY_K1_FULL_RENEWAL_CONTEXT_CHANGED");
  compared.checkEvidence(compared.evidence);
}
export function readPilotTestComparedFullRenewal(handle, binding) {
  const owner = liveOwner(handle), compared = owner.fullCompared;
  assertPilotTestComparedFullRenewal(handle, binding, compared?.comparison);
  return compared.comparison;
}

export function assertPilotTestObservedCapturePhase(handle) {
  const owner = liveOwner(handle);
  if (owner.observedPreclaim) {
    verifyObservedOwnerPhase(owner, "ANCHOR_BOUND");
    fail("DAY_K1_NEXT_PHASE_NOT_QUALIFIED");
  }
}

export function consumePilotTestAnchorOwnership({ handle, config, qualification }) {
  const owner = liveOwner(handle);
  const stable = owner.domain === "PRODUCTION" && owner.fullWorkflow && qualification === null
    ? (owner.productionContinuation ? assertOriginalProductionContinuation(handle, config) : assertK1OwnedConfig(config), owner.config) : assertPilotTestDayConfinement(config, qualification);
  if (json(stable) !== json(owner.config) || owner.anchorConsumed) fail("DAY_ANCHOR_OWNERSHIP_CONSUMED_OR_FOREIGN");
  if (owner.observedPreclaim) verifyObservedOwnerPhase(owner, "ANCHOR_DIRECTORY_PREPARED");
  owner.anchorConsumed = true;
  if (owner.observedPreclaim) owner.observedPhase = "ANCHOR_RESERVED";
  return ownerAssociation(owner);
}
export function bindPilotTestAnchorSubclaim(handle) {
  const owner = liveOwner(handle);
  if (!owner.anchorConsumed || owner.anchorClaimSha256) fail("DAY_ANCHOR_SUBCLAIM_INVALID");
  if (owner.observedPreclaim) {
    verifyObservedOwnerPhase(owner, "ANCHOR_SUBCLAIM_CREATED");
    if (!owner.expectedObservedAnchor) fail("DAY_K1_ANCHOR_OPERATION_INVALID");
  }
  directory(owner.files.anchors);
  const subclaim = read(path.join(owner.files.anchors, owner.files.civilDate + ".claim.json"));
  if (!validSubclaim(subclaim, owner.value, owner.claimSha256, owner.config)) fail("DAY_ANCHOR_SUBCLAIM_INVALID");
  if (owner.observedPreclaim && (subclaim.sha256 !== owner.expectedObservedAnchor.sha256
    || presenceRead(path.join(owner.files.anchors, owner.files.civilDate + ".claim.json")).identity !== owner.expectedObservedAnchor.identity))
    fail("DAY_K1_MANAGED_STATE_CHANGED");
  owner.anchorClaimSha256 = subclaim.sha256;
  if (owner.observedPreclaim) owner.observedPhase = "ANCHOR_BOUND";
  return Object.freeze({ ...ownerAssociation(owner), anchorClaimSha256: subclaim.sha256 });
}
function validSubclaim(subclaim, claim, claimSha256, config) {
  const value = subclaim?.value;
  return value?.schemaVersion === 2 && value.type === "pilot-anchor-day-claim" && value.pid === claim.pid
    && value.civilDate === claim.civilDate && value.configSha256 === config.configSha256
    && value.signingPath === config.signingPath && value.dayOwnership?.canonicalClaimSha256 === claimSha256
    && value.dayOwnership?.claimToken === claim.claimToken
    && value.dayOwnership?.ownershipContextSha256 === claim.ownershipContextSha256
    && value.dayOwnership?.route === claim.route && value.dayOwnership?.scope === claim.scope
    && value.mode === (claim.scope === "K1_SUPERVISED_PRODUCTION_OWNERSHIP_ONLY" ? "PRODUCTION" : "QUALIFICATION")
    && value.dayOwnership?.executionAuthority === false
    && (!claim.k2 || value.delegationSha256 === claim.k2.ownedContext.delegationSha256 && value.supervisor === null
      && value.dayOwnership.k2ContextSha256 === claim.k2.contextSha256
      && value.dayOwnership.k2DelegationSha256 === claim.k2.ownedContext.delegationSha256
      && value.dayOwnership.k2FloorSha256 === claim.k2.ownedContext.floorSha256)
    && (!claim.k1
      || value.dayOwnership.k1ReceiptSha256 === claim.k1.receiptSha256
        && value.dayOwnership.k1ContextDigest === claim.k1.challenge.contextDigest && value.dayOwnership.k1Nonce === claim.k1.challenge.nonce);
}
export function inspectPilotTestSigningOwnership({ handle, journalRoot, configSha256, civilDate, attemptId = null, binding = null }) {
  const owner = liveOwner(handle);
  if (owner.observedPreclaim) {
    if (owner.fullCompared) assertPilotTestComparedFullRenewal(handle, owner.fullCompared.binding, owner.fullCompared.comparison);
    verifyK1ManagedBaseline(observedOwnerContext(owner));
    if (!owner.testSigning) fail("DAY_K1_SIGNING_NOT_QUALIFIED");
    const record = signingRecord(owner, binding);
    if (!record || !["BOUND", "RESERVED", "REQUESTED"].includes(record.phase)) fail("DAY_K1_SIGNING_PHASE_REFUSED");
  }
  if (!owner.anchorConsumed || !owner.anchorClaimSha256 || journalRoot !== owner.files.journal
    || configSha256 !== owner.config.configSha256 || civilDate !== owner.files.civilDate)
    fail("DAY_SIGNING_OWNERSHIP_INVALID");
  if (owner.value.k1 || owner.k2Test) {
    assertObservedAuthority(owner);
    if (attemptId !== owner.meteredAttemptId || attemptId === null
      || binding?.surfaceId !== "REWARDS_CATALOG"
      || !A6_PILOT_SCOPES.EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY.recordIds.includes(binding?.recordId)
      || hash(k1Ledger(owner.config)) !== owner.meteredLedgerSha256
      || json(k1Identity(owner.config)) !== json(observedOwnedContext(owner).identity)) fail("DAY_K1_SIGNING_CONTEXT_CHANGED");
  }
  directory(owner.files.anchors);
  const subclaim = read(path.join(owner.files.anchors, civilDate + ".claim.json"));
  if (subclaim?.sha256 !== owner.anchorClaimSha256
    || !validSubclaim(subclaim, owner.value, owner.claimSha256, owner.config)) fail("DAY_ANCHOR_SUBCLAIM_CHANGED");
  return Object.freeze({ ...ownerAssociation(owner), anchorClaimSha256: owner.anchorClaimSha256 });
}

/** Same private owner only; a caller cannot turn a generic ACTIVE invocation into a continuation. */
export function assertOriginalProductionContinuation(handle, config, environment = null) {
  const owner = liveOwner(handle), prepared = owner.productionPrepared;
  if (owner.domain !== "PRODUCTION" || !owner.productionContinuation || !prepared
    || ownerKeys.some(key => config[key] !== owner.config[key])
    || environment !== null && prepared.environment !== environment) fail("DAY_K1_PRODUCTION_CONTINUATION_REQUIRED");
  assertK1OwnedConfig(owner.config);
  return ownerAssociation(owner);
}
export function originalProductionContinuationContext(handle) {
  const owner = liveOwner(handle); assertOriginalProductionContinuation(handle, owner.config);
  return Object.freeze({ evidenceRoot: owner.productionPrepared.evidenceRoot,
    sourceCommit: owner.value.k1.ownedContext.projection.implementationCommit,
    contextDigest: owner.value.k1.challenge.contextDigest,
    selectionHash: owner.value.k1.ownedContext.projection.stageDigest,
    manifestDigest: owner.value.k1.ownedContext.projection.manifestDigest });
}
function assertProductionContinuationCurrent(owner) {
  assertOriginalProductionContinuation(owner.productionPrepared.ownerHandle, owner.config);
  assertPresenceAttempt(owner.productionPrepared.presenceAttempt);
  assertProductionK1ObservationCurrent(owner.productionPrepared, owner.productionObservation);
  verifyK1ManagedBaseline(observedOwnerContext(owner));
  if (hash(k1Ledger(owner.config)) !== owner.fullCompared.ledgerSha256) fail("DAY_K1_PRODUCTION_CONTEXT_CHANGED");
}
/** Fresh actual external observation after awaits. The following synchronous fence consumes no new permit. */
export async function refreshOriginalProductionContinuation(handle) {
  const owner = liveOwner(handle); assertOriginalProductionContinuation(handle, owner.config);
  const prepared = owner.productionPrepared;
  assertPilotTestComparedFullRenewal(handle, owner.fullCompared.binding, owner.fullCompared.comparison);
  const next = await collectProductionK1ExternalPreparation(prepared.root);
  assertPilotTestComparedFullRenewal(handle, owner.fullCompared.binding, owner.fullCompared.comparison);
  const missing = next.missing.filter(code => !["PILOT_DAY_ALREADY_OWNED", "PRODUCTION_FULL_ALLOWANCE_UNAVAILABLE"].includes(code));
  if (missing.length || next.transitionFactsSha256 !== prepared.transitionFactsSha256
    || next.transitionIdentitySha256 !== prepared.transitionIdentitySha256
    || next.acquisitionLedgerSha256 !== owner.fullCompared.ledgerSha256
    || next.config.configSha256 !== owner.config.configSha256) fail("DAY_K1_PRODUCTION_CONTEXT_CHANGED");
  assertObservedFiniteJournalContinuation(owner.productionObservation.observation, next.observation);
  owner.productionObservation = next; assertProductionContinuationCurrent(owner);
}

export async function captureLivenessCredential() {
  const { K1_WORKER_RELEASE_ROLE_FILES } = await import("./worker-k1-release-provider.mjs");
  const file = path.join(os.homedir(), ".config", "catalystcash", "freshness",
    K1_WORKER_RELEASE_ROLE_FILES.CATALOG_CONTROL_CAPTURE_LIVENESS_TOKEN);
  const stat = fs.lstatSync(file, { bigint: true });
  if (!stat.isFile() || stat.nlink !== 1n || stat.uid !== BigInt(process.getuid()) || (stat.mode & 0o077n)
    || stat.size < 43n || stat.size > 1024n || fs.realpathSync(file) !== file) fail("DAY_K1_LIVENESS_CREDENTIAL_UNAVAILABLE");
  const identity = ["dev", "ino", "size", "mtimeNs", "ctimeNs"].map(key => String(stat[key])).join("|");
  return { file, identity };
}

async function publishOwnedK1ScopedCaptureLiveness(handle, renewal) {
  const owner = liveOwner(handle);
  await refreshOriginalProductionContinuation(handle);
  const prepared = owner.productionPrepared;
  const observed = owner.productionObservation.observation.stableBindings;
  const { readPilotEnvironmentDescriptor } = await import("./freshness-pilot-environment.mjs");
  const descriptor = readPilotEnvironmentDescriptor(prepared.root);
  const policy = read(observed.paths.issuancePolicyFile)?.value;
  if (!policy || hash(canonicalCatalogJson(policy)) !== observed.local?.policyHash
    || descriptor.descriptorSha256 !== observed.descriptorSha256) fail("DAY_K1_LIVENESS_CONTEXT_CHANGED");
  const manifest = JSON.parse(fs.readFileSync(descriptor.capture.boundedPilotManifest, "utf8"));
  const { buildScopedCaptureLivenessReport, deliverScopedCaptureLivenessReport } = await import("./freshness-capture-liveness-report.mjs");
  const report = await buildScopedCaptureLivenessReport({ stateRoot: owner.config.stateRoot,
    civilDate: owner.files.civilDate, policy, sourceGroups: manifest.sourceGroups,
    releaseDirectories: [descriptor.anchors.currentDirectory] });
  if (report.outcome !== "SUCCEEDED" || report.attemptId !== renewal.meteredAttemptId
    || report.completedAt !== renewal.receipt.generatedAt) fail("DAY_K1_LIVENESS_OUTCOME_MISMATCH");

  const { readK1PrivateReleaseFile } = await import("./worker-k1-release-permit.mjs");
  await refreshOriginalProductionContinuation(handle);
  const credential = await captureLivenessCredential();
  if (credential.identity !== prepared.captureLivenessIdentity) fail("DAY_K1_LIVENESS_CREDENTIAL_CHANGED");
  const token = readK1PrivateReleaseFile(credential.file, 1024).toString("utf8").trim();
  const result = await deliverScopedCaptureLivenessReport({ report, policy, token });
  if (result.status !== "MATCHED") fail("DAY_K1_LIVENESS_DELIVERY_HELD");
  await refreshOriginalProductionContinuation(handle);
  owner.captureLivenessReceipt = Object.freeze(result.receipt);
  return owner.captureLivenessReceipt;
}

function registeredWorkerTuple(registration) {
  return Object.fromEntries(["releaseId", "bundleCanonicalHash", "manifestBytesHash", "planCanonicalHash",
    "controlContractHash", "enforcementBundleHash"].map(key => [key, registration[key]]));
}
function requestWorkerSuccessor(owner) {
  const prepared = owner.productionPrepared, predecessor = prepared?.workerAdoption;
  if (!owner.workerAssociationRequested || !predecessor) return null;
  const recordControl = registeredWorkerTuple(owner.testSigning.registered.registration);
  if (canonicalCatalogJson(recordControl) === canonicalCatalogJson(predecessor.expected.recordControl)) return null;
  return Object.freeze({ predecessorPacketSha256: predecessor.packetSha256,
    predecessorVersion: predecessor.expected.runtimeVersion, presenceAttemptSha256: prepared.presenceAttempt.intent.sha256,
    recordControl, requestedAt: new Date().toISOString(), expiresAt: new Date(Math.min(
      Date.parse(prepared.challenge.expiresAt), Date.parse(predecessor.expiresAt))).toISOString() });
}
/** One fixed post-intake join. Neither a packet nor this diagnostic can create or revive an owner. */
async function completeOriginalProductionWorkerAssociation(handle) {
  const owner=signingContext(handle),state=owner.testSigning,prepared=owner.productionPrepared;
  assertOriginalProductionContinuation(handle,owner.config);
  if(!state.registrationProgress||!state.registered?.registration||!state.promoted||owner.associationAttempted)
    fail("DAY_K1_WORKER_ASSOCIATION_PHASE_REFUSED");
  owner.associationAttempted=true;
  const failHeld=reason=>Object.freeze({status:"HOLD",reason,executionAuthority:false,counted:false});
  try {
    const before=inventoryDigest(k1ManagedInventory(owner.config.stateRoot)),ledger=k1Ledger(owner.config);
    const request = state.workerHandoffRequest;
    const replacement = request
      ? await waitForWorkerAdoptionReplacement(prepared.root, request.predecessorPacketSha256, request.expiresAt) : null;
    signingContext(handle);
    if (request && Date.parse(request.expiresAt) <= Date.now()) return failHeld("WORKER_ADOPTION_HANDOFF_TIMEOUT");
    const next=await collectProductionK1RegisteredAssociation(prepared.root);
    // The post-intake logical state comes from the independent registration reference, never this collector.
    signingContext(handle);verifyK1ManagedBaseline(observedOwnerContext(owner));
    const logical=await inspectPilotReadonlyLogicalState(owner.config.stateRoot);
    signingContext(handle);verifyK1ManagedBaseline(observedOwnerContext(owner));
    const continuity = request
      ? Date.parse(request.expiresAt) > Date.now()
        && workerSuccessorMatches(request, prepared.associationSuccessorContinuitySha256, next, replacement)
      : next.associationContinuitySha256 === prepared.associationContinuitySha256;
    if(inventoryDigest(k1ManagedInventory(owner.config.stateRoot))!==before||!k1Ledger(owner.config).equals(ledger)
      ||logical.logicalStateSha256!==owner.fullCompared.baseline.logicalStateSha256
      ||next.acquisitionLedgerSha256!==hash(ledger)
      ||next.config.configSha256!==owner.config.configSha256 || !continuity
      ||next.associationIdentitySha256!==prepared.associationIdentitySha256)
      fail("DAY_K1_WORKER_ASSOCIATION_CONTEXT_CHANGED");
    assertPresenceAttempt(prepared.presenceAttempt);
    assertProductionK1ObservationCurrent(prepared,next);
    assertObservedFiniteJournalContinuation(owner.productionObservation.observation, next.observation);
    const missing=next.missing.filter(code=>!["PILOT_DAY_ALREADY_OWNED","PRODUCTION_FULL_ALLOWANCE_UNAVAILABLE"].includes(code));
    const registration=state.registered.registration;
    const exactTuple=registeredWorkerTuple(registration);
    if(missing.length||typeof next.adoptionPacketSha256!=="string"||!/^[a-f0-9]{64}$/.test(next.adoptionPacketSha256)
      ||canonicalCatalogJson(next.registeredNativeContext)!==canonicalCatalogJson(registration)
      ||canonicalCatalogJson(next.adoptedWorkerRecordControl)!==canonicalCatalogJson(exactTuple))
      return failHeld("INDEPENDENT_EXACT_WORKER_ASSOCIATION_UNAVAILABLE");
    owner.workerAssociation={observation:next,tuple:exactTuple,adoptionPacketSha256:next.adoptionPacketSha256,
      continuitySha256: next.associationContinuitySha256};
    return Object.freeze({status:"MATCHED",recordControl:exactTuple,adoptionPacketSha256:next.adoptionPacketSha256,
      nativeRegistrationIndependentlyCompared:true,executionAuthority:false,counted:false});
  } catch(error) {
    return failHeld(typeof error?.code==="string"?error.code:"WORKER_ASSOCIATION_UNAVAILABLE");
  }
}

// Original fixed selector consumes this once. No public JSON diagnostic, caller
// callback or TEST owner can enter this production-domain connection.
const originalScopedOwners=new Map(),originalScopedOperations=new WeakMap();
function scopedOperation(token,phases){
  const operation=originalScopedOperations.get(token);
  if(!operation||!phases.includes(operation.phase)||liveOwner(operation.handle)!==operation.owner
    ||operation.owner.observedPhase!=="SCOPED_ATTEMPTED")fail("DAY_K1_SCOPED_PHASE_REFUSED");
  assertPresenceAttempt(operation.owner.productionPrepared.presenceAttempt);
  validateK1PresenceChallenge(operation.owner.value.k1.challenge,new Date());
  return operation;
}
async function refreshOriginalScopedExternal(operation, acquisition = null){
  const owner=liveOwner(operation.handle),prepared=owner.productionPrepared;
  const ledger=k1Ledger(owner.config),next=await collectProductionK1RegisteredAssociation(prepared.root);
  scopedOperation(operation.token,["PREPARING","DISPATCHING","PAUSED","ACKNOWLEDGED","SETTLED","COMPARED","CLEANED","REPORTED"]);
  const missing=next.missing.filter(code=>!["PILOT_DAY_ALREADY_OWNED","PRODUCTION_FULL_ALLOWANCE_UNAVAILABLE"].includes(code));
  if(missing.length||next.config.configSha256!==owner.config.configSha256
    ||next.associationContinuitySha256!==owner.workerAssociation.continuitySha256
    ||next.associationIdentitySha256!==prepared.associationIdentitySha256
    ||next.acquisitionLedgerSha256!==hash(ledger)||!k1Ledger(owner.config).equals(ledger)
    ||canonicalCatalogJson(next.adoptedWorkerRecordControl)!==canonicalCatalogJson(owner.workerAssociation.tuple)
    ||next.adoptionPacketSha256!==owner.workerAssociation.adoptionPacketSha256
    ||canonicalCatalogJson(next.registeredNativeContext)!==canonicalCatalogJson(owner.testSigning.registered.registration))
    fail("DAY_K1_SCOPED_EXTERNAL_CONTEXT_CHANGED");
  assertProductionK1ObservationCurrent(prepared,next);
  const previous = operation.externalObservation ?? owner.workerAssociation.observation;
  assertObservedFiniteJournalContinuation(previous.observation, next.observation, acquisition && {
    phase: "scoped", windowId: next.observation.stableBindings.window.window.windowId,
    sources: operation.request.sourceUrls, ...acquisition,
  });
  operation.externalObservation=next;
}
async function armOriginalProductionScopedConnection(handle){
  const owner=signingContext(handle),state=owner.testSigning;
  if(owner.domain!=="PRODUCTION"||!owner.workerAssociation||!state.registrationProgress||!state.promoted
    ||!state.registered?.reference||owner.scopedAttempted||originalScopedOwners.has(owner.config.stateRoot))
    fail("DAY_K1_SCOPED_ARM_REFUSED");
  const operation={handle,owner,token:Object.freeze({}),phase:"ARMED",beforeLedger:k1Ledger(owner.config),
    reference:null,prefix:null,pause:null,comparison:null,result:null};
  originalScopedOperations.set(operation.token,operation);originalScopedOwners.set(owner.config.stateRoot,operation);
  return operation;
}
/** Capability query only; data cannot arm an original owner or open the production path. */
export function isPilotK1OriginalScopedConnectionArmed(handle){
  const owner=owners.get(handle);
  return arguments.length===1&&owner?.active===true&&owner.domain==="PRODUCTION"
    &&originalScopedOwners.get(owner.config.stateRoot)?.handle===handle
    &&originalScopedOwners.get(owner.config.stateRoot)?.phase==="ARMED";
}
/** Only the live original owner can hand its armed token to the fixed selector. */
export function readPilotK1OriginalScopedPreparedTicket(handle){
  const owner=signingContext(handle),operation=originalScopedOwners.get(owner.config.stateRoot);
  if(arguments.length!==1||owner.domain!=="PRODUCTION"||operation?.handle!==handle||operation.phase!=="ARMED")
    fail("DAY_K1_SCOPED_ORIGINAL_OWNER_REQUIRED");
  return operation.token;
}
export function assertPilotK1OriginalScopedPreparedTicket(token){
  const operation=originalScopedOperations.get(token);
  if(arguments.length!==1||!operation||operation.phase!=="ARMED"||signingContext(operation.handle)!==operation.owner)
    fail("DAY_K1_SCOPED_ORIGINAL_OWNER_REQUIRED");
}
/** Called only with the opaque original owner ticket, after independent admission and context write. */
export async function takePilotK1OriginalScopedProductionDispatch(token,input){
  const operation=originalScopedOperations.get(token);
  if(arguments.length!==2||!operation||operation.phase!=="ARMED"
    ||liveOwner(operation.handle)!==operation.owner||operation.owner.domain!=="PRODUCTION")
    fail("DAY_K1_SCOPED_ORIGINAL_OWNER_REQUIRED");
  const data=k1Data(input,["stage","authority","expected","contextFile"]);
  const {stage,authority,expected,contextFile}=JSON.parse(JSON.stringify(copyOriginalFullInputData(data)));
  if(authority.stateRoot!==operation.owner.config.stateRoot)fail("DAY_K1_SCOPED_ORIGINAL_OWNER_REQUIRED");
  const owner=operation.owner,state=owner.testSigning,projection=owner.value.k1.ownedContext.projection;
  const runtimeRoot=path.join(stage.directory,"runtime");
  if(authority.mode!=="SUPERVISED"||stage.selectionHash!==projection.stageDigest||stage.manifestDigest!==projection.manifestDigest
    ||expected.selectionHash!==stage.selectionHash||expected.occurrence!=="daily:"+owner.files.civilDate
    ||expected.owner!==owner.config.ownerPrincipalId||expected.ownerEpoch!==owner.config.ownerEpoch
    ||stage.candidate.rootHash!==state.runtimeRootHash||!stage.productionPackage
    ||authority.runtimeRootHash!==state.runtimeRootHash||authority.manifestDigest!==stage.manifestDigest
    ||authority.ledgerPath!==owner.config.ledgerPath||authority.appSnapshotCommit!==owner.config.appSnapshotCommit
    ||authority.scope!=="EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY")fail("DAY_K1_SCOPED_BINDING_REFUSED");
  const contextDirectory=path.dirname(contextFile);
  if(path.dirname(contextDirectory)!==owner.config.stateRoot||!path.basename(contextDirectory).startsWith(".scoped-context-")
    ||path.basename(contextFile)!=="context.json"||fs.readdirSync(contextDirectory).join()!=="context.json")
    fail("DAY_K1_SCOPED_CONTEXT_FILE_REFUSED");
  const context=presenceRead(contextFile);
  if(context.sha256!==hash(JSON.stringify(expected)))fail("DAY_K1_SCOPED_CONTEXT_FILE_REFUSED");
  // Exact fixed executor-owned additions only, before the original native process exists.
  advanceK1ManagedBaseline(observedOwnerContext(owner),[[contextFile,context]],[owner.config.stateRoot,contextDirectory]);
  // The fixed context write is now independently accounted for; reapply every original signing/claim fence.
  assertPilotK1OriginalScopedPreparedTicket(token);
  const before=await inspectPilotReadonlyLogicalState(owner.config.stateRoot);
  signingContext(operation.handle);verifyK1ManagedBaseline(observedOwnerContext(owner));
  if(before.logicalStateSha256!==owner.fullCompared.baseline.logicalStateSha256||!k1Ledger(owner.config).equals(operation.beforeLedger))
    fail("DAY_K1_SCOPED_BASELINE_CHANGED");
  const {prepareOriginalScopedNativeReference}=await import("./freshness-k1-scoped-native-reference.mjs");
  operation.reference=prepareOriginalScopedNativeReference({registration:state.registered.reference,beforeFiles:[...owner.fullCompared.baseline.files]});
  preserveK1ReplaySnapshot(owner,"before-scoped",owner.fullCompared.baseline.files);
  const table=state.registered.reference.expectedSql.tables.find(value=>value.name==="sources");
  const records=table.rows.map(([,cells])=>Object.fromEntries(table.columns.map((column,index)=>
    [column.name,cells[index][0]==="text"?Buffer.from(cells[index][1],"hex").toString("utf8"):null])));
  const pilot=JSON.parse(fs.readFileSync(stage.manifestFile));
  const sourceUrls=pilot.sourceGroups.map(group=>{
    const found=records.map(row=>({sourceId:row.source_id,definition:JSON.parse(row.registry_json)}))
      .filter(row=>row.definition.urls.length===1&&row.definition.urls[0].url===group.sourceUrl);
    if(found.length!==1)fail("DAY_K1_SCOPED_SOURCE_SCOPE_REFUSED");
    return {sourceId:found[0].sourceId,url:group.sourceUrl};
  });
  operation.contextFile=contextFile;operation.contextDirectory=contextDirectory;operation.runtimeRoot=runtimeRoot;
  operation.stage=stage;operation.authority=authority;operation.expected=Object.freeze({...expected});
  operation.request=Object.freeze({schemaVersion:1,domain:"ORIGINAL_SCOPED_PRODUCTION_OBSERVATION_V1",
    runtimeRoot,runtimeRootHash:stage.candidate.rootHash,stateRoot:owner.config.stateRoot,ledgerPath:owner.config.ledgerPath,
    sourceIds:sourceUrls.map(row=>row.sourceId),sourceUrls,nonce:crypto.randomBytes(32).toString("hex"),
    openingStarts:operation.beforeLedger.toString("utf8").trim().split("\n").length,
    observationProtocolHash:stage.productionPackage.observationProtocolHash,scopedOccurrence:operation.expected,
    canonicalClaimSha256:owner.claimSha256});
  // All FULL capture/signing/registrar entrypoints now fail their existing phase guard permanently.
  owner.scopedAttempted=true;owner.observedPhase="SCOPED_ATTEMPTED";operation.phase="PREPARING";
  await refreshOriginalScopedExternal(operation);
  operation.phase="DISPATCHING";
  return Object.freeze({token:operation.token,request:operation.request});
}
function scopedFrame(operation,frame,wrapperPid,nativePid){
  const value=k1Data(frame,Object.keys(frame));
  if(value.schemaVersion!==1||value.nonce!==operation.request.nonce||value.pid!==nativePid||value.ppid!==wrapperPid
    ||value.atRestRuntimeRootHash!==operation.request.runtimeRootHash
    ||value.observationProtocolHash!==operation.request.observationProtocolHash
    ||value.canonicalClaimSha256!==operation.owner.claimSha256
    ||canonicalCatalogJson(value.scopedOccurrence)!==canonicalCatalogJson(operation.expected)
    ||value.executionAuthority!==false)fail("DAY_K1_SCOPED_CHILD_FRAME_REFUSED");
  return value;
}
// A read-only accounting fence, used before ACK and settlement. Signature authentication belongs
// to the branded reference; this proves its exact native receipts against the original ledger prefix.
function originalScopedLedgerSuffix(operation,after,frame,bindings){
  const before=operation.beforeLedger,end=frame.pausedAt??frame.completedAt;
  const recordedWindow = operation.externalObservation?.observation.stableBindings.window;
  if(!Buffer.isBuffer(after)||!after.subarray(0,before.length).equals(before)||after.at(-1)!==10
    ||!Array.isArray(bindings)||bindings.length!==2||typeof end!=="string"
    ||!Number.isFinite(Date.parse(end))||new Date(end).toISOString()!==end)fail("DAY_K1_SCOPED_LEDGER_REFUSED");
  const text=after.subarray(before.length).toString("utf8"),lines=text.split("\n");
  if(lines.pop()!==""||lines.length!==2)fail("DAY_K1_SCOPED_LEDGER_REFUSED");
  const used=new Set(),suffix=[];let offset=before.length;
  for(const line of lines){
    const row=JSON.parse(line),bytes=Buffer.from(line+"\n");
    const entry=bindings.find(entry=>{
      const binding=entry.binding,group=operation.request.sourceUrls.findIndex(source=>source.sourceId===binding?.sourceId);
      return group>=0&&row.campaign===a6PilotScopeCampaign("EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY",group);
    });
    const binding=entry?.binding,d=binding?.dispatches?.[0],source=operation.request.sourceUrls.find(source=>source.sourceId===binding?.sourceId);
    if(!binding||!d||!source||used.has(source.sourceId)||binding.dispatches.length!==1)fail("DAY_K1_SCOPED_LEDGER_REFUSED");
    const receipt=copyOriginalScopedCumulativeReceipt({ledgerPath:d.ledgerPath,offset:d.offset,recordHash:d.recordHash,request:d.request},
      {attemptId:frame.attempt.attemptId,sourceId:source.sourceId,url:source.url});
    const acquisition = assertK1OriginalFiniteStart(row, { recordedWindow, phase: "scoped", initialUrl: source.url });
    if(row.type!=="START" || acquisition.ordinal !== 1 || acquisition.url !== source.url
      ||row.host!==new URL(source.url).hostname||row.transport!=="watcher-pinned-https:"+hash(JSON.stringify(receipt.request))
      ||receipt.ledgerPath!==operation.owner.config.ledgerPath||receipt.offset!==offset||receipt.recordHash!==hash(bytes)
      ||receipt.request.manifestDigest!==operation.authority.manifestDigest||receipt.request.appSnapshotCommit!==operation.owner.config.appSnapshotCommit
      ||typeof row.at!=="string"||!Number.isFinite(Date.parse(row.at))||new Date(row.at).toISOString()!==row.at
      ||row.at<frame.attempt.startedAt||row.at>end
      ||line!==JSON.stringify({type:"START",at:row.at,campaign:row.campaign,host:row.host,transport:row.transport,acquisition}))
      fail("DAY_K1_SCOPED_LEDGER_REFUSED");
    used.add(source.sourceId);suffix.push(row);offset+=bytes.length;
  }
  if(offset!==after.length)fail("DAY_K1_SCOPED_LEDGER_REFUSED");
  return suffix;
}
/** Parent authenticates direct child lineage; an ACK records a compared pause, never permission. */
export async function observePilotK1OriginalScopedProductionPause(token,frame,wrapperPid,nativePid){
  const operation=scopedOperation(token,["DISPATCHING"]),value=scopedFrame(operation,frame,wrapperPid,nativePid);
  if(value.type!=="K1_ORIGINAL_SCOPED_RETENTION_PAUSE_PRODUCTION"||operation.pause)fail("DAY_K1_SCOPED_PAUSE_REFUSED");
  operation.phase="PAUSED";
  const {verifyOriginalScopedObservedWitnesses}=await import("./freshness-k1-scoped-witness-inputs.mjs");
  const model=await import("./freshness-k1-scoped-native-reference.mjs");
  const witnesses=await verifyOriginalScopedObservedWitnesses({registration:operation.owner.testSigning.registered.reference,frame:value});
  const prefix=await model.deriveOriginalScopedPreRetentionReference({ticket:operation.reference,frame:value,witnesses});
  const ledger=k1Ledger(operation.owner.config),files=k1ManagedInventory(operation.owner.config.stateRoot);
  const starts = originalScopedLedgerSuffix(operation,ledger,value,prefix.dispatchBindings);
  const logical=await inspectPilotReadonlyRetentionBoundary(operation.owner.config.stateRoot);
  model.compareOriginalScopedPreRetentionReference(prefix,logical.logicalState);
  model.compareOriginalScopedPreRetentionFiles({prefix,files:[...files]});
  if(!k1Ledger(operation.owner.config).equals(ledger)||inventoryDigest(k1ManagedInventory(operation.owner.config.stateRoot))!==inventoryDigest(files))
    fail("DAY_K1_SCOPED_PAUSE_CHANGED");
  operation.pause={frame:value,files,logical,ledger};operation.prefix=prefix;operation.witnesses=witnesses;
  create(path.join(operation.owner.productionPrepared.evidenceRoot,"original-scoped-pause.json"),value);
  create(path.join(operation.owner.productionPrepared.evidenceRoot,"original-scoped-pause-state.json"),{
    schemaVersion:1,type:"ORIGINAL_SCOPED_PAUSE_COMPARISON_DATA",logicalState:logical.logicalState,files:[...files],
    executionAuthority:false,counted:false});
  await refreshOriginalScopedExternal(operation, { attemptId: value.attempt.attemptId, pausedAt: value.pausedAt, starts });
  if(!k1Ledger(operation.owner.config).equals(ledger)||inventoryDigest(k1ManagedInventory(operation.owner.config.stateRoot))!==inventoryDigest(files))
    fail("DAY_K1_SCOPED_PAUSE_CHANGED");
  operation.phase="ACKNOWLEDGED";
  return Object.freeze({schemaVersion:1,type:"K1_ORIGINAL_SCOPED_RETENTION_OBSERVED_PRODUCTION",nonce:operation.request.nonce,attemptId:value.attemptId});
}
/** A settled, uniquely observed child must match every predicted table/file and exact ledger suffix. */
export async function completePilotK1OriginalScopedProductionDispatch(token,input){
  const operation=scopedOperation(token,["ACKNOWLEDGED"]);
  const {frame,status,signal,wrapperPid,nativePid}=k1Data(input,["frame","status","signal","wrapperPid","nativePid"]);
  const value=scopedFrame(operation,frame,wrapperPid,nativePid);
  if(status!==0||signal!==null||value.type!=="K1_ORIGINAL_SCOPED_OBSERVATION_PRODUCTION")
    fail("DAY_K1_SCOPED_CHILD_UNSETTLED");
  operation.phase="SETTLED";
  const owner=operation.owner,after=k1Ledger(owner.config);
  if(!after.equals(operation.pause.ledger))fail("DAY_K1_SCOPED_AFTER_PAUSE_START_REFUSED");
  const bindings=value.trace.find(row=>row.method==="writeArtifact"&&row.arguments?.[1]==="bounded-dispatch-bindings.json")?.arguments[2];
  if(canonicalCatalogJson(bindings)!==canonicalCatalogJson(operation.prefix.dispatchBindings))fail("DAY_K1_SCOPED_LEDGER_REFUSED");
  const suffix=originalScopedLedgerSuffix(operation,after,value,operation.prefix.dispatchBindings);
  inspectOriginalScopedHttpsInputTrace({inputTrace:value.inputTrace,trace:value.trace,attemptId:value.attempt.attemptId,
    stateRoot:owner.config.stateRoot,prefix:value.inputPrefix,terminal:true,starts:suffix,bindings:operation.request.sourceUrls});
  const model=await import("./freshness-k1-scoped-native-reference.mjs");
  const predicted=model.deriveOriginalScopedPublishedReference({prefix:operation.prefix,frame:value,retentionInventory:[...operation.pause.files]});
  const files=k1ManagedInventory(owner.config.stateRoot),logical=await inspectPilotReadonlyLogicalState(owner.config.stateRoot);
  operation.comparison=model.compareOriginalScopedPublishedReference({reference:predicted,sql:logical.logicalState,files:[...files]});
  if(!k1Ledger(owner.config).equals(after)||inventoryDigest(k1ManagedInventory(owner.config.stateRoot))!==inventoryDigest(files))
    fail("DAY_K1_SCOPED_RESULT_CHANGED");
  await refreshOriginalScopedExternal(operation);
  if(!k1Ledger(owner.config).equals(after)||inventoryDigest(k1ManagedInventory(owner.config.stateRoot))!==inventoryDigest(files))
    fail("DAY_K1_SCOPED_RESULT_CHANGED");
  operation.phase="COMPARED";operation.nativeFrame=value;operation.predicted=predicted;
  owner.fullCompared.baseline={...owner.fullCompared.baseline,files,logicalState:logical.logicalState,logicalStateSha256:logical.logicalStateSha256};
  owner.scopedCompared={operation,ledgerSha256:hash(after),logicalStateSha256:logical.logicalStateSha256};
  create(path.join(owner.productionPrepared.evidenceRoot,"original-scoped-terminal.json"),value);
  create(path.join(owner.productionPrepared.evidenceRoot,"original-scoped-compared-state.json"),{
    schemaVersion:1,type:"ORIGINAL_SCOPED_COMPARED_HISTORICAL_DATA",logicalAfter:logical.logicalState,files:[...files],
    ledgerSha256:hash(after),civilDate:owner.value.civilDate,canonicalClaimSha256:owner.claimSha256,
    runtimeRootHash:operation.request.runtimeRootHash,appSnapshotCommit:owner.config.appSnapshotCommit,
    executionAuthority:false,counted:false});
  retainedK1ScopedModels.set(owner.config.stateRoot,{comparison:operation.comparison,ledger:Buffer.from(after),
    civilDate:owner.value.civilDate,appSnapshotCommit:owner.config.appSnapshotCommit,
    runtimeRootHash:operation.runtimeRoot===operation.request.runtimeRoot?operation.request.runtimeRootHash:null,
    ownerPrincipalId:owner.config.ownerPrincipalId,ownerEpoch:owner.config.ownerEpoch});
  return Object.freeze({type:"ORIGINAL_SCOPED_CHILD_SQL_FILES_COMPARED",attemptId:value.attempt.attemptId,
    canonicalClaimSha256:owner.claimSha256,appendedStarts:2,provenance:predicted.provenance,executionAuthority:false,counted:false});
}
/** The fixed executor removes exactly its context directory after comparison. Failure never revives earlier phases. */
export function finishPilotK1OriginalScopedContextCleanup(token){
  const operation=scopedOperation(token,["COMPARED"]),owner=operation.owner,before=new Map(owner.fullCompared.baseline.files);
  if(fs.existsSync(operation.contextDirectory))fail("DAY_K1_SCOPED_CONTEXT_RETAINED");
  before.delete(operation.contextFile);before.delete(operation.contextDirectory);
  const after=k1ManagedInventory(owner.config.stateRoot),root=owner.config.stateRoot;
  const prior=before.get(root),current=after.get(root);
  if(!prior||!current||json(prior.identity.slice(0,4))!==json(current.identity.slice(0,4)))fail("DAY_K1_SCOPED_CONTEXT_CLEANUP_CHANGED");
  before.set(root,current);
  if(inventoryDigest(before)!==inventoryDigest(after)||hash(k1Ledger(owner.config))!==owner.scopedCompared.ledgerSha256)
    fail("DAY_K1_SCOPED_CONTEXT_CLEANUP_CHANGED");
  owner.fullCompared.baseline.files=after;operation.phase="CLEANED";
}
export function abortPilotK1OriginalScopedProductionDispatch(token){
  const operation=originalScopedOperations.get(token);if(!operation)fail("DAY_K1_SCOPED_PHASE_REFUSED");
  operation.phase="FAILED";operation.owner.active=false;
  originalScopedOwners.delete(operation.owner.config.stateRoot);
  if(operation.reference){const reference=operation.reference;operation.reference=null;
    return import("./freshness-k1-scoped-native-reference.mjs").then(module=>module.discardOriginalScopedNativeReference(reference));}
}
// The compiler may open/checkpoint SQLite; it may change no logical row or other managed file.
// Compare against the independently derived native result retained by this same private owner.
async function compareOriginalScopedPostCompiler(operation,result){
  const owner=operation.owner;
  scopedOperation(operation.token,["CLEANED"]);
  if(result?.mode!=="PRODUCTION_SCOPED_RUN"||!owner.scopedCompared||result.execution?.ok!==true
    ||result.execution.code!==0||result.execution.attemptId!==operation.nativeFrame.attempt.attemptId
    ||canonicalCatalogJson(result.execution.scopedOccurrence)!==canonicalCatalogJson(operation.expected)
    ||result.selectionHash!==operation.expected.selectionHash||result.admission?.authorityHash!==await a6UnsignedAuthorityHash(operation.authority)
    ||result.authorityEvidence?.admissionCanonicalHash!==result.admission.authorityHash
    ||result.authorityEvidence?.executionCanonicalHash!==result.admission.authorityHash
    ||result.authorityEvidence?.executionBytesHash!==operation.expected.authorityHash
    ||result.ledger?.before?.sha256!==hash(operation.beforeLedger)||result.ledger?.after?.sha256!==owner.scopedCompared.ledgerSha256
    ||result.ledger.appended!==2)fail("DAY_K1_SCOPED_ORIGINAL_RESULT_REQUIRED");
  if(result.compilation?.ok===true&&(!countedInventoryMatches(result.compilation,result,"EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY")
    ||result.compilation.accounting.recordDenominator!==341
    ||result.compilation.nativeReleaseId!==owner.testSigning.registered.registration.releaseId
    ||canonicalCatalogJson(result.compilation.provenance)!==canonicalCatalogJson(operation.predicted.provenance)))
    fail("DAY_K1_SCOPED_COMPILER_ASSOCIATION_REFUSED");
  const logical=await inspectPilotReadonlyLogicalState(owner.config.stateRoot),files=k1ManagedInventory(owner.config.stateRoot);
  if(canonicalCatalogJson(logical.logicalState)!==canonicalCatalogJson(operation.predicted.expectedSql)
    ||hash(k1Ledger(owner.config))!==owner.scopedCompared.ledgerSha256)fail("DAY_K1_SCOPED_POSTCOMPILER_CHANGED");
  const before=owner.fullCompared.baseline.files,root=owner.config.stateRoot,db=new Set(["catalog-control.sqlite","catalog-control.sqlite-wal","catalog-control.sqlite-shm"]);
  for(const[name,entry]of files){
    const prior=before.get(name);
    if(name===root){if(!prior||canonicalCatalogJson(entry.identity.slice(0,4))!==canonicalCatalogJson(prior.identity.slice(0,4)))fail("DAY_K1_SCOPED_POSTCOMPILER_CHANGED");}
    else if(path.dirname(name)===root&&db.has(path.basename(name))){
      if(entry.kind!=="file"||entry.identity[2]!==String(process.getuid())||entry.identity[4]!=="1"||(Number(entry.identity[3])&0o777)!==0o600
        ||prior&&canonicalCatalogJson(entry.identity.slice(0,5))!==canonicalCatalogJson(prior.identity.slice(0,5)))fail("DAY_K1_SCOPED_POSTCOMPILER_CHANGED");
    }else if(!prior||canonicalCatalogJson(entry)!==canonicalCatalogJson(prior))fail("DAY_K1_SCOPED_POSTCOMPILER_CHANGED");
  }
  for(const[name]of before)if(!files.has(name)&&!(path.dirname(name)===root&&db.has(path.basename(name))&&path.basename(name)!=="catalog-control.sqlite"))
    fail("DAY_K1_SCOPED_POSTCOMPILER_CHANGED");
  if(!files.has(path.join(root,"catalog-control.sqlite"))
    ||files.has(path.join(root,"catalog-control.sqlite-wal"))!==files.has(path.join(root,"catalog-control.sqlite-shm")))fail("DAY_K1_SCOPED_POSTCOMPILER_CHANGED");
  owner.fullCompared.baseline={...owner.fullCompared.baseline,files};
  await refreshOriginalScopedExternal(operation);
  if(inventoryDigest(k1ManagedInventory(root))!==inventoryDigest(files)||hash(k1Ledger(owner.config))!==owner.scopedCompared.ledgerSha256)
    fail("DAY_K1_SCOPED_POSTCOMPILER_CHANGED");
}
async function runOriginalProductionScopedConnection(handle,daily){
  const operation=await armOriginalProductionScopedConnection(handle);
  try{
    const result=await daily.runScoped();
    if(operation.phase!=="CLEANED"||!operation.owner.scopedCompared||result?.mode!=="PRODUCTION_SCOPED_RUN")
      fail("DAY_K1_SCOPED_ORIGINAL_RESULT_REQUIRED");
    await compareOriginalScopedPostCompiler(operation,result);
    // Preserve ordinary JSON descriptor objects for the existing closed inventory contract.
    // Descriptor-only copying rejects behavior before serialization; recursively freeze the private result.
    const freeze=value=>{if(value&&typeof value==="object"){Object.values(value).forEach(freeze);Object.freeze(value);}return value;};
    const retained=freeze(JSON.parse(JSON.stringify(copyOriginalFullInputData(result))));
    operation.result=retained;operation.phase="REPORTED";
    operation.owner.scopedDay={operation,runReceipt:retained,allocation:daily.allocation,runProgress:false,verdict:null,verdictProgress:false};
    return retained;
  }finally{
    originalScopedOwners.delete(operation.owner.config.stateRoot);
    if(operation.reference){const model=await import("./freshness-k1-scoped-native-reference.mjs");model.discardOriginalScopedNativeReference(operation.reference);operation.reference=null;}
  }
}

// Fixed original-writer operations. Only a running authenticated confined TEST signing ticket
// can arm these private owner fields; caller data never registers a baseline or writer identity.
const signingOperations = new WeakMap();
const signingIds = A6_PILOT_SCOPES.EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY.recordIds;
function signingContext(handle, ticket = null) {
  const owner = liveOwner(handle), state = owner.testSigning;
  if (!state || state.failed || state.pending || ticket !== null && state.ticket !== ticket) fail("DAY_K1_SIGNING_PHASE_REFUSED");
  assertPilotTestComparedFullRenewal(handle, owner.fullCompared.binding, owner.fullCompared.comparison);
  if(state.renewalReceipt)assertOriginalPilotAnchorReceipt(state.renewalReceipt);
  return owner;
}
function signingRecord(owner, binding) {
  const record = owner.testSigning?.records.get(binding?.recordId);
  if (!record || json(record.request.binding) !== json(binding) || owner.testSigning.failed) fail("DAY_K1_SIGNING_REQUEST_REFUSED");
  return record;
}
export async function armPilotTestObservedSigning(ticket) {
  const original = await import("./freshness-pilot-environment.mjs");
  const context = await original.readOriginalPilotTestSigningContext(ticket), owner = liveOwner(context.owner);
  if (owner.domain === "PRODUCTION" && (!owner.productionContinuation || context.domain !== "PRODUCTION")) fail("DAY_K1_SIGNING_PHASE_REFUSED");
  if (owner.testSigning || owner.observedPhase !== "FULL_RENEWAL_METER_BOUND" || !owner.fullCompared)
    fail("DAY_K1_SIGNING_PHASE_REFUSED");
  assertPilotTestComparedFullRenewal(context.owner, owner.fullCompared.binding, owner.fullCompared.comparison);
  owner.testSigning = { ticket, ...context, failed: false, pending: null, records: new Map(), release: null };
}
export function failPilotTestObservedSigning(handle) {
  const owner = owners.get(handle);
  if (owner?.testSigning) {
    owner.testSigning.failed = true; owner.active = false;
    if (owner.testSigning.pending) signingOperations.delete(owner.testSigning.pending);
    owner.testSigning.pending = null;
  }
}
export function bindPilotTestObservedSigningRequest(handle, ticket, request) {
  const owner = signingContext(handle, ticket), state = owner.testSigning;
  if (![0, 1].includes(request.index) || state.records.size >= 2 || state.records.has(request.binding?.recordId)
    || [...state.records.values()].some(record => record.request.index === request.index)
    || !signingIds.includes(request.binding?.recordId) || request.binding.surfaceId !== "REWARDS_CATALOG"
    || request.approvedAt !== state.generatedAt || request.resolution.errors.length || request.resolution.warnings.length
    || request.resolution.resolvedAssertions !== request.binding.assertions.length || request.binding.sources.length !== 1)
    fail("DAY_K1_SIGNING_REQUEST_REFUSED");
  const first = [...state.records.values()][0]?.request;
  if (first && (request.recordContractHash !== first.recordContractHash
    || json(request.bridge.document) !== json(first.bridge.document))) fail("DAY_K1_SIGNING_REQUEST_REFUSED");
  state.records.set(request.binding.recordId, { request, phase: "BOUND", acknowledgement: null });
}
function signingOperation(handle, kind, record, extra = {}) {
  const owner = signingContext(handle), token = Object.freeze({});
  const operation = { owner, handle, kind, record, before: new Map(owner.fullCompared.baseline.files), ...extra };
  owner.testSigning.pending = token; signingOperations.set(token, operation); return token;
}
function pendingSigningOperation(token, kind) {
  const operation = signingOperations.get(token);
  if (!operation || operation.kind !== kind || operation.owner.testSigning?.pending !== token
    || operation.owner.testSigning.failed || !operation.owner.active) fail("DAY_K1_SIGNING_OPERATION_REFUSED");
  liveOwner(operation.handle); return operation;
}
export function abortPilotTestObservedSigningOperation(token) {
  const operation = signingOperations.get(token);
  if(operation){
    try{if(operation.reference)discardOriginalFullRegistrationReference(operation.reference);}
    finally{operation.owner.testSigning.failed=true;operation.owner.testSigning.pending=null;
      operation.owner.active=false;signingOperations.delete(token);}
  }
}
function completeSigningOperation(token, kind, witness, file) {
  const operation = pendingSigningOperation(token, kind), owner = operation.owner;
  if (!operation.model) fail("DAY_K1_SIGNING_OPERATION_REFUSED");
  const current = k1ManagedInventory(owner.config.stateRoot);
  assertK1TestSigningFiles(operation.model, [...current]);
  if (witness && json(current.get(file)?.identity) !== json(witness.identity)) fail("DAY_K1_SIGNING_WRITER_REFUSED");
  owner.fullCompared.baseline.files = current;
  owner.testSigning.pending = null; signingOperations.delete(token); return operation;
}
export function beginPilotTestObservedRecordReservation({ handle, binding, row }) {
  const owner = owners.get(handle); if (!owner?.observedPreclaim) return null;
  signingContext(handle); const record = signingRecord(owner, binding);
  if (record.phase !== "BOUND") fail("DAY_K1_SIGNING_PHASE_REFUSED");
  if (row.civilDate !== owner.files.civilDate || row.attemptId !== owner.meteredAttemptId
    || row.signingPath !== owner.config.signingPath || row.supervisor !== owner.testSigning.supervisor)
    fail("DAY_K1_SIGNING_REQUEST_REFUSED");
  const token = signingOperation(handle, "RESERVATION", record, { row }); record.phase = "RESERVING"; return token;
}
export function sealPilotTestObservedRecordReservation(token, record) {
  if (token === null) return;
  const operation = pendingSigningOperation(token, "RESERVATION"), owner = operation.owner;
  const expected = { schemaVersion: 1, type: "pilot-record-signing-reservation", ...operation.row,
    configSha256: owner.config.configSha256, anchorClaimSha256: owner.anchorClaimSha256,
    dayOwnership: { ...ownerAssociation(owner), anchorClaimSha256: owner.anchorClaimSha256 },
    bindingSha256: hash(canonicalCatalogJson(operation.record.request.binding)), reservedAt: record.reservedAt, executionAuthority: false };
  if (canonicalCatalogJson(record) !== canonicalCatalogJson(expected) || typeof record.reservedAt !== "string"
    || record.reservedAt < owner.testSigning.generatedAt || Date.parse(record.reservedAt) > Date.now() + 1000)
    fail("DAY_K1_SIGNING_RESERVATION_REFUSED");
  operation.model = (owner.domain === "PRODUCTION" ? predictK1ProductionRecordReservation : owner.k2Test ? predictK2TestRecordReservation : predictK1TestRecordReservation)({ stateRoot: owner.config.stateRoot, before: [...operation.before], record });
  operation.sha256 = hash(canonicalCatalogJson(record) + "\n");
}
export function completePilotTestObservedRecordReservation(token, reservation) {
  if (token === null) return;
  const operation = pendingSigningOperation(token, "RESERVATION");
  const witness = readRecordSigningReservationWriterReceipt(reservation, reservation.file, operation.sha256);
  completeSigningOperation(token, "RESERVATION", witness, reservation.file);
  operation.record.reservation = reservation; operation.record.phase = "RESERVED";
}
function signingJournalPrefix(owner) {
  const file = path.join(owner.files.journal, "record-judge-signing.jsonl"), expected = owner.fullCompared.baseline.files.get(file);
  if (!expected) return "";
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  const identity = stat => ["dev", "ino", "uid", "mode", "nlink", "size", "mtimeNs", "ctimeNs"].map(key => String(stat[key]));
  try {
    if (json(identity(fs.fstatSync(fd, { bigint: true }))) !== json(expected.identity)) fail("DAY_K1_SIGNING_JOURNAL_REFUSED");
    const bytes = fs.readFileSync(fd);
    if (bytes.length > (owner.fullCompared.retained?131072:16384) || hash(bytes) !== expected.sha256
      || json(identity(fs.fstatSync(fd, { bigint: true }))) !== json(expected.identity)) fail("DAY_K1_SIGNING_JOURNAL_REFUSED");
    return bytes.toString("utf8");
  } finally { fs.closeSync(fd); }
}
export function preparePilotTestObservedSigningJournal(handle, row) {
  const owner = owners.get(handle); if (!owner?.observedPreclaim) return null;
  signingContext(handle); const record = owner.testSigning.records.get(row.recordId);
  if (!record || row.attemptId !== owner.meteredAttemptId || row.civilDate !== owner.files.civilDate
    || row.supervisor !== owner.testSigning.supervisor || row.signingPath !== owner.config.signingPath
    || row.type === "SIGNING_REQUESTED" && (record.phase !== "RESERVED" || row.reservationSha256 !== record.reservation.sha256
      || json(row.dayOwnership) !== json(record.reservation.dayOwnership))
    || row.type === "SIGNED" && record.phase !== "ACK_READY" || !["SIGNING_REQUESTED", "SIGNED"].includes(row.type))
    fail("DAY_K1_SIGNING_JOURNAL_REFUSED");
  const previousText = signingJournalPrefix(owner), token = signingOperation(handle, "JOURNAL", record);
  const operation = signingOperations.get(token);
  let predict = predictK1TestSigningJournalAppend;
  if (owner.domain === "PRODUCTION") {
    predict = owner.fullCompared.retained ? predictK1RetainedProductionSigningJournalAppend : predictK1ProductionSigningJournalAppend;
  } else if (owner.k2Test) {
    predict = owner.k2Test.retained ? predictK2RetainedTestSigningJournalAppend : predictK2TestSigningJournalAppend;
  }
  operation.model=predict({stateRoot:owner.config.stateRoot,before:[...operation.before],previousText,row});
  operation.rowHash = hash(JSON.stringify(row) + "\n"); operation.next = row.type === "SIGNED" ? "SIGNED" : "REQUESTED"; return token;
}
export function completePilotTestObservedSigningJournal(token, receipt) {
  if (token === null) return;
  const operation = pendingSigningOperation(token, "JOURNAL"), file = path.join(operation.owner.files.journal, "record-judge-signing.jsonl");
  const witness = readOriginalSigningJournalWriterReceipt(receipt, file, operation.rowHash);
  completeSigningOperation(token, "JOURNAL", witness, file); operation.record.phase = operation.next;
}
export function admitPilotTestObservedCustody(handle, ticket, request) {
  const owner = signingContext(handle, ticket), record = signingRecord(owner, request.binding), original = record.request;
  if (record.phase !== "REQUESTED" || request.index !== original.index || request.approvedAt !== original.approvedAt
    || request.proofAttemptId !== owner.meteredAttemptId || request.recordContractHash !== original.recordContractHash
    || json(request.bridge.document) !== json(original.bridge.document)) fail("DAY_K1_SIGNING_CUSTODY_REFUSED");
  if (owner.domain === "PRODUCTION") assertProductionContinuationCurrent(owner);
  record.phase = "SIGNING";
}
export async function observePilotTestOriginalAcknowledgement(handle, ticket, receipt) {
  // Completion observation survives a sibling's failure/owner close. It never admits another call.
  const owner = owners.get(handle), state = owner?.testSigning;
  if (!state || state.ticket !== ticket) fail("DAY_K1_SIGNING_ACK_REFUSED");
  const { readOriginalPilotTestAcknowledgement } = await import("./freshness-pilot-environment.mjs");
  const ack = readOriginalPilotTestAcknowledgement(ticket, receipt), record = state.records.get(ack.recordId);
  if (!record || record.phase !== "SIGNING" || record.request.index !== ack.index || record.acknowledgement)
    fail("DAY_K1_SIGNING_ACK_REFUSED");
  record.acknowledgement = ack;
  if (!state.failed && owner.active) record.phase = "ACK_READY";
}
export function preparePilotTestObservedSignedRelease(handle, release, directory) {
  const owner = signingContext(handle), state = owner.testSigning, records = [...state.records.values()].sort((a,b) => a.request.index-b.request.index);
  if (records.length !== 2 || records.some(record => record.phase !== "SIGNED" || !record.acknowledgement)
    || state.release || directory !== path.join(state.stagingDirectory, owner.meteredAttemptId)) fail("DAY_K1_SIGNED_RELEASE_REFUSED");
  const seal = readPilotScopedRecordReleaseProducerSeal(release);
  if (seal.generatedAt !== state.generatedAt || seal.appSnapshotCommit !== owner.config.appSnapshotCommit
    || seal.planSha256 !== state.planSha256 || seal.guidanceSha256 !== state.guidanceSha256
    || seal.bindingsSha256 !== hash(json(records.map(record => record.request.binding)))
    || seal.judgeAcknowledgementsSha256 !== hash(json(records.map(record => record.acknowledgement.ack))))
    fail("DAY_K1_SIGNED_RELEASE_REFUSED");
  assertK1TestSignedBridgeSeal({ unsignedBridge: records[0].request.bridge.document,
    acknowledgements: records.map(record => record.acknowledgement.ack), receiptBridgeSha256: seal.receiptBridgeSha256 });
  const umask = process.umask(), token = signingOperation(handle, "RELEASE", null, { release, directory, umask });
  const operation = signingOperations.get(token);
  operation.model = predictK1TestSignedReleaseWrite({ stateRoot: owner.config.stateRoot, before: [...operation.before], directory, files: seal.files, umask });
  return token;
}
export function completePilotTestObservedSignedRelease(token) {
  const operation = pendingSigningOperation(token, "RELEASE"), witness = readPilotScopedRecordReleaseWriterReceipt(operation.release, operation.directory);
  const current = k1ManagedInventory(operation.owner.config.stateRoot);
  if (witness.umask !== operation.umask || witness.files.some(file => json(file.identity) !== json(current.get(path.join(operation.directory,file.name))?.identity)))
    fail("DAY_K1_SIGNING_WRITER_REFUSED");
  completeSigningOperation(token, "RELEASE", null, null); operation.owner.testSigning.release = operation.directory;
}
export function inspectPilotTestObservedSigningCompletion(handle, ticket) {
  const owner = signingContext(handle, ticket), state = owner.testSigning;
  if (!state.release || state.records.size !== 2 || [...state.records.values()].some(record => record.phase !== "SIGNED"))
    fail("DAY_K1_SIGNING_INCOMPLETE");
  return { signingReservations: 2, signatures: 2, releaseWritten: true, releaseWriterCompared: true,
    releaseDirectory: state.release, executionAuthority: false, ownerContinuationAllowed: false, counted: false };
}


/** Original finalizer data/FD only, before later progress can consume the actual anchor receipt. */
export function preparePilotTestObservedRenewalOutcome(ticket) {
  const entry=readOriginalObservedRenewalOutcome(ticket),owner=signingContext(entry.owner),state=owner.testSigning;
  if(!state.registrationTest||state.renewed||entry.identity!==null||entry.value.code!==0||entry.value.status!=="RENEWED"
    ||entry.value.meteredAttemptId!==owner.meteredAttemptId||entry.value.receipt?.directory!==state.release
    ||entry.value.receipt.readerAccepted!==true||entry.value.receipt.bindingCount!==2
    ||entry.file!==path.join(owner.files.anchors,owner.files.civilDate+".outcome.json"))fail("DAY_K1_RENEWAL_OUTCOME_REFUSED");
  assertOriginalPilotAnchorReceipt(entry.value.receipt);
  return signingOperation(entry.owner,"RENEWAL_OUTCOME",null,{ticket,file:entry.file,sha256:hash(json(entry.value)),receipt:entry.value.receipt});
}
export function completePilotTestObservedRenewalOutcome(operation,ticket) {
  const pending=pendingSigningOperation(operation,"RENEWAL_OUTCOME"),entry=readOriginalObservedRenewalOutcome(ticket),owner=pending.owner;
  if(ticket!==pending.ticket||entry.owner!==pending.handle||entry.value.receipt!==pending.receipt||!entry.identity)fail("DAY_K1_RENEWAL_OUTCOME_REFUSED");
  const current=k1ManagedInventory(owner.config.stateRoot),file=current.get(pending.file),stored=presenceRead(pending.file);
  if(file?.sha256!==pending.sha256||json(file.identity)!==json(entry.identity)||(BigInt(file.identity[3])&0o777n)!==0o600n)fail("DAY_K1_RENEWAL_OUTCOME_REFUSED");
  advanceK1ManagedBaseline(observedOwnerContext(owner),[[pending.file,stored]],[owner.files.anchors]);
  owner.testSigning.pending=null;signingOperations.delete(operation);
  owner.testSigning.renewed=true;owner.testSigning.renewalReceipt=pending.receipt;
  const ledger=k1Ledger(owner.config),rows=ledger.toString("utf8").trim().split("\n").map(JSON.parse);
  const marker=/^accounted:([a-f0-9]{32}):[1-4]$/.exec(rows.at(-1)?.transport??"");
  if(!marker||rows.length<owner.testSigning.openingStarts+2||rows.length>owner.testSigning.openingStarts+4)fail("DAY_K1_FULL_PREFIX_REFUSED");
  const boundary={type:"ORIGINAL_FULL_SCOPED_PREFIX_TEST_ONLY",contextDigest:owner.testSigning.contextDigest,
    sourceCommit:owner.testSigning.sourceCommit,civilDate:owner.files.civilDate,canonicalClaimSha256:owner.claimSha256,
    captureAttemptId:owner.meteredAttemptId,openingStarts:owner.testSigning.openingStarts,fullClosingStarts:rows.length,
    fullPrefixSha256:hash(ledger),fullAttemptMarker:marker[1]};
  const fileName=path.join(owner.testSigning.fixtureRoot, owner.domain === "PRODUCTION" ? "original-full-production-completion-prefix.json" : "original-full-TEST-completion-prefix.json");
  const fd=fs.openSync(fileName,fs.constants.O_WRONLY|fs.constants.O_CREAT|fs.constants.O_EXCL|fs.constants.O_NOFOLLOW,0o600);
  try{fs.writeFileSync(fd,JSON.stringify(boundary)+"\n");fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
  owner.testSigning.fullBoundary=boundary;
}


/** A fixed original CLI registration, with pre-state reference capture before the child starts. */
export async function preparePilotTestObservedNativeRegistration(handle,anchor,descriptor) {
  const owner=signingContext(handle),state=owner.testSigning;
  if(!state.registrationTest||!state.renewalProgress||state.registered||anchor?.receipt!==state.renewalReceipt
    ||anchor.directory!==state.release||descriptor.descriptorSha256!==state.descriptorSha256
    ||descriptor.stateRoot!==owner.config.stateRoot||descriptor.anchors.currentDirectory!==state.currentDirectory)
    fail("DAY_K1_REGISTRATION_REFUSED");
  const operation=signingOperation(handle,"NATIVE_REGISTRATION",null,{startedAt:new Date().toISOString()}),pending=signingOperations.get(operation);
  try {
    if (owner.domain === "PRODUCTION") await refreshOriginalProductionContinuation(handle);
    pending.reference=await prepareOriginalFullRegistrationReference({comparison:owner.fullCompared.comparison,
      directory:state.release,beforeFiles:[...pending.before]});
    if (owner.domain === "PRODUCTION" || owner.k2Test?.fullEvidence.k2HistoricalTestWitness)
      preserveK1ReplaySnapshot(owner, "before-registration", pending.before);
    assertPilotTestComparedFullRenewal(handle,owner.fullCompared.binding,owner.fullCompared.comparison);
    const request={type:owner.domain === "PRODUCTION" ? "ORIGINAL_REGISTRATION_REQUEST_PRODUCTION" : "ORIGINAL_REGISTRATION_REQUEST_TEST_ONLY",nonce:crypto.randomBytes(32).toString("hex"),
      contextDigest:state.contextDigest,parentPid:process.pid,runtimeRootHash:state.runtimeRootHash,sourceCommit:state.sourceCommit,
      ...(owner.domain === "PRODUCTION" ? { runtimeRoot: state.runtimeRoot, stateRoot: owner.config.stateRoot } : {}),
      claimSha256:owner.claimSha256,releaseBundleHash:state.renewalReceipt.bundleCanonicalHash,releaseDirectory:state.release};
    const bytes=Buffer.from(JSON.stringify(request)+"\n"),file=path.join(state.fixtureRoot, owner.domain === "PRODUCTION" ? "original-full-production-registration-request.json" : "original-full-TEST-registration-request.json");
    const fd=fs.openSync(file,fs.constants.O_WRONLY|fs.constants.O_CREAT|fs.constants.O_EXCL|fs.constants.O_NOFOLLOW,0o600);
    try{fs.writeFileSync(fd,bytes);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
    const parent=fs.openSync(state.fixtureRoot,fs.constants.O_RDONLY);try{fs.fsyncSync(parent);}finally{fs.closeSync(parent);}
    pending.request=request;pending.requestSha256=hash(bytes);return operation;
  }catch(error){abortPilotTestObservedSigningOperation(operation);throw error;}
}

/** Private original registrar request; returned data alone cannot authenticate a parent dispatch. */
export function originalProductionRegistrationRequest(operation) {
  const pending=pendingSigningOperation(operation,"NATIVE_REGISTRATION");
  assertOriginalProductionContinuation(pending.handle,pending.owner.config);
  if(!pending.request || pending.dispatched)fail("DAY_K1_PRODUCTION_REGISTRATION_REFUSED");
  return pending.request;
}
export function assertOriginalProductionRegistrationDispatch(operation) {
  const pending=pendingSigningOperation(operation,"NATIVE_REGISTRATION");
  originalProductionRegistrationRequest(operation);
  assertProductionContinuationCurrent(pending.owner);
  pending.owner.fullCompared.checkEvidence(pending.owner.fullCompared.evidence);
  pending.dispatched=true;
}
/** Preserve the already-finished original child before cleanup; owner loss cannot erase that fact. */
export async function preservePilotTestOriginalRegistrationExecution(operation,result){
  const pending=signingOperations.get(operation);
  if(!pending||pending.kind!=="NATIVE_REGISTRATION"||!pending.request||pending.executionEvidence)fail("DAY_K1_REGISTRATION_EXECUTION_REFUSED");
  const{readOriginalPilotRegistrationExecution}=await import("./freshness-pilot-environment.mjs");
  const execution=readOriginalPilotRegistrationExecution(result,operation),state=pending.owner.testSigning;
  if(typeof result.stdout!=="string"||typeof result.stderr!=="string"||Buffer.byteLength(result.stdout)+Buffer.byteLength(result.stderr)>4*1024*1024)
    fail("DAY_K1_REGISTRATION_EXECUTION_REFUSED");
  const production = pending.owner.domain === "PRODUCTION";
  if (production && (Buffer.byteLength(JSON.stringify(result.registrationFrame ?? null)) > 16384
    || !Number.isSafeInteger(result.registrationFrameCount) || result.registrationFrameCount < 0))
    fail("DAY_K1_REGISTRATION_EXECUTION_REFUSED");
  const value={type:production ? "ORIGINAL_REGISTRATION_CHILD_EXECUTION_PRODUCTION_UNQUALIFIED" : "ORIGINAL_REGISTRATION_CHILD_EXECUTION_TEST_ONLY",
    ...(production ? { protocol: { error: result.registrationProtocolError ?? null, frameCount: result.registrationFrameCount,
      frame: result.registrationFrame ?? null }, qualifiedForPromotion: false } : {}),requestSha256:pending.requestSha256,
    contextDigest:state.contextDigest,sourceCommit:state.sourceCommit,parentPid:process.pid,childPid:execution.pid,
    recordedAt:new Date().toISOString(),status:result.status,signal:result.signal??null,timedOut:result.timedOut===true,
    stdout:result.stdout,stderr:result.stderr,executionAuthority:false,counted:false};
  const bytes=Buffer.from(JSON.stringify(value)+"\n"),file=path.join(state.fixtureRoot, pending.owner.domain === "PRODUCTION" ? "original-full-production-registration-execution.json" : "original-full-TEST-registration-execution.json");
  const fd=fs.openSync(file,fs.constants.O_WRONLY|fs.constants.O_CREAT|fs.constants.O_EXCL|fs.constants.O_NOFOLLOW,0o600);
  try{fs.writeFileSync(fd,bytes);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
  const parent=fs.openSync(state.fixtureRoot,fs.constants.O_RDONLY);try{fs.fsyncSync(parent);}finally{fs.closeSync(parent);}
  pending.executionEvidence=Object.freeze({file,sha256:hash(bytes),byteLength:bytes.length});return pending.executionEvidence;
}

export async function completePilotTestObservedNativeRegistration(operation,result) {
  const pending=pendingSigningOperation(operation,"NATIVE_REGISTRATION"),owner=pending.owner,state=owner.testSigning;
  const {readOriginalPilotRegistrationExecution}=await import("./freshness-pilot-environment.mjs");
  const execution=readOriginalPilotRegistrationExecution(result,operation);
  const production = owner.domain === "PRODUCTION";
  const frame = production ? execution.frame : presenceRead(path.join(state.fixtureRoot,"original-full-TEST-registration-frame.json"))?.value;
  if(execution.status!==0||result.status!==0||result.timedOut||!frame||frame.type!==(production ? "ORIGINAL_REGISTRATION_CLOCK_FRAME_PRODUCTION" : "ORIGINAL_REGISTRATION_CLOCK_FRAME_TEST_ONLY")
    ||frame.requestSha256!==pending.requestSha256||frame.nonce!==pending.request.nonce||frame.contextDigest!==state.contextDigest
    ||frame.parentPid!==process.pid||frame.childPid!==execution.pid||frame.runtimeRootHash!==state.runtimeRootHash
    ||frame.sourceCommit!==state.sourceCommit||frame.releaseBundleHash!==state.renewalReceipt.bundleCanonicalHash
    ||frame.diagnosticValid!==true||frame.closed!==true||frame.instances!==1||frame.closes!==1
    ||frame.executionAuthority!==false||frame.counted!==false||!Array.isArray(frame.clocks)||frame.clocks.length!==14
    ||frame.clocks.some((at,index)=>typeof at!=="string"||!Number.isFinite(Date.parse(at))||new Date(at).toISOString()!==at
      ||at<pending.startedAt||Date.parse(at)>Date.now()+1000||index>0&&at<frame.clocks[index-1]))fail("DAY_K1_REGISTRATION_FRAME_REFUSED");
  const reference=await deriveOriginalFullRegistrationReference({ticket:pending.reference,clocks:frame.clocks});
  assertOriginalFullRegistrationReference(reference,pending.reference);
  const observed=await inspectPilotReadonlyLogicalState(owner.config.stateRoot);
  if(canonicalCatalogJson(observed.logicalState)!==canonicalCatalogJson(reference.expectedSql))fail("DAY_K1_REGISTRATION_SQL_REFUSED");
  let printed;try{printed=JSON.parse(result.stdout);}catch{fail("DAY_K1_REGISTRATION_RESULT_REFUSED");}
  if(canonicalCatalogJson(printed)!==canonicalCatalogJson(reference.summary)||reference.summary.recordDenominator!==341
    ||reference.summary.rawEvidence.numerator!==2)fail("DAY_K1_REGISTRATION_RESULT_REFUSED");
  const current=k1ManagedInventory(owner.config.stateRoot),expected=new Map(pending.before),touched=new Set([owner.config.stateRoot]);
  for(const file of reference.expectedAddedFiles){
    const entry=current.get(file.name);
    if(expected.has(file.name)||entry?.kind!==file.kind||entry.identity[0]!==expected.get(owner.config.stateRoot).identity[0]
      ||(BigInt(entry.identity[3])&0o777n)!==BigInt(file.mode)
      ||file.kind==="file"&&(entry.sha256!==file.sha256||entry.identity[5]!==String(file.byteLength)))fail("DAY_K1_REGISTRATION_FILES_REFUSED");
    expected.set(file.name,entry);touched.add(path.dirname(file.name));
  }
  const database=path.join(owner.config.stateRoot,"catalog-control.sqlite"),priorDatabase=expected.get(database),afterDatabase=current.get(database);
  if(afterDatabase?.kind!=="file"||json(afterDatabase.identity.slice(0,5))!==json(priorDatabase.identity.slice(0,5)))fail("DAY_K1_REGISTRATION_DATABASE_REFUSED");
  expected.set(database,afterDatabase);
  for(const folder of touched){const before=expected.get(folder),after=current.get(folder);
    if(before?.kind!=="directory"||after?.kind!=="directory"||json(before.identity.slice(0,4))!==json(after.identity.slice(0,4)))fail("DAY_K1_REGISTRATION_FILES_REFUSED");expected.set(folder,after);}
  if(inventoryDigest(expected)!==inventoryDigest(current))fail("DAY_K1_REGISTRATION_FILES_REFUSED");
  owner.fullCompared.baseline.files=current;owner.fullCompared.baseline.logicalState=reference.expectedSql;
  owner.fullCompared.baseline.logicalStateSha256=hash(JSON.stringify(reference.expectedSql));
  state.registered={reference,summary:reference.summary,registration:reference.registration,requestSha256:pending.requestSha256,frameSha256: production ? hash(JSON.stringify(frame)) : presenceRead(path.join(state.fixtureRoot,"original-full-TEST-registration-frame.json")).sha256};
  state.pending=null;signingOperations.delete(operation);
}
/** Existing executor promotion with the exact retained prior namespace kept for rollback. */
export function preparePilotTestObservedPromotion(handle,staged,current) {
  const owner=signingContext(handle),state=owner.testSigning;
  const prior=owner.fullCompared.baseline.files.has(current);
  if(!state.registered||state.promoted||staged!==state.release||current!==state.currentDirectory
    ||prior&&!owner.fullCompared.retained)fail("DAY_K1_PROMOTION_REFUSED");
  return signingOperation(handle,"PROMOTION",null,{staged,current,prior});
}
export async function completePilotTestObservedPromotion(operation,receipt) {
  const pending=pendingSigningOperation(operation,"PROMOTION"),owner=pending.owner;
  const {readOriginalPilotPromotionWrite}=await import("./freshness-pilot-environment.mjs");
  const witness=readOriginalPilotPromotionWrite(receipt,operation),current=k1ManagedInventory(owner.config.stateRoot),expected=new Map(pending.before);
  if(witness.staged!==pending.staged||witness.current!==pending.current
    ||json(witness.identity)!==json(current.get(pending.current)?.identity))fail("DAY_K1_PROMOTION_WRITER_REFUSED");
  if(pending.prior){
    const destination=witness.supersededTo,suffix=destination?.slice((pending.current+".superseded-").length);
    if(typeof destination!=="string"||!destination.startsWith(pending.current+".superseded-")
      ||path.dirname(destination)!==path.dirname(pending.current)||expected.has(destination)
      ||!/^\d{4}-\d{2}-\d{2}T\d{9}Z-[a-f0-9]{8}$/.test(suffix))fail("DAY_K1_PROMOTION_SUPERSESSION_REFUSED");
    for(const[name,entry]of pending.before){
      if(name!==pending.current&&!name.startsWith(pending.current+path.sep))continue;
      const mapped=destination+name.slice(pending.current.length),after=current.get(mapped);
      if(!after||entry.kind!==after.kind||entry.kind==="file"&&json(entry)!==json(after)
        ||entry.kind==="directory"&&json(entry.identity.slice(0,5))!==json(after.identity.slice(0,5)))
        fail("DAY_K1_PROMOTION_SUPERSESSION_REFUSED");
      expected.delete(name);expected.set(mapped,after);
    }
  }else if(witness.supersededTo!==null)fail("DAY_K1_PROMOTION_SUPERSESSION_REFUSED");
  for(const[name,entry]of pending.before){
    if(name!==pending.staged&&!name.startsWith(pending.staged+path.sep))continue;
    const destination=pending.current+name.slice(pending.staged.length),after=current.get(destination);
    if(!after||entry.kind!==after.kind||entry.kind==="file"&&json(entry)!==json(after)
      ||entry.kind==="directory"&&json(entry.identity.slice(0,5))!==json(after.identity.slice(0,5)))fail("DAY_K1_PROMOTION_FILES_REFUSED");
    expected.delete(name);expected.set(destination,after);
  }
  for(const folder of [path.dirname(pending.staged),path.dirname(pending.current)]){
    const before=expected.get(folder),after=current.get(folder);
    if(before?.kind!=="directory"||after?.kind!=="directory"||json(before.identity.slice(0,4))!==json(after.identity.slice(0,4)))fail("DAY_K1_PROMOTION_FILES_REFUSED");expected.set(folder,after);
  }
  if(inventoryDigest(expected)!==inventoryDigest(current))fail("DAY_K1_PROMOTION_FILES_REFUSED");
  owner.fullCompared.baseline.files=current;owner.testSigning.promoted=pending.current;
  owner.testSigning.pending=null;signingOperations.delete(operation);
}


/** Only the private K2 TEST owner can finish at the existing post-registration boundary. */
export async function finishPilotK2TestObservedRegistration(handle) {
  await refreshPilotK2TestObservedOwner(handle);
  const owner = signingContext(handle), state = owner.testSigning;
  if (!owner.k2Test || !state.registrationProgress || !state.promoted
    || state.handoffIssued || state.registered?.summary?.recordDenominator !== 341
    || state.records.size !== 2 || [...state.records.values()].some(row => row.phase !== "SIGNED" || !row.acknowledgement))
    fail("DAY_K2_TEST_REGISTRATION_INCOMPLETE");
  const receipt = Object.freeze({ schemaVersion: 1, type: "scoped-pilot-daily-cycle-receipt",
    completedSteps: Object.freeze(CYCLE_STEPS.slice(0, 3)), stoppedAt: "K2_TEST_FULL_REGISTERED_HOLD", detail: "Test-only registration and promotion verified",
    counted: false, verdict: null, code: 78, registration: Object.freeze({ denominator: 341, selectedRecordIds: Object.freeze([...state.records.keys()].sort()),
      anchorReleaseId: state.renewalReceipt.releaseId, signingAcknowledgements: Object.freeze([...state.records.values()].map(row => row.acknowledgement.sha256)),
      promotedManifestSha256: hash(fs.readFileSync(path.join(state.promoted, "manifest.json"))),
      fullCapture: Object.freeze({ ...state.fullBoundary }), delegationSha256: owner.k2Test.delegation.delegationSha256 }) });
  k2RegistrationHolds.set(receipt, owner);
  return receipt;
}

const k2ScopedTestHandoffs = new WeakMap();
const k2ScopedTestParents = new WeakMap();

/** The new TEST child belongs to the original, already durably closed K2 owner and registration. */
export async function preparePilotK2ScopedTestHandoff(handle, context) {
  const owner = owners.get(handle), state = owner?.testSigning;
  if (context !== globalThis[Symbol.for("CatalystCash.current884.runtimeTest")] || context?.role !== "native-driver"
    || context.anchor?.k2TestScenario !== "SCOPED_REPORT" || k2ScopedTestParents.has(context)
    || owner?.domain !== "TEST" || owner.active || !owner.cycleConsumed || owner.k2Test?.fullEvidence.phaseBScopedTest !== true
    || !state?.registrationProgress || !state.promoted || !state.registered?.registration || !state.fullBoundary
    || state.handoffIssued || state.k2HandoffAttempted || state.failed)
    fail("DAY_K2_TEST_SCOPED_HANDOFF_REFUSED");
  state.k2HandoffAttempted = true;
  await owner.k2Test.delegation.refresh();
  const saved = presenceRead(owner.files.outcome), claim = presenceRead(owner.files.claim);
  const retained = readPilotDayState(owner.config).receipt;
  if (!saved || !claim || claim.sha256 !== owner.claimSha256 || retained?.counted !== false
    || retained.stoppedAt !== "K2_TEST_FULL_REGISTERED_HOLD"
    || retained.registration?.denominator !== 341
    || retained.registration.fullCapture?.fullPrefixSha256 !== state.fullBoundary.fullPrefixSha256
    || retained.registration.anchorReleaseId !== state.renewalReceipt.releaseId
    || context.contextDigest !== state.contextDigest || context.tuple.implementation.commit !== state.sourceCommit
    || context.anchor.stateRoot !== owner.config.stateRoot || context.anchor.selectionHash !== state.selectionHash
    || hash(JSON.stringify(context.anchor.scopedOwner)) !== state.scopedOwnerSha256
    || hash(k1Ledger(owner.config)) !== state.fullBoundary.fullPrefixSha256)
    fail("DAY_K2_TEST_SCOPED_HANDOFF_REFUSED");
  const record = { type: "C339_K2_SCOPED_HANDOFF_CONSUMED_TEST_ONLY", nonce: crypto.randomBytes(32).toString("hex"),
    contextDigest: state.contextDigest, parentPid: process.pid, sourceCommit: state.sourceCommit, runtimeRootHash: state.runtimeRootHash,
    canonicalClaimSha256: owner.claimSha256, registrationHoldSha256: saved.sha256, civilDate: owner.files.civilDate,
    captureAttemptId: owner.meteredAttemptId, releaseBundleHash: state.renewalReceipt.bundleCanonicalHash,
    releaseDirectory: state.promoted, recordIds: [...state.records.keys()].sort(),
    ackHashes: [...state.records.values()].map(row => row.acknowledgement.sha256).sort(),
    registrationReceiptHash: state.registered.summary.registrationReceiptCanonicalHash, registrationFrameSha256: state.registered.frameSha256,
    selectionHash: state.selectionHash, manifestDigest: state.manifestDigest, scopedOwnerSha256: state.scopedOwnerSha256,
    fullBoundary: state.fullBoundary, canonicalOwnerClosed: true, executionAuthority: false, counted: false };
  if (hash(fs.readFileSync(path.join(state.promoted, "manifest.json"))) !== retained.registration.promotedManifestSha256)
    fail("DAY_K2_TEST_SCOPED_RELEASE_CHANGED");
  const token = Object.freeze({});
  k2ScopedTestHandoffs.set(token, { context, owner, state, record, receipt: saved.sha256 });
  k2ScopedTestParents.set(context, token);
  return token;
}

export function consumePilotK2ScopedTestHandoff(token, context) {
  const bound = k2ScopedTestHandoffs.get(token);
  if (!bound || bound.context !== context || k2ScopedTestParents.get(context) !== token
    || context !== globalThis[Symbol.for("CatalystCash.current884.runtimeTest")] || bound.spent)
    fail("DAY_K2_TEST_SCOPED_HANDOFF_REFUSED");
  bound.spent = true;
  const { owner, state, record } = bound;
  owner.k2Test.delegation.check();
  if (owner.active || presenceRead(owner.files.claim)?.sha256 !== owner.claimSha256
    || presenceRead(owner.files.outcome)?.sha256 !== bound.receipt
    || hash(k1Ledger(owner.config)) !== state.fullBoundary.fullPrefixSha256)
    fail("DAY_K2_TEST_SCOPED_HANDOFF_REFUSED");
  const file = path.join(state.fixtureRoot, "c339-k2-TEST-scoped-handoff.json");
  create(file, record);
  const handoffSha256 = presenceRead(file).sha256;
  const retained = k1ManagedInventory(owner.config.stateRoot);
  let nativePrepared = false;
  const witness = Object.freeze({
    record: Object.freeze(structuredClone(record)), handoffSha256,
    registration: state.registered.reference,
    prepareNativeInventory(contextFile, contextSha256) {
      const directory = path.dirname(contextFile);
      if (nativePrepared || path.dirname(directory) !== owner.config.stateRoot
        || path.basename(contextFile) !== "context.json"
        || !/^\.scoped-context-[A-Za-z0-9]+$/u.test(path.basename(directory)))
        fail("DAY_K2_TEST_SCOPED_CONTEXT_REFUSED");
      nativePrepared = true;
      owner.k2Test.delegation.check();
      if (presenceRead(file)?.sha256 !== handoffSha256
        || presenceRead(owner.files.outcome)?.sha256 !== bound.receipt
        || hash(k1Ledger(owner.config)) !== record.fullBoundary.fullPrefixSha256)
        fail("DAY_K2_TEST_SCOPED_CONTEXT_REFUSED");
      const inventory = k1ManagedInventory(owner.config.stateRoot);
      const context = inventory.get(contextFile), parent = inventory.get(directory);
      if (inventory.size !== retained.size + 2 || retained.has(contextFile) || retained.has(directory)
        || context?.kind !== "file" || context.sha256 !== contextSha256 || (Number(context.identity[3]) & 0o777) !== 0o600
        || parent?.kind !== "directory" || (Number(parent.identity[3]) & 0o777) !== 0o700)
        fail("DAY_K2_TEST_SCOPED_CONTEXT_REFUSED");
      for (const [name, previous] of retained) {
        const current = inventory.get(name);
        if (name === owner.config.stateRoot
          ? current?.kind !== "directory" || json(current.identity.slice(0, 4)) !== json(previous.identity.slice(0, 4))
            || BigInt(current.identity[4]) !== BigInt(previous.identity[4]) + 1n
          : json(current) !== json(previous)) fail("DAY_K2_TEST_SCOPED_CONTEXT_REFUSED");
      }
      if (owner.k2Test.fullEvidence.k2HistoricalTestWitness) preserveK1ReplaySnapshot(owner, "before-scoped", inventory);
      return [...inventory];
    },
    async observeNativeState(phase) {
      owner.k2Test.delegation.check();
      if (presenceRead(file)?.sha256 !== handoffSha256 || presenceRead(owner.files.outcome)?.sha256 !== bound.receipt)
        fail("DAY_K2_TEST_SCOPED_HANDOFF_REFUSED");
      const files = [...k1ManagedInventory(owner.config.stateRoot)];
      if (!["retention", "closed"].includes(phase)) fail("DAY_K2_TEST_SCOPED_STATE_CHANGED");
      const { logicalState } = await (phase === "retention" ? inspectPilotReadonlyRetentionBoundary : inspectPilotReadonlyLogicalState)(owner.config.stateRoot);
      if (inventoryDigest(new Map(files)) !== inventoryDigest(k1ManagedInventory(owner.config.stateRoot)))
        fail("DAY_K2_TEST_SCOPED_STATE_CHANGED");
      owner.k2Test.delegation.check();
      return { logical: logicalState, files };
    },
    executionAuthority: false, counted: false,
  });
  bound.witness = witness;
  return witness;
}

export function readPilotK2ScopedTestHandoff(context) {
  const token = k2ScopedTestParents.get(context), bound = k2ScopedTestHandoffs.get(token);
  if (!bound?.spent || !bound.witness || bound.context !== context
    || context !== globalThis[Symbol.for("CatalystCash.current884.runtimeTest")])
    fail("DAY_K2_TEST_SCOPED_HANDOFF_REFUSED");
  bound.owner.k2Test.delegation.check();
  return bound.witness;
}

const scopedHandoffs=new WeakMap(),armedScopedDispatches=new WeakMap();
/** Issue one fixed TEST driver lineage handoff only after the original REGISTER_ANCHOR progress. */
export function issuePilotTestObservedScopedHandoff(handle) {
  const owner=signingContext(handle),state=owner.testSigning;
  if(owner.k2Test||!state.registrationTest||!state.registrationProgress||!state.promoted||state.handoffIssued||!state.fullBoundary
    ||hash(k1Ledger(owner.config))!==state.fullBoundary.fullPrefixSha256)fail("DAY_K1_SCOPED_HANDOFF_REFUSED");
  state.handoffIssued=true;
  const ticket=Object.freeze({});scopedHandoffs.set(ticket,{handle,owner,phase:"ISSUED"});return ticket;
}
/** Called synchronously inside the verified original spawn boundary, never by a child or callback. */
export function consumePilotTestObservedScopedHandoff(ticket,context) {
  const handoff=scopedHandoffs.get(ticket);if(!handoff||handoff.phase!=="ISSUED")fail("DAY_K1_SCOPED_HANDOFF_REFUSED");
  const owner=signingContext(handoff.handle),state=owner.testSigning;
  if(context!==globalThis[Symbol.for("CatalystCash.current884.runtimeTest")]||context.role!=="native-driver"
    ||context.contextDigest!==state.contextDigest||context.tuple.implementation.commit!==state.sourceCommit
    ||context.anchor.stateRoot!==owner.config.stateRoot||context.anchor.selectionHash!==state.selectionHash
    ||hash(JSON.stringify(context.anchor.scopedOwner))!==state.scopedOwnerSha256||context.anchor.originalFullRegistrationTest!==true
    ||hash(k1Ledger(owner.config))!==state.fullBoundary.fullPrefixSha256)fail("DAY_K1_SCOPED_HANDOFF_REFUSED");
  // Ambiguous dispatch is consumed permanently before any spawn can occur.
  handoff.phase="SPENT";owner.active=false;
  const record={type:"ORIGINAL_SCOPED_HANDOFF_CONSUMED_TEST_ONLY",nonce:crypto.randomBytes(32).toString("hex"),
    contextDigest:state.contextDigest,parentPid:process.pid,sourceCommit:state.sourceCommit,runtimeRootHash:state.runtimeRootHash,
    canonicalClaimSha256:owner.claimSha256,civilDate:owner.files.civilDate,captureAttemptId:owner.meteredAttemptId,
    releaseBundleHash:state.renewalReceipt.bundleCanonicalHash,releaseDirectory:state.promoted,
    recordIds:[...state.records.keys()].sort(),ackHashes:[...state.records.values()].map(row=>row.acknowledgement.sha256).sort(),
    registrationReceiptHash:state.registered.summary.registrationReceiptCanonicalHash,
    registrationFrameSha256:state.registered.frameSha256,selectionHash:state.selectionHash,manifestDigest:state.manifestDigest,
    scopedOwnerSha256:state.scopedOwnerSha256,fullBoundary:state.fullBoundary,canonicalOwnerClosed:true,
    executionAuthority:false,counted:false};
  const file=path.join(state.fixtureRoot,"original-full-TEST-scoped-handoff.json"),fd=fs.openSync(file,
    fs.constants.O_WRONLY|fs.constants.O_CREAT|fs.constants.O_EXCL|fs.constants.O_NOFOLLOW,0o600);
  try{fs.writeFileSync(fd,JSON.stringify(record)+"\n");fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
  const parent=fs.openSync(state.fixtureRoot,fs.constants.O_RDONLY);try{fs.fsyncSync(parent);}finally{fs.closeSync(parent);}
  return Object.freeze({handoffSha256:hash(fs.readFileSync(file)),canonicalOwnerClosed:true,executionAuthority:false,counted:false});
}


export function armPilotTestObservedScopedDispatch(ticket,context) {
  const handoff=scopedHandoffs.get(ticket);
  if(!handoff||handoff.phase!=="ISSUED"||context!==globalThis[Symbol.for("CatalystCash.current884.runtimeTest")]
    ||context.role!=="native-driver"||armedScopedDispatches.has(context))fail("DAY_K1_SCOPED_HANDOFF_REFUSED");
  signingContext(handoff.handle);armedScopedDispatches.set(context,ticket);
}
export function consumeArmedPilotTestObservedScopedDispatch(context) {
  const ticket=armedScopedDispatches.get(context);if(!ticket)fail("DAY_K1_SCOPED_HANDOFF_REFUSED");
  armedScopedDispatches.delete(context);return consumePilotTestObservedScopedHandoff(ticket,context);
}


/** Read-only spent-owner evidence; it cannot restore or transfer an owner. */
export function inspectPilotTestObservedStage2Result(handle){
  const owner=owners.get(handle),state=owner?.testSigning;if(!state?.registrationTest)fail("DAY_K1_STAGE2_RESULT_REFUSED");
  return Object.freeze({registrationCompared:Boolean(state.registered),promoted:Boolean(state.promoted),registrationProgress:state.registrationProgress===true,
    canonicalOwnerClosed:owner.active!==true,nativeRegistrationClockInputs:state.registered?14:0,
    registrationReceiptHash:state.registered?.summary.registrationReceiptCanonicalHash??null,
    fullClosingStarts:state.fullBoundary?.fullClosingStarts??null,fullPrefixSha256:state.fullBoundary?.fullPrefixSha256??null,
    handoffIssued:state.handoffIssued===true,executionAuthority:false,counted:false});
}

/** Read-only classification, including a spent owner; never validates or grants continuation. */
export function hasPilotTestComparedFullRenewalOwner(handle) {
  const owner = owners.get(handle);
  return Boolean(owner?.observedPreclaim && owner.fullCompared);
}
export function closePilotTestDayOwnership(handle) {
  const owner = owners.get(handle);
  if (owner){owner.active=false;owner.fullDiagnostic?.discardRetainedReference?.();}
}

/** Read-only; an existing claim never becomes permission for another renewal. */
export function readPilotDayState(config, when = new Date()) {
  const files = locations(config, when);
  if (!directory(files.journal, true)) return decision("NEW", null, files);
  const hasCycles = directory(files.cycles, true);
  const hasAnchors = directory(files.anchors, true);
  const claim = hasCycles ? read(files.claim) : null;
  const outcome = hasCycles ? read(files.outcome) : null;
  const anchorClaim = hasAnchors ? read(path.join(files.anchors, files.civilDate + ".claim.json")) : null;
  const anchorOutcome = hasAnchors ? read(path.join(files.anchors, files.civilDate + ".outcome.json")) : null;
  const progress = hasCycles ? CYCLE_STEPS.map((_, index) => read(files.progress(index))) : CYCLE_STEPS.map(() => null);
  const presence = hasCycles ? readPresenceState(files, config) : null;
  if (presence && (!presence.valid || claim && claim.value.k1?.presenceAttemptSha256 !== presence.intent.sha256))
    return decision("REVIEW_REQUIRED", "Retain the presence attempt and nonce evidence; reconcile partial or changed bytes. Do not prompt or retry today.",
      files, { presenceAttempt: files.presenceAttempt, counted: false });
  if (!claim) {
    if (presence) return decision(outcome || progress.some(Boolean) || anchorClaim || anchorOutcome ? "REVIEW_REQUIRED" : "K1_PRESENCE_RESERVED",
      "This day and nonce are consumed. Only the existing live private attempt can accept its one approval result; recovery must not prompt, sign or recreate ownership.",
      files, { presenceAttempt: files.presenceAttempt, counted: false });
    if (outcome || progress.some(Boolean) || anchorOutcome && !anchorClaim)
      fail("DAY_ORPHAN_EVIDENCE");
    if (!anchorClaim) return decision("NEW", null, files);
    if (anchorClaim.value.type !== "pilot-anchor-day-claim" || anchorClaim.value.civilDate !== files.civilDate)
      fail("DAY_ANCHOR_EVIDENCE_INVALID");
    return decision(!anchorOutcome && alive(anchorClaim.value.pid) ? "IN_PROGRESS" : "REVIEW_REQUIRED",
      "Inspect the retained anchor claim, signing journal and outcome. Do not repeat renewal or registration.", files,
      { anchorClaim: path.join(files.anchors, files.civilDate + ".claim.json") });
  }
  const modern = versionedClaim(claim.value, config, files.civilDate);
  if ((!binding(claim.value, config, files.civilDate) && !modern) || claim.value.type !== "pilot-cycle-day-claim"
    || !Number.isSafeInteger(claim.value.pid) || claim.value.pid < 1) fail("DAY_CLAIM_BINDING_CHANGED");
  if (modern && anchorClaim && !validSubclaim(anchorClaim, claim.value, claim.sha256, config))
    fail("DAY_ANCHOR_SUBCLAIM_INVALID");
  if (modern && anchorOutcome && !anchorClaim) fail("DAY_ORPHAN_EVIDENCE");
  if (modern && claim.value.route === "STANDALONE_ANCHOR") {
    if (outcome || progress.some(Boolean)) fail("DAY_STANDALONE_EVIDENCE_INVALID");
    if (anchorClaim && !validSubclaim(anchorClaim, claim.value, claim.sha256, config)) fail("DAY_ANCHOR_SUBCLAIM_INVALID");
    if (anchorOutcome) {
      if (!anchorClaim || anchorOutcome.value.dayOwnership?.canonicalClaimSha256 !== claim.sha256
        || anchorOutcome.value.dayOwnership?.anchorClaimSha256 !== anchorClaim.sha256
        || anchorOutcome.value.civilDate !== files.civilDate || anchorOutcome.value.configSha256 !== config.configSha256)
        fail("DAY_STANDALONE_OUTCOME_INVALID");
      return decision("UNCOUNTED", "Retain standalone renewal evidence; no daily cycle was completed. Do not renew this day again.",
        files, { counted: false, anchorOutcome: path.join(files.anchors, files.civilDate + ".outcome.json") });
    }
    return decision(alive(claim.value.pid) ? "IN_PROGRESS" : "REVIEW_REQUIRED",
      "Standalone renewal owns this day. Inspect retained claim and signing evidence; do not start a daily cycle.",
      files, { counted: false, claim: files.claim });
  }
  let gap = false;
  for (const [index, row] of progress.entries()) {
    if (!row) { gap = true; continue; }
    if (gap || !binding(row.value, config, files.civilDate) || row.value.type !== "pilot-cycle-progress"
      || row.value.claimSha256 !== claim.sha256 || row.value.step !== CYCLE_STEPS[index]
      || !plain(row.value.evidence)) fail("DAY_PROGRESS_INVALID");
  }
  const completedSteps = progress.filter(Boolean).map(row => row.value.step);
  if (outcome) {
    const saved = outcome.value;
    if (!binding(saved, config, files.civilDate) || saved.type !== "pilot-cycle-day-outcome"
      || saved.claimSha256 !== claim.sha256 || !plain(saved.receipt)
      || saved.receiptSha256 !== hash(json(saved.receipt))) fail("DAY_OUTCOME_INVALID");
    const receipt = saved.receipt;
    if (receipt.type !== "scoped-pilot-daily-cycle-receipt" || ![0, 78].includes(receipt.code)
      || typeof receipt.counted !== "boolean" || receipt.counted !== (receipt.code === 0)
      || claim.value.k2 && (receipt.counted || receipt.stoppedAt === "K2_TEST_FULL_REGISTERED_HOLD"
        && (receipt.verdict !== null || receipt.registration?.denominator !== 341
          || json(receipt.completedSteps) !== json(CYCLE_STEPS.slice(0, 3))
          || json(completedSteps) !== json(receipt.completedSteps)))
      || receipt.counted && (receipt.verdict?.counted !== true || receipt.verdict.civilDate !== files.civilDate
        || completedSteps.length !== CYCLE_STEPS.length || receipt.stoppedAt !== null
        || json(receipt.completedSteps) !== json(CYCLE_STEPS)
        || receipt.ledgerPrefixSha256 !== progress[0].value.evidence.ledgerPrefixSha256
        || json(receipt.anchorReceipt) !== json(progress[1].value.evidence.anchorReceipt)
        || json(receipt.anchorReceipt) !== json(progress[2].value.evidence.anchorReceipt)
        || progress[2].value.evidence.status !== 0
        || json(receipt.runReceipt) !== json(progress[3].value.evidence.runReceipt)
        || json(receipt.verdict) !== json(progress[4].value.evidence.verdict))) fail("DAY_RECEIPT_INVALID");
    return decision(receipt.counted ? "COMPLETED" : "REVIEW_REQUIRED",
      receipt.counted ? "Retain this day's existing counted receipt; do not run the day again."
        : "Inspect the retained cycle receipt and reconcile its report/acceptance. Do not repeat capture, signing or registration.",
      files, { outcome: files.outcome, completedSteps, receipt });
  }
  if (alive(claim.value.pid)) return decision("IN_PROGRESS", "A live process owns this day; leave its claim intact.", files, { completedSteps });
  return decision(completedSteps.includes("REGISTER_ANCHOR") ? "RECONCILE_ONLY" : "REVIEW_REQUIRED",
    completedSteps.includes("REGISTER_ANCHOR")
      ? "Use the protected selection's existing reconciliation path; it must not claim a new child occurrence or renew the anchor."
      : "Inspect the daily claim and anchor/registration evidence before deciding recovery. Do not blindly rerun the daily command.",
    files, { completedSteps, claim: files.claim });
}

function refused(state) {
  return { schemaVersion: 1, type: "scoped-pilot-daily-cycle-receipt", completedSteps: [],
    stoppedAt: "PILOT_DAY_" + state.state, detail: state.action, counted: false, verdict: null, code: 78, dayState: state };
}

/** The production command supplies its bound executor; this journal supplies no authority or credentials. */
export async function runRecordedPilotDay({ config, execute, qualification = null, dayOwnership = null }) {
  const productionOwner = dayOwnership === null ? null : liveOwner(dayOwnership);
  const productionFull = productionOwner?.domain === "PRODUCTION" && productionOwner.fullWorkflow === true;
  if (dayOwnership !== null) {
    if (productionFull) {
      if (qualification !== null || config !== productionOwner.config || productionOwner.value.route !== "DAILY") fail("DAY_TEST_OWNERSHIP_REQUIRED");
      assertK1OwnedConfig(config); verifyObservedOwnerPhase(productionOwner, "CANONICAL_CLAIM");
    } else {
      if (!qualification) fail("DAY_TEST_OWNERSHIP_REQUIRED");
      inspectPilotTestDayOwnership({ handle: dayOwnership, config, qualification, route: "DAILY" });
    }
  }
  if (typeof execute !== "function") fail("DAY_EXECUTOR_REQUIRED");
  if (qualification) assertPilotTestDayConfinement(config, qualification);
  else if (config.activation !== undefined && !productionFull) fail("DAY_TEST_OWNERSHIP_REQUIRED");
  const started = new Date();
  const files = locations(config, started);
  const state = readPilotDayState(config, started);
  if (!state.newDayAllowed && dayOwnership === null) return refused(state);
  prepareDayDirectories(files);
  const common = { schemaVersion: 1, civilDate: files.civilDate, configSha256: config.configSha256,
    appSnapshotCommit: config.appSnapshotCommit, ownerPrincipalId: config.ownerPrincipalId, ownerEpoch: config.ownerEpoch };
  try {
    if (dayOwnership !== null) {
      const owner = liveOwner(dayOwnership);
      if (owner.cycleConsumed) fail("DAY_EXECUTION_ALREADY_CONSUMED");
      owner.cycleConsumed = true;
    } else if (qualification) dayOwnership = claimPilotTestDay({ config, qualification, route: "DAILY", expectedCivilDate: files.civilDate });
    else create(files.claim, { ...common, type: "pilot-cycle-day-claim", pid: process.pid, claimedAt: started.toISOString() });
    if (dayOwnership !== null) liveOwner(dayOwnership).cycleConsumed = true;
  }
  catch (error) {
    if (!["EEXIST", "DAY_ALREADY_OWNED"].includes(error.code)) throw error;
    return refused(readPilotDayState(config, started));
  }
  const claimSha256 = read(files.claim).sha256;
  let next = 0;
  const recordProgress = async ({ step, evidence }) => {
    if (step !== CYCLE_STEPS[next] || !plain(evidence)) fail("DAY_PROGRESS_ORDER_INVALID");
    const owner = dayOwnership === null ? null : liveOwner(dayOwnership);
    let stableEvidence = evidence;
    if (owner?.observedPreclaim) {
      if(next===0){
        verifyObservedOwnerPhase(owner, "CANONICAL_CLAIM");
        stableEvidence = k1Data(evidence, ["ledgerPrefixSha256"]);
        if (stableEvidence.ledgerPrefixSha256 !== observedOwnedContext(owner).ledgerPrefixSha256
          || stableEvidence.ledgerPrefixSha256 !== hash(k1Ledger(owner.config))) fail("DAY_K1_CONTEXT_CHANGED");
      } else if(next===1&&owner.testSigning?.registrationTest&&owner.testSigning.renewed&&!owner.testSigning.renewalProgress){
        signingContext(dayOwnership);
        stableEvidence=k1Data(evidence,owner.captureLivenessReceipt?["anchorReceipt","captureLiveness"]:["anchorReceipt"]);
        if(stableEvidence.anchorReceipt!==owner.testSigning.renewalReceipt
          || stableEvidence.captureLiveness!==owner.captureLivenessReceipt)fail("DAY_K1_PROGRESS_RESULT_REFUSED");
      } else if(next===2&&owner.testSigning?.promoted&&!owner.testSigning.registrationProgress){
        signingContext(dayOwnership);stableEvidence=k1Data(evidence,["status","anchorReceipt"]);
        if(stableEvidence.status!==0||stableEvidence.anchorReceipt!==owner.testSigning.renewalReceipt)fail("DAY_K1_PROGRESS_RESULT_REFUSED");
        const request = requestWorkerSuccessor(owner);
        if (request) {
          owner.testSigning.workerHandoffRequest = request;
          stableEvidence = { ...stableEvidence, workerHandoff: request };
        }
      } else if(next===3&&owner.scopedDay&&!owner.scopedDay.runProgress){
        scopedOperation(owner.scopedDay.operation.token,["REPORTED"]);verifyK1ManagedBaseline(observedOwnerContext(owner));
        stableEvidence=k1Data(evidence,["runReceipt"]);
        if(stableEvidence.runReceipt!==owner.scopedDay.runReceipt||hash(k1Ledger(owner.config))!==owner.scopedCompared.ledgerSha256)
          fail("DAY_K1_PROGRESS_RESULT_REFUSED");
      } else if(next===4&&owner.scopedDay?.runProgress&&!owner.scopedDay.verdictProgress){
        scopedOperation(owner.scopedDay.operation.token,["REPORTED"]);verifyK1ManagedBaseline(observedOwnerContext(owner));
        stableEvidence=k1Data(evidence,["verdict"]);
        if(!owner.scopedDay.verdict||stableEvidence.verdict!==owner.scopedDay.verdict||hash(k1Ledger(owner.config))!==owner.scopedCompared.ledgerSha256)
          fail("DAY_K1_PROGRESS_RESULT_REFUSED");
      } else fail("DAY_K1_NEXT_PHASE_NOT_QUALIFIED");
    }
    directory(files.cycles);
    const progress = { ...common, type: "pilot-cycle-progress", claimSha256, step, evidence: stableEvidence,
      recordedAt: new Date().toISOString() };
    create(files.progress(next), progress);
    if (owner?.observedPreclaim) {
      const stored = presenceRead(files.progress(next));
      if (stored.sha256 !== hash(json(progress))) fail("DAY_K1_MANAGED_STATE_CHANGED");
      advanceK1ManagedBaseline(observedOwnerContext(owner), [[files.progress(next), stored]], [files.cycles]);
      if(next===0)owner.observedPhase = "LEDGER_PREFIX_RECORDED";
      else if(next===1)owner.testSigning.renewalProgress=true;
      else if(next===2)owner.testSigning.registrationProgress=true;
      else if(next===3)owner.scopedDay.runProgress=true;
      else if(next===4)owner.scopedDay.verdictProgress=true;
    }
    next += 1;
  };
  let receipt;
  try {
    receipt = await execute({ recordProgress, civilDate: files.civilDate, dayOwnership });
    if (productionOwner?.k2Test && k2RegistrationHolds.get(receipt) !== productionOwner) fail("DAY_K2_TEST_RESULT_REFUSED");
  }
  catch (error) {
    receipt = { schemaVersion: 1, type: "scoped-pilot-daily-cycle-receipt", completedSteps: CYCLE_STEPS.slice(0, next),
      stoppedAt: "PILOT_DAY_EXECUTOR_FAILED", detail: String(error.code ?? "UNEXPECTED_FAILURE").slice(0, 100),
      counted: false, verdict: null, code: 78 };
  } finally { closePilotTestDayOwnership(dayOwnership); }
  try {
    directory(files.cycles);
    create(files.outcome, { ...common, type: "pilot-cycle-day-outcome", claimSha256, receipt,
      receiptSha256: hash(json(receipt)), recordedAt: new Date().toISOString() });
    // Validate the composed receipt against the progress actually preserved, never a success label alone.
    readPilotDayState(config, started);
  } catch (error) {
    return { schemaVersion: 1, type: "scoped-pilot-daily-cycle-receipt", completedSteps: CYCLE_STEPS.slice(0, next),
      stoppedAt: "PILOT_DAY_EVIDENCE_FAILED", detail: String(error.code ?? "UNEXPECTED_FAILURE").slice(0, 100),
      counted: false, verdict: null, code: 78, evidence: { claim: files.claim, outcome: files.outcome } };
  }
  return Object.freeze({ ...receipt, evidence: { claim: files.claim, outcome: files.outcome } });
}

async function refreshProductionK1Prepared(prepared) {
  assertK1OwnedConfig(prepared.config);
  verifyK1ManagedBaseline(prepared);
  validateK1PresenceChallenge(prepared.challenge, new Date());
  if (prepared.presenceAttempt) assertPresenceAttempt(prepared.presenceAttempt);
  const next = await collectProductionK1DayPreparation(prepared.root);
  verifyK1ManagedBaseline(prepared);
  assertK1OwnedConfig(prepared.config);
  validateK1PresenceChallenge(prepared.challenge, new Date());
  if (prepared.presenceAttempt) assertPresenceAttempt(prepared.presenceAttempt);
  const expectedDay = readPilotDayState(prepared.config);
  const ownsReserved = prepared.presenceAttempt && expectedDay.state === "K1_PRESENCE_RESERVED"
    && expectedDay.presenceAttempt === prepared.presenceAttempt.files.presenceAttempt;
  const claimedOwner = prepared.ownerHandle && liveOwner(prepared.ownerHandle);
  const ownsClaim = claimedOwner && claimedOwner.productionPrepared === prepared
    && presenceRead(claimedOwner.files.claim).sha256 === claimedOwner.claimSha256;
  const missing = next.missing.filter(code => !((ownsReserved || ownsClaim) && code === "PILOT_DAY_ALREADY_OWNED"));
  if (missing.length || canonicalCatalogJson(next.dayState) !== canonicalCatalogJson(expectedDay)
    || next.externalFactsSha256 !== prepared.externalFactsSha256
    || next.externalIdentitySha256 !== prepared.externalIdentitySha256
    || next.nativeLogicalStateSha256 !== prepared.observedBaseline.logicalStateSha256
    || next.config.configSha256 !== prepared.config.configSha256)
    fail("DAY_K1_PRODUCTION_CONTEXT_CHANGED");
  assertProductionK1ObservationCurrent(prepared, next);
  return next;
}
function assertProductionK1ObservationCurrent(prepared, next) {
  const expires = typeof next.minimumExpiresAt === "string" ? Date.parse(next.minimumExpiresAt) : NaN;
  if (!Number.isFinite(expires) || expires <= Date.now()) fail("DAY_K1_PRODUCTION_CONTEXT_CHANGED");
  validateK1PresenceChallenge(prepared.challenge, new Date());
  inspectProtectedPreclaimObservationOrigin(next.observation);
  prepared.currentObservation = next.observation;
}
/** Read-only token consumer for the fixed presence module. Tokens exist only after the original durable intent and nonce. */
export function readProductionK1PresenceDispatch(token) {
  const prepared = productionPresenceDispatches.get(token);
  if (!prepared || prepared.domain !== "PRODUCTION" || !prepared.attempted || !prepared.presenceAttempt
    || prepared.dispatchPhase !== "DISPATCHING") fail("DAY_K1_ORIGINAL_PRODUCTION_DISPATCH_REQUIRED");
  assertK1OwnedConfig(prepared.config);
  assertPresenceAttempt(prepared.presenceAttempt); verifyK1ManagedBaseline(prepared);
  validateK1PresenceChallenge(prepared.challenge, new Date());
  inspectProtectedPreclaimObservationOrigin(prepared.currentObservation);
  return Object.freeze({ root: prepared.root, canonicalChallengeBytes: canonicalCatalogJson(prepared.challenge),
    providerRecordSha256: prepared.providerRecordSha256 });
}
/**
 * Root-only inactive implementation of the original production presence/claim boundary.
 * It stops and closes its private owner at CANONICAL_CLAIM; the daily/anchor entries remain held.
 * Empty actual source/adoption pins cannot reach an intent, helper or claim.
 */
export async function runProductionK1CanonicalClaimBoundary(root) {
  if (arguments.length !== 1) fail("DAY_K1_ROOT_ONLY_REQUIRED");
  return runProductionK1Boundary(root, false);
}
/** One root-only original FULL comparison; closes at HOLD before any signing or registration. */
export async function runProductionK1ObservedFullBoundary(root) {
  if (arguments.length !== 1) fail("DAY_K1_ROOT_ONLY_REQUIRED");
  return runProductionK1Boundary(root, true);
}
/** Fixed same-owner continuation. Existing claim and comparison entries retain their terminal stops. */
export async function runProductionK1DayWorkflow(root) {
  if (arguments.length !== 1) fail("DAY_K1_ROOT_ONLY_REQUIRED");
  return runProductionK1Boundary(root, true, true);
}
/** Root-only association attempt; existing C212/C214/C215 entrypoints keep their accepted stops. */
export async function runProductionK1AssociatedDayWorkflow(root) {
  if(arguments.length!==1)fail("DAY_K1_ROOT_ONLY_REQUIRED");
  return runProductionK1Boundary(root,true,true,true);
}
/** Original connected SCOPED path; older accepted boundary entrypoints retain their stops. */
export async function runProductionK1ObservedScopedDayWorkflow(root) {
  if(arguments.length!==1)fail("DAY_K1_ROOT_ONLY_REQUIRED");
  return runProductionK1Boundary(root,true,true,true,true);
}
async function runProductionK1Boundary(root, fullWorkflow, continuation = false, associateWorker = false, observedScoped = false) {
  let prepared = null, stable = null, ownerHandle = null, dispatchToken = null, environment = null;
  const diagnostic = extra => Object.freeze({ type: "pilot-k1-production-claim-boundary", status: "HOLD", code: 78,
    counted: false, executionAuthority: false, launchAllowed: false, anchorContinuationAllowed: false,
    presenceAttemptWriteAttempted: prepared?.presenceReservationAttempted === true,
    presenceAttemptDurabilityConfirmed: !!prepared?.presenceAttempt,
    presenceAttemptCreated: prepared?.presenceAttempt ? true : prepared?.presenceReservationAttempted ? null : false,
    nativeApprovalAttempted: prepared?.attempted === true,
    nativeApprovalInvoked: prepared?.nativeApprovalConfirmed === true ? true : prepared?.attempted ? null : false,
    claimWriteAttempted: prepared?.claimWriteAttempted === true,
    claimDurabilityConfirmed: prepared?.claimDurabilityConfirmed === true,
    canonicalClaimCreated: prepared?.claimDurabilityConfirmed === true ? true : prepared?.claimWriteAttempted ? null : false,
    ...extra });
  try {
    let initial = await collectProductionK1DayPreparation(root);
    if (initial.missing.length || !initial.dayState.newDayAllowed || !initial.context)
      return diagnostic({ stoppedAt: "K1_PRODUCTION_INPUTS_UNAVAILABLE", missing: initial.missing,
        presenceAttemptCreated: false, canonicalClaimCreated: false, nativeApprovalInvoked: false });
    let captureLivenessIdentity = null;
    if (observedScoped) {
      try { captureLivenessIdentity = (await captureLivenessCredential()).identity; }
      catch { return diagnostic({ stoppedAt: "DAY_K1_LIVENESS_CREDENTIAL_UNAVAILABLE" }); }
    }
    if (fullWorkflow) {
      inspectProtectedPreclaimObservationOrigin(initial.observation);
      const before = initial, { module: loaded } = await loadVerifiedEnvironmentModule(initial.config);
      const original = await import("./freshness-pilot-environment.mjs");
      if (loaded !== original) fail("DAY_K1_ORIGINAL_ENVIRONMENT_REQUIRED");
      initial = await collectProductionK1DayPreparation(root);
      if (initial.missing.length || initial.externalFactsSha256 !== before.externalFactsSha256
        || initial.externalIdentitySha256 !== before.externalIdentitySha256) fail("DAY_K1_PRODUCTION_CONTEXT_CHANGED");
      environment = await original.bindAnchorRenewalEnvironment({ config: initial.config, root });
      await original.prepareOriginalPilotProductionFullEnvironment(environment);
      initial = await collectProductionK1DayPreparation(root);
      if (initial.missing.length || !initial.dayState.newDayAllowed
        || initial.transitionFactsSha256 !== before.transitionFactsSha256
        || initial.transitionIdentitySha256 !== before.transitionIdentitySha256
        || initial.acquisitionLedgerSha256 !== before.acquisitionLedgerSha256
        || initial.nativeLogicalStateSha256 !== before.nativeLogicalStateSha256
        || initial.config.configSha256 !== before.config.configSha256) fail("DAY_K1_PRODUCTION_CONTEXT_CHANGED");
      inspectProtectedPreclaimObservationOrigin(initial.observation);
      assertObservedFiniteJournalContinuation(before.observation, initial.observation);
    }
    stable = Object.freeze(Object.fromEntries(ownerKeys.map(key => [key, initial.config[key]])));
    productionContexts.set(stable, { root });
    assertK1OwnedConfig(stable);
    const metering = Object.freeze({ expectedSourceCount: initial.config.expectedSourceCount,
      expectedHosts: Object.freeze([...initial.config.expectedHosts]), maximumStarts: initial.config.maximumStarts });
    const ownedContext = Object.freeze({ domain: "K1_CANONICAL_DAY_PRODUCTION", ...stable, route: "DAILY",
      projection: initial.context, identity: k1Identity(stable), ledgerPrefixSha256: hash(k1Ledger(stable)), metering,
      externalFactsSha256: initial.externalFactsSha256, externalIdentitySha256: initial.externalIdentitySha256 });
    const now = new Date(), today = civilDateOf(now);
    let expires = Math.min(now.getTime() + 20 * 60000, Date.parse(initial.minimumExpiresAt));
    if (civilDateOf(new Date(expires)) !== today) {
      let lower = now.getTime(), upper = expires;
      while (upper - lower > 1) {
        const mid = Math.floor((upper + lower) / 2);
        if (civilDateOf(new Date(mid)) === today) lower = mid; else upper = mid;
      }
      expires = lower; // The challenge itself never crosses the current New York civil day.
    }
    const challenge = validateK1PresenceChallenge({ schemaVersion: 2, type: "pilot-k1-presence-challenge",
      purpose: "APPROVE_ONE_TODAY_CYCLE_AND_TWO_ANCHOR_RECORDS", signingPath: "K1_SUPERVISED",
      scope: "EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY", civilDate: today, ownerPrincipalId: stable.ownerPrincipalId,
      ownerEpoch: stable.ownerEpoch, configSha256: stable.configSha256,
      ...Object.fromEntries(k1Fields.filter(key => key !== "protectedContextDigest").map(key => [key, initial.context[key]])),
      contextDigest: hash(canonicalCatalogJson(ownedContext)), nonce: crypto.randomBytes(32).toString("hex"),
      appSnapshotCommit: stable.appSnapshotCommit, issuedAt: now.toISOString(), expiresAt: new Date(expires).toISOString() }, now);
    prepared = { domain: "PRODUCTION", fullWorkflow, root, config: stable, captureLivenessIdentity,
      transitionFactsSha256: initial.transitionFactsSha256, transitionIdentitySha256: initial.transitionIdentitySha256,
      associationContinuitySha256:initial.associationContinuitySha256,associationIdentitySha256:initial.associationIdentitySha256,
      associationSuccessorContinuitySha256: initial.associationSuccessorContinuitySha256, workerAdoption: initial.workerAdoption,
      route: "DAILY", ownedContext, challenge, attempted: false,
      presenceReservationAttempted: false, presenceAttempt: null, providerRecordSha256: initial.providerRecordSha256,
      publicKeySpkiSha256: initial.publicKeySpkiSha256, externalFactsSha256: initial.externalFactsSha256,
      externalIdentitySha256: initial.externalIdentitySha256, challengeHandle: Object.freeze({}),
      observedBaseline: { files: k1ManagedInventory(stable.stateRoot), logicalStateSha256: null,
        wall: Date.now(), monotonic: process.hrtime.bigint() } };
    k1Challenges.set(prepared.challengeHandle, prepared);
    const logical = await inspectPilotReadonlyLogicalState(stable.stateRoot);
    verifyK1ManagedBaseline(prepared);
    if (logical.logicalStateSha256 !== initial.nativeLogicalStateSha256) fail("DAY_K1_LOGICAL_CONTEXT_CHANGED");
    prepared.observedBaseline.logicalStateSha256 = logical.logicalStateSha256;
    prepared.observedBaseline.logicalState = logical.logicalState;
    if (fullWorkflow) {
      const { inspectFirstK1DayBootstrap } = await import("./freshness-k1-retained-recovery.mjs");
      const bootstrap = await inspectFirstK1DayBootstrap(root, stable.stateRoot);
      if (bootstrap) {
        verifyK1ManagedBaseline(prepared);
        if (bootstrap.logicalStateSha256 !== logical.logicalStateSha256
          || hash(bootstrap.ledger) !== ownedContext.ledgerPrefixSha256)
          fail("DAY_K1_RETAINED_BASELINE_CHANGED");
        retainedK1ScopedModels.set(stable.stateRoot, bootstrap);
      }
    }
    prepared.originalPreclaimFiles=new Map(prepared.observedBaseline.files);
    prepared.ownedContext = Object.freeze({ ...ownedContext, nativeLogicalStateSha256: logical.logicalStateSha256,
      managedFileInventorySha256: inventoryDigest(prepared.observedBaseline.files) });
    prepared.challenge = validateK1PresenceChallenge({ ...challenge,
      contextDigest: hash(canonicalCatalogJson(prepared.ownedContext)) }, new Date());
    await refreshProductionK1Prepared(prepared);
    reserveK1PresenceAttempt(prepared); // Original exclusive/fsynced intent then nonce; every partial failure burns today.
    await refreshProductionK1Prepared(prepared); // Fresh availability and Worker witness over only the exact owned additions.
    prepared.attempted = true; prepared.dispatchPhase = "DISPATCHING"; // Before import/launch, including every refusal.
    dispatchToken = Object.freeze({}); productionPresenceDispatches.set(dispatchToken, prepared);
    const returned = await dispatchProductionK1Presence(dispatchToken);
    prepared.nativeApprovalConfirmed = returned.nativeReaped === true;
    prepared.dispatchPhase = "RETURNED"; productionPresenceDispatches.delete(dispatchToken);
    assertPresenceAttempt(prepared.presenceAttempt); verifyK1ManagedBaseline(prepared);
    if (returned.providerRecordSha256 !== prepared.providerRecordSha256 || !returned.nativeReaped
      || typeof returned.receiptBytes !== "string" || Buffer.byteLength(returned.receiptBytes) > 4096
      || typeof returned.publicKeySpki !== "string"
      || hash(Buffer.from(returned.publicKeySpki, "base64url")) !== prepared.publicKeySpkiSha256)
      fail("DAY_K1_PRODUCTION_RECEIPT_REFUSED");
    const receipt = JSON.parse(returned.receiptBytes);
    if (canonicalCatalogJson(receipt) !== returned.receiptBytes) fail("DAY_K1_CANONICAL_RECEIPT");
    await refreshProductionK1Prepared(prepared); // The pre-prompt 6.5s provider observation is never extended.
    const checked = await inspectK1PresenceSignature({ receipt, expectedChallenge: prepared.challenge, now: new Date(),
      pinnedKeys: { [K1_TOUCHID_KEY_ID]: returned.publicKeySpki } });
    if (!checked.valid) fail("DAY_K1_SIGNATURE_REFUSED");
    await refreshProductionK1Prepared(prepared); // Recollect again after key import/signature verification.
    assertPresenceAttempt(prepared.presenceAttempt); verifyK1ManagedBaseline(prepared);
    validateK1PresenceChallenge(prepared.challenge, new Date());
    const k1 = { type: "pilot-K1-PRODUCTION-claim-evidence", ownedContext: prepared.ownedContext,
      challenge: prepared.challenge, receipt, receiptSha256: hash(returned.receiptBytes),
      publicKeySpki: returned.publicKeySpki, providerRecordSha256: prepared.providerRecordSha256,
      presenceAttemptSha256: prepared.presenceAttempt.intent.sha256, executionAuthority: false, humanPresenceQualified: true };
    prepared.claimWriteAttempted = true;
    ownerHandle = persistCanonicalDayClaim({ stable, route: "DAILY", expectedCivilDate: prepared.challenge.civilDate,
      k1, presenceAttempt: prepared.presenceAttempt });
    prepared.claimDurabilityConfirmed = true;
    const owner = owners.get(ownerHandle), claim = presenceRead(owner.files.claim);
    if (claim.sha256 !== owner.claimSha256) fail("DAY_K1_MANAGED_STATE_CHANGED");
    advanceK1ManagedBaseline(prepared, [[owner.files.claim, claim]], [owner.files.cycles]);
    owner.observedPreclaim = prepared.observedBaseline; owner.observedPhase = "CANONICAL_CLAIM";
    if (fullWorkflow) {
      owner.fullWorkflow = true; owner.productionContinuation = continuation; owner.productionPrepared = prepared; prepared.ownerHandle = ownerHandle; prepared.environment = environment;
      owner.workerAssociationRequested = associateWorker;
      // A fixed private sibling keeps executor evidence writes outside the protected input
      // root's directory identity. Its path is derived only from that canonical root.
      const evidenceHome=path.join(path.dirname(root),".k1-evidence-"+hash(root).slice(0,24));
      if(!fs.existsSync(evidenceHome))fs.mkdirSync(evidenceHome,{mode:0o700});
      directory(evidenceHome);
      prepared.evidenceRoot=path.join(evidenceHome,owner.files.civilDate+"."+owner.value.claimToken);
      fs.mkdirSync(prepared.evidenceRoot,{mode:0o700});syncDirectory(evidenceHome);
      create(path.join(prepared.evidenceRoot,"original-preclaim-protected-bindings.json"),{
        schemaVersion:1,type:"ORIGINAL_PRECLAIM_PROTECTED_BINDING_DATA",canonicalClaimSha256:owner.claimSha256,
        bindings:initial.observation.stableBindings,protectedContextDigest:initial.context.protectedContextDigest,
        files:[...prepared.originalPreclaimFiles],
        nativeLogicalStateSha256:initial.nativeLogicalStateSha256,executionAuthority:false,counted:false});
      const day = await runRecordedPilotDay({ config: stable, dayOwnership: ownerHandle, execute: async ({ recordProgress }) => {
        await refreshProductionK1Prepared(prepared);
        await recordProgress({ step: CYCLE_STEPS[0], evidence: { ledgerPrefixSha256: prepared.ownedContext.ledgerPrefixSha256 } });
        if (continuation) {
          const renewal = await import("./freshness-pilot-anchor-renewal.mjs");
          const renewed = await renewal.renewConfiguredPilotAnchor({ root, environment, dayOwnership: ownerHandle,
            expectedConfigSha256: stable.configSha256 });
          if (renewed.code !== 0) return { schemaVersion: 1, type: "scoped-pilot-daily-cycle-receipt",
            completedSteps: [CYCLE_STEPS[0]], stoppedAt: renewed.stoppedAt, detail: renewed.reason ?? null,
            code: 78, counted: false, verdict: null, anchorReceipt: renewed };
          const captureLiveness = observedScoped ? await publishOwnedK1ScopedCaptureLiveness(ownerHandle, renewed) : null;
          await recordProgress({ step: CYCLE_STEPS[1], evidence: { anchorReceipt: renewed.receipt,
            ...(captureLiveness ? { captureLiveness } : {}) } });
          const original = await import("./freshness-pilot-environment.mjs");
          const daily = original.bindDailyCycleEnvironment({ config: initial.config, root, dayOwnership: ownerHandle });
          const registered = await daily.registerAnchor({ anchor: renewed.renewal });
          if (registered.status !== 0) fail("DAY_K1_PRODUCTION_REGISTRATION_REFUSED");
          await recordProgress({ step: CYCLE_STEPS[2], evidence: { status: 0, anchorReceipt: renewed.receipt } });
          if(associateWorker){
            const association=await completeOriginalProductionWorkerAssociation(ownerHandle);
            if(observedScoped&&association.status==="MATCHED"){
              const scopedResult=await runOriginalProductionScopedConnection(ownerHandle,daily);
              await recordProgress({step:CYCLE_STEPS[3],evidence:{runReceipt:scopedResult}});
              const report=scopedResult.reportAssociation;
              // This is the fixed bridge's independently read-back Worker result, never a caller label.
              // A monitoring tick is not invented by the day runner. Its absence remains criterion e7.
              const workerStatus=report?.status==="MATCHED"?{reportStatus:report.workerReportStatus,acceptedReports:report.acceptedReports,incident:report.incident}:null;
              const verdict=evaluateCountedCycle({receipt:scopedResult,allocation:daily.allocation,ledgerPath:stable.ledgerPath,
                ledgerPrefixSha256:prepared.ownedContext.ledgerPrefixSha256,anchorReceipt:renewed.receipt,asOf:new Date(),workerStatus,tick:null});
              owner.scopedDay.verdict=verdict;
              await recordProgress({step:CYCLE_STEPS[4],evidence:{verdict}});
              return {schemaVersion:1,type:"scoped-pilot-daily-cycle-receipt",completedSteps:[...CYCLE_STEPS],stoppedAt:null,
                code:verdict.counted?0:78,counted:verdict.counted,verdict,ledgerPrefixSha256:prepared.ownedContext.ledgerPrefixSha256,
                anchorReceipt:renewed.receipt,localRegistration:registered,workerAssociation:association,
                runReceipt:scopedResult,privateOwnerClosed:true};
            }
            return {schemaVersion:1,type:"scoped-pilot-daily-cycle-receipt",
              completedSteps:CYCLE_STEPS.slice(0,3),stoppedAt:association.status==="MATCHED"
                ? "SCOPED_OBSERVED_TRANSITION_MODEL_REQUIRED" : "LOCAL_REGISTERED_WORKER_ASSOCIATION_REQUIRED",
              code:78,counted:false,verdict:null,anchorReceipt:renewed.receipt,localRegistration:registered,
              workerAssociation:association,privateOwnerClosed:true};
          }
          // Native intake changes the local six-field tuple. It creates no Worker expectation or adoption.
          // The Worker witness still derives recordControl from its independently deployed static environment.
          return { schemaVersion: 1, type: "scoped-pilot-daily-cycle-receipt",
            completedSteps: CYCLE_STEPS.slice(0, 3), stoppedAt: "LOCAL_REGISTERED_WORKER_ASSOCIATION_REQUIRED",
            code: 78, counted: false, verdict: null, anchorReceipt: renewed.receipt,
            localRegistration: registered, privateOwnerClosed: true };
        }
        preparePilotTestObservedAnchorDirectory(ownerHandle);
        const association = consumePilotTestAnchorOwnership({ handle: ownerHandle, config: stable, qualification: null });
        createPilotTestObservedAnchorSubclaim(ownerHandle, { schemaVersion: 2, type: "pilot-anchor-day-claim",
          civilDate: owner.files.civilDate, claimedAt: new Date().toISOString(), pid: process.pid, mode: "PRODUCTION",
          signingPath: stable.signingPath, configSha256: stable.configSha256, delegationSha256: null, supervisor: null,
          dayOwnership: association });
        await refreshProductionK1Prepared(prepared);
        const observed = await environment.captureAttempt(ownerHandle);
        return { schemaVersion: 1, type: "scoped-pilot-daily-cycle-receipt", completedSteps: [CYCLE_STEPS[0]],
          stoppedAt: "K1_PRODUCTION_FULL_COMPARED_HOLD", code: 78, counted: false, verdict: null, observation: observed };
      } });
      return diagnostic({ stoppedAt: day.stoppedAt, canonicalClaimCreated: true, privateOwnerClosed: true,
        humanPresenceQualified: true, dayOutcome: day, evidenceRoot: prepared.evidenceRoot });
    }
    return diagnostic({ stoppedAt: "K1_PRODUCTION_CANONICAL_CLAIM_PHASE_HELD", canonicalClaimCreated: true,
      canonicalClaimSha256: owner.claimSha256, presenceAttemptCreated: true, nativeApprovalInvoked: true,
      privateOwnerClosed: true, humanPresenceQualified: true });
  } catch (error) {
    const code = typeof error?.code === "string" ? error.code : String(error?.message ?? "").match(/\b(?:DAY|K1|PRODUCTION)_[A-Z0-9_]{1,100}\b/)?.[0] ?? "K1_PRODUCTION_BOUNDARY_REFUSED";
    return diagnostic({ stoppedAt: code, privateOwnerClosed: true });
  } finally {
    if (ownerHandle) closePilotTestDayOwnership(ownerHandle);
    environment?.close();
    if (dispatchToken) productionPresenceDispatches.delete(dispatchToken);
    if (prepared) k1Challenges.delete(prepared.challengeHandle);
    if (stable) productionContexts.delete(stable);
  }
}
