import { describe, expect, it } from "vitest";

import { buildBudgetCoach } from "./budgetCoach.js";
import { computeBudgetStatus, computeCycleIncome, getActualSpendForLine, getActualSpendForLines, inferBucket, suggestLinesFromRenewals } from "./budgetEngine.js";

describe("computeCycleIncome", () => {
  it("falls back to paycheckStandard when no income sources are configured", () => {
    expect(computeCycleIncome({ paycheckStandard: 1850 })).toBe(1850);
  });

  it("uses explicit income sources as the per-cycle budget base", () => {
    expect(
      computeCycleIncome({
        payFrequency: "bi-weekly",
        paycheckStandard: 0,
        incomeSources: [
          { amount: 2000, frequency: "bi-weekly" },
          { amount: 500, frequency: "monthly" },
        ],
      })
    ).toBe(2230.77);
  });

  it("routes common categories into the new paycheck buckets", () => {
    expect(inferBucket("Rent")).toBe("bills");
    expect(inferBucket("Groceries")).toBe("needs");
    expect(inferBucket("Dining Out")).toBe("wants");
    expect(inferBucket("Subscriptions")).toBe("wants");
    expect(inferBucket("Emergency Fund")).toBe("savings");
    expect(inferBucket("DentalSave Plan")).toBe("needs");
  });

  it("returns totals for bills, needs, wants, and savings", () => {
    expect(
      computeBudgetStatus(
        [
          { bucket: "bills", amount: 900 },
          { bucket: "needs", amount: 250 },
          { bucket: "wants", amount: 125 },
          { bucket: "savings", amount: 300 },
        ],
        2000
      )
    ).toMatchObject({
      totalBills: 900,
      totalNeeds: 250,
      totalWants: 125,
      totalSavings: 300,
      totalAssigned: 1575,
      readyToAssign: 425,
    });
  });

  it("recommends the next assignment when a paycheck still has unassigned cash", () => {
    const status = computeBudgetStatus(
      [
        { bucket: "bills", amount: 900 },
        { bucket: "needs", amount: 300 },
        { bucket: "wants", amount: 100 },
      ],
      1800
    );

    expect(buildBudgetCoach(status, [])).toMatchObject({
      action: "assign-surplus",
      bucket: "savings",
      amount: 500,
    });
  });

  it("points over-assigned plans at the largest flexible line first", () => {
    const lines = [
      { id: "rent", name: "Rent", bucket: "bills", amount: 1200 },
      { id: "travel", name: "Travel", bucket: "wants", amount: 450 },
      { id: "roth", name: "Roth", bucket: "savings", amount: 200 },
    ];
    const status = computeBudgetStatus(lines, 1600);

    expect(buildBudgetCoach(status, lines)).toMatchObject({
      action: "trim-overage",
      lineId: "travel",
      amount: 250,
    });
  });

  it("seeds budget lines from recurring renewals without pulling in canceled or annual fee items", () => {
    expect(
      suggestLinesFromRenewals(
        [
          { id: "rent", name: "Rent", amount: 1800, interval: 1, intervalUnit: "months" },
          { id: "netflix", name: "Netflix", amount: 15.99, interval: 1, intervalUnit: "months" },
          { id: "car-insurance", name: "Car Insurance", amount: 210, interval: 6, intervalUnit: "months" },
          { id: "dental", name: "DentalSave Plan", amount: 27.72, interval: 1, intervalUnit: "months", category: "sinking" },
          { id: "fee", name: "Annual Fee", amount: 95, interval: 1, intervalUnit: "years", isAnnualFee: true },
          { id: "paused", name: "Paused", amount: 25, interval: 1, intervalUnit: "months", isCancelled: true },
        ],
        "bi-weekly"
      )
    ).toMatchObject([
      { name: "Rent", bucket: "bills", amount: 830.77, isAuto: true },
      { name: "Car Insurance", bucket: "bills", amount: 16.15, isAuto: true },
      { name: "DentalSave Plan", bucket: "needs", amount: 12.79, isAuto: true },
      { name: "Netflix", bucket: "wants", amount: 7.38, isAuto: true },
    ]);
  });

  it("sums related audit actuals for a broader budget line", () => {
    expect(
      getActualSpendForLine(
        {
          "Dining Out": { total: 220 },
          Coffee: { total: 44 },
          Groceries: { total: 315 },
          "Auto Insurance": { total: 110 },
        },
        "Food",
        "bi-weekly"
      )
    ).toBe(267.23);
  });

  it("does not mix unrelated token matches into a precise line", () => {
    expect(
      getActualSpendForLine(
        {
          Groceries: { total: 315 },
          "Grocery Delivery Fee": { total: 24 },
          Dining: { total: 180 },
        },
        "Groceries",
        "monthly"
      )
    ).toBe(339);
  });

  it("assigns each audit category to one best budget line", () => {
    expect(
      getActualSpendForLines(
        {
          Groceries: { total: 315 },
          Dining: { total: 180 },
        },
        [
          { id: "food", name: "Food", bucket: "needs" },
          { id: "groceries", name: "Groceries", bucket: "needs" },
          { id: "dining", name: "Dining Out", bucket: "wants" },
        ],
        "monthly"
      )
    ).toEqual({
      groceries: 315,
      dining: 180,
    });
  });

  it("returns monthly demo audit category totals as the Budget actual for monthly budgets", () => {
    expect(
      getActualSpendForLine(
        {
          Groceries: { total: 668.2 },
        },
        "Groceries",
        "monthly"
      )
    ).toBe(668.2);
  });
});
