import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { createHash } from "node:crypto";
import dns from "node:dns";
import fs from "node:fs";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import { onTestFinished, test, vi } from "vitest";
import { createProspectiveC324FifthRedirectCapture, createProspectiveC324FifthRedirectCaptureUnder }
  from "./acquisition-grant-ledger.mjs";
import { validateC324DiagnosticAdoption } from "./acquisition-prospective-integration.mjs";
import { validateProspectiveWindowRecords } from "./acquisition-prospective-window.mjs";
import { runRecordedMicrosoftFifthRedirectDiagnostic } from "./prospective-microsoft-fifth-redirect-diagnostic.mjs";
import { A6_C265_FINITE_CAPACITY_SHA256 } from "../shared/a6FreshnessCapacity.js";
import { hashCatalogValueSync } from "../shared/catalogValueHash.js";
import { C323_STOPPED_SUCCESSOR, C324_DIAGNOSTIC_DECISION, C324_DIAGNOSTIC_POLICY, C324_DIAGNOSTIC_POLICY_SHA256,
  C324_DIAGNOSTIC_SCHEMA, validateC324DiagnosticHop, validateC324FifthRedirectDiagnostic,
} from "./acquisition-c324-fifth-redirect-policy.mjs";

const proof = process.env.CATALYST_C324_PRIVATE_FIXTURE;
const target = C324_DIAGNOSTIC_POLICY.initialUrl;
const sha = bytes => createHash("sha256").update(bytes).digest("hex");

test("held C324 production CLI and issuer refuse empty registries and overrides", async () => {
  await assert.rejects(createProspectiveC324FifthRedirectCapture(), { code: "ACQUISITION_WINDOW_NOT_AUTHORIZED" });
  await assert.rejects(createProspectiveC324FifthRedirectCapture({ target }), /no overrides/);
  await assert.rejects(runRecordedMicrosoftFifthRedirectDiagnostic(), { code: "C324_MICROSOFT_FIFTH_REDIRECT_HELD" });
});

test("the sixth request is invalid even when it resembles a previously admitted target", () => {
  const hop = { initialUrl: target, phase: "integration", method: "GET", url: target, ordinal: 1 };
  assert.equal(validateC324DiagnosticHop(hop).maximumStarts, 5);
  for (const invalid of [{ ordinal: 6 }, { ordinal: 0 }, { method: "HEAD" }, { phase: "anchor" },
    { ordinal: 2, url: "https://login.microsoftonline.com/unreviewed" }, { ordinal: 2, url: "https://different.example/service" }])
    assert.throws(() => validateC324DiagnosticHop({ ...hop, ...invalid }));
});

