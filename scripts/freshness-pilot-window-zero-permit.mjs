// An initial Worker observation attests identity and absence only. This
// separately dated permit binds one anchor-only attempt to that observation's
// fixed basis. It cannot be consumed by the normal daily selector.
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { canonicalCatalogJson, verifyCatalogEnvelopeSignature } from "../shared/catalogEnvelopeSignature.js";
import { readK1PrivateReleaseFile } from "./worker-k1-release-permit.mjs";
import { readRecordedNativeProgramme } from "./acquisition-prospective-window.mjs";

export const WINDOW_ZERO_ANCHOR_PERMIT_FILE = "pilot-window-zero-anchor-permit.json";
// C318 adopted public verification for this envelope type only.
// The separate recorded finite programme and a signed dated permit still gate every entry.
export const WINDOW_ZERO_PERMIT_KEYS = Object.freeze({
  "catalystcash-worker-expected-adoption-v1": "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEfVeytrA3Po39w7TTnCgISclA4AbuiQnDd-i1KPaIgD8PREGgKESdmAabYKyXXRTz2gCYFCc_-KLJKxBSd25E2w",
});
const OPERATIONS = Object.freeze(["PREPARE_ONE_G2_ROOT", "CAPTURE_ONE_FULL_ANCHOR", "SIGN_TWO_ANCHOR_RECORDS", "POST_ONE_LIVENESS_REPORT"]);
const HASH = /^[a-f0-9]{64}$/u;
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const exact = (object, keys) => object !== null && typeof object === "object"
  && Object.getPrototypeOf(object) === Object.prototype && Object.keys(object).length === keys.length
  && keys.every(key => Object.hasOwn(object, key));
const fail = code => { throw Object.assign(new Error("window-zero anchor permit: " + code), { code }); };

function time(value) {
  const milliseconds = Date.parse(value);
  if (typeof value !== "string" || !Number.isFinite(milliseconds) || new Date(milliseconds).toISOString() !== value)
    fail("WINDOW_ZERO_PERMIT_TIME_INVALID");
  return milliseconds;
}

async function verifyPermit(packet, preflight, pins, now) {
  if (preflight?.type !== "window-zero-anchor-readonly-preflight" || preflight.executionAuthority !== false
    || !exact(packet, ["schemaVersion", "type", "basis", "approvalSha256", "operations", "maximumStarts",
      "effectiveFrom", "expiresAt", "signature"])
    || packet.schemaVersion !== 1 || packet.type !== "pilot-window-zero-anchor-permit"
    || packet.maximumStarts !== 4 || canonicalCatalogJson(packet.operations) !== canonicalCatalogJson(OPERATIONS)
    || !HASH.test(packet.approvalSha256 || "")) fail("WINDOW_ZERO_PERMIT_INVALID");
  const basis = { bindings: preflight.bindings, windowRecordSha256: preflight.windowRecordSha256,
    approvalReceiptSha256: preflight.approvalReceiptSha256, workerAdoptionSha256: preflight.workerAdoptionSha256 };
  if (!Object.values(basis).slice(1).every(value => HASH.test(value || ""))
    || canonicalCatalogJson(packet.basis) !== canonicalCatalogJson(basis)) fail("WINDOW_ZERO_PERMIT_BASIS_MISMATCH");
  const from = time(packet.effectiveFrom), until = time(packet.expiresAt);
  const checkTime = () => {
    const instant = now().getTime();
    if (!Number.isFinite(instant) || from < time(preflight.windowFrom) || until > time(preflight.windowUntil)
      || from > instant || until <= instant || until <= from) fail("WINDOW_ZERO_PERMIT_NOT_CURRENT");
  };
  checkTime();
  const signature = await verifyCatalogEnvelopeSignature(packet, { pinnedKeys: pins });
  if (!signature.valid) fail("WINDOW_ZERO_PERMIT_SIGNATURE_INVALID");
  checkTime();
  return Object.freeze({ type: "window-zero-anchor-permit-inspection", approvalSha256: packet.approvalSha256,
    effectiveFrom: packet.effectiveFrom, expiresAt: packet.expiresAt, maximumStarts: 4,
    executionAuthority: false, dayClaimAllowed: false, scopedAllowed: false });
}

