import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { c341MonitorWindow, c341ReportAssignments } from "../worker/src/routes/catalogControlC341PilotMonitor.js";
import { countedCycleVerdictHash, evaluateCountedCycle } from "./freshness-cycle-acceptance.mjs";

const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const HASH = /^[a-f0-9]{64}$/u;
const validIso = value => typeof value === "string" && Number.isFinite(Date.parse(value))
  && new Date(value).toISOString() === value;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const fail = () => { throw new Error("C341_ISOLATED_VERDICT_EVIDENCE_REFUSED"); };

function rebaseLedgerPath(verdict, ledgerPath) {
  const { verdictHash, ...body } = verdict;
  const original = { ...body, ledgerPath };
  return { ...original, verdictHash: countedCycleVerdictHash(original) };
}

/** Byte-bound evaluation input captured by the original supervised owner. */
export function captureC341EvaluationFacts({ evaluationAt, ledgerBytes, allocation, targetDigest, workerStatus }) {
  if (!validIso(evaluationAt) || !Buffer.isBuffer(ledgerBytes) || ledgerBytes.length < 1
    || !HASH.test(targetDigest) || !allocation || !workerStatus) fail();
  return { type: "C341_ORIGINAL_EVALUATION_FACTS", evaluationAt, closingLedgerBytes: ledgerBytes.length,
    closingLedgerSha256: hash(ledgerBytes), allocation: structuredClone(allocation), targetDigest,
    workerStatus: structuredClone(workerStatus) };
}

function verifyTick({ target, report, tick, facts }) {
  const window = c341MonitorWindow(tick?.cron, tick?.scheduledAt);
  const assignments = c341ReportAssignments({ authority: { id: report.authorityId, epoch: report.epoch, cohortHash: report.cohortHash },
    selectionHash: report.selectionHash, assignmentIdentity: report.reportAssignmentIdentity });
  if (!assignments || Object.entries(assignments).some(([key, value]) => report[key] !== value)
    || report.targetDigest !== target.targetDigest || target.standingAssignmentIdentity !== assignments.standingAssignmentIdentity
    || target.reportAssignmentIdentity !== assignments.reportAssignmentIdentity || target.authorityId !== assignments.authorityId
    || target.epoch !== assignments.epoch || !window || window.occurrence !== target.occurrence || tick?.targetDigest !== facts.targetDigest || tick?.targetDigest !== target.targetDigest
    || tick?.purposeCoreId !== target.purposeCoreId || tick.standingAssignmentIdentity !== target.standingAssignmentIdentity
    || tick.reportAssignmentIdentity !== target.reportAssignmentIdentity
    || tick.versionId !== target.versionId
    || tick.occurrence !== report.occurrence || tick.occurrence !== target.occurrence
    || tick.authorityId !== target.authorityId || tick.epoch !== target.epoch
    || tick.reportStatus !== "COMPLETED" || tick.reportSha256 !== report.reportSha256
    || tick.reportReceivedAt !== report.receivedAt || !validIso(tick.scheduledAt) || !validIso(tick.observedAt)
    || !validIso(report.receivedAt) || tick.scheduledAt !== target.monitorFrom
    || tick.observedAt < tick.scheduledAt || Date.parse(tick.observedAt) >= Date.parse(tick.scheduledAt) + 60_000
    || report.receivedAt >= tick.scheduledAt || report.receivedAt > facts.evaluationAt
    || target.versionId === undefined || !HASH.test(report.reportSha256)) fail();
}

/** Pure evidence verification apart from a disposable evaluation of the frozen ledger.
 * Callers must authenticate all inputs in protected custody before persisting anything.
 */
