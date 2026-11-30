#!/usr/bin/env node
// Production anchor renewal: the caller that puts a record-judge signing path behind
// `renewPilotAnchor`, chosen by an explicit configuration.
//
// Before this file the chain `runDailyPilotCycle -> renewPilotAnchor -> assemble ->
// signRecordJudge` had no production binding: `assemble` was "pre-bound by the operator" and
// the K-2 delegation gate was called only from its own tests. This module is that binding.
// It decides four things and nothing else:
//
//   1. **Which signing path runs**, from `<root>/pilot-anchor-renewal.json` (0600, owner, one
//      link): `K1_SUPERVISED` calls the signer directly with a named person present and never
//      reads a delegation; `K2_DELEGATED` puts every binding through `delegatedRecordJudgeSigner`
//      and never calls the signer for a binding the gate refuses.
//   2. **Whether it may run at all.** A production invocation requires `activation: "ACTIVE"`
//      and PRODUCTION role keys. A qualification invocation requires `INACTIVE`, TEST role keys
//      and a disposable root outside the operational ledger — TEST evidence can never become
//      operational authority through this file.
//   3. **That a civil day renews at most once.** The day is claimed with an exclusive create
//      before anything is captured; a restart finds the claim and refuses, whatever state the
//      earlier process reached. Every delegated signature is journaled before the signer runs,
//      so the gate's one-anchor-per-day bound is fed from durable state, not from memory.
//   4. **What a refusal says.** Every stop writes an outcome file and returns a report naming
//      what moved and what a person would have to re-decide.
//
// It performs no acquisition itself (the metered capture is `environment.captureAttempt`),
// holds no key (the signer is `environment.recordJudgeSign`), and installs, issues or activates
// nothing.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { assemblePilotAnchorFromPublishedAttempt, renewPilotAnchor } from "./freshness-pilot-anchor-build.mjs";
import {
  DELEGATED_APPROVAL_CONDITIONS, assertionSetHash, delegatedRecordJudgeSigner, validateRecordJudgeDelegation,
} from "./freshness-record-judge-delegation.mjs";
import { reserveRecordJudgeSigning, snapshotRecordJudgeSigningRequest } from "./freshness-record-signing-reservation.mjs";
import { loadA6AuthorityRevocationFloor } from "./a6-authority-revocation-floor.mjs";
import { APPROVED_ACQUISITION_LEDGER } from "./acquisition-approved-extension.mjs";
import { loadVerifiedEnvironmentModule } from "./freshness-pilot-environment-loader.mjs";

const originalFullRenewalTickets = new WeakMap(), originalRenewalOutcomes=new WeakMap();
/** Only the actual compiled finalizer creates this prewrite ticket and retains its original FD. */
export function readOriginalObservedRenewalOutcome(ticket) {
  const entry=originalRenewalOutcomes.get(ticket);if(!entry)fail("ORIGINAL_RENEWAL_OUTCOME_REQUIRED");
  return Object.freeze({...entry,identity:entry.identity?Object.freeze([...entry.identity]):null});
}
/** A caller cannot create a ticket: only this module's actual configured assembly closure does. */
export function readActiveOriginalFullRenewalTicket(ticket) {
  const value = originalFullRenewalTickets.get(ticket);
  if (!value || value.phase !== "RUNNING") fail("ORIGINAL_FULL_RENEWAL_TICKET_REQUIRED");
  return Object.freeze({ environment: value.environment, dayOwnership: value.dayOwnership,
    comparison: value.comparison, ledger: value.ledger, generatedAt: value.generatedAt, supervisor: value.supervisor, signingTest: (value.signingTest || value.production), registrationTest:value.registrationTest, production: value.production === true });
}
/** Only a privately created unused ticket chooses the fixed clock cardinality. */
export function readOriginalFullRenewalEvaluationCount(ticket, comparison) {
  const value = originalFullRenewalTickets.get(ticket);
  if (!value || value.phase !== "NEW" || value.comparison !== comparison) fail("ORIGINAL_FULL_RENEWAL_TICKET_REQUIRED");
  return (value.signingTest || value.production) ? 22 : 12;
}
/** Named fixed-operation consumer; the closure and settlement method are never caller supplied. */
export async function consumeOriginalFullRenewalTicket({ ticket, comparison, ledger }) {
  const value = originalFullRenewalTickets.get(ticket);
  if (!value || value.phase !== "NEW" || value.comparison !== comparison) fail("ORIGINAL_FULL_RENEWAL_TICKET_REQUIRED");
  value.phase = "RUNNING"; value.ledger = ledger;
  const original = await import("./freshness-pilot-environment.mjs");
  let thrown, settled, assembled, result, cleanupFailure;
  try {
    await original.bindOriginalPilotTestFullRenewalTicket(ticket);
    try { assembled = await value.assemble(); } catch (error) { thrown = error; }
    finally { await value.settleInflight(); settled = await Promise.allSettled(value.promises); }
    if ((value.signingTest || value.production) && thrown) throw thrown;
    const { A6_PILOT_SCOPES } = await import("../shared/a6PilotScopes.js");
    const ids = [...A6_PILOT_SCOPES.EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY.recordIds].sort();
    const requests = [...value.requests].sort((a, b) => a.index - b.index);
    const bridgeHash = requests.length === 2 ? sha256(JSON.stringify(requests[0].bridge.document)) : null;
    if (settled.length !== 2 || requests.length !== 2
      || ((value.signingTest || value.production) ? thrown || settled.some(result => result.status !== "fulfilled")
        : thrown?.code !== "DAY_K1_SIGNING_NOT_QUALIFIED"
          || settled.some(result => result.status !== "rejected" || result.reason?.code !== "DAY_K1_SIGNING_NOT_QUALIFIED"))
      || JSON.stringify(requests.map(request => request.index)) !== "[0,1]"
      || JSON.stringify(requests.map(request => request.binding.recordId).sort()) !== JSON.stringify(ids)
      || requests.some(request => request.binding.surfaceId !== "REWARDS_CATALOG"
        || request.approvedAt !== value.generatedAt || sha256(JSON.stringify(request.bridge.document)) !== bridgeHash
        || request.recordContractHash !== requests[0].recordContractHash
        || request.resolution.errors.length || request.resolution.warnings.length
        || request.resolution.resolvedAssertions !== request.binding.assertions.length || request.binding.sources.length !== 1))
      fail("ORIGINAL_FULL_RENEWAL_UNSIGNED_REFUSED");
    if ((value.signingTest || value.production)) {
      const ownership = await import("./freshness-pilot-day-state.mjs");
      const complete = ownership.inspectPilotTestObservedSigningCompletion(value.dayOwnership, ticket);
      const facts = original.inspectOriginalPilotTestFullEnvironment(value.environment).signedFacts;
      if (!assembled?.verified || assembled.directory !== complete.releaseDirectory || facts.length !== 2
        || facts.some(fact => fact.evidencePersisted !== true)) fail("ORIGINAL_FULL_RENEWAL_SIGNED_REFUSED");
      if(value.registrationTest || value.production)await original.retainOriginalPilotTestRegistrationAssembly(ticket,assembled);
      result = { type: value.production ? "ORIGINAL_FULL_NORMAL_RENEWAL_SIGNED_PRODUCTION" : "ORIGINAL_FULL_NORMAL_RENEWAL_SIGNED_HELD_TEST_ONLY", normalRenewalRouteConnected: true,
        ...complete, recordIds: ids, unsignedBridgeHash: bridgeHash, evaluationClockInputs: 22,
        nativeReaderAccepted: true, heldBeforeRegistration: value.registrationTest!==true, captureAllowed: false };
    } else {
    result = { type: "ORIGINAL_FULL_NORMAL_RENEWAL_UNSIGNED_HELD_TEST_ONLY", normalRenewalRouteConnected: true,
      unsignedBindings: 2, recordIds: ids, unsignedBridgeHash: bridgeHash, evaluationClockInputs: 12,
      heldBeforeSigningReservation: true, signingReservations: 0, signatures: 0, releaseWritten: false,
      executionAuthority: false, captureAllowed: false, counted: false };
    }
  } finally {
    try { await value.settleInflight(); await original.clearOriginalPilotTestFullRenewalTicket(ticket); }
    catch (cleanup) { cleanupFailure = cleanup; }
    finally { value.ledger = null; value.phase = "SPENT"; originalFullRenewalTickets.delete(ticket); }
  }
  if (cleanupFailure) throw cleanupFailure;
  return result;
}

export const ANCHOR_RENEWAL_CONFIG = "pilot-anchor-renewal.json";
export const ANCHOR_RENEWAL_TYPE = "pilot-anchor-renewal";
export const SIGNING_PATH = Object.freeze({ SUPERVISED: "K1_SUPERVISED", DELEGATED: "K2_DELEGATED" });
export const ROLE_KEYS_TYPE = "record-judge-delegation-role-keys";
export const TIME_ZONE = "America/New_York";