async function readWindowZeroAnchorPermit(input) {
  requireRecordedWindowZero();
  if (!exact(input, ["root", "stageDirectory"]) || typeof input.root !== "string" || !path.isAbsolute(input.root))
    fail("WINDOW_ZERO_PERMIT_INPUT_INVALID");
  const root = input.root, stageDirectory = input.stageDirectory;
  const file = path.join(root, WINDOW_ZERO_ANCHOR_PERMIT_FILE);
  const bytes = readK1PrivateReleaseFile(file, 64 * 1024);
  const { collectWindowZeroAnchorPreflight, assertWindowZeroPreflightCurrent } = await import("./freshness-pilot-protected-context.mjs");
  const preflight = await collectWindowZeroAnchorPreflight({ root, stageDirectory });
  const inspection = await verifyPermit(JSON.parse(bytes), preflight, WINDOW_ZERO_PERMIT_KEYS, () => new Date());
  const verifyPermitCurrent = () => {
    if (!bytes.equals(readK1PrivateReleaseFile(file, 64 * 1024))) fail("WINDOW_ZERO_PERMIT_CHANGED");
    const now = Date.now();
    if (now < Date.parse(inspection.effectiveFrom) || now >= Date.parse(inspection.expiresAt))
      fail("WINDOW_ZERO_PERMIT_NOT_CURRENT");
  };
  const verifyCurrent = () => {
    verifyPermitCurrent();
    assertWindowZeroPreflightCurrent(preflight);
  };
  verifyCurrent();
  return { inspection, preflight, permitSha256: digest(bytes), verifyCurrent, verifyPermitCurrent };
}

function requireRecordedWindowZero() {
  if (!readRecordedNativeProgramme().some(window => window.schemaVersion === 15 && window.windowIndex === 0))
    fail("WINDOW_ZERO_PROGRAMME_NOT_RECORDED");
}

/** Fixed production preflight. No recorded programme means a hold before any I/O. */
export async function inspectWindowZeroAnchorPermit(input) {
  return (await readWindowZeroAnchorPermit(input)).inspection;
}

function writeExclusive(file, value) {
  const fd = fs.openSync(file, "wx", 0o600);
  try { fs.writeFileSync(fd, JSON.stringify(value) + "\n"); fs.fsyncSync(fd); }
  finally { fs.closeSync(fd); }
  const directory = fs.openSync(path.dirname(file), fs.constants.O_RDONLY);
  try { fs.fsyncSync(directory); } finally { fs.closeSync(directory); }
}

function windowZeroJournal({ preflight, permitSha256, verifyCurrent }, create) {
  const root = preflight.bindings.renewalRoot;
  const label = digest(root).slice(0, 24);
  const directory = path.join(path.dirname(root), ".k1-window-zero-" + label);
  if (create) {
    try {
      fs.mkdirSync(directory, { mode: 0o700 });
      const parent = fs.openSync(path.dirname(directory), fs.constants.O_RDONLY);
      try { fs.fsyncSync(parent); } finally { fs.closeSync(parent); }
    } catch (error) { if (error.code !== "EEXIST") throw error; }
  }
  const stat = fs.lstatSync(directory);
  if (fs.realpathSync(directory) !== directory || !stat.isDirectory() || stat.uid !== process.getuid() || (stat.mode & 0o077))
    fail("WINDOW_ZERO_JOURNAL_UNSAFE");
  const verifyIdentity = () => {
    const current = fs.lstatSync(directory);
    if (current.dev !== stat.dev || current.ino !== stat.ino || current.mode !== stat.mode
      || current.uid !== stat.uid || fs.realpathSync(directory) !== directory) fail("WINDOW_ZERO_JOURNAL_CHANGED");
  };
  const recheck = () => { verifyCurrent(); verifyIdentity(); };
  const common = { permitSha256, windowRecordSha256: preflight.windowRecordSha256,
    ledgerSha256: preflight.ledgerSha256, journalSha256: preflight.journalSha256 };
  recheck();
  return { directory, recheck, verifyIdentity, common };
}

