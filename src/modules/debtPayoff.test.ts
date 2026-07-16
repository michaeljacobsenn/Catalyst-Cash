import { describe, expect, it } from "vitest";
import { simulateDebtPayoff } from "./debtPayoff.js";

const START_DATE = "2026-01-01";

describe("simulateDebtPayoff", () => {
  it("returns an empty projection when there are no active balances", () => {
    const result = simulateDebtPayoff([], { startDate: START_DATE });

    expect(result.months).toBe(0);
    expect(result.totalInterest).toBe(0);
    expect(result.timeline).toEqual([]);
    expect(result.isPayoffPossible).toBe(true);
  });

  it("keeps the full monthly budget working after a debt is paid off", () => {
    const result = simulateDebtPayoff(
      [
        { name: "Small", balance: 100, apr: 0, minPayment: 100, knownZeroApr: true },
        { name: "Large", balance: 1000, apr: 0, minPayment: 100, knownZeroApr: true },
      ],
      { strategy: "snowball", startDate: START_DATE }
    );

    expect(result.paymentBudget).toBe(200);
    expect(result.months).toBe(6);
    expect(result.perDebt.find(debt => debt.name === "Small")?.months).toBe(1);
    expect(result.timeline.at(-1)?.totalDebt).toBe(0);
  });

  it("projects avalanche with no more interest than snowball under the same budget", () => {
    const debts = [
      { name: "Small low APR", balance: 600, apr: 5, minPayment: 50 },
      { name: "Large high APR", balance: 5000, apr: 27, minPayment: 125 },
    ];
    const avalanche = simulateDebtPayoff(debts, {
      strategy: "avalanche",
      extraMonthlyPayment: 200,
      startDate: START_DATE,
    });
    const snowball = simulateDebtPayoff(debts, {
      strategy: "snowball",
      extraMonthlyPayment: 200,
      startDate: START_DATE,
    });

    expect(avalanche.paymentBudget).toBe(snowball.paymentBudget);
    expect(avalanche.totalInterest).toBeLessThan(snowball.totalInterest);
    expect(avalanche.months).toBeLessThanOrEqual(snowball.months as number);
  });

  it("uses the entered promo APR until its expiration date", () => {
    const promoDebt = [{
      name: "Promo card",
      balance: 5000,
      apr: 24,
      minPayment: 150,
      hasPromoApr: true,
      promoAprAmount: 0,
      promoAprExp: "2026-03-01",
    }];
    const withPromo = simulateDebtPayoff(promoDebt, { startDate: START_DATE });
    const withoutPromo = simulateDebtPayoff(
      promoDebt.map(debt => ({ ...debt, hasPromoApr: false })),
      { startDate: START_DATE }
    );

    expect(withPromo.totalInterest).toBeLessThan(withoutPromo.totalInterest);
    expect(withPromo.debtFreeDate).toBeTruthy();
  });

  it("estimates a missing minimum and applies a default APR when needed", () => {
    const result = simulateDebtPayoff(
      [{ name: "Imported loan", balance: 40000, apr: null, minPayment: 0 }],
      { startDate: START_DATE, defaultApr: 6.5 }
    );

    expect(result.estimatedMinimumCount).toBe(1);
    expect(result.aprFallbackCount).toBe(1);
    expect(result.minimumPaymentTotal).toBeGreaterThan(result.initialMonthlyInterest);
    expect(result.months).not.toBeNull();
    expect(result.totalInterest).toBeGreaterThan(0);
  });

  it("preserves an explicitly zero collection APR instead of applying the fallback APR", () => {
    const result = simulateDebtPayoff(
      [{ name: "Collection", type: "collections", balance: 760, apr: 0, minPayment: 0 }],
      { startDate: START_DATE, defaultApr: 24.99 }
    );

    expect(result.totalInterest).toBe(0);
    expect(result.months).toBe(19);
  });

  it("does not turn an oversized minimum into phantom extra cash", () => {
    const result = simulateDebtPayoff(
      [
        { name: "Nearly paid", balance: 100, apr: 0, minPayment: 1000, knownZeroApr: true },
        { name: "Other", balance: 1000, apr: 0, minPayment: 100, knownZeroApr: true },
      ],
      { startDate: START_DATE }
    );

    expect(result.minimumPaymentTotal).toBe(200);
    expect(result.paymentBudget).toBe(200);
    expect(result.months).toBe(6);
  });

  it("flags a payment budget that cannot amortize the balance", () => {
    const result = simulateDebtPayoff(
      [{ name: "Negative amortization", balance: 100000, apr: 30, minPayment: 10 }],
      { startDate: START_DATE }
    );

    expect(result.months).toBeNull();
    expect(result.debtFreeDate).toBeNull();
    expect(result.isPayoffPossible).toBe(false);
    expect(result.minimumExtraToProgress).toBeGreaterThan(0);
  });

  it("uses a post-promo interest guardrail when calculating the minimum extra needed", () => {
    const result = simulateDebtPayoff(
      [{
        name: "Expiring promo",
        balance: 100000,
        apr: 30,
        minPayment: 100,
        hasPromoApr: true,
        promoAprAmount: 0,
        promoAprExp: "2026-03-01",
      }],
      { startDate: START_DATE }
    );

    expect(result.initialMonthlyInterest).toBe(0);
    expect(result.planningMonthlyInterest).toBe(2500);
    expect(result.minimumExtraToProgress).toBe(2401);
    expect(result.promoDebtCount).toBe(1);
  });

  it("uses the standard APR when promo details are incomplete", () => {
    const result = simulateDebtPayoff(
      [{ name: "Incomplete promo", balance: 1200, apr: 24, minPayment: 100, hasPromoApr: true }],
      { startDate: START_DATE }
    );

    expect(result.incompletePromoCount).toBe(1);
    expect(result.initialMonthlyInterest).toBe(24);
    expect(result.totalInterest).toBeGreaterThan(0);
  });
});
