import { describe, expect, it } from "vitest";

import { buildPotentialOpportunities } from "../../potentialOpportunities/model";
import { aggregateReviewMerchants } from "../../rewardsDecisionContext";
import { analyzeTransactionRewards, buildRewardReviewTransactions } from "./derived";
import { shouldHighlightRewardMiss } from "./helpers";
import { buildMerchantPotentialExclusionRule } from "./merchantCategoryRules";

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

  it("removes merchant-excluded misses from review source and row callouts while keeping earned comparison data", () => {
    const exclusion = buildMerchantPotentialExclusionRule({ merchantName: "Bookshop" });
    const transactionsInput = [
        {
          id: "bookshop",
          date: "2026-05-10",
          amount: 100,
          category: "shopping",
          merchantName: "Bookshop",
          accountName: "Quicksilver",
          linkedCardId: "card-quicksilver",
        },
      ];
    const cards = [
        { id: "card-quicksilver", name: "Quicksilver Cash Rewards", institution: "Capital One" },
        { id: "card-apple", name: "Apple Card", institution: "Apple" },
      ];
    const analyze = (merchantCategoryRules = []) => {
      const analysis = analyzeTransactionRewards(
        transactionsInput as never[],
        cards as never[],
        undefined,
        [],
        {
          dateFrom: "2026-05-01",
          dateTo: "2026-05-31",
          referenceDate: "2026-05-31",
          merchantCategoryRules,
        }
      );
      const reviewTransactions = buildRewardReviewTransactions(analysis.transactions);
      const reviewMerchants = aggregateReviewMerchants(reviewTransactions.map((transaction) => ({
        merchantName: transaction.merchantName || transaction.description || transaction.name,
        delta: transaction.rewardComparison?.incrementalRewardValue,
      })));
      const potential = buildPotentialOpportunities({
        missedRewards: {
          totalMissedValue: analysis.summary.totalMissedValue,
          missedTransactionCount: reviewTransactions.length,
          reviewMerchantCount: reviewMerchants.length,
          topReviewMerchants: reviewMerchants,
          lookbackDays: 90,
        },
        isPro: true,
      });
      return { ...analysis, reviewTransactions, potential };
    };

    const restored = analyze();
    const excluded = analyze(exclusion ? [exclusion] : []);

    expect(restored.reviewTransactions.map((transaction) => transaction.id)).toEqual(["bookshop"]);
    expect(shouldHighlightRewardMiss(restored.transactions[0]?.rewardComparison)).toBe(true);
    expect(restored.potential.items.map((item) => item.id)).toContain("missed-rewards");

    expect(excluded.transactions[0]?.rewardComparison?.actualRewardValue).toBeGreaterThan(0);
    expect(excluded.transactions[0]?.rewardComparison?.potentialExcluded).toBe(true);
    expect(shouldHighlightRewardMiss(excluded.transactions[0]?.rewardComparison)).toBe(false);
    expect(excluded.reviewTransactions.map((transaction) => transaction.id)).toEqual([]);
    expect(excluded.potential.items.map((item) => item.id)).not.toContain("missed-rewards");
    expect(excluded.summary.badTxns).toBe(0);
    expect(excluded.summary.totalMissedValue).toBe(0);
  });
});
