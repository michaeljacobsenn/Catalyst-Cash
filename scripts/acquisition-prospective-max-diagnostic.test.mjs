import { PassThrough } from "node:stream";
import { finitePilotWindowsForTest } from "./test-helpers/finite-pilot-window-fixture.mjs";
import { validateProspectiveWindowRecords, inspectProspectiveWindowStartHistory, prospectiveWindowResolverUnder } from "./acquisition-prospective-window.mjs";
import * as ledgerModule from "./acquisition-grant-ledger.mjs";
import { validateA6PilotAllocation } from "../shared/a6PilotAllocation.js";
import { A6_INTEGRATION_SUCCESSOR_DECISION, A6_INTEGRATION_SUCCESSOR_STOP_RULE_SHA256,
  A6_INTEGRATION_SETTLED_TARGETS, A6_MAX_DIAGNOSTIC_DECISION, A6_MAX_DIAGNOSTIC_POLICY,
  A6_MAX_DIAGNOSTIC_POLICY_SHA256 } from "../shared/a6FreshnessCapacity.js";
import { RECORDED_PROSPECTIVE_MAX_DIAGNOSTIC_ADOPTIONS, validateMaxDiagnosticAdoption } from "./acquisition-prospective-integration.mjs";
import { RECORDED_PROSPECTIVE_ACQUISITION_WINDOWS } from "./acquisition-prospective-window.mjs";
import { runRecordedMaxLocationDiagnostic } from "./prospective-max-location-diagnostic.mjs";
import crypto from "node:crypto";
import dns from "node:dns";
import fs from "node:fs";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createProspectiveIntegrationCaptureUnder, createProspectiveMaxDiagnosticCapture, createProspectiveMaxDiagnosticCaptureUnder, createProspectiveRegistrationCaptureUnder, readAcquisitionLedger } from "./acquisition-grant-ledger.mjs";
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
afterEach(() => {
  vi.restoreAllMocks(); fs.rmSync(root, { recursive: true, force: true });
});
const input = (overrides = {}) => ({ root, record: record(), initialUrl, clock: () => time,
  wait: async ms => { time += ms; }, ...overrides });
const capture = overrides => createProspectiveIntegrationCaptureUnder(input(overrides));
const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");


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
const receiptPath = () => journal + ".max-location-private.json";
const receipt = () => JSON.parse(fs.readFileSync(receiptPath()));

