import { describe, expect, it } from "vitest";

import {
  buildSkippedLabel,
  cleanRenewalPaymentLabel,
  formatRenewalDueDate,
  getNextRenewalSortMode,
  getRenewalExpansionKey,
  getRenewalSortLabel,
  getStackScheduleSummary,
  getVisibleStackName,
  itemSignalKeys,
} from "./display";

describe("renewal display helpers", () => {
  it("formats renewal dates, sort labels, and expansion keys", () => {
    expect(formatRenewalDueDate("2026-06-12")).toBe("06-12-2026");
    expect(getRenewalSortLabel("date")).toBe("Next Due");
    expect(getNextRenewalSortMode("date")).toBe("type");
    expect(getRenewalExpansionKey({ name: "Netflix", nextDue: "2026-07-01", amount: 15.99 })).toBe(
      "Netflix-2026-07-01-15.99"
    );
  });

  it("summarizes stack schedules and hides duplicate stack names", () => {
    expect(
      getStackScheduleSummary([
        { name: "Music", amount: 10, interval: 1, intervalUnit: "months", nextDue: "2026-08-01" },
        { name: "Storage", amount: 3, interval: 1, intervalUnit: "months", nextDue: "2026-07-15" },
      ])
    ).toBe("Next: Storage · Jul 15");
    expect(getVisibleStackName("Apple", "Apple")).toBeNull();
    expect(getVisibleStackName("Netflix", "Household streaming")).toBe("Household streaming");
  });

  it("normalizes payment labels and signal keys", () => {
    expect(cleanRenewalPaymentLabel("Cards · Chase Sapphire Preferred")).toBe("Sapphire Preferred");
    expect(
      itemSignalKeys({
        name: "Disney+",
        chargedTo: "Amex Gold",
        source: "Streaming",
        stackParentMerchant: "Disney Bundle",
        stackParentName: "",
      })
    ).toEqual(["disney", "amex_gold", "streaming", "disney_bundle"]);
    expect(buildSkippedLabel({ name: "Gym", amount: 40, interval: 1, intervalUnit: "months", nextDue: "2026-09-01" })).toBe(
      "Skipped — resumes 09-01-2026"
    );
  });
});
