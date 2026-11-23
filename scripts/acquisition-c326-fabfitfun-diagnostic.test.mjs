import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import dns from "node:dns";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import { onTestFinished, test, vi } from "vitest";
import { hashCatalogValueSync } from "../shared/catalogValueHash.js";
import { createProspectiveFabFitFunDiagnosticCapture, createProspectiveFabFitFunDiagnosticCaptureUnder }
  from "./acquisition-grant-ledger.mjs";
import { validateC326DiagnosticAdoption } from "./acquisition-prospective-integration.mjs";
import { validateProspectiveWindowTransportHop } from "./acquisition-prospective-transport-policy.mjs";
import { validateProspectiveWindowRecords } from "./acquisition-prospective-window.mjs";
import { runRecordedFabFitFunHeadDiagnostic } from "./prospective-fabfitfun-head-diagnostic.mjs";
import { C325_STOPPED_SOURCE, C326_DIAGNOSTIC_CAPACITY_SHA256, C326_DIAGNOSTIC_DECISION, C326_DIAGNOSTIC_POLICY,
  C326_DIAGNOSTIC_POLICY_SHA256, C326_DIAGNOSTIC_SCHEMA, validateC326FabFitFunDiagnostic,
} from "./acquisition-c326-fabfitfun-diagnostic-policy.mjs";

const proof = process.env.CATALYST_C326_PRIVATE_FIXTURE;
const target = C326_DIAGNOSTIC_POLICY.initialUrl;
const sha = bytes => createHash("sha256").update(bytes).digest("hex");

test("C326 CLI, registry and caller override all fail closed", async () => {
  await assert.rejects(createProspectiveFabFitFunDiagnosticCapture(), { code: "ACQUISITION_WINDOW_NOT_AUTHORIZED" });
  await assert.rejects(createProspectiveFabFitFunDiagnosticCapture({ target }), /no overrides/);
  await assert.rejects(runRecordedFabFitFunHeadDiagnostic(), { code: "C326_FABFITFUN_HEAD_HELD" });
});

test("C326 transport has one exact HEAD target and no second ordinal", () => {
  const owner = { schemaVersion: C326_DIAGNOSTIC_SCHEMA };
  const hop = { phase: "integration", initialUrl: target, url: target, method: "HEAD", ordinal: 1 };
  assert.equal(validateProspectiveWindowTransportHop(owner, hop).maximumStarts, 1);
  for (const fault of [{ ordinal: 2 }, { url: target + "different" }, { method: "GET" }, { phase: "scoped" },
    { initialUrl: "https://other.example/" }]) assert.throws(() => validateProspectiveWindowTransportHop(owner, { ...hop, ...fault }));
});

function fixture() {
  const historical = JSON.parse(fs.readFileSync(path.join(proof, "C325-EXACT-POPULATED-SOURCE-ADOPTION.json")));
  const { partialPlan: _plan, ...shape } = historical.records.at(-1);
  const prior = C325_STOPPED_SOURCE;
  const record = { ...shape, schemaVersion: C326_DIAGNOSTIC_SCHEMA,
    windowId: "approved-prospective-freshness-window-C326-TEST",
    approvalDecision: C326_DIAGNOSTIC_DECISION, approvalReference: "TEST only. No production authority has been granted.",
    approvalReceiptSha256: "c".repeat(64), approvedAt: "2026-11-21T21:14:00.000Z",
    effectiveFrom: "2026-11-21T21:14:00.000Z", expiresAt: "2026-11-21T22:14:00.000Z",
    baselineStarts: prior.starts, baselineLines: prior.starts, baselineSha256: prior.ledgerSha256,
    operatingCeilingBefore: 1431, operatingCeiling: 1431, globalCeiling: 1532,
    capacityPolicySha256: C326_DIAGNOSTIC_CAPACITY_SHA256, transportPolicySha256: C326_DIAGNOSTIC_POLICY_SHA256,
    diagnosticPolicySha256: C326_DIAGNOSTIC_POLICY_SHA256, phaseMaxima: { ...shape.phaseMaxima, integration: 1 },
    refreshPredecessor: { windowId: prior.windowId, recordSha256: prior.recordSha256,
      journalPrefixBytes: prior.journalBytes, journalPrefixSha256: prior.journalSha256 },
  };
  const records = [...historical.records, record], liveLedger = shape.ledgerPath;
  const liveJournal = liveLedger + ".prospective-integration-attempts.jsonl";
  const ledgerPrefix = fs.readFileSync(liveLedger).subarray(0, prior.ledgerBytes);
  const journalPrefix = fs.readFileSync(liveJournal).subarray(0, prior.journalBytes);
  assert.equal(sha(ledgerPrefix), prior.ledgerSha256);
  assert.equal(sha(journalPrefix), prior.journalSha256);
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "prospective-integration-TEST-C326-")));
  fs.chmodSync(root, 0o700);
  onTestFinished(() => { vi.restoreAllMocks(); fs.rmSync(root, { recursive: true }); });
  const ledger = path.join(root, "TEST-acquisition-ledger.jsonl"), journal = path.join(root, "TEST-integration-attempts.jsonl");
  fs.writeFileSync(ledger, ledgerPrefix, { flag: "wx", mode: 0o600 });
  fs.writeFileSync(journal, journalPrefix, { flag: "wx", mode: 0o600 });
  for (const suffix of [".max-location-private.json", ".alltrails-get-location-private.json", ".barkbox-location-private.json",
    ".microsoft-get-location-private.json", ".microsoft-fifth-redirect-private.json"]) {
    fs.writeFileSync(journal + suffix, fs.readFileSync(liveJournal + suffix), { flag: "wx", mode: 0o600 });
  }
  let at = Date.parse(record.effectiveFrom) + 60_000;
  const input = { root, records, initialUrl: target, clock: () => at, wait: async ms => { at += ms; } };
  const dnsSeen = [], calls = [];
  function respond(status, location) {
    vi.spyOn(dns.promises, "lookup").mockImplementation(async host => {
      const count = fs.readFileSync(ledger).subarray(ledgerPrefix.length).toString().trimEnd().split("\n").length;
      dnsSeen.push({ host, count });
      return [{ address: "8.8.8.8", family: 4 }];
    });
    vi.spyOn(https, "request").mockImplementation((url, options, callback) => {
      calls.push({ url: new URL(url).toString(), method: options.method, auth: Boolean(options.headers?.authorization) });
      const request = new EventEmitter();
      request.end = () => queueMicrotask(() => callback({ statusCode: status,
        headers: location === null ? {} : { location }, destroy() {} }));
      return request;
    });
  }
  return { record, records, input, ledger, journal, ledgerPrefix, journalPrefix, dnsSeen, calls, respond,
    receipt: journal + ".fabfitfun-head-location-private.json" };
}