function fixture() {
  const original = JSON.parse(fs.readFileSync(path.join(proof, "C323-EXACT-POPULATED-SOURCE-ADOPTION.json")));
  const prior = original.records.at(-1), { partialPlan: _plan, ...shape } = prior, approved = C323_STOPPED_SUCCESSOR;
  const diagnostic = { ...shape, schemaVersion: C324_DIAGNOSTIC_SCHEMA,
    windowId: "approved-prospective-freshness-window-C324-TEST",
    approvalDecision: C324_DIAGNOSTIC_DECISION, approvalReference: "TEST only C324 mock, no actual human authorization.",
    approvalReceiptSha256: "a".repeat(64), approvedAt: "2026-11-21T08:38:00.000Z",
    effectiveFrom: "2026-11-21T08:38:00.000Z", expiresAt: "2026-11-21T09:38:00.000Z",
    baselineStarts: 1378, baselineLines: 1378, baselineSha256: approved.ledgerSha256,
    operatingCeilingBefore: 1431, operatingCeiling: 1431, globalCeiling: 1514,
    capacityPolicySha256: A6_C265_FINITE_CAPACITY_SHA256, transportPolicySha256: C324_DIAGNOSTIC_POLICY_SHA256,
    diagnosticPolicySha256: C324_DIAGNOSTIC_POLICY_SHA256, phaseMaxima: { ...shape.phaseMaxima, integration: 5 },
    refreshPredecessor: { windowId: approved.windowId, recordSha256: approved.recordSha256,
      journalPrefixBytes: approved.journalBytes, journalPrefixSha256: approved.journalSha256 },
  };
  const records = [...original.records, diagnostic], originalLedger = prior.ledgerPath;
  const originalJournal = originalLedger + ".prospective-integration-attempts.jsonl";
  const ledgerPrefix = fs.readFileSync(originalLedger).subarray(0, approved.ledgerBytes);
  const journalPrefix = fs.readFileSync(originalJournal).subarray(0, approved.journalBytes);
  assert.equal(sha(ledgerPrefix), approved.ledgerSha256);
  assert.equal(sha(journalPrefix), approved.journalSha256);
  const historical = journalPrefix.toString().trimEnd().split("\n").map(JSON.parse)
    .filter(e => e.windowId === prior.windowId && e.type === "REQUEST")
    .map(({ record }, index) => {
      const link = new URL(record.acquisition.url);
      return index === 0 ? target : link.origin + link.pathname + "?fixture=" + (index === 1 ? "mock first value" : "mock-" + index);
    });
  assert.equal(historical.length, 5);
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "prospective-integration-TEST-C324-")));
  fs.chmodSync(root, 0o700);
  onTestFinished(() => { vi.restoreAllMocks(); fs.rmSync(root, { recursive: true }); });
  const ledger = path.join(root, "TEST-acquisition-ledger.jsonl"), journal = path.join(root, "TEST-integration-attempts.jsonl");
  fs.writeFileSync(ledger, ledgerPrefix, { flag: "wx", mode: 0o600 });
  fs.writeFileSync(journal, journalPrefix, { flag: "wx", mode: 0o600 });
  for (const suffix of [".max-location-private.json", ".alltrails-get-location-private.json", ".barkbox-location-private.json",
    ".microsoft-get-location-private.json"]) fs.writeFileSync(journal + suffix, fs.readFileSync(originalJournal + suffix), { mode: 0o600 });
  const receipt = journal + ".microsoft-fifth-redirect-private.json", dnsSeen = [], wire = [];
  const values = [...historical.slice(1), "https://login.microsoftonline.com/fixture-terminal-private?token=test-only-private"];
  let time = Date.parse("2026-11-21T08:39:00.000Z");
  function respond({ earlyLocation, earlyStatus } = {}) {
    vi.spyOn(dns.promises, "lookup").mockImplementation(async host => {
      const count = fs.readFileSync(ledger).subarray(ledgerPrefix.length).toString().trimEnd().split("\n").length;
      dnsSeen.push({ host, count });
      return [{ address: "8.8.8.8", family: 4 }];
    });
    vi.spyOn(https, "request").mockImplementation((url, options, callback) => {
      const i = wire.length, at = new URL(url), request = new EventEmitter();
      wire.push({ host: at.hostname, hasAuth: Boolean(options.headers?.authorization),
        firstQueryEncoded: at.search.includes("mock%20first%20value"), method: options.method });
      const status = i === 1 && earlyStatus ? earlyStatus : 302;
      const location = i === 1 && earlyLocation !== undefined ? earlyLocation : values[i];
      request.end = () => queueMicrotask(() => callback({ statusCode: status,
        headers: location !== null ? { location } : {}, destroy() {} }));
      return request;
    });
  }
  return { diagnostic, records, ledger, journal, receipt, ledgerPrefix, journalPrefix, dnsSeen, wire, values, respond,
    input: { root, records, initialUrl: target, clock: () => time, wait: async ms => { time += ms; } } };
}

test.skipIf(!proof)("C324 refuses predecessor, ceiling, consumer and approval drift", () => {
  const f = fixture(), record = validateC324FifthRedirectDiagnostic(f.diagnostic);
  assert.equal(validateProspectiveWindowRecords(f.records).length, 15);
  assert.throws(() => validateProspectiveWindowRecords([...f.records.slice(0, 13), record]), /after C323 required/);
  assert.throws(() => validateC324FifthRedirectDiagnostic({ ...record, globalCeiling: 1746 }));
  assert.throws(() => validateC324FifthRedirectDiagnostic({ ...record, expiresAt: "2026-11-21T09:38:00.001Z" }));
  const content = Buffer.from("fixed TEST consumer");
  const adoption = { recordSha256: hashCatalogValueSync(record), approvalReceiptSha256: record.approvalReceiptSha256,
    diagnosticPolicySha256: C324_DIAGNOSTIC_POLICY_SHA256, consumerSha256: sha(content) };
  assert.equal(validateC324DiagnosticAdoption(adoption, record, content).metadataMatches, true);
  assert.throws(() => validateC324DiagnosticAdoption(adoption, record, Buffer.from("drift")), /binding changed/);
  assert.throws(() => validateC324DiagnosticAdoption({ ...adoption, approvalReceiptSha256: "b".repeat(64) },
    record, content), /binding changed/);
});

