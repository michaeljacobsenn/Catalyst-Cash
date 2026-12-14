import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { CURRENT_REWARDS_RECORD_INVENTORY } from "../shared/rewardsRecordInventoryContracts.js";
import { a6PilotScope } from "../shared/a6PilotScopes.js";
import { sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
import { hashCatalogValueSync } from "../shared/catalogValueHash.js";
import { c341BridgeReportAssignments } from "./freshness-maintenance-bridge.mjs";
import { c341TickFromStatus, captureC341EvaluationFacts, evaluateC341FinalEvidence, settleC341FinalVerdict } from "./freshness-c341-finalize-day.mjs";
import { evaluateCountedCycle } from "./freshness-cycle-acceptance.mjs";
import { c341MonitorWindow, c341PilotTickStatement, readC341PilotTick } from "../worker/src/routes/catalogControlC341PilotMonitor.js";

const scope = "EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY";
const occurrence = "daily:2027-01-12";
const targetDigest = "a".repeat(64);
const purposeCoreId = "b".repeat(64);
const versionId = "fac00000-0000-4000-8000-000000000012";
const lifecycleId = "a6-" + "e".repeat(64);
const epoch = 2;
const authorityId = lifecycleId + "-e" + epoch;
const selectionHash = "1".repeat(64);
const cohortHash = hashCatalogValueSync([...a6PilotScope(scope).recordIds].sort());
const standingAssignmentIdentity = hashCatalogValueSync([lifecycleId + "-e1", 1, selectionHash, cohortHash]);
const reportAssignmentIdentity = hashCatalogValueSync([authorityId, epoch, selectionHash, cohortHash]);
const cron = "30 14 * * *";
const scheduledAt = "2027-01-12T14:30:00.000Z";
const observedAt = "2027-01-12T14:30:01.000Z";
const beforeTick = "2027-01-12T14:28:00.000Z";
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const baseTick = { occurrence, targetDigest, purposeCoreId, standingAssignmentIdentity, reportAssignmentIdentity,
  versionId, authorityId, epoch, cron, scheduledAt };
const app = "d".repeat(40), manifest = "e".repeat(64), bridge = "f".repeat(64);
const workerStatus = { reportStatus: "COMPLETED", acceptedReports: 1, incident: false };

function dbFor(test) {
  const db = new DatabaseSync(":memory:");
  test.after(() => db.close());
  for (const migration of ["../worker/migrations/0035_catalog_control_scoped_occurrences.sql",
    "../worker/pilot-migrations/0040_c341_isolated_pilot_identity_and_tick.sql"]) {
    db.exec(fs.readFileSync(new URL(migration, import.meta.url), "utf8"));
  }
  let now = observedAt;
  db.function("strftime", { varargs: true }, () => now);
  db.prepare("INSERT INTO c341_pilot_database_identity VALUES (1, ?)").run(targetDigest);
  const d1 = { prepare(query) { return { bind(...args) {
    return { first: async () => db.prepare(query).get(...args) ?? null,
      run: () => db.prepare(query).run(...args) };
  } }; } };
  return { d1, db, setClock: value => { now = value; } };
}

function insertReport(db, payload, at) {
  db.prepare("INSERT INTO catalog_control_scoped_occurrence_reports VALUES (?,?,?,?,?,?,'COMPLETED',?,?)")
    .run(standingAssignmentIdentity, occurrence, authorityId, epoch, selectionHash, cohortHash, payload, at);
}

function localEvidence(test, report) {
  const application = a6PilotScope(scope);
  const state = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "c341-verdict-test-")));
  test.after(() => fs.rmSync(state, { recursive: true, force: true }));
  const ledgerPath = path.join(state, "ledger.jsonl");
  const opening = '{"type":"START","campaign":"existing-retained-record"}\n';
  const closing = { type: "START", campaign: application.campaignPrefix + "fixture" };
  const ledger = Buffer.from(opening + JSON.stringify(closing) + "\n");
  fs.writeFileSync(ledgerPath, ledger, { flag: "wx", mode: 0o600 });
  const scopedOccurrence = { occurrence, selectionHash, authorityHash: "2".repeat(64), authorityEpoch: epoch };
  const artifactReferences = { attemptBindingSha256: "3".repeat(64), dispatchBindingsSha256: "4".repeat(64) };
  const receiptHashes = ["5".repeat(64), "6".repeat(64)];
  const witness = { schemaVersion: 1, type: "verified-counted-inventory-agreement",
    recordInventory: { ...CURRENT_REWARDS_RECORD_INVENTORY }, planCanonicalHash: "7".repeat(64),
    recordContractHash: "8".repeat(64), fullAnchor: { nativeReleaseId: "synthetic-full", nativeBridgeHash: bridge },
    manifestDigest: manifest, appSnapshotCommit: app, attemptId: "fixture-native-attempt",
    scopedOccurrence, artifactReferences, receiptHashes };
  const runReceipt = { mode: "PRODUCTION_SCOPED_RUN", occurrence: { occurrence, status: "COMPLETED", dispatched: 1 },
    selectionHash: scopedOccurrence.selectionHash, reportAssociation: report, notification: { messages: [] },
    admission: { authorityHash: scopedOccurrence.authorityHash, authorityEpoch: epoch, manifestDigest: manifest, appSnapshotCommit: app },
    execution: { attemptId: witness.attemptId, scopedOccurrence },
    compilation: { ok: true, eligibleRecordCount: 2, accounting: { recordDenominator: 341, selectedRecordCount: 2 },
      outcomes: application.recordIds.map(recordId => ({ recordId, runtimeBindingPrepared: true, reasonCodes: [] })),
      nativeReleaseId: witness.fullAnchor.nativeReleaseId, nativeBridgeHash: bridge,
      recordInventory: witness.recordInventory, inventoryWitness: { ...witness, witnessHash: sha256Canonical(witness) },
      provenance: { manifestDigest: manifest, appSnapshotCommit: app, attemptId: witness.attemptId, scopedOccurrence,
        artifactReferences, bindings: receiptHashes.map(receiptCanonicalHash => ({ receiptCanonicalHash })) },
      scopedObservation: { attemptId: witness.attemptId, manifestDigest: manifest, receiptHashes } } };
  const allocation = { scope, eligibleRecordCoverageFloor: 2, scopedDayGrant: 2, anchorDayGrant: 2 };
  const evaluationAt = "2027-01-12T14:28:30.000Z";
  const anchorReceipt = { acquisition: { appendedStarts: 1, campaign: "pilot-record-anchor-capture" },
    releaseId: runReceipt.compilation.nativeReleaseId, receiptBridgeBundleCanonicalHash: bridge,
    evidenceUsableUntil: "2027-01-12T15:00:00.000Z" };
  const prefix = hash(opening);
  const original = { code: 78, counted: false, stoppedAt: null, runReceipt, anchorReceipt, ledgerPrefixSha256: prefix,
    verdict: evaluateCountedCycle({ receipt: runReceipt, allocation, ledgerPath, ledgerPrefixSha256: prefix,
      asOf: new Date(evaluationAt), workerStatus, anchorReceipt }) };
  const facts = captureC341EvaluationFacts({ evaluationAt, allocation, targetDigest, workerStatus, ledgerBytes: ledger });
  return { original, facts, ledger, state };
}

