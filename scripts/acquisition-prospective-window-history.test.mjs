import dns from "node:dns";
import fs from "node:fs";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";
import { A6_FRESHNESS_CAPACITY, A6_PROSPECTIVE_WINDOW_DESIGN, A6_PROSPECTIVE_WINDOW_RECORD_TYPE,
  A6_PROSPECTIVE_WINDOW_DECISION } from "../shared/a6FreshnessCapacity.js";
import { a6PilotScopeCampaign } from "../shared/a6PilotScopes.js";
import { createProspectiveIntegrationCaptureUnder } from "./acquisition-grant-ledger.mjs";
import { inspectProspectiveWindowStartHistory, inspectRecordedProspectiveStartHistory,
  validateProspectiveWindowLedger, prospectiveWindowResolverUnder } from "./acquisition-prospective-window.mjs";
import { PROSPECTIVE_TRANSPORT_POLICY, PROSPECTIVE_TRANSPORT_POLICY_SHA256 } from "./acquisition-prospective-transport-policy.mjs";
const baseline = fs.readFileSync(new URL("./test-fixtures/approved-ledger-prefix-884.jsonl", import.meta.url));
const ledgerPath = A6_FRESHNESS_CAPACITY.ledgerPath;
const window = () => ({ schemaVersion: 1, type: A6_PROSPECTIVE_WINDOW_RECORD_TYPE,
  windowId: "approved-prospective-freshness-window-C98-TEST", approvalDecision: A6_PROSPECTIVE_WINDOW_DECISION,
  approvalReference: "TEST ONLY hypothetical source and operating decision; never actual user approval.",
  approvalReceiptSha256: "a".repeat(64), transportPolicySha256: PROSPECTIVE_TRANSPORT_POLICY_SHA256,
  approvedAt: "2026-10-14T13:00:00.000Z", effectiveFrom: "2026-10-14T13:00:00.000Z", expiresAt: "2026-10-15T13:00:00.000Z",
  ledgerPath, baselineLines: 884, baselineStarts: 884, baselineSha256: A6_PROSPECTIVE_WINDOW_DESIGN.baselineSha256,
  baselineProgrammeStarts: 0, sourceIntakeSha256: A6_PROSPECTIVE_WINDOW_DESIGN.sourceIntakeSha256,
  cancellationUrlSetSha256: A6_PROSPECTIVE_WINDOW_DESIGN.cancellationUrlSetSha256,
  operatingCeilingBefore: 913, operatingCeiling: 1133, globalCeiling: 1250, reservationStarts: 103,
  programmeStarts: 72, reserveStarts: 31, scope: A6_FRESHNESS_CAPACITY.scope,
  phaseMaxima: { ...A6_PROSPECTIVE_WINDOW_DESIGN.phaseMaxima, scopedGroups: [2, 2] } });
