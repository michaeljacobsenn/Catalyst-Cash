import { validateA6PilotAllocation } from "../shared/a6PilotAllocation.js";
import * as auditModule from "./catalog-cancellation-link-audit.mjs";
import { finitePilotWindowsForTest } from "./test-helpers/finite-pilot-window-fixture.mjs";
import { a6FinitePilotProgrammeWindows } from "../shared/a6FreshnessCapacity.js";
import { validateProspectiveWindowRecords, inspectProspectiveWindowStartHistory } from "./acquisition-prospective-window.mjs";
import { A6_INTEGRATION_SUCCESSOR_DECISION, A6_INTEGRATION_SUCCESSOR_STOP_RULE_SHA256,
  A6_INTEGRATION_SETTLED_TARGETS } from "../shared/a6FreshnessCapacity.js";
import { refreshTestCancellationObservations } from "./prospective-cancellation-refresh.mjs";
import crypto from "node:crypto";
import dns from "node:dns";
import fs from "node:fs";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createProspectiveIntegrationCaptureUnder, readAcquisitionLedger } from "./acquisition-grant-ledger.mjs";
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
      if (next.error) { request.emit("error", new Error("TEST connection failed")); return; }
      callback({ statusCode: next.status, headers: next.location ? { location: next.location } : {}, destroy() {} });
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

function seedObservations() {
  const artifact = JSON.parse(fs.readFileSync(new URL("../catalog/evidence/cancellation-link-observations.json", import.meta.url)));
  artifact.generatedAt = new Date(time).toISOString(); artifact.policy.acquisitionMode = "TEST_NO_SOURCE_AUTHORITY";
  const history = rootJournal.toString("utf8").trim().split("\n").map(line => JSON.parse(line));
  artifact.observations = artifact.observations.map(observation => {
    const claim = history.find(event => event.type === "CLAIM" && event.initialUrl === observation.url);
    if (!claim) return { ...observation, observedAt: "2026-10-04T00:00:00.000Z" };
    const requests = history.filter(event => event.type === "REQUEST" && event.record.acquisition.attemptId === claim.attemptId).map(event => event.record);
    const response = history.filter(event => event.type === "RESPONSE" && event.attemptId === claim.attemptId).at(-1);
    return { ...observation, observedAt: response.at, method: requests[0].acquisition.method,
      reachability: auditModule.classifyHttpStatus(response.status), cancellationFlowProof: "NOT_REVIEWED", httpStatus: response.status,
      finalUrl: requests.at(-1).acquisition.url, finalHost: requests.at(-1).host,
      redirectCount: requests.length - 1, redirectHosts: requests.map(request => request.host) };
  });
  artifact.summary = { reachability: Object.fromEntries([...new Set(artifact.observations.map(item => item.reachability))]
    .map(value => [value, artifact.observations.filter(item => item.reachability === value).length])),
    cancellationFlowProof: { NOT_REVIEWED: artifact.observations.length } };
  fs.writeFileSync(path.join(root, "TEST-cancellation-observations.json"), JSON.stringify(artifact), { mode: 0o600 });
  fs.copyFileSync(new URL("../public/data/catalog.json", import.meta.url), path.join(root, "TEST-catalog.json"));
  fs.copyFileSync(new URL("../catalog/surface-contract.json", import.meta.url), path.join(root, "TEST-surface-contract.json"));
  return artifact;
}
const refreshInput = () => ({ root, records, clock: () => time, wait: async ms => { time += ms; } });

