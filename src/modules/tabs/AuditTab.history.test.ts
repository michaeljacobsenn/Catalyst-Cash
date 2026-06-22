import { describe, expect, it } from "vitest";

import type { AuditRecord } from "../../types/index.js";
import { FREE_HISTORY_LIMIT } from "../planCatalog.js";
import { getTierVisibleAuditHistory } from "./AuditTab.js";

function audit(index: number): AuditRecord {
  const date = `2026-06-${String(index + 1).padStart(2, "0")}`;
  return {
    date,
    ts: `${date}T12:00:00.000Z`,
    isTest: false,
    form: { date },
    parsed: { status: "GREEN" },
  } as AuditRecord;
}

describe("AuditTab history visibility", () => {
  it("uses the centralized four-record Free limit without deleting stored records", () => {
    const stored = Array.from({ length: 7 }, (_, index) => audit(index));

    expect(FREE_HISTORY_LIMIT).toBe(4);
    expect(getTierVisibleAuditHistory(stored, false)).toEqual(stored.slice().reverse().slice(0, 4));
    expect(stored).toHaveLength(7);
  });

  it("keeps the full sorted archive visible for Pro", () => {
    const stored = Array.from({ length: 7 }, (_, index) => audit(index));

    expect(getTierVisibleAuditHistory(stored, true)).toEqual(stored.slice().reverse());
  });
});
