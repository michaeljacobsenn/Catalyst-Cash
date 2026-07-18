import { describe, expect, it } from "vitest";

import {
  buildInvestmentSnapshot,
  computePortfolioMetrics,
  computeCashTotalsFromBankAccounts,
  getInvestmentHoldingValue,
  getVisibleBankAccountBalance,
} from "./useDashboardData.js";

describe("portfolio cash metrics", () => {
  it("uses manual checking and savings balances when Plaid balances are unavailable", () => {
    const totals = computeCashTotalsFromBankAccounts([
      { accountType: "checking", balance: "2103.91" },
      { accountType: "savings", balance: "2493.81" },
    ]);

    expect(totals).toEqual({
      checking: 2103.91,
      savings: 2493.81,
      hasCashAccounts: true,
    });
  });

  it("falls back to the saved manual balance for restored Plaid accounts marked manual", () => {
    expect(
      getVisibleBankAccountBalance({
        _plaidManualFallback: true,
        _plaidBalance: 100,
        balance: 250,
      })
    ).toBe(250);
  });

  it("combines Plaid and manual cash accounts instead of ignoring manual accounts", () => {
    const totals = computeCashTotalsFromBankAccounts([
      { accountType: "checking", _plaidBalance: 1200, balance: 0 },
      { accountType: "savings", balance: "300" },
    ]);

    expect(totals.checking).toBe(1200);
    expect(totals.savings).toBe(300);
  });

  it("keeps savings goals as references instead of adding them to net worth", () => {
    const metrics = computePortfolioMetrics({
      financialConfig: {
        savingsGoals: [
          { name: "Emergency Fund", mode: "linked", linkedAccountId: "save_1", currentAmount: 9999, targetAmount: 10000 },
          { name: "Home Fund", mode: "allocated", linkedAccountId: "save_1", currentAmount: 2500, targetAmount: 12000 },
        ],
      },
      bankAccounts: [
        { accountType: "checking", _plaidBalance: 1200 },
        { id: "save_1", accountType: "savings", _plaidBalance: 5000 },
      ],
      cards: [],
      investmentSnapshot: { total: 0, displayTotal: 0 },
      dashboardMetrics: {},
    });

    expect(metrics.savingsCash).toBe(5000);
    expect(metrics.savingsGoalReferenceTotal).toBe(7500);
    expect(metrics.liquidCash).toBe(6200);
    expect(metrics.netWorth).toBe(6200);
  });

  it("excludes selected non-card debts from portfolio liability totals", () => {
    const metrics = computePortfolioMetrics({
      financialConfig: {
        nonCardDebts: [
          { id: "student-loan", name: "Student Loan", balance: 12000 },
          { id: "personal-loan", name: "Personal Loan", balance: 3000 },
        ],
        excludedNonCardDebtIds: ["non-card-debt:student-loan"],
      },
      bankAccounts: [{ accountType: "checking", balance: 10000 }],
      cards: [],
      investmentSnapshot: { total: 0, displayTotal: 0 },
      dashboardMetrics: {},
    });

    expect(metrics.totalDebtBalance).toBe(3000);
    expect(metrics.netWorth).toBe(7000);
  });

  it("contains malformed and non-finite portfolio inputs instead of poisoning totals", () => {
    const metrics = computePortfolioMetrics({
      financialConfig: {
        otherAssets: [{ value: "1000" }, { value: "not-money" }, { value: Infinity }],
        nonCardDebts: [{ balance: "250.50" }, { balance: Infinity }],
      },
      bankAccounts: [
        { accountType: "checking", balance: "2,000.25" },
        { accountType: "savings", balance: Infinity },
      ],
      cards: [{ type: "credit", balance: "500.10" }],
      investmentSnapshot: { total: Infinity, displayTotal: "broken" },
      dashboardMetrics: {},
    });

    expect(metrics).toMatchObject({
      liquidCash: 2000.25,
      totalOtherAssets: 1000,
      totalDebtBalance: 250.5,
      ccDebt: 500.1,
      totalInvestments: 0,
      netWorth: 2249.65,
    });
    expect(Object.values(metrics).every((value) => Number.isFinite(value))).toBe(true);
  });
});

describe("portfolio investment metrics", () => {
  it("uses refreshed quote value before stale manual holding value", () => {
    expect(
      getInvestmentHoldingValue(
        { symbol: "VTI", shares: 5, manualValue: 1000 },
        { VTI: { price: 275 } }
      )
    ).toBe(1375);
  });

  it("counts display-cased Plaid investment buckets in dashboard totals", () => {
    const snapshot = buildInvestmentSnapshot({
      plaidInvestments: [
        {
          id: "brokerage-linked",
          bucket: "Brokerage",
          _plaidBalance: 4800,
        },
      ],
    });

    expect(snapshot.total).toBe(4800);
    expect(snapshot.displayTotal).toBe(4800);
    expect(snapshot.accounts).toEqual([
      expect.objectContaining({
        key: "brokerage",
        total: 4800,
        displayTotal: 4800,
        count: 1,
      }),
    ]);
  });

  it("matches the investment views when a linked account only exposes subtype and holding values", () => {
    const snapshot = buildInvestmentSnapshot({
      plaidInvestments: [
        {
          id: "linked-investment",
          name: "Taxable account",
          subtype: "brokerage",
          _plaidBalance: 0,
          holdings: [
            { id: "holding-1", accountId: "linked-investment", securityId: "security-1", value: 7000 },
          ],
        },
      ],
    });

    expect(snapshot.total).toBe(7000);
    expect(snapshot.displayTotal).toBe(7000);
    expect(snapshot.accounts).toEqual([
      expect.objectContaining({
        key: "brokerage",
        total: 7000,
        displayTotal: 7000,
        count: 1,
      }),
    ]);
  });

  it("keeps invalid quotes, shares, and linked balances finite", () => {
    expect(getInvestmentHoldingValue({ shares: Infinity, lastKnownPrice: 200 }, {})).toBe(0);
    expect(getInvestmentHoldingValue({ shares: 4, lastKnownPrice: Infinity }, {})).toBe(0);
    const snapshot = buildInvestmentSnapshot({
      trackBrokerage: true,
      plaidInvestments: [{ bucket: "brokerage", _plaidBalance: Infinity }],
      holdings: { brokerage: [{ shares: 2, lastKnownPrice: 25.125 }] },
    });
    expect(snapshot.total).toBe(50.25);
    expect(Number.isFinite(snapshot.displayTotal)).toBe(true);
  });
});