describe("C233 one bounded inactive integration successor, mocked TEST only", () => {
  it("retains immutable18START/root403, target403 allows unrelated target after restart with START before DNS", async () => {
    await retainedRoot(); responses = [{ status: 403 }];
    expect(await (await next()).run()).toMatchObject({ status: 403, stopScope: "TARGET", startsAdmitted: 1 });
    responses = [{ status: 302, location: anotherUrl }, { status: 200 }];
    expect(await (await next(anotherUrl)).run()).toMatchObject({ status: 200, startsAdmitted: 2 });
    expect(seen.filter(item => item.kind === "DNS").map(item => item.starts)).toEqual([903, 904, 905]);
    expect(fs.readFileSync(ledger).subarray(0, rootBytes.length).equals(rootBytes)).toBe(true);
    expect(fs.readFileSync(journal).subarray(0, rootJournal.length).equals(rootJournal)).toBe(true);
    await expect(next().then(capture => capture.run())).rejects.toThrow(/already attempted/);
  });
  it("429 remains a durable whole-window barrier after restart and for unrelated targets", async () => {
    await retainedRoot(); responses = [{ status: 429 }];
    expect(await (await next()).run()).toMatchObject({ stopScope: "WINDOW", status: 429 });
    seen = []; await expect(next(anotherUrl).then(capture => capture.run())).rejects.toThrow(/whole window|not open/);
    expect(seen).toEqual([]);
  });
  it.each(A6_INTEGRATION_SETTLED_TARGETS)("never reacquires settled %s", async url => {
    await retainedRoot(); await expect(next(url).then(capture => capture.run())).rejects.toThrow(/settled/); expect(seen).toEqual([]);
  });
  it.each(["ledger-prefix", "ledger-torn", "foreign-start", "base-policy", "reservation", "journal-prefix", "journal-torn", "journal-missing", "root-pending", "root-unknown", "wrong-root", "root429", "stop-rule", "extra-window", "budget", "expiry", "clock"])("refuses %s before DNS", async kind => {
    await retainedRoot(kind === "root429" ? 429 : 403);
    if (kind === "ledger-prefix") records[1].baselineSha256 = "f".repeat(64);
    if (kind === "ledger-torn") fs.appendFileSync(ledger, "{");
    if (kind === "foreign-start") fs.appendFileSync(ledger, JSON.stringify({ type: "START", at: new Date(time).toISOString(), campaign: "TEST foreign", host: "foreign.example", transport: "TEST" }) + "\n");
    if (kind === "base-policy") records[1].transportPolicySha256 = "f".repeat(64);
    if (kind === "reservation") records[1].reservationStarts = 102;
    if (kind === "journal-prefix") records[1].integrationPredecessor.journalPrefixSha256 = "f".repeat(64);
    if (kind === "journal-torn") fs.appendFileSync(journal, "{");
    if (kind === "journal-missing") fs.unlinkSync(journal);
    if (kind === "root-pending") {
      const torn = Buffer.from(rootJournal.toString("utf8").trim().split("\n").slice(0, -1).join("\n") + "\n");
      fs.writeFileSync(journal, torn); records[1].integrationPredecessor.journalPrefixBytes = torn.length;
      records[1].integrationPredecessor.journalPrefixSha256 = hash(torn);
    }
    if (kind === "root-unknown") {
      const events = rootJournal.toString("utf8").trim().split("\n").map(line => JSON.parse(line));
      events.find(event => event.type === "RESPONSE" && event.status === 200).status = 0;
      const unknown = Buffer.from(events.map(event => JSON.stringify(event)).join("\n") + "\n");
      fs.writeFileSync(journal, unknown); records[1].integrationPredecessor.journalPrefixBytes = unknown.length;
      records[1].integrationPredecessor.journalPrefixSha256 = hash(unknown);
    }
    if (kind === "wrong-root") records[1].integrationPredecessor.recordSha256 = "f".repeat(64);
    if (kind === "stop-rule") records[1].stopRuleSha256 = "f".repeat(64);
    if (kind === "extra-window") records.push({ ...records[1], windowId: records[1].windowId + "extra" });
    if (kind === "budget") records[1].phaseMaxima.integration = 220;
    if (kind === "expiry") time = Date.parse(records[1].expiresAt);
    if (kind === "clock") time = NaN;
    await expect(next().then(capture => capture.run())).rejects.toThrow(); expect(seen).toEqual([]);
  });
  it.each(["network", "foreign-redirect", "unknown-response"])("%s stops successor globally without retry", async kind => {
    await retainedRoot(); responses = [kind === "network" ? { error: true } : kind === "foreign-redirect"
      ? { status: 302, location: "https://foreign.example/" } : { status: 0 }];
    try { await (await next()).run(); } catch { /* original transport error retained */ }
    seen = []; await expect(next(anotherUrl).then(capture => capture.run())).rejects.toThrow(/stopped/); expect(seen).toEqual([]);
  });
  // Hosted Linux measured 248s with real durable TEST I/O; only the harness budget differs.
  it("219 successor phase cap leaves reservation103 and cumulative1121 intact", async () => {
    await retainedRoot();
    const available = PROSPECTIVE_TRANSPORT_POLICY.targets.filter(target => target.phase === "integration"
      && !A6_INTEGRATION_SETTLED_TARGETS.includes(target.initialUrl));
    let consumed = 0;
    for (const target of available) {
      if (consumed === 219) break;
      const count = Math.min(6, 219 - consumed);
      responses = Array.from({ length: count }, (_, index) => ({ status: index === count - 1 ? 200 : 302, location: target.initialUrl }));
      await (await next(target.initialUrl)).run(); consumed += count;
    }
    expect(readAcquisitionLedger(ledger).starts).toBe(1121); seen = [];
    await expect(next(available.at(-1).initialUrl).then(capture => capture.run())).rejects.toThrow(/ceiling/); expect(seen).toEqual([]);
  }, process.platform === "linux" ? 600000 : 60000);
  it("operator skips8 settled genuine observations, records target403 then unrelated429 atomically", async () => {
    await retainedRoot(); const before = seedObservations(); responses = [{ status: 403 }, { status: 429 }];
    expect(await refreshTestCancellationObservations(refreshInput())).toMatchObject({ attempted: 2, startsAdmitted: 2,
      state: "STOPPED_WHOLE_WINDOW_429" });
    expect(seen.filter(item => item.kind === "HTTPS").map(item => item.url)).toEqual([initialUrl, anotherUrl]);
    const after = JSON.parse(fs.readFileSync(path.join(root, "TEST-cancellation-observations.json")));
    for (const url of A6_INTEGRATION_SETTLED_TARGETS)
      expect(after.observations.find(item => item.url === url)).toEqual(before.observations.find(item => item.url === url));
    expect(after.observations.find(item => item.url === initialUrl)).toMatchObject({ httpStatus: 403, cancellationFlowProof: "NOT_REVIEWED" });
    seen = []; await expect(refreshTestCancellationObservations(refreshInput())).rejects.toThrow(/stopped/); expect(seen).toEqual([]);
  });
  it("operator write loss stops immediately and restart requires exact missing observation reconciliation", async () => {
    await retainedRoot(); seedObservations(); responses = [{ status: 403 }, { status: 200 }];
    const writer = vi.spyOn(auditModule, "writeCancellationObservationArtifactAtomically").mockImplementation(() => { throw Error("TEST disk refusal"); });
    await expect(refreshTestCancellationObservations(refreshInput())).rejects.toThrow(/disk refusal/);
    expect(readAcquisitionLedger(ledger).starts).toBe(903); writer.mockRestore(); seen = [];
    await expect(refreshTestCancellationObservations(refreshInput())).rejects.toThrow(/reconciliation/); expect(seen).toEqual([]);
  });
  it("eventual complete8-window finite programme retains integration history without changing56 allowance", async () => {
    await retainedRoot();
    const template = finitePilotWindowsForTest()[0];
    const root = { ...template, programme: { ...template.programme, baselineLines: 902, baselineStarts: 902, baselineSha256: hash(rootBytes) },
      operatingCeiling: 958 };
    const programme = a6FinitePilotProgrammeWindows(root), all = [...records, ...programme];
    expect(validateProspectiveWindowRecords(all)).toHaveLength(10);
    const observed = inspectProspectiveWindowStartHistory(programme[0], rootBytes, A6_FRESHNESS_CAPACITY.ledgerPath, all);
    expect(observed).toMatchObject({ starts: 0, cumulativeScopedStarts: 0 });
    expect(observed.windows[0]).toMatchObject({ starts: 18 }); expect(observed.windows[1]).toMatchObject({ starts: 0 });
  });

  it("existing signed pilot allocation cannot borrow the integration-only successor", async () => {
    await retainedRoot();
    const allocation = { schemaVersion: 4, type: "a6-pilot-start-allocation", allocationId: "C233-TEST-borrow-refusal",
      appSnapshotCommit: "a".repeat(40), manifestDigest: "0".repeat(64), runtimeRootHash: "1".repeat(64),
      selectionHash: "2".repeat(64), sourceGroupsHash: "3".repeat(64), releaseBindingHash: "4".repeat(64),
      ledgerPath: A6_FRESHNESS_CAPACITY.ledgerPath, ledgerPrefixSha256: hash(rootBytes), ledgerPrefixRecords: 902,
      ledgerPrefixStarts: 902, globalConsumedStarts: 902, pilotConsumedStarts: 0, groupConsumedStarts: [0, 0],
      futurePilotStarts: 4, futureGroupStarts: [2, 2], choiceARemainingStarts: 245, reserveStarts: 31, globalCeiling: 1250,
      capacity: A6_FRESHNESS_CAPACITY, acquisitionWindow: records[0] };
    expect(validateA6PilotAllocation(allocation).futurePilotStarts).toBe(4);
    expect(() => validateA6PilotAllocation({ ...allocation, acquisitionWindow: records[1] })).toThrow(/prospective_window/);
    expect(seen).toEqual([]);
  });

});