/** Own one G2 preparation. A partial prior attempt requires read-only reconciliation. */
export async function claimWindowZeroG2(input) {
  const permit = await readWindowZeroAnchorPermit(input);
  const { directory, recheck: verifyJournal, common } = windowZeroJournal(permit, true);
  const intent = { type: "window-zero-g2-intent", ...common, at: new Date().toISOString() };
  const intentFile = path.join(directory, "g2.intent.json");
  const outcomeFile = path.join(directory, "g2.outcome.json");
  if (fs.lstatSync(outcomeFile, { throwIfNoEntry: false })) fail("WINDOW_ZERO_G2_RECONCILIATION_REQUIRED");
  try { writeExclusive(intentFile, intent); }
  catch (error) { if (error.code === "EEXIST") fail("WINDOW_ZERO_G2_RECONCILIATION_REQUIRED"); throw error; }
  const intentBytes = readK1PrivateReleaseFile(intentFile, 64 * 1024);
  const recheck = () => {
    verifyJournal();
    if (!intentBytes.equals(readK1PrivateReleaseFile(intentFile, 64 * 1024))) fail("WINDOW_ZERO_G2_CLAIM_CHANGED");
  };
  return Object.freeze({ preflight: permit.preflight, recheck, finish(receipt, registeredRoot) {
    recheck();
    writeExclusive(outcomeFile, { type: "window-zero-g2-outcome", ...common,
      intentSha256: digest(intentBytes), completedAt: new Date().toISOString(), receipt, registeredRoot });
  } });
}

async function preparedG2(input) {
  const permit = await readWindowZeroAnchorPermit(input);
  const journal = windowZeroJournal(permit, false);
  const { directory, recheck, common } = journal;
  const intentFile = path.join(directory, "g2.intent.json"), outcomeFile = path.join(directory, "g2.outcome.json");
  const intentBytes = readK1PrivateReleaseFile(intentFile, 64 * 1024);
  const outcomeBytes = readK1PrivateReleaseFile(outcomeFile, 64 * 1024);
  const intent = JSON.parse(intentBytes), outcome = JSON.parse(outcomeBytes);
  if (!exact(intent, ["type", ...Object.keys(common), "at"])
    || !exact(outcome, ["type", ...Object.keys(common), "intentSha256", "completedAt", "receipt", "registeredRoot"])
    || intent.type !== "window-zero-g2-intent" || outcome.type !== "window-zero-g2-outcome"
    || Object.entries(common).some(([field, expected]) => intent[field] !== expected || outcome[field] !== expected)
    || outcome.intentSha256 !== digest(intentBytes)
    || time(intent.at) < time(permit.inspection.effectiveFrom) || time(outcome.receipt?.preparedAt) < time(intent.at)
    || time(outcome.completedAt) < time(outcome.receipt.preparedAt) || time(outcome.completedAt) > Date.now())
    fail("WINDOW_ZERO_G2_RECONCILIATION_REQUIRED");
  const { inspectPreparedWindowZeroRoot } = await import("./freshness-pilot-state-root-command.mjs");
  const observed = await inspectPreparedWindowZeroRoot(permit.preflight, outcome.receipt);
  const recheckReceipts = () => {
    journal.verifyIdentity();
    if (!intentBytes.equals(readK1PrivateReleaseFile(intentFile, 64 * 1024))
      || !outcomeBytes.equals(readK1PrivateReleaseFile(outcomeFile, 64 * 1024))) fail("WINDOW_ZERO_G2_ROOT_CHANGED");
  };
  recheck(); recheckReceipts();
  if (canonicalCatalogJson(observed) !== canonicalCatalogJson(outcome.registeredRoot)) fail("WINDOW_ZERO_G2_ROOT_CHANGED");
  return { permit, journal, receipt: Object.freeze({ preflight: permit.preflight, permitSha256: permit.permitSha256,
    intentSha256: outcome.intentSha256, outcomeSha256: digest(outcomeBytes), executionAuthority: false }),
    registeredRoot: outcome.registeredRoot, recheckReceipts };
}

/** Recover the sole original preparation under the same dated permit and current native root. */
export async function readWindowZeroPreparedG2(input) {
  return (await preparedG2(input)).receipt;
}

function privateDirectory(directory, create = false) {
  if (create) {
    try {
      fs.mkdirSync(directory, { mode: 0o700 });
      const parent = fs.openSync(path.dirname(directory), fs.constants.O_RDONLY);
      try { fs.fsyncSync(parent); } finally { fs.closeSync(parent); }
    } catch (error) { if (error.code !== "EEXIST") throw error; }
  }
  const status = fs.lstatSync(directory);
  if (!status.isDirectory() || fs.realpathSync(directory) !== directory || status.uid !== process.getuid() || (status.mode & 0o077))
    fail("WINDOW_ZERO_CAPTURE_DIRECTORY_INVALID");
}

