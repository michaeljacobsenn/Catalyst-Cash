import { a6PilotScopeCampaign } from "../shared/a6PilotScopes.js";
import { gunzipSync } from "node:zlib";
import { refreshTestCancellationObservations, requireRecordedCompletionOperatorContext, verifySettledCancellationUnion } from "./prospective-cancellation-refresh.mjs";
import { validateObservationArtifact, groupCancellationLinks, classifyHttpStatus, redactCancellationObservationUrl } from "./catalog-cancellation-link-audit.mjs";
import * as auditModule from "./catalog-cancellation-link-audit.mjs";
import { A6_C249_SOURCE_DECISION, A6_C249_PILOT_DECISION, A6_C249_CAPACITY, A6_C249_CAPACITY_SHA256,
  validateA6RefreshSourceWindow, validateA6RefreshPilotWindow } from "../shared/a6FreshnessCapacity.js";
import { C249_TRANSPORT_POLICY, C249_TRANSPORT_POLICY_SHA256 } from "./acquisition-prospective-transport-policy.mjs";
import { A6_C237_SOURCE_DECISION, A6_C237_CAPACITY_SHA256, A6_C237_CAPACITY,
  A6_C237_PILOT_DECISION, a6FinitePilotProgrammeWindows } from "../shared/a6FreshnessCapacity.js";
import { C237_TRANSPORT_POLICY, C237_TRANSPORT_POLICY_SHA256, validateProspectiveWindowTransportHop } from "./acquisition-prospective-transport-policy.mjs";
import { finitePilotWindowsForTest } from "./test-helpers/finite-pilot-window-fixture.mjs";
import { validateProspectiveWindowRecords, inspectProspectiveWindowStartHistory } from "./acquisition-prospective-window.mjs";
import * as ledgerModule from "./acquisition-grant-ledger.mjs";
import { validateIntegrationAdoptionMetadata } from "./acquisition-prospective-integration.mjs";
import { validateAllTrailsDiagnosticAdoption } from "./acquisition-prospective-integration.mjs";
import { ALLTRAILS_DIAGNOSTIC_POLICY, ALLTRAILS_DIAGNOSTIC_POLICY_SHA256,
  ALLTRAILS_DIAGNOSTIC_DECISION } from "./acquisition-alltrails-diagnostic-policy.mjs";
import { BARKBOX_DIAGNOSTIC_DECISION, BARKBOX_DIAGNOSTIC_POLICY, BARKBOX_DIAGNOSTIC_POLICY_SHA256,
  BARKBOX_DIAGNOSTIC_SCHEMA } from "./acquisition-barkbox-diagnostic-policy.mjs";
import { C260_COMPLETION_CAPACITY, C260_COMPLETION_CAPACITY_SHA256, C260_COMPLETION_DECISION,
  C260_COMPLETION_SCHEMA, C260_WIX_URL, C261_COMPLETION_CAPACITY, C261_COMPLETION_CAPACITY_SHA256, C261_COMPLETION_DECISION,
  C261_COMPLETION_SCHEMA, C263_COMPLETION_CAPACITY, C263_COMPLETION_CAPACITY_SHA256, C263_COMPLETION_DECISION,
  C263_COMPLETION_SCHEMA, C263_SETTLED_429_URL, C263_EXCLUDED_429_HOSTS, C265_COMPLETION_SCHEMA,
  C265_COMPLETION_CAPACITY, C265_COMPLETION_CAPACITY_SHA256, C265_COMPLETION_DECISION, C265_YMCA_URL } from "./acquisition-cancellation-completion-policy.mjs";
import { C260_TRANSPORT_POLICY, C260_TRANSPORT_POLICY_SHA256, C261_TRANSPORT_POLICY, C261_TRANSPORT_POLICY_SHA256,
  C263_TRANSPORT_POLICY, C263_TRANSPORT_POLICY_SHA256, C265_TRANSPORT_POLICY, C265_TRANSPORT_POLICY_SHA256, prospectiveWindowPolicySha256 } from "./acquisition-prospective-transport-policy.mjs";
import { validateCompletionAdoptionMetadata } from "./acquisition-prospective-integration.mjs";
import { validateA6PilotAllocation } from "../shared/a6PilotAllocation.js";
import { A6_INTEGRATION_SUCCESSOR_DECISION, A6_INTEGRATION_SUCCESSOR_STOP_RULE_SHA256,
  A6_INTEGRATION_SETTLED_TARGETS, A6_MAX_DIAGNOSTIC_DECISION, A6_MAX_DIAGNOSTIC_POLICY,
  A6_MAX_DIAGNOSTIC_POLICY_SHA256 } from "../shared/a6FreshnessCapacity.js";
import crypto from "node:crypto";
import dns from "node:dns";
import fs from "node:fs";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createProspectiveIntegrationCaptureUnder, createProspectiveMaxDiagnosticCaptureUnder,
  createProspectiveAllTrailsDiagnosticCaptureUnder, readAcquisitionLedger } from "./acquisition-grant-ledger.mjs";
import { validateProspectiveWindowLedger } from "./acquisition-prospective-window.mjs";
import { PROSPECTIVE_TRANSPORT_POLICY_SHA256, PROSPECTIVE_TRANSPORT_POLICY } from "./acquisition-prospective-transport-policy.mjs";
import { A6_FRESHNESS_CAPACITY, A6_PROSPECTIVE_WINDOW_DESIGN, A6_PROSPECTIVE_WINDOW_RECORD_TYPE,
  A6_PROSPECTIVE_WINDOW_DECISION } from "../shared/a6FreshnessCapacity.js";
const baseline = fs.readFileSync(new URL("./test-fixtures/approved-ledger-prefix-884.jsonl", import.meta.url));
const initialUrl = "https://account.uber.com/membership";
const anotherUrl = "https://accounts.intuit.com/";
const record = () => ({ schemaVersion: 1, type: A6_PROSPECTIVE_WINDOW_RECORD_TYPE,
  windowId: "approved-prospective-freshness-window-C96-TEST", approvalDecision: A6_PROSPECTIVE_WINDOW_DECISION,
  approvalReference: "TEST ONLY hypothetical source and operating decision, never a human approval.",
  approvalReceiptSha256: "a".repeat(64), transportPolicySha256: PROSPECTIVE_TRANSPORT_POLICY_SHA256,
  approvedAt: "2026-10-14T13:00:00.000Z", effectiveFrom: "2026-10-14T13:00:00.000Z", expiresAt: "2026-10-15T13:00:00.000Z",
  ledgerPath: A6_FRESHNESS_CAPACITY.ledgerPath, baselineLines: 884, baselineStarts: 884,
  baselineSha256: A6_PROSPECTIVE_WINDOW_DESIGN.baselineSha256, baselineProgrammeStarts: 0,
  sourceIntakeSha256: A6_PROSPECTIVE_WINDOW_DESIGN.sourceIntakeSha256,
  cancellationUrlSetSha256: A6_PROSPECTIVE_WINDOW_DESIGN.cancellationUrlSetSha256,
  operatingCeilingBefore: 913, operatingCeiling: 1133, globalCeiling: 1250, reservationStarts: 103,
  programmeStarts: 72, reserveStarts: 31, scope: A6_FRESHNESS_CAPACITY.scope,
  phaseMaxima: { ...A6_PROSPECTIVE_WINDOW_DESIGN.phaseMaxima, scopedGroups: [2, 2] } });
let root, ledger, journal, time, responses, seen;
beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "prospective-integration-TEST-")));
  fs.chmodSync(root, 0o700); ledger = path.join(root, "TEST-acquisition-ledger.jsonl");
  journal = path.join(root, "TEST-integration-attempts.jsonl");
  fs.writeFileSync(ledger, baseline, { mode: 0o600 });
  time = Date.parse("2026-10-14T14:00:00.000Z"); responses = [{ status: 200 }]; seen = [];
  vi.spyOn(dns.promises, "lookup").mockImplementation(async hostname => {
    seen.push({ kind: "DNS", host: hostname, starts: readAcquisitionLedger(ledger).starts });
    return [{ address: "8.8.8.8", family: 4 }];
  });
  vi.spyOn(https, "request").mockImplementation((url, options, callback) => {
    seen.push({ kind: "HTTPS", url, method: options.method, starts: readAcquisitionLedger(ledger).starts, options });
    const request = new EventEmitter();
    request.end = () => queueMicrotask(() => {
      const next = responses.shift() || { status: 200 };
      if (next.advanceMs) time += next.advanceMs;
      if (next.error) { request.emit("error", new Error("TEST connection failed")); return; }
      callback({ statusCode: next.status, headers: next.location !== undefined ? { location: next.location } : {}, destroy() { seen.push({ kind: "DESTROY", receiptExists: fs.existsSync(journal + ".max-location-private.json") }); } });
    });
    return request;
  });
});

// One in-memory synthetic prefix, generated through the existing original TEST issuers.
// Never reads, serializes or exports the real1123 ledger/journal or any live grant.
let allTrailsFixture;
async function allTrailsWindow() {
  if (!allTrailsFixture) {
    await sourceWindow(); let extra = 87;
    for (const target of C237_TRANSPORT_POLICY.targets.filter(row => row.phase === "integration")) {
      const isAllTrails = target.initialUrl === ALLTRAILS_DIAGNOSTIC_POLICY.initialUrl;
      const count = !isAllTrails && extra > 0 ? 2 : 1;
      if (count === 2) extra--;
      responses = Array.from({ length: count }, (_, index) => ({ status: index === count - 1 ? isAllTrails ? 404 : 200 : 302,
        location: target.initialUrl }));
      await (await newCapture(target.initialUrl)).run();
    }
    expect(readAcquisitionLedger(ledger).starts).toBe(1123);
    allTrailsFixture = { ledger: fs.readFileSync(ledger), journal: fs.readFileSync(journal),
      maxReceipt: fs.readFileSync(journal + ".max-location-private.json"), records: structuredClone(records), time: time + 5000 };
  } else {
    fs.writeFileSync(ledger, allTrailsFixture.ledger, { mode: 0o600 });
    fs.writeFileSync(journal, allTrailsFixture.journal, { mode: 0o600 });
    fs.writeFileSync(journal + ".max-location-private.json", allTrailsFixture.maxReceipt, { mode: 0o600 });
    records = structuredClone(allTrailsFixture.records);
  }
  time = allTrailsFixture.time;
  records.push({ ...records[3], schemaVersion: 7, windowId: "approved-prospective-freshness-window-C238-GET-TEST",
    approvalDecision: ALLTRAILS_DIAGNOSTIC_DECISION, baselineLines: 1123, baselineStarts: 1123,
    baselineSha256: hash(allTrailsFixture.ledger), diagnosticPolicySha256: ALLTRAILS_DIAGNOSTIC_POLICY_SHA256,
    transportPolicySha256: ALLTRAILS_DIAGNOSTIC_POLICY_SHA256,
    approvedAt: new Date(time).toISOString(), effectiveFrom: new Date(time).toISOString(),
    expiresAt: new Date(time + 3600000).toISOString(),
    phaseMaxima: { integration: 1, registrationOnePay: 0, registrationPayPal: 0, anchor: 0, scoped: 0, scopedGroups: [0, 0] },
    sourcePredecessor: { windowId: records[3].windowId, recordSha256: hash(canonical(records[3])),
      journalPrefixBytes: allTrailsFixture.journal.length, journalPrefixSha256: hash(allTrailsFixture.journal) } });
  seen = []; responses = [];
}
const allTrailsCapture = changes => createProspectiveAllTrailsDiagnosticCaptureUnder({ root, records,
  initialUrl: ALLTRAILS_DIAGNOSTIC_POLICY.initialUrl, clock: () => time, wait: async ms => { time += ms; }, ...changes });

