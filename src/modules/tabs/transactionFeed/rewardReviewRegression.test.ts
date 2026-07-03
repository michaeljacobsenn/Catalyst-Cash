import { describe, expect, it } from "vitest";

import { analyzeTransactionRewards, buildRewardReviewTransactions } from "./derived";

describe("reward review regression coverage", () => {
  it("excludes payment-shaped loan, credit-card, and brokerage rows from analysis", () => {
    const { transactions, summary } = analyzeTransactionRewards(
      [
        { id: "loan-other", date: "2026-05-11", amount: 682, category: "Other", description: "ACURA PMT", accountName: "Checking" },
        { id: "card-payment", date: "2026-05-11", amount: 450, category: "Other", description: "CAPITAL ONE MOBILE PMT", accountName: "Checking" },
        { id: "brokerage", date: "2026-05-11", amount: 1000, category: "Other", description: "VANGUARD BUY INVESTMENT", accountName: "Checking" },
        { id: "purchase", date: "2026-05-10", amount: 36.4, category: "Dining", description: "Sweetgreen", accountName: "Checking", linkedBankAccountId: "bank_1" },
      ] as never[],
      [{ id: "venture-x", name: "Capital One Venture X Rewards Credit Card" }] as never[],
      undefined,
      [],
      { dateFrom: "2026-05-01", dateTo: "2026-05-31", referenceDate: "2026-05-31" }
    );

    expect(transactions.find((transaction) => transaction.id === "loan-other")?.rewardComparison).toBeUndefined();
    expect(transactions.find((transaction) => transaction.id === "card-payment")?.rewardComparison).toBeUndefined();
    expect(transactions.find((transaction) => transaction.id === "brokerage")?.rewardComparison).toBeUndefined();
    expect(transactions.find((transaction) => transaction.id === "purchase")?.rewardComparison).toBeTruthy();
    expect(summary.totalTxns).toBe(1);
  });

  it("keeps stale excluded transactions out of the reward review source", () => {
    const review = buildRewardReviewTransactions([
      {
        id: "stale-payment",
        date: "2026-05-14",
        amount: 450,
        category: "Other",
        description: "CAPITAL ONE MOBILE PMT",
        optimalCard: { name: "Apple Card", effectiveYield: 2 },
        rewardComparison: {
          usedDisplayName: "Checking",
          actualYield: 0,
          optimalYield: 2,
          actualRewardValue: 0,
          optimalRewardValue: 9,
          incrementalRewardValue: 9,
          usedCardMatched: false,
          usedCardMatchConfidence: "bank",
        },
      },
      {
        id: "eligible",
        date: "2026-05-13",
        amount: 100,
        category: "shopping",
        description: "Bookshop",
        optimalCard: { name: "Apple Card", effectiveYield: 2 },
        rewardComparison: {
          usedDisplayName: "Checking",
          actualYield: 0,
          optimalYield: 2,
          actualRewardValue: 0,
          optimalRewardValue: 2,
          incrementalRewardValue: 2,
          usedCardMatched: false,
          usedCardMatchConfidence: "bank",
        },
      },
    ] as never[]);

    expect(review.map((transaction) => transaction.id)).toEqual(["eligible"]);
  });

  it("does not suggest cards before their owned-since date", () => {
    const { transactions, summary } = analyzeTransactionRewards(
      [
        {
          id: "old-purchase",
          date: "2026-04-08",
          amount: 100,
          category: "shopping",
          description: "Bookshop",
          accountName: "Checking",
          linkedBankAccountId: "bank_1",
        },
      ] as never[],
      [{ id: "future-card", name: "Apple Card", ownedSince: "2026-06-15" }] as never[],
      undefined,
      [],
      { dateFrom: "2026-04-01", dateTo: "2026-04-30", referenceDate: "2026-06-30" }
    );

    expect(transactions[0]?.optimalCard).toBeUndefined();
    expect(transactions[0]?.rewardComparison).toBeUndefined();
    expect(summary.badTxns).toBe(0);
  });
});