/** Reserves the only initial FULL capture. An intent is never recycled. */
export async function claimWindowZeroAnchorCapture(input, { requireLiveness = false } = {}) {
  const g2 = await preparedG2(input);
  const { permit, receipt, journal, registeredRoot } = g2;
  const { bindings, stage } = receipt.preflight;
  const runtimeRoot = path.join(stage.directory, "runtime");
  const { readK1ProductionFullPackage } = await import("./freshness-k1-production-full-package.mjs");
  const packaged = await readK1ProductionFullPackage(runtimeRoot);
  if (packaged.runtimeRootHash !== stage.candidate.rootHash) fail("WINDOW_ZERO_CAPTURE_RUNTIME_CHANGED");
  const { readAnchorRenewalConfiguration } = await import("./freshness-pilot-anchor-renewal.mjs");
  const config = readAnchorRenewalConfiguration(bindings.renewalRoot);
  if (config.configSha256 !== bindings.configSha256 || config.stateRoot !== bindings.stateRoot) fail("WINDOW_ZERO_CAPTURE_CONFIG_CHANGED");
  const credential = requireLiveness
    ? await (await import("./freshness-pilot-day-state.mjs")).captureLivenessCredential({ renewalRoot: bindings.renewalRoot, stateRoot: bindings.stateRoot }) : null;
  const { readAcquisitionLedger } = await import("./acquisition-grant-ledger.mjs");
  const openingStarts = readAcquisitionLedger(config.ledgerPath).starts;
  const sourceUrls = registeredRoot.selected.map(row => {
    if (row.sourceUrls.length !== 1) fail("WINDOW_ZERO_CAPTURE_SOURCE_MISMATCH");
    return { sourceId: row.sourceId, url: row.sourceUrls[0] };
  }).sort((a, b) => a.sourceId.localeCompare(b.sourceId));
  const at = new Date().toISOString();
  const renewalJournal = path.join(config.stateRoot, "pilot-anchor-renewal");
  const proofs = path.join(renewalJournal, "capture-proofs");
  const nonce = randomBytes(32).toString("hex");
  const request = { schemaVersion: 1, domain: "ORIGINAL_FULL_PRODUCTION_OBSERVATION_V1",
    runtimeRoot, runtimeRootHash: packaged.runtimeRootHash, stateRoot: config.stateRoot, ledgerPath: config.ledgerPath,
    proofPath: path.join(proofs, "accounting-proof-" + at.replaceAll(":", "") + "-" + nonce.slice(0, 8) + ".json"),
    sourceIds: sourceUrls.map(row => row.sourceId), sourceUrls, nonce, openingStarts,
    observationProtocolHash: packaged.observationProtocolHash };
  const intent = { type: "window-zero-anchor-intent", at, parentPid: process.pid, ...journal.common,
    approvalReceiptSha256: receipt.preflight.approvalReceiptSha256, g2OutcomeSha256: receipt.outcomeSha256, request };
  const anchorFile = path.join(journal.directory, "anchor.intent.json");
  const childFile = path.join(journal.directory, "anchor.child.json");
  const outcomeFile = path.join(journal.directory, "anchor.outcome.json");
  journal.recheck(); g2.recheckReceipts();
  if ([anchorFile, childFile, outcomeFile].some(file => fs.lstatSync(file, { throwIfNoEntry: false })))
    fail("WINDOW_ZERO_ANCHOR_RECONCILIATION_REQUIRED");
  privateDirectory(renewalJournal, true);
  privateDirectory(proofs, true);
  journal.recheck(); g2.recheckReceipts();
  try { writeExclusive(anchorFile, intent); }
  catch (error) { if (error.code === "EEXIST") fail("WINDOW_ZERO_ANCHOR_RECONCILIATION_REQUIRED"); throw error; }
  const intentBytes = readK1PrivateReleaseFile(anchorFile, 64 * 1024);
  const claimSha256 = digest(intentBytes);
  const { readWindowZeroCaptureBasis } = await import("./freshness-pilot-protected-context.mjs");
  const basis = readWindowZeroCaptureBasis(permit.preflight);
  let finished = null;
  const verifyCaptureBasis = () => {
    permit.verifyPermitCurrent(); g2.recheckReceipts(); basis.verifyFixedInputs();
    if (!intentBytes.equals(readK1PrivateReleaseFile(anchorFile, 64 * 1024))) fail("WINDOW_ZERO_ANCHOR_CLAIM_CHANGED");
  };
  return { request: Object.freeze(request), config, basis, credential, expectedRoot: registeredRoot.logicalStateSha256,
    ledgerSha256: permit.preflight.ledgerSha256, journalSha256: permit.preflight.journalSha256,
    startedAt: at, childClaim: JSON.stringify({ ...input, claimSha256 }), outcomeDirectory: journal.directory,
    recordedWindow: Object.freeze({ status: "RECORDED_WINDOW_BOUND_METADATA", recordSha256: permit.preflight.windowRecordSha256, window: basis.window }),
    verifyCaptureBasis, verifyBeforeDispatch() { journal.recheck(); verifyCaptureBasis(); },
    assertChildPid(pid) {
      verifyCaptureBasis();
      const expected = { type: "window-zero-anchor-child", claimSha256, pid };
      if (canonicalCatalogJson(JSON.parse(readK1PrivateReleaseFile(childFile, 1024))) !== canonicalCatalogJson(expected))
        fail("WINDOW_ZERO_ANCHOR_CHILD_CHANGED");
    },
    finish(outcome) {
      verifyCaptureBasis();
      writeExclusive(outcomeFile, { ...outcome, type: "window-zero-anchor-outcome", claimSha256 });
      finished = { outcome, sha256: digest(readK1PrivateReleaseFile(outcomeFile, 64 * 1024)) };
    },
    verifyAfterCapture(outcome) {
      verifyCaptureBasis();
      if (!finished || finished.outcome !== outcome || digest(readK1PrivateReleaseFile(outcomeFile, 64 * 1024)) !== finished.sha256)
        fail("WINDOW_ZERO_ANCHOR_OUTCOME_CHANGED");
    } };
}