const CONFIG_KEYS = [
  "activation", "appSnapshotCommit", "delegation", "environmentModule", "environmentModuleSha256", "expectedHosts",
  "expectedSourceCount", "ledgerPath", "maximumStarts", "ownerEpoch", "ownerPrincipalId", "revocation", "schemaVersion",
  "signingPath", "stateRoot", "type",
];
/** Where a state root keeps its renewal journal. Derived, never configured: see `journalPaths`. */
export const RENEWAL_JOURNAL_DIRECTORY = "pilot-anchor-renewal";

/**
 * The production reviewer and judge keys a K-2 delegation may be signed by, pinned in reviewed
 * code exactly as the acquisition grants are. **Empty: no production delegation key exists**, so
 * a production K2_DELEGATED run refuses until a reviewed commit pins Michael's two keys.
 *
 * Review round 12 (M1) showed why a label is not enough: the role-keys file said which
 * environment it served, and TEST keys relabelled PRODUCTION ran a production renewal to the
 * signer. The label is still checked; it is no longer the control. Each entry is
 * `{ role: "reviewer" | "judge", credentialId, principalId, publicKeySpkiSha256 }`.
 */
export const PINNED_PRODUCTION_DELEGATION_ROLE_KEYS = Object.freeze([]);
const ROLE_KEY_FIELDS = ["credentialId", "principalId", "publicKeyPem", "validFrom", "validUntil"];
const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;
const COMMIT = /^[a-f0-9]{40}$/u;
const HOST = /^[a-z0-9.-]{1,253}$/u;

const fail = (code, detail) => {
  throw Object.assign(new TypeError("pilot anchor renewal: " + code + (detail ? ": " + detail : "")), { code });
};
const sha256 = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
const plain = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value)
  && Object.getPrototypeOf(value) === Object.prototype;
const exactKeys = (value, keys) => plain(value)
  && JSON.stringify(Object.keys(value).sort()) === JSON.stringify([...keys].sort());
const absolute = (value) => typeof value === "string" && path.isAbsolute(value) && path.resolve(value) === value;
const identityOrNull = (value) => (typeof value === "string" && ID.test(value) ? value : null);
const codeOf = (error) => {
  try {
    const code = error?.code;
    return typeof code === "string" && /^[A-Za-z][A-Za-z0-9_]{0,63}$/u.test(code) ? code : "UNEXPECTED_FAILURE";
  } catch { return "UNEXPECTED_FAILURE"; }
};
// Reports, outcome files and the daily receipt are operator-facing and may carry runtime error
// text, so control and format characters are escaped as they are in the gate's own reasons.
const UNSAFE_IN_REPORT = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;
const messageOf = (error) => {
  try {
    return String(error?.message ?? error).slice(0, 600).replace(UNSAFE_IN_REPORT,
      (character) => "\\u" + character.codePointAt(0).toString(16).padStart(4, "0"));
  } catch { return "unreadable failure"; }
};

/** A file only its owner can write, not a link, not shared. Returns the parsed value and its hash. */
function readProtectedJson(file, label) {
  if (!absolute(file)) fail("PROTECTED_FILE_PATH_REQUIRED", label);
  let fd;
  try { fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW); }
  catch (error) { fail("PROTECTED_FILE_UNREADABLE", `${label} (${codeOf(error)})`); }
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.uid !== process.getuid() || stat.nlink !== 1 || (stat.mode & 0o077) !== 0
      || stat.size < 2 || stat.size > 4 * 1024 * 1024) fail("PROTECTED_FILE_REQUIRED", label);
    const bytes = fs.readFileSync(fd);
    let value;
    try { value = JSON.parse(bytes.toString("utf8")); } catch { fail("PROTECTED_FILE_INVALID_JSON", label); }
    return { value, sha256: sha256(bytes) };
  } finally { fs.closeSync(fd); }
}

function protectedDirectory(directory, label) {
  if (!absolute(directory)) fail("PROTECTED_DIRECTORY_REQUIRED", label);
  let stat;
  try { stat = fs.lstatSync(directory); } catch { fail("PROTECTED_DIRECTORY_REQUIRED", label); }
  if (!stat.isDirectory() || stat.isSymbolicLink() || stat.uid !== process.getuid() || (stat.mode & 0o077) !== 0
    || fs.realpathSync(directory) !== directory) fail("PROTECTED_DIRECTORY_REQUIRED", label);
  return directory;
}