describe("C238 one exact inactive AllTrails GET suffix, disposable mocked TEST only", () => {
  it("production remains unadopted before any operational file or DNS", async () => {
    const open = vi.spyOn(fs, "openSync");
    await expect(ledgerModule.createProspectiveAllTrailsDiagnosticCapture()).rejects.toMatchObject({ code: "ACQUISITION_WINDOW_NOT_AUTHORIZED" });
    expect(open).not.toHaveBeenCalled(); expect(seen).toEqual([]);
  });
  // Hosted Linux measured 309s with real durable TEST I/O; only the harness budget differs.
  it("one GET is charged before DNS, preserves239oldrequests and stops without following private Location", async () => {
    await allTrailsWindow(); responses = [{ status: 302, location: "/TEST_PRIVATE_ROUTE?TEST_PRIVATE_QUERY=hidden" }];
    const capture = await allTrailsCapture(), result = await capture.run();
    expect(result).toMatchObject({ method: "GET", status: 302, startsAdmitted: 1, redirectCount: 0,
      actualSourceAuthority: false, stopScope: "WINDOW", finalUrl: ALLTRAILS_DIAGNOSTIC_POLICY.initialUrl });
    expect(result.diagnostic).toMatchObject({ followed: false, safeLocation: { host: "www.alltrails.com", path: "/[REDACTED]" } });
    expect(JSON.stringify(result)).not.toContain("TEST_PRIVATE");
    expect(seen.filter(item => item.kind === "DNS").map(item => item.starts)).toEqual([1124]);
    expect(seen.filter(item => item.kind === "HTTPS").map(item => item.method)).toEqual(["GET"]);
    expect(fs.readFileSync(ledger).subarray(0, allTrailsFixture.ledger.length).equals(allTrailsFixture.ledger)).toBe(true);
    expect(fs.readFileSync(journal).subarray(0, allTrailsFixture.journal.length).equals(allTrailsFixture.journal)).toBe(true);
    const privateReceipt = journal + ".alltrails-get-location-private.json";
    expect(fs.statSync(privateReceipt).mode & 0o777).toBe(0o600);
    expect(JSON.parse(fs.readFileSync(privateReceipt)).summary.safeLocation.host).toBe("www.alltrails.com");
    seen = []; await expect(capture.run()).rejects.toThrow(/one invocation/);
    await expect(allTrailsCapture().then(item => item.run())).rejects.toThrow(); expect(seen).toEqual([]);
    expect(readAcquisitionLedger(ledger).starts).toBe(1124);
    const history = inspectProspectiveWindowStartHistory(records[4], fs.readFileSync(ledger), A6_FRESHNESS_CAPACITY.ledgerPath, records);
    expect(history.windows.map(item => item.starts)).toEqual([18, 10, 1, 210, 1]);
  }, process.platform === "linux" ? 600000 : 180000);
  it.each([200, 404, 403, 429, 500])("truthfully settles HTTP%s without fallback or another START", async status => {
    await allTrailsWindow(); responses = [{ status }];
    const result = await (await allTrailsCapture()).run();
    expect(result).toMatchObject({ method: "GET", status, startsAdmitted: 1, stopScope: "WINDOW" });
    seen = []; await expect(allTrailsCapture().then(item => item.run())).rejects.toThrow(); expect(seen).toEqual([]);
  });
  it.each(["expiry", "long", "baseline", "journal", "prior", "method", "second-hop", "URL", "extra-record", "phase", "ceiling"])(
    "refuses changed %s before DNS", async fault => {
      await allTrailsWindow();
      if (fault === "expiry") time = Date.parse(records[4].expiresAt);
      if (fault === "long") records[4].expiresAt = new Date(time + 3600001).toISOString();
      if (fault === "baseline") records[4].baselineSha256 = "f".repeat(64);
      if (fault === "journal") records[4].sourcePredecessor.journalPrefixSha256 = "f".repeat(64);
      if (fault === "prior") records[4].sourcePredecessor.recordSha256 = "f".repeat(64);
      if (fault === "extra-record") records.push({ ...records[4], windowId: records[4].windowId + "extra" });
      if (fault === "phase") records[4].phaseMaxima.integration = 2;
      if (fault === "ceiling") records[4].globalCeiling = 1279;
      if (["method", "second-hop", "URL"].includes(fault)) {
        expect(() => validateProspectiveWindowTransportHop(records[4], { phase: "integration",
          initialUrl: ALLTRAILS_DIAGNOSTIC_POLICY.initialUrl, url: fault === "URL" ? "https://www.alltrails.com/other" : ALLTRAILS_DIAGNOSTIC_POLICY.initialUrl,
          method: fault === "method" ? "HEAD" : "GET", ordinal: fault === "second-hop" ? 2 : 1 })).toThrow();
      } else await expect(allTrailsCapture().then(item => item.run())).rejects.toThrow();
      expect(seen).toEqual([]);
    });
  it("new adoption is exact and cannot use the old source receipt or consumer", async () => {
    await allTrailsWindow(); const consumer = fs.readFileSync(new URL("./prospective-alltrails-get-diagnostic.mjs", import.meta.url));
    const adoption = { recordSha256: hash(canonical(records[4])), approvalReceiptSha256: records[4].approvalReceiptSha256,
      diagnosticPolicySha256: ALLTRAILS_DIAGNOSTIC_POLICY_SHA256, consumerSha256: hash(consumer) };
    expect(validateAllTrailsDiagnosticAdoption(adoption, records[4], consumer)).toEqual({ executionAuthority: false, metadataMatches: true });
    for (const fault of [{ ...adoption, recordSha256: hash(canonical(records[3])) },
      { ...adoption, approvalReceiptSha256: "f".repeat(64) }, { ...adoption, consumerSha256: "f".repeat(64) }])
      expect(() => validateAllTrailsDiagnosticAdoption(fault, records[4], consumer)).toThrow();
    expect(seen).toEqual([]);
  });
  it("network uncertainty charges once and remains closed without leaking a raw error through the public runner", async () => {
    await allTrailsWindow(); responses = [{ error: true }];
    await expect(allTrailsCapture().then(item => item.run())).rejects.toThrow();
    expect(readAcquisitionLedger(ledger).starts).toBe(1124);
    seen = []; await expect(allTrailsCapture().then(item => item.run())).rejects.toThrow(); expect(seen).toEqual([]);
  });
  it("settles the charged response after expiry but never admits another GET", async () => {
    await allTrailsWindow(); responses = [{ status: 200, advanceMs: 3600001 }];
    expect(await (await allTrailsCapture()).run()).toMatchObject({ status: 200, startsAdmitted: 1 });
    seen = []; await expect(allTrailsCapture().then(item => item.run())).rejects.toThrow(); expect(seen).toEqual([]);
  });
  it("retains five exact owners in the later complete eight-window metadata without granting a pilot", async () => {
    await allTrailsWindow(); responses = [{ status: 200 }]; await (await allTrailsCapture()).run();
    const bytes = fs.readFileSync(ledger), programme = pilotAfterSource(bytes), all = [...records, ...programme];
    expect(validateProspectiveWindowRecords(all)).toHaveLength(13);
    const history = inspectProspectiveWindowStartHistory(programme[0], bytes, A6_FRESHNESS_CAPACITY.ledgerPath, all);
    expect(history.windows.slice(0, 5).map(item => item.starts)).toEqual([18, 10, 1, 210, 1]);
    expect(history.cumulativeScopedStarts).toBe(0);
    const changed = structuredClone(all); changed[5].programme.baselineStarts = 1123;
    expect(() => validateProspectiveWindowRecords(changed)).toThrow();
    expect(readAcquisitionLedger(ledger).starts).toBe(1124);
  });
  it("a private receipt persistence failure consumes the request and refuses another dispatch", async () => {
    await allTrailsWindow(); responses = [{ status: 200 }];
    const real = fs.fsyncSync;
    vi.spyOn(fs, "fsyncSync").mockImplementation(fd => {
      if (fs.existsSync(journal + ".alltrails-get-location-private.json")
        && fs.fstatSync(fd).ino === fs.statSync(journal + ".alltrails-get-location-private.json").ino)
        throw new Error("TEST private diagnostic receipt write failure");
      return real(fd);
    });
    await expect(allTrailsCapture().then(item => item.run())).rejects.toThrow();
    vi.restoreAllMocks(); expect(readAcquisitionLedger(ledger).starts).toBe(1124);
    await expect(allTrailsCapture().then(item => item.run())).rejects.toThrow();
    expect(readAcquisitionLedger(ledger).starts).toBe(1124);
  });
});
afterEach(() => {
  vi.restoreAllMocks(); fs.rmSync(root, { recursive: true, force: true });
});
const input = (overrides = {}) => ({ root, record: record(), initialUrl, clock: () => time,
  wait: async ms => { time += ms; }, ...overrides });
const capture = overrides => createProspectiveIntegrationCaptureUnder(input(overrides));
const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const canonical = value => JSON.stringify(value, (_key, item) => item && !Array.isArray(item) && typeof item === "object"
  ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);


let records, rootBytes, rootJournal;
async function retainedRoot(status = 403) {
  const old = record();
  const counts = [3, 3, 3, 3, 2, 2, 1, 1];
  for (const [index, url] of A6_INTEGRATION_SETTLED_TARGETS.entries()) {
    responses = Array.from({ length: counts[index] }, (_, hop) => ({ status: hop + 1 === counts[index]
      ? index === 7 ? status : 200 : 302, location: url }));
    await (await capture({ initialUrl: url })).run();
  }
  rootBytes = fs.readFileSync(ledger); rootJournal = fs.readFileSync(journal);
  expect(readAcquisitionLedger(ledger).starts).toBe(902);
  time += 5000;
  const successor = { ...old, schemaVersion: 3, windowId: "approved-prospective-freshness-window-C233-TEST",
    approvalDecision: A6_INTEGRATION_SUCCESSOR_DECISION, approvedAt: new Date(time).toISOString(),
    effectiveFrom: new Date(time).toISOString(), expiresAt: new Date(time + 86400000).toISOString(),
    baselineStarts: 902, baselineLines: 902, baselineSha256: hash(rootBytes),
    phaseMaxima: { integration: 219, registrationOnePay: 0, registrationPayPal: 0, anchor: 0, scoped: 0, scopedGroups: [0, 0] },
    stopRuleSha256: A6_INTEGRATION_SUCCESSOR_STOP_RULE_SHA256,
    integrationPredecessor: { windowId: old.windowId, recordSha256: validateProspectiveWindowLedger(old, baseline, old.ledgerPath).recordSha256,
      journalPrefixBytes: rootJournal.length, journalPrefixSha256: hash(rootJournal),
      remainingTargetSetSha256: hash(JSON.stringify(PROSPECTIVE_TRANSPORT_POLICY.targets.filter(target => target.phase === "integration"
        && !A6_INTEGRATION_SETTLED_TARGETS.includes(target.initialUrl)).map(target => target.initialUrl).sort())) } };
  records = [old, successor]; seen = []; responses = [];
}
const next = (url = initialUrl, changes = {}) => createProspectiveIntegrationCaptureUnder({ root, records, initialUrl: url, clock: () => time, wait: async ms => { time += ms; }, ...changes });


const maxUrl = A6_MAX_DIAGNOSTIC_POLICY.initialUrl;
let prefix912, journal912;
async function retained912() {
  await retainedRoot();
  const urls = [initialUrl, anotherUrl, "https://admin.shopify.com/settings/billing", "https://app.dashlane.com/settings/subscription",
    "https://app.whoop.com/account", "https://apps.apple.com/account/subscriptions", maxUrl];
  const counts = [2, 2, 1, 1, 1, 2, 1], statuses = [200, 206, 401, 403, 403, 200, 301];
  for (const [index, url] of urls.entries()) {
    responses = Array.from({ length: counts[index] }, (_, hop) => ({ status: hop + 1 === counts[index] ? statuses[index] : 302,
      location: hop + 1 === counts[index] ? index === 6 ? "https://unapproved.example/TEST" : undefined : url }));
    await (await next(url)).run();
  }
  prefix912 = fs.readFileSync(ledger); journal912 = fs.readFileSync(journal);
  expect(readAcquisitionLedger(ledger).starts).toBe(912); time += 5000;
  const { integrationPredecessor: _prior, stopRuleSha256: _stop, ...base } = records[1];
  records.push({ ...base, schemaVersion: 4, windowId: "approved-prospective-freshness-window-C234-TEST",
    approvalDecision: A6_MAX_DIAGNOSTIC_DECISION, baselineLines: 912, baselineStarts: 912, baselineSha256: hash(prefix912),
    approvedAt: new Date(time).toISOString(), effectiveFrom: new Date(time).toISOString(), expiresAt: new Date(time + 86400000).toISOString(),
    phaseMaxima: { integration: 1, registrationOnePay: 0, registrationPayPal: 0, anchor: 0, scoped: 0, scopedGroups: [0, 0] },
    diagnosticPolicySha256: A6_MAX_DIAGNOSTIC_POLICY_SHA256,
    diagnosticPredecessor: { windowId: records[1].windowId, recordSha256: validateProspectiveWindowLedger(records[1], prefix912, records[1].ledgerPath).recordSha256,
      journalPrefixBytes: journal912.length, journalPrefixSha256: hash(journal912) } });
  seen = []; responses = [];
}
const diagnosticInput = () => ({ root, records, initialUrl: maxUrl, clock: () => time, wait: async ms => { time += ms; } });
const diagnostic = changes => createProspectiveMaxDiagnosticCaptureUnder({ ...diagnosticInput(), ...changes });