/** The original IPC child consumes its own marker before a scheduler or socket is installed. */
export async function claimWindowZeroAnchorChild(request, encoded) {
  if (typeof encoded !== "string" || Buffer.byteLength(encoded) > 4096 || !process.connected || process.env.NODE_OPTIONS)
    fail("WINDOW_ZERO_ANCHOR_CHILD_REFUSED");
  const input = JSON.parse(encoded);
  if (!exact(input, ["root", "stageDirectory", "claimSha256"]) || !HASH.test(input.claimSha256 || ""))
    fail("WINDOW_ZERO_ANCHOR_CHILD_REFUSED");
  const g2 = await preparedG2({ root: input.root, stageDirectory: input.stageDirectory });
  const { permit, journal, receipt } = g2;
  const anchorFile = path.join(journal.directory, "anchor.intent.json"), childFile = path.join(journal.directory, "anchor.child.json");
  const anchorBytes = readK1PrivateReleaseFile(anchorFile, 64 * 1024), intent = JSON.parse(anchorBytes);
  if (!exact(intent, ["type", "at", "parentPid", ...Object.keys(journal.common), "approvalReceiptSha256", "g2OutcomeSha256", "request"])
    || intent.type !== "window-zero-anchor-intent" || digest(anchorBytes) !== input.claimSha256 || intent.parentPid !== process.ppid
    || intent.approvalReceiptSha256 !== receipt.preflight.approvalReceiptSha256
    || intent.g2OutcomeSha256 !== receipt.outcomeSha256 || time(intent.at) < time(permit.inspection.effectiveFrom)
    || time(intent.at) > Date.now() || Object.entries(journal.common).some(([key, expected]) => intent[key] !== expected)
    || canonicalCatalogJson(intent.request) !== canonicalCatalogJson(request)
    || fs.lstatSync(path.join(journal.directory, "anchor.outcome.json"), { throwIfNoEntry: false }))
    fail("WINDOW_ZERO_ANCHOR_CHILD_REFUSED");
  const { readWindowZeroCaptureBasis } = await import("./freshness-pilot-protected-context.mjs");
  const basis = readWindowZeroCaptureBasis(permit.preflight);
  journal.recheck(); g2.recheckReceipts();
  try { writeExclusive(childFile, { type: "window-zero-anchor-child", claimSha256: input.claimSha256, pid: process.pid }); }
  catch (error) { if (error.code === "EEXIST") fail("WINDOW_ZERO_ANCHOR_RECONCILIATION_REQUIRED"); throw error; }
  const childBytes = readK1PrivateReleaseFile(childFile, 1024);
  const verify = () => {
    permit.verifyPermitCurrent(); g2.recheckReceipts(); basis.verifyFixedInputs();
    if (!anchorBytes.equals(readK1PrivateReleaseFile(anchorFile, 64 * 1024))
      || !childBytes.equals(readK1PrivateReleaseFile(childFile, 1024))) fail("WINDOW_ZERO_ANCHOR_CHILD_CHANGED");
  };
  verify();
  return Object.freeze({ preflight: permit.preflight, window: basis.window, allocation: basis.allocation,
    registeredRoot: g2.registeredRoot, verify });
}