/** The civil day of `when` in the pilot's zone, as YYYY-MM-DD. */
export function civilDateOf(when, timeZone = TIME_ZONE) {
  if (!(when instanceof Date) || !Number.isFinite(when.getTime())) fail("RENEWAL_CLOCK_INVALID");
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" })
    .formatToParts(when);
  const get = (type) => parts.find((part) => part.type === type)?.value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/**
 * The renewal configuration, validated in full before anything else is read.
 *
 * K-1 must name no delegation and no revocation source: supervised signing is exactly what it
 * was, and a K-1 configuration that carried a delegation would be one edit away from K-2 with
 * no change in what the file says it is. K-2 must name both.
 */
export function readAnchorRenewalConfiguration(root) {
  if (!absolute(root)) fail("RENEWAL_ROOT_REQUIRED");
  protectedDirectory(root, "renewal root");
  const { value: config, sha256: configSha256 } = readProtectedJson(path.join(root, ANCHOR_RENEWAL_CONFIG), "renewal configuration");
  const invalid = (detail) => fail("RENEWAL_CONFIGURATION_INVALID", detail);
  const keys = config?.schemaVersion === 2 ? [...CONFIG_KEYS, "implementationCommit", "implementationInputDigest"] : CONFIG_KEYS;
  if (!exactKeys(config, keys)) invalid("the key set is not the pinned one");
  if (![1, 2].includes(config.schemaVersion) || config.type !== ANCHOR_RENEWAL_TYPE) invalid("type");
  if (config.schemaVersion === 2 && (!COMMIT.test(config.implementationCommit || "")
    || typeof config.implementationInputDigest !== "string" || !/^[a-f0-9]{64}$/u.test(config.implementationInputDigest)))
    invalid("implementation commit and exact input digest");
  if (!["INACTIVE", "ACTIVE"].includes(config.activation)) invalid("activation");
  if (!Object.values(SIGNING_PATH).includes(config.signingPath)) invalid("signingPath");
  for (const key of ["stateRoot", "ledgerPath"]) if (!absolute(config[key])) invalid(key);
  if (config.environmentModule !== null && !absolute(config.environmentModule)) invalid("environmentModule");
  // The environment module is code this process will import, so it is pinned by hash, not path.
  if ((config.environmentModule === null) !== (config.environmentModuleSha256 === null)
    || (config.environmentModuleSha256 !== null && !/^[a-f0-9]{64}$/u.test(config.environmentModuleSha256))) {
    invalid("environmentModuleSha256 pins the environment module, and is null only when it is");
  }
  if (config.activation === "ACTIVE" && config.environmentModule === null) invalid("an ACTIVE renewal names its environment module");
  if (!COMMIT.test(config.appSnapshotCommit || "")) invalid("appSnapshotCommit");
  if (typeof config.ownerPrincipalId !== "string" || !ID.test(config.ownerPrincipalId)) invalid("ownerPrincipalId");
  if (!Number.isSafeInteger(config.ownerEpoch) || config.ownerEpoch < 1) invalid("ownerEpoch");
  if (!Array.isArray(config.expectedHosts) || config.expectedHosts.length === 0
    || config.expectedHosts.some((host) => typeof host !== "string" || !HOST.test(host))) invalid("expectedHosts");
  if (!Number.isSafeInteger(config.expectedSourceCount) || config.expectedSourceCount < 1) invalid("expectedSourceCount");
  if (!Number.isSafeInteger(config.maximumStarts) || config.maximumStarts < config.expectedSourceCount) invalid("maximumStarts");
  if (config.signingPath === SIGNING_PATH.SUPERVISED) {
    if (config.delegation !== null || config.revocation !== null) invalid("K1_SUPERVISED names no delegation and no revocation source");
  } else {
    if (!exactKeys(config.delegation, ["documentFile", "roleKeysFile"])
      || !absolute(config.delegation.documentFile) || !absolute(config.delegation.roleKeysFile)) invalid("delegation");
    if (!exactKeys(config.revocation, ["policyFile"]) || !absolute(config.revocation.policyFile)) invalid("revocation");
  }
  return Object.freeze({ ...config, expectedHosts: Object.freeze([...config.expectedHosts]), configSha256 });
}

/**
 * Production against qualification, decided once and never inferred.
 *
 * Qualification is only ever INACTIVE, only ever inside the OS temporary directory and never
 * against the approved ledger. Production is only ever ACTIVE. There is no third mode.
 */
function assertInvocationMode(config, qualification) {
  if (!qualification) {
    if (config.activation !== "ACTIVE") fail("RENEWAL_CONFIGURATION_INACTIVE",
      "this configuration is staged, not activated; a production renewal refuses it");
    return "PRODUCTION";
  }
  if (config.activation !== "INACTIVE") fail("QUALIFICATION_REQUIRES_INACTIVE_CONFIGURATION");
  const temporary = fs.realpathSync(os.tmpdir()) + path.sep;
  for (const key of ["stateRoot", "ledgerPath"]) {
    if (!config[key].startsWith(temporary)) fail("QUALIFICATION_OUTSIDE_DISPOSABLE_ROOT", key);
  }
  let ledger = config.ledgerPath;
  try { ledger = fs.realpathSync(config.ledgerPath); } catch { /* an absent ledger is not the approved one */ }
  if (ledger === APPROVED_ACQUISITION_LEDGER || config.ledgerPath === APPROVED_ACQUISITION_LEDGER) {
    fail("QUALIFICATION_OUTSIDE_DISPOSABLE_ROOT", "ledgerPath");
  }
  // A hard link is the same file under another name, and no path comparison sees it (review L2).
  // Only the two inodes are compared; the approved ledger is stat-ed, never opened.
  let approved = null, candidate = null;
  try { approved = fs.statSync(APPROVED_ACQUISITION_LEDGER); } catch { approved = null; }
  try { candidate = fs.statSync(config.ledgerPath); } catch { candidate = null; }
  if (approved && candidate && approved.dev === candidate.dev && approved.ino === candidate.ino) {
    fail("QUALIFICATION_OUTSIDE_DISPOSABLE_ROOT", "ledgerPath is the approved ledger under another name");
  }
  return "QUALIFICATION";
}

const spkiSha256 = (pem) => {
  try { return sha256(crypto.createPublicKey(pem).export({ type: "spki", format: "der" })); }
  catch { return fail("DELEGATION_ROLE_KEYS_INVALID", "a role key is not a public key"); }
};

/**
 * The two delegation role keys, from a protected file that states which environment they serve.
 *
 * Production keys must each be one of the pinned production keys, for their own role; TEST keys
 * must be none of them. `pinned` is the pinned set and exists as a parameter only so both
 * directions can be qualified; the production caller never passes it.
 */
function readRoleKeys(file, expectedEnvironment, pinned = PINNED_PRODUCTION_DELEGATION_ROLE_KEYS) {
  const { value } = readProtectedJson(file, "delegation role keys");
  if (!exactKeys(value, ["environment", "judge", "reviewer", "schemaVersion", "type"])
    || value.schemaVersion !== 1 || value.type !== ROLE_KEYS_TYPE
    || !exactKeys(value.reviewer, ROLE_KEY_FIELDS) || !exactKeys(value.judge, ROLE_KEY_FIELDS)) {
    fail("DELEGATION_ROLE_KEYS_INVALID");
  }
  if (value.environment !== expectedEnvironment) {
    fail("DELEGATION_ROLE_KEYS_ENVIRONMENT_MISMATCH", `${expectedEnvironment} keys are required, the file holds ${String(value.environment)}`);
  }
  const pinnedMaterial = new Set(pinned.map((entry) => entry.publicKeySpkiSha256));
  for (const role of ["reviewer", "judge"]) {
    const key = value[role];
    const material = spkiSha256(key.publicKeyPem);
    if (expectedEnvironment === "PRODUCTION") {
      const match = pinned.some((entry) => entry.role === role && entry.credentialId === key.credentialId
        && entry.principalId === key.principalId && entry.publicKeySpkiSha256 === material);
      if (!match) fail("DELEGATION_ROLE_KEYS_NOT_PINNED", `the ${role} key is not a pinned production key`);
    } else if (pinnedMaterial.has(material)) {
      fail("DELEGATION_ROLE_KEYS_ENVIRONMENT_MISMATCH", `the ${role} key is a production key and cannot qualify as TEST`);
    }
  }
  return Object.freeze({ reviewer: Object.freeze({ ...value.reviewer }), judge: Object.freeze({ ...value.judge }) });
}

/**
 * The A6 floor's answer for this lifecycle: `false` when it is open, `true` when it has been
 * revoked, `null` when it cannot be read. Only an explicit `false` is permission.
 *
 * The floor is read directly rather than through a signed A6 authority, because an authority
 * lives at most an hour and an unattended day would otherwise read "unknown" every morning.
 */
export async function revocationFloorStatus({ policyFile, stateRoot, pinnedKeys = undefined, now = new Date() }) {
  try {
    const { value: policy } = readProtectedJson(policyFile, "A6 issuance policy");
    if (policy?.stateRoot !== stateRoot) return Object.freeze({ revoked: null, detail: "the policy's state root is not this renewal's" });
    const floor = await loadA6AuthorityRevocationFloor({ root: path.join(stateRoot, "a6-authority-revocations"),
      policy, now, ...(pinnedKeys ? { pinnedKeys } : {}) });
    if (floor.sequence > 0 && floor.active === null) {
      return Object.freeze({ revoked: true, detail: `the lifecycle was revoked at floor sequence ${floor.sequence}` });
    }
    return Object.freeze({ revoked: false, detail: `floor sequence ${floor.sequence}, active ${floor.active?.authorityId ?? "genesis"}` });
  } catch (error) {
    return Object.freeze({ revoked: null, detail: messageOf(error).slice(0, 300) });
  }
}

// ---------------------------------------------------------------------------------------------
// The durable journal: one claim per civil day, one immutable outcome per claim, and an
// append-only record of every signing request.

/**
 * The journal lives inside the state root it governs, and nowhere else.
 *
 * It used to be a configured directory, and review round 12 (M2) renewed the same delegation,
 * state root and civil day twice through two configurations with two journals — four signatures
 * under a one-anchor-per-day bound. A delegation is scoped to exactly one state root, so a
 * journal derived from that root is exactly one journal per delegation scope.
 */
function journalPaths(config) {
  const root = path.join(config.stateRoot, RENEWAL_JOURNAL_DIRECTORY);
  return Object.freeze({ root, days: path.join(root, "anchor-days"), refusals: path.join(root, "refusals"),
    signing: path.join(root, "record-judge-signing.jsonl") });
}

function syncDirectory(directory) {
  const fd = fs.openSync(directory, fs.constants.O_RDONLY);
  try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}

/** Exclusive, durable create. Throws EEXIST when the file is already there. */
function durableCreate(file, value) {
  const fd = fs.openSync(file, "wx", 0o600);let identity;
  try { fs.writeFileSync(fd, JSON.stringify(value, null, 2) + "\n"); fs.fsyncSync(fd);
    identity=signingWriterIdentity(fs.fstatSync(fd,{bigint:true})); }
  finally { fs.closeSync(fd); }
  syncDirectory(path.dirname(file));
  if(JSON.stringify(signingWriterIdentity(fs.lstatSync(file,{bigint:true})))!==JSON.stringify(identity))fail("ORIGINAL_OUTCOME_WRITER_CHANGED");
  return identity;
}

const signingJournalWrites = new WeakMap();
const signingWriterIdentity = stat => ["dev", "ino", "uid", "mode", "nlink", "size", "mtimeNs", "ctimeNs"].map(key => String(stat[key]));
/** Read-only provenance for a completed original append, never a writer or owner registrar. */
export function readOriginalSigningJournalWriterReceipt(receipt, file, rowSha256) {
  const stored = signingJournalWrites.get(receipt);
  if (!stored || stored.file !== file || stored.rowSha256 !== rowSha256) fail("ORIGINAL_SIGNING_JOURNAL_WRITER_REQUIRED");
  return Object.freeze({ file: stored.file, rowSha256: stored.rowSha256,
    identity: Object.freeze([...stored.identity]), executionAuthority: false });
}
function appendSigningRow(file, row) {
  const parent = path.dirname(file), folder = fs.lstatSync(parent);
  if (!folder.isDirectory() || folder.uid !== process.getuid() || (folder.mode & 0o077) !== 0
    || fs.realpathSync(parent) !== parent) fail("SIGNING_JOURNAL_UNSAFE");
  let named = null;
  try { named = fs.lstatSync(file, { bigint: true }); } catch (error) { if (error.code !== "ENOENT") throw error; }
  const flags = fs.constants.O_WRONLY | fs.constants.O_APPEND | fs.constants.O_NOFOLLOW
    | (named ? 0 : fs.constants.O_CREAT | fs.constants.O_EXCL);
  const fd = fs.openSync(file, flags, 0o600), bytes = Buffer.from(JSON.stringify(row) + "\n");
  let identity;
  try {
    const before = fs.fstatSync(fd, { bigint: true });
    if (!before.isFile() || before.uid !== BigInt(process.getuid()) || before.nlink !== 1n
      || (before.mode & 0o777n) !== 0o600n
      || named && JSON.stringify(signingWriterIdentity(named)) !== JSON.stringify(signingWriterIdentity(before)))
      fail("SIGNING_JOURNAL_UNSAFE");
    let offset = 0;
    while (offset < bytes.length) {
      const written = fs.writeSync(fd, bytes, offset, bytes.length - offset);
      if (!Number.isSafeInteger(written) || written < 1) fail("SIGNING_JOURNAL_NO_PROGRESS");
      offset += written;
    }
    fs.fsyncSync(fd);
    const after = fs.fstatSync(fd, { bigint: true });
    identity = signingWriterIdentity(after);
    if (after.size !== before.size + BigInt(bytes.length)
      || JSON.stringify(identity.slice(0, 5)) !== JSON.stringify(signingWriterIdentity(before).slice(0, 5)))
      fail("SIGNING_JOURNAL_CHANGED");
  } finally { fs.closeSync(fd); }
  if (!named) syncDirectory(parent);
  if (JSON.stringify(signingWriterIdentity(fs.lstatSync(file, { bigint: true }))) !== JSON.stringify(identity))
    fail("SIGNING_JOURNAL_CHANGED");
  const receipt = Object.freeze({});
  signingJournalWrites.set(receipt, { file, rowSha256: sha256(bytes), identity });
  return receipt;
}

export function readSigningJournal(file) {
  let text = "";
  try { text = fs.readFileSync(file, "utf8"); } catch (error) { if (error?.code !== "ENOENT") throw error; }
  const rows = [];
  let malformed = text !== "" && !text.endsWith("\n") ? 1 : 0;
  for (const line of text.split("\n")) {
    if (!line) continue;
    try {
      const row = JSON.parse(line);
      if (!plain(row) || typeof row.type !== "string" || typeof row.civilDate !== "string") malformed += 1;
      else rows.push(row);
    } catch { malformed += 1; }
  }
  return { rows, malformed };
}

/**
 * How many anchors this civil day has already had signatures requested for, other than the one
 * in hand. Unreadable accounting is not zero: it is reported as NaN, which the gate refuses.
 */
export function anchorsSignedOn(journal, civilDate, currentAttemptId) {
  if (journal.malformed > 0) return NaN;
  return new Set(journal.rows.filter((row) => row.civilDate === civilDate && row.type === "SIGNING_REQUESTED"
    && row.attemptId !== currentAttemptId).map((row) => row.attemptId)).size;
}

function dayFiles(paths, civilDate) {
  return { claim: path.join(paths.days, civilDate + ".claim.json"), outcome: path.join(paths.days, civilDate + ".outcome.json") };
}

function readJsonOrNull(file) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return null; }
}

