import { retiredPilotObservationBytes, writeRetiredPilotCatalog } from "./test-helpers/retired-pilot-inputs.mjs";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import dns from "node:dns";
import https from "node:https";
import { EventEmitter } from "node:events";
import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
import * as ledgerModule from "./acquisition-grant-ledger.mjs";
import * as auditModule from "./catalog-cancellation-link-audit.mjs";
import { refreshRecordedCancellationObservations, refreshTestCancellationObservations } from "./prospective-cancellation-refresh.mjs";
import { A6_FRESHNESS_CAPACITY, A6_PROSPECTIVE_WINDOW_DESIGN, A6_PROSPECTIVE_WINDOW_RECORD_TYPE,
  A6_PROSPECTIVE_WINDOW_DECISION } from "../shared/a6FreshnessCapacity.js";
import { PROSPECTIVE_TRANSPORT_POLICY_SHA256 } from "./acquisition-prospective-transport-policy.mjs";

const baseline = fs.readFileSync(new URL("./test-fixtures/approved-ledger-prefix-884.jsonl", import.meta.url));
const trackedArtifactBytes = retiredPilotObservationBytes();
// TEST time is fixed. Genuine source updates must not create future-dated TEST fixtures.
const fixtureArtifact = JSON.parse(trackedArtifactBytes);
fixtureArtifact.generatedAt = "2026-10-04T00:00:00.000Z";
fixtureArtifact.policy.acquisitionMode = "TEST_NO_SOURCE_AUTHORITY";
fixtureArtifact.observations = fixtureArtifact.observations.map(observation => ({
  ...observation, observedAt: "2026-10-04T00:00:00.000Z" }));
const initialArtifact = Buffer.from(JSON.stringify(fixtureArtifact, null, 2) + "\n");
const actualLedgerPath = A6_FRESHNESS_CAPACITY.ledgerPath;
let root, ledger, artifact, time, responses, seen;
const record = () => ({ schemaVersion: 1, type: A6_PROSPECTIVE_WINDOW_RECORD_TYPE,
  windowId: "approved-prospective-freshness-window-C232-TEST", approvalDecision: A6_PROSPECTIVE_WINDOW_DECISION,
  approvalReference: "TEST ONLY hypothetical source/operating approval; never a human receipt.",
  approvalReceiptSha256: "a".repeat(64), approvedAt: "2026-10-14T13:00:00.000Z",
  effectiveFrom: "2026-10-14T13:00:00.000Z", expiresAt: "2026-10-15T13:00:00.000Z",
  ledgerPath: actualLedgerPath, baselineLines: 884, baselineStarts: 884,
  baselineSha256: A6_PROSPECTIVE_WINDOW_DESIGN.baselineSha256, baselineProgrammeStarts: 0,
  sourceIntakeSha256: A6_PROSPECTIVE_WINDOW_DESIGN.sourceIntakeSha256,
  cancellationUrlSetSha256: A6_PROSPECTIVE_WINDOW_DESIGN.cancellationUrlSetSha256,
  transportPolicySha256: PROSPECTIVE_TRANSPORT_POLICY_SHA256, operatingCeilingBefore: 913,
  operatingCeiling: 1133, globalCeiling: 1250, reservationStarts: 103, programmeStarts: 72, reserveStarts: 31,
  scope: A6_FRESHNESS_CAPACITY.scope, phaseMaxima: { ...A6_PROSPECTIVE_WINDOW_DESIGN.phaseMaxima, scopedGroups: [2, 2] } });
const input = () => ({ root, record: record(), clock: () => time, wait: async ms => { time += ms; } });
const resultArtifact = () => JSON.parse(fs.readFileSync(artifact));
const starts = () => ledgerModule.readAcquisitionLedger(ledger).starts;
beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "prospective-integration-TEST-")));
  fs.chmodSync(root, 0o700);
  ledger = path.join(root, "TEST-acquisition-ledger.jsonl");
  artifact = path.join(root, "TEST-cancellation-observations.json");
  fs.writeFileSync(ledger, baseline, { mode: 0o600 });
  fs.writeFileSync(artifact, initialArtifact, { mode: 0o600 });
  writeRetiredPilotCatalog(path.join(root, "TEST-catalog.json"));
  fs.copyFileSync(new URL("../catalog/surface-contract.json", import.meta.url), path.join(root, "TEST-surface-contract.json"));
  time = Date.parse("2026-10-14T14:00:00.000Z"); responses = []; seen = [];
  vi.spyOn(dns.promises, "lookup").mockImplementation(async host => {
    seen.push({ kind: "DNS", host, starts: starts() }); return [{ address: "8.8.8.8", family: 4 }];
  });
  vi.spyOn(https, "request").mockImplementation((url, options, callback) => {
    seen.push({ kind: "HTTPS", url, method: options.method, starts: starts() });
    const request = new EventEmitter();
    request.end = () => queueMicrotask(() => {
      const response = responses.shift() || { status: 200 };
      if (response.error) { request.emit("error", new Error("TEST lost connection")); return; }
      callback({ statusCode: response.status, headers: response.location ? { location: response.location } : {}, destroy() {} });
    });
    return request;
  });
});
afterEach(() => { vi.restoreAllMocks(); fs.rmSync(root, { recursive: true, force: true }); });

