// Held draft TEST: fixed production registry stays empty. Only this test adapts
// the diagnostic's immutable provider and canonical path to a disposable ledger.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const seam = vi.hoisted(() => ({ ledgerPath: null, inspect: null }));
vi.mock("../shared/a6FreshnessCapacity.js", async original => {
  const actual = await original();
  return { ...actual, A6_FRESHNESS_CAPACITY: { ...actual.A6_FRESHNESS_CAPACITY,
    get ledgerPath() { return seam.ledgerPath ?? actual.A6_FRESHNESS_CAPACITY.ledgerPath; } } };
});
vi.mock("./acquisition-prospective-window.mjs", async original => ({ ...await original(),
  inspectRecordedProspectiveWindow: (bytes, options) => seam.inspect(bytes, options) }));
import { inspectPilotPreclaimReadiness } from "./freshness-pilot-preclaim-readiness.mjs";
const actualCapacity = await vi.importActual("../shared/a6FreshnessCapacity.js");
const actualWindow = await vi.importActual("./acquisition-prospective-window.mjs");
const { PROSPECTIVE_TRANSPORT_POLICY_SHA256 } = await import("./acquisition-prospective-transport-policy.mjs");
const baseline = fs.readFileSync(new URL("./test-fixtures/approved-ledger-prefix-884.jsonl", import.meta.url));
const realLedgerPath = actualCapacity.A6_FRESHNESS_CAPACITY.ledgerPath;
let root, config, resolver;
const record = () => ({ schemaVersion: 1, type: actualCapacity.A6_PROSPECTIVE_WINDOW_RECORD_TYPE,
  windowId: "approved-prospective-freshness-window-TEST-preclaim-only",
  approvalDecision: actualCapacity.A6_PROSPECTIVE_WINDOW_DECISION,
  approvalReference: "TEST ONLY hypothetical metadata, not an actual human approval or source grant.",
  approvalReceiptSha256: "a".repeat(64), transportPolicySha256: PROSPECTIVE_TRANSPORT_POLICY_SHA256,
  approvedAt: "2026-10-14T13:00:00.000Z", effectiveFrom: "2026-10-14T13:00:00.000Z", expiresAt: "2026-10-15T13:00:00.000Z",
  ledgerPath: realLedgerPath, baselineLines: 884, baselineStarts: 884,
  baselineSha256: actualCapacity.A6_PROSPECTIVE_WINDOW_DESIGN.baselineSha256, baselineProgrammeStarts: 0,
  sourceIntakeSha256: actualCapacity.A6_PROSPECTIVE_WINDOW_DESIGN.sourceIntakeSha256,
  cancellationUrlSetSha256: actualCapacity.A6_PROSPECTIVE_WINDOW_DESIGN.cancellationUrlSetSha256,
  operatingCeilingBefore: 913, operatingCeiling: 1133, globalCeiling: 1250, reservationStarts: 103,
  programmeStarts: 72, reserveStarts: 31, scope: actualCapacity.A6_FRESHNESS_CAPACITY.scope,
  phaseMaxima: { ...actualCapacity.A6_PROSPECTIVE_WINDOW_DESIGN.phaseMaxima, scopedGroups: [2, 2] } });