/** Only the already-dated purpose can reconcile the consumed bootstrap inside its window. */
export async function openWindowZeroLivenessReconciliation(root) {
  requireRecordedWindowZero();
  const { prepareWindowZeroLivenessRecovery } = await import("./freshness-k1-retained-recovery.mjs");
  const recovered = await prepareWindowZeroLivenessRecovery(root);
  const permitFile = path.join(root, WINDOW_ZERO_ANCHOR_PERMIT_FILE);
  const bytes = readK1PrivateReleaseFile(permitFile, 64 * 1024), packet = JSON.parse(bytes);
  const { config, descriptor, claim, window } = recovered, bindings = packet?.basis?.bindings;
  if (claim.permitSha256 !== digest(bytes) || bindings?.renewalRoot !== root || bindings.stateRoot !== config.stateRoot
    || bindings.selectionRoot !== descriptor.scopedRun.selectionRoot || bindings.scope !== descriptor.acceptance.scope
    || bindings.ownerPrincipalId !== config.ownerPrincipalId || bindings.ownerEpoch !== config.ownerEpoch
    || bindings.configSha256 !== config.configSha256 || bindings.descriptorSha256 !== descriptor.descriptorSha256
    || bindings.implementationCommit !== config.implementationCommit
    || bindings.implementationInputDigest !== config.implementationInputDigest || bindings.appSnapshotCommit !== config.appSnapshotCommit)
    fail("WINDOW_ZERO_LIVENESS_RECOVERY_BASIS_MISMATCH");
  const g2Bytes = readK1PrivateReleaseFile(path.join(recovered.evidence, "g2.outcome.json"), 64 * 1024);
  const g2 = JSON.parse(g2Bytes);
  if (digest(g2Bytes) !== claim.g2OutcomeSha256 || g2.permitSha256 !== claim.permitSha256
    || g2.type !== "window-zero-g2-outcome" || g2.windowRecordSha256 !== claim.windowRecordSha256
    || g2.registeredRoot?.registration?.recordDenominator !== 341)
    fail("WINDOW_ZERO_LIVENESS_RECOVERY_BASIS_MISMATCH");
  const now = () => new Date();
  const inspection = await verifyPermit(packet, { type: "window-zero-anchor-readonly-preflight", executionAuthority: false, bindings,
    windowRecordSha256: claim.windowRecordSha256, approvalReceiptSha256: claim.approvalReceiptSha256,
    workerAdoptionSha256: packet.basis.workerAdoptionSha256, windowFrom: window.effectiveFrom, windowUntil: window.expiresAt },
  WINDOW_ZERO_PERMIT_KEYS, now);
  const verify = () => {
    recovered.verify();
    if (!bytes.equals(readK1PrivateReleaseFile(permitFile, 64 * 1024))
      || !g2Bytes.equals(readK1PrivateReleaseFile(path.join(recovered.evidence, "g2.outcome.json"), 64 * 1024)))
      fail("WINDOW_ZERO_LIVENESS_RECOVERY_BASIS_CHANGED");
    const current = Date.now();
    if (current < time(inspection.effectiveFrom) || current >= time(inspection.expiresAt))
      fail("WINDOW_ZERO_PERMIT_NOT_CURRENT");
  };
  verify();
  return { ...recovered, verify };
}

/** This TEST route can validate a disposable packet and never install trust. */
export async function inspectWindowZeroAnchorPermitForTest(input, pins) {
  const root = input?.preflight?.bindings?.renewalRoot;
  if (typeof root !== "string" || !root.startsWith(fs.realpathSync(os.tmpdir()) + path.sep)
    || !path.basename(root).startsWith("window-zero-permit-TEST-") || fs.realpathSync(root) !== root)
    fail("WINDOW_ZERO_PERMIT_TEST_ROOT_REQUIRED");
  const stat = fs.lstatSync(root);
  if (!stat.isDirectory() || stat.uid !== process.getuid() || (stat.mode & 0o077))
    fail("WINDOW_ZERO_PERMIT_TEST_ROOT_REQUIRED");
  return verifyPermit(structuredClone(input.packet), structuredClone(input.preflight), structuredClone(pins), () => new Date());
}
