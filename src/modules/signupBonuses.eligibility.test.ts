import { describe, expect, it } from "vitest";

import { calculateSignupBonusProgress, classifySignupBonusTransaction } from "./signupBonuses";

describe("signup bonus transaction eligibility", () => {
  it("does not count pending card charges as settled bonus spend", () => {
    const progress = calculateSignupBonusProgress({
      bonus: {
        id: "bonus-pending",
        cardId: "card-1",
        rewardAmount: 500,
        rewardCurrency: "CASH",
        spendRequired: 3000,
        startDate: "2026-01-01",
        endDate: "2026-04-01",
      },
      transactions: [
        { linkedCardId: "card-1", amount: 900, date: "2026-01-10", category: "Dining", pending: true },
        { linkedCardId: "card-1", amount: 400, date: "2026-01-11", category: "Dining", pending: false },
      ],
      referenceDate: new Date("2026-01-12T12:00:00"),
    });

    expect(progress.trackedSpend).toBe(400);
    expect(progress.matchedTransactionCount).toBe(1);
    expect(progress.dataStatus).toBe("partial");
  });

  it("classifies refunds, cash-like activity, fees, advances, and transfers conservatively", () => {
    expect(classifySignupBonusTransaction({ amount: -25, description: "Merchant refund" })).toEqual({
      status: "ineligible",
      reason: "refund",
      amount: 25,
    });
    expect(classifySignupBonusTransaction({ amount: 25, description: "Chargeback reversal" })).toEqual({
      status: "ineligible",
      reason: "refund",
      amount: 25,
    });
    expect(classifySignupBonusTransaction({ amount: 95, category: "Annual fee" })).toEqual({
      status: "ineligible",
      reason: "fee",
      amount: 95,
    });
    expect(classifySignupBonusTransaction({ amount: 500, description: "Cash advance" })).toEqual({
      status: "ineligible",
      reason: "cash_advance",
      amount: 500,
    });
    expect(classifySignupBonusTransaction({ amount: 1_000, description: "Balance transfer" })).toEqual({
      status: "ineligible",
      reason: "balance_transfer",
      amount: 1_000,
    });
    expect(classifySignupBonusTransaction({ amount: 200, merchantName: "Zelle transfer" })).toEqual({
      status: "ineligible",
      reason: "transfer",
      amount: 200,
    });
    expect(classifySignupBonusTransaction({ amount: 75, merchantName: "Gift card purchase" })).toEqual({
      status: "unknown",
      reason: "cash_equivalent",
      amount: 75,
    });
    expect(classifySignupBonusTransaction({ amount: 40 })).toEqual({
      status: "unknown",
      reason: "issuer_rule_unknown",
      amount: 40,
    });
  });

  it("subtracts refunds and chargebacks independent of transaction ordering", () => {
    const bonus = {
      id: "bonus-refund",
      cardId: "card-1",
      rewardAmount: 500,
      rewardCurrency: "CASH",
      spendRequired: 3_000,
      startDate: "2026-01-01",
      endDate: "2026-04-01",
    };
    const purchase = { linkedCardId: "card-1", amount: 3_200, date: "2026-01-10", category: "Dining" };
    const refund = { linkedCardId: "card-1", amount: -200, date: "2026-01-12", description: "Refund" };
    const chargeback = { linkedCardId: "card-1", amount: 100, date: "2026-01-13", description: "Chargeback" };
    const calculate = (transactions: Array<typeof purchase | typeof refund | typeof chargeback>) =>
      calculateSignupBonusProgress({
        bonus,
        transactions,
        referenceDate: new Date("2026-01-14T12:00:00"),
      });

    const chronological = calculate([purchase, refund, chargeback]);
    const reversed = calculate([chargeback, refund, purchase]);

    expect(chronological.trackedSpend).toBe(2_900);
    expect(reversed.trackedSpend).toBe(2_900);
    expect(chronological.remainingSpend).toBe(100);
    expect(chronological.status).not.toBe("target_reached");
    expect(chronological.matchedTransactionCount).toBe(1);
  });

  it("excludes known ineligible activity and marks unknown eligibility as partial", () => {
    const progress = calculateSignupBonusProgress({
      bonus: {
        id: "bonus-eligibility",
        cardId: "card-1",
        rewardAmount: 500,
        rewardCurrency: "CASH",
        spendRequired: 3_000,
        startDate: "2026-01-01",
        endDate: "2026-04-01",
      },
      transactions: [
        { linkedCardId: "card-1", amount: 400, date: "2026-01-10", category: "Dining" },
        { linkedCardId: "card-1", amount: 95, date: "2026-01-11", category: "Annual fee" },
        { linkedCardId: "card-1", amount: 500, date: "2026-01-12", description: "Cash advance" },
        { linkedCardId: "card-1", amount: 1_000, date: "2026-01-13", description: "Balance transfer" },
        { linkedCardId: "card-1", amount: 200, date: "2026-01-14", merchantName: "Zelle transfer" },
        { linkedCardId: "card-1", amount: 75, date: "2026-01-15", merchantName: "Gift card purchase" },
        { linkedCardId: "card-1", amount: 40, date: "2026-01-16" },
      ],
      referenceDate: new Date("2026-01-17T12:00:00"),
    });

    expect(progress.trackedSpend).toBe(400);
    expect(progress.matchedTransactionCount).toBe(1);
    expect(progress.dataStatus).toBe("partial");
  });
});