test("epoch 2 report association, isolated SQL clock and cold 341 verdict bind distinct assignment identities", async t => {
  const { d1, db } = dbFor(t);
  assert.notEqual(standingAssignmentIdentity, reportAssignmentIdentity);
  const payload = { occurrence, status: "SCOPED", denominator: 341, assignmentIdentity: reportAssignmentIdentity,
    selectionHash, authority: { id: authorityId, epoch, cohortHash } };
  const assignments = { standingAssignmentIdentity, reportAssignmentIdentity, authorityId, epoch, cohortHash, selectionHash };
  const workerReport = { occurrence, status: "COMPLETED", payload_json: JSON.stringify(payload), received_at: beforeTick,
    assignmentEvidence: assignments };
  const bridgeInput = { payload, workerReport, retained: { assignmentIdentity: reportAssignmentIdentity },
    authority: { id: authorityId, epoch, cohortHash, selectionHash } };
  const observedAssignments = c341BridgeReportAssignments(bridgeInput);
  assert.deepEqual(observedAssignments, assignments);
  for (const changed of [
    { retained: { assignmentIdentity: standingAssignmentIdentity } },
    { authority: { ...bridgeInput.authority, epoch: 1 } },
    { workerReport: { ...workerReport, assignmentEvidence: { ...assignments, standingAssignmentIdentity: reportAssignmentIdentity } } },
    { payload: { ...payload, assignmentIdentity: standingAssignmentIdentity } },
  ]) assert.throws(() => c341BridgeReportAssignments({ ...bridgeInput, ...changed }), /ASSIGNMENT_CHANGED/);
  insertReport(db, workerReport.payload_json, beforeTick);
  const guard = { predicate: "1 = ?", args: [1] };
  assert.equal(c341PilotTickStatement(d1, baseTick, guard).run().changes, 1);
  assert.equal(c341PilotTickStatement(d1, baseTick, guard).run().changes, 0);
  assert.throws(() => db.exec("UPDATE c341_pilot_monitor_ticks SET cron = '30 13 * * *'"), /immutable/);
  const tick = await readC341PilotTick(d1, baseTick);
  const report = { type: "SCOPED_DURABLE_REPORT_READBACK", status: "MATCHED", occurrence,
    reportSha256: hash(workerReport.payload_json), denominator: 341, workerReportStatus: "COMPLETED", acceptedReports: 1,
    incident: false, receivedAt: beforeTick, targetDigest, ...observedAssignments };
  const status = { occurrence, report: workerReport, incident: null, tick };
  assert.equal(c341TickFromStatus(status, report, occurrence), tick);
  assert.throws(() => c341TickFromStatus({ ...status, report: { ...workerReport,
    assignmentEvidence: { ...assignments, reportAssignmentIdentity: standingAssignmentIdentity } } }, report, occurrence), /EVIDENCE_REFUSED/);
  const { original, facts, ledger, state } = localEvidence(t, report);
  assert.deepEqual(original.verdict.failures, ["e7"]);
  const target = { ...baseTick, monitorFrom: scheduledAt };
  const laterLedger = Buffer.concat([ledger, Buffer.from('{"type":"START","campaign":"next-day"}\n')]);
  const input = { target, original, facts, report, tick, ledgerBytes: laterLedger };
  const verdict = evaluateC341FinalEvidence(input);
  assert.equal(verdict.counted, true);
  assert.equal(verdict.scopedStarts, 1);
  assert.deepEqual(verdict.criteria.slice(0, -1), original.verdict.criteria.slice(0, -1));
  assert.equal(original.counted, false);
  const file = path.join(state, "fixture-final.json");
  const final = { verdict, tick, type: "C341_SYNTHETIC_FINAL_VERDICT" };
  assert.deepEqual(settleC341FinalVerdict(file, final), final);
  const moduleUrl = new URL("./freshness-c341-finalize-day.mjs", import.meta.url).href;
  const fresh = execFileSync(process.execPath, ["--input-type=module", "--eval", `
    import fs from "node:fs";
    import { evaluateC341FinalEvidence, settleC341FinalVerdict } from ${JSON.stringify(moduleUrl)};
    globalThis.fetch = () => { throw new Error("final re-evaluation may not dispatch"); };
    const { file, input } = JSON.parse(fs.readFileSync(0, "utf8"));
    input.ledgerBytes = Buffer.from(input.ledgerBytes, "base64");
    const verdict = evaluateC341FinalEvidence(input);
    const retained = settleC341FinalVerdict(file, { verdict, tick: input.tick, type: "C341_SYNTHETIC_FINAL_VERDICT" });
    process.stdout.write(retained.verdict.verdictHash);
  `], { input: JSON.stringify({ file, input: { ...input, ledgerBytes: laterLedger.toString("base64") } }), encoding: "utf8" });
  assert.equal(fresh, verdict.verdictHash);
  assert.throws(() => settleC341FinalVerdict(file, { ...final, type: "different" }), /EEXIST/);
  for (const changed of [
    { tick: null }, { tick: { ...tick, targetDigest: "0".repeat(64) } },
    { tick: { ...tick, standingAssignmentIdentity: reportAssignmentIdentity } },
    { tick: { ...tick, reportAssignmentIdentity: standingAssignmentIdentity } },
    { tick: { ...tick, authorityId: lifecycleId + "-e1", epoch: 1 } },
    { tick: { ...tick, versionId: "foreign-version" } }, { tick: { ...tick, occurrence: "daily:2027-01-13" } },
    { tick: { ...tick, reportReceivedAt: observedAt } }, { tick: { ...tick, cron: "30 13 * * *" } }, { tick: { ...tick, reportStatus: null } },
    { ledgerBytes: Buffer.from(laterLedger.toString().replace("existing", "changed")) },
    { facts: { ...facts, evaluationAt: "2027-01-12T16:00:00.000Z" } },
  ]) assert.throws(() => evaluateC341FinalEvidence({ ...input, ...changed }), /EVIDENCE_REFUSED/);
});

