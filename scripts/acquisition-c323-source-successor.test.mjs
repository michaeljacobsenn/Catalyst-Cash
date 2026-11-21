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
import { prospectiveWindowPolicySha256, validateProspectiveWindowTransportHop } from "./acquisition-prospective-transport-policy.mjs";
import { finitePilotWindowsForTest } from "./test-helpers/finite-pilot-window-fixture.mjs";
import { hashCatalogValueSync } from "../shared/catalogValueHash.js";
import { C322_CONSUMED_DIAGNOSTIC, C323_SOURCE_CAPACITY, C323_SOURCE_DECISION, C323_SOURCE_SCHEMA,
  C324_CONSUMED_DIAGNOSTIC, C325_SOURCE_DECISION, C325_SOURCE_SCHEMA, partialSourceCapacity,
  partialSourceTransport, normalizeC323FirstMicrosoftQuerySpace, normalizeC325FifthMicrosoftQuerySpace,
  validateC323SourceSuccessor, validatePartialSourceSuccessor,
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

function fixture(latest = false) {
  const previous = JSON.parse(fs.readFileSync(path.join(privateEvidence,
    latest ? "C324-EXACT-POPULATED-SOURCE-ADOPTION.json" : "C322-EXACT-POPULATED-SOURCE-ADOPTION.json")));
  const c321 = previous.records[11], prior = latest ? C324_CONSUMED_DIAGNOSTIC : C322_CONSUMED_DIAGNOSTIC;
  const { diagnosticPolicySha256: _diagnosticHash, ...shape } = previous.records.at(-1);
  const schemaVersion = latest ? C325_SOURCE_SCHEMA : C323_SOURCE_SCHEMA;
  const from = latest ? "2026-11-21T17:14:00.000Z" : "2026-11-21T01:10:00.000Z";
  const until = latest ? "2026-11-21T21:14:00.000Z" : "2026-11-21T05:10:00.000Z";
  const cap = latest ? partialSourceCapacity({ schemaVersion }) : C323_SOURCE_CAPACITY;
  const record = { ...shape, schemaVersion,
    windowId: `approved-prospective-freshness-window-${latest ? "C325" : "C323"}-TEST`,
    approvalDecision: latest ? C325_SOURCE_DECISION : C323_SOURCE_DECISION, approvalReference: "TEST only, no execution or human approval.",
    approvalReceiptSha256: "a".repeat(64),
    approvedAt: from, effectiveFrom: from, expiresAt: until,
    baselineStarts: prior.starts, baselineLines: prior.starts, baselineSha256: prior.ledgerSha256,
    operatingCeilingBefore: 1431, operatingCeiling: cap.operatingCeiling, globalCeiling: cap.globalCeiling,
    phaseMaxima: { ...shape.phaseMaxima, integration: cap.integrationMaximum }, capacityPolicySha256: hashCatalogValueSync(cap),
    refreshPredecessor: { windowId: prior.windowId, recordSha256: prior.recordSha256,
      journalPrefixBytes: prior.journalBytes, journalPrefixSha256: prior.journalSha256 },
    partialPlan: { requiredThrough: c321.renewalPlan.requiredThrough, targets: c321.renewalPlan.targets.slice(2) },
  };
  record.transportPolicySha256 = hashCatalogValueSync(partialSourceTransport(record));
  const records = [...previous.records, record];
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "prospective-integration-TEST-C323-")));
  fs.chmodSync(root, 0o700);
  onTestFinished(() => {
    vi.restoreAllMocks();
    fs.rmSync(root, { recursive: true, force: true });
  });
  const source = shape.ledgerPath, liveJournal = source + ".prospective-integration-attempts.jsonl";
  const ledger = path.join(root, "TEST-acquisition-ledger.jsonl"), journal = path.join(root, "TEST-integration-attempts.jsonl");
  const ledgerPrefix = fs.readFileSync(source).subarray(0, prior.ledgerBytes);
  const journalPrefix = fs.readFileSync(liveJournal).subarray(0, prior.journalBytes);
  assert.equal(hash(ledgerPrefix), prior.ledgerSha256);
  assert.equal(hash(journalPrefix), prior.journalSha256);
  fs.writeFileSync(ledger, ledgerPrefix, { flag: "wx", mode: 0o600 });
  fs.writeFileSync(journal, journalPrefix, { flag: "wx", mode: 0o600 });
  for (const suffix of [".max-location-private.json", ".alltrails-get-location-private.json",
    ".barkbox-location-private.json", ".microsoft-get-location-private.json",
    ...(latest ? [".microsoft-fifth-redirect-private.json"] : [])]) {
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
  const laterHops = latest ? journalPrefix.toString("utf8").trimEnd().split("\n").map(JSON.parse)
    .filter(event => event.windowId === prior.windowId && event.type === "REQUEST")
    .slice(2).map(event => {
      const previousHop = new URL(event.record.acquisition.url);
      return previousHop.origin + previousHop.pathname + "?fixture=c325";
    }) : [];
  const fifthReceipt = latest ? JSON.parse(fs.readFileSync(journal + ".microsoft-fifth-redirect-private.json")) : null;
  const sixth = fifthReceipt ? new URL(Buffer.from(fifthReceipt.rawLocationBase64, "base64").toString("ascii").replaceAll(" ", "%20")) : null;
  const sixthLocation = sixth ? sixth.origin + sixth.pathname + "?fixture=fifth query value" : null;
  let now = Date.parse(from) + 60_000;
  const calls = [], lookups = [];
  const capture = (location = synthetic, fifth = sixthLocation, finalStatus = 200) => {
    vi.spyOn(dns.promises, "lookup").mockImplementation(async host => {
      lookups.push(host);
      return [{ address: "8.8.8.8", family: 4 }];
    });
    vi.spyOn(https, "request").mockImplementation((url, options, callback) => {
      const index = calls.length, responseLocations = latest ? [location, ...laterHops, fifth] : [location];
      const redirects = index < responseLocations.length;
      const request = new EventEmitter();
      calls.push({ host: new URL(url).hostname, method: options.method, authorized: Boolean(options.headers?.authorization),
        encodedTestQuery: new URL(url).search.includes("pure%20local%20mock"),
        ...(latest ? { fifthEncoded: new URL(url).search.includes("fifth%20query%20value") } : {}) });
      request.end = () => queueMicrotask(() => callback({
        statusCode: redirects ? 302 : index === responseLocations.length ? finalStatus : 200,
        headers: redirects ? { location: responseLocations[index] } : {}, destroy() {},
      }));
      return request;
    });
  };
  return { root, ledger, journal, records, record, calls, lookups, capture, synthetic, laterHops, sixthLocation, ledgerPrefix, journalPrefix,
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

test.skipIf(!privateEvidence).each([{ name: "C323", latest: false, microsoft: 2, baseline: 1373, cap: 240, operating: 1663, overall: 1746 },
  { name: "C325", latest: true, microsoft: 6, baseline: 1383, cap: 250, operating: 1673, overall: 1756 }])(
  "$name exact mock settles 135 and retains both original clocks in the strict 137 union", async spec => {
  const f = fixture(spec.latest);
  f.capture();
  const result = await refreshTestCancellationObservations({ root: f.root, records: f.records, clock: f.clock, wait: f.wait });
  assert.equal(result.acquisitionMode, "TEST_ONLY");
  assert.equal(result.proof.targetCount, 137);
  assert.equal(result.proof.retainedCount, 2);
  assert.equal(result.proof.refreshedCount, 135);
  const sourceStarts = 134 + spec.microsoft;
  assert.equal(result.proof.sourceStarts, sourceStarts);
  assert.equal(f.calls.length, sourceStarts);
  assert.deepEqual(f.calls.slice(0, 2).map(({ host, method, authorized, encodedTestQuery }) =>
    ({ host, method, authorized, encodedTestQuery })), [
      { host: "account.microsoft.com", method: "GET", authorized: false, encodedTestQuery: false },
      { host: "login.microsoftonline.com", method: "GET", authorized: false, encodedTestQuery: true },
    ]);
  if (spec.latest) {
    assert.equal(f.calls[5].fifthEncoded, true);
    assert.equal(f.calls[5].authorized, false);
  }
  const updated = JSON.parse(fs.readFileSync(f.artifact)).observations;
  assert.equal(updated.find(row => row.url === "https://account.adobe.com/plans").observedAt, "2026-11-20T20:16:56.954Z");
  assert.equal(updated.find(row => row.url === "https://account.grammarly.com/subscription").observedAt, "2026-11-20T20:17:13.797Z");
  assert.equal(updated.find(row => row.url === target).redirectHosts.at(-1), "login.microsoftonline.com");
  assert(!updated.find(row => row.url === target).finalUrl.includes("?"));
  const basis = result.proof.sourceBasis, capacity = a6C265RenewedFiniteCapacity(basis);
  assert.equal(basis.maximumSourceStarts, spec.cap);
  assert.equal(basis.journalRequests, A6_C265_FINITE_SOURCE.journalRequests + spec.baseline - A6_C265_FINITE_SOURCE.starts + sourceStarts);
  assert.equal(capacity.operatingCeiling, spec.operating);
  assert.equal(capacity.globalCeiling, spec.overall);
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
  assert.equal(accounting.sourceStarts, spec.baseline + sourceStarts);
  assert.equal(accounting.sourceRequests, basis.journalRequests);
  assert.equal(accounting.programmeStarts, 0);
  assert(!accounting.pending && !accounting.stopped && accounting.unsettledClaims === 0);
  assert(fs.readFileSync(f.ledger).subarray(0, f.ledgerPrefix.length).equals(f.ledgerPrefix));
  assert(fs.readFileSync(f.journal).subarray(0, f.journalPrefix.length).equals(f.journalPrefix));
}, 240000);

test.skipIf(!privateEvidence)("C325 fifth encoding is bound to exact predecessor and destination", () => {
  const f = fixture(true), fixed = validatePartialSourceSuccessor(f.record);
  assert.equal(validateProspectiveWindowRecords(f.records).length, 16);
  assert.throws(() => validateProspectiveWindowRecords([...f.records.slice(0, 14), f.record]));
  assert.throws(() => validatePartialSourceSuccessor({ ...f.record, operatingCeiling: 1672 }));
  const scope = { window: fixed, phase: "integration", initialUrl: target, method: "GET",
    ordinal: 5, url: f.laterHops.at(-1), status: 302, location: f.sixthLocation };
  const encoded = normalizeC325FifthMicrosoftQuerySpace(scope);
  assert(encoded !== null && encoded.endsWith("?fixture=fifth%20query%20value"));
  const hop = { phase: "integration", initialUrl: target, url: encoded, method: "GET", ordinal: 6 };
  assert.equal(validateProspectiveWindowTransportHop(fixed, hop).maximumStarts, 6);
  assert.throws(() => validateProspectiveWindowTransportHop(fixed, { ...hop, ordinal: 7 }));
  for (const fault of [{ ordinal: 1 }, { window: { schemaVersion: C323_SOURCE_SCHEMA } },
    { initialUrl: "https://example.com/" }, { phase: "anchor" }, { status: 307 }, { url: "https://example.com/" },
    { location: f.sixthLocation.replace("fixture", "fix ture") }, { location: f.sixthLocation.replace("query value", "query\tvalue") },
    { location: f.sixthLocation.replace("login.microsoftonline.com", "login.microsoftonline.com:444") },
    { location: f.sixthLocation.replace("fifth query value", " fifth query value") }, { location: f.sixthLocation + "#fragment" }])
    assert.equal(normalizeC325FifthMicrosoftQuerySpace({ ...scope, ...fault }), null);
});

test.skipIf(!privateEvidence).each([302, 429])("C325 refuses an unsafe fifth or terminal 429 (%i) before any other target", async status => {
  const f = fixture(true), original = fs.readFileSync(f.artifact);
  f.capture(f.synthetic, status === 302 ? f.sixthLocation.replace("query value", "query\tvalue") : f.sixthLocation, status);
  await assert.rejects(refreshTestCancellationObservations({ root: f.root, records: f.records, clock: f.clock, wait: f.wait }),
    /stopped or response provenance/);
  assert.equal(f.calls.length, status === 302 ? 5 : 6);
  assert(fs.readFileSync(f.artifact).equals(original));
  assert(fs.readFileSync(f.journal).subarray(f.journalPrefix.length).toString().includes('"type":"STOP"'));
});