export function evaluateC341FinalEvidence({ target, original, facts, tick, report, ledgerBytes }) {
  const claim = original?.verdict;
  const run = original?.runReceipt;
  const association = run?.reportAssociation;
  if (!target || !original || original.counted !== false || original.code !== 78 || original.stoppedAt !== null
    || claim?.counted !== false || claim.verdictHash !== countedCycleVerdictHash(claim)
    || !same(claim.failures, ["e7"]) || association?.status !== "MATCHED" || association.denominator !== 341
    || run.mode !== "PRODUCTION_SCOPED_RUN" || !same(association, report)
    || report.workerReportStatus !== "COMPLETED" || report.acceptedReports !== 1 || report.incident !== false
    || facts?.type !== "C341_ORIGINAL_EVALUATION_FACTS" || !validIso(facts.evaluationAt)
    || !Number.isSafeInteger(facts.closingLedgerBytes) || facts.closingLedgerBytes <= 0 || !Buffer.isBuffer(ledgerBytes)
    || !same(facts.workerStatus, { reportStatus: report.workerReportStatus, acceptedReports: report.acceptedReports,
      incident: report.incident })) fail();
  const closingPrefix = ledgerBytes.subarray(0, facts.closingLedgerBytes);
  if (closingPrefix.length !== facts.closingLedgerBytes || hash(closingPrefix) !== facts.closingLedgerSha256) fail();
  verifyTick({ target, report, tick, facts });

  // The existing evaluator owns e1–e7. Its path-oriented input receives only the
  // frozen day bytes, so a later day's appended STARTs cannot change the verdict.
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "c341-verdict-prefix-"));
  try {
    const ledgerPath = path.join(scratch, "day-prefix.jsonl");
    fs.writeFileSync(ledgerPath, closingPrefix, { mode: 0o600, flag: "wx" });
    const input = { receipt: run, allocation: facts.allocation, ledgerPath,
      ledgerPrefixSha256: original.ledgerPrefixSha256, anchorReceipt: original.anchorReceipt,
      asOf: new Date(facts.evaluationAt), workerStatus: facts.workerStatus };
    const provisional = rebaseLedgerPath(evaluateCountedCycle(input), claim.ledgerPath);
    if (!same(provisional, claim)) fail();
    const final = rebaseLedgerPath(evaluateCountedCycle({ ...input, tick: { observed: true } }), claim.ledgerPath);
    if (!final.counted || !same(final.criteria.slice(0, -1), claim.criteria.slice(0, -1))) fail();
    return final;
  } finally {
    fs.rmSync(scratch, { recursive: true });
  }
}

function readPrivate(file) {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const before = fs.fstatSync(fd);
    const named = fs.lstatSync(file);
    if (!before.isFile() || before.nlink !== 1 || before.uid !== process.getuid() || before.mode & 0o077
      || before.ino !== named.ino || before.dev !== named.dev || before.size > 1024 * 1024) fail();
    const bytes = fs.readFileSync(fd);
    if (bytes.length !== before.size || fs.fstatSync(fd).ctimeMs !== before.ctimeMs) fail();
    return bytes;
  } finally {
    fs.closeSync(fd);
  }
}

/** Writes one new immutable record per protected outcome, recovering exact equal bytes only. */
export function settleC341FinalVerdict(file, receipt) {
  const parent = path.dirname(file);
  const stat = fs.lstatSync(parent);
  if (fs.realpathSync(parent) !== parent || !stat.isDirectory() || stat.uid !== process.getuid() || stat.mode & 0o077) fail();
  const bytes = Buffer.from(JSON.stringify(receipt) + "\n");
  try {
    const fd = fs.openSync(file, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, 0o600);
    try {
      fs.writeFileSync(fd, bytes);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    const directory = fs.openSync(parent, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW);
    try {
      fs.fsyncSync(directory);
    } finally {
      fs.closeSync(directory);
    }
  } catch (error) {
    if (error.code !== "EEXIST" || !readPrivate(file).equals(bytes)) throw error;
  }
  return Object.freeze(receipt);
}

async function fixedWorkerTick({ isolated, config, occurrence, original }) {
  const { scopeEndpoint, statusCredentialRef } = config;
  if (scopeEndpoint !== isolated.target.origin || !statusCredentialRef) fail();
  const { assertC341IsolatedRole } = await import("./freshness-c341-isolated-context.mjs");
  assertC341IsolatedRole(isolated.target, statusCredentialRef, "c341-isolated-status-token", "file:");
  const { readCredentialReference } = await import("./freshness-notification-credential.mjs");
  const url = new URL("/api/admin/catalog-control/scoped-occurrence-status", scopeEndpoint);
  url.searchParams.set("occurrence", occurrence);
  url.searchParams.set("evidence", "c341-tick-v1");
  original.verify();
  const token = readCredentialReference(statusCredentialRef);
  if (typeof token !== "string" || !/^[^\s]{43,512}$/u.test(token)) fail();
  const response = await globalThis.fetch(url.href, { method: "GET", redirect: "error", cache: "no-store",
    signal: AbortSignal.timeout(12_000), headers: { Authorization: "Bearer " + token } });
  if (response.status !== 200 || response.redirected || response.url !== url.href) fail();
  if (!response.body?.getReader) fail();
  const reader = response.body.getReader();
  const chunks = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.length;
      if (length > 4 * 1024 * 1024) fail();
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  const body = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)));
  return c341TickFromStatus(body, original.receipt.runReceipt.reportAssociation, occurrence);
}

