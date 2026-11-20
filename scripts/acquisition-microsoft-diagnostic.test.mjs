import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import crypto from "node:crypto";
import dns from "node:dns";
import fs from "node:fs";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import { onTestFinished, test, vi } from "vitest";
import { createProspectiveMicrosoftDiagnosticCapture, createProspectiveMicrosoftDiagnosticCaptureUnder,
  readAcquisitionLedger } from "./acquisition-grant-ledger.mjs";
import { C321_STOPPED_SOURCE, MICROSOFT_DIAGNOSTIC_DECISION, MICROSOFT_DIAGNOSTIC_POLICY,
  MICROSOFT_DIAGNOSTIC_POLICY_SHA256, MICROSOFT_DIAGNOSTIC_SCHEMA,
  validateMicrosoftDiagnosticWindow } from "./acquisition-microsoft-diagnostic-policy.mjs";
import { validateMicrosoftDiagnosticAdoption } from "./acquisition-prospective-integration.mjs";
import { validateProspectiveWindowTransportHop } from "./acquisition-prospective-transport-policy.mjs";
import { validateProspectiveWindowRecords } from "./acquisition-prospective-window.mjs";
import { runRecordedMicrosoftGetDiagnostic } from "./prospective-microsoft-get-diagnostic.mjs";
import { A6_C265_FINITE_CAPACITY, A6_C265_FINITE_CAPACITY_SHA256,
  A6_FRESHNESS_CAPACITY, A6_INTEGRATION_SUCCESSOR_STOP_RULE_SHA256,
  A6_PROSPECTIVE_WINDOW_DESIGN } from "../shared/a6FreshnessCapacity.js";
import { hashCatalogValueSync } from "../shared/catalogValueHash.js";

const target = MICROSOFT_DIAGNOSTIC_POLICY.initialUrl;
const evidencePath = process.env.CATALYST_C322_PRIVATE_FIXTURE;
const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const record = () => ({
  type: "a6-prospective-acquisition-window-record", schemaVersion: MICROSOFT_DIAGNOSTIC_SCHEMA,
  windowId: "approved-prospective-freshness-window-C322-diagnostic-TEST",
  approvalDecision: MICROSOFT_DIAGNOSTIC_DECISION, approvalReference: "TEST only Microsoft diagnostic; grants no production authority.",
  approvalReceiptSha256: "a".repeat(64),
  approvedAt: "2026-11-21T00:10:00.000Z", effectiveFrom: "2026-11-21T00:10:00.000Z", expiresAt: "2026-11-21T01:10:00.000Z",
  ledgerPath: A6_FRESHNESS_CAPACITY.ledgerPath, baselineLines: C321_STOPPED_SOURCE.starts,
  baselineStarts: C321_STOPPED_SOURCE.starts, baselineSha256: C321_STOPPED_SOURCE.ledgerSha256,
  baselineProgrammeStarts: 0, sourceIntakeSha256: A6_PROSPECTIVE_WINDOW_DESIGN.sourceIntakeSha256,
  cancellationUrlSetSha256: A6_PROSPECTIVE_WINDOW_DESIGN.cancellationUrlSetSha256,
  operatingCeilingBefore: A6_C265_FINITE_CAPACITY.operatingCeiling,
  operatingCeiling: A6_C265_FINITE_CAPACITY.operatingCeiling, globalCeiling: A6_C265_FINITE_CAPACITY.globalCeiling,
  reservationStarts: 103, programmeStarts: 72, reserveStarts: 31, scope: A6_FRESHNESS_CAPACITY.scope,
  phaseMaxima: { integration: 1, registrationOnePay: 0, registrationPayPal: 0, anchor: 0, scoped: 0, scopedGroups: [0, 0] },
  capacityPolicySha256: A6_C265_FINITE_CAPACITY_SHA256, stopRuleSha256: A6_INTEGRATION_SUCCESSOR_STOP_RULE_SHA256,
  diagnosticPolicySha256: MICROSOFT_DIAGNOSTIC_POLICY_SHA256, transportPolicySha256: MICROSOFT_DIAGNOSTIC_POLICY_SHA256,
  refreshPredecessor: { windowId: C321_STOPPED_SOURCE.windowId, recordSha256: C321_STOPPED_SOURCE.recordSha256,
    journalPrefixBytes: C321_STOPPED_SOURCE.journalBytes, journalPrefixSha256: C321_STOPPED_SOURCE.journalSha256 },
});