function processAlive(pid) {
  if (!Number.isSafeInteger(pid) || pid < 1) return false;
  try { process.kill(pid, 0); return true; } catch (error) { return error?.code === "EPERM"; }
}

// ---------------------------------------------------------------------------------------------
// Reporting.

const CONDITION_BY_ID = new Map(DELEGATED_APPROVAL_CONDITIONS.map((condition) => [condition.id, condition]));

/** One line per refused binding: what moved, and what a person would have to decide again. */
export function actionableDecisionLines(decisions) {
  return decisions.filter((decision) => !decision.permitted).map((decision) => {
    const who = `${decision.surfaceId ?? "<unnamed surface>"}/${decision.recordId ?? "<unnamed record>"}`;
    if (decision.changed.length > 0) {
      const decide = decision.changed.map((id) => CONDITION_BY_ID.get(id)?.human ?? id).join("; ");
      return `${who}: configuration changed (${decision.changed.join(", ")}) — a person must re-decide: ${decide}. `
        + `Reasons: ${decision.reasons.join(" | ")}`;
    }
    return `${who}: a bound of the delegation was not met, which is not a judgement call — ${decision.reasons.join(" | ")}`;
  });
}

const ACTIONS = Object.freeze({
  DAY_K1_SIGNING_NOT_QUALIFIED: "Retain the consumed TEST day and compared FULL. The observed owner stops before signing reservation; do not retry signing or renew this day. Qualify the protected signing phase before another eligible attempt.",
  DAY_K1_NEXT_PHASE_NOT_QUALIFIED: "Retain the consumed TEST day, prefix and anchor subclaim; do not retry capture or signing. Qualify the exact owned metered FULL and native-state transition before preparing another eligible day.",
  RENEWAL_CONFIGURATION_INACTIVE: "The configuration is staged INACTIVE. Activation is Michael's decision (packet rows J and K); nothing ran.",
  DELEGATION_REVOKED: "The A6 floor has revoked this lifecycle, so delegated signing is closed. A new authority lifecycle and a new delegation are required; switching to K1_SUPERVISED is the same-day alternative.",
  DELEGATION_REVOCATION_UNKNOWN: "The revocation floor could not be read; unknown is not permission. Restore the floor or the policy file, or sign under K1_SUPERVISED today.",
  DELEGATION_SCOPE_MISMATCH: "The delegation does not cover this configuration. Correct the configuration, or issue a delegation for this scope; nothing was captured.",
  DELEGATION_UNUSABLE: "The delegation did not validate. Re-issue it with both role signatures inside its window, or sign under K1_SUPERVISED today; nothing was captured.",
  SUPERVISOR_REQUIRED: "K1_SUPERVISED needs the person supervising today's signing named with --supervised-by; nothing was captured.",
  ANCHOR_DAY_ALREADY_RENEWED: "Today's anchor was already renewed. A second renewal on the same civil day is refused; continue the day with the anchor that exists.",
  ANCHOR_DAY_ALREADY_FAILED: "Today's renewal already ran and failed; its outcome file says why. The day is not retried; the next civil day is unaffected.",
  ANCHOR_DAY_INTERRUPTED: "An earlier renewal claimed today and recorded no outcome. Nothing is re-run: whatever it captured stays on the ledger and anything it signed stays journaled. The next civil day is unaffected.",
  OUTCOME_WRITE_FAILED: "The renewal ran but its outcome could not be recorded. Today will not run again (the claim stands); inspect the signing journal and the release directory before relying on the anchor.",
  ANCHOR_DAY_IN_PROGRESS: "Another live process holds today's renewal. Nothing was started.",
  DELEGATED_APPROVAL_REFUSED: "The delegation refused at least one binding, so no anchor was assembled and nothing refused was signed. Each line below names what changed.",
});

function report(fields) {
  return Object.freeze({ schemaVersion: 1, type: "pilot-anchor-renewal-report", ...fields });
}

// ---------------------------------------------------------------------------------------------
// The delegation preflight: everything that can refuse K-2 before a single start is spent.

async function delegatedPreflight({ config, mode, clock, pinnedKeys, revocationSource = null }) {
  const expectedEnvironment = mode === "PRODUCTION" ? "PRODUCTION" : "TEST";
  const roleKeys = readRoleKeys(config.delegation.roleKeysFile, expectedEnvironment);
  const { value: document, sha256: documentSha256 } = readProtectedJson(config.delegation.documentFile, "delegation document");
  let validated;
  try {
    validated = validateRecordJudgeDelegation(document, { roleKeys, now: clock() });
  } catch (error) {
    return { refusal: { stoppedAt: "DELEGATION_UNUSABLE", reason: codeOf(error), detail: messageOf(error) } };
  }
  const scope = [];
  if (validated.stateRoot !== config.stateRoot) scope.push("stateRoot");
  if (validated.appSnapshotCommit !== config.appSnapshotCommit) scope.push("appSnapshotCommit");
  if (validated.ownerEpoch !== config.ownerEpoch) scope.push("ownerEpoch");
  if (validated.ownerPrincipalId !== config.ownerPrincipalId) scope.push("ownerPrincipalId");
  if (scope.length > 0) {
    return { refusal: { stoppedAt: "DELEGATION_SCOPE_MISMATCH", reason: scope.join(","),
      detail: `the delegation and the configuration disagree on ${scope.join(", ")}` } };
  }
  // `revocationSource` is a qualification seam only: the production caller passes no
  // `qualification`, so production always reads the floor. It exists because a revocation that
  // lands between a binding's decision and its signature is otherwise impossible to place in a
  // test, and the code that handles it deserves a test that fails when it is removed.
  const revocation = revocationSource ?? (() => revocationFloorStatus({ policyFile: config.revocation.policyFile,
    stateRoot: config.stateRoot, pinnedKeys, now: clock() }));
  const status = await revocation();
  if (status.revoked !== false) {
    return { refusal: { stoppedAt: status.revoked === true ? "DELEGATION_REVOKED" : "DELEGATION_REVOCATION_UNKNOWN",
      reason: status.revoked === true ? "REVOKED" : "UNKNOWN", detail: status.detail } };
  }
  return { document, documentSha256, roleKeys, validated, revocation };
}

