import { describe, expect, it } from "vitest";
import { computeGlanceMetrics } from "./glanceMetrics";
import { getVisibleCardBalance, sumVisibleCardBalances } from "../portfolio/cardBalances";

// Regression for the build-71 device QA finding: a mixed manual+Plaid profile
// showed "Card balances $16" on the glance while Portfolio showed $3,005.98,
// because the glance summed only the manual `balance` field and ignored the
// Plaid-managed `_plaidBalance` that Portfolio displays.
describe("computeGlanceMetrics", () => {
  const mixedCards = [
    // Manual card: only source of the old glance's $16.
    { id: "manual-1", balance: "16" },
    // Plaid-managed cards: manual balance is stale/empty, live balance rules.
    { id: "plaid-1", balance: "", _plaidBalance: 2489.99, _plaidConnectionId: "conn-1" },
    { id: "plaid-2", balance: "0", _plaidBalance: 250.01, _plaidConnectionId: "conn-1" },
    // Plaid card the user switched back to manual tracking.
    { id: "plaid-manual", balance: "249.98", _plaidBalance: 999, _plaidManualFallback: true, _plaidConnectionId: "conn-2" },
  ];

  const mixedBankAccounts = [
    { id: "bank-manual", balance: 1200 },
    { id: "bank-plaid", balance: 5, _plaidBalance: 3400.5 },
  ];

  it("matches the Portfolio credit-card total for a mixed manual+Plaid profile", () => {
    const glance = computeGlanceMetrics({ cards: mixedCards, bankAccounts: mixedBankAccounts });

    // Portfolio's total is the sum of per-card visible balances (CreditCardsSection).
    const portfolioTotal = sumVisibleCardBalances(mixedCards);

    expect(glance.totalCardBalances).toBeCloseTo(portfolioTotal, 2);
    expect(glance.totalCardBalances).toBeCloseTo(16 + 2489.99 + 250.01 + 249.98, 2);
    // The pre-fix behavior (manual balances only) is explicitly wrong now.
    expect(glance.totalCardBalances).not.toBeCloseTo(16 + 249.98, 2);
  });

  it("uses Plaid-visible balances for cash totals too", () => {
    const glance = computeGlanceMetrics({ cards: [], bankAccounts: mixedBankAccounts });
    expect(glance.totalCash).toBeCloseTo(1200 + 3400.5, 2);
  });

  it("keeps renewal-derived monthly cost and next bill semantics", () => {
    const now = new Date("2026-07-01T12:00:00Z");
    const glance = computeGlanceMetrics({
      renewals: [
        { name: "Rent", amount: 1200, intervalUnit: "month", nextDue: "2026-07-03" },
        { name: "Insurance", amount: 240, intervalUnit: "year", nextDue: "2026-09-01" },
        { name: "Old Gym", amount: 40, intervalUnit: "month", isCancelled: true, nextDue: "2026-07-02" },
      ],
      now,
    });
    expect(glance.monthlyCost).toBeCloseTo(1200 + 20, 2);
    expect(glance.nextBill?.name).toBe("Rent");
  });
});

describe("getVisibleCardBalance", () => {
  it("falls back to the manual balance when the connection needs reconnecting", () => {
    const card = { balance: "75", _plaidBalance: 900, _plaidConnectionId: "conn-1" };
    expect(getVisibleCardBalance(card, new Set(["conn-1"]))).toBe(75);
    expect(getVisibleCardBalance(card, new Set())).toBe(900);
    expect(getVisibleCardBalance(card)).toBe(900);
  });

  it("treats unparseable manual balances as zero", () => {
    expect(getVisibleCardBalance({ balance: "n/a" })).toBe(0);
    expect(getVisibleCardBalance({})).toBe(0);
  });
});
