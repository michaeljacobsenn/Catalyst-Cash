import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { createHash } from "node:crypto";
import dns from "node:dns";
import fs from "node:fs";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import { onTestFinished, test, vi } from "vitest";
import { createProspectiveIntegrationCaptureUnder } from "./acquisition-grant-ledger.mjs";
import { inspectC265FinitePilotAccounting, inspectC265ScopedRenewalSettlement } from "./acquisition-prospective-integration.mjs";
import { validateProspectiveWindowRecords } from "./acquisition-prospective-window.mjs";
import { refreshRecordedCancellationObservations, refreshTestCancellationObservations } from "./prospective-cancellation-refresh.mjs";
import { A6_C265_FINITE_SOURCE, A6_C265_RENEWED_FINITE_PILOT_DECISION, a6C265RenewedFiniteCapacity,
  a6FinitePilotProgrammeWindows } from "../shared/a6FreshnessCapacity.js";
import { prospectiveWindowPolicySha256 } from "./acquisition-prospective-transport-policy.mjs";
import { finitePilotWindowsForTest } from "./test-helpers/finite-pilot-window-fixture.mjs";
import { hashCatalogValueSync } from "../shared/catalogValueHash.js";
import { C322_CONSUMED_DIAGNOSTIC, C323_SOURCE_CAPACITY, C323_SOURCE_DECISION, C323_SOURCE_SCHEMA,
  c323SourceTransport, normalizeC323FirstMicrosoftQuerySpace, validateC323SourceSuccessor,
} from "./acquisition-c323-source-successor-policy.mjs";

const privateEvidence = process.env.CATALYST_C323_PRIVATE_FIXTURE;
const target = "https://account.microsoft.com/services";
const hash = bytes => createHash("sha256").update(bytes).digest("hex");

test("empty recorded registries HOLD prior to any production source read or dispatch", async () => {
  await assert.rejects(refreshRecordedCancellationObservations(), { code: "ACQUISITION_REFRESH_HELD" });
});

test("query-space exception remains unavailable for non-C323 and off-scope fields", () => {
  const active = { window: { schemaVersion: C323_SOURCE_SCHEMA }, phase: "integration", initialUrl: target,
    method: "GET", ordinal: 1, status: 302, location: "https://login.microsoftonline.com/wrong/path?value=a b" };
  for (const overrides of [{}, { ordinal: 2 }, { status: 307 }, { initialUrl: "https://example.com/" },
    { window: { schemaVersion: 16 } }, { phase: "registrationPayPal" }, { method: "HEAD" },
    { location: "https://login.microsoftonline.com@evil.test/path?value=a b" },
    { location: "https://login.microsoftonline.com/p ath?value=a b" },
    { location: "https://login.microsoftonline.com/path?value=a\tb" },
    { location: "https://login.microsoftonline.com/path?value=a b#fragment" },
    { location: "https://login.microsoftonline.com/path?value=a b%xx" },
    { location: "https://login.microsoftonline.com/path?value=a b\\" },
  ]) assert.equal(normalizeC323FirstMicrosoftQuerySpace({ ...active, ...overrides }), null);
});