/** Bind the existing delegation and revocation verifier to independently sealed TEST inputs. */
export async function inspectC339K2TestDelegation(root, fullEvidence) {
  const { assertCurrent884K2TestFullConfigurationFiles } = await import("./test-helpers/current884-original-full-binding.mjs");
  assertCurrent884K2TestFullConfigurationFiles(fullEvidence);
  const config = readAnchorRenewalConfiguration(root);
  if (config.signingPath !== SIGNING_PATH.DELEGATED || config.activation !== "INACTIVE"
    || config.stateRoot !== fullEvidence.stateRoot || config.configSha256 !== fullEvidence.configSha256)
    fail("K2_TEST_DELEGATION_CONTEXT_REFUSED");
  assertInvocationMode(config, {});
  const policy = readProtectedJson(config.revocation.policyFile, "TEST A6 issuance policy").value;
  const paired = fullEvidence.phaseBScopedTest === true
    ? (await import("./test-helpers/c339-k2-scoped-test-profile.mjs")).readC339ScopedTestAuthority(config.configSha256, fullEvidence)
    : null;
  if (policy.stateRoot !== (paired ? path.join(path.dirname(fullEvidence.contextFile), "scoped-admission-state") : fullEvidence.stateRoot))
    fail("K2_TEST_DELEGATION_CONTEXT_REFUSED");
  for (const key of ["scope", "appSnapshotCommit", "runtimeRootHash", "manifestDigest",
    "selectionHash", "sourceGroupsHash", "releaseBindingHash"])
    if (policy[key] !== fullEvidence[key]) fail("K2_TEST_DELEGATION_CONTEXT_REFUSED");
  if (policy.ledgerPath !== config.ledgerPath) fail("K2_TEST_DELEGATION_CONTEXT_REFUSED");
  const checkFiles = () => {
    assertCurrent884K2TestFullConfigurationFiles(fullEvidence);
    if (readAnchorRenewalConfiguration(root).configSha256 !== config.configSha256) fail("K2_TEST_DELEGATION_CONTEXT_CHANGED");
    if (paired) {
      paired.check();
      return paired.floorSha256;
    }
    const floor = path.join(config.stateRoot, "a6-authority-revocations");
    return sha256(JSON.stringify(["genesis.json", "floor.json"].map(file =>
      fs.existsSync(path.join(floor, file)) ? readProtectedJson(path.join(floor, file), "TEST floor").sha256 : null)));
  };
  const floorSha256 = checkFiles();
  const verified = await delegatedPreflight({ config, mode: "QUALIFICATION", clock: () => new Date(),
    revocationSource: paired?.refresh ?? null });
  if (verified.refusal) fail(verified.refusal.stoppedAt, verified.refusal.reason);
  for (const role of ["reviewer", "judge"]) {
    const delegated = verified.roleKeys[role], issued = policy.roleKeys[role];
    const publicSpki = crypto.createPublicKey(delegated.publicKeyPem).export({ format: "der", type: "spki" }).toString("base64");
    if (publicSpki !== issued.publicKeySpkiBase64 || delegated.credentialId !== issued.credentialId
      || delegated.principalId !== issued.principalId || delegated.validFrom !== issued.validFrom
      || delegated.validUntil !== issued.validUntil) fail("K2_TEST_ROLE_ASSOCIATION_REFUSED");
  }
  const expiresAt = Math.min(...[verified.validated.windowEnd, verified.validated.reviewerAuthorization.expiresAt,
    verified.validated.judgeAuthorization.expiresAt].map(Date.parse));
  const check = () => {
    if (Date.now() >= expiresAt || checkFiles() !== floorSha256) fail("K2_TEST_DELEGATION_CONTEXT_CHANGED");
  };
  const refresh = async () => {
    check();
    const status = await verified.revocation();
    check();
    if (status.revoked !== false) fail(status.revoked === true ? "DELEGATION_REVOKED" : "DELEGATION_REVOCATION_UNKNOWN");
  };
  await refresh();
  return Object.freeze({ delegationSha256: verified.documentSha256, floorSha256, check, refresh });
}

// Production remains held until genuine presence and the remaining preclaim gates qualify.
// Reuse diagnostics; they never become execution permission, even if their fields later change.
async function productionPreclaimHold(config, base = {}) {
  const { inspectPilotPreclaimReadiness } = await import("./freshness-pilot-preclaim-readiness.mjs");
  const preclaim = inspectPilotPreclaimReadiness(config);
  return report({ ...base, code: 78, status: "REFUSED", stoppedAt: preclaim.stoppedAt,
    reason: preclaim.stoppedAt, detail: "Production renewal preclaim remains unqualified.",
    action: preclaim.action, preclaim });
}

/**
 * Renew one civil day's anchor under the configured signing path.
 *
 * Returns a report and never throws for an operational refusal; a configuration that cannot be
 * read at all throws, because there is no journal to report into.
 *
 * `environment` is the runtime binding:
 *   - `captureAttempt()` — the metered capture (production: `anchorCaptureAttempt` over the
 *     candidate runtime's FULL entry);
 *   - `latestPublishedFullAttemptId()`, `publishedFullAttemptsSince(iso)` and
 *     `receiptAttemptId(hash)` — reads of the runtime ledger (`runtimeLedgerQueries` below);
 *   - `assemblyInputs({ meteredAttemptId })` — the assembler's inputs, minus the signer, the
 *     snapshot and the instant, which this function pins;
 *   - `recordJudgeSign(request)` — the signing capability. Production custody is Michael's.
 * `qualification` is `{ pinnedKeys }` for a disposable TEST run and absent in production.
 * `expectedConfigSha256` lets a caller that already read the configuration (the command line,
 * which binds the environment from it) insist this read sees the same bytes.
 * The clock is the real one; the environment cannot supply another.
 */
