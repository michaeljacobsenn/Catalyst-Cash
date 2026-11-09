import { describe, expect, it } from "vitest";
import { A6_FRESHNESS_CAPACITY, A6_PROSPECTIVE_WINDOW_DESIGN } from "./a6FreshnessCapacity.js";
import { A6_PROSPECTIVE_WINDOW_RECORD_TYPE, A6_PROSPECTIVE_WINDOW_DECISION,
  validateA6ProspectiveAcquisitionWindow, inspectA6ProspectiveWindowTime, a6ProspectiveWindowContainsInterval } from "./a6ProspectiveAcquisitionWindow.js";
import { RECORDED_PROSPECTIVE_ACQUISITION_WINDOWS, inspectRecordedProspectiveWindows } from "../scripts/acquisition-successor-grant-record.mjs";
const record = () => ({ schemaVersion: 1, type: A6_PROSPECTIVE_WINDOW_RECORD_TYPE,
  windowId: "approved-prospective-freshness-window-TEST-only", approvalDecision: A6_PROSPECTIVE_WINDOW_DECISION,
  approvalReference: "TEST ONLY hypothetical explicit source and operating decision; not user approval.",
  approvalReceiptSha256: "a".repeat(64), transportPolicySha256: "b".repeat(64),
  approvedAt: "2026-10-14T13:00:00.000Z", effectiveFrom: "2026-10-14T13:00:00.000Z", expiresAt: "2026-10-15T13:00:00.000Z",
  ledgerPath: A6_FRESHNESS_CAPACITY.ledgerPath, baselineLines: 884, baselineStarts: 884,
  baselineSha256: A6_PROSPECTIVE_WINDOW_DESIGN.baselineSha256, baselineProgrammeStarts: 0,
  sourceIntakeSha256: A6_PROSPECTIVE_WINDOW_DESIGN.sourceIntakeSha256,
  cancellationUrlSetSha256: A6_PROSPECTIVE_WINDOW_DESIGN.cancellationUrlSetSha256,
  operatingCeilingBefore: 913, operatingCeiling: 1133, globalCeiling: 1250,
  reservationStarts: 103, programmeStarts: 72, reserveStarts: 31,
  scope: A6_FRESHNESS_CAPACITY.scope, phaseMaxima: { ...A6_PROSPECTIVE_WINDOW_DESIGN.phaseMaxima, scopedGroups: [2, 2] } });