test("late SQL report remains absent, wrong guard and clocks cannot create a tick", async t => {
  const { d1, db, setClock } = dbFor(t);
  const guard = { predicate: "1 = ?", args: [1] };
  assert.equal(c341MonitorWindow("30 13 * * *", scheduledAt), null);
  assert.equal(c341MonitorWindow("17 * * * *", scheduledAt), null);
  assert.equal(c341MonitorWindow("30 13 * * *", "2027-07-12T13:30:00.000Z").occurrence, "daily:2027-07-12");
  assert.equal(c341PilotTickStatement(d1, baseTick, { predicate: "0", args: [] }).run().changes, 0);
  assert.equal(c341PilotTickStatement(d1, { ...baseTick, targetDigest: "0".repeat(64) }, guard).run().changes, 0);
  setClock("2027-01-12T14:31:00.000Z");
  assert.equal(c341PilotTickStatement(d1, baseTick, guard).run().changes, 0);
  setClock(observedAt);
  insertReport(db, "{}", scheduledAt);
  assert.equal(c341PilotTickStatement(d1, baseTick, guard).run().changes, 1);
  const missing = await readC341PilotTick(d1, baseTick);
  assert.equal(missing.reportStatus, null);
  assert.equal(missing.reportAssignmentIdentity, null);
});