function bind(input = record()) {
  resolver = actualWindow.prospectiveWindowResolverUnder([input], { witnessDirectory: root });
  seam.inspect = (bytes, options) => {
    expect(options).toEqual({ ledgerPath: config.ledgerPath });
    // Explicit TEST path substitution; the original resolver still checks the
    // exact immutable 884 prefix, window structure, history and private witness.
    return resolver.inspect(bytes, { ledgerPath: realLedgerPath, now: new Date() });
  };
}
const snapshot = () => fs.readdirSync(root).sort().map(name => [name, fs.readFileSync(path.join(root, name)).toString("hex")]);
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-10-14T14:00:00.000Z"));
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "prospective-window-TEST-"))); fs.chmodSync(root, 0o700);
  seam.ledgerPath = path.join(root, "TEST-ledger.jsonl"); fs.writeFileSync(seam.ledgerPath, baseline, { mode: 0o600 });
  config = { activation: "INACTIVE", signingPath: "K1_SUPERVISED", stateRoot: root, ledgerPath: seam.ledgerPath,
    appSnapshotCommit: "b".repeat(40), configSha256: "c".repeat(64), ownerPrincipalId: "TEST-only", ownerEpoch: 1,
    maximumStarts: 4, expectedSourceCount: 2, expectedHosts: ["www.paypal.com", "www.onepay.com"] };
  bind();
});
afterEach(() => { vi.useRealTimers(); seam.ledgerPath = null; seam.inspect = null; fs.rmSync(root, { recursive: true }); });
it("reports exact current metadata as diagnostic only, without presence, claims, grants or writes", () => {
  const before = snapshot(), result = inspectPilotPreclaimReadiness(config);
  expect(result).toMatchObject({ status: "HOLD", launchAllowed: false, claimCreated: false, counted: false,
    stoppedAt: "PILOT_K1_PRESENCE_UNAVAILABLE", presence: "UNAVAILABLE_NAME_IS_NOT_PRESENCE",
    grant: { status: "CURRENT_DIAGNOSTIC_ONLY", family: "RECORDED_PROSPECTIVE_METADATA_ONLY", starts: 884,
      approvalAuthenticated: false, executionAuthority: false, lapseWitnessWritten: false } });
  expect(actualWindow.RECORDED_PROSPECTIVE_ACQUISITION_WINDOWS).toEqual([]);
  expect(snapshot()).toEqual(before);
});
it.each(["FUTURE", "EXPIRED"])("retains %s as a hold with no legacy fallback or lapse write", status => {
  if (status === "FUTURE") bind({ ...record(), approvedAt: "2026-10-14T15:00:00.000Z",
    effectiveFrom: "2026-10-14T15:00:00.000Z", expiresAt: "2026-10-15T15:00:00.000Z" });
  else vi.setSystemTime(new Date(record().expiresAt));
  const before = snapshot(), result = inspectPilotPreclaimReadiness(config);
  expect(result.grant).toMatchObject({ status, executionAuthority: false, lapseWitnessWritten: false });
  expect(result.launchAllowed).toBe(false); expect(snapshot()).toEqual(before);
});
it("a genuine disposable lapse remains expired after clock rollback and diagnostic rereads write nothing", () => {
  resolver(baseline, { ledgerPath: realLedgerPath, now: new Date(record().expiresAt) });
  const before = snapshot();
  expect(inspectPilotPreclaimReadiness(config).grant.status).toBe("EXPIRED");
  expect(snapshot()).toEqual(before);
});
it.each(["prefix", "history", "resolver"])("unreadable %s never falls back to an old or zero allowance", fault => {
  if (fault === "prefix") {
    const rows = baseline.toString().trimEnd().split("\n").map(JSON.parse); rows[0].campaign += "-CHANGED";
    fs.writeFileSync(config.ledgerPath, rows.map(JSON.stringify).join("\n") + "\n");
  } else if (fault === "history") fs.appendFileSync(config.ledgerPath, JSON.stringify({ type: "START",
    at: "2026-10-14T13:30:00.000Z", campaign: "TEST-GENERAL", host: "example.invalid", transport: "TEST" }) + "\n");
  else seam.inspect = () => { throw new Error("TEST private witness unreadable"); };
  const before = snapshot(), result = inspectPilotPreclaimReadiness(config);
  expect(result.grant.status).toBe("UNREADABLE_OR_UNQUALIFIED"); expect(result.launchAllowed).toBe(false);
  expect(snapshot()).toEqual(before);
});
it.each(["operating", "general", "phase"])("exhausted %s metadata cannot reach a day claim", fault => {
  const inspect = seam.inspect;
  seam.inspect = (bytes, options) => {
    const value = inspect(bytes, options);
    // Explicit TEST metadata mutation tests the diagnostic's conservative
    // allowance branch; it is not proof of a ledger append or live admission.
    return fault === "phase" ? { ...value, history: { ...value.history, phaseStarts: { ...value.history.phaseStarts, anchor: 4 } } }
      : { ...value, reservation: { ...value.reservation,
        ...(fault === "operating" ? { totalStarts: 1133 } : { nonProgrammeStarts: 1147 }) } };
  };
  const before = snapshot(), result = inspectPilotPreclaimReadiness(config);
  expect(result.grant.status).toBe("EXHAUSTED"); expect(result.claimCreated).toBe(false); expect(snapshot()).toEqual(before);
});
it("an unrecorded registry preserves the expired legacy diagnostic and caller fields cannot replace it", () => {
  seam.inspect = () => ({ status: "HELD_NOT_RECORDED", window: null, executionAuthority: false });
  const before = snapshot(), result = inspectPilotPreclaimReadiness({ ...config, record: record(), now: "2099-01-01" });
  expect(result.grant.status).toBe("EXPIRED"); expect(result.launchAllowed).toBe(false); expect(snapshot()).toEqual(before);
});
it("an unknown provider status cannot impersonate the diagnostic's own current status", () => {
  const inspect = seam.inspect;
  seam.inspect = (bytes, options) => ({ ...inspect(bytes, options), status: "CURRENT_DIAGNOSTIC_ONLY" });
  const before = snapshot(), result = inspectPilotPreclaimReadiness(config);
  expect(result.grant.status).toBe("UNREADABLE_OR_UNQUALIFIED");
  expect(result.stoppedAt).toBe("PILOT_ACQUISITION_GRANT_UNAVAILABLE");
  expect(snapshot()).toEqual(before);
});