let source913, journal913;
async function sourceWindow() {
  await retained912(); responses = [{ status: 301, location: "https://www.hbomax.com/TEST-only-private-path?TEST_QUERY=private" }];
  await (await diagnostic()).run(); source913 = fs.readFileSync(ledger); journal913 = fs.readFileSync(journal); time += 5000;
  const { diagnosticPredecessor: _prior, diagnosticPolicySha256: _policy, ...base } = records[2];
  records.push({ ...base, schemaVersion: 5, windowId: "approved-prospective-freshness-window-C237-SOURCE-TEST",
    approvalDecision: A6_C237_SOURCE_DECISION, transportPolicySha256: C237_TRANSPORT_POLICY_SHA256,
    baselineLines: 913, baselineStarts: 913, baselineSha256: hash(source913), globalCeiling: 1278, operatingCeiling: 1195,
    approvedAt: new Date(time).toISOString(), effectiveFrom: new Date(time).toISOString(), expiresAt: new Date(time + 3600000).toISOString(),
    phaseMaxima: { integration: 226, registrationOnePay: 0, registrationPayPal: 0, anchor: 0, scoped: 0, scopedGroups: [0, 0] },
    capacityPolicySha256: A6_C237_CAPACITY_SHA256, stopRuleSha256: A6_INTEGRATION_SUCCESSOR_STOP_RULE_SHA256,
    sourcePredecessor: { windowId: records[2].windowId, recordSha256: validateProspectiveWindowLedger(records[2], source913, records[2].ledgerPath).recordSha256,
      journalPrefixBytes: journal913.length, journalPrefixSha256: hash(journal913) } });
  seen = []; responses = [];
}
const newCapture = (url = "https://care.siriusxm.com/") => createProspectiveIntegrationCaptureUnder({ ...diagnosticInput(), initialUrl: url });
function pilotAfterSource(bytes = fs.readFileSync(ledger)) {
  const count = readAcquisitionLedger(ledger).starts;
  const old = finitePilotWindowsForTest({ baselineLines: count, baselineStarts: count, baselineSha256: hash(bytes) })[0];
  return a6FinitePilotProgrammeWindows({ ...old, schemaVersion: 6, approvalDecision: A6_C237_PILOT_DECISION,
    transportPolicySha256: C237_TRANSPORT_POLICY_SHA256, capacityPolicySha256: A6_C237_CAPACITY_SHA256,
    sourceRecordSha256: validateProspectiveWindowLedger(records[3], bytes, old.ledgerPath).recordSha256,
    operatingCeiling: count + 56, globalCeiling: 1278 });
}
describe("C237 exact inactive913source/capacity/transport owning-record connection", () => {
  it("production remains held without file or DNS access", async () => {
    const open = vi.spyOn(fs, "openSync");
    await expect(ledgerModule.createProspectiveIntegrationCapture({ initialUrl: maxUrl })).rejects.toMatchObject({ code: "ACQUISITION_WINDOW_NOT_AUTHORIZED" });
    expect(open).not.toHaveBeenCalled(); expect(seen).toEqual([]);
  });
  it("adopts only the new source consumer without renewing stopped predecessor adoptions", async () => {
    await sourceWindow();
    const bytes = fs.readFileSync(new URL("./catalog-cancellation-link-audit.mjs", import.meta.url));
    const source = records[3], sourceHash = hash(canonical(source));
    const adoption = { recordSha256: sourceHash, approvalReceiptSha256: source.approvalReceiptSha256, consumerSha256: hash(bytes) };
    expect(validateIntegrationAdoptionMetadata(records, [adoption], bytes))
      .toEqual({ metadataMatches: true, executionAuthority: false, selectedRecordSha256: sourceHash });
    for (const fault of [[], [{ ...adoption, recordSha256: hash(canonical(records[0])) }],
      [{ ...adoption, approvalReceiptSha256: "f".repeat(64) }], [{ ...adoption, consumerSha256: "f".repeat(64) }], [adoption, adoption]])
      expect(() => validateIntegrationAdoptionMetadata(records, fault, bytes)).toThrow();
    expect(seen).toEqual([]);
  });
  it("preserves old29hash/STOPs and permits only the new owning Max host with private public projection", async () => {
    await sourceWindow();
    expect(() => validateProspectiveWindowTransportHop(records[1], { phase: "integration", initialUrl: maxUrl,
      url: "https://www.hbomax.com/TEST-private", method: "HEAD", ordinal: 2 })).toThrow();
    responses = [{ status: 301, location: "https://www.hbomax.com/TEST-private?TEST_QUERY=private" }, { status: 200 }];
    const result = await (await newCapture(maxUrl)).run();
    expect(result).toMatchObject({ status: 200, finalUrl: null, finalHost: "www.hbomax.com", startsAdmitted: 2 });
    expect(JSON.stringify(result)).not.toContain("TEST-private"); expect(JSON.stringify(result)).not.toContain("TEST_QUERY");
    expect(seen.filter(item => item.kind === "DNS").map(item => item.starts)).toEqual([914, 915]);
    expect(fs.readFileSync(ledger).subarray(0, source913.length).equals(source913)).toBe(true);
    expect(fs.readFileSync(journal).subarray(0, journal913.length).equals(journal913)).toBe(true);
    expect(readAcquisitionLedger(ledger).records.slice(884, 913).every(row => row.acquisition.policySha256 === PROSPECTIVE_TRANSPORT_POLICY_SHA256)).toBe(true);
    await expect((await newCapture(maxUrl)).run()).rejects.toThrow(/already attempted/);
  });
  it("new integration403 terminates only that target;429 and unsafe redirect remain global", async () => {
    await sourceWindow(); responses = [{ status: 403 }]; await (await newCapture()).run();
    responses = [{ status: 429 }]; await (await newCapture("https://central.bitdefender.com/")).run();
    seen = []; await expect((await newCapture(maxUrl)).run()).rejects.toThrow(/stopped/); expect(seen).toEqual([]);
  });
  it.each(["baseline", "journal", "prior", "policy", "global", "phase", "expiry", "long", "unknown", "extra"])("refuses changed %s before DNS", async fault => {
    await sourceWindow();
    if (fault === "baseline") records[3].baselineSha256 = "f".repeat(64);
    if (fault === "journal") records[3].sourcePredecessor.journalPrefixSha256 = "f".repeat(64);
    if (fault === "prior") records[3].sourcePredecessor.recordSha256 = "f".repeat(64);
    if (fault === "policy") records[3].transportPolicySha256 = PROSPECTIVE_TRANSPORT_POLICY_SHA256;
    if (fault === "global") records[3].globalCeiling = 1279;
    if (fault === "phase") records[3].phaseMaxima.integration = 227;
    if (fault === "expiry") time = Date.parse(records[3].expiresAt);
    if (fault === "long") records[3].expiresAt = new Date(time + 86400001).toISOString();
    if (fault === "unknown") fs.appendFileSync(journal, "{");
    if (fault === "extra") records.push({ ...records[3], windowId: records[3].windowId + "extra" });
    await expect(newCapture().then(capture => capture.run())).rejects.toThrow(); expect(seen).toEqual([]);
  });
  it("excludes14settled original targets and refuses method/fallback/foreign-host substitution", async () => {
    await sourceWindow();
    for (const target of C237_TRANSPORT_POLICY.targets) if (target.phase === "integration") expect(target.maximumStarts).toBe(6);
    await expect(newCapture("https://account.adobe.com/plans").then(capture => capture.run())).rejects.toThrow();
    for (const fields of [{ method: "GET" }, { url: "https://other.hbomax.com/TEST", ordinal: 2 }, { ordinal: 7 }])
      expect(() => validateProspectiveWindowTransportHop(records[3], { phase: "integration", initialUrl: maxUrl, url: maxUrl, method: "HEAD", ordinal: 1, ...fields })).toThrow();
    expect(seen).toEqual([]);
  });
  it("reconstructs exact old3+newsource+complete8 programme with no borrowed integration starts", async () => {
    await sourceWindow(); responses = [{ status: 200 }]; await (await newCapture()).run();
    const programme = pilotAfterSource(), all = [...records, ...programme];
    expect(validateProspectiveWindowRecords(all)).toHaveLength(12);
    const history = inspectProspectiveWindowStartHistory(programme[0], fs.readFileSync(ledger), A6_FRESHNESS_CAPACITY.ledgerPath, all);
    expect(history.windows.slice(0, 4).map(window => window.starts)).toEqual([18, 10, 1, 1]);
    expect(history).toMatchObject({ starts: 0, cumulativeScopedStarts: 0 });
    time = Date.parse(programme[0].effectiveFrom);
    await expect(createProspectiveIntegrationCaptureUnder({ ...diagnosticInput(), records: all, initialUrl: maxUrl }).then(capture => capture.run())).rejects.toThrow();
  });
  // Hosted Linux measured 321s with real durable TEST I/O; only the harness budget differs.
  it("226lastSTART reaches1139,227 refuses before DNS and preserves full56/res103", async () => {
    await sourceWindow(); let used = 0;
    for (const target of C237_TRANSPORT_POLICY.targets.filter(row => row.phase === "integration")) {
      if (used === 226) break;
      const count = Math.min(6, 226 - used);
      responses = Array.from({ length: count }, (_, index) => ({ status: index === count - 1 ? 200 : 302, location: target.initialUrl }));
      await (await newCapture(target.initialUrl)).run(); used += count;
    }
    expect(readAcquisitionLedger(ledger).starts).toBe(1139); seen = [];
    await expect((await newCapture("https://www.ymca.org/")).run()).rejects.toThrow(/ceiling/); expect(seen).toEqual([]);
    const programme = pilotAfterSource();
    expect(programme[0]).toMatchObject({ operatingCeiling: 1195, globalCeiling: 1278 });
    const prefix = fs.readFileSync(ledger), pilotRows = [];
    let sequence = 20000;
    const add = (window, target, ordinal, attemptId) => {
      const at = new Date(Date.parse(window.effectiveFrom) + (pilotRows.filter(row => row.acquisition.windowId === window.windowId).length + 1) * 5000).toISOString();
      const recordSha256 = hash(canonical(window));
      pilotRows.push({ type: "START", at, campaign: target.phase === "scoped" ? a6PilotScopeCampaign(window.scope, target.groupIndex) : "C237 TEST GENERAL",
        host: new URL(target.initialUrl).hostname, transport: target.phase === "scoped" ? "watcher-pinned-https:" + "b".repeat(64) : "accounted:" + attemptId + ":" + ordinal,
        acquisition: { schemaVersion: 1, windowId: window.windowId, recordSha256, policySha256: C237_TRANSPORT_POLICY_SHA256,
          phase: target.phase, initialUrl: target.initialUrl, url: target.initialUrl, method: target.method, attemptId, ordinal } });
    };
    for (const [index, window] of programme.entries()) for (const target of C237_TRANSPORT_POLICY.targets.filter(target =>
      target.phase === "anchor" || (!index && target.phase.startsWith("registration")) || (index > 0 && index <= 5 && target.phase === "scoped"))) {
      const attemptId = (++sequence).toString(16).padStart(32, "0"); add(window, target, 1, attemptId); add(window, target, 2, attemptId);
    }
    const bytes = rows => Buffer.concat([prefix, Buffer.from(rows.map(row => JSON.stringify(row) + "\n").join(""))]);
    const all = [...records, ...programme];
    const history = inspectProspectiveWindowStartHistory(programme.at(-1), bytes(pilotRows), A6_FRESHNESS_CAPACITY.ledgerPath, all);
    expect(history).toMatchObject({ cumulativeScopedStarts: 20, cumulativeScopedGroups: [10, 10] });
    expect(pilotRows).toHaveLength(56); expect(pilotRows.filter(row => row.acquisition.phase !== "scoped")).toHaveLength(36);
    const before = pilotRows.length, target = C237_TRANSPORT_POLICY.targets.find(row => row.phase === "scoped");
    add(programme[6], target, 1, (++sequence).toString(16).padStart(32, "0"));
    pilotRows.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
    expect(() => inspectProspectiveWindowStartHistory(programme.at(-1), bytes(pilotRows), A6_FRESHNESS_CAPACITY.ledgerPath, all)).toThrow();
    expect(before + 1139).toBe(1195);
  }, process.platform === "linux" ? 600000 : 90000);
  it("new programme allocation is exact1278 and enforces shared20/group10 with full56 envelope", async () => {
    await sourceWindow(); const window = pilotAfterSource()[0];
    const allocation = { schemaVersion: 6, type: "a6-pilot-start-allocation", allocationId: "C237-TEST-programme",
      appSnapshotCommit: "a".repeat(40), manifestDigest: "0".repeat(64), runtimeRootHash: "1".repeat(64),
      selectionHash: "2".repeat(64), sourceGroupsHash: "3".repeat(64), releaseBindingHash: "4".repeat(64),
      ledgerPath: A6_FRESHNESS_CAPACITY.ledgerPath, ledgerPrefixSha256: hash(source913), ledgerPrefixRecords: 913,
      ledgerPrefixStarts: 913, globalConsumedStarts: 913, pilotConsumedStarts: 0, groupConsumedStarts: [0, 0],
      futurePilotStarts: 20, futureGroupStarts: [10, 10], choiceARemainingStarts: 262, reserveStarts: 31,
      globalCeiling: 1278, capacity: A6_C237_CAPACITY, acquisitionWindow: window };
    expect(validateA6PilotAllocation(allocation)).toMatchObject({ futurePilotStarts: 20, globalCeiling: 1278 });
    for (const changed of [{ globalCeiling: 1279 }, { futurePilotStarts: 21, futureGroupStarts: [11, 10] },
      { capacity: A6_FRESHNESS_CAPACITY }, { acquisitionWindow: records[3] }])
      expect(() => validateA6PilotAllocation({ ...allocation, ...changed })).toThrow();
  });

  it("operator projects private Max URL as null while preserving14settlements and strict health/freshness debt", async () => {
    await sourceWindow();
    const artifact = JSON.parse(gunzipSync(fs.readFileSync(new URL("./test-fixtures/retained-evidence/prospective-transport-method-observations.json.gz", import.meta.url))));
    const events = journal913.toString("utf8").trim().split("\n").map(line => JSON.parse(line));
    const catalog = JSON.parse(fs.readFileSync(new URL("../public/data/catalog.json", import.meta.url)));
    artifact.generatedAt = new Date(time).toISOString(); artifact.policy.acquisitionMode = "TEST_NO_SOURCE_AUTHORITY";
    artifact.observations = artifact.observations.map(observation => {
      const claim = events.filter(event => event.type === "CLAIM" && event.initialUrl === observation.url).at(-1);
      if (!claim) return { ...observation, observedAt: "2026-10-04T00:00:00.000Z" };
      const requests = events.filter(event => event.type === "REQUEST" && event.record.acquisition.attemptId === claim.attemptId).map(event => event.record);
      const response = events.filter(event => ["RESPONSE", "DIAGNOSTIC_RESPONSE"].includes(event.type) && event.attemptId === claim.attemptId).at(-1);
      return { ...observation, observedAt: response.at, method: requests[0].acquisition.method,
        reachability: classifyHttpStatus(response.status), httpStatus: response.status, cancellationFlowProof: "NOT_REVIEWED",
        finalUrl: redactCancellationObservationUrl(requests.at(-1).acquisition.url), finalHost: requests.at(-1).host,
        redirectCount: requests.length - 1, redirectHosts: requests.map(request => request.host) };
    });
    artifact.summary = { reachability: Object.fromEntries([...new Set(artifact.observations.map(item => item.reachability))].map(value =>
      [value, artifact.observations.filter(item => item.reachability === value).length])), cancellationFlowProof: { NOT_REVIEWED: 137 } };
    const file = path.join(root, "TEST-cancellation-observations.json"); fs.writeFileSync(file, JSON.stringify(artifact), { mode: 0o600 });
    fs.copyFileSync(new URL("../public/data/catalog.json", import.meta.url), path.join(root, "TEST-catalog.json"));
    fs.copyFileSync(new URL("../catalog/surface-contract.json", import.meta.url), path.join(root, "TEST-surface-contract.json"));
    responses = [{ status: 302, location: "https://www.hbomax.com/TEST-private?TEST_QUERY=hidden" }, { status: 500 }, { status: 429 }];
    const result = await refreshTestCancellationObservations({ root, records, clock: () => time, wait: async ms => { time += ms; } });
    expect(result).toMatchObject({ state: "STOPPED_WHOLE_WINDOW_429", attempted: 2, startsAdmitted: 3 });
    const output = JSON.parse(fs.readFileSync(file)), max = output.observations.find(item => item.url === maxUrl);
    expect(max).toMatchObject({ httpStatus: 500, finalUrl: null, finalHost: "www.hbomax.com", cancellationFlowProof: "NOT_REVIEWED" });
    expect(max.privateProvenanceSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(fs.readFileSync(file, "utf8")).not.toContain("TEST-private"); expect(fs.readFileSync(file, "utf8")).not.toContain("TEST_QUERY");
    for (const old of artifact.observations.filter(item => item.url !== maxUrl && Date.parse(item.observedAt) > Date.parse("2026-10-04T00:00:00.000Z")))
      expect(output.observations.find(item => item.url === old.url)).toEqual(old);
    const validation = validateObservationArtifact(output, catalog.CANCELLATION_LINKS, groupCancellationLinks(catalog.CANCELLATION_LINKS),
      { requireComplete: true, enforceFreshness: true, enforceHealth: true, freshnessSlaDays: 7, now: new Date(time) });
    expect(validation.errors.length).toBeGreaterThan(0);
  });
  it.each(["unsafe", "network", "clock", "write-loss"])("new source %s closes without retry or another DNS", async kind => {
    await sourceWindow();
    if (kind === "unsafe") responses = [{ status: 302, location: "https://foreign.example/TEST" }];
    if (kind === "network") responses = [{ error: true }];
    if (kind === "clock") time -= 100000;
    if (kind === "write-loss") {
      const real = fs.fsyncSync;
      vi.spyOn(fs, "fsyncSync").mockImplementation(fd => {
        if (fs.fstatSync(fd).ino === fs.statSync(journal).ino && fs.readFileSync(journal, "utf8").includes('"windowId":"approved-prospective-freshness-window-C237-SOURCE-TEST"'))
          throw Error("TEST source journal persistence loss");
        return real(fd);
      });
    }
    try { await (await newCapture()).run(); } catch { /* uncertainty barrier is the expected retained result */ }
    vi.restoreAllMocks(); const bytes = fs.readFileSync(ledger);
    await expect(newCapture(maxUrl).then(capture => capture.run())).rejects.toThrow(); expect(fs.readFileSync(ledger).equals(bytes)).toBe(true);
  });

});

// New approvals below are disposable metadata. Production registries stay empty.
let refreshPrefix, refreshJournal;
async function refreshWindow() {
  await allTrailsWindow(); responses = [{ status: 403 }];
  await (await allTrailsCapture()).run();
  refreshPrefix = fs.readFileSync(ledger); refreshJournal = fs.readFileSync(journal);
  time = Date.parse(records[4].expiresAt) + 5000;
  const { diagnosticPolicySha256: _diagnostic, sourcePredecessor: _source, ...base } = records[4];
  records.push({ ...base, schemaVersion: 8, windowId: "approved-prospective-freshness-window-C249-REFRESH-TEST",
    approvalDecision: A6_C249_SOURCE_DECISION, transportPolicySha256: C249_TRANSPORT_POLICY_SHA256,
    baselineLines: 1124, baselineStarts: 1124, baselineSha256: hash(refreshPrefix),
    operatingCeilingBefore: 1195, operatingCeiling: 1417, globalCeiling: 1500,
    capacityPolicySha256: A6_C249_CAPACITY_SHA256,
    approvedAt: new Date(time).toISOString(), effectiveFrom: new Date(time).toISOString(), expiresAt: new Date(time + 3600000).toISOString(),
    phaseMaxima: { integration: 237, registrationOnePay: 0, registrationPayPal: 0, anchor: 0, scoped: 0, scopedGroups: [0, 0] },
    refreshPredecessor: { windowId: records[4].windowId, recordSha256: hash(canonical(records[4])),
      journalPrefixBytes: refreshJournal.length, journalPrefixSha256: hash(refreshJournal) } });
  seen = []; responses = [];
}
const refreshCapture = url => createProspectiveIntegrationCaptureUnder({ root, records, initialUrl: url, clock: () => time, wait: async ms => { time += ms; } });
function pilotAfterRefresh() {
  const bytes = fs.readFileSync(ledger), count = readAcquisitionLedger(ledger).starts;
  const rootRecord = finitePilotWindowsForTest({ baselineLines: count, baselineStarts: count, baselineSha256: hash(bytes) })[0];
  return a6FinitePilotProgrammeWindows({ ...rootRecord, schemaVersion: 9, approvalDecision: A6_C249_PILOT_DECISION,
    operatingCeilingBefore: 1195, transportPolicySha256: C249_TRANSPORT_POLICY_SHA256,
    capacityPolicySha256: A6_C249_CAPACITY_SHA256, sourceRecordSha256: hash(canonical(records[5])),
    operatingCeiling: count + 56, globalCeiling: 1500 });
}
describe("C249 inactive137target refresh and preserved finite56 programme", () => {
  it("C250 resumes after a persisted redacted Max result without spending another Max START", { timeout: 120000 }, async () => {
    await refreshWindow();
    responses = [{ status: 302, location: "https://www.hbomax.com/TEST-private?TEST_QUERY=hidden" }, { status: 200 }];
    const max = await (await refreshCapture(maxUrl)).run();
    expect(max).toMatchObject({ method: "HEAD", status: 200, startsAdmitted: 2, finalUrl: null });
    const artifact = JSON.parse(gunzipSync(fs.readFileSync(new URL("./test-fixtures/retained-evidence/prospective-transport-method-observations.json.gz", import.meta.url))));
    artifact.generatedAt = new Date(time).toISOString(); artifact.policy.acquisitionMode = "TEST_NO_SOURCE_AUTHORITY";
    artifact.observations = artifact.observations.map(observation => observation.url !== maxUrl ? observation : {
      ...observation, observedAt: new Date(time).toISOString(), method: max.method,
      reachability: classifyHttpStatus(max.status), cancellationFlowProof: "NOT_REVIEWED", httpStatus: max.status,
      finalUrl: max.finalUrl, finalHost: max.finalHost, redirectCount: max.redirectCount,
      redirectHosts: [...max.redirectHosts], privateProvenanceSha256: max.privateProvenanceSha256 });
    artifact.summary = { reachability: Object.fromEntries([...new Set(artifact.observations.map(item => item.reachability))].map(value =>
      [value, artifact.observations.filter(item => item.reachability === value).length])), cancellationFlowProof: { NOT_REVIEWED: 137 } };
    const observationFile = path.join(root, "TEST-cancellation-observations.json");
    fs.writeFileSync(observationFile, JSON.stringify(artifact), { mode: 0o600 });
    fs.copyFileSync(new URL("../public/data/catalog.json", import.meta.url), path.join(root, "TEST-catalog.json"));
    fs.copyFileSync(new URL("../catalog/surface-contract.json", import.meta.url), path.join(root, "TEST-surface-contract.json"));
    const prefix = fs.readFileSync(ledger), beforeJournal = fs.readFileSync(journal); seen = []; responses = [{ status: 429 }];
    const result = await refreshTestCancellationObservations({ root, records, clock: () => time, wait: async ms => { time += ms; } });
    expect(result).toMatchObject({ state: "STOPPED_WHOLE_WINDOW_429", attempted: 1, startsAdmitted: 1 });
    expect(readAcquisitionLedger(ledger).starts).toBe(1127);
    expect(fs.readFileSync(ledger).subarray(0, prefix.length)).toEqual(prefix);
    expect(fs.readFileSync(journal).subarray(0, beforeJournal.length)).toEqual(beforeJournal);
    const after = JSON.parse(fs.readFileSync(observationFile));
    expect(after.observations.find(item => item.url === maxUrl)).toEqual(artifact.observations.find(item => item.url === maxUrl));
    const sourceStarts = fs.readFileSync(ledger, "utf8").trimEnd().split("\n").map(JSON.parse)
      .filter(row => row.acquisition?.windowId === records[5].windowId);
    expect(sourceStarts.map(row => row.acquisition.initialUrl)).toEqual([maxUrl, maxUrl, "https://account.adobe.com/plans"]);
    expect(fs.readFileSync(observationFile, "utf8")).not.toContain("TEST-private");
    expect(fs.readFileSync(observationFile, "utf8")).not.toContain("TEST_QUERY");
  });

  it("C249 future programme allocation rejects historicalcapacity and 21SCOPED over its exact1500 envelope", () => {
    const base = finitePilotWindowsForTest({ baselineLines: 1361, baselineStarts: 1361, baselineSha256: "f".repeat(64) })[0];
    const window = a6FinitePilotProgrammeWindows({ ...base, schemaVersion: 9, approvalDecision: A6_C249_PILOT_DECISION,
      operatingCeilingBefore: 1195, operatingCeiling: 1417, globalCeiling: 1500,
      capacityPolicySha256: A6_C249_CAPACITY_SHA256, transportPolicySha256: C249_TRANSPORT_POLICY_SHA256,
      sourceRecordSha256: "e".repeat(64) })[0];
    const allocation = { schemaVersion: 6, type: "a6-pilot-start-allocation", allocationId: "C249-TEST-programme",
      appSnapshotCommit: "a".repeat(40), manifestDigest: "0".repeat(64), runtimeRootHash: "1".repeat(64),
      selectionHash: "2".repeat(64), sourceGroupsHash: "3".repeat(64), releaseBindingHash: "4".repeat(64),
      ledgerPath: A6_FRESHNESS_CAPACITY.ledgerPath, ledgerPrefixSha256: "f".repeat(64), ledgerPrefixRecords: 1361,
      ledgerPrefixStarts: 1361, globalConsumedStarts: 1361, pilotConsumedStarts: 0, groupConsumedStarts: [0, 0],
      futurePilotStarts: 20, futureGroupStarts: [10, 10], choiceARemainingStarts: 36, reserveStarts: 31,
      globalCeiling: 1500, capacity: A6_C249_CAPACITY, acquisitionWindow: window };
    expect(validateA6PilotAllocation(allocation)).toMatchObject({ globalCeiling: 1500, futurePilotStarts: 20 });
    for (const changed of [{ capacity: A6_C237_CAPACITY }, { globalCeiling: 1501 },
      { futurePilotStarts: 21, futureGroupStarts: [11, 10] }, { acquisitionWindow: { ...window, operatingCeiling: 1418 } }])
      expect(() => validateA6PilotAllocation({ ...allocation, ...changed })).toThrow();
  });

  it("reconstructs137exact targets with only inherited Max and oneGET AllTrails exceptions", () => {
    const targets = C249_TRANSPORT_POLICY.targets.filter(target => target.phase === "integration");
    expect(targets).toHaveLength(137);
    expect(targets.filter(target => target.method === "HEAD")).toHaveLength(123);
    expect(targets.filter(target => target.method === "GET")).toHaveLength(14);
    expect(targets.find(target => target.initialUrl === ALLTRAILS_DIAGNOSTIC_POLICY.initialUrl)).toMatchObject({ method: "GET", maximumStarts: 1 });
    expect(targets.find(target => target.initialUrl === maxUrl).allowedRedirectHosts).toEqual(["auth.hbomax.com", "auth.max.com", "www.hbomax.com"]);
  });
  it("charges new requests over retained1124 and keeps oldSTOP while target403 allows only other targets", { timeout: 120000 }, async () => {
    await refreshWindow(); responses = [{ status: 403 }];
    expect((await (await refreshCapture(initialUrl)).run()).stopScope).toBe("TARGET");
    await expect(refreshCapture(initialUrl).then(item => item.run())).rejects.toThrow();
    responses = [{ status: 200 }]; await (await refreshCapture(anotherUrl)).run();
    expect(readAcquisitionLedger(ledger).starts).toBe(1126);
    expect(fs.readFileSync(ledger).subarray(0, refreshPrefix.length)).toEqual(refreshPrefix);
    expect(fs.readFileSync(journal).subarray(0, refreshJournal.length)).toEqual(refreshJournal);
    expect(inspectProspectiveWindowStartHistory(records[5], fs.readFileSync(ledger), records[5].ledgerPath, records).windows.map(item => item.starts))
      .toEqual([18, 10, 1, 210, 1, 2]);
  });
  it.each(["count", "capacity", "phase", "prefix", "predecessor", "journal"])("refuses changed %s before DNS", async fault => {
    await refreshWindow();
    if (fault === "count") records[5].baselineStarts = 1123;
    if (fault === "capacity") records[5].globalCeiling = 1501;
    if (fault === "phase") records[5].phaseMaxima.anchor = 1;
    if (fault === "prefix") records[5].baselineSha256 = "f".repeat(64);
    if (fault === "predecessor") records[5].refreshPredecessor.recordSha256 = "f".repeat(64);
    if (fault === "journal") records[5].refreshPredecessor.journalPrefixSha256 = "f".repeat(64);
    await expect(refreshCapture(initialUrl).then(item => item.run())).rejects.toThrow();
    expect(seen).toEqual([]); expect(readAcquisitionLedger(ledger).starts).toBe(1124);
  });
  it("AllTrails stays oneGET and redirect stops globally without a second START", async () => {
    await refreshWindow(); responses = [{ status: 302, location: ALLTRAILS_DIAGNOSTIC_POLICY.initialUrl }];
    expect(await (await refreshCapture(ALLTRAILS_DIAGNOSTIC_POLICY.initialUrl)).run()).toMatchObject({
      method: "GET", status: 302, startsAdmitted: 1, redirectCount: 0, stopScope: "WINDOW" });
    expect(readAcquisitionLedger(ledger).starts).toBe(1125);
    expect(seen.filter(item => item.kind === "HTTPS").map(item => item.method)).toEqual(["GET"]);
    const before = seen.length; await expect(refreshCapture(initialUrl).then(item => item.run())).rejects.toThrow();
    expect(seen).toHaveLength(before);
  });
  it("429 stops the new window durably with no next request", async () => {
    await refreshWindow(); responses = [{ status: 429 }];
    expect((await (await refreshCapture(initialUrl)).run()).stopScope).toBe("WINDOW");
    const before = seen.length; await expect(refreshCapture(anotherUrl).then(item => item.run())).rejects.toThrow();
    expect(seen).toHaveLength(before); expect(readAcquisitionLedger(ledger).starts).toBe(1125);
  });
  it("237newSTART cap preserves full56 and103, and programme root binds exact successor", { timeout: 420000 }, async () => {
    await refreshWindow(); let extra = 100;
    for (const target of C249_TRANSPORT_POLICY.targets.filter(target => target.phase === "integration")) {
      const count = target.maximumStarts === 1 || extra === 0 ? 1 : 2;
      if (count === 2) extra--;
      responses = Array.from({ length: count }, (_, index) => ({ status: index === count - 1 ? 200 : 302, location: target.initialUrl }));
      await (await refreshCapture(target.initialUrl)).run();
    }
    expect(readAcquisitionLedger(ledger).starts).toBe(1361);
    const programme = pilotAfterRefresh(); expect(validateProspectiveWindowRecords([...records, ...programme])).toHaveLength(14);
    expect(validateA6RefreshPilotWindow(programme[0])).toMatchObject({ operatingCeiling: 1417, globalCeiling: 1500 });
    expect(1361 + 36 + 103).toBe(1500); expect(1361 + 56).toBe(1417);
    const changed = { ...programme[0], sourceRecordSha256: "f".repeat(64) };
    expect(() => validateProspectiveWindowRecords([...records, changed, ...programme.slice(1)])).toThrow();
    seen = []; await expect(refreshCapture(initialUrl).then(item => item.run())).rejects.toThrow(); expect(seen).toEqual([]);
  });
  it("adopts only new sourceconsumer and rejects design as active production permission", async () => {
    await refreshWindow(); const source = records[5], bytes = fs.readFileSync(new URL("./catalog-cancellation-link-audit.mjs", import.meta.url));
    const adoption = { recordSha256: hash(canonical(source)), approvalReceiptSha256: source.approvalReceiptSha256, consumerSha256: hash(bytes) };
    expect(validateIntegrationAdoptionMetadata(records, [adoption], bytes).metadataMatches).toBe(true);
    expect(validateA6RefreshSourceWindow(source).schemaVersion).toBe(8);
    await expect(ledgerModule.createProspectiveIntegrationCapture({ initialUrl })).rejects.toMatchObject({ code: "ACQUISITION_WINDOW_NOT_AUTHORIZED" });
  });
});

// Disposable original transport history, built once and reused by the new refusal cases.
let barkBoxFixture;
const barkBoxURL = BARKBOX_DIAGNOSTIC_POLICY.initialUrl;
const barkBoxReceiptSuffix = ".barkbox-location-private.json";
async function barkBoxWindow() {
  if (!barkBoxFixture) {
    await refreshWindow();
    let extra = 48;
    const preceding = C249_TRANSPORT_POLICY.targets.filter(target => target.phase === "integration" && target.initialUrl !== barkBoxURL).slice(0, 72);
    for (const target of preceding) {
      const redirect = target.maximumStarts > 1 && extra > 0;
      if (redirect) extra -= 1;
      responses = redirect ? [{ status: 302, location: target.initialUrl }, { status: 200 }] : [{ status: 200 }];
      await (await refreshCapture(target.initialUrl)).run();
    }
    expect(extra).toBe(0);
    responses = [{ status: 301, location: "https://new-host.example/TEST-only" }];
    expect((await (await refreshCapture(barkBoxURL)).run()).stopScope).toBe("WINDOW");
    expect(readAcquisitionLedger(ledger).starts).toBe(1245);
    barkBoxFixture = { records: structuredClone(records), ledger: fs.readFileSync(ledger), journal: fs.readFileSync(journal),
      maxReceipt: fs.readFileSync(journal + ".max-location-private.json"),
      allTrailsReceipt: fs.readFileSync(journal + ".alltrails-get-location-private.json") };
  } else {
    fs.writeFileSync(ledger, barkBoxFixture.ledger, { mode: 0o600 });
    fs.writeFileSync(journal, barkBoxFixture.journal, { mode: 0o600 });
    fs.writeFileSync(journal + ".max-location-private.json", barkBoxFixture.maxReceipt, { mode: 0o600 });
    fs.writeFileSync(journal + ".alltrails-get-location-private.json", barkBoxFixture.allTrailsReceipt, { mode: 0o600 });
    records = structuredClone(barkBoxFixture.records);
  }
  const prior = records[5];
  time = Date.parse(prior.expiresAt) + 5000;
  records.push({ ...prior, schemaVersion: BARKBOX_DIAGNOSTIC_SCHEMA,
    windowId: "approved-prospective-freshness-window-C259-HEAD-TEST",
    approvalDecision: BARKBOX_DIAGNOSTIC_DECISION, baselineLines: 1245, baselineStarts: 1245,
    baselineSha256: hash(barkBoxFixture.ledger), operatingCeilingBefore: 1417,
    transportPolicySha256: BARKBOX_DIAGNOSTIC_POLICY_SHA256, diagnosticPolicySha256: BARKBOX_DIAGNOSTIC_POLICY_SHA256,
    approvedAt: new Date(time).toISOString(), effectiveFrom: new Date(time).toISOString(),
    expiresAt: new Date(time + 3600000).toISOString(),
    phaseMaxima: { integration: 1, registrationOnePay: 0, registrationPayPal: 0, anchor: 0, scoped: 0, scopedGroups: [0, 0] },
    refreshPredecessor: { windowId: prior.windowId, recordSha256: hash(canonical(prior)),
      journalPrefixBytes: barkBoxFixture.journal.length, journalPrefixSha256: hash(barkBoxFixture.journal) } });
  seen = []; responses = [];
}
const barkBoxCapture = (changes = {}) => ledgerModule.createProspectiveBarkBoxDiagnosticCaptureUnder({ root, records,
  initialUrl: barkBoxURL, clock: () => time, wait: async ms => { time += ms; }, ...changes });

describe("C259 inactive exact BarkBox diagnostic", () => {
  it("refuses inactive production and caller overrides before the ledger or network", async () => {
    const open = vi.spyOn(fs, "openSync");
    await expect(ledgerModule.createProspectiveBarkBoxDiagnosticCapture()).rejects.toMatchObject({ code: "ACQUISITION_WINDOW_NOT_AUTHORIZED" });
    await expect(ledgerModule.createProspectiveBarkBoxDiagnosticCapture({ root })).rejects.toThrow("no overrides");
    expect(open).not.toHaveBeenCalled(); expect(seen).toEqual([]);
  });

  it("charges one HEAD before DNS, protects Location, retains history and refuses repetition", { timeout: 450000 }, async () => {
    await barkBoxWindow();
    responses = [{ status: 301, location: "https://login.example/TEST_PRIVATE?nonce=TEST_PRIVATE_QUERY" }];
    const capture = await barkBoxCapture(), result = await capture.run();
    expect(result).toMatchObject({ status: 301, method: "HEAD", startsAdmitted: 1, redirectCount: 0,
      stopScope: "WINDOW", actualSourceAuthority: false, diagnostic: { followed: false,
        safeLocation: { scheme: "https", host: "login.example", path: "/[REDACTED]" } } });
    expect(JSON.stringify(result)).not.toContain("TEST_PRIVATE");
    expect(seen.filter(item => item.kind === "DNS").map(item => item.starts)).toEqual([1246]);
    expect(seen.filter(item => item.kind === "HTTPS").map(item => item.method)).toEqual(["HEAD"]);
    const receipt = journal + barkBoxReceiptSuffix;
    expect(fs.statSync(receipt).mode & 0o777).toBe(0o600);
    expect(hash(fs.readFileSync(receipt))).toBe(result.diagnostic.receiptSha256);
    expect(fs.readFileSync(ledger).subarray(0, barkBoxFixture.ledger.length)).toEqual(barkBoxFixture.ledger);
    expect(fs.readFileSync(journal).subarray(0, barkBoxFixture.journal.length)).toEqual(barkBoxFixture.journal);
    await expect(capture.run()).rejects.toThrow();
    await expect(barkBoxCapture().then(next => next.run())).rejects.toThrow();
    expect(readAcquisitionLedger(ledger).starts).toBe(1246);
    const history = inspectProspectiveWindowStartHistory(records[6], fs.readFileSync(ledger), A6_FRESHNESS_CAPACITY.ledgerPath, records);
    expect(history.windows.slice(-2).map(window => window.starts)).toEqual([121, 1]);
  });

  it.each([
    [undefined, "MISSING_LOCATION"], ["", "EMPTY_LOCATION"], [" \t", "EMPTY_LOCATION"],
    ["http://login.example/", "NON_HTTPS_LOCATION"], ["https:", "INVALID_LOCATION"],
    ["///login.example/", "INVALID_LOCATION"], ["https:\\login.example/", "INVALID_LOCATION"],
    ["/malformed%ZZ", "INVALID_LOCATION"],
  ])(
    "holds an unusable Location without substituting the original route (%s)", { timeout: 450000 }, async (location, reason) => {
      await barkBoxWindow();
      responses = [{ status: 301, location }];
      const result = await (await barkBoxCapture()).run();
      expect(result.diagnostic).toMatchObject({ reason, safeLocation: null, followed: false });
      expect(seen.filter(item => item.kind === "HTTPS").length).toBe(1);
      expect(readAcquisitionLedger(ledger).starts).toBe(1246);
    });

  it("rejects an expired window, wrong predecessor and drifted prefix before another START", { timeout: 450000 }, async () => {
    await barkBoxWindow();
    await expect(barkBoxCapture({ initialUrl })).rejects.toThrow();
    const original = records[6];
    records[6] = { ...original, refreshPredecessor: { ...original.refreshPredecessor, recordSha256: "0".repeat(64) } };
    await expect(barkBoxCapture()).rejects.toThrow();
    records[6] = { ...original, refreshPredecessor: { ...original.refreshPredecessor, journalPrefixSha256: "0".repeat(64) } };
    await expect(barkBoxCapture().then(next => next.run())).rejects.toThrow();
    records[6] = original; time = Date.parse(original.expiresAt);
    await expect(barkBoxCapture().then(next => next.run())).rejects.toThrow();
    expect(seen).toEqual([]); expect(fs.readFileSync(ledger)).toEqual(barkBoxFixture.ledger);
  });
});

let completionFixture;
async function completionWindow() {
  if (!completionFixture) {
    await barkBoxWindow();
    const entries = fs.readFileSync(journal, "utf8").trimEnd().split("\n").map(JSON.parse);
    const wix = entries.find(item => item.type === "CLAIM" && item.windowId === records[5].windowId && item.initialUrl === C260_WIX_URL);
    const terminal = entries.filter(item => item.type === "RESPONSE" && item.attemptId === wix.attemptId).at(-1);
    terminal.status = 404;
    const prefix = Buffer.from(entries.map(item => JSON.stringify(item)).join("\n") + "\n");
    fs.writeFileSync(journal, prefix);
    records[6].refreshPredecessor.journalPrefixBytes = prefix.length;
    records[6].refreshPredecessor.journalPrefixSha256 = hash(prefix);
    responses = [{ status: 403 }];
    await (await barkBoxCapture()).run();
    completionFixture = { ledger: fs.readFileSync(ledger), journal: fs.readFileSync(journal), records: structuredClone(records),
      receipts: [".max-location-private.json", ".alltrails-get-location-private.json", barkBoxReceiptSuffix]
        .map(suffix => [suffix, fs.readFileSync(journal + suffix)]) };
  } else {
    fs.writeFileSync(ledger, completionFixture.ledger, { mode: 0o600 });
    fs.writeFileSync(journal, completionFixture.journal, { mode: 0o600 });
    for (const [suffix, bytes] of completionFixture.receipts) fs.writeFileSync(journal + suffix, bytes, { mode: 0o600 });
    records = structuredClone(completionFixture.records);
  }
  const { ledger: lb, journal: jb } = completionFixture, prior = records[6];
  const cap = C260_COMPLETION_CAPACITY;
  time = Date.parse(prior.expiresAt) + 5000;
  const now = new Date(time).toISOString();
  records.push({ ...records[5], schemaVersion: C260_COMPLETION_SCHEMA,
    windowId: "approved-prospective-freshness-window-C260-COMPLETION-TEST",
    approvalDecision: C260_COMPLETION_DECISION, baselineLines: cap.baselineLines, baselineStarts: cap.baselineStarts,
    baselineSha256: hash(lb), operatingCeilingBefore: cap.operatingCeilingBefore,
    operatingCeiling: cap.operatingCeiling, globalCeiling: cap.globalCeiling,
    capacityPolicySha256: C260_COMPLETION_CAPACITY_SHA256, transportPolicySha256: C260_TRANSPORT_POLICY_SHA256,
    approvedAt: now, effectiveFrom: now, expiresAt: new Date(time + 3600000).toISOString(),
    phaseMaxima: { ...records[5].phaseMaxima, integration: cap.integrationMaximum },
    refreshPredecessor: { windowId: prior.windowId, recordSha256: hash(canonical(prior)),
      journalPrefixBytes: jb.length, journalPrefixSha256: hash(jb) } });
  seen = []; responses = [];
}

function seedCompletionFirstHop(target, index, nextUrl = null, finishRedirect = false) {
  const window = records.at(-1), recordSha256 = hash(canonical(window));
  const policySha256 = prospectiveWindowPolicySha256(window);
  const { initialUrl, method } = target, attemptId = (index + 1).toString(16).padStart(32, "f");
  const settle = (ordinal, url, next) => {
    const at = new Date(time += 5000).toISOString(), base = { at, windowId: window.windowId, recordSha256 };
    const row = { type: "START", at, host: new URL(url).hostname,
      campaign: "prospective-integration/v1:" + window.windowId + ":" + hash(initialUrl), transport: "accounted:" + attemptId + ":" + ordinal,
      acquisition: { schemaVersion: 1, windowId: window.windowId, recordSha256, phase: "integration", initialUrl, url, method, attemptId, ordinal, policySha256 } };
    fs.appendFileSync(ledger, JSON.stringify(row) + "\n");
    fs.appendFileSync(journal, [
      ...(ordinal === 1 ? [{ type: "CLAIM", ...base, attemptId, initialUrl }] : []),
      { type: "REQUEST", ...base, record: row },
      { type: "RESPONSE", ...base, attemptId, ordinal, status: next === null ? 200 : 302, nextUrl: next },
    ].map(item => JSON.stringify(item)).join("\n") + "\n");
  };
  settle(1, initialUrl, nextUrl);
  if (finishRedirect) settle(2, nextUrl, null);
}

function seedCompletionSettlements() {
  for (const [index, target] of C260_TRANSPORT_POLICY.targets.slice(0, 64).entries())
    seedCompletionFirstHop(target, index);
}

function installCompletionArtifact(eligibility) {
  const prior = JSON.parse(gunzipSync(fs.readFileSync(new URL("./test-fixtures/retained-evidence/prospective-transport-method-observations.json.gz", import.meta.url))));
  const settled = new Map([...eligibility.completion.retained, eligibility.completion.barkBox, ...eligibility.settledTargets]
    .map(item => [item.initialUrl, item]));
  prior.observations = prior.observations.map(item => {
    const proof = settled.get(item.url);
    if (!proof) return { ...item, observedAt: "2026-01-01T00:00:00.000Z" };
    const { privateProvenanceSha256: _old, ...base } = item;
    return { ...base, observedAt: proof.settledAt, method: proof.method, httpStatus: proof.status,
      reachability: classifyHttpStatus(proof.status), finalUrl: proof.finalUrl === null ? null : redactCancellationObservationUrl(proof.finalUrl),
      finalHost: proof.finalHost, redirectCount: proof.redirectCount, redirectHosts: proof.redirectHosts,
      ...(proof.privateProvenanceSha256 ? { privateProvenanceSha256: proof.privateProvenanceSha256 } : {}) };
  });
  fs.copyFileSync(new URL("../public/data/catalog.json", import.meta.url), path.join(root, "TEST-catalog.json"));
  fs.copyFileSync(new URL("../catalog/surface-contract.json", import.meta.url), path.join(root, "TEST-surface-contract.json"));
  const file = path.join(root, "TEST-cancellation-observations.json");
  fs.writeFileSync(file, JSON.stringify(prior), { mode: 0o600 });
  return file;
}

describe("C260 exact inactive source completion", () => {
  it("preserves exact scope and refuses absent or broadened recorded authority", async () => {
    expect(C260_TRANSPORT_POLICY.targets).toHaveLength(65);
    const wix = C260_TRANSPORT_POLICY.targets.find(item => item.initialUrl === C260_WIX_URL);
    expect(wix).toMatchObject({ method: "GET", maximumStarts: 2, allowedRedirectHosts: ["manage.wix.com", "users.wix.com"] });
    expect(C260_TRANSPORT_POLICY.targets.some(item => item.initialUrl === barkBoxURL)).toBe(false);
    expect(C260_COMPLETION_CAPACITY).toMatchObject({ integrationMaximum: 117, integrationMaximumFinalStarts: 1363,
      operatingCeiling: 1419, globalCeiling: 1502, reservationStarts: 103 });
    const open = vi.spyOn(fs, "openSync");
    await expect(ledgerModule.createProspectiveIntegrationCapture({ initialUrl: C260_WIX_URL }))
      .rejects.toMatchObject({ code: "ACQUISITION_WINDOW_NOT_AUTHORIZED" });
    expect(() => requireRecordedCompletionOperatorContext(Object.freeze({}))).toThrow(/fixed writer/u);
    expect(open).not.toHaveBeenCalled(); expect(seen).toEqual([]);
  });

  it("charges Wix GET hops, stops only its 403, and preserves the whole-window 429 stop", { timeout: 450000 }, async () => {
    await completionWindow();
    const window = records[7], consumer = Buffer.from("test consumer"), operator = Buffer.from("test operator");
    const adoption = { recordSha256: hash(canonical(window)), approvalReceiptSha256: window.approvalReceiptSha256,
      consumerSha256: hash(consumer), operatorSha256: hash(operator), priorArtifactSha256: "c".repeat(64) };
    expect(validateCompletionAdoptionMetadata(records, [adoption], consumer, operator)).toMatchObject({ executionAuthority: false });
    expect(() => validateCompletionAdoptionMetadata(records, [adoption], consumer, Buffer.from("changed"))).toThrow();
    expect(() => validateProspectiveWindowRecords([...records.slice(0, 7), { ...window, phaseMaxima: { ...window.phaseMaxima, integration: 118 } }])).toThrow();
    const exactExpiry = Date.parse(window.effectiveFrom) + 7200000;
    expect(validateProspectiveWindowRecords([...records.slice(0, 7), { ...window, expiresAt: new Date(exactExpiry).toISOString() }])).toHaveLength(8);
    expect(() => validateProspectiveWindowRecords([...records.slice(0, 7), { ...window, expiresAt: new Date(exactExpiry + 1).toISOString() }])).toThrow();
    await expect(refreshCapture(barkBoxURL).then(permit => permit.run())).rejects.toThrow();
    expect(seen).toEqual([]);
    const wix = await refreshCapture(C260_WIX_URL);
    expect(wix.eligibility()).toMatchObject({ completion: { remainingStarts: 117,
      barkBox: { status: 403, method: "HEAD", redirectCount: 0 } }, settledTargets: [] });
    responses = [{ status: 302, location: "https://users.wix.com/TEST" }, { status: 403 }];
    expect(await wix.run()).toMatchObject({ method: "GET", startsAdmitted: 2, stopScope: "TARGET" });
    const next = C260_TRANSPORT_POLICY.targets[0].initialUrl;
    responses = [{ status: 429 }];
    expect(await (await refreshCapture(next)).run()).toMatchObject({ status: 429, stopScope: "WINDOW" });
    await expect(refreshCapture(C260_TRANSPORT_POLICY.targets[1].initialUrl).then(permit => permit.run())).rejects.toThrow();
    expect(seen.filter(item => item.kind === "DNS").map(item => item.starts)).toEqual([1247, 1248, 1249]);
    expect(seen.filter(item => item.kind === "HTTPS").slice(0, 2).map(item => item.method)).toEqual(["GET", "GET"]);
    expect(fs.readFileSync(journal).subarray(0, completionFixture.journal.length)).toEqual(completionFixture.journal);
    expect(fs.readFileSync(ledger).subarray(0, completionFixture.ledger.length)).toEqual(completionFixture.ledger);
  });

  it("writes only the last accounted Wix result and proves the exact current union read-only", { timeout: 450000 }, async () => {
    await completionWindow();
    seedCompletionSettlements();
    const eligibility = (await refreshCapture(C260_WIX_URL)).eligibility();
    const artifact = installCompletionArtifact(eligibility);
    const verify = () => verifySettledCancellationUnion({ records, ledgerBytes: fs.readFileSync(ledger), journalPath: journal,
      catalogBytes: fs.readFileSync(path.join(root, "TEST-catalog.json")), contractBytes: fs.readFileSync(path.join(root, "TEST-surface-contract.json")),
      artifactBytes: fs.readFileSync(artifact), observedNow: time });
    expect(verify).toThrow();
    const before = JSON.parse(fs.readFileSync(artifact));
    const input = { root, records, clock: () => time, wait: async ms => { time += ms; } };
    responses = [{ status: 200 }];
    expect(await refreshTestCancellationObservations(input)).toMatchObject({ state: "COMPLETE", attempted: 1, startsAdmitted: 1,
      acquisitionMode: "TEST_NO_SOURCE_AUTHORITY" });
    const after = JSON.parse(fs.readFileSync(artifact));
    expect(after.observations.filter(item => item.url !== C260_WIX_URL)).toEqual(before.observations.filter(item => item.url !== C260_WIX_URL));
    expect(verify()).toMatchObject({ targetCount: 137, baselineStarts: 1311, sourceStarts: 65, executionAuthority: false });
    after.observations.find(item => item.url === barkBoxURL).observedAt = new Date(time).toISOString();
    fs.writeFileSync(artifact, JSON.stringify(after));
    expect(verify).toThrow();
    expect(seen.filter(item => item.kind === "HTTPS").map(item => item.method)).toEqual(["GET"]);
  });

  it("settles malformed Wix redirect as a durable whole-window stop after one GET", { timeout: 450000 }, async () => {
    await completionWindow();
    responses = [{ status: 301, location: "https:" }];
    expect(await (await refreshCapture(C260_WIX_URL)).run())
      .toMatchObject({ method: "GET", startsAdmitted: 1, redirectCount: 0, stopScope: "WINDOW" });
    expect(() => JSON.parse(fs.readFileSync(journal, "utf8").trimEnd().split("\n").at(-1))).not.toThrow();
    const terminal = JSON.parse(fs.readFileSync(journal, "utf8").trimEnd().split("\n").at(-1));
    expect(terminal).toMatchObject({ type: "RESPONSE", status: 301, nextUrl: null });
    await expect(refreshCapture(C260_TRANSPORT_POLICY.targets[0].initialUrl).then(permit => permit.run())).rejects.toThrow();
    expect(seen.filter(item => item.kind === "DNS").map(item => item.starts)).toEqual([1247]);
  });

  it("refuses another target when a settled redirect still needs its original permit", { timeout: 450000 }, async () => {
    await completionWindow();
    const wix = C260_TRANSPORT_POLICY.targets.find(item => item.initialUrl === C260_WIX_URL);
    seedCompletionFirstHop(wix, 0, "https://users.wix.com/TEST");
    const other = C260_TRANSPORT_POLICY.targets[0].initialUrl;
    await expect(refreshCapture(other).then(permit => permit.run())).rejects.toThrow(/another completion attempt is unfinished/u);
    expect(readAcquisitionLedger(ledger).starts).toBe(1247);
    expect(seen).toEqual([]);
  });

  it("refuses the next START if input changes immediately after the preceding artifact readback", { timeout: 450000 }, async () => {
    await completionWindow();
    installCompletionArtifact((await refreshCapture(C260_WIX_URL)).eligibility());
    const contract = path.join(root, "TEST-surface-contract.json");
    const realWrite = auditModule.writeCancellationObservationArtifactAtomically, realRead = fs.readFileSync;
    let afterWrite = false;
    vi.spyOn(auditModule, "writeCancellationObservationArtifactAtomically").mockImplementation((...args) => {
      realWrite(...args);
      afterWrite = true;
    });
    vi.spyOn(fs, "readFileSync").mockImplementation((file, ...args) => {
      const bytes = realRead(file, ...args);
      if (afterWrite && typeof file === "number") {
        afterWrite = false;
        fs.appendFileSync(contract, "\n");
      }
      return bytes;
    });
    responses = [{ status: 200 }];
    await expect(refreshTestCancellationObservations({ root, records, clock: () => time, wait: async ms => { time += ms; } }))
      .rejects.toThrow(/input changed/u);
    expect(readAcquisitionLedger(ledger).starts).toBe(1247);
    expect(seen.filter(item => item.kind === "DNS").map(item => item.starts)).toEqual([1247]);
  });
});

let wixLastFixture;
async function wixLastWindow() {
  if (!wixLastFixture) {
    await completionWindow();
    responses = [{ status: 302, location: "https://users.wix.com/TEST-FIRST" },
      { status: 302, location: "https://users.wix.com/TEST-SECOND" }];
    expect(await (await refreshCapture(C260_WIX_URL)).run()).toMatchObject({ startsAdmitted: 2, stopScope: "WINDOW" });
    wixLastFixture = { ledger: fs.readFileSync(ledger), journal: fs.readFileSync(journal),
      records: structuredClone(records), time, receipts: completionFixture.receipts };
  } else {
    fs.writeFileSync(ledger, wixLastFixture.ledger, { mode: 0o600 });
    fs.writeFileSync(journal, wixLastFixture.journal, { mode: 0o600 });
    for (const [suffix, bytes] of wixLastFixture.receipts) fs.writeFileSync(journal + suffix, bytes, { mode: 0o600 });
    records = structuredClone(wixLastFixture.records);
  }
  const { ledger: lb, journal: jb } = wixLastFixture, prior = records[7], cap = C261_COMPLETION_CAPACITY;
  time = wixLastFixture.time + 5000;
  const now = new Date(time).toISOString();
  records.push({ ...prior, schemaVersion: C261_COMPLETION_SCHEMA,
    windowId: "approved-prospective-freshness-window-C261-WIX-LAST-TEST", approvalDecision: C261_COMPLETION_DECISION,
    baselineLines: cap.baselineLines, baselineStarts: cap.baselineStarts, baselineSha256: hash(lb),
    operatingCeilingBefore: cap.operatingCeilingBefore, operatingCeiling: cap.operatingCeiling, globalCeiling: cap.globalCeiling,
    capacityPolicySha256: C261_COMPLETION_CAPACITY_SHA256, transportPolicySha256: C261_TRANSPORT_POLICY_SHA256,
    approvedAt: now, effectiveFrom: now, expiresAt: new Date(time + 7200000).toISOString(),
    phaseMaxima: { ...prior.phaseMaxima, integration: cap.integrationMaximum },
    refreshPredecessor: { windowId: prior.windowId, recordSha256: hash(canonical(prior)),
      journalPrefixBytes: jb.length, journalPrefixSha256: hash(jb) } });
  seen = []; responses = [];
}

describe("C261 exact Wix-last source successor", () => {
  it("defers Wix until the last untouched target is written, then proves all 137 exact observations", { timeout: 450000 }, async () => {
    await wixLastWindow();
    expect(C261_TRANSPORT_POLICY.targets.slice(0, 64)).toEqual(C260_TRANSPORT_POLICY.targets.slice(0, 64));
    expect(C261_TRANSPORT_POLICY.targets.at(-1)).toMatchObject({ initialUrl: C260_WIX_URL,
      method: "GET", maximumStarts: 6, allowedRedirectHosts: ["manage.wix.com", "users.wix.com"] });
    await expect(refreshCapture(C260_WIX_URL).then(permit => permit.run())).rejects.toThrow(/64 settled targets/u);
    expect(seen).toEqual([]);
    const targets = C261_TRANSPORT_POLICY.targets.slice(0, 64);
    for (const [index, target] of targets.slice(0, -1).entries()) seedCompletionFirstHop(target, index);
    const artifact = installCompletionArtifact((await refreshCapture(targets.at(-1).initialUrl)).eligibility());
    responses = [{ status: 200 }, { status: 403 }];
    expect(await refreshTestCancellationObservations({ root, records, clock: () => time, wait: async ms => { time += ms; } }))
      .toMatchObject({ state: "COMPLETE", attempted: 2, startsAdmitted: 2, acquisitionMode: "TEST_NO_SOURCE_AUTHORITY" });
    expect(seen.filter(item => item.kind === "HTTPS").map(item => item.url.toString())).toEqual([targets.at(-1).initialUrl, C260_WIX_URL]);
    const proof = verifySettledCancellationUnion({ records, ledgerBytes: fs.readFileSync(ledger), journalPath: journal,
      catalogBytes: fs.readFileSync(path.join(root, "TEST-catalog.json")), contractBytes: fs.readFileSync(path.join(root, "TEST-surface-contract.json")),
      artifactBytes: fs.readFileSync(artifact), observedNow: time });
    expect(proof).toMatchObject({ targetCount: 137, baselineStarts: 1313, sourceStarts: 65, executionAuthority: false });
    expect(fs.readFileSync(journal).subarray(0, wixLastFixture.journal.length)).toEqual(wixLastFixture.journal);
    expect(fs.readFileSync(ledger).subarray(0, wixLastFixture.ledger.length)).toEqual(wixLastFixture.ledger);
  });

  it("holds the 116th untouched START and keeps the Wix reservation unavailable to it", { timeout: 450000 }, async () => {
    await wixLastWindow();
    const targets = C261_TRANSPORT_POLICY.targets.slice(0, 64);
    for (const [index, target] of targets.slice(0, -1).entries()) {
      const redirect = index < 52 ? new URL(target.initialUrl) : null;
      if (redirect) redirect.searchParams.set("C261_TEST_HOP", "2");
      seedCompletionFirstHop(target, index, redirect?.toString() ?? null, Boolean(redirect));
    }
    expect(readAcquisitionLedger(ledger).starts).toBe(1363);
    await expect(refreshCapture(targets.at(-1).initialUrl).then(permit => permit.run())).rejects.toThrow(/untouched aggregate ceiling/u);
    await expect(refreshCapture(C260_WIX_URL).then(permit => permit.run())).rejects.toThrow(/64 settled targets/u);
    expect(readAcquisitionLedger(ledger).starts).toBe(1363); expect(seen).toEqual([]);
  });

  it("binds one private terminal Wix Location to a durable stop at hop six", { timeout: 450000 }, async () => {
    await wixLastWindow();
    seedCompletionSettlements();
    const privateLocation = "https://redirect.example.com/TEST_PRIVATE_PATH?nonce=TEST_PRIVATE_VALUE";
    responses = Array.from({ length: 5 }, (_, i) => ({ status: 302, location: "https://users.wix.com/TEST_HOP_" + (i + 1) }))
      .concat({ status: 302, location: privateLocation });
    const result = await (await refreshCapture(C260_WIX_URL)).run();
    expect(result).toMatchObject({ method: "GET", startsAdmitted: 6, redirectCount: 5, stopScope: "WINDOW",
      diagnostic: { followed: false, safeLocation: { scheme: "https", host: "redirect.example.com", path: "/[REDACTED]" } } });
    expect(JSON.stringify(result)).not.toContain("TEST_PRIVATE");
    expect(seen.filter(item => item.kind === "HTTPS").every(item => item.method === "GET")).toBe(true);
    expect(seen.filter(item => item.kind === "DNS").map(item => item.starts)).toEqual([1313, 1314, 1315, 1316, 1317, 1318]);
    const sidecar = journal + ".wix-terminal-location-private.json", sidecarBytes = fs.readFileSync(sidecar);
    expect(fs.statSync(sidecar).mode & 0o777).toBe(0o600);
    expect(hash(sidecarBytes)).toBe(result.diagnostic.receiptSha256);
    expect(Buffer.from(JSON.parse(sidecarBytes).rawLocationBase64, "base64").toString()).toBe(privateLocation);
    const terminal = fs.readFileSync(journal, "utf8").trimEnd().split("\n").slice(-2).map(JSON.parse);
    expect(terminal.map(item => item.type)).toEqual(["STOP", "DIAGNOSTIC_RESPONSE"]);
    expect(terminal[1]).toMatchObject({ nextUrl: null, receiptSha256: result.diagnostic.receiptSha256 });
    await expect(refreshCapture(C260_WIX_URL).then(permit => permit.run())).rejects.toThrow(/whole window stopped/u);
    expect(readAcquisitionLedger(ledger).starts).toBe(1318);
  });
});

let post429Fixture;
async function post429Window() {
  if (!post429Fixture) {
    await wixLastWindow();
    responses = [{ status: 301, location: "https://shop.bodi.com/TEST" },
      { status: 301, location: "https://www.bodi.com/TEST" }, { status: 429 }];
    expect(await (await refreshCapture(C263_SETTLED_429_URL)).run()).toMatchObject({ status: 429, startsAdmitted: 3, stopScope: "WINDOW" });
    post429Fixture = { ledger: fs.readFileSync(ledger), journal: fs.readFileSync(journal),
      records: structuredClone(records), time, receipts: wixLastFixture.receipts };
  } else {
    fs.writeFileSync(ledger, post429Fixture.ledger, { mode: 0o600 });
    fs.writeFileSync(journal, post429Fixture.journal, { mode: 0o600 });
    for (const [suffix, bytes] of post429Fixture.receipts) fs.writeFileSync(journal + suffix, bytes, { mode: 0o600 });
    records = structuredClone(post429Fixture.records);
  }
  const prior = records[8], cap = C263_COMPLETION_CAPACITY;
  time = post429Fixture.time + 5000;
  const now = new Date(time).toISOString();
  records.push({ ...prior, schemaVersion: C263_COMPLETION_SCHEMA,
    windowId: "approved-prospective-freshness-window-C263-POST429-TEST", approvalDecision: C263_COMPLETION_DECISION,
    baselineLines: cap.baselineLines, baselineStarts: cap.baselineStarts, baselineSha256: hash(post429Fixture.ledger),
    operatingCeilingBefore: cap.operatingCeilingBefore, operatingCeiling: cap.operatingCeiling, globalCeiling: cap.globalCeiling,
    capacityPolicySha256: C263_COMPLETION_CAPACITY_SHA256, transportPolicySha256: C263_TRANSPORT_POLICY_SHA256,
    approvedAt: now, effectiveFrom: now, expiresAt: new Date(time + 7200000).toISOString(),
    phaseMaxima: { ...prior.phaseMaxima, integration: cap.integrationMaximum },
    refreshPredecessor: { windowId: prior.windowId, recordSha256: hash(canonical(prior)),
      journalPrefixBytes: post429Fixture.journal.length, journalPrefixSha256: hash(post429Fixture.journal) } });
  seen = []; responses = [];
}

describe("C263 exact successor after retained429 stop", () => {
  it("excludes the settled429 target/hosts, preserves STOP, and requires63 completed targets before Wix", { timeout: 450000 }, async () => {
    await post429Window();
    expect(C263_TRANSPORT_POLICY.targets).toHaveLength(64);
    expect(C263_TRANSPORT_POLICY.targets.slice(0, -1)).toEqual(C261_TRANSPORT_POLICY.targets.slice(0, -1)
      .filter(target => target.initialUrl !== C263_SETTLED_429_URL));
    expect(C263_TRANSPORT_POLICY.targets.some(target => target.allowedRedirectHosts.some(host => C263_EXCLUDED_429_HOSTS.includes(host)))).toBe(false);
    expect(C263_COMPLETION_CAPACITY).toMatchObject({ baselineStarts: 1251, operatingCeiling: 1425, globalCeiling: 1508,
      integrationMaximum: 118, untouchedMaximum: 112, wixMaximum: 6 });
    await expect(refreshCapture(C263_SETTLED_429_URL).then(permit => permit.run())).rejects.toThrow();
    await expect(refreshCapture(C260_WIX_URL).then(permit => permit.run())).rejects.toThrow(/63 settled targets/u);
    expect(seen).toEqual([]);
    const target = C263_TRANSPORT_POLICY.targets[0];
    const eligibility = (await refreshCapture(target.initialUrl)).eligibility();
    expect(eligibility.completion.retained).toHaveLength(72);
    expect(eligibility.completion.retained.find(item => item.initialUrl === C263_SETTLED_429_URL))
      .toMatchObject({ status: 429, method: "HEAD", redirectCount: 2, redirectHosts: C263_EXCLUDED_429_HOSTS });
    responses = [{ status: 429 }];
    expect(await (await refreshCapture(target.initialUrl)).run()).toMatchObject({ status: 429, startsAdmitted: 1, stopScope: "WINDOW" });
    await expect(refreshCapture(C263_TRANSPORT_POLICY.targets[1].initialUrl).then(permit => permit.run())).rejects.toThrow(/whole window stopped/u);
    expect(readAcquisitionLedger(ledger).starts).toBe(1252);
    expect(fs.readFileSync(journal).subarray(0, post429Fixture.journal.length)).toEqual(post429Fixture.journal);
  });

  it("retains the original429 occurrence while finishing the exact137 observation union", { timeout: 450000 }, async () => {
    await post429Window();
    const targets = C263_TRANSPORT_POLICY.targets.slice(0, -1);
    for (const [index, target] of targets.slice(0, -1).entries()) seedCompletionFirstHop(target, index);
    const artifact = installCompletionArtifact((await refreshCapture(targets.at(-1).initialUrl)).eligibility());
    const initial = JSON.parse(fs.readFileSync(artifact)).observations.find(item => item.url === C263_SETTLED_429_URL);
    responses = [{ status: 200 }, { status: 403 }];
    expect(await refreshTestCancellationObservations({ root, records, clock: () => time, wait: async ms => { time += ms; } }))
      .toMatchObject({ state: "COMPLETE", attempted: 2, startsAdmitted: 2, acquisitionMode: "TEST_NO_SOURCE_AUTHORITY" });
    expect(JSON.parse(fs.readFileSync(artifact)).observations.find(item => item.url === C263_SETTLED_429_URL)).toEqual(initial);
    const proof = verifySettledCancellationUnion({ records, ledgerBytes: fs.readFileSync(ledger), journalPath: journal,
      catalogBytes: fs.readFileSync(path.join(root, "TEST-catalog.json")), contractBytes: fs.readFileSync(path.join(root, "TEST-surface-contract.json")),
      artifactBytes: fs.readFileSync(artifact), observedNow: time });
    expect(proof).toMatchObject({ targetCount: 137, baselineStarts: 1315, sourceStarts: 64, executionAuthority: false });
    expect(seen.filter(item => item.kind === "HTTPS").map(item => item.url.toString())).toEqual([targets.at(-1).initialUrl, C260_WIX_URL]);
  });

  it("refuses the113th ordinary START and protects the separate Wix-six allowance", { timeout: 450000 }, async () => {
    await post429Window();
    const targets = C263_TRANSPORT_POLICY.targets.slice(0, -1);
    for (const [index, target] of targets.slice(0, -1).entries()) {
      const redirect = index < 50 ? new URL(target.initialUrl) : null;
      if (redirect) redirect.searchParams.set("C263_TEST_HOP", "2");
      seedCompletionFirstHop(target, index, redirect?.toString() ?? null, Boolean(redirect));
    }
    expect(readAcquisitionLedger(ledger).starts).toBe(1363);
    await expect(refreshCapture(targets.at(-1).initialUrl).then(permit => permit.run())).rejects.toThrow(/untouched aggregate ceiling/u);
    await expect(refreshCapture(C260_WIX_URL).then(permit => permit.run())).rejects.toThrow(/63 settled targets/u);
    expect(seen).toEqual([]);expect(readAcquisitionLedger(ledger).starts).toBe(1363);
  });

  it("retains one Wix terminal Location privately while preserving prior429 and all112+6 limits", { timeout: 450000 }, async () => {
    await post429Window();
    for (const [index, target] of C263_TRANSPORT_POLICY.targets.slice(0, -1).entries()) seedCompletionFirstHop(target, index);
    const privateLocation = "https://redirect.example.com/TEST_PRIVATE_C263?nonce=TEST_PRIVATE";
    responses = Array.from({ length: 5 }, (_, i) => ({ status: 302, location: "https://users.wix.com/TEST_C263_" + (i + 1) }))
      .concat({ status: 302, location: privateLocation });
    const result = await (await refreshCapture(C260_WIX_URL)).run();
    expect(result).toMatchObject({ startsAdmitted: 6, method: "GET", redirectCount: 5, stopScope: "WINDOW",
      diagnostic: { followed: false, safeLocation: { host: "redirect.example.com", path: "/[REDACTED]" } } });
    expect(JSON.stringify(result)).not.toContain("TEST_PRIVATE");
    const file = journal + ".wix-terminal-location-private.json";
    expect(hash(fs.readFileSync(file))).toBe(result.diagnostic.receiptSha256);
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    await expect(refreshCapture(C260_WIX_URL).then(permit => permit.run())).rejects.toThrow(/whole window stopped/u);
    expect(readAcquisitionLedger(ledger).starts).toBe(1320);
  });
});

let finalTwoFixture;
async function finalTwoWindow() {
  if (!finalTwoFixture) {
    await post429Window();
    for (const [index, target] of C263_TRANSPORT_POLICY.targets.slice(0, -2).entries()) {
      const next = index < 50 ? new URL(target.initialUrl) : null;
      if (next) next.searchParams.set("C265_TEST_PRIOR_HOP", "2");
      seedCompletionFirstHop(target, index, next?.toString() ?? null, Boolean(next));
    }
    expect(readAcquisitionLedger(ledger).starts).toBe(1363);
    finalTwoFixture = { ledger: fs.readFileSync(ledger), journal: fs.readFileSync(journal),
      records: structuredClone(records), time, receipts: post429Fixture.receipts };
  } else {
    fs.writeFileSync(ledger, finalTwoFixture.ledger, { mode: 0o600 });
    fs.writeFileSync(journal, finalTwoFixture.journal, { mode: 0o600 });
    for (const [suffix, bytes] of finalTwoFixture.receipts) fs.writeFileSync(journal + suffix, bytes, { mode: 0o600 });
    records = structuredClone(finalTwoFixture.records);
  }
  const prior = records[9], cap = C265_COMPLETION_CAPACITY;
  time = finalTwoFixture.time + 5000;
  const now = new Date(time).toISOString();
  records.push({ ...prior, schemaVersion: C265_COMPLETION_SCHEMA,
    windowId: "approved-prospective-freshness-window-C265-FINAL-TWO-TEST", approvalDecision: C265_COMPLETION_DECISION,
    baselineLines: cap.baselineLines, baselineStarts: cap.baselineStarts, baselineSha256: hash(finalTwoFixture.ledger),
    operatingCeilingBefore: cap.operatingCeilingBefore, operatingCeiling: cap.operatingCeiling, globalCeiling: cap.globalCeiling,
    capacityPolicySha256: C265_COMPLETION_CAPACITY_SHA256, transportPolicySha256: C265_TRANSPORT_POLICY_SHA256,
    approvedAt: now, effectiveFrom: now, expiresAt: new Date(time + 7200000).toISOString(),
    phaseMaxima: { ...prior.phaseMaxima, integration: cap.integrationMaximum },
    refreshPredecessor: { windowId: prior.windowId, recordSha256: hash(canonical(prior)),
      journalPrefixBytes: finalTwoFixture.journal.length, journalPrefixSha256: hash(finalTwoFixture.journal) } });
  seen = []; responses = [];
}

describe("C265 final-two successor after settled ordinary cap", () => {
  it("admits only YMCA then Wix under full per-target maxima without reviving prior authority", { timeout: 450000 }, async () => {
    await finalTwoWindow();
    expect(C265_TRANSPORT_POLICY.targets).toEqual(C263_TRANSPORT_POLICY.targets.slice(-2));
    expect(C265_COMPLETION_CAPACITY).toMatchObject({ baselineStarts: 1363, integrationMaximum: 12,
      integrationMaximumFinalStarts: 1375, operatingCeiling: 1431, globalCeiling: 1514, untouchedMaximum: 6, wixMaximum: 6 });
    const retained = (await refreshCapture(C265_YMCA_URL)).eligibility().completion.retained;
    expect(retained).toHaveLength(134);
    expect(new Set(retained.map(item => item.initialUrl)).size).toBe(134);
    for (const url of [C260_WIX_URL, C263_SETTLED_429_URL, C263_TRANSPORT_POLICY.targets[0].initialUrl])
      await expect(refreshCapture(url).then(permit => permit.run())).rejects.toThrow();
    expect(seen).toEqual([]); expect(readAcquisitionLedger(ledger).starts).toBe(1363);
  });

  it("completes the original137 union using all12 permitted STARTs and preserves135 exact retained observations", { timeout: 450000 }, async () => {
    await finalTwoWindow();
    const artifact = installCompletionArtifact((await refreshCapture(C265_YMCA_URL)).eligibility());
    const prior = JSON.parse(fs.readFileSync(artifact)).observations.filter(item => ![C265_YMCA_URL, C260_WIX_URL].includes(item.url));
    responses = Array.from({ length: 5 }, (_, i) => ({ status: 302, location: "https://www.ymca.org/TEST_C265_" + (i + 1) }))
      .concat({ status: 200 }, Array.from({ length: 5 }, (_, i) => ({ status: 302, location: "https://users.wix.com/TEST_C265_" + (i + 1) })), { status: 403 });
    expect(await refreshTestCancellationObservations({ root, records, clock: () => time, wait: async ms => { time += ms; } }))
      .toMatchObject({ state: "COMPLETE", attempted: 2, startsAdmitted: 12, acquisitionMode: "TEST_NO_SOURCE_AUTHORITY" });
    const result = JSON.parse(fs.readFileSync(artifact));
    expect(result.observations.filter(item => ![C265_YMCA_URL, C260_WIX_URL].includes(item.url))).toEqual(prior);
    expect(verifySettledCancellationUnion({ records, ledgerBytes: fs.readFileSync(ledger), journalPath: journal,
      catalogBytes: fs.readFileSync(path.join(root, "TEST-catalog.json")), contractBytes: fs.readFileSync(path.join(root, "TEST-surface-contract.json")),
      artifactBytes: fs.readFileSync(artifact), observedNow: time }))
      .toMatchObject({ targetCount: 137, baselineStarts: 1375, sourceStarts: 12, executionAuthority: false });
    expect(seen.filter(item => item.kind === "HTTPS").map(item => item.method)).toEqual([...Array(6).fill("HEAD"), ...Array(6).fill("GET")]);
    expect(readAcquisitionLedger(ledger).starts).toBe(1375);
    expect(fs.readFileSync(ledger).subarray(0, finalTwoFixture.ledger.length)).toEqual(finalTwoFixture.ledger);
    expect(fs.readFileSync(journal).subarray(0, finalTwoFixture.journal.length)).toEqual(finalTwoFixture.journal);
    const before = seen.length;
    await expect(refreshCapture(C260_WIX_URL).then(permit => permit.run())).rejects.toThrow();
    expect(seen).toHaveLength(before);
  });

  it.each(["prefix", "claim", "ceiling", "expiry"])("refuses changed %s before DNS with no additional accounting", { timeout: 450000 }, async fault => {
    await finalTwoWindow();
    if (fault === "prefix") records[10].refreshPredecessor.journalPrefixSha256 = "0".repeat(64);
    if (fault === "ceiling") records[10].operatingCeiling += 1;
    if (fault === "expiry") records[10].expiresAt = new Date(time + 7200001).toISOString();
    if (fault === "claim") {
      const events = fs.readFileSync(journal, "utf8").trimEnd().split("\n").map(JSON.parse);
      const index = events.findLastIndex(item => item.type === "CLAIM" && item.windowId === records[9].windowId);
      events.splice(index, 1);
      const bytes = Buffer.from(events.map(item => JSON.stringify(item)).join("\n") + "\n");
      fs.writeFileSync(journal, bytes);
      records[10].refreshPredecessor.journalPrefixBytes = bytes.length;
      records[10].refreshPredecessor.journalPrefixSha256 = hash(bytes);
    }
    await expect(refreshCapture(C265_YMCA_URL).then(permit => permit.run())).rejects.toThrow();
    expect(seen).toEqual([]); expect(fs.readFileSync(ledger)).toEqual(finalTwoFixture.ledger);
  });

  it("rejects a forged retained observation before any request", { timeout: 450000 }, async () => {
    await finalTwoWindow();
    const artifact = installCompletionArtifact((await refreshCapture(C265_YMCA_URL)).eligibility());
    const data = JSON.parse(fs.readFileSync(artifact));
    data.observations.find(item => item.url === C263_TRANSPORT_POLICY.targets[0].initialUrl).httpStatus = 201;
    fs.writeFileSync(artifact, JSON.stringify(data));
    await expect(refreshTestCancellationObservations({ root, records, clock: () => time, wait: async ms => { time += ms; } })).rejects.toThrow();
    expect(seen).toEqual([]); expect(readAcquisitionLedger(ledger).starts).toBe(1363);
  });

  it("preserves a new YMCA429 as global STOP and never starts Wix", { timeout: 450000 }, async () => {
    await finalTwoWindow();
    const artifact = installCompletionArtifact((await refreshCapture(C265_YMCA_URL)).eligibility());
    responses = [{ status: 429 }];
    expect(await refreshTestCancellationObservations({ root, records, clock: () => time, wait: async ms => { time += ms; } }))
      .toMatchObject({ state: "STOPPED_WHOLE_WINDOW_429", attempted: 1, startsAdmitted: 1 });
    await expect(refreshCapture(C260_WIX_URL).then(permit => permit.run())).rejects.toThrow(/whole window stopped/u);
    expect(JSON.parse(fs.readFileSync(artifact)).observations.find(item => item.url === C265_YMCA_URL).httpStatus).toBe(429);
    expect(readAcquisitionLedger(ledger).starts).toBe(1364);
  });

  it("keeps an unsafe Wix terminal Location private and refuses incomplete union qualification", { timeout: 450000 }, async () => {
    await finalTwoWindow();
    seedCompletionFirstHop(C265_TRANSPORT_POLICY.targets[0], 200);
    const artifact = installCompletionArtifact((await refreshCapture(C260_WIX_URL)).eligibility());
    const privateLocation = "https://outside.example.com/TEST_PRIVATE_C265?TEST_QUERY=secret";
    responses = [{ status: 302, location: privateLocation }];
    const result = await (await refreshCapture(C260_WIX_URL)).run();
    expect(result).toMatchObject({ status: 302, startsAdmitted: 1, stopScope: "WINDOW", diagnostic: { followed: false } });
    expect(JSON.stringify(result)).not.toContain("TEST_PRIVATE_C265");
    const receipt = journal + ".wix-terminal-location-private.json";
    expect(fs.statSync(receipt).mode & 0o777).toBe(0o600);
    expect(hash(fs.readFileSync(receipt))).toBe(result.diagnostic.receiptSha256);
    expect(() => verifySettledCancellationUnion({ records, ledgerBytes: fs.readFileSync(ledger), journalPath: journal,
      catalogBytes: fs.readFileSync(path.join(root, "TEST-catalog.json")), contractBytes: fs.readFileSync(path.join(root, "TEST-surface-contract.json")),
      artifactBytes: fs.readFileSync(artifact), observedNow: time })).toThrow();
    expect(seen.filter(item => item.kind === "HTTPS")).toHaveLength(1);
  });
});