test.skipIf(!proof)("C326 requires exact history, dates, caps and consumer bytes", () => {
  const f = fixture(), validated = validateC326FabFitFunDiagnostic(f.record);
  assert.equal(validateProspectiveWindowRecords(f.records).length, 17);
  assert.throws(() => validateProspectiveWindowRecords([...f.records.slice(0, 15), f.record]));
  for (const altered of [{ globalCeiling: 1514 }, { globalCeiling: 1756 }, { operatingCeiling: 1432 }, { baselineStarts: 1429 },
    { expiresAt: "2026-11-21T22:14:00.001Z" }, { effectiveFrom: "2026-11-21T21:13:41.200Z", approvedAt: "2026-11-21T21:13:41.200Z" }])
    assert.throws(() => validateC326FabFitFunDiagnostic({ ...f.record, ...altered }));
  const consumer = Buffer.from("TEST only");
  const adoption = { recordSha256: hashCatalogValueSync(validated), approvalReceiptSha256: validated.approvalReceiptSha256,
    diagnosticPolicySha256: C326_DIAGNOSTIC_POLICY_SHA256, consumerSha256: sha(consumer) };
  assert(validateC326DiagnosticAdoption(adoption, validated, consumer).metadataMatches);
  assert.throws(() => validateC326DiagnosticAdoption(adoption, validated, Buffer.from("drift")));
});

test.skipIf(!proof).each([301, 429, 200])("C326 status %i stays terminal with one START and no retries", async status => {
  const f = fixture();
  const location = status === 301 ? "https://example.org/hidden-path?token=synthetic-private-value" : null;
  f.respond(status, location);
  const permit = await createProspectiveFabFitFunDiagnosticCaptureUnder(f.input), outcome = await permit.run();
  assert.equal(outcome.actualSourceAuthority, false);
  assert.equal(outcome.startsAdmitted, 1);
  assert.equal(outcome.status, status);
  assert.equal(outcome.stopScope, "WINDOW");
  assert.equal(outcome.diagnostic.followed, false);
  assert(!JSON.stringify(outcome).includes("hidden-path") && !JSON.stringify(outcome).includes("synthetic-private-value"));
  assert.deepEqual(f.dnsSeen, [{ host: "legal.fabfitfun.com", count: 1 }]);
  assert.deepEqual(f.calls, [{ url: target, method: "HEAD", auth: false }]);
  const ledger = fs.readFileSync(f.ledger), journal = fs.readFileSync(f.journal);
  assert(ledger.subarray(0, f.ledgerPrefix.length).equals(f.ledgerPrefix));
  assert(journal.subarray(0, f.journalPrefix.length).equals(f.journalPrefix));
  const events = journal.subarray(f.journalPrefix.length).toString("utf8").trimEnd().split("\n").map(JSON.parse);
  assert.deepEqual(events.map(e => e.type), ["CLAIM", "REQUEST", "STOP", "DIAGNOSTIC_RESPONSE"]);
  assert.equal(events.at(-1).nextUrl, null);
  assert.equal(fs.lstatSync(f.receipt).mode & 0o777, 0o600);
  const receipt = fs.readFileSync(f.receipt);
  assert.equal(sha(receipt), events.at(-1).receiptSha256);
  assert.equal(JSON.parse(receipt).rawLocationBase64, location ? Buffer.from(location).toString("base64") : null);
  await assert.rejects(permit.run(), /one invocation/);
  await assert.rejects((await createProspectiveFabFitFunDiagnosticCaptureUnder(f.input)).run(), /whole window stopped/);
  assert.equal(f.calls.length, 1);
});

test.skipIf(!proof)("C326 refuses a changed STOP prefix and retains an orphan receipt without dispatch", async () => {
  const f = fixture();
  f.respond(301, null);
  const corrupted = Buffer.from(f.journalPrefix);
  corrupted[corrupted.length - 2] ^= 1;
  fs.writeFileSync(f.journal, corrupted);
  await assert.rejects(createProspectiveFabFitFunDiagnosticCaptureUnder(f.input), /exact C325 durable STOP prefix/);
  fs.writeFileSync(f.journal, f.journalPrefix);
  fs.writeFileSync(f.receipt, "{}\n", { mode: 0o600, flag: "wx" });
  await assert.rejects(createProspectiveFabFitFunDiagnosticCaptureUnder(f.input), /orphan C326/);
  assert.equal(f.dnsSeen.length, 0);
  assert.equal(f.calls.length, 0);
  assert(fs.readFileSync(f.ledger).equals(f.ledgerPrefix));
});
