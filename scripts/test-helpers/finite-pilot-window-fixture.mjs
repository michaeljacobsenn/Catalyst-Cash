// Disposable metadata for the finite pilot's TEST cases. No approval, grant or I/O.
import { A6_FRESHNESS_CAPACITY as capacity, A6_PROSPECTIVE_WINDOW_DESIGN as design,
  A6_PROSPECTIVE_WINDOW_RECORD_TYPE, A6_FINITE_PILOT_DECISION } from "../../shared/a6FreshnessCapacity.js";
import { sha256Canonical } from "../catalog-maintenance-adapter-contracts.mjs";
import { PROSPECTIVE_TRANSPORT_POLICY_SHA256 } from "../acquisition-prospective-transport-policy.mjs";
export function finitePilotWindowsForTest({ baselineLines = 884, baselineStarts = 884,
  baselineSha256 = design.baselineSha256, starts: suppliedStarts = null } = {}) {
  // Daylight-saving change lies between day1 and day2; daily windows retain 09:00 local.
  const starts = suppliedStarts ?? ["2026-10-30T18:00:00.000Z", "2026-10-31T13:00:00.000Z",
    "2026-11-01T14:00:00.000Z", "2026-11-02T14:00:00.000Z", "2026-11-03T14:00:00.000Z",
    "2026-11-04T14:00:00.000Z", "2026-11-05T14:00:00.000Z", "2026-11-06T14:00:00.000Z"];
  const windows = starts.map((effectiveFrom, index) => ({ windowId: "approved-prospective-freshness-window-C230-TEST-" + index,
    civilDate: new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(effectiveFrom)),
    effectiveFrom, expiresAt: new Date(Date.parse(effectiveFrom) + 2 * 3600000).toISOString(),
    predecessorWindowId: index ? "approved-prospective-freshness-window-C230-TEST-" + (index - 1) : null }));
  const programme = { programmeId: "approved-finite-pilot-C230-TEST", baselineLines, baselineStarts, baselineSha256, windows };
  const records = [];
  for (const [windowIndex, child] of windows.entries()) records.push({ schemaVersion: 2, type: A6_PROSPECTIVE_WINDOW_RECORD_TYPE,
    windowId: child.windowId, approvalDecision: A6_FINITE_PILOT_DECISION,
    approvalReference: "TEST ONLY hypothetical finite pilot approval; not actual user consent or execution authority.",
    approvalReceiptSha256: "a".repeat(64), approvedAt: starts[0], effectiveFrom: child.effectiveFrom, expiresAt: child.expiresAt,
    ledgerPath: capacity.ledgerPath, baselineLines: 884, baselineStarts: 884, baselineSha256: design.baselineSha256,
    baselineProgrammeStarts: 0, sourceIntakeSha256: design.sourceIntakeSha256,
    cancellationUrlSetSha256: design.cancellationUrlSetSha256, transportPolicySha256: PROSPECTIVE_TRANSPORT_POLICY_SHA256,
    operatingCeilingBefore: 913, operatingCeiling: baselineStarts + 56, globalCeiling: 1250,
    reservationStarts: 103, programmeStarts: 72, reserveStarts: 31, scope: capacity.scope,
    phaseMaxima: { integration: 0, registrationOnePay: windowIndex ? 0 : 2, registrationPayPal: windowIndex ? 0 : 2,
      anchor: 4, scoped: windowIndex ? 4 : 0, scopedGroups: windowIndex ? [2, 2] : [0, 0] },
    programme, windowIndex, predecessorRecordSha256: windowIndex ? sha256Canonical(records.at(-1)) : null });
  return records;
}
