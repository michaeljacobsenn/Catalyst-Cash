import { describe, expect, it } from "vitest";

import {
  attachMissedRewardsToParsedAudit,
  formatAuditMissedRewardsSection,
  getAuditMissedRewardsSection,
  getAuditMissedRewardsExportItems,
  normalizeAuditMissedRewardsSection,
} from "./auditMissedRewards";

const engineOutput = {
  lookbackDays: 90,
  totalMissedValue: 6.74,
  totalTransactionsEvaluated: 18,
  missedTransactionCount: 4,
  reviewMerchantCount: 3,
  topReviewMerchants: [
    { merchantName: "DoorDash", totalDelta: 2.38, txnCount: 1 },
    { merchantName: "IHOP", totalDelta: 1.02, txnCount: 1 },
  ],
  monthlyTotals: [{ month: "2026-07", missedValue: 6.74 }],
  details: [
    {
      id: "txn-1",
      date: "2026-07-07",
      merchantName: "DoorDash",
      amount: 52.84,
      usedCard: "360 Checking",
      actualRewardValue: 0,
      optimalCard: "Chase Freedom Flex",
      optimalRewardValue: 2.38,
      delta: 2.38,
      reasoning: "Dining category rate",
    },
    {
      id: "txn-2",
      date: "2026-07-06",
      merchantName: "IHOP",
      amount: 67.72,
      usedCard: "Amex Blue Business Plus",
      actualRewardValue: 0.68,
      optimalCard: "Chase Freedom Flex",
      optimalRewardValue: 1.7,
      delta: 1.02,
      reasoning: "Dining category rate",
    },
  ],
};

describe("audit missed rewards section", () => {
  it("free tier keeps the aggregate teaser but strips Pro-level detail", () => {
    const section = normalizeAuditMissedRewardsSection(engineOutput, { proEnabled: false });

    expect(section).not.toBeNull();
    expect(section?.totalMissedValue).toBe(6.74);
    expect(section?.missedTransactionCount).toBe(4);
    expect(section?.details).toEqual([]);
    expect(section?.topReviewMerchants).toEqual([]);
    expect(section?.proDetailsIncluded).toBe(false);
    expect(section?.proDetailsAvailable).toBe(true);

    const text = formatAuditMissedRewardsSection(section);
    expect(text).toContain("$6.74 in missed rewards across 4 purchases in the last 90 days.");
    expect(text).toContain("Top transaction details are available with Pro.");
    expect(text).not.toContain("DoorDash");
    expect(text).not.toContain("Chase Freedom Flex");
  });

  it("pro tier includes per-transaction detail capped at the detail limit", () => {
    const section = normalizeAuditMissedRewardsSection(engineOutput, { proEnabled: true, detailLimit: 1 });

    expect(section?.proDetailsIncluded).toBe(true);
    expect(section?.details).toHaveLength(1);
    expect(section?.topReviewMerchants).toHaveLength(1);

    const text = formatAuditMissedRewardsSection(section);
    expect(text).toContain("DoorDash on $52.84: $2.38 missed. Use Chase Freedom Flex instead of 360 Checking.");
    expect(text).not.toContain("IHOP");
    expect(text).not.toContain("available with Pro");
  });

  it("returns null when there is no positive missed value", () => {
    expect(normalizeAuditMissedRewardsSection(null)).toBeNull();
    expect(normalizeAuditMissedRewardsSection({ totalMissedValue: 0, missedTransactionCount: 3 })).toBeNull();
    expect(normalizeAuditMissedRewardsSection({ totalMissedValue: 4.2, missedTransactionCount: 0 })).toBeNull();
  });

  it("drops malformed details, merchants, and monthly totals instead of failing", () => {
    const section = normalizeAuditMissedRewardsSection(
      {
        totalMissedValue: "$3.10",
        missedTransactionCount: "2",
        details: [null, { delta: 0 }, { delta: 1.4, merchantName: "  Corner   Deli " }],
        topReviewMerchants: [{ totalDelta: -2 }, "junk"],
        monthlyTotals: [{ month: "07-2026", missedValue: 3 }, { month: "2026-07", missedValue: 3.1 }],
      },
      { proEnabled: true }
    );

    expect(section?.totalMissedValue).toBe(3.1);
    expect(section?.details).toEqual([
      expect.objectContaining({ merchantName: "Corner Deli", delta: 1.4 }),
    ]);
    expect(section?.topReviewMerchants).toEqual([]);
    expect(section?.monthlyTotals).toEqual([{ month: "2026-07", missedValue: 3.1 }]);
  });

  it("attaches the section to a parsed audit for persistence and exports", () => {
    const parsed = { structured: { qualityScore: "A" }, sections: { nextAction: "Review" } };
    const next = attachMissedRewardsToParsedAudit(parsed, engineOutput, { proEnabled: false });

    expect(next).not.toBe(parsed);
    expect((next as Record<string, unknown>).missedRewards).toEqual(
      expect.objectContaining({ totalMissedValue: 6.74, proDetailsIncluded: false })
    );
    expect((next.structured as Record<string, unknown>).missedRewards).toEqual(
      expect.objectContaining({ totalMissedValue: 6.74 })
    );
    expect((next.sections as Record<string, unknown>).missedRewards).toContain("$6.74 in missed rewards");

    const exportItems = getAuditMissedRewardsExportItems(next);
    expect(exportItems[0]).toContain("$6.74 in missed rewards");

    expect(attachMissedRewardsToParsedAudit(parsed, null)).toBe(parsed);
  });

  it("re-reading a persisted free-tier audit never resurrects Pro detail", () => {
    const persisted = attachMissedRewardsToParsedAudit(
      { structured: {}, sections: {} },
      engineOutput,
      { proEnabled: false }
    );

    const items = getAuditMissedRewardsExportItems(persisted);
    expect(items.join("\n")).not.toContain("DoorDash");
    // Persisted free audits strip details entirely, so the export carries the
    // aggregate line only (the Pro teaser exists on the live surface, where
    // details are still present at normalize time).
    expect(items[0]).toContain("$6.74 in missed rewards across 4 purchases");
    expect(items).toHaveLength(1);
  });

  it("grandfathers stored Pro-era audit detail after subscription downgrade", () => {
    const persistedWhilePro = attachMissedRewardsToParsedAudit(
      { structured: {}, sections: {} },
      engineOutput,
      { proEnabled: true }
    );

    // The current tier is deliberately not an input when re-reading history:
    // the persisted proDetailsIncluded marker is the downgrade doctrine.
    const afterDowngrade = getAuditMissedRewardsSection(persistedWhilePro);
    expect(afterDowngrade?.proDetailsIncluded).toBe(true);
    expect(afterDowngrade?.details[0]).toMatchObject({ merchantName: "DoorDash", delta: 2.38 });
    expect(formatAuditMissedRewardsSection(afterDowngrade)).toContain("Use Chase Freedom Flex instead of 360 Checking");
  });
});