test("recorded Microsoft diagnostic stays held before reading an operational file or dispatching", async () => {
  await assert.rejects(createProspectiveMicrosoftDiagnosticCapture(), { code: "ACQUISITION_WINDOW_NOT_AUTHORIZED" });
  await assert.rejects(createProspectiveMicrosoftDiagnosticCapture({ initialUrl: target }), /no overrides/);
  await assert.rejects(runRecordedMicrosoftGetDiagnostic(), { code: "MICROSOFT_GET_DIAGNOSTIC_HELD" });
});

test("Microsoft diagnostic pins exact C321 prefix, clock, phase, target and GET with no second hop", () => {
  const validated = validateMicrosoftDiagnosticWindow(record());
  assert.equal(validated.baselineStarts, 1372);
  const goodHop = { phase: "integration", initialUrl: target, url: target, method: "GET", ordinal: 1 };
  assert.equal(validateProspectiveWindowTransportHop(validated, goodHop).maximumStarts, 1);
  for (const bad of [{ method: "HEAD" }, { ordinal: 2 }, { url: "https://login.live.com/" },
    { initialUrl: "https://login.live.com/" }, { phase: "anchor" }])
    assert.throws(() => validateProspectiveWindowTransportHop(validated, { ...goodHop, ...bad }));
  for (const bad of [{ baselineStarts: 1367 }, { globalCeiling: 1744 },
    { approvedAt: "2026-11-20T23:59:00.000Z", effectiveFrom: "2026-11-20T23:59:00.000Z" },
    { expiresAt: "2026-11-21T01:10:00.001Z" },
    { refreshPredecessor: { ...validated.refreshPredecessor, journalPrefixSha256: "0".repeat(64) } }])
    assert.throws(() => validateMicrosoftDiagnosticWindow({ ...record(), ...bad }));
  assert.throws(() => validateProspectiveWindowRecords([record()]), /after C321 required/);
});

test("separate consumer and decision bytes are mandatory for Microsoft diagnostic adoption metadata", () => {
  const window = record(), consumer = Buffer.from("TEST fixed consumer");
  const adoption = { recordSha256: hashCatalogValueSync(window), approvalReceiptSha256: window.approvalReceiptSha256,
    diagnosticPolicySha256: MICROSOFT_DIAGNOSTIC_POLICY_SHA256, consumerSha256: hash(consumer) };
  assert.deepEqual(validateMicrosoftDiagnosticAdoption(adoption, window, consumer),
    { executionAuthority: false, metadataMatches: true });
  assert.throws(() => validateMicrosoftDiagnosticAdoption(adoption, window, Buffer.from("drift")), /binding changed/);
  assert.throws(() => validateMicrosoftDiagnosticAdoption({ ...adoption, approvalReceiptSha256: "b".repeat(64) }, window, consumer),
    /binding changed/);
});