export function c341TickFromStatus(body, record, occurrence) {
  if (body.occurrence !== occurrence || body.incident !== null || body.report?.status !== "COMPLETED"
    || body.report.occurrence !== occurrence
    || body.report.received_at !== record.receivedAt || typeof body.report.payload_json !== "string"
    || hash(body.report.payload_json) !== record.reportSha256 || !body.tick) fail();
  const payload = JSON.parse(body.report.payload_json);
  const assignments = c341ReportAssignments(payload);
  if (payload.occurrence !== occurrence || !assignments || !body.report.assignmentEvidence
    || Object.keys(body.report.assignmentEvidence).length !== Object.keys(assignments).length
    || Object.entries(assignments).some(([key, value]) => body.report.assignmentEvidence[key] !== value || record[key] !== value)) fail();
  return body.tick;
}

/** Fixed root/date entry. No supplied tick, clock, inputs, signer or dispatch hook. */
export async function finalizeC341IsolatedPilotDay(renewalRoot, civilDate) {
  const { readC341IsolatedMacContext } = await import("./freshness-c341-isolated-context.mjs");
  const isolated = readC341IsolatedMacContext({ renewalRoot });
  if (!isolated || typeof civilDate !== "string" || !/^\d{4}-\d\d-\d\d$/u.test(civilDate)) fail();
  const window = isolated.programme.descriptor.core.windows.slice(1).find(row => row.civilDate === civilDate);
  if (!window) fail();
  const { readAnchorRenewalConfiguration } = await import("./freshness-pilot-anchor-renewal.mjs");
  const { readC341OriginalEvaluation } = await import("./freshness-pilot-day-state.mjs");
  const { readPilotEnvironmentDescriptor } = await import("./freshness-pilot-environment.mjs");
  const { scopedRunConfiguration } = await import("./freshness-maintenance-bridge.mjs");
  const config = readAnchorRenewalConfiguration(renewalRoot);
  const retained = readC341OriginalEvaluation(config, civilDate);
  const initial = retained.receipt;
  const report = initial.runReceipt.reportAssociation;
  if (report.targetDigest !== isolated.target.targetDigest
    || ![report.standingAssignmentIdentity, report.reportAssignmentIdentity].every(value => HASH.test(value))
    || !HASH.test(initial.isolatedObservation?.adoptionPacketSha256)
    || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(initial.isolatedObservation?.versionId)) fail();
  const descriptor = readPilotEnvironmentDescriptor(renewalRoot);
  const scoped = scopedRunConfiguration(descriptor.scopedRun.selectionRoot);
  const occurrence = "daily:" + civilDate;
  const [scheduledAt] = ["13", "14"].map(hour => civilDate + "T" + hour + ":30:00.000Z")
    .filter(time => c341MonitorWindow(time.slice(11, 13) === "13" ? "30 13 * * *" : "30 14 * * *", time));
  if (!scheduledAt || scheduledAt < window.effectiveFrom || scheduledAt >= window.expiresAt) fail();
  const target = { targetDigest: isolated.target.targetDigest, purposeCoreId: isolated.target.purposeCoreId,
    standingAssignmentIdentity: report.standingAssignmentIdentity, reportAssignmentIdentity: report.reportAssignmentIdentity,
    authorityId: report.authorityId, epoch: report.epoch,
    versionId: initial.isolatedObservation.versionId, occurrence, monitorFrom: scheduledAt };
  const tick = await fixedWorkerTick({ isolated, original: retained, occurrence,
    config: { scopeEndpoint: scoped.endpoint, statusCredentialRef: scoped.statusCredentialRef } });
  retained.verify();
  const after = readC341IsolatedMacContext({ renewalRoot });
  if (after?.programme.descriptorSha256 !== isolated.programme.descriptorSha256
    || after.programme.sourceAuthoritySha256 !== isolated.programme.sourceAuthoritySha256) fail();
  const verdict = evaluateC341FinalEvidence({ target, original: initial, facts: initial.isolatedEvaluation, tick,
    report, ledgerBytes: retained.ledgerBytes });
  return settleC341FinalVerdict(retained.finalFile, { type: "C341_ISOLATED_ORIGINAL_DAY_FINAL_VERDICT",
    evidenceSha256: retained.evidenceSha256, observedAt: tick.observedAt, isolatedTargetSha256: target.targetDigest,
    originalVerdictHash: initial.verdict.verdictHash, tick, verdict });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 6 || process.argv[2] !== "--renewal-root" || process.argv[4] !== "--civil-date") fail();
    process.stdout.write(JSON.stringify(await finalizeC341IsolatedPilotDay(process.argv[3], process.argv[5])) + "\n");
  } catch {
    process.stderr.write("C341 isolated final verdict held.\n");
    process.exitCode = 78;
  }
}