function fixture() {
  const previous = JSON.parse(fs.readFileSync(path.join(privateEvidence, "C322-EXACT-POPULATED-SOURCE-ADOPTION.json")));
  const c321 = previous.records[11], c322 = previous.records[12];
  const { diagnosticPolicySha256: _diagnosticHash, ...shape } = c322;
  const record = { ...shape, schemaVersion: C323_SOURCE_SCHEMA,
    windowId: "approved-prospective-freshness-window-C323-TEST",
    approvalDecision: C323_SOURCE_DECISION, approvalReference: "TEST only, no execution or human approval.",
    approvalReceiptSha256: "a".repeat(64),
    approvedAt: "2026-11-21T01:10:00.000Z", effectiveFrom: "2026-11-21T01:10:00.000Z", expiresAt: "2026-11-21T05:10:00.000Z",
    baselineStarts: 1373, baselineLines: 1373, baselineSha256: C322_CONSUMED_DIAGNOSTIC.ledgerSha256,
    operatingCeilingBefore: 1431, operatingCeiling: 1663, globalCeiling: 1746,
    phaseMaxima: { ...shape.phaseMaxima, integration: 234 }, capacityPolicySha256: hashCatalogValueSync(C323_SOURCE_CAPACITY),
    refreshPredecessor: { windowId: c322.windowId, recordSha256: C322_CONSUMED_DIAGNOSTIC.recordSha256,
      journalPrefixBytes: C322_CONSUMED_DIAGNOSTIC.journalBytes, journalPrefixSha256: C322_CONSUMED_DIAGNOSTIC.journalSha256 },
    partialPlan: { requiredThrough: c321.renewalPlan.requiredThrough, targets: c321.renewalPlan.targets.slice(2) },
  };
  record.transportPolicySha256 = hashCatalogValueSync(c323SourceTransport(record));
  const records = [...previous.records, record];
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "prospective-integration-TEST-C323-")));
  fs.chmodSync(root, 0o700);
  onTestFinished(() => {
    vi.restoreAllMocks();
    fs.rmSync(root, { recursive: true, force: true });
  });
  const source = c322.ledgerPath, liveJournal = source + ".prospective-integration-attempts.jsonl";
  const ledger = path.join(root, "TEST-acquisition-ledger.jsonl"), journal = path.join(root, "TEST-integration-attempts.jsonl");
  const ledgerPrefix = fs.readFileSync(source).subarray(0, C322_CONSUMED_DIAGNOSTIC.ledgerBytes);
  const journalPrefix = fs.readFileSync(liveJournal).subarray(0, C322_CONSUMED_DIAGNOSTIC.journalBytes);
  assert.equal(hash(ledgerPrefix), C322_CONSUMED_DIAGNOSTIC.ledgerSha256);
  assert.equal(hash(journalPrefix), C322_CONSUMED_DIAGNOSTIC.journalSha256);
  fs.writeFileSync(ledger, ledgerPrefix, { flag: "wx", mode: 0o600 });
  fs.writeFileSync(journal, journalPrefix, { flag: "wx", mode: 0o600 });
  for (const suffix of [".max-location-private.json", ".alltrails-get-location-private.json",
    ".barkbox-location-private.json", ".microsoft-get-location-private.json"]) {
    fs.writeFileSync(journal + suffix, fs.readFileSync(liveJournal + suffix), { flag: "wx", mode: 0o600 });
  }
  for (const [name, input] of [["TEST-catalog.json", "public/data/catalog.json"],
    ["TEST-surface-contract.json", "catalog/surface-contract.json"],
    ["TEST-cancellation-observations.json", "catalog/evidence/cancellation-link-observations.json"]]) {
    fs.writeFileSync(path.join(root, name), fs.readFileSync(input), { flag: "wx", mode: 0o600 });
  }
  const receipt = JSON.parse(fs.readFileSync(journal + ".microsoft-get-location-private.json"));
  const actualRaw = Buffer.from(receipt.rawLocationBase64, "base64").toString("ascii");
  const route = new URL(actualRaw.replaceAll(" ", "%20"));
  const synthetic = route.origin + route.pathname + "?fixture=pure local mock&proof=code";
  let now = Date.parse("2026-11-21T01:11:00.000Z");
  const calls = [], lookups = [];
  const capture = (location = synthetic) => {
    vi.spyOn(dns.promises, "lookup").mockImplementation(async host => {
      lookups.push(host);
      return [{ address: "8.8.8.8", family: 4 }];
    });
    vi.spyOn(https, "request").mockImplementation((url, options, callback) => {
      const first = calls.length === 0;
      const request = new EventEmitter();
      calls.push({ host: new URL(url).hostname, method: options.method, authorized: Boolean(options.headers?.authorization),
        encodedTestQuery: new URL(url).search.includes("pure%20local%20mock") });
      request.end = () => queueMicrotask(() => callback({
        statusCode: first ? 302 : 200, headers: first ? { location } : {}, destroy() {},
      }));
      return request;
    });
  };
  return { root, ledger, journal, records, record, calls, lookups, capture, synthetic, ledgerPrefix, journalPrefix,
    artifact: path.join(root, "TEST-cancellation-observations.json"), clock: () => now, wait: async ms => { now += ms; } };
}

test.skipIf(!privateEvidence)("exact C323 owns the unchanged 135 target suffix and narrower query-value exception", () => {
  const { records, record, synthetic } = fixture();
  assert.equal(validateProspectiveWindowRecords(records).length, 14);
  const fixed = validateC323SourceSuccessor(record);
  const scope = { window: fixed, phase: "integration", initialUrl: target, method: "GET", ordinal: 1, status: 302 };
  assert(normalizeC323FirstMicrosoftQuerySpace({ ...scope, location: synthetic }) === synthetic.replaceAll(" ", "%20"));
  for (const location of [
    synthetic.replace("fixture=", "fix ture="), synthetic.replace("pure local mock", " pure local mock"),
    synthetic.replace("pure local mock", "pure local mock "), synthetic.replace("proof=code", "bare space"),
    synthetic.replace("login.microsoftonline.com", "login.microsoftonline.com:444"),
  ]) assert.equal(normalizeC323FirstMicrosoftQuerySpace({ ...scope, location }), null);
  assert.equal(normalizeC323FirstMicrosoftQuerySpace({ ...scope, ordinal: 2, location: synthetic }), null);
  assert.throws(() => validateC323SourceSuccessor({ ...record, baselineStarts: 1372 }));
  assert.throws(() => validateC323SourceSuccessor({ ...record, globalCeiling: 1744 }));
  const altered = structuredClone(record);
  altered.partialPlan.targets[0].allowedRedirectHosts.push("extra.example.com");
  assert.throws(() => validateC323SourceSuccessor(altered));
  assert.throws(() => validateProspectiveWindowRecords([...records.slice(0, 12), record]));
});