export async function renewConfiguredPilotAnchor({ root, environment, supervisor = null, qualification = null,
  expectedConfigSha256 = null, dayOwnership = null }) {
  const config = readAnchorRenewalConfiguration(root);
  if (expectedConfigSha256 !== null && config.configSha256 !== expectedConfigSha256) {
    fail("RENEWAL_CONFIGURATION_CHANGED", "the configuration changed between two reads of it");
  }
  const clock = () => new Date();
  const started = clock();
  const civilDate = civilDateOf(started);
  const base = { civilDate, signingPath: config.signingPath, activation: config.activation,
    configSha256: config.configSha256, supervisor: identityOrNull(supervisor) };
  const refused = (stoppedAt, reason, detail, extra = {}) => report({ ...base, code: 78, status: "REFUSED",
    stoppedAt, reason, detail: detail ?? null, action: ACTIONS[stoppedAt] ?? null, ...extra });

  let mode;
  try { mode = assertInvocationMode(config, qualification); }
  catch (error) { return refused(codeOf(error), codeOf(error), messageOf(error)); }
  const ownership = await import("./freshness-pilot-day-state.mjs");
  const k2Observed = ownership.isPilotK2TestObservedOwner(dayOwnership);
  if (k2Observed && (mode !== "QUALIFICATION" || supervisor !== null || Object.keys(qualification).length !== 0))
    return refused("K2_TEST_INVOCATION_REFUSED", "K2_TEST_INVOCATION_REFUSED", null);
  if (mode === "PRODUCTION") {
    try { ownership.assertOriginalProductionContinuation(dayOwnership, config, environment); base.supervisor = config.ownerPrincipalId; }
    catch { return productionPreclaimHold(config, base); }
  }
  try { if (mode !== "PRODUCTION") ownership.assertPilotTestDayConfinement(config, qualification); }
  catch (error) { return refused(codeOf(error), codeOf(error), messageOf(error)); }
  for (const name of ["captureAttempt", "latestPublishedFullAttemptId", "publishedFullAttemptsSince", "receiptAttemptId",
    "assemblyInputs", "recordJudgeSign"]) {
    if (typeof environment?.[name] !== "function") return refused("RENEWAL_ENVIRONMENT_INCOMPLETE", name);
  }
  const paths = journalPaths(config);
  try {
    protectedDirectory(config.stateRoot, "state root");
    if (!fs.existsSync(paths.root)) fs.mkdirSync(paths.root, { mode: 0o700 });
    protectedDirectory(paths.root, "renewal journal");
  } catch (error) { return refused(codeOf(error), "journal root", messageOf(error)); }
  // From here every refusal is also kept as evidence, because a refusal that exists only in a
  // process's stdout is gone the moment the scheduler rotates its log.
  const refusedWithEvidence = (...args) => {
    const outcome = refused(...args);
    try {
      fs.mkdirSync(paths.refusals, { recursive: true, mode: 0o700 });
      const file = path.join(paths.refusals, `${civilDate}T${started.toISOString().slice(11, 23).replace(/[:.]/gu, "")}-`
        + `${outcome.stoppedAt}-${crypto.randomUUID().slice(0, 8)}.json`);
      durableCreate(file, outcome);
      return report({ ...outcome, evidence: { refusal: file } });
    } catch (error) {
      return report({ ...outcome, evidenceWriteFailed: codeOf(error) });
    }
  };

  // Authority first, before the day is claimed and before any start is spent: a refusal here
  // costs nothing and can be corrected and retried the same day.
  let delegation = null;
  if (config.signingPath === SIGNING_PATH.SUPERVISED) {
    if (base.supervisor === null) return refusedWithEvidence("SUPERVISOR_REQUIRED", "SUPERVISOR_REQUIRED", null);
  } else {
    try {
      delegation = await delegatedPreflight({ config, mode, clock, pinnedKeys: qualification?.pinnedKeys,
        revocationSource: k2Observed ? ownership.readPilotK2ScopedTestRevocation(dayOwnership) : qualification?.revocationSource ?? null });
    } catch (error) {
      return refusedWithEvidence("DELEGATION_UNUSABLE", codeOf(error), messageOf(error));
    }
    if (delegation.refusal) {
      return refusedWithEvidence(delegation.refusal.stoppedAt, delegation.refusal.reason, delegation.refusal.detail);
    }
  }

  // The FULL attempt that was newest before capture, read before the day is claimed so a runtime
  // that cannot be read refuses without spending the day.
  let latestBefore;
  try { latestBefore = environment.latestPublishedFullAttemptId(); }
  catch (error) { return refusedWithEvidence("RUNTIME_LEDGER_UNREADABLE", codeOf(error), messageOf(error)); }

  // One renewal per civil day, claimed durably before anything is captured.
  if (dayOwnership !== null) ownership.preparePilotTestObservedAnchorDirectory(dayOwnership);
  fs.mkdirSync(paths.days, { recursive: true, mode: 0o700 });
  protectedDirectory(paths.days, "anchor days");
  syncDirectory(paths.root);
  const files = dayFiles(paths, civilDate);
  const standalone = dayOwnership === null;
  let signingOwnership;
  try {
    // Existing anchor evidence is a blocker even when its legacy canonical claim is absent.
    if (fs.existsSync(files.claim)) throw Object.assign(new Error("anchor already claimed"), { code: "EEXIST" });
    dayOwnership ??= ownership.claimPilotTestDay({ config, qualification, route: "STANDALONE_ANCHOR", expectedCivilDate: civilDate });
    const association = ownership.consumePilotTestAnchorOwnership({ handle: dayOwnership, config, qualification });
    const subclaim = { schemaVersion: 2, type: "pilot-anchor-day-claim", civilDate, claimedAt: started.toISOString(),
      pid: process.pid, mode, signingPath: config.signingPath, configSha256: config.configSha256,
      delegationSha256: delegation?.documentSha256 ?? null, supervisor: base.supervisor, dayOwnership: association };
    signingOwnership = ownership.createPilotTestObservedAnchorSubclaim(dayOwnership, subclaim);
    if (signingOwnership === null) {
      durableCreate(files.claim, subclaim);
      signingOwnership = ownership.bindPilotTestAnchorSubclaim(dayOwnership);
    }
  } catch (error) {
    if (standalone) ownership.closePilotTestDayOwnership(dayOwnership);
    if (error?.code !== "EEXIST") return refusedWithEvidence("ANCHOR_DAY_CLAIM_FAILED", codeOf(error), messageOf(error));
    const claim = readJsonOrNull(files.claim);
    const outcome = readJsonOrNull(files.outcome);
    const stoppedAt = outcome ? (outcome.status === "RENEWED" ? "ANCHOR_DAY_ALREADY_RENEWED" : "ANCHOR_DAY_ALREADY_FAILED")
      : processAlive(claim?.pid) && claim?.pid !== process.pid ? "ANCHOR_DAY_IN_PROGRESS" : "ANCHOR_DAY_INTERRUPTED";
    return refusedWithEvidence(stoppedAt, stoppedAt, `claim ${files.claim}` + (outcome ? `, outcome ${files.outcome}` : ""),
      { priorClaim: claim, priorOutcome: outcome ? { status: outcome.status, stoppedAt: outcome.stoppedAt ?? null } : null });
  }

  const decisions = [];
  const signed = [];
  const revokedAtSigning = [];
  let meteredAttemptId = null;
  let captureStartedAt = null;
  let registrationContinuation=false;
  const finish = (fields) => {
    const outcome = report({ ...base, mode, meteredAttemptId, ...fields,
      decisions: decisions.map((decision) => ({ permitted: decision.permitted, surfaceId: decision.surfaceId,
        recordId: decision.recordId, changed: [...decision.changed], reasons: [...decision.reasons] })),
      signed: [...signed], revokedAtSigning: [...revokedAtSigning], dayOwnership: signingOwnership, evidence: { claim: files.claim, outcome: files.outcome, signingJournal: paths.signing } });
    const continuing=registrationContinuation&&fields.code===0&&fields.status==="RENEWED";
    const ticket=continuing?Object.freeze({}):null;let operation=null;
    try {
      if(ticket){originalRenewalOutcomes.set(ticket,{owner:dayOwnership,file:files.outcome,value:outcome,identity:null});
        operation=ownership.preparePilotTestObservedRenewalOutcome(ticket);}
      const identity=durableCreate(files.outcome,outcome);
      if(ticket){originalRenewalOutcomes.get(ticket).identity=identity;ownership.completePilotTestObservedRenewalOutcome(operation,ticket);}
    }
    catch (error) {
      if(operation)ownership.abortPilotTestObservedSigningOperation(operation);
      if(continuing)ownership.failPilotTestObservedSigning(dayOwnership);
      // The day's work may be complete while its record is not. Said as exactly that, never as a
      // success and never with a blank stop reason (review L5).
      return report({ ...outcome, code: 78, stoppedAt: "OUTCOME_WRITE_FAILED", outcomeStatus: outcome.status,
        outcomeWriteFailed: codeOf(error), action: ACTIONS.OUTCOME_WRITE_FAILED });
    }
    finally {
      if (standalone || ownership.hasPilotTestComparedFullRenewalOwner(dayOwnership)&&!continuing) ownership.closePilotTestDayOwnership(dayOwnership);
    }
    return outcome;
  };

  // Every signing call still running. The assembler signs bindings concurrently and a refusal
  // rejects the whole assembly at once, while a sibling the gate permitted may still be mid-way
  // through signing; the outcome is written only after all of them have settled, so it records
  // what was actually signed rather than what had been signed by the time the first one failed.
  const inflight = new Set();
  let normalAssemblyTicket = null;
  const appendOwnedSigningRow = row => {
    const operation = ownership.preparePilotTestObservedSigningJournal(dayOwnership, row);
    try { const receipt = appendSigningRow(paths.signing, row);
      ownership.completePilotTestObservedSigningJournal(operation, receipt);
    } catch (error) { ownership.abortPilotTestObservedSigningOperation(operation); throw error; }
  };
  let productionSignTail = Promise.resolve();
  const signRecordJudge = (request) => {
    const captured = mode === "PRODUCTION" ? snapshotRecordJudgeSigningRequest(request) : request;
    const serialize = mode === "PRODUCTION" || k2Observed;
    const running = serialize ? productionSignTail.then(() => signOne(captured)) : signOne(captured);
    if (serialize) productionSignTail = running.catch(() => undefined);
    inflight.add(running);
    if (normalAssemblyTicket) originalFullRenewalTickets.get(normalAssemblyTicket).promises.push(running);
    running.then(() => inflight.delete(running), () => inflight.delete(running));
    return running;
  };
  const settleInflight = async () => { while (inflight.size > 0) await Promise.allSettled([...inflight]); };
  const failObservedSigningRequest = () => {
    if (normalAssemblyTicket && (originalFullRenewalTickets.get(normalAssemblyTicket)?.signingTest || originalFullRenewalTickets.get(normalAssemblyTicket)?.production))
      ownership.failPilotTestObservedSigning(dayOwnership);
  };
  const signOne = async (untrustedRequest) => {
    try {
    const request = snapshotRecordJudgeSigningRequest(untrustedRequest);
    if (normalAssemblyTicket) {
      const ticketState = originalFullRenewalTickets.get(normalAssemblyTicket);
      ticketState.requests.push(request);
      if ((ticketState.signingTest || ticketState.production)) ownership.bindPilotTestObservedSigningRequest(dayOwnership, normalAssemblyTicket, request);
    }
    const binding = request.binding;
    const row = { civilDate, attemptId: meteredAttemptId, surfaceId: identityOrNull(binding?.surfaceId),
      recordId: identityOrNull(binding?.recordId), signingPath: config.signingPath, supervisor: base.supervisor };
    const signWith = async (approvedBinding) => {
      try {
      if (signingOwnership.k1ReceiptSha256 || k2Observed) {
        const since = environment.publishedFullAttemptsSince(captureStartedAt.toISOString());
        if (environment.latestPublishedFullAttemptId() !== meteredAttemptId || !Array.isArray(since)
          || since.length !== 1 || since[0] !== meteredAttemptId
          || environment.receiptAttemptId(approvedBinding?.sources?.[0]?.provenanceReceiptHash) !== meteredAttemptId)
          fail("DAY_K1_METERED_RECEIPT_MISMATCH", "the signed claim must use its one original metered FULL attempt");
      }
      // Refuse an observed TEST owner before invoking the reservation writer; keep its internal check as defense.
      ownership.inspectPilotTestSigningOwnership({ handle: dayOwnership, journalRoot: paths.root,
        configSha256: config.configSha256, civilDate, attemptId: meteredAttemptId, binding: approvedBinding });
      if (mode === "PRODUCTION") await ownership.refreshOriginalProductionContinuation(dayOwnership);
      if (k2Observed) await ownership.refreshPilotK2TestObservedOwner(dayOwnership);
      const reservation = reserveRecordJudgeSigning({ journalRoot: paths.root, configSha256: config.configSha256,
        row, binding: approvedBinding, dayOwnership });
      appendOwnedSigningRow({ ...row, type: "SIGNING_REQUESTED", at: clock().toISOString(),
        reservationSha256: reservation.sha256, dayOwnership: reservation.dayOwnership });
      if (readAnchorRenewalConfiguration(root).configSha256 !== config.configSha256)
        fail("RENEWAL_CONFIGURATION_CHANGED", "configuration changed before TEST signer");
      ownership.inspectPilotTestSigningOwnership({ handle: dayOwnership, journalRoot: paths.root,
        configSha256: config.configSha256, civilDate, attemptId: meteredAttemptId, binding: reservation.binding });
      const acknowledgement = await environment.recordJudgeSign({ binding: reservation.binding, index: request.index,
        recordContractHash: request.recordContractHash, bridge: request.bridge, approvedAt: request.approvedAt,
        proofAttemptId: meteredAttemptId });
      signed.push({ surfaceId: row.surfaceId, recordId: row.recordId });
      appendOwnedSigningRow({ ...row, type: "SIGNED", at: clock().toISOString() });
      return acknowledgement;
      } catch (error) { failObservedSigningRequest(); throw error; }
    };
    // K-1: the supervised path, unchanged. A named person is present and signs directly.
    if (config.signingPath === SIGNING_PATH.SUPERVISED) return await signWith(binding);
    // K-2: a gate per binding, so the attempt the binding's own receipt resolves to and the
    // resolver's answer for THIS binding reach the decision. Only plain evidence crosses into
    // the gate; the bridge (a Map of Buffers the gate would rightly refuse to adopt) is held
    // here and handed to the signer alongside the binding the gate approved.
    const status = await delegation.revocation();
    const gate = delegatedRecordJudgeSigner({
      delegation: delegation.document, roleKeys: delegation.roleKeys, now: clock(), nowProvider: clock,
      context: {
        attemptId: environment.receiptAttemptId(binding?.sources?.[0]?.provenanceReceiptHash),
        meteredAttemptId, civilDate, appSnapshotCommit: config.appSnapshotCommit, resolution: request?.resolution,
        signedToday: anchorsSignedOn(readSigningJournal(paths.signing), civilDate, meteredAttemptId),
        revoked: status.revoked, stateRoot: config.stateRoot, ownerEpoch: config.ownerEpoch,
        ownerPrincipalId: config.ownerPrincipalId,
      },
      sign: async (approved) => {
        // Revocation closes signing immediately: consulted again at the instant of signing.
        const now = await delegation.revocation();
        if (now.revoked !== false) {
          // Journaled, so the record does not show a binding the gate permitted as simply unsigned
          // for no reason (review L6).
          appendSigningRow(paths.signing, { ...row, type: "REFUSED", at: clock().toISOString(),
            changed: [], reasons: ["REVOKED_AT_SIGNING: " + now.detail] });
          revokedAtSigning.push({ surfaceId: row.surfaceId, recordId: row.recordId });
          throw Object.assign(new TypeError("pilot anchor renewal: DELEGATION_REVOKED_AT_SIGNING: " + now.detail),
            { code: "DELEGATION_REVOKED_AT_SIGNING" });
        }
        return signWith(approved.binding);
      },
    });
    try {
      return await gate.signRecordJudge({ binding });
    } catch (error) {
      const decision = gate.decisions.at(-1);
      if (decision && !decision.permitted) {
        appendSigningRow(paths.signing, { ...row, type: "REFUSED", at: clock().toISOString(),
          changed: [...decision.changed], reasons: [...decision.reasons] });
      }
      throw error;
    } finally {
      decisions.push(...gate.decisions);
    }
    } catch (error) {
      failObservedSigningRequest(); throw error;
    }
  };

  const assemble = async (generatedAt) => {
    // The attempt the metered capture published: the newest committed, published FULL, not
    // the one that was newest before the capture ran, and the ONLY FULL attempt published since
    // the capture began — so a FULL attempt some other process published meanwhile is refused
    // rather than adopted as this capture's (review L3).
    meteredAttemptId = environment.latestPublishedFullAttemptId();
    if (typeof meteredAttemptId !== "string" || !meteredAttemptId || meteredAttemptId === latestBefore) {
      fail("METERED_ATTEMPT_NOT_PUBLISHED", "the capture did not publish a new FULL attempt");
    }
    const since = environment.publishedFullAttemptsSince(captureStartedAt.toISOString());
    if (!Array.isArray(since) || since.length !== 1 || since[0] !== meteredAttemptId) {
      fail("METERED_ATTEMPT_AMBIGUOUS", `${Array.isArray(since) ? since.length : "unknown"} FULL attempts were published during the capture`);
    }
    ownership.bindPilotTestMeteredAttempt({ handle: dayOwnership, attemptId: meteredAttemptId });
    const signingTest = normalAssemblyTicket && (originalFullRenewalTickets.get(normalAssemblyTicket).signingTest || originalFullRenewalTickets.get(normalAssemblyTicket).production);
    if (signingTest) await ownership.armPilotTestObservedSigning(normalAssemblyTicket);
    const inputs = await environment.assemblyInputs({ meteredAttemptId });
    if (!plain(inputs)) fail("ASSEMBLY_INPUTS_INVALID");
    // The snapshot, the instant and the signer are this function's, never the environment's.
    const { signRecordJudge: _ignored, appSnapshotCommit: _snapshot, generatedAt: _at, ...rest } = inputs;
    return assemblePilotAnchorFromPublishedAttempt({ ...rest, appSnapshotCommit: config.appSnapshotCommit,
      generatedAt, signRecordJudge, observedTestOwner: signingTest ? dayOwnership : null });
  };

  let renewal;
  try {
    renewal = await renewPilotAnchor({
      ledgerPath: config.ledgerPath, expectedSourceCount: config.expectedSourceCount,
      expectedHosts: [...config.expectedHosts], maximumStarts: config.maximumStarts,
      captureAttempt: async () => {
        if (k2Observed) await ownership.refreshPilotK2TestObservedOwner(dayOwnership);
        captureStartedAt = clock();
        return ownership.runPilotTestObservedCapture(dayOwnership, environment);
      },
      stateRoot: config.stateRoot,
      assemble: async () => {
        const original = await import("./freshness-pilot-environment.mjs");
        const handoff = await original.readOriginalPilotTestFullRenewalHandoff(environment, dayOwnership);
        const generatedAt = clock().toISOString();
        if (!handoff) return assemble(generatedAt);
        const ticket = Object.freeze({});
        originalFullRenewalTickets.set(ticket, { phase: "NEW", environment, dayOwnership,
          comparison: handoff.comparison, generatedAt, assemble: () => assemble(generatedAt), settleInflight,
          requests: [], promises: [], supervisor: base.supervisor, signingTest: handoff.signingTest, registrationTest: handoff.registrationTest, production: handoff.production === true });
        normalAssemblyTicket = ticket;
        try {
          const { runOriginalFullComparedRenewalAssembly } = await import("./freshness-k1-full-native-views.mjs");
          const result = await runOriginalFullComparedRenewalAssembly({ comparison: handoff.comparison,
            ticket, generatedAt, evaluationClocks: Array((handoff.signingTest || handoff.production) ? 22 : 12).fill(generatedAt) });
          await original.retainOriginalPilotTestFullRenewalResult(environment, dayOwnership, result);
          if(handoff.registrationTest || handoff.production){
            const assembly=await original.takeOriginalPilotTestRegistrationAssembly(environment,dayOwnership,result);
            registrationContinuation=true;return assembly;
          }
          fail((handoff.signingTest || handoff.production) ? "DAY_K1_REGISTRATION_NOT_QUALIFIED" : "DAY_K1_SIGNING_NOT_QUALIFIED");
        } finally {
          await settleInflight(); normalAssemblyTicket = null; originalFullRenewalTickets.delete(ticket);
          if(!registrationContinuation)ownership.closePilotTestDayOwnership(dayOwnership);
        }
      },
    });
  } catch (error) {
    await settleInflight();
    const original = await import("./freshness-pilot-environment.mjs");
    for (const fact of original.readOriginalPilotTestCompletedSignatures(environment))
      if (!signed.some(record => record.surfaceId === fact.surfaceId && record.recordId === fact.recordId)) signed.push(fact);
    const stoppedAt = codeOf(error);
    return finish({ code: 78, status: "FAILED", stoppedAt, reason: stoppedAt, detail: messageOf(error),
      action: ACTIONS[stoppedAt] ?? null, refusals: actionableDecisionLines(decisions),
      note: "any starts the capture spent remain on the ledger; nothing is re-run today" });
  }
  return Object.freeze({ ...finish({ code: 0, status: "RENEWED", stoppedAt: null, receipt: renewal.receipt,
    delegation: delegation ? { delegationId: delegation.validated.delegationId, coreHash: delegation.validated.coreHash,
      documentSha256: delegation.documentSha256 } : null }), renewal });
}

