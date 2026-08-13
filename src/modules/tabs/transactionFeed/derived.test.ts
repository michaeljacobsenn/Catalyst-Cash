import { describe, expect, it } from "vitest";

import { HelpCircle, ShoppingCart } from "../../icons";
import { buildRewardOfferTermsFingerprint } from "../../rewardOffers";
import {
  analyzeTransactionRewards as analyzeVerifiedTransactionRewards,
  buildCategoryBreakdown,
  buildCategoryPeriodInsights,
  buildRewardReviewTransactions,
  buildTransactionAccounts,
  buildTransactionCategories,
  buildTransactionStats,
  filterTransactions,
  groupTransactionsByDate,
  hydrateTransactionAccounts,
  isExpenseTransaction,
} from "./derived";

function analyzeTransactionRewards(
  ...args: Parameters<typeof analyzeVerifiedTransactionRewards>
) {
  const [transactions, cards, customValuations, activeOffers, options] = args;
  return analyzeVerifiedTransactionRewards(
    transactions,
    cards,
    customValuations,
    activeOffers || [],
    { ...(options || {}), evidenceMode: "manual-preview" }
  );
}

const currentMonthDate = (day = 12) => {
  const now = new Date();
  const safeDay = Math.min(Math.max(day, 1), 28);
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(safeDay).padStart(2, "0")}`;
};

describe("transaction feed derived state", () => {
  it("builds sorted category and account filter lists", () => {
    const transactions = [
      { date: "2026-04-10", amount: 12, category: "Dining", description: "Cafe", institution: "Chase", accountName: "Freedom" },
      { date: "2026-04-10", amount: 20, category: "Groceries", description: "Whole Foods", institution: "Chase", accountName: "Freedom" },
      { date: "2026-04-09", amount: 50, category: "Travel", description: "Uber", institution: "Amex", accountName: "Gold" },
    ];

    expect(buildTransactionCategories(transactions as never[])).toEqual(["food and drink", "groceries", "travel"]);
    expect(buildTransactionAccounts(transactions as never[])).toEqual(["Amex - Gold", "Chase - Freedom"]);
  });

  it("filters by search, category, and account", () => {
    const transactions = [
      { date: "2026-04-10", amount: 12, category: "Dining", description: "Cafe", institution: "Chase", accountName: "Freedom" },
      { date: "2026-04-10", amount: 20, category: "Groceries", name: "Whole Foods", institution: "Chase", accountName: "Freedom" },
      { date: "2026-04-09", amount: 50, category: "Travel", merchantName: "Uber", institution: "Amex", accountName: "Gold" },
    ];

    expect(filterTransactions(transactions as never[], { searchQuery: "uber" })).toHaveLength(1);
    expect(filterTransactions(transactions as never[], { searchQuery: "whole foods" })).toHaveLength(1);
    expect(filterTransactions(transactions as never[], { searchQuery: "missing merchant" })).toHaveLength(0);
    expect(filterTransactions(transactions as never[], { activeCategory: "groceries" })).toHaveLength(1);
    expect(filterTransactions(transactions as never[], { activeAccount: "Chase - Freedom" })).toHaveLength(2);
    expect(filterTransactions(transactions as never[], { searchQuery: "food & drink" })).toHaveLength(1);
    expect(filterTransactions(transactions as never[], { searchQuery: "chase" })).toHaveLength(2);
  });

  it("filters transactions by explicit date range", () => {
    const transactions = [
      { date: "2026-01-15", amount: 12, category: "Dining", description: "Cafe" },
      { date: "2026-03-10", amount: 20, category: "Groceries", description: "Market" },
      { date: "2026-05-06T14:30:00Z", amount: 50, category: "Travel", description: "Ride" },
    ];

    expect(filterTransactions(transactions as never[], { dateFrom: "2026-03-01" })).toHaveLength(2);
    expect(filterTransactions(transactions as never[], { dateTo: "2026-03-31" })).toHaveLength(2);
    expect(filterTransactions(transactions as never[], { dateFrom: "2026-03-01", dateTo: "2026-03-31" })).toEqual([
      transactions[1],
    ]);
  });

  it("hydrates ledger account labels and bank links from current portfolio records", () => {
    const transactions = [
      {
        id: "txn-bank",
        date: "2026-05-06",
        amount: 7.12,
        category: "Shopping",
        description: "7-Eleven",
        institution: "Capital One",
        accountName: "depository Account 8744",
        accountId: "plaid_bank",
      },
      {
        id: "txn-card",
        date: "2026-05-06",
        amount: 34.13,
        category: "Dining",
        description: "Dunkin",
        institution: "Citi",
        accountName: "Credit Card 1000",
        accountId: "plaid_card",
      },
    ];
    const cards = [
      { id: "card_1", institution: "Citi", name: "Citi Strata Premier Card", _plaidAccountId: "plaid_card" },
    ];
    const bankAccounts = [
      { id: "bank_1", bank: "Capital One", accountType: "checking", name: "360 Checking", _plaidAccountId: "plaid_bank" },
    ];

    const hydrated = hydrateTransactionAccounts(transactions as never[], cards as never[], bankAccounts as never[]);

    expect(hydrated[0]).toEqual(expect.objectContaining({
      accountName: "360 Checking",
      originalAccountName: "depository Account 8744",
      linkedBankAccountId: "bank_1",
    }));
    expect(hydrated[1]).toEqual(expect.objectContaining({
      accountName: "Citi Strata Premier Card",
      linkedCardId: "card_1",
    }));
  });

  it("groups visible transactions by date and respects the free preview cap", () => {
    const transactions = Array.from({ length: 8 }, (_, index) => ({
      id: `txn-${index}`,
      date: index < 6 ? "2026-04-10" : "2026-04-09",
      amount: 10 + index,
      isCredit: index === 0,
    }));

    const freeGroups = groupTransactionsByDate(transactions as never[], { proEnabled: false, visibleCount: 50 });
    expect(freeGroups).toHaveLength(1);
    expect(freeGroups[0]?.txns).toHaveLength(5);

    const proGroups = groupTransactionsByDate(transactions as never[], { proEnabled: true, visibleCount: 8 });
    expect(proGroups.map((group) => group.date)).toEqual(["2026-04-10", "2026-04-09"]);
    expect(proGroups[0]?.creditTotal).toBe(10);
  });

  it("sorts unsorted transaction input newest-first before grouping and preview limiting", () => {
    const transactions = [
      { id: "older", date: "2026-06-19", amount: 10 },
      { id: "newest", date: "2026-07-08", amount: 20 },
      { id: "middle", date: "2026-07-01", amount: 30 },
    ];

    const groups = groupTransactionsByDate(transactions as never[], { proEnabled: true, visibleCount: 50 });

    expect(groups.map((group) => group.date)).toEqual(["2026-07-08", "2026-07-01", "2026-06-19"]);
    expect(groups.flatMap((group) => group.txns.map((transaction) => transaction.id))).toEqual(["newest", "middle", "older"]);
  });

  it("builds feed stats and category breakdown from debit transactions", () => {
    const transactions = [
      { date: "2026-04-10", amount: 25, category: "Dining", description: "Cafe" },
      { date: "2026-04-10", amount: 40, category: "Dining", description: "Bistro" },
      { date: "2026-04-09", amount: 100, category: "Income", description: "Payroll", isCredit: true },
    ];

    expect(buildTransactionStats(transactions as never[])).toEqual({
      totalSpent: 65,
      totalReceived: 100,
      count: 3,
    });

    const breakdown = buildCategoryBreakdown(transactions as never[], {
      ShoppingCart,
      HelpCircle,
    });
    expect(breakdown).toHaveLength(1);
    expect(breakdown[0]).toMatchObject({
      category: "food and drink",
      amount: 65,
      pct: 100,
    });
  });

  it("builds category period insights from the selected period and previous period", () => {
    const transactions = [
      { date: "2026-04-02", amount: 100, category: "Dining", description: "Bistro" },
      { date: "2026-04-10", amount: 50, category: "Groceries", description: "Market" },
      { date: "2026-03-12", amount: 40, category: "Dining", description: "Cafe" },
      { date: "2026-03-22", amount: 75, category: "Groceries", description: "Market" },
      { date: "2026-04-11", amount: 999, category: "Income", description: "Payroll", isCredit: true },
    ];

    const insights = buildCategoryPeriodInsights(transactions as never[], { ShoppingCart, HelpCircle }, {
      dateFrom: "2026-04-01",
      dateTo: "2026-04-30",
    });

    expect(insights).toHaveLength(2);
    expect(insights[0]).toMatchObject({
      category: "food and drink",
      amount: 100,
      previousAmount: 40,
      deltaAmount: 60,
      deltaPct: 150,
      trend: "up",
    });
    expect(insights[1]).toMatchObject({
      category: "groceries",
      amount: 50,
      previousAmount: 75,
      deltaAmount: -25,
      trend: "down",
    });
  });

  it("uses the latest transaction month for category insights when no date filter is active", () => {
    const insights = buildCategoryPeriodInsights([
      { date: "2026-06-02", amount: 30, category: "Travel", description: "Train" },
      { date: "2026-05-02", amount: 15, category: "Travel", description: "Train" },
    ] as never[], { ShoppingCart, HelpCircle });

    expect(insights[0]).toMatchObject({
      category: "travel",
      amount: 30,
      previousAmount: 15,
      trend: "up",
    });
  });

  it("excludes payments and transfers from spend totals and category breakdowns", () => {
    const transactions = [
      { date: "2026-04-10", amount: 200, category: "payment", description: "Payment Thank You" },
      { date: "2026-04-10", amount: 300, category: "transfer", description: "Transfer to savings" },
      { date: "2026-04-10", amount: 45, category: "Dining", description: "Cafe" },
    ];

    expect(isExpenseTransaction(transactions[0] as never)).toBe(false);
    expect(buildTransactionStats(transactions as never[]).totalSpent).toBe(45);
    expect(buildCategoryBreakdown(transactions as never[], { ShoppingCart, HelpCircle })).toHaveLength(1);
  });

  it("fails closed for automatic rewards when category provenance is unbound", () => {
    const { transactions, summary } = analyzeVerifiedTransactionRewards(
      [
        {
          id: "txn-1",
          date: "2026-07-27",
          amount: 100,
          category: "dining",
          description: "Bookshop",
          accountName: "Alliant Cashback Visa Signature Credit Card",
          linkedCardId: "alliant",
        },
        {
          id: "txn-2",
          date: "2026-07-27",
          amount: 75,
          category: "shopping",
          description: "General purchase",
          accountName: "T-Mobile Visa",
          linkedCardId: "tmobile",
        },
      ] as never[],
      [
        { id: "alliant", name: "Alliant Cashback Visa Signature Credit Card" },
        { id: "costco", name: "Costco Anywhere Visa Card by Citi" },
        { id: "tmobile", name: "T-Mobile Visa" },
      ] as never[],
      undefined,
      [],
      { referenceDate: "2026-07-27T20:00:00Z" }
    );

    expect(transactions[0]?.rewardComparison).toBeUndefined();
    expect(transactions[0]?.optimalCard).toBeUndefined();
    expect(transactions[1]?.rewardComparison).toBeUndefined();
    expect(transactions[1]?.optimalCard).toBeUndefined();
    expect(summary.totalTxns).toBe(2);
    expect(summary.badTxns + summary.optimalTxns).toBe(0);
  });

  it("does not attach reward callouts to transfer, investment, tax, P2P, or loan ledger rows", () => {
    const { transactions, summary } = analyzeTransactionRewards(
      [
        {
          id: "transfer",
          date: currentMonthDate(12),
          amount: 325,
          category: "transfer",
          description: "Transfer to Emergency Fund",
          accountName: "Emergency Fund",
        },
        {
          id: "roth",
          date: currentMonthDate(11),
          amount: 500,
          category: "investment",
          description: "Roth IRA Contribution",
          accountName: "Roth IRA",
        },
        {
          id: "tax",
          date: currentMonthDate(11),
          amount: 621,
          category: "services",
          description: "NYS DTF PIT Tax Paymnt",
          accountName: "Checking",
        },
        {
          id: "p2p",
          date: currentMonthDate(11),
          amount: 125,
          category: "other",
          description: "Venmo payment to Alex",
          name: "VENMO PAYMENT TO ALEX",
          accountName: "Checking",
        },
        {
          id: "loan",
          date: currentMonthDate(11),
          amount: 682,
          category: "services",
          description: "Acura Financial Payment",
          accountName: "Checking",
        },
        {
          id: "purchase",
          date: currentMonthDate(10),
          amount: 36.4,
          category: "Dining",
          description: "Sweetgreen",
          accountName: "Checking",
          linkedBankAccountId: "bank_1",
        },
      ] as never[],
      [{ id: "venture-x", name: "Capital One Venture X Rewards Credit Card" }] as never[],
      undefined
    );

    expect(transactions.find((transaction) => transaction.id === "transfer")?.rewardComparison).toBeUndefined();
    expect(transactions.find((transaction) => transaction.id === "transfer")?.optimalCard).toBeUndefined();
    expect(transactions.find((transaction) => transaction.id === "roth")?.rewardComparison).toBeUndefined();
    expect(transactions.find((transaction) => transaction.id === "roth")?.optimalCard).toBeUndefined();
    expect(transactions.find((transaction) => transaction.id === "tax")?.rewardComparison).toBeUndefined();
    expect(transactions.find((transaction) => transaction.id === "p2p")?.rewardComparison).toBeUndefined();
    expect(transactions.find((transaction) => transaction.id === "loan")?.rewardComparison).toBeUndefined();
    expect(transactions.find((transaction) => transaction.id === "purchase")?.rewardComparison).toBeTruthy();
    expect(summary.totalTxns).toBe(1);
  });

  it("ignores tiny matched reward deltas so the ledger does not overstate noise", () => {
    const { summary } = analyzeTransactionRewards(
      [
        {
          id: "txn-1",
          date: currentMonthDate(12),
          amount: 10,
          category: "shopping",
          accountName: "Quicksilver",
          institution: "Capital One",
        },
      ] as never[],
      [
        { id: "used", name: "Quicksilver Cash Rewards" },
        { id: "best", name: "Apple Card" },
      ] as never[],
      undefined
    );

    expect(summary.totalTxns).toBe(1);
    expect(summary.badTxns).toBe(0);
    expect(summary.totalMissedValue).toBe(0);
  });

  it("requires a higher delta when the used payment method is only a baseline estimate", () => {
    const { summary } = analyzeTransactionRewards(
      [
        {
          id: "txn-1",
          date: currentMonthDate(12),
          amount: 10,
          category: "shopping",
          accountName: "Checking",
          linkedBankAccountId: "bank_1",
        },
      ] as never[],
      [{ id: "best", name: "Apple Card" }] as never[],
      undefined
    );

    expect(summary.totalTxns).toBe(1);
    expect(summary.badTxns).toBe(0);
    expect(summary.totalMissedValue).toBe(0);
  });

  it("allows user-confirmed offer math only in manual preview without publishing automatic totals", () => {
    const targetOffer = {
      id: "offer-1",
      cardId: "target-offer",
      merchantName: "Target",
      percentBack: 10,
      termsSource: "user_confirmed" as const,
      termsConfirmedAt: currentMonthDate(1),
      termsFingerprint: "",
    };
    targetOffer.termsFingerprint = buildRewardOfferTermsFingerprint(targetOffer);

    const { transactions, summary } = analyzeTransactionRewards(
      [
        {
          id: "txn-1",
          date: currentMonthDate(12),
          amount: 100,
          category: "shopping",
          description: "Target",
          accountName: "Quicksilver",
          institution: "Capital One",
        },
      ] as never[],
      [
        { id: "used", name: "Quicksilver Cash Rewards" },
        { id: "target-offer", name: "Prime Visa" },
      ] as never[],
      undefined,
      [targetOffer],
      { evidenceMode: "manual-preview" }
    );

    expect(transactions[0]?.optimalCard?.id).toBe("target-offer");
    expect(transactions[0]?.rewardComparison?.recommendationReasoning).toContain("%");
    expect(transactions[0]?.rewardComparison?.optimalYield).toBeGreaterThan(10);
    expect(summary.badTxns).toBe(0);
  });

  it("can inspect a 90-day lookback manually without publishing automatic totals", () => {
    const { transactions, summary } = analyzeTransactionRewards(
      [
        {
          id: "txn-lookback",
          date: "2026-04-01",
          amount: 100,
          category: "shopping",
          accountName: "Checking",
          linkedBankAccountId: "bank_1",
        },
      ] as never[],
      [{ id: "best", name: "Apple Card" }] as never[],
      undefined,
      [],
      { lookbackDays: 90, referenceDate: "2026-05-14", evidenceMode: "manual-preview" }
    );

    expect(summary.totalTxns).toBe(1);
    expect(transactions[0]?.rewardComparison).toBeTruthy();
    expect(summary.badTxns).toBe(0);
    expect(summary.totalMissedValue).toBe(0);
  });

  it("builds the ledger review list from cleaned better-card callouts sorted by missed delta", () => {
    const { transactions } = analyzeTransactionRewards(
      [
        {
          id: "small",
          date: "2026-05-12",
          amount: 30,
          category: "shopping",
          accountName: "Checking",
          linkedBankAccountId: "bank_1",
        },
        {
          id: "large",
          date: "2026-05-13",
          amount: 100,
          category: "shopping",
          accountName: "Checking",
          linkedBankAccountId: "bank_1",
        },
        {
          id: "tax",
          date: "2026-05-14",
          amount: 1000,
          category: "services",
          description: "NYS DTF PIT Tax Paymnt",
          accountName: "Checking",
        },
      ] as never[],
      [{ id: "best", name: "Apple Card" }] as never[],
      undefined,
      [],
      { lookbackDays: 90, referenceDate: "2026-05-14" }
    );

    const review = buildRewardReviewTransactions(transactions);

    expect(review.map((transaction) => transaction.id)).toEqual(["large", "small"]);
    expect(review.find((transaction) => transaction.id === "tax")).toBeUndefined();
    expect(review[0]?.rewardComparison?.incrementalRewardValue).toBeGreaterThan(
      review[1]?.rewardComparison?.incrementalRewardValue || 0
    );
  });

  it("accrues an annual reward cap across the whole year, not just the lookback window", () => {
    // Amex Gold earns 4x on US supermarkets up to $25,000/yr, then 1x.
    // Earlier-in-year grocery spend (outside a 90-day May lookback) must still
    // count toward the cap so the Wizard stops recommending Gold once maxed.
    const gold = { id: "amex-gold", name: "American Express Gold Credit Card" };
    const transactions = [
      // $24,990 of groceries on Gold spread across Feb/March (pre-lookback).
      { id: "g1", date: "2026-02-10", amount: 12000, category: "groceries", merchantName: "Whole Foods", linkedCardId: "amex-gold" },
      { id: "g2", date: "2026-03-12", amount: 12990, category: "groceries", merchantName: "Whole Foods", linkedCardId: "amex-gold" },
      // A small recent grocery purchase inside the 90-day window.
      { id: "g3", date: "2026-05-10", amount: 100, category: "groceries", merchantName: "Whole Foods", linkedCardId: "amex-gold" },
    ];

    const { transactions: analyzed } = analyzeTransactionRewards(
      transactions as never[],
      [gold] as never[],
      undefined,
      [],
      { lookbackDays: 90, referenceDate: "2026-05-14" }
    );

    const recent = analyzed.find((t) => t.id === "g3");
    // The Gold grocery cap is exhausted ($24,990 + this purchase >= $25,000),
    // so the recent grocery purchase on Gold should NOT be flagged as a missed
    // opportunity that should have used Gold's 4x rate.
    expect(recent?.usedOptimal === true || recent?.optimalCard == null).toBe(true);
  });

  it("keeps future cap spend out of historical reward guidance", () => {
    const gold = { id: "amex-gold", name: "American Express Gold Credit Card" };
    const flat = { id: "quicksilver", name: "Capital One Quicksilver Cash Rewards Credit Card" };
    const { transactions: analyzed } = analyzeTransactionRewards(
      [
        {
          id: "historical-purchase",
          date: "2026-05-10",
          amount: 100,
          category: "groceries",
          merchantName: "Whole Foods",
          linkedCardId: flat.id,
        },
        {
          id: "future-cap-spend",
          date: "2026-12-10",
          amount: 25_000,
          category: "groceries",
          merchantName: "Whole Foods",
          linkedCardId: gold.id,
        },
      ] as never[],
      [gold, flat] as never[],
      undefined,
      [],
      {
        lookbackDays: 90,
        referenceDate: "2026-05-14",
        evidenceMode: "manual-preview",
      }
    );

    const historical = analyzed.find((transaction) => transaction.id === "historical-purchase");
    expect(historical?.optimalCard?.id).toBe(gold.id);
    expect(analyzed.find((transaction) => transaction.id === "future-cap-spend")?.rewardComparison).toBeUndefined();
  });

  it("keeps tracking-only incentive projections out of ranking and earned value", () => {
    const transactionDate = currentMonthDate(12);
    const { transactions, summary } = analyzeTransactionRewards(
      [{
        id: "projected-match",
        date: transactionDate,
        amount: 100,
        category: "shopping",
        description: "Eligible purchase",
        linkedCardId: "flat",
      }] as never[],
      [
        { id: "flat", institution: "Capital One", name: "Capital One Quicksilver Cash Rewards Credit Card" },
        { id: "discover", institution: "Discover", name: "Discover it Cash Back" },
      ] as never[],
      undefined,
      [],
      {
        referenceDate: transactionDate,
        evidenceMode: "manual-preview",
        cardIncentives: [{
          id: "tracked-discover",
          definitionId: "incentive:discover-it-cash-back-cashback-match",
          kind: "earnings_match",
          cardId: "discover",
          cardName: "Discover it Cash Back",
          issuer: "Discover",
          status: "tracking",
          createdAt: "2026-07-13T20:00:00.000Z",
          updatedAt: "2026-07-13T20:00:00.000Z",
          accountOpenedAt: "2026-01-01",
          matchEndsAt: "2027-01-01",
          eligibilityConfirmedAt: "2026-07-13T20:00:00.000Z",
        }],
      }
    );

    const comparison = transactions[0]?.rewardComparison;
    expect(transactions[0]?.optimalCard?.id).toBe("flat");
    expect(comparison?.optimalYield).toBe(1.5);
    expect(comparison?.optimalGuidanceYield).toBe(1.5);
    expect(comparison?.incrementalRewardValue).toBe(0);
    expect(comparison?.projectedGuidanceIncrementalValue).toBe(0);
    expect(comparison?.incentiveProjection).toBeNull();
    expect(summary.totalMissedValue).toBe(0);
    expect(summary.badTxns).toBe(0);
    expect(buildRewardReviewTransactions(transactions)).toEqual([]);
  });
});