test.skipIf(!proof)("C324 follows four exact synthetic redirects and stores a private fifth receipt without dispatching six", async () => {
  const f = fixture();
  f.respond();
  const permit = await createProspectiveC324FifthRedirectCaptureUnder(f.input), out = await permit.run();
  assert.equal(out.actualSourceAuthority, false);
  assert.equal(out.startsAdmitted, 5);
  assert.equal(out.redirectCount, 4);
  assert.equal(out.stopScope, "WINDOW");
  assert.equal(out.diagnostic.followed, false);
  assert.equal(out.diagnostic.reason, "QUERY_REDACTED_NO_FOLLOW");
  assert(!JSON.stringify(out.diagnostic).includes("test-only-private"));
  assert.equal(f.wire.length, 5);
  assert(f.wire.every(entry => entry.method === "GET" && !entry.hasAuth));
  assert(f.wire[1].firstQueryEncoded);
  assert.deepEqual(f.dnsSeen.map(hit => hit.count), [1, 2, 3, 4, 5]);
  assert(fs.readFileSync(f.ledger).subarray(0, f.ledgerPrefix.length).equals(f.ledgerPrefix));
  assert(fs.readFileSync(f.journal).subarray(0, f.journalPrefix.length).equals(f.journalPrefix));
  const tail = fs.readFileSync(f.journal).subarray(f.journalPrefix.length).toString().trimEnd().split("\n").map(JSON.parse);
  assert.deepEqual(tail.slice(-2).map(row => row.type), ["STOP", "DIAGNOSTIC_RESPONSE"]);
  assert.equal(tail.at(-1).ordinal, 5);
  assert.equal(tail.at(-1).nextUrl, null);
  assert.equal(fs.statSync(f.receipt).mode & 0o777, 0o600);
  assert.equal(sha(fs.readFileSync(f.receipt)), tail.at(-1).receiptSha256);
  await assert.rejects(permit.run(), /one invocation/);
  await assert.rejects((await createProspectiveC324FifthRedirectCaptureUnder(f.input)).run(), /whole window stopped/);
  assert.equal(f.wire.length, 5);
});

test.skipIf(!proof).each([
  ["earlier unsafe host", { earlyLocation: "https://forbidden.example/path?query=private fixture" }, "LOCATION_CONTROLS_OR_SPACE"],
  ["earlier provider 429", { earlyStatus: 429, earlyLocation: null }, "MISSING_LOCATION"],
])("C324 retains the terminal result for %s and dispatches nothing further", async (_label, response, reason) => {
  const f = fixture();
  f.respond(response);
  const out = await (await createProspectiveC324FifthRedirectCaptureUnder(f.input)).run();
  assert.equal(out.startsAdmitted, 2);
  assert.equal(out.stopScope, "WINDOW");
  assert.equal(out.diagnostic.reason, reason);
  assert.equal(f.wire.length, 2);
  assert.equal(fs.statSync(f.receipt).mode & 0o777, 0o600);
  assert.equal(sha(fs.readFileSync(f.receipt)), out.diagnostic.receiptSha256);
});

test.skipIf(!proof)("C324 refuses a changed C323 journal before the first new DNS and START", async () => {
  const f = fixture();
  const corrupted = Buffer.from(f.journalPrefix);
  corrupted[corrupted.length - 2] ^= 1;
  fs.writeFileSync(f.journal, corrupted);
  f.respond();
  await assert.rejects(createProspectiveC324FifthRedirectCaptureUnder(f.input), /exact C323 durable STOP prefix/);
  assert.equal(f.wire.length, 0);
  assert.equal(f.dnsSeen.length, 0);
  assert(fs.readFileSync(f.ledger).equals(f.ledgerPrefix));
});
