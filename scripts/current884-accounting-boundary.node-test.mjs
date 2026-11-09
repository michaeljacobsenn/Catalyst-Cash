// Invoked only by the committed exact-entry TEST accounting launcher; never a production command.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { admitBoundedWatcherStart, readAcquisitionLedger, createAccountedRequestScheduler } from "./acquisition-grant-ledger.mjs";
import { enforceCatalogRefreshAdmission } from "./catalog-refresh-grant-policy.mjs";
import { resolveApprovedLedgerGrant, grantLapseWitnessFileFor } from "./acquisition-approved-extension.mjs";
import { freshnessReservationState } from "./acquisition-freshness-reservation.mjs";
import { A6_FRESHNESS_CAPACITY } from "../shared/a6FreshnessCapacity.js";

const context = globalThis[Symbol.for("CatalystCash.current884.accountingTest")];
if (!context || context.operationalAuthorization !== false || context.counted !== false) throw new Error("TEST_BOUNDARY_REQUIRED");
const { descriptor: d } = context, ledgerPath = d.ledgerPath, original = fs.readFileSync(ledgerPath);
const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const scope = "EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY", campaignPrefix = "approved-option-b-two-record-pilot-20260929-group-";
const groups = [0, 1].map(index => readAcquisitionLedger(ledgerPath).records.filter(row => row.campaign === campaignPrefix + index).length);
const allocation = { schemaVersion: 3, type: "a6-pilot-start-allocation", allocationId: "TEST-current884-boundary",
  appSnapshotCommit: "b".repeat(40), manifestDigest: "a".repeat(64), runtimeRootHash: "c".repeat(64),
  selectionHash: "d".repeat(64), sourceGroupsHash: "e".repeat(64), releaseBindingHash: "f".repeat(64), ledgerPath,
  ledgerPrefixRecords: 884, ledgerPrefixStarts: 884, globalConsumedStarts: 884, ledgerPrefixSha256: hash(original),
  pilotConsumedStarts: groups.reduce((a, b) => a + b, 0), groupConsumedStarts: groups, globalCeiling: 1250,
  futurePilotStarts: 10, futureGroupStarts: [5, 5], choiceARemainingStarts: 263, reserveStarts: 31, capacity: A6_FRESHNESS_CAPACITY };
const input = groupIndex => ({ ledgerPath, qualification: true, scope, groupIndex, allocation,
  request: { requestId: crypto.randomUUID(), manifestDigest: allocation.manifestDigest,
    appSnapshotCommit: allocation.appSnapshotCommit, sourceId: "TEST-source-" + groupIndex, attemptId: "TEST-only",
    url: ["https://www.onepay.com/credit", "https://www.paypal.com/us/digital-wallet/manage-money/paypal-cashback-mastercard"][groupIndex] } });
const code = expected => error => error.code === expected;

test("full884 schema3 exact-two admission stays under the TEST permission boundary", () => {
  assert.equal(original.length, 141259); assert.equal(hash(original), d.ledger.sha256);
  for (const group of [0, 1]) admitBoundedWatcherStart(input(group));
  const after = fs.readFileSync(ledgerPath);
  assert.deepEqual(after.subarray(0, original.length), original); assert.equal(readAcquisitionLedger(ledgerPath).starts, 886);
  assert.equal(freshnessReservationState(after, readAcquisitionLedger(ledgerPath).records).programmeStarts, 2);
});
test("qualification=false and foreign ledger refuse before a path is opened or START appended", () => {
  const before = fs.readFileSync(ledgerPath);
  assert.throws(() => admitBoundedWatcherStart({ ...input(0), qualification: false }), code("CURRENT884_TEST_ADMISSION_REFUSED"));
  assert.throws(() => admitBoundedWatcherStart({ ...input(0), ledgerPath: "/never-open-this/acquisition.jsonl" }),
    code("CURRENT884_TEST_ADMISSION_REFUSED"));
  assert.deepEqual(fs.readFileSync(ledgerPath), before);
});
test("real ledger/lapse I/O and production identity enumeration are denied", () => {
  const actual = "/Users/michaeljacobsen/Desktop/CatalystCash Docs/Testing and QA/real-source-evidence-20260910/acquisition-ledger.jsonl";
  for (const target of [actual, actual + ".grant-lapses.jsonl"]) {
    assert.throws(() => fs.readFileSync(target), error => ["EPERM", "EACCES"].includes(error.code));
    assert.throws(() => fs.openSync(target, "a"), error => ["EPERM", "EACCES"].includes(error.code));
  }
  assert.throws(() => fs.readdirSync("/Users/michaeljacobsen/.config/catalystcash/catalog-control-v19-identities"),
    error => ["EPERM", "EACCES"].includes(error.code));
  assert.equal(context.boundary.externalWrite, "DENIED");
});
test("raw transport and arbitrary child process are denied", () => {
  assert.throws(() => net.connect(443, "www.paypal.com"), code("CURRENT884_TEST_TRANSPORT_REFUSED"));
  assert.throws(() => fetch("https://www.paypal.com"), code("CURRENT884_TEST_TRANSPORT_REFUSED"));
  assert.throws(() => spawnSync(process.execPath, ["-e", "process.exit(0)"]), code("CURRENT884_TEST_CHILD_REFUSED"));
});
test("general scheduler counts against the same884 history and913 policy still refuses", async () => {
  await wait(600); // The unchanged catalogue policy requires500ms after the preceding START.
  const scheduler = createAccountedRequestScheduler({ ledgerPath, campaign: "TEST-general",
    attemptId: "a".repeat(32), maximumStarts: 1 });
  let callbackStarts;
  try { await scheduler("www.onepay.com", async () => { callbackStarts = readAcquisitionLedger(ledgerPath).starts; }); }
  finally { scheduler.close(); }
  assert.equal(callbackStarts, 887); assert.deepEqual(fs.readFileSync(ledgerPath).subarray(0, original.length), original);
  const before = fs.readFileSync(ledgerPath), state = readAcquisitionLedger(ledgerPath);
  assert.throws(() => enforceCatalogRefreshAdmission(ledgerPath, { ...state, starts: 913 }, "www.onepay.com"),
    code("ACQUISITION_BATCH_CEILING_REACHED"));
  assert.deepEqual(fs.readFileSync(ledgerPath), before);
});
test("TEST expiry leaves only a temporary lapse witness; clock rollback does not reopen it", () => {
  const before = fs.readFileSync(ledgerPath), lapseWitnessFile = grantLapseWitnessFileFor(ledgerPath);
  assert.equal(resolveApprovedLedgerGrant(before, { now: new Date(d.fixtureExpiresAt), lapseWitnessFile }).ceilings.requestStarts, 600);
  assert.equal(resolveApprovedLedgerGrant(before, { now: new Date(d.fixtureAt), lapseWitnessFile }).ceilings.requestStarts, 600);
  assert.deepEqual(fs.readFileSync(ledgerPath), before);
  console.log("CURRENT884_ACCOUNTING_BOUNDARY " + JSON.stringify({ contextDigest: context.contextDigest,
    implementationCommit: context.implementationCommit, originalStarts: 884, finalTestStarts: 887,
    originalLedgerSha256: hash(original), actualTransportCalls: 0, actualLedgerPermission: "DENIED",
    boundaryProfileSha256: context.boundary.profileSha256, realFsync: true,
    authorizedStarts: 0, operationalAuthorization: false, counted: false, domain: "OFFLINE_QUALIFICATION_ONLY" }));
});
