import { describe, expect, it } from "vitest";

import { buildPotentialOpportunities } from "../../potentialOpportunities/model";
import { buildHomeRewardOpportunityEvidence } from "../../rewardsDecisionContext";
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
      { dateFrom: "2026-05-01", dateTo: "2026-05-31", referenceDate: "2026-05-31", evidenceMode: "manual-preview" }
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
          usedCardEvidenceQualified: true,
          homeEvidenceQualified: true,
          evidenceMode: "verified",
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
          usedCardEvidenceQualified: true,
          homeEvidenceQualified: true,
          evidenceMode: "verified",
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

  it("keeps manual previews out of automatic missed-value totals while honoring merchant exclusions", () => {
    const exclusion = buildMerchantPotentialExclusionRule({ merchantName: "Bookshop" });
    const transactionsInput = [
        {
          id: "bookshop",
          date: "2026-07-27",
          amount: 4000,
          category: "dining",
          merchantName: "Bookshop",
          description: "Bookshop",
          accountName: "Alliant Cashback Visa Signature Credit Card",
          linkedCardId: "card-alliant",
        },
      ];
    const cards = [
        { id: "card-alliant", name: "Alliant Cashback Visa Signature Credit Card", institution: "Alliant" },
        { id: "card-costco", name: "Costco Anywhere Visa Card by Citi", institution: "Citi" },
      ];
    const analyze = (merchantCategoryRules = []) => {
      const analysis = analyzeTransactionRewards(
        transactionsInput as never[],
        cards as never[],
        undefined,
        [],
        {
          dateFrom: "2026-07-01",
          dateTo: "2026-07-27",
          referenceDate: "2026-07-27T20:00:00Z",
          evidenceMode: "manual-preview",
          merchantCategoryRules,
        }
      );
      const reviewTransactions = buildRewardReviewTransactions(analysis.transactions);
      const rewardEvidence = buildHomeRewardOpportunityEvidence({
        missedTransactions: reviewTransactions.map((transaction) => ({
          id: transaction.id,
          merchantName: transaction.merchantName || transaction.description || transaction.name,
          delta: transaction.rewardComparison?.incrementalRewardValue,
          date: transaction.date,
          usedCardMatched: transaction.rewardComparison?.usedCardMatched,
          usedCardMatchConfidence: transaction.rewardComparison?.usedCardMatchConfidence,
          sourceScopeComplete: true,
          ruleEvidenceVerified: transaction.rewardComparison?.homeEvidenceQualified === true,
        })),
        sourceStale: false,
        sourceFetchedAt: "2026-07-27T19:00:00.000Z",
        referenceTime: "2026-07-27T20:00:00.000Z",
      });
      const potential = buildPotentialOpportunities({
        missedRewards: {
          totalMissedValue: analysis.summary.totalMissedValue,
          missedTransactionCount: reviewTransactions.length,
          ...rewardEvidence,
          ruleEvidenceVerified: rewardEvidence.homeEligibleTransactionCount > 0,
          lookbackDays: 90,
        },
        isPro: true,
        referenceDate: "2026-07-27",
      });
      return { ...analysis, reviewTransactions, potential };
    };

    const restored = analyze();
    const excluded = analyze(exclusion ? [exclusion] : []);

    expect(restored.reviewTransactions.map((transaction) => transaction.id)).toEqual(["bookshop"]);
    expect(restored.summary.totalMissedValue).toBe(0);
    expect(shouldHighlightRewardMiss(restored.transactions[0]?.rewardComparison)).toBe(true);
    expect(restored.potential.items.some((item) => item.id.startsWith("missed-rewards:"))).toBe(false);

    expect(excluded.transactions[0]?.rewardComparison?.actualRewardValue).toBeGreaterThan(0);
    expect(excluded.transactions[0]?.rewardComparison?.potentialExcluded).toBe(true);
    expect(shouldHighlightRewardMiss(excluded.transactions[0]?.rewardComparison)).toBe(false);
    expect(excluded.reviewTransactions.map((transaction) => transaction.id)).toEqual([]);
    expect(excluded.potential.items.some((item) => item.id.startsWith("missed-rewards:"))).toBe(false);
    expect(excluded.summary.badTxns).toBe(0);
    expect(excluded.summary.totalMissedValue).toBe(0);
  });
});