describe("C234 one additional inactive no-follow Max HEAD diagnostic, disposable mocked TEST only", () => {
  it("production is held before any actual file/DNS and caller overrides cannot authorize it", async () => {
    expect(RECORDED_PROSPECTIVE_ACQUISITION_WINDOWS).toEqual([]); expect(RECORDED_PROSPECTIVE_MAX_DIAGNOSTIC_ADOPTIONS).toEqual([]);
    const open = vi.spyOn(fs, "openSync");
    await expect(createProspectiveMaxDiagnosticCapture()).rejects.toMatchObject({ code: "ACQUISITION_WINDOW_NOT_AUTHORIZED" });
    await expect(createProspectiveMaxDiagnosticCapture({ root })).rejects.toThrow(/no caller overrides/);
    await expect(runRecordedMaxLocationDiagnostic({ root })).rejects.toThrow(/no overrides/);
    expect(open).not.toHaveBeenCalled(); expect(seen).toEqual([]);
  });
  it("one HEAD START precedes DNS;301 never follows and raw Location is durable before response destruction", async () => {
    await retained912(); responses = [{ status: 301, location: "https://example.com/private-route?TEST_QUERY=secret#TEST_FRAGMENT" }];
    const prepared = await diagnostic(), result = await prepared.run();
    expect(result).toMatchObject({ status: 301, method: "HEAD", startsAdmitted: 1, redirectCount: 0,
      diagnostic: { hasLocation: true, followed: false, reason: "LOCATION_FRAGMENT", safeLocation: null } });
    expect(seen.filter(item => ["DNS", "HTTPS"].includes(item.kind)).map(item => item.starts)).toEqual([913, 913]);
    expect(seen.filter(item => item.kind === "DESTROY")).toEqual([{ kind: "DESTROY", receiptExists: true }]);
    expect(Buffer.from(receipt().rawLocationBase64, "base64").toString()).toBe(responses[0]?.location ?? "https://example.com/private-route?TEST_QUERY=secret#TEST_FRAGMENT");
    expect(receipt()).toMatchObject({ exclusion: "PRIVATE_LOCAL_NO_GIT_NO_BACKUP_NO_CONSOLE", status: 301 });
    expect(fs.statSync(receiptPath()).mode & 0o777).toBe(0o600);
    expect(JSON.stringify(result)).not.toContain("TEST_QUERY"); expect(JSON.stringify(result)).not.toContain("TEST_FRAGMENT");
    expect(fs.readFileSync(ledger).subarray(0, prefix912.length).equals(prefix912)).toBe(true);
    expect(fs.readFileSync(journal).subarray(0, journal912.length).equals(journal912)).toBe(true);
    await expect(prepared.run()).rejects.toThrow(/one invocation/);
    seen = []; await expect((await diagnostic()).run()).rejects.toThrow(/stopped|ceiling/); expect(seen).toEqual([]);
  });
  it.each([
    ["https://auth.max.com/new", "LOCATION_REDACTED_NO_FOLLOW"],
    ["https://foreign.example/new?TEST_QUERY=hidden", "QUERY_REDACTED_NO_FOLLOW"],
    ["http://example.com/", "NON_HTTPS_LOCATION"],
    ["https://127.0.0.1/", "LOCATION_NON_PUBLIC_LITERAL"],
    ["https://[::1]/", "LOCATION_NON_PUBLIC_LITERAL"],
    ["https://localhost/", "LOCATION_NON_PUBLIC_LITERAL"],
    ["https://example.com/#TEST_FRAGMENT", "LOCATION_FRAGMENT"],
    ["https://example.com:8443/", "LOCATION_ALTERNATE_PORT"],
    ["https://example.com/" + "x".repeat(70000), "LOCATION_OVERSIZE"],
    ["bad location", "LOCATION_CONTROLS_OR_SPACE"],
    [undefined, "MISSING_LOCATION"],
  ])("never follows a bounded Location case %#", async (location, reason) => {
    await retained912(); responses = [{ status: 301, location }];
    const result = await (await diagnostic()).run();
    expect(result.diagnostic).toMatchObject({ followed: false, reason });
    expect(seen.filter(item => item.kind === "HTTPS")).toHaveLength(1);
    expect(readAcquisitionLedger(ledger).starts).toBe(913);
    if (location) {
      expect(result.diagnostic.locationSha256).toBe(hash(location));
      expect(Buffer.from(receipt().rawLocationBase64, "base64").length).toBeLessThanOrEqual(65536);
      expect(receipt().rawLocationTruncated).toBe(Buffer.byteLength(location) > 65536);
    }
    if (result.diagnostic.safeLocation) expect(result.diagnostic.safeLocation.path).toBe("/[REDACTED]");
  });
  it("credential-bearing Location remains private and never enters public summary or shared journal", async () => {
    await retained912(); const url = new URL("https://example.com/private-route"); url.username = "TEST-user"; url.password = "TEST-value";
    responses = [{ status: 302, location: url.href }]; const result = await (await diagnostic()).run();
    expect(result.diagnostic).toMatchObject({ reason: "LOCATION_CREDENTIALS", safeLocation: null });
    expect(Buffer.from(receipt().rawLocationBase64, "base64").toString()).toBe(url.href);
    expect(JSON.stringify(result)).not.toContain("TEST-value"); expect(fs.readFileSync(journal, "utf8")).not.toContain("TEST-value");
  });
  it.each([200, 403, 429, 0])("status%s is terminal with no retry after restart", async status => {
    await retained912(); responses = [{ status }]; await (await diagnostic()).run(); seen = [];
    await expect((await diagnostic()).run()).rejects.toThrow(/stopped/); expect(seen).toEqual([]);
  });
  it.each(["prefix", "torn-ledger", "journal-prefix", "root-record", "prior-record", "terminal-stop", "prior-pending", "policy", "expiry", "long-window", "clock", "phase", "extra-window", "foreign-target", "caller-path"])("refuses%s before DNS", async kind => {
    await retained912();
    if (kind === "prefix") records[2].baselineSha256 = "f".repeat(64);
    if (kind === "torn-ledger") fs.appendFileSync(ledger, "{");
    if (kind === "journal-prefix") records[2].diagnosticPredecessor.journalPrefixSha256 = "f".repeat(64);
    if (kind === "root-record") records[1].integrationPredecessor.recordSha256 = "f".repeat(64);
    if (kind === "prior-record") records[2].diagnosticPredecessor.recordSha256 = "f".repeat(64);
    if (["terminal-stop", "prior-pending"].includes(kind)) {
      let events = journal912.toString("utf8").trim().split("\n").map(line => JSON.parse(line));
      if (kind === "terminal-stop") events.filter(event => event.type === "STOP").at(-1).status = 429;
      else events = events.slice(0, -1);
      const bytes = Buffer.from(events.map(event => JSON.stringify(event)).join("\n") + "\n"); fs.writeFileSync(journal, bytes);
      records[2].diagnosticPredecessor.journalPrefixBytes = bytes.length; records[2].diagnosticPredecessor.journalPrefixSha256 = hash(bytes);
    }
    if (kind === "policy") records[2].diagnosticPolicySha256 = "f".repeat(64);
    if (kind === "expiry") time = Date.parse(records[2].expiresAt);
    if (kind === "long-window") records[2].expiresAt = new Date(time + 86400001).toISOString();
    if (kind === "clock") time = NaN;
    if (kind === "phase") records[2].phaseMaxima.anchor = 1;
    if (kind === "extra-window") records.push({ ...records[2], windowId: records[2].windowId + "extra" });
    await expect(diagnostic(kind === "foreign-target" ? { initialUrl } : kind === "caller-path" ? { receiptPath: "/never-open" } : {}).then(capture => capture.run())).rejects.toThrow();
    expect(seen).toEqual([]); expect(fs.existsSync(receiptPath())).toBe(false);
  });
  it("wrong adoption fields refuse pure metadata validation and never touch a ledger", async () => {
    await retained912(); const consumer = Buffer.from("TEST consumer"), window = records[2];
    const adoption = { recordSha256: validateProspectiveWindowLedger(window, prefix912, window.ledgerPath).recordSha256,
      approvalReceiptSha256: window.approvalReceiptSha256, diagnosticPolicySha256: A6_MAX_DIAGNOSTIC_POLICY_SHA256, consumerSha256: hash(consumer) };
    expect(validateMaxDiagnosticAdoption(adoption, window, consumer)).toMatchObject({ executionAuthority: false, metadataMatches: true });
    for (const key of Object.keys(adoption)) expect(() => validateMaxDiagnosticAdoption({ ...adoption, [key]: "f".repeat(64) }, window, consumer)).toThrow(/adoption/);
    expect(seen).toEqual([]);
  });
  it("integration cannot borrow diagnostic permission or reopen the stopped successor", async () => {
    await retained912(); await expect(createProspectiveIntegrationCaptureUnder(diagnosticInput())).rejects.toThrow(/permissions are separate/);
    const old = records.slice(0, 2); await expect(createProspectiveIntegrationCaptureUnder({ ...diagnosticInput(), records: old }).then(capture => capture.run())).rejects.toThrow(/stopped/);
    expect(seen).toEqual([]);
  });
  it.each(["network", "receipt-write", "receipt-fsync", "response-journal"])("%s uncertainty cannot retry after one START", async kind => {
    await retained912(); responses = [{ status: 301, location: "https://example.com/TEST" }];
    if (kind === "network") responses = [{ error: true }];
    const write = fs.writeSync, sync = fs.fsyncSync;
    if (kind === "receipt-write") vi.spyOn(fs, "writeSync").mockImplementation((fd, ...args) => {
      if (fs.existsSync(receiptPath()) && fs.fstatSync(fd).ino === fs.statSync(receiptPath()).ino) throw Error("TEST receipt write failure");
      return write(fd, ...args);
    });
    if (kind === "receipt-fsync") vi.spyOn(fs, "fsyncSync").mockImplementation(fd => {
      if (fs.existsSync(receiptPath()) && fs.fstatSync(fd).ino === fs.statSync(receiptPath()).ino) throw Error("TEST receipt fsync failure");
      return sync(fd);
    });
    if (kind === "response-journal") vi.spyOn(fs, "fsyncSync").mockImplementation(fd => {
      if (fs.fstatSync(fd).ino === fs.statSync(journal).ino && fs.readFileSync(journal, "utf8").includes('"type":"DIAGNOSTIC_RESPONSE"')) throw Error("TEST response fsync failure");
      return sync(fd);
    });
    await expect((await diagnostic()).run()).rejects.toThrow(); vi.restoreAllMocks();
    expect(readAcquisitionLedger(ledger).starts).toBe(913); const bytes = fs.readFileSync(ledger);
    await expect(diagnostic().then(capture => capture.run())).rejects.toThrow(); expect(fs.readFileSync(ledger).equals(bytes)).toBe(true);
  });
  it.each(["public", "symlink", "hardlink", "replaced", "orphan"])("unsafe%s receipt state cannot reset an attempt", async kind => {
    await retained912();
    if (kind === "orphan") fs.writeFileSync(receiptPath(), "{}\n", { mode: 0o600 });
    else {
      responses = [{ status: 301 }]; await (await diagnostic()).run();
      if (kind === "public") fs.chmodSync(receiptPath(), 0o644);
      if (kind === "symlink") { fs.renameSync(receiptPath(), receiptPath() + "-original"); fs.symlinkSync(receiptPath() + "-original", receiptPath()); }
      if (kind === "hardlink") fs.linkSync(receiptPath(), receiptPath() + "-alias");
      if (kind === "replaced") { fs.unlinkSync(receiptPath()); fs.writeFileSync(receiptPath(), "{}\n", { mode: 0o600 }); }
    }
    seen = []; await expect(diagnostic().then(capture => capture.run())).rejects.toThrow(); expect(seen).toEqual([]);
  });
  it("a pilot allocation cannot borrow the diagnostic record", async () => {
    await retained912();
    const allocation = { schemaVersion: 4, type: "a6-pilot-start-allocation", allocationId: "C234-TEST-pilot-borrow-refusal",
      appSnapshotCommit: "a".repeat(40), manifestDigest: "0".repeat(64), runtimeRootHash: "1".repeat(64),
      selectionHash: "2".repeat(64), sourceGroupsHash: "3".repeat(64), releaseBindingHash: "4".repeat(64),
      ledgerPath: A6_FRESHNESS_CAPACITY.ledgerPath, ledgerPrefixSha256: hash(prefix912), ledgerPrefixRecords: 912,
      ledgerPrefixStarts: 912, globalConsumedStarts: 912, pilotConsumedStarts: 0, groupConsumedStarts: [0, 0],
      futurePilotStarts: 4, futureGroupStarts: [2, 2], choiceARemainingStarts: 235, reserveStarts: 31, globalCeiling: 1250,
      capacity: A6_FRESHNESS_CAPACITY, acquisitionWindow: records[0] };
    expect(validateA6PilotAllocation(allocation).futurePilotStarts).toBe(4);
    expect(() => validateA6PilotAllocation({ ...allocation, acquisitionWindow: records[2] })).toThrow(/prospective_window/);
    expect(seen).toEqual([]);
  });
  it("an unresolved diagnostic REQUEST refuses a different process before another START", async () => {
    await retained912();
    dns.promises.lookup.mockImplementation(async () => { throw Error("TEST DNS failure"); });
    const sync = fs.fsyncSync;
    vi.spyOn(fs, "fsyncSync").mockImplementation(fd => {
      if (fs.existsSync(receiptPath()) && fs.fstatSync(fd).ino === fs.statSync(receiptPath()).ino) throw Error("TEST interrupted outcome persistence");
      return sync(fd);
    });
    await expect((await diagnostic()).run()).rejects.toThrow(); vi.restoreAllMocks();
    const events = fs.readFileSync(journal, "utf8").trim().split("\n").map(line => JSON.parse(line));
    expect(events.at(-1).type).toBe("REQUEST"); expect(readAcquisitionLedger(ledger).starts).toBe(913);
    await expect(diagnostic().then(capture => capture.run())).rejects.toThrow(); expect(readAcquisitionLedger(ledger).starts).toBe(913);
  });

  it("a response to an already-admitted HEAD persists genuine Location after expiry without renewed authority", async () => {
    await retained912(); records[2].expiresAt = new Date(time + 1000).toISOString();
    responses = [{ status: 301, location: "https://example.com/TEST", advanceMs: 2000 }];
    const result = await (await diagnostic()).run();
    expect(result).toMatchObject({ status: 301, startsAdmitted: 1, diagnostic: { followed: false } });
    expect(Date.parse(receipt().at)).toBe(time); expect(Date.parse(receipt().at)).toBeGreaterThan(Date.parse(records[2].expiresAt));
    expect(readAcquisitionLedger(ledger).starts).toBe(913); seen = [];
    await expect(diagnostic().then(capture => capture.run())).rejects.toThrow(/not open/); expect(seen).toEqual([]);
  });

  it("public runner suppresses private filesystem paths and error details", async () => {
    vi.spyOn(ledgerModule, "createProspectiveMaxDiagnosticCapture").mockRejectedValue(Object.assign(
      new Error("TEST private diagnostic receipt path and sensitive Location detail must remain local"), { code: "ENOSPC" }));
    let error;
    try { await runRecordedMaxLocationDiagnostic(); } catch (caught) { error = caught; }
    expect(error).toMatchObject({ code: "MAX_DIAGNOSTIC_REFUSED_OR_UNCERTAIN" });
    expect(error.message).toBe("Max diagnostic refused or stopped; no retry authorized");
    expect(error.message).not.toContain("sensitive"); expect(seen).toEqual([]);
  });

  it("retains exact v1/v3/v4 history and one913 prefix before the complete existing eight-window pilot", async () => {
    await retained912(); responses = [{ status: 301, location: "https://example.com/TEST" }];
    await (await diagnostic()).run();
    const bytes = fs.readFileSync(ledger), programme = finitePilotWindowsForTest({ baselineLines: 913, baselineStarts: 913, baselineSha256: hash(bytes) });
    const all = [...records, ...programme];
    expect(validateProspectiveWindowRecords(all)).toHaveLength(11);
    const history = inspectProspectiveWindowStartHistory(programme[0], bytes, A6_FRESHNESS_CAPACITY.ledgerPath, all);
    expect(history).toMatchObject({ starts: 0, cumulativeScopedStarts: 0 });
    expect(history.windows.slice(0, 3).map(window => window.starts)).toEqual([18, 10, 1]);
    const resolve = prospectiveWindowResolverUnder(all, { witnessDirectory: path.join(root, "prospective-window-TEST-lapse") });
    expect(resolve(bytes, { ledgerPath: A6_FRESHNESS_CAPACITY.ledgerPath, now: new Date(programme[0].effectiveFrom) }).window.windowId).toBe(programme[0].windowId);
    // A phase-zero integration producer cannot borrow the pilot window; replay still validates all three prior settlements/receipt.
    time = Date.parse(programme[0].effectiveFrom); seen = [];
    await expect(createProspectiveIntegrationCaptureUnder({ ...diagnosticInput(), records: all, initialUrl }).then(capture => capture.run())).rejects.toThrow(/ceiling/);
    expect(seen).toEqual([]); expect(readAcquisitionLedger(ledger).starts).toBe(913);
  });
  it.each(["missing-child", "reorder", "missing-diagnostic", "duplicate-diagnostic", "omit-diagnostic-start", "wrong-prefix", "overlap"])(
    "refuses %s in the bounded retained diagnostic plus future programme", async fault => {
      await retained912(); responses = [{ status: 301 }]; await (await diagnostic()).run();
      const bytes = fs.readFileSync(ledger), programme = finitePilotWindowsForTest({ baselineLines: 913, baselineStarts: 913, baselineSha256: hash(bytes) });
      const all = [...records, ...programme];
      if (fault === "missing-child") all.pop();
      if (fault === "reorder") [all[3], all[4]] = [all[4], all[3]];
      if (fault === "missing-diagnostic") all.splice(2, 1);
      if (fault === "duplicate-diagnostic") all.splice(3, 0, { ...records[2], windowId: records[2].windowId + "extra" });
      if (fault === "omit-diagnostic-start") for (const record of programme) {
        record.programme.baselineLines = 912; record.programme.baselineStarts = 912; record.programme.baselineSha256 = hash(prefix912); record.operatingCeiling = 968;
      }
      if (fault === "wrong-prefix") for (const record of programme) record.programme.baselineSha256 = "f".repeat(64);
      if (fault === "overlap") records[2].expiresAt = new Date(Date.parse(programme[0].effectiveFrom) + 1000).toISOString();
      expect(() => inspectProspectiveWindowStartHistory(programme[0], bytes, A6_FRESHNESS_CAPACITY.ledgerPath, all)).toThrow();
      expect(seen.filter(item => item.kind === "HTTPS")).toHaveLength(1);
    });

  it("existing original registration settles after v1/v3/v4 replay under the complete finite programme", async () => {
    await retained912(); responses = [{ status: 301 }]; await (await diagnostic()).run();
    const bytes = fs.readFileSync(ledger), programme = finitePilotWindowsForTest({ baselineLines: 913, baselineStarts: 913, baselineSha256: hash(bytes) });
    const all = [...records, ...programme]; time = Date.parse(programme[0].effectiveFrom) + 60000; seen = [];
    // Retained reviewed public page, transported only by the mocked TEST request below.
    const body = Buffer.from(JSON.parse(fs.readFileSync(new URL("./test-fixtures/retained-evidence/onepay-cashrewards-diagnostic-v2-round-1-3.json", import.meta.url))).captures[0].bodyBase64, "base64");
    https.request.mockImplementation((_options, callback) => {
      seen.push({ kind: "HTTPS", starts: readAcquisitionLedger(ledger).starts });
      const request = new EventEmitter(); request.end = () => queueMicrotask(() => {
        const response = new PassThrough(); response.statusCode = 200; response.headers = { "content-type": "text/html" };
        response.setTimeout = () => {}; callback(response); queueMicrotask(() => response.end(body));
      }); return request;
    });
    const initialUrl = "https://www.onepay.com/credit-card";
    const prepared = await createProspectiveRegistrationCaptureUnder({ ...diagnosticInput(), records: all, initialUrl });
    const result = await prepared.run();
    expect(result).toMatchObject({ startsAdmitted: 1, actualSourceAuthority: false, citation: { contentHash: hash(body) } });
    expect(seen.filter(item => item.kind === "DNS").map(item => item.starts)).toEqual([914]);
    const history = inspectProspectiveWindowStartHistory(programme[0], fs.readFileSync(ledger), A6_FRESHNESS_CAPACITY.ledgerPath, all);
    expect(history.windows.slice(0, 3).map(window => window.starts)).toEqual([18, 10, 1]);
    expect(history).toMatchObject({ starts: 1, phaseStarts: { registrationOnePay: 1 }, cumulativeScopedStarts: 0 });
    await expect(prepared.run()).rejects.toThrow(/one invocation/);
  });

});