const policyTarget = (phase = "integration") => PROSPECTIVE_TRANSPORT_POLICY.targets.find(row => row.phase === phase);
const rowsBytes = rows => Buffer.concat([baseline, Buffer.from(rows.map(row => JSON.stringify(row) + "\n").join(""))]);
function start(target = policyTarget(), { ordinal = 1, attemptId = "1".repeat(32), at = "2026-10-14T14:00:00.000Z" } = {}) {
  const record = window(), recordSha256 = validateProspectiveWindowLedger(record, baseline, ledgerPath).recordSha256;
  return { type: "START", at, campaign: target.phase === "scoped"
    ? a6PilotScopeCampaign(record.scope, target.groupIndex) : "C98-TEST-GENERAL",
  host: new URL(target.initialUrl).hostname,
  transport: target.phase === "scoped" ? "watcher-pinned-https:" + "c".repeat(64) : "accounted:" + attemptId + ":" + ordinal,
  acquisition: { schemaVersion: 1, windowId: record.windowId, recordSha256,
    policySha256: PROSPECTIVE_TRANSPORT_POLICY_SHA256, phase: target.phase, initialUrl: target.initialUrl,
    url: target.initialUrl, method: target.method, attemptId, ordinal } };
}
const inspect = (rows = [], record = window()) => inspectProspectiveWindowStartHistory(record, rowsBytes(rows), ledgerPath);
const roots = [];
afterEach(() => { vi.restoreAllMocks(); for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
describe("C98 pure historical window START bindings, never approval or admission", () => {
  it("empty recorded registry cannot inspect a caller grant or touch operational files", () => {
    const open = vi.spyOn(fs, "openSync");
    expect(inspectRecordedProspectiveStartHistory(null, { ledgerPath, records: [window()] }))
      .toEqual({ status: "HELD_NOT_RECORDED", executionAuthority: false });
    expect(open).not.toHaveBeenCalled();
  });
  it("exact complete 249 START boundary preserves all five phase/group ceilings without authority", () => {
    const rows = [], integration = PROSPECTIVE_TRANSPORT_POLICY.targets.filter(row => row.phase === "integration");
    let attempt = 0;
    const add = (target, hops) => {
      const attemptId = (++attempt).toString(16).padStart(32, "0");
      for (let ordinal = 1; ordinal <= hops; ordinal++) rows.push(start(target, { ordinal, attemptId }));
    };
    integration.forEach((target, index) => add(target, index < 100 ? 2 : 1));
    for (const target of PROSPECTIVE_TRANSPORT_POLICY.targets.filter(row => row.phase !== "integration")) add(target, 2);
    const open = vi.spyOn(fs, "openSync"), bytes = rowsBytes(rows), copy = Buffer.from(bytes);
    const result = inspectProspectiveWindowStartHistory(window(), bytes, ledgerPath);
    expect(result).toMatchObject({ starts: 249, attempts: 143, phaseStarts: { integration: 237,
      registrationOnePay: 2, registrationPayPal: 2, anchor: 4, scoped: 4 }, scopedGroups: [2, 2],
    executionAuthority: false, approvalAuthenticated: false, redirectProvenanceVerified: false,
    signedProgrammeAuthorityVerified: false });
    expect(Object.isFrozen(result.phaseStarts)).toBe(true); expect(Object.isFrozen(result.scopedGroups)).toBe(true);
    expect(bytes.equals(copy)).toBe(true); expect(open).not.toHaveBeenCalled();
  });
  it("the genuine existing TEST admission stays inspectable after its resolver permanently expires", async () => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "prospective-integration-TEST-")));
    roots.push(root); fs.chmodSync(root, 0o700);
    const ledger = path.join(root, "TEST-acquisition-ledger.jsonl"); fs.writeFileSync(ledger, baseline, { mode: 0o600 });
    vi.spyOn(dns.promises, "lookup").mockResolvedValue([{ address: "8.8.8.8", family: 4 }]);
    vi.spyOn(https, "request").mockImplementation((_url, _options, callback) => {
      const request = new EventEmitter();
      request.end = () => queueMicrotask(() => callback({ statusCode: 200, headers: {}, destroy() {} }));
      return request;
    });
    let clock = Date.parse("2026-10-14T14:00:00.000Z");
    const capture = await createProspectiveIntegrationCaptureUnder({ root, record: window(),
      initialUrl: policyTarget().initialUrl, clock: () => clock, wait: async ms => { clock += ms; } });
    expect(await capture.run()).toMatchObject({ startsAdmitted: 1, actualSourceAuthority: false });
    const bytes = fs.readFileSync(ledger), directory = path.join(root, "prospective-window-TEST-lapse");
    const resolver = prospectiveWindowResolverUnder([window()], { witnessDirectory: directory });
    expect(resolver(bytes, { ledgerPath, now: new Date(window().expiresAt) }).status).toBe("EXPIRED");
    expect(inspectProspectiveWindowStartHistory(window(), bytes, ledgerPath)).toMatchObject({ starts: 1,
      status: "HISTORICAL_WINDOW_START_BINDINGS_ONLY", executionAuthority: false });
    expect(resolver(bytes, { ledgerPath, now: new Date("2026-10-14T14:00:00.000Z") }).status).toBe("EXPIRED");
    expect(fs.readFileSync(ledger).equals(bytes)).toBe(true);
  });
  it.each(["before-window", "expiry-boundary", "rollback", "wrong-window", "wrong-record", "wrong-policy",
    "method", "host", "url", "untyped", "browser", "attempt-reused", "ordinal-gap", "target-retry", "campaign-change",
    "general-programme", "scoped-general", "phase-borrow", "group-borrow", "extra"] )("refuses %s history", kind => {
    const first = start(), second = start(policyTarget(), { ordinal: 2 });
    let rows = [first, second];
    if (kind === "before-window") first.at = "2026-10-14T12:59:59.999Z";
    if (kind === "expiry-boundary") second.at = window().expiresAt;
    if (kind === "rollback") second.at = "2026-10-14T13:59:59.999Z";
    if (kind === "wrong-window") first.acquisition.windowId += "-foreign";
    if (kind === "wrong-record") first.acquisition.recordSha256 = "b".repeat(64);
    if (kind === "wrong-policy") first.acquisition.policySha256 = "b".repeat(64);
    if (kind === "method") first.acquisition.method = first.acquisition.method === "HEAD" ? "GET" : "HEAD";
    if (kind === "host") first.host = "foreign.example";
    if (kind === "url") first.acquisition.url = "https://foreign.example/";
    if (kind === "untyped") delete first.acquisition;
    if (kind === "browser") rows = [{ type: "BROWSER", at: first.at, campaign: "TEST", seconds: 1, surface: "TEST" }];
    if (kind === "attempt-reused") rows = [first, start(PROSPECTIVE_TRANSPORT_POLICY.targets.find(row =>
      row.phase === "integration" && row.initialUrl !== first.acquisition.initialUrl))];
    if (kind === "ordinal-gap") second.acquisition.ordinal = 3;
    if (kind === "target-retry") rows = [first, start(policyTarget(), { attemptId: "2".repeat(32) })];
    if (kind === "campaign-change") second.campaign += "-changed";
    if (kind === "general-programme") first.campaign = a6PilotScopeCampaign(window().scope, 0);
    if (kind === "scoped-general") { rows = [start(policyTarget("scoped"))]; rows[0].campaign = "TEST-GENERAL"; }
    if (kind === "phase-borrow") {
      const target = policyTarget("registrationOnePay");
      rows = [start(target), start(target, { ordinal: 2 }), start(target, { ordinal: 3 })];
    }
    if (kind === "group-borrow") {
      const target = policyTarget("scoped");
      rows = [start(target), start(target, { ordinal: 2 }), start(target, { ordinal: 3 })];
    }
    if (kind === "extra") first.acquisition.callerApproved = true;
    expect(() => inspect(rows)).toThrow();
  });
  it("238 otherwise valid integration hops cannot borrow the two-card phase allowance", () => {
    const rows = [], integration = PROSPECTIVE_TRANSPORT_POLICY.targets.filter(row => row.phase === "integration");
    integration.forEach((target, index) => {
      const attemptId = (index + 1).toString(16).padStart(32, "0");
      const hops = index === 0 ? 3 : index < 100 ? 2 : 1;
      for (let ordinal = 1; ordinal <= hops; ordinal++) rows.push(start(target, { ordinal, attemptId }));
    });
    expect(rows).toHaveLength(238);
    expect(() => inspect(rows)).toThrow(/historical phase ceiling/);
  });
  it("prefix rewrite, foreign ledger, policy substitution and torn bytes stay closed", () => {
    const bytes = rowsBytes([start()]), changed = Buffer.from(bytes); changed[20] ^= 1;
    expect(() => inspectProspectiveWindowStartHistory(window(), changed, ledgerPath)).toThrow();
    expect(() => inspectProspectiveWindowStartHistory(window(), bytes, "/tmp/other-ledger")).toThrow();
    expect(() => inspectProspectiveWindowStartHistory({ ...window(), transportPolicySha256: "b".repeat(64) }, bytes, ledgerPath)).toThrow();
    expect(() => inspectProspectiveWindowStartHistory(window(), bytes.subarray(0, -1), ledgerPath)).toThrow();
  });
});