/**
 * The `renewAnchor` step `runDailyPilotCycle` expects: throws on any refusal, with the report
 * attached and the stop code as the error code, so the day stops at the renewal with a reason.
 */
export function configuredAnchorRenewal({ root, environment, supervisor = null, qualification = null, expectedConfigSha256 = null, dayOwnership = null }) {
  return async () => {
    const outcome = await renewConfiguredPilotAnchor({ root, environment, supervisor, qualification, expectedConfigSha256, dayOwnership });
    if (outcome.code !== 0) {
      throw Object.assign(new Error(`pilot anchor renewal: ${outcome.stoppedAt}: ${outcome.action ?? outcome.detail ?? ""}`),
        { code: outcome.stoppedAt, report: outcome });
    }
    return outcome.renewal;
  };
}

/** Reads of the runtime ledger that the renewal needs, against the runtime's own schema. */
export function runtimeLedgerQueries(ledger) {
  if (!ledger?.db?.prepare) fail("RUNTIME_LEDGER_REQUIRED");
  return Object.freeze({
    latestPublishedFullAttemptId() {
      const row = ledger.db.prepare("SELECT attempt_id FROM attempts WHERE run_kind='FULL' AND state='COMMITTED' "
        + "AND published_at IS NOT NULL AND artifact_path IS NOT NULL ORDER BY started_at DESC, attempt_id DESC LIMIT 1").get();
      return row?.attempt_id ?? null;
    },
    publishedFullAttemptsSince(instant) {
      if (typeof instant !== "string" || !Number.isFinite(Date.parse(instant))) return null;
      return ledger.db.prepare("SELECT attempt_id FROM attempts WHERE run_kind='FULL' AND state='COMMITTED' "
        + "AND published_at IS NOT NULL AND artifact_path IS NOT NULL AND started_at >= ? ORDER BY started_at, attempt_id")
        .all(instant).map((row) => row.attempt_id);
    },
    receiptAttemptId(receiptCanonicalHash) {
      if (typeof receiptCanonicalHash !== "string" || !/^[a-f0-9]{64}$/u.test(receiptCanonicalHash)) return null;
      const rows = ledger.db.prepare("SELECT observation.attempt_id AS attempt_id FROM observation_transport_provenance provenance "
        + "JOIN observations observation ON observation.observation_id=provenance.observation_id "
        + "WHERE provenance.receipt_canonical_hash=?").all(receiptCanonicalHash);
      return rows.length === 1 ? rows[0].attempt_id : null;
    },
  });
}

