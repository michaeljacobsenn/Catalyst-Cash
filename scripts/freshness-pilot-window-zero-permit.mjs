// An initial Worker observation attests identity and absence only. This
// separately dated permit binds one anchor-only attempt to that observation's
// fixed basis. It cannot be consumed by the normal daily selector.
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { canonicalCatalogJson, verifyCatalogEnvelopeSignature } from "../shared/catalogEnvelopeSignature.js";
import { readK1PrivateReleaseFile } from "./worker-k1-release-permit.mjs";

export const WINDOW_ZERO_ANCHOR_PERMIT_FILE = "pilot-window-zero-anchor-permit.json";
// Live purpose-specific trust requires a separate reviewed adoption.
const WINDOW_ZERO_PERMIT_KEYS = Object.freeze({});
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
  if (Object.keys(WINDOW_ZERO_PERMIT_KEYS).length === 0) fail("WINDOW_ZERO_PERMIT_NOT_ADOPTED");
  if (!exact(input, ["root", "stageDirectory"]) || typeof input.root !== "string" || !path.isAbsolute(input.root))
    fail("WINDOW_ZERO_PERMIT_INPUT_INVALID");
  const root = input.root, stageDirectory = input.stageDirectory;
  const file = path.join(root, WINDOW_ZERO_ANCHOR_PERMIT_FILE);
  const bytes = readK1PrivateReleaseFile(file, 64 * 1024);
  const { collectWindowZeroAnchorPreflight, assertWindowZeroPreflightCurrent } = await import("./freshness-pilot-protected-context.mjs");
  const preflight = await collectWindowZeroAnchorPreflight({ root, stageDirectory });
  const inspection = await verifyPermit(JSON.parse(bytes), preflight, WINDOW_ZERO_PERMIT_KEYS, () => new Date());
  const verifyCurrent = () => {
    if (!bytes.equals(readK1PrivateReleaseFile(file, 64 * 1024))) fail("WINDOW_ZERO_PERMIT_CHANGED");
    const now = Date.now();
    if (now < Date.parse(inspection.effectiveFrom) || now >= Date.parse(inspection.expiresAt))
      fail("WINDOW_ZERO_PERMIT_NOT_CURRENT");
    assertWindowZeroPreflightCurrent(preflight);
  };
  verifyCurrent();
  return { inspection, preflight, permitSha256: digest(bytes), verifyCurrent };
}

/** Fixed production preflight. Literal empty trust holds before any I/O. */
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
  const recheck = () => {
    verifyCurrent();
    const current = fs.lstatSync(directory);
    if (current.dev !== stat.dev || current.ino !== stat.ino || current.mode !== stat.mode
      || current.uid !== stat.uid || fs.realpathSync(directory) !== directory) fail("WINDOW_ZERO_JOURNAL_CHANGED");
  };
  const common = { permitSha256, windowRecordSha256: preflight.windowRecordSha256,
    ledgerSha256: preflight.ledgerSha256, journalSha256: preflight.journalSha256 };
  recheck();
  return { directory, recheck, common };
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

/** Recover the sole original preparation under the same dated permit and current native root. */
export async function readWindowZeroPreparedG2(input) {
  const permit = await readWindowZeroAnchorPermit(input);
  const { directory, recheck, common } = windowZeroJournal(permit, false);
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
  recheck();
  if (canonicalCatalogJson(observed) !== canonicalCatalogJson(outcome.registeredRoot)
    || !intentBytes.equals(readK1PrivateReleaseFile(intentFile, 64 * 1024))
    || !outcomeBytes.equals(readK1PrivateReleaseFile(outcomeFile, 64 * 1024))) fail("WINDOW_ZERO_G2_ROOT_CHANGED");
  return Object.freeze({ preflight: permit.preflight, permitSha256: permit.permitSha256,
    intentSha256: outcome.intentSha256, outcomeSha256: digest(outcomeBytes), executionAuthority: false });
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