describe("prospective source-window structure without recorded authority", () => {
  it("validates exact frozen metadata without changing original capacity or granting permission", () => {
    const input = record(), output = validateA6ProspectiveAcquisitionWindow(input);
    expect(output).toEqual(input); expect(Object.isFrozen(output)).toBe(true);
    expect(Object.isFrozen(output.phaseMaxima)).toBe(true); expect(Object.isFrozen(output.phaseMaxima.scopedGroups)).toBe(true);
    input.phaseMaxima.integration = 238; expect(output.phaseMaxima.integration).toBe(237);
    expect(A6_FRESHNESS_CAPACITY.expiresAt).toBe("2026-10-07T14:45:00.000Z");
    expect(A6_PROSPECTIVE_WINDOW_DESIGN.executionAuthority).toBe(false);
  });
  it.each([
    ["baselineLines", 883], ["baselineStarts", 0], ["baselineSha256", "c".repeat(64)],
    ["baselineProgrammeStarts", 4], ["ledgerPath", "/tmp/foreign-ledger.jsonl"],
    ["sourceIntakeSha256", "c".repeat(64)], ["cancellationUrlSetSha256", "c".repeat(64)],
    ["operatingCeilingBefore", 1250], ["operatingCeiling", 1250], ["globalCeiling", 1133],
    ["reservationStarts", 0], ["programmeStarts", 249], ["reserveStarts", 0], ["scope", "EXACT_TEN_RECORD_CAPTURE"],
  ])("refuses altered immutable design %s", (field, value) => {
    expect(() => validateA6ProspectiveAcquisitionWindow({ ...record(), [field]: value })).toThrow("design_binding_invalid");
  });
  it("refuses phase borrowing or substituted per-group limits even at the same total", () => {
    for (const phaseMaxima of [
      { ...record().phaseMaxima, integration: 235, anchor: 6 },
      { ...record().phaseMaxima, scopedGroups: [1, 3] },
      { ...record().phaseMaxima, registrationOnePay: 4, registrationPayPal: 0 },
    ]) expect(() => validateA6ProspectiveAcquisitionWindow({ ...record(), phaseMaxima })).toThrow("design_binding_invalid");
  });
  it("refuses unknown, inherited, getter or symbol fields without resolving caller authority", () => {
    const getter = record(); let reads = 0;
    Object.defineProperty(getter, "approvalDecision", { enumerable: true, get() { reads += 1; return A6_PROSPECTIVE_WINDOW_DECISION; } });
    const symbol = { ...record(), [Symbol("grant")]: true }, extra = { ...record(), executionAuthority: true }, missing = record();
    delete missing.transportPolicySha256;
    for (const value of [getter, symbol, extra, missing, Object.assign(Object.create(null), record())])
      expect(() => validateA6ProspectiveAcquisitionWindow(value)).toThrow("shape_invalid");
    expect(reads).toBe(0);
  });
  it.each([
    ["approvalDecision", "PREPARE_INACTIVE_ONLY"], ["windowId", "approved-freshness-accounting-1250-20261005"],
    ["approvalReceiptSha256", "a".repeat(63)], ["transportPolicySha256", "Z".repeat(64)],
    ["approvalReference", "Continue"], ["approvalReference", "x".repeat(32) + "\n"],
  ])("refuses absent or wrong prospective approval metadata %s", (field, value) => {
    expect(() => validateA6ProspectiveAcquisitionWindow({ ...record(), [field]: value })).toThrow("approval_metadata_invalid");
  });
  it.each([
    ["effectiveFrom", "2026-10-14T13:00:00.001Z"], ["expiresAt", "2026-10-15T13:00:00.001Z"],
    ["expiresAt", "2026-10-14T13:00:00.000Z"], ["approvedAt", "2026-10-14T13:00:00Z"],
  ])("refuses retrospective, overlong, zero or noncanonical window %s", (field, value) => {
    expect(() => validateA6ProspectiveAcquisitionWindow({ ...record(), [field]: value })).toThrow();
  });
  it("approval references reject control characters while retaining ordinary human Unicode", () => {
    for (const code of [0, 9, 10, 13, 31, 127])
      expect(() => validateA6ProspectiveAcquisitionWindow({ ...record(),
        approvalReference: record().approvalReference + String.fromCharCode(code) })).toThrow("approval_metadata_invalid");
    expect(validateA6ProspectiveAcquisitionWindow({ ...record(),
      approvalReference: record().approvalReference + " — 用户" }).approvalReference).toContain("用户");
  });
  it("time inspection denies authority before, during and after the metadata window", () => {
    for (const [instant, status] of [["2026-10-14T12:59:59.999Z", "FUTURE"],
      ["2026-10-14T13:00:00.000Z", "IN_WINDOW_METADATA_ONLY"], ["2026-10-15T13:00:00.000Z", "EXPIRED"]]) {
      expect(inspectA6ProspectiveWindowTime(record(), new Date(instant))).toMatchObject({
        status, executionAuthority: false, grantAvailable: false, ledgerUsage: "NOT_READ" });
    }
    expect(() => inspectA6ProspectiveWindowTime(record(), new Date(NaN))).toThrow("clock_invalid");
    expect(a6ProspectiveWindowContainsInterval(record(), "2026-10-14T13:00:00.000Z", "2026-10-15T13:00:00.000Z")).toBe(true);
    expect(a6ProspectiveWindowContainsInterval(record(), "2026-10-14T12:59:59.999Z", "2026-10-15T13:00:00.000Z")).toBe(false);
    expect(a6ProspectiveWindowContainsInterval(record(), "2026-10-14T13:00:00.000Z", "2026-10-15T13:00:00.001Z")).toBe(false);
    expect(a6ProspectiveWindowContainsInterval(record(), "2026-10-14T13:00:00.000Z", "2026-10-14T13:00:00.000Z")).toBe(false);
  });
  it("production registry is empty, frozen and closed; design choice creates no grant", () => {
    expect(RECORDED_PROSPECTIVE_ACQUISITION_WINDOWS).toEqual([]);
    expect(Object.isFrozen(RECORDED_PROSPECTIVE_ACQUISITION_WINDOWS)).toBe(true);
    expect(inspectRecordedProspectiveWindows()).toEqual({ type: "recorded-prospective-window-inspection",
      recordedWindows: 0, status: "HELD_NOT_RECORDED", executionAuthority: false, actualOperatingCeiling: 913 });
  });
});