test.skipIf(!privateEvidence)("non-Microsoft cannot START first and incomplete history cannot replace the catalog", async () => {
  const f = fixture();
  assert.throws(() => inspectC265ScopedRenewalSettlement(f.records, f.ledgerPrefix, f.journal), /not completely/);
  f.capture();
  const permit = await createProspectiveIntegrationCaptureUnder({ root: f.root, records: f.records,
    initialUrl: f.record.partialPlan.targets[1].initialUrl, clock: f.clock, wait: f.wait });
  await assert.rejects(permit.run(), /Microsoft terminal settlement first/);
  assert.equal(f.calls.length, 0);
  assert(fs.readFileSync(f.ledger).equals(f.ledgerPrefix));
});

test.skipIf(!privateEvidence)("an unsafe first Microsoft Location charges one START and stops before all other targets", async () => {
  const f = fixture(), original = fs.readFileSync(f.artifact);
  f.capture(f.synthetic.replace("pure local mock", "pure\tlocal mock"));
  await assert.rejects(refreshTestCancellationObservations({ root: f.root, records: f.records, clock: f.clock, wait: f.wait }),
    /stopped or response provenance/);
  assert.equal(f.calls.length, 1);
  assert.deepEqual(f.lookups, ["account.microsoft.com"]);
  assert(fs.readFileSync(f.artifact).equals(original));
  const appended = fs.readFileSync(f.ledger).subarray(f.ledgerPrefix.length).toString().trimEnd().split("\n");
  assert.equal(appended.length, 1);
  assert(fs.readFileSync(f.journal).subarray(f.journalPrefix.length).toString().includes('"type":"STOP"'));
});

test.skipIf(!privateEvidence)("exact mock settles 135 and retains both original clocks in the strict 137 union", async () => {
  const f = fixture();
  f.capture();
  const result = await refreshTestCancellationObservations({ root: f.root, records: f.records, clock: f.clock, wait: f.wait });
  assert.equal(result.acquisitionMode, "TEST_ONLY");
  assert.equal(result.proof.targetCount, 137);
  assert.equal(result.proof.retainedCount, 2);
  assert.equal(result.proof.refreshedCount, 135);
  assert.equal(result.proof.sourceStarts, 136);
  assert.equal(f.calls.length, 136);
  assert.deepEqual(f.calls.slice(0, 2), [
    { host: "account.microsoft.com", method: "GET", authorized: false, encodedTestQuery: false },
    { host: "login.microsoftonline.com", method: "GET", authorized: false, encodedTestQuery: true },
  ]);
  const updated = JSON.parse(fs.readFileSync(f.artifact)).observations;
  assert.equal(updated.find(row => row.url === "https://account.adobe.com/plans").observedAt, "2026-11-20T20:16:56.954Z");
  assert.equal(updated.find(row => row.url === "https://account.grammarly.com/subscription").observedAt, "2026-11-20T20:17:13.797Z");
  assert.equal(updated.find(row => row.url === target).redirectHosts.at(-1), "login.microsoftonline.com");
  assert(!updated.find(row => row.url === target).finalUrl.includes("?"));
  const basis = result.proof.sourceBasis, capacity = a6C265RenewedFiniteCapacity(basis);
  assert.equal(basis.maximumSourceStarts, 240);
  assert.equal(basis.journalRequests, A6_C265_FINITE_SOURCE.journalRequests + 6 + 136);
  assert.equal(capacity.operatingCeiling, 1663);
  assert.equal(capacity.globalCeiling, 1746);
  assert.throws(() => a6C265RenewedFiniteCapacity({ ...basis, diagnosticRecordSha256: "f".repeat(64) }));
  const baseline = { baselineStarts: basis.starts, baselineLines: basis.starts, baselineSha256: basis.ledgerSha256 };
  const firstDay = Date.parse("2026-11-24T05:00:00.000Z");
  const dates = Array.from({ length: 8 }, (_, index) => new Date(firstDay + index * 86_400_000).toISOString());
  const firstWindow = { ...finitePilotWindowsForTest({ ...baseline, starts: dates })[0], ...baseline, schemaVersion: 15,
    approvalDecision: A6_C265_RENEWED_FINITE_PILOT_DECISION, sourceBasis: basis, sourceRecordSha256: basis.recordSha256,
    capacityPolicySha256: hashCatalogValueSync(capacity), operatingCeilingBefore: capacity.operatingCeiling,
    operatingCeiling: basis.starts + 56, globalCeiling: capacity.globalCeiling };
  firstWindow.transportPolicySha256 = prospectiveWindowPolicySha256(firstWindow);
  const programme = [...f.records, ...a6FinitePilotProgrammeWindows(firstWindow)];
  const accounting = inspectC265FinitePilotAccounting(programme, fs.readFileSync(f.ledger), f.journal);
  assert.equal(accounting.sourceStarts, 1509);
  assert.equal(accounting.sourceRequests, basis.journalRequests);
  assert.equal(accounting.programmeStarts, 0);
  assert(!accounting.pending && !accounting.stopped && accounting.unsettledClaims === 0);
  assert(fs.readFileSync(f.ledger).subarray(0, f.ledgerPrefix.length).equals(f.ledgerPrefix));
  assert(fs.readFileSync(f.journal).subarray(0, f.journalPrefix.length).equals(f.journalPrefix));
}, 240000);
