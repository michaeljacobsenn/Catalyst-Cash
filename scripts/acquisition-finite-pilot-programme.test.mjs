// Finite inactive source programme; all accounting is an immutable disposable 884 fixture.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { finitePilotWindowsForTest } from "./test-helpers/finite-pilot-window-fixture.mjs";
import { validateA6FinitePilotWindow, A6_PROSPECTIVE_WINDOW_DESIGN, A6_FRESHNESS_CAPACITY,
  A6_PROSPECTIVE_WINDOW_DECISION } from "../shared/a6FreshnessCapacity.js";
import { validateA6PilotAllocation, admitA6PilotStart } from "../shared/a6PilotAllocation.js";
import { sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
import { validateProspectiveWindowRecords, validateProspectiveWindowLedger, inspectProspectiveWindowStartHistory,
  prospectiveWindowResolverUnder, resolveRecordedProspectiveWindow } from "./acquisition-prospective-window.mjs";
import { PROSPECTIVE_TRANSPORT_POLICY, PROSPECTIVE_TRANSPORT_POLICY_SHA256 } from "./acquisition-prospective-transport-policy.mjs";
import { a6PilotScopeCampaign } from "../shared/a6PilotScopes.js";
const baseline = fs.readFileSync(new URL("./test-fixtures/approved-ledger-prefix-884.jsonl", import.meta.url));
const ledgerPath = A6_FRESHNESS_CAPACITY.ledgerPath, sha = b => crypto.createHash("sha256").update(b).digest("hex");
const roots = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
function resolver(records) {
  const witnessDirectory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "prospective-window-TEST-C230-")));
  fs.chmodSync(witnessDirectory, 0o700); roots.push(witnessDirectory);
  return { resolve: prospectiveWindowResolverUnder(records, { witnessDirectory }), witnessDirectory };
}
function rowsForWindow(record, { anchor = 0, scoped = 0, registration = false } = {}) {
  const rows = [], recordSha256 = sha256Canonical(record);
  const add = (target, ordinal, attemptId) => rows.push({ type: "START",
    at: new Date(Date.parse(record.effectiveFrom) + (rows.length + 1) * 5000).toISOString(),
    campaign: target.phase === "scoped" ? a6PilotScopeCampaign(record.scope, target.groupIndex) : "C230-TEST-GENERAL",
    host: new URL(target.initialUrl).hostname, transport: target.phase === "scoped" ? "watcher-pinned-https:" + "b".repeat(64) : "accounted:" + attemptId + ":" + ordinal,
    acquisition: { schemaVersion: 1, windowId: record.windowId, recordSha256, policySha256: PROSPECTIVE_TRANSPORT_POLICY_SHA256,
      phase: target.phase, initialUrl: target.initialUrl, url: target.initialUrl, method: target.method, attemptId, ordinal } });
  for (const [phase, count] of [["registrationOnePay", registration ? 2 : 0], ["registrationPayPal", registration ? 2 : 0], ["anchor", anchor], ["scoped", scoped]]) {
    const targets = PROSPECTIVE_TRANSPORT_POLICY.targets.filter(t => t.phase === phase);
    for (let n = 0; n < count; n++) {
      const index = targets.length === 1 ? 0 : Math.floor(n / 2), ordinal = targets.length === 1 ? n + 1 : n % 2 + 1;
      const attemptId = sha(Buffer.from(record.windowId + phase + index)).slice(0, 32);
      add(targets[index], ordinal, attemptId);
    }
  }
  return rows;
}
const bytesFor = rows => Buffer.concat([baseline, Buffer.from(rows.map(row => JSON.stringify(row) + "\n").join(""))]);
const inspect = (records, rows, selected = records.at(-1)) => inspectProspectiveWindowStartHistory(selected, bytesFor(rows), ledgerPath, records);
function legacyWindow({ before = false } = {}) {
  const { programme: _programme, windowIndex: _index, predecessorRecordSha256: _predecessor, ...value } = finitePilotWindowsForTest()[0];
  const effectiveFrom = before ? "2026-10-29T18:00:00.000Z" : "2026-11-07T14:00:00.000Z";
  return { ...value, schemaVersion: 1, windowId: "approved-prospective-freshness-window-C230-TEST-legacy",
    approvalDecision: A6_PROSPECTIVE_WINDOW_DECISION, approvedAt: effectiveFrom, effectiveFrom,
    expiresAt: new Date(Date.parse(effectiveFrom) + 2 * 3600000).toISOString(), operatingCeiling: 1133,
    phaseMaxima: { ...A6_PROSPECTIVE_WINDOW_DESIGN.phaseMaxima, scopedGroups: [2, 2] } };
}
function allocation(record, rows = []) {
  const history = inspectProspectiveWindowStartHistory(record, bytesFor(rows), ledgerPath, finitePilotWindowsForTest());
  const starts = 884 + rows.length;
  return { schemaVersion: 5, type: "a6-pilot-start-allocation", allocationId: "C230-TEST-allocation",
    appSnapshotCommit: "a".repeat(40), manifestDigest: "0".repeat(64), runtimeRootHash: "1".repeat(64),
    selectionHash: "2".repeat(64), sourceGroupsHash: "3".repeat(64), releaseBindingHash: "4".repeat(64),
    ledgerPath, ledgerPrefixSha256: sha(bytesFor(rows)), ledgerPrefixRecords: starts, ledgerPrefixStarts: starts,
    globalConsumedStarts: starts, pilotConsumedStarts: history.cumulativeScopedStarts,
    groupConsumedStarts: [...history.cumulativeScopedGroups], futurePilotStarts: 4, futureGroupStarts: [2, 2],
    choiceARemainingStarts: 1250 - starts - 31 - 72, reserveStarts: 31, globalCeiling: 1250,
    capacity: A6_FRESHNESS_CAPACITY, acquisitionWindow: record, windowConsumedStarts: history.phaseStarts.scoped,
    windowGroupConsumedStarts: [...history.scopedGroups] };
}
describe("finite eight-window source programme without live adoption", () => {
  it("empty production registry stays held and the legacy1133 design remains inactive", () => {
    expect(resolveRecordedProspectiveWindow(null)).toMatchObject({ status: "HELD_NOT_RECORDED", executionAuthority: false });
    expect(A6_PROSPECTIVE_WINDOW_DESIGN).toMatchObject({ state: "INACTIVE", proposedOperatingCeiling: 1133 });
  });
  it("validates one actual approval instant and eight successive civil dates through DST", () => {
    const records = finitePilotWindowsForTest();
    expect(validateProspectiveWindowRecords(records)).toHaveLength(8);
    for (const record of records) expect(validateA6FinitePilotWindow(record).approvedAt).toBe(records[0].approvedAt);
    expect(Date.parse(records[2].effectiveFrom) - Date.parse(records[1].effectiveFrom)).toBe(25 * 3600000);
    expect(records[0].phaseMaxima).toMatchObject({ integration: 0, scoped: 0, registrationPayPal: 2 });
    expect(records[1].phaseMaxima).toMatchObject({ integration: 0, scoped: 4, registrationPayPal: 0 });
  });
  it.each(["missing", "ninth", "reordered", "predecessor", "approval", "overlap", "date", "long", "baseline", "ceiling", "integration", "registration", "rehearsal-scoped"])("refuses %s programme drift", fault => {
    const records = structuredClone(finitePilotWindowsForTest());
    if (fault === "missing") records.pop();
    if (fault === "ninth") records.push(records[7]);
    if (fault === "reordered") [records[1], records[2]] = [records[2], records[1]];
    if (fault === "predecessor") records[2].predecessorRecordSha256 = "f".repeat(64);
    if (fault === "approval") records[2].approvedAt = records[2].effectiveFrom;
    if (fault === "overlap") records[0].programme.windows[1].effectiveFrom = records[0].expiresAt;
    if (fault === "date") records[0].programme.windows[2].civilDate = records[0].programme.windows[1].civilDate;
    if (fault === "long") records[0].programme.windows[0].expiresAt = new Date(Date.parse(records[0].effectiveFrom) + 86400001).toISOString();
    if (fault === "baseline") records[0].programme.baselineSha256 = "f".repeat(64);
    if (fault === "ceiling") records[0].operatingCeiling++;
    if (fault === "integration") records[0].phaseMaxima.integration = 1;
    if (fault === "registration") records[1].phaseMaxima.registrationPayPal = 2;
    if (fault === "rehearsal-scoped") records[0].phaseMaxima.scoped = 4;
    expect(() => validateProspectiveWindowRecords(records)).toThrow();
  });
  it("audits exact56 including36GENERAL/20SCOPED/group10 over all eight windows", () => {
    const records = finitePilotWindowsForTest(), rows = records.flatMap((r, i) => rowsForWindow(r,
      { registration: i === 0, anchor: 4, scoped: i && i <= 5 ? 4 : 0 }));
    expect(rows).toHaveLength(56);
    expect(inspect(records, rows)).toMatchObject({ cumulativeScopedStarts: 20, cumulativeScopedGroups: [10, 10] });
    expect(sha(bytesFor(rows).subarray(0, baseline.length))).toBe(A6_PROSPECTIVE_WINDOW_DESIGN.baselineSha256);
    const extra = rowsForWindow(records[6], { scoped: 2 });
    expect(() => inspect(records, [...rows.slice(0, -4), ...extra, ...rows.slice(-4)])).toThrow();
  });
  it.each(["twenty-first", "eleventh-group"])("refuses %s SCOPED START without resetting prior windows", fault => {
    const records = finitePilotWindowsForTest(), rows = records.flatMap((r, i) => rowsForWindow(r,
      { scoped: i && i <= 5 ? (fault === "twenty-first" ? 4 : 2) : 0 }));
    expect(inspect(records, rows).cumulativeScopedStarts).toBe(fault === "twenty-first" ? 20 : 10);
    expect(() => inspect(records, [...rows, ...rowsForWindow(records[6], { scoped: 1 })])).toThrow("finite programme");
  });
  it("retains separately approved legacy usage in the exact programme prefix", () => {
    const legacy = legacyWindow({ before: true }), prior = rowsForWindow(legacy, { anchor: 1 });
    const records = finitePilotWindowsForTest({ baselineLines: 885, baselineStarts: 885, baselineSha256: sha(bytesFor(prior)) });
    const combined = [legacy, ...records], rows = [...prior, ...rowsForWindow(records[0], { registration: true, anchor: 2 })];
    expect(inspect(combined, rows)).toMatchObject({ cumulativeScopedStarts: 0 });
    expect(inspect(combined, rows).windows.map(w => w.starts)).toEqual([1, 6, 0, 0, 0, 0, 0, 0, 0]);
    const missingPrefix = finitePilotWindowsForTest();
    expect(() => inspect([legacy, ...missingPrefix], prior)).toThrow("prefix");
  });
  it("later legacy usage above940 remains inspectable without raising a finite window's ceiling", () => {
    const records = finitePilotWindowsForTest(), rows = records.flatMap((r, i) => rowsForWindow(r,
      { registration: i === 0, anchor: 4, scoped: i && i <= 5 ? 4 : 0 })), legacy = legacyWindow();
    const combined = [...records, legacy], allRows = [...rows, ...rowsForWindow(legacy, { anchor: 1 })];
    expect(allRows).toHaveLength(57);
    expect(inspect(combined, allRows, records[0]).windows.at(-1).starts).toBe(1);
    expect(records[0].operatingCeiling).toBe(940);
  });
  it("charges previous windows after rollover and refuses rollback even after resolver restart", () => {
    const records = finitePilotWindowsForTest(), rows = rowsForWindow(records[0], { registration: true, anchor: 2 });
    const { resolve, witnessDirectory } = resolver(records), bytes = bytesFor(rows);
    const second = resolve(bytes, { ledgerPath, now: new Date(records[1].effectiveFrom) });
    expect(second).toMatchObject({ status: "RECORDED_WINDOW_BOUND_METADATA", window: { windowIndex: 1 }, reservation: { totalStarts: 890 } });
    expect(inspect(records, rows, records[1])).toMatchObject({ starts: 0, cumulativeScopedStarts: 0 });
    const restarted = prospectiveWindowResolverUnder(records, { witnessDirectory });
    expect(restarted(bytes, { ledgerPath, now: new Date(records[0].effectiveFrom) }).status).toBe("CLOCK_ROLLBACK");
    expect(restarted.inspect(bytes, { ledgerPath, now: new Date(records[1].effectiveFrom) }).history.windows[0].starts).toBe(6);
  });
  it("refuses changed884/prefix, foreign window metadata and next-day registration in retained history", () => {
    const records = finitePilotWindowsForTest(), rows = rowsForWindow(records[1], { registration: true });
    expect(() => inspect(records, rows)).toThrow("phase ceiling");
    const valid = rowsForWindow(records[1], { anchor: 1 }); valid[0].acquisition.recordSha256 = "f".repeat(64);
    expect(() => inspect(records, valid)).toThrow();
    const changed = Buffer.from(baseline); changed[200] ^= 1;
    expect(() => validateProspectiveWindowLedger(records[0], changed, ledgerPath)).toThrow();
  });
  it("separates cumulative20/group10 allocation from this window4/group2 without resetting usage", () => {
    const records = finitePilotWindowsForTest(), rows = rowsForWindow(records[1], { scoped: 4 }), value = allocation(records[2], rows);
    expect(validateA6PilotAllocation(value)).toMatchObject({ pilotConsumedStarts: 4, windowConsumedStarts: 0 });
    const observed = { globalStarts: 888, pilotStarts: 4, groupIndex: 0, groupStarts: 2,
      ledgerPrefixSha256: value.ledgerPrefixSha256, windowId: records[2].windowId, windowStarts: 0, windowGroupStarts: 0 };
    expect(admitA6PilotStart(value, observed)).toMatchObject({ globalLimit: 940, pilotLimit: 8, groupLimit: 4 });
    expect(() => admitA6PilotStart(value, { ...observed, windowId: records[1].windowId })).toThrow("finite_observed");
    expect(() => admitA6PilotStart(value, { ...observed, windowStarts: 1 })).toThrow("finite_observed");
    expect(() => validateA6PilotAllocation({ ...value, pilotConsumedStarts: 19, groupConsumedStarts: [10, 9] })).toThrow();
    expect(() => validateA6PilotAllocation({ ...value, windowConsumedStarts: 4, windowGroupConsumedStarts: [2, 2] })).toThrow();
  });
});
