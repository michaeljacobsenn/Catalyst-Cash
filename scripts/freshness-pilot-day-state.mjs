// Durable composed-day evidence. Existing acquisition/signing/registration executors keep authority.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { civilDateOf, RENEWAL_JOURNAL_DIRECTORY } from "./freshness-pilot-anchor-renewal.mjs";
import { CYCLE_STEPS } from "./freshness-daily-cycle.mjs";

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
    const bytes = fs.readFileSync(fd);
    let value;
    try { value = JSON.parse(bytes); } catch { fail("DAY_EVIDENCE_INVALID"); }
    if (!plain(value)) fail("DAY_EVIDENCE_INVALID");
    return { value, sha256: hash(bytes) };
  } finally { fs.closeSync(fd); }
}
function create(file, value) {
  const bytes = json(value);
  if (Buffer.byteLength(bytes) > 4 * 1024 * 1024) fail("DAY_EVIDENCE_TOO_LARGE");
  const fd = fs.openSync(file, "wx", 0o600);
  try { fs.writeFileSync(fd, bytes); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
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
  if (!claim) {
    if (outcome || progress.some(Boolean) || anchorOutcome && !anchorClaim)
      fail("DAY_ORPHAN_EVIDENCE");
    if (!anchorClaim) return decision("NEW", null, files);
    if (anchorClaim.value.type !== "pilot-anchor-day-claim" || anchorClaim.value.civilDate !== files.civilDate)
      fail("DAY_ANCHOR_EVIDENCE_INVALID");
    return decision(!anchorOutcome && alive(anchorClaim.value.pid) ? "IN_PROGRESS" : "REVIEW_REQUIRED",
      "Inspect the retained anchor claim, signing journal and outcome. Do not repeat renewal or registration.", files,
      { anchorClaim: path.join(files.anchors, files.civilDate + ".claim.json") });
  }
  if (!binding(claim.value, config, files.civilDate) || claim.value.type !== "pilot-cycle-day-claim"
    || !Number.isSafeInteger(claim.value.pid) || claim.value.pid < 1) fail("DAY_CLAIM_BINDING_CHANGED");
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
export async function runRecordedPilotDay({ config, execute }) {
  if (typeof execute !== "function") fail("DAY_EXECUTOR_REQUIRED");
  const started = new Date();
  const files = locations(config, started);
  const state = readPilotDayState(config, started);
  if (!state.newDayAllowed) return refused(state);
  for (const folder of [files.journal, files.cycles]) {
    if (!directory(folder, true)) {
      try { fs.mkdirSync(folder, { mode: 0o700 }); } catch (error) { if (error.code !== "EEXIST") throw error; }
    }
    directory(folder);
    // The claim cannot survive a crash unless each containing directory entry is durable too.
    syncDirectory(path.dirname(folder));
  }
  const common = { schemaVersion: 1, civilDate: files.civilDate, configSha256: config.configSha256,
    appSnapshotCommit: config.appSnapshotCommit, ownerPrincipalId: config.ownerPrincipalId, ownerEpoch: config.ownerEpoch };
  try { create(files.claim, { ...common, type: "pilot-cycle-day-claim", pid: process.pid, claimedAt: started.toISOString() }); }
  catch (error) {
    if (error.code !== "EEXIST") throw error;
    return refused(readPilotDayState(config, started));
  }
  const claimSha256 = read(files.claim).sha256;
  let next = 0;
  const recordProgress = async ({ step, evidence }) => {
    if (step !== CYCLE_STEPS[next] || !plain(evidence)) fail("DAY_PROGRESS_ORDER_INVALID");
    directory(files.cycles);
    create(files.progress(next), { ...common, type: "pilot-cycle-progress", claimSha256, step, evidence,
      recordedAt: new Date().toISOString() });
    next += 1;
  };
  let receipt;
  try { receipt = await execute({ recordProgress, civilDate: files.civilDate }); }
  catch (error) {
    receipt = { schemaVersion: 1, type: "scoped-pilot-daily-cycle-receipt", completedSteps: CYCLE_STEPS.slice(0, next),
      stoppedAt: "PILOT_DAY_EXECUTOR_FAILED", detail: String(error.code ?? "UNEXPECTED_FAILURE").slice(0, 100),
      counted: false, verdict: null, code: 78 };
  }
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