test.skipIf(!evidencePath).each([
  { status: 302, location: "https://login.microsoftonline.com/path-secret?token=private-test", reason: "QUERY_REDACTED_NO_FOLLOW" },
  { status: 302, location: "https://private-test@login.microsoftonline.com/path-secret", reason: "LOCATION_CREDENTIALS" },
  { status: 429, location: null, reason: "MISSING_LOCATION" },
])("exact C321 prefix allows one isolated, accounted diagnostic, status $status and $reason", async ({ status, location, reason }) => {
  const archived = JSON.parse(fs.readFileSync(path.join(evidencePath, "C321-EXACT-POPULATED-SOURCE-ADOPTION.json")));
  const original = archived.records.at(-1).ledgerPath;
  const originalJournal = original + ".prospective-integration-attempts.jsonl";
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "prospective-integration-TEST-C322-")));
  fs.chmodSync(root, 0o700);
  onTestFinished(() => {
    vi.restoreAllMocks();
    fs.rmSync(root, { recursive: true });
  });
  const ledger = path.join(root, "TEST-acquisition-ledger.jsonl"), journal = path.join(root, "TEST-integration-attempts.jsonl");
  const genuineLedger = fs.readFileSync(original), genuineJournal = fs.readFileSync(originalJournal);
  assert.equal(hash(genuineLedger), C321_STOPPED_SOURCE.ledgerSha256);
  assert.equal(hash(genuineJournal), C321_STOPPED_SOURCE.journalSha256);
  fs.writeFileSync(ledger, genuineLedger, { mode: 0o600 });
  fs.writeFileSync(journal, genuineJournal, { mode: 0o600 });
  for (const suffix of [".max-location-private.json", ".alltrails-get-location-private.json", ".barkbox-location-private.json"])
    fs.writeFileSync(journal + suffix, fs.readFileSync(originalJournal + suffix), { mode: 0o600 });
  let time = Date.parse("2026-11-21T00:11:00.000Z");
  const dnsCalls = [], httpCalls = [];
  vi.spyOn(dns.promises, "lookup").mockImplementation(async host => {
    dnsCalls.push({ host, admitted: readAcquisitionLedger(ledger).starts });
    return [{ address: "8.8.8.8", family: 4 }];
  });
  vi.spyOn(https, "request").mockImplementation((url, options, callback) => {
    httpCalls.push({ url: String(url), method: options.method, authority: options.headers?.authorization });
    const request = new EventEmitter();
    request.end = () => queueMicrotask(() => callback({ statusCode: status,
      headers: location ? { location } : {}, destroy() {} }));
    return request;
  });
  const input = { root, initialUrl: target, records: [...archived.records, record()],
    clock: () => time, wait: async ms => { time += ms; } };
  await assert.rejects(createProspectiveMicrosoftDiagnosticCaptureUnder({ ...input, initialUrl: "https://login.live.com/" }), /fixed Microsoft/);
  const permit = await createProspectiveMicrosoftDiagnosticCaptureUnder(input);
  const completed = await permit.run();
  assert.equal(completed.actualSourceAuthority, false);
  assert.equal(completed.startsAdmitted, 1);
  assert.equal(completed.stopScope, "WINDOW");
  assert.equal(completed.status, status);
  assert.equal(completed.diagnostic.reason, reason);
  assert.equal(completed.diagnostic.followed, false);
  assert.doesNotMatch(JSON.stringify(completed), /private-test|path-secret/);
  assert.deepEqual(dnsCalls, [{ host: "account.microsoft.com", admitted: 1373 }]);
  assert.deepEqual(httpCalls, [{ url: target, method: "GET", authority: undefined }]);
  assert.equal(readAcquisitionLedger(ledger).starts, 1373);
  const suffix = fs.readFileSync(journal).subarray(genuineJournal.length).toString().trimEnd().split("\n").map(JSON.parse);
  assert.deepEqual(suffix.map(row => row.type), ["CLAIM", "REQUEST", "STOP", "DIAGNOSTIC_RESPONSE"]);
  assert.equal(suffix.at(-1).nextUrl, null);
  const receipt = journal + ".microsoft-get-location-private.json";
  assert.equal(fs.statSync(receipt).mode & 0o777, 0o600);
  assert.equal(hash(fs.readFileSync(receipt)), suffix.at(-1).receiptSha256);
  await assert.rejects(permit.run(), /one invocation/);
  await assert.rejects((await createProspectiveMicrosoftDiagnosticCaptureUnder(input)).run(), /whole window stopped/);
  assert(fs.readFileSync(original).equals(genuineLedger));
  assert(fs.readFileSync(originalJournal).equals(genuineJournal));
});
