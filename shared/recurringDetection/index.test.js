import { describe, expect, it } from "vitest";

import {
  bucketMonthlyAmountCents,
  detectRecurringCharges,
  normalizeRecurringCandidateAmounts,
  toRecurringTransportCandidate,
} from "./index.js";

function tx(id, merchant, date, amount, extra = {}) {
  return {
    id,
    merchantName: merchant,
    description: merchant,
    date,
    amount,
    ...extra,
  };
}

describe("recurringDetection", () => {
  it("keeps the same merchant on two payment sources in separate series lanes", () => {
    const candidates = detectRecurringCharges([
      tx("a1", "Stream Co", "2026-04-15", 12, { linkedCardId: "card-a" }),
      tx("a2", "Stream Co", "2026-05-15", 12, { linkedCardId: "card-a" }),
      tx("a3", "Stream Co", "2026-06-15", 12, { linkedCardId: "card-a" }),
      tx("b1", "Stream Co", "2026-04-15", 12, { linkedCardId: "card-b" }),
      tx("b2", "Stream Co", "2026-05-15", 12, { linkedCardId: "card-b" }),
      tx("b3", "Stream Co", "2026-06-15", 12, { linkedCardId: "card-b" }),
    ]);
    expect(candidates).toHaveLength(2);
    expect(candidates.map((candidate) => candidate.transactionIds.sort())).toEqual(expect.arrayContaining([
      ["a1", "a2", "a3"],
      ["b1", "b2", "b3"],
    ]));
    expect(new Set(candidates.map((candidate) => candidate.laneId)).size).toBe(2);
  });

  it("rejects pending transactions before recurrence analysis", () => {
    expect(
      detectRecurringCharges([
        tx("pending-a", "Streamly Plus", "2026-01-05", 12.99, { pending: true }),
        tx("pending-b", "Streamly Plus", "2026-02-05", 12.99, { pending: true }),
        tx("posted-c", "Streamly Plus", "2026-03-05", 12.99, { pending: false }),
      ])
    ).toEqual([]);
  });

  it("detects stable monthly recurring charges with explicit cycle/monthly/annual cents", () => {
    const [candidate] = detectRecurringCharges([
      tx("a", "Streamly Plus", "2026-01-05", 12.99),
      tx("b", "Streamly Plus", "2026-02-05", 12.99),
      tx("c", "Streamly Plus", "2026-03-05", 12.99),
    ]);

    expect(candidate).toMatchObject({
      cadence: "monthly",
      cycleAmountCents: 1299,
      monthlyAmountCents: 1299,
      annualAmountCents: 15588,
      evidenceLevel: "confirmed_recurring",
      confidence: "high",
    });
  });

  it("keeps duplicate same-merchant charges in separate lanes", () => {
    const candidates = detectRecurringCharges([
      tx("a1", "Cloud Box", "2026-01-15", 9.99),
      tx("a2", "Cloud Box", "2026-01-15", 19.99),
      tx("b1", "Cloud Box", "2026-02-15", 9.99),
      tx("b2", "Cloud Box", "2026-02-15", 19.99),
    ]);

    expect(candidates).toHaveLength(2);
    expect(candidates.map((candidate) => candidate.cycleAmountCents).sort((a, b) => a - b)).toEqual([999, 1999]);
  });

  it("filters repeated one-time packs and order-like charges", () => {
    expect(
      detectRecurringCharges([
        tx("pack-jan", "OpenAI ChatGPT One Time Credit Pack", "2026-01-05", 20),
        tx("pack-feb", "OpenAI ChatGPT One Time Credit Pack", "2026-02-05", 20),
        tx("ticket-jan", "Ticketmaster Event Ticket Order #123456", "2026-01-12", 84.5),
        tx("ticket-feb", "Ticketmaster Event Ticket Order #234567", "2026-02-12", 84.5),
      ]),
    ).toEqual([]);
  });

  it("does not classify generic premium subscriptions as insurance", () => {
    const [candidate] = detectRecurringCharges([
      tx("stream-1", "StreamBox Premium", "2026-01-03", 20, { category: "streaming" }),
      tx("stream-2", "StreamBox Premium", "2026-02-03", 20, { category: "streaming" }),
      tx("stream-3", "StreamBox Premium", "2026-03-03", 20, { category: "streaming" }),
    ]);

    expect(candidate.category).toBe("services");
    expect(candidate.broadCategory).toBe("subscriptions");
  });

  it("labels variable monthly bills without treating them as saved", () => {
    const [candidate] = detectRecurringCharges([
      tx("a", "City Electric Utility", "2026-01-11", 60, { category: "Utilities" }),
      tx("b", "City Electric Utility", "2026-02-10", 100, { category: "Utilities" }),
      tx("c", "City Electric Utility", "2026-03-11", 130, { category: "Utilities" }),
    ]);

    expect(candidate).toMatchObject({
      cadence: "variable_monthly",
      evidenceLevel: "probable_variable",
      amountStability: "variable",
      monthlyAmountCents: 10000,
    });
  });

  it("detects branded biweekly pay-in-4 installments as probable BNPL", () => {
    const [candidate] = detectRecurringCharges([
      tx("affirm-1", "Affirm Pay in 4", "2026-01-01", 50),
      tx("affirm-2", "Affirm Pay in 4", "2026-01-15", 50),
    ]);

    expect(candidate).toMatchObject({
      cadence: "biweekly",
      evidenceLevel: "probable_bnpl",
      category: "bnpl",
      broadCategory: "installments",
      cycleAmountCents: 5000,
      totalInstallmentCount: 4,
      completedInstallmentCount: 2,
      remainingInstallmentCount: 2,
      remainingAmountCents: 10000,
      expectedEndDate: "2026-02-12",
    });
  });

  it("does not mark ordinary biweekly subscriptions as BNPL", () => {
    const [candidate] = detectRecurringCharges([
      tx("fit-1", "Fitness Coaching", "2026-01-02", 75),
      tx("fit-2", "Fitness Coaching", "2026-01-16", 75),
      tx("fit-3", "Fitness Coaching", "2026-01-30", 75),
    ]);

    expect(candidate).toMatchObject({
      cadence: "biweekly",
      evidenceLevel: "confirmed_recurring",
    });
  });

  it("only emits possible annual candidates when explicitly requested", () => {
    const transactions = [tx("a", "Costco Annual Membership", "2026-05-20", 120)];

    expect(detectRecurringCharges(transactions)).toEqual([]);

    const [candidate] = detectRecurringCharges(transactions, { includePossibleAnnual: true });
    expect(candidate).toMatchObject({
      cadence: "annual",
      evidenceLevel: "possible_annual",
      confidence: "low",
      cycleAmountCents: 12000,
      monthlyAmountCents: 1000,
      annualAmountCents: 12000,
    });
  });

  it("normalizes annual client candidates without 12x monthly inflation", () => {
    expect(
      normalizeRecurringCandidateAmounts({
        name: "Annual Cloud",
        cadence: "annual",
        cycleAmountCents: 12000,
      }),
    ).toMatchObject({
      cycleAmountCents: 12000,
      monthlyAmountCents: 1000,
      annualAmountCents: 12000,
    });

    expect(
      toRecurringTransportCandidate({
        id: "annual-cloud",
        name: "Annual Cloud",
        cadence: "annual",
        cycleAmountCents: 12000,
      }),
    ).toMatchObject({
      cycleAmountCents: 12000,
      monthlyAmountCents: 1000,
      annualAmountCents: 12000,
    });
  });

  it("buckets free preview amounts coarsely", () => {
    expect(bucketMonthlyAmountCents(999)).toBe("under $10/mo");
    expect(bucketMonthlyAmountCents(2500)).toBe("$25-$50/mo");
    expect(bucketMonthlyAmountCents(20000)).toBe("$200+/mo");
  });
});
