import { describe, expect, it } from "vitest";

import { inferMerchantIdentity } from "../../../../shared/merchantIdentity";
import { analyzeTransactionRewards } from "./derived";
import { buildRewardComparison } from "./helpers";

const currentMonthDate = (day = 12) => {
  const now = new Date();
  const safeDay = Math.min(Math.max(day, 1), 28);
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(safeDay).padStart(2, "0")}`;
};

describe("superstore rewards math", () => {
  it("does not apply grocery bonus rewards to superstores categorized as groceries", () => {
    const target = inferMerchantIdentity({
      merchantName: "Target",
      category: "Groceries",
    });
    expect(target.merchantBrand).toBe("target");

    const comparison = buildRewardComparison(
      {
        amount: 100,
        category: "Groceries",
        merchantName: "Target",
        linkedCardId: "grocery",
      },
      [
        { id: "grocery", name: "American Express Blue Cash Preferred Card" },
        { id: "flat", name: "Apple Card" },
      ] as never[],
      undefined,
      { evidenceMode: "manual-preview" }
    );

    expect(comparison?.bestCard?.id).toBe("flat");
    expect(comparison?.actualYield).toBe(1);
    expect(comparison?.optimalYield).toBe(2);
    expect(comparison?.incrementalRewardValue).toBeCloseTo(1);
  });

  it("keeps Target grocery labels out of grocery-bonus missed reward math", () => {
    const { transactions, summary } = analyzeTransactionRewards(
      [
        {
          id: "target-grocery-label",
          date: currentMonthDate(12),
          amount: 100,
          category: "Groceries",
          merchantName: "Target",
          accountName: "Blue Cash Preferred",
          linkedCardId: "grocery",
        },
      ] as never[],
      [
        { id: "grocery", name: "American Express Blue Cash Preferred Card" },
        { id: "flat", name: "Apple Card" },
      ] as never[],
      undefined,
      [],
      { evidenceMode: "manual-preview" }
    );

    expect(transactions[0]?.optimalCard?.id).toBe("flat");
    expect(transactions[0]?.rewardComparison?.actualYield).toBe(1);
    expect(transactions[0]?.rewardComparison?.optimalYield).toBe(2);
    expect(transactions[0]?.rewardComparison?.incrementalRewardValue).toBeCloseTo(1);
    expect(transactions[0]?.rewardComparison?.homeEvidenceQualified).toBe(false);
    expect(summary.totalMissedValue).toBe(0);
  });
});
