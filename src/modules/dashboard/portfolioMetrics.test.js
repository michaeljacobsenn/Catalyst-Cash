import { describe, expect, it } from "vitest";

import {
  computeCashTotalsFromBankAccounts,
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
});