describe("C232 accounted transport to durable cancellation observation connection", () => {
  it("production remains unadopted and caller inputs cannot select TEST authority or paths", async () => {
    await expect(refreshRecordedCancellationObservations()).rejects.toMatchObject({ code: "ACQUISITION_REFRESH_HELD" });
    await expect(refreshRecordedCancellationObservations(input())).rejects.toMatchObject({ code: "ACQUISITION_REFRESH_HELD" });
    expect(seen).toEqual([]); expect(starts()).toBe(884);
    expect(fs.readFileSync(artifact).equals(initialArtifact)).toBe(true);
  });
  it("associates all137 exact targets sequentially using admitted transport and per-response times, with explicit TEST labeling", async () => {
    const result = await refreshTestCancellationObservations(input());
    expect(result).toMatchObject({ state: "COMPLETE", acquisitionMode: "TEST_NO_SOURCE_AUTHORITY", attempted: 137,
      startsAdmitted: 137, validation: { errors: [], observedUniqueUrlCount: 137, staleUniqueUrlCount: 0 } });
    const output = resultArtifact(), requests = seen.filter(item => item.kind === "HTTPS");
    expect(output.policy.acquisitionMode).toBe("TEST_NO_SOURCE_AUTHORITY");
    expect(output.policy.timeoutMs).toBe(20000);
    expect(requests.filter(item => item.method === "HEAD")).toHaveLength(124);
    expect(requests.filter(item => item.method === "GET")).toHaveLength(13);
    expect(requests.map(item => item.starts)).toEqual(Array.from({ length: 137 }, (_, index) => 885 + index));
    expect(seen.filter(item => item.kind === "DNS").map(item => item.starts)).toEqual(requests.map(item => item.starts));
    expect(new Set(output.observations.map(item => item.observedAt)).size).toBe(137);
    expect(output.observations.every(item => item.cancellationFlowProof === "NOT_REVIEWED")).toBe(true);
    expect(fs.readFileSync(ledger).subarray(0, baseline.length).equals(baseline)).toBe(true);
    expect(starts()).toBe(1021);
  }, 60000);
  it.each([403, 429])("persists %s before the whole-window stop, preserves untouched timestamps, and cannot replay any settled target", async status => {
    responses = [{ status: 200 }, { status }];
    const result = await refreshTestCancellationObservations(input());
    expect(result).toMatchObject({ state: "STOPPED_WHOLE_WINDOW_" + status, attempted: 2, startsAdmitted: 2 });
    expect(result.validation.staleUniqueUrlCount).toBe(135);
    const output = resultArtifact(), original = JSON.parse(initialArtifact);
    expect(output.observations[1]).toMatchObject({ httpStatus: status, reachability: "ACCESS_RESTRICTED", cancellationFlowProof: "NOT_REVIEWED" });
    expect(output.observations.slice(2)).toEqual(original.observations.slice(2));
    const bytes = fs.readFileSync(artifact), ledgerBytes = fs.readFileSync(ledger);
    await expect(refreshTestCancellationObservations(input())).rejects.toThrow(/whole window stopped/);
    expect(fs.readFileSync(artifact).equals(bytes)).toBe(true);
    expect(fs.readFileSync(ledger).equals(ledgerBytes)).toBe(true); expect(seen).toHaveLength(4);
  });
  it("counts a redirect separately and redacts final URLs without inventing flow proof", async () => {
    responses = [{ status: 302, location: "/plans?private=discard" }, { status: 403 }];
    const result = await refreshTestCancellationObservations(input());
    expect(result).toMatchObject({ attempted: 1, startsAdmitted: 2, state: "STOPPED_WHOLE_WINDOW_403" });
    expect(resultArtifact().observations[0]).toMatchObject({ finalUrl: "https://account.adobe.com/plans", redirectCount: 1,
      redirectHosts: ["account.adobe.com", "account.adobe.com"], observedAt: new Date(time).toISOString() });
    expect(fs.readFileSync(artifact, "utf8")).not.toContain("private=discard");
  });
  it("a refused redirect remains unhealthy and never becomes a fabricated successful observation", async () => {
    responses = [{ status: 302, location: "/plans#unapproved-fragment" }, { status: 403 }];
    const result = await refreshTestCancellationObservations(input());
    expect(result).toMatchObject({ attempted: 2, startsAdmitted: 2, state: "STOPPED_WHOLE_WINDOW_403" });
    expect(resultArtifact().observations[0]).toMatchObject({ httpStatus: 302, reachability: "UNEXPECTED_STATUS", redirectCount: 0 });
    expect(result.validation.healthDebtUniqueUrlCount).toBe(1);
    expect(seen.filter(item => item.kind === "HTTPS")[1].url).toBe("https://account.grammarly.com/subscription");
  });
  it("retains a broken GET response without a method fallback or a fabricated healthy verdict", async () => {
    responses = [{ status: 200 }, { status: 404 }, { status: 403 }];
    const result = await refreshTestCancellationObservations(input());
    expect(result).toMatchObject({ attempted: 3, startsAdmitted: 3 });
    expect(resultArtifact().observations[1]).toMatchObject({ method: "GET", httpStatus: 404, reachability: "BROKEN" });
    expect(result.validation.healthDebtUniqueUrlCount).toBe(1);
    expect(seen.filter(item => item.kind === "HTTPS").map(item => item.method)).toEqual(["HEAD", "GET", "GET"]);
  });
  it("a durable-write failure stops before the next target, and a new invocation cannot reacquire the lost observation", async () => {
    const writer = vi.spyOn(auditModule, "writeCancellationObservationArtifactAtomically").mockImplementation(() => { throw Error("TEST disk refusal"); });
    await expect(refreshTestCancellationObservations(input())).rejects.toThrow(/disk refusal/);
    expect(starts()).toBe(885); expect(seen).toHaveLength(2);
    expect(fs.readFileSync(artifact).equals(initialArtifact)).toBe(true); writer.mockRestore();
    await expect(refreshTestCancellationObservations(input())).rejects.toThrow(/already attempted/);
    expect(starts()).toBe(885); expect(seen).toHaveLength(2);
    expect(fs.readFileSync(artifact).equals(initialArtifact)).toBe(true);
    const journal = fs.readFileSync(path.join(root, "TEST-integration-attempts.jsonl"), "utf8");
    expect(JSON.parse(journal.trim().split("\n").at(-1))).toMatchObject({ type: "RESPONSE", status: 200, nextUrl: null });
  });
  it("a connection failure retains prior evidence and stops rather than writing a synthetic response", async () => {
    responses = [{ error: true }];
    await expect(refreshTestCancellationObservations(input())).rejects.toThrow(/lost connection/);
    expect(starts()).toBe(885); expect(seen).toHaveLength(2);
    expect(fs.readFileSync(artifact).equals(initialArtifact)).toBe(true);
  });
  it("expiry refuses before any START or observation change", async () => {
    time = Date.parse(record().expiresAt);
    await expect(refreshTestCancellationObservations(input())).rejects.toThrow(/not open/);
    expect(starts()).toBe(884); expect(seen).toEqual([]);
    expect(fs.readFileSync(artifact).equals(initialArtifact)).toBe(true);
  });
  it("target/alias drift and a replaced TEST root refuse without source activity", async () => {
    const catalogPath = path.join(root, "TEST-catalog.json"), catalog = JSON.parse(fs.readFileSync(catalogPath));
    catalog.CANCELLATION_LINKS.fake = "https://account.adobe.com/plans";
    fs.writeFileSync(catalogPath, JSON.stringify(catalog));
    await expect(refreshTestCancellationObservations(input())).rejects.toThrow(/target\/alias binding/);
    fs.chmodSync(root, 0o755);
    await expect(refreshTestCancellationObservations(input())).rejects.toThrow(/private owned TEST/);
    expect(starts()).toBe(884); expect(seen).toEqual([]);
  });
  it("production refuses a TEST result before touching the tracked observation artifact", async () => {
    const tracked = new URL("../catalog/evidence/cancellation-link-observations.json", import.meta.url), before = fs.readFileSync(tracked);
    vi.spyOn(ledgerModule, "createProspectiveIntegrationCapture").mockResolvedValue({ run: async () => ({
      actualSourceAuthority: false, method: "HEAD", status: 200, startsAdmitted: 1, redirectCount: 0,
      redirectHosts: ["account.adobe.com"], finalUrl: "https://account.adobe.com/plans" }) });
    await expect(refreshRecordedCancellationObservations()).rejects.toMatchObject({ code: "ACQUISITION_REFRESH_HELD" });
    expect(fs.readFileSync(tracked).equals(before)).toBe(true); expect(seen).toEqual([]);
  });
});
