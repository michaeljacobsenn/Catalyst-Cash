import { describe, expect, it } from "vitest";
import {
  normalizeAuditHistoryNextAction,
  normalizeAuditRecordNextAction,
  normalizeBackupPayloadAuditRecords,
} from "./auditPersistence.js";

function legacyAudit(ts = "audit-1") {
  return {
    date: "2026-05-18",
    ts,
    form: { date: "2026-05-18" },
    parsed: {
      status: "GREEN",
      mode: "FULL",
      sections: {
        nextAction: "Fund Roth IRA\nSend cash from Checking to Roth IRA today.\n$2,175.00",
      },
    },
    isTest: false,
    moveChecks: {},
  };
}

describe("audit nextAction persistence normalization", () => {
  it("hydrates a flattened-only current audit into structured nextAction while preserving derived text", () => {
    const normalized = normalizeAuditRecordNextAction(legacyAudit());

    expect(normalized.parsed.structured.nextAction).toEqual({
      title: "Fund Roth IRA.",
      detail: "Send cash from Checking to Roth IRA today.",
      amount: "$2,175.00",
    });
    expect(normalized.parsed.sections.nextAction).toBe(
      "Fund Roth IRA.\nSend cash from Checking to Roth IRA today.\n$2,175.00"
    );
  });

  it("hydrates flattened-only audit history entries", () => {
    const normalized = normalizeAuditHistoryNextAction([legacyAudit("audit-1"), legacyAudit("audit-2")]);

    expect(normalized).toHaveLength(2);
    expect(normalized[0].parsed.structured.nextAction.title).toBe("Fund Roth IRA.");
    expect(normalized[1].parsed.structured.nextAction.amount).toBe("$2,175.00");
  });

  it("hydrates flattened-only audit records inside backup payloads", () => {
    const normalized = normalizeBackupPayloadAuditRecords({
      app: "Catalyst Cash",
      version: "2.0.0",
      exportedAt: "2026-05-18T12:00:00.000Z",
      data: {
        "current-audit": legacyAudit("current"),
        "audit-history": [legacyAudit("history")],
      },
    });

    expect(normalized.data["current-audit"].parsed.structured.nextAction.detail).toBe(
      "Send cash from Checking to Roth IRA today."
    );
    expect(normalized.data["audit-history"][0].parsed.sections.nextAction).toContain("$2,175.00");
  });
});
