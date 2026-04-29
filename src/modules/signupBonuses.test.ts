import { describe, expect, it } from "vitest";

import { buildSignupBonusProgressList, calculateSignupBonusProgress, normalizeSignupBonuses } from "./signupBonuses";

describe("signup bonus tracking", () => {
  it("normalizes only usable sign-up bonus records", () => {
    expect(
      normalizeSignupBonuses([
        { id: "bad", cardId: "card-1", rewardAmount: 0, spendRequired: 3000 },
        { id: "good", cardId: "card-1", rewardAmount: "60000", rewardCurrency: "chase_ur", spendRequired: "$3,000", startDate: "2026-01-01", endDate: "2026-04-01" },
      ])
    ).toEqual([
      {
        id: "good",
        cardId: "card-1",
        cardName: null,
        rewardAmount: 60000,
        rewardCurrency: "CHASE_UR",
        spendRequired: 3000,
        startDate: "2026-01-01",
        endDate: "2026-04-01",
        manualSpent: 0,
        notes: null,
      },
    ]);
  });

  it("counts only linked card purchases inside the bonus window", () => {
    const progress = calculateSignupBonusProgress({
      bonus: {
        id: "bonus-1",
        cardId: "card-1",
        rewardAmount: 60000,
        rewardCurrency: "CHASE_UR",
        spendRequired: 3000,
        startDate: "2026-01-01",
        endDate: "2026-04-01",
        manualSpent: 250,
      },
      transactions: [
        { linkedCardId: "card-1", amount: 500, date: "2026-01-10", category: "Dining" },
        { linkedCardId: "card-1", amount: 300, date: "2025-12-31", category: "Dining" },
        { linkedCardId: "card-1", amount: 200, date: "2026-02-01", category: "payment" },
        { linkedCardId: "card-2", amount: 700, date: "2026-02-01", category: "Travel" },
      ],
      customValuations: { CHASE_UR: 1.5 },
      referenceDate: new Date("2026-02-01T12:00:00"),
    });

    expect(progress.trackedSpend).toBe(500);
    expect(progress.totalSpend).toBe(750);
    expect(progress.remainingSpend).toBe(2250);
    expect(progress.rewardValue).toBe(900);
    expect(progress.bonusYield).toBe(30);
    expect(progress.status).toBe("behind");
  });

  it("uses the earliest linked purchase as the effective start when start date is blank", () => {
    const progress = calculateSignupBonusProgress({
      bonus: {
        id: "bonus-blank-start",
        cardId: "card-1",
        rewardAmount: 60000,
        rewardCurrency: "CHASE_UR",
        spendRequired: 3000,
        endDate: "2026-04-01",
      },
      transactions: [
        { linkedCardId: "card-1", amount: 300, date: "2026-01-05", category: "Dining" },
        { linkedCardId: "card-1", amount: 500, date: "2026-01-10", category: "Groceries" },
        { linkedCardId: "card-1", amount: 250, date: "2026-04-02", category: "Dining" },
        { linkedCardId: "card-2", amount: 700, date: "2026-01-01", category: "Travel" },
      ],
      referenceDate: new Date("2026-01-20T12:00:00"),
    });

    expect(progress.effectiveStartDate).toBe("2026-01-05");
    expect(progress.trackedSpend).toBe(800);
  });

  it("marks a bonus complete when linked-card spend reaches the target", () => {
    const progress = calculateSignupBonusProgress({
      bonus: {
        id: "bonus-2",
        cardId: "card-1",
        rewardAmount: 60000,
        rewardCurrency: "CHASE_UR",
        spendRequired: 3000,
        startDate: "2026-01-01",
        endDate: "2026-04-01",
      },
      transactions: [
        { linkedCardId: "card-1", amount: 1200, date: "2026-01-15", category: "travel" },
        { linkedCardId: "card-1", amount: 1800, date: "2026-02-20", category: "dining" },
      ],
      customValuations: { CHASE_UR: 1.5 },
      referenceDate: new Date("2026-02-21T12:00:00"),
    });

    expect(progress.trackedSpend).toBe(3000);
    expect(progress.remainingSpend).toBe(0);
    expect(progress.progressPct).toBe(100);
    expect(progress.status).toBe("completed");
  });

  it("marks an unfinished bonus expired after the deadline", () => {
    const progress = calculateSignupBonusProgress({
      bonus: {
        id: "expired",
        cardId: "card-1",
        rewardAmount: 60000,
        rewardCurrency: "CHASE_UR",
        spendRequired: 3000,
        startDate: "2026-01-01",
        endDate: "2026-04-01",
        manualSpent: 1000,
      },
      transactions: [
        { linkedCardId: "card-1", amount: 500, date: "2026-02-01", category: "Groceries" },
      ],
      referenceDate: new Date("2026-04-02T12:00:00"),
    });

    expect(progress.totalSpend).toBe(1500);
    expect(progress.remainingSpend).toBe(1500);
    expect(progress.daysLeft).toBe(0);
    expect(progress.status).toBe("expired");
  });

  it("caps manual plus linked spend at the requirement", () => {
    const progress = calculateSignupBonusProgress({
      bonus: {
        id: "overfilled",
        cardId: "card-1",
        rewardAmount: 500,
        rewardCurrency: "CASH",
        spendRequired: 3000,
        manualSpent: 2600,
      },
      transactions: [
        { linkedCardId: "card-1", amount: 800, date: "2026-02-01", category: "Travel" },
      ],
      referenceDate: new Date("2026-02-02T12:00:00"),
    });

    expect(progress.trackedSpend).toBe(800);
    expect(progress.manualSpent).toBe(2600);
    expect(progress.totalSpend).toBe(3000);
    expect(progress.remainingSpend).toBe(0);
    expect(progress.status).toBe("completed");
  });


  it("prioritizes active bonuses by deadline and ignores completed bonuses for sorting", () => {
    const progress = buildSignupBonusProgressList({
      bonuses: [
        { id: "done", cardId: "card-1", rewardAmount: 200, rewardCurrency: "CASH", spendRequired: 1000, manualSpent: 1000, endDate: "2026-05-01" },
        { id: "urgent", cardId: "card-2", rewardAmount: 500, rewardCurrency: "CASH", spendRequired: 3000, manualSpent: 1000, endDate: "2026-02-15" },
        { id: "later", cardId: "card-3", rewardAmount: 900, rewardCurrency: "CASH", spendRequired: 3000, manualSpent: 1000, endDate: "2026-03-15" },
      ],
      referenceDate: new Date("2026-02-01T12:00:00"),
    });

    expect(progress.map((item) => item.bonus.id)).toEqual(["urgent", "later", "done"]);
    expect(progress[2]?.status).toBe("completed");
  });
});