/**
 * One pinned baseline record for a delegation, derived from a binding a person approved under
 * K-1. Preparation only: a delegation built from these is inert until both roles sign it.
 */
export function delegationBaselineRecord(binding, { maxEvidenceLifetimeMs }) {
  const source = binding?.sources?.[0];
  if (!plain(binding) || !plain(source) || binding.sources.length !== 1) fail("BASELINE_BINDING_INVALID");
  if (!Number.isSafeInteger(maxEvidenceLifetimeMs) || maxEvidenceLifetimeMs < 1) fail("BASELINE_LIFETIME_INVALID");
  return Object.freeze({
    surfaceId: binding.surfaceId, recordId: binding.recordId, recordValueHash: binding.recordValueHash,
    proofTargetHash: binding.proofTargetHash, adapterId: binding.adapterId, adapterContractHash: binding.adapterContractHash,
    sourceId: source.sourceId, sourceUrl: source.url, redirectHosts: [...source.redirectHosts], finalUrl: source.finalUrl,
    sourceRole: source.sourceRole, registryEntryHash: source.registryEntryHash, captureKind: source.captureKind,
    captureMediaType: source.captureMediaType, extractionAlgorithm: source.extractionAlgorithm,
    extractionContractHash: source.extractionContractHash, officialHostApprovalHash: source.officialHostApprovalHash,
    sourceAuthority: binding.sourceAuthority, bindingSchemaVersion: binding.schemaVersion,
    assertionSetHash: assertionSetHash(binding.assertions), maxEvidenceLifetimeMs,
  });
}

// ---------------------------------------------------------------------------------------------
// Command line. `--check` reads the configuration and runs every refusal that costs nothing —
// mode, role keys, delegation validity, scope, revocation — without claiming the day or
// capturing. Without it, the configuration must be ACTIVE and name its environment module.

async function main(argv) {
  const flags = new Map();
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    if (flag === "--check") { flags.set("--check", true); continue; }
    if (!["--root", "--supervised-by"].includes(flag) || flags.has(flag) || argv[index + 1] === undefined) fail("USAGE",
      "--root <protected root> [--supervised-by <principal>] [--check]");
    flags.set(flag, argv[index + 1]);
    index += 1;
  }
  const root = flags.get("--root");
  if (!root) fail("USAGE", "--root is required");
  const config = readAnchorRenewalConfiguration(root);
  if (flags.get("--check")) {
    const checks = { configuration: "valid", signingPath: config.signingPath, activation: config.activation,
      civilDate: civilDateOf(new Date()) };
    if (config.signingPath === SIGNING_PATH.DELEGATED) {
      const expected = config.activation === "ACTIVE" ? "PRODUCTION" : "TEST";
      const preflight = await delegatedPreflight({ config, mode: expected === "PRODUCTION" ? "PRODUCTION" : "QUALIFICATION",
        clock: () => new Date() });
      checks.delegation = preflight.refusal ?? { status: "usable", delegationId: preflight.validated.delegationId,
        windowEnd: preflight.validated.windowEnd };
    }
    return { code: checks.delegation?.stoppedAt ? 78 : 0, report: { type: "pilot-anchor-renewal-check", ...checks } };
  }
  if (config.activation !== "ACTIVE" || config.environmentModule === null) {
    return { code: 78, report: report({ code: 78, status: "REFUSED", stoppedAt: "RENEWAL_CONFIGURATION_INACTIVE",
      action: ACTIONS.RENEWAL_CONFIGURATION_INACTIVE }) };
  }
  const outcome = await runConfiguredRenewalCommand({ root, config, supervisor: flags.get("--supervised-by") ?? null });
  const { renewal: _renewal, ...printable } = outcome;
  return { code: outcome.code, report: printable };
}

/**
 * The command's work after its flags are read: load the pinned environment from the verified
 * snapshot checkout (review L4 / carried N-1), bind it — which refuses any missing or mismatched
 * input before a day is claimed — and renew. `qualification` is the disposable seam
 * (`{ pinnedKeys, captureAttempt, allowGenerated }`) and is never passed by the process entry.
 */
export async function runConfiguredRenewalCommand({ root, config, supervisor = null, qualification = null }) {
  if (!qualification) {
    const protectedConfig = readAnchorRenewalConfiguration(root);
    if (protectedConfig.configSha256 !== config?.configSha256) {
      fail("RENEWAL_CONFIGURATION_CHANGED", "the configuration changed before production preclaim");
    }
    try { assertInvocationMode(protectedConfig, null); }
    catch (error) {
      return report({ code: 78, status: "REFUSED", stoppedAt: codeOf(error),
        reason: codeOf(error), detail: messageOf(error), action: ACTIONS[codeOf(error)] ?? null });
    }
    // Caller fields with a copied digest do not override the protected configuration.
    return productionPreclaimHold(protectedConfig);
  }
  const protectedConfig = readAnchorRenewalConfiguration(root);
  if (protectedConfig.configSha256 !== config?.configSha256)
    fail("RENEWAL_CONFIGURATION_CHANGED", "the configuration changed before TEST confinement");
  const { assertPilotTestDayConfinement } = await import("./freshness-pilot-day-state.mjs");
  assertPilotTestDayConfinement(protectedConfig, qualification);
  const { module: binding } = await loadVerifiedEnvironmentModule(protectedConfig, { allowGenerated: qualification?.allowGenerated === true });
  if (typeof binding.bindAnchorRenewalEnvironment !== "function") fail("RENEWAL_ENVIRONMENT_MODULE_INVALID");
  const environment = await binding.bindAnchorRenewalEnvironment({ config: protectedConfig, root,
    qualification: qualification ? { captureAttempt: qualification.captureAttempt } : null });
  try {
    return await renewConfiguredPilotAnchor({ root, environment, supervisor, expectedConfigSha256: protectedConfig.configSha256,
      qualification: qualification ? { pinnedKeys: qualification.pinnedKeys } : null });
  } finally {
    environment.close?.();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(({ code, report: output }) => {
    process.stdout.write(JSON.stringify(output, null, 2) + "\n");
    process.exitCode = code;
  }, (error) => {
    process.stderr.write(JSON.stringify({ refused: codeOf(error), detail: messageOf(error) }) + "\n");
    process.exitCode = 78;
  });
}

export const renewalInternals = Object.freeze({ assertInvocationMode, readRoleKeys, delegatedPreflight });
