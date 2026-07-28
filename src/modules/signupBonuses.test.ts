import { describe, expect, it } from "vitest";

import {
  buildSignupBonusProgressList,
  calculateSignupBonusProgress,
  normalizeSignupBonuses,
} from "./signupBonuses";
import {
  buildSignupBonusManualSpendEvidence,
} from "./signupBonusEvidence";

function manualSpend(cardId: string, amount: number, transactionDate: string, merchant: string) {
  return {
    manualSpent: amount,
    manualSpendEvidence: buildSignupBonusManualSpendEvidence({
      cardId,
      amount,
      transactionDate,
      merchant,
      recordedAt: transactionDate,
    }),
  };
}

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
        plannedEligibleSpend: null,
        sourceKind: "manual",
        offerTermsSource: "unknown",
        deadlineSource: "unknown",
        notes: null,
      },
    ]);
  });

  it("does not treat inferred catalog windows or legacy review dates as verified terms", () => {
    const normalized = normalizeSignupBonuses([{
      id: "catalog-bonus",
      cardId: "card-1",
      rewardAmount: 200,
      rewardCurrency: "CASH",
      spendRequired: 500,
      startDate: "2026-07-21",
      endDate: "2026-10-18",
      verifiedAt: "2026-07-20",
    }])[0];
    expect(normalized).toMatchObject({
      sourceKind: "catalog",
      deadlineSource: "unknown",
      reviewedAt: "2026-07-20",
    });
    expect(normalized).not.toHaveProperty("verifiedAt");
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
        ...manualSpend("card-1", 250, "2026-01-20", "Local market"),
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
    expect(progress.rewardValue).toBe(0);
    expect(progress.rewardValueEvidenceVerified).toBe(false);
    expect(progress.bonusYield).toBe(0);
    expect(progress.status).toBe("behind");
  });


  it("counts Plaid account-id matches when linkedCardId is missing", () => {
    const progress = calculateSignupBonusProgress({
      bonus: {
        id: "bonus-account-id",
        cardId: "card-delta",
        rewardAmount: 90000,
        rewardCurrency: "DELTA_SKYMILES",
        spendRequired: 6000,
        startDate: "2026-04-20",
        endDate: "2026-07-20",
      },
      card: {
        id: "card-delta",
        institution: "American Express",
        name: "Delta SkyMiles Gold Business American Express Card",
        _plaidAccountId: "acct_delta",
      } as any,
      transactions: [
        { accountId: "acct_delta", amount: 325.12, date: "2026-04-25", category: "Travel" },
        { accountId: "acct_other", amount: 500, date: "2026-04-25", category: "Travel" },
      ],
      referenceDate: new Date("2026-04-29T12:00:00"),
    });

    expect(progress.trackedSpend).toBe(325.12);
    expect(progress.matchedTransactionCount).toBe(1);
    expect(progress.dataStatus).toBe("live");
  });

  it("does not fuzzy-match activity explicitly linked to another same-product card", () => {
    const progress = calculateSignupBonusProgress({
      bonus: {
        id: "bonus-target-card",
        cardId: "card-1",
        cardName: "Chase Freedom Unlimited",
        rewardAmount: 200,
        rewardCurrency: "CASH",
        spendRequired: 500,
        startDate: "2026-07-01",
        endDate: "2026-09-30",
      },
      card: {
        id: "card-1",
        institution: "Chase",
        name: "Chase Freedom Unlimited",
        _plaidAccountId: "acct-card-1",
      } as any,
      transactions: [
        {
          linkedCardId: "card-2",
          accountId: "acct-card-2",
          accountName: "Chase Freedom Unlimited",
          institution: "Chase",
          amount: 300,
          date: "2026-07-10",
          category: "Dining",
        },
        {
          accountId: "acct-card-2",
          accountName: "Chase Freedom Unlimited",
          institution: "Chase",
          amount: 200,
          date: "2026-07-11",
          category: "Groceries",
        },
      ],
      referenceDate: new Date("2026-07-20T12:00:00"),
    });

    expect(progress.trackedSpend).toBe(0);
    expect(progress.matchedTransactionCount).toBe(0);
  });

  it("resolves a reconnected card by stored card name when the local id changed", () => {
    const progress = buildSignupBonusProgressList({
      bonuses: [
        {
          id: "bonus-reconnected",
          cardId: "old-local-id",
          cardName: "Delta SkyMiles Gold Business American Express Card",
          rewardAmount: 90000,
          rewardCurrency: "DELTA_SKYMILES",
          spendRequired: 6000,
          startDate: "2026-04-20",
          endDate: "2026-07-20",
        },
      ],
      cards: [
        {
          id: "new-local-id",
          institution: "American Express",
          name: "Delta SkyMiles Gold Business American Express Card",
          _plaidAccountId: "acct_delta_new",
        } as any,
      ],
      transactions: [
        { accountId: "acct_delta_new", amount: 900, date: "2026-04-28", category: "Shopping" },
      ],
      referenceDate: new Date("2026-04-29T12:00:00"),
    });

    expect(progress[0]?.card?.id).toBe("new-local-id");
    expect(progress[0]?.trackedSpend).toBe(900);
  });

  it("prefers a live Plaid-linked duplicate over a stale manual fallback card", () => {
    const progress = buildSignupBonusProgressList({
      bonuses: [
        {
          id: "bonus-stale-manual",
          cardId: "manual-card",
          cardName: "Delta SkyMiles Gold Business American Express Card",
          rewardAmount: 90000,
          rewardCurrency: "DELTA_SKYMILES",
          spendRequired: 6000,
          startDate: "2026-04-20",
          endDate: "2026-07-20",
        },
      ],
      cards: [
        {
          id: "manual-card",
          institution: "American Express",
          name: "Delta SkyMiles Gold Business American Express Card",
          _plaidManualFallback: true,
        } as any,
        {
          id: "linked-card",
          institution: "American Express",
          name: "Delta SkyMiles Gold Business American Express Card",
          _plaidAccountId: "acct_delta_live",
          _plaidManualFallback: false,
        } as any,
      ],
      transactions: [
        { accountId: "acct_delta_live", amount: 450, date: "2026-04-28", category: "Shopping" },
      ],
      referenceDate: new Date("2026-04-29T12:00:00"),
    });

    expect(progress[0]?.card?.id).toBe("linked-card");
    expect(progress[0]?.trackedSpend).toBe(450);
  });

  it("uses cached progress when the current Plaid transaction cache is empty", () => {
    const progress = calculateSignupBonusProgress({
      bonus: {
        id: "bonus-cached",
        cardId: "card-delta",
        rewardAmount: 90000,
        rewardCurrency: "DELTA_SKYMILES",
        spendRequired: 6000,
        startDate: "2026-04-20",
        endDate: "2026-07-20",
      },
      card: {
        id: "card-delta",
        institution: "American Express",
        name: "Delta SkyMiles Gold Business American Express Card",
        _plaidAccountId: "acct_delta",
      } as any,
      transactions: [],
      progressCache: {
        "bonus-cached": {
          bonusId: "bonus-cached",
          cardId: "card-delta",
          cardFingerprint: "acct:acct_delta",
          rewardAmount: 90000,
          rewardCurrency: "DELTA_SKYMILES",
          spendRequired: 6000,
          trackedSpend: 1234.56,
          effectiveStartDate: "2026-04-20",
          matchedTransactionCount: 4,
          updatedAt: "2026-04-29T18:00:00.000Z",
        },
      },
      referenceDate: new Date("2026-04-29T12:00:00"),
    });

    expect(progress.trackedSpend).toBe(1234.56);
    expect(progress.remainingSpend).toBe(4765.44);
    expect(progress.dataStatus).toBe("cached");
    expect(progress.cachedAt).toBe("2026-04-29T18:00:00.000Z");
  });

  it("preserves a higher compatible cache when live coverage is only partial", () => {
    const progress = calculateSignupBonusProgress({
      bonus: {
        id: "bonus-partial-cache",
        cardId: "card-1",
        rewardAmount: 500,
        rewardCurrency: "CASH",
        spendRequired: 3_000,
        startDate: "2026-01-01",
        endDate: "2026-04-01",
      },
      transactions: [
        { linkedCardId: "card-1", amount: 200, date: "2026-01-10", category: "Dining" },
      ],
      progressCache: {
        "bonus-partial-cache": {
          bonusId: "bonus-partial-cache",
          cardId: "card-1",
          cardFingerprint: "bonus-card:card-1",
          rewardAmount: 500,
          rewardCurrency: "CASH",
          spendRequired: 3_000,
          trackedSpend: 1_200,
          effectiveStartDate: "2026-01-02",
          matchedTransactionCount: 5,
          updatedAt: "2026-01-11T12:00:00.000Z",
        },
      },
      referenceDate: new Date("2026-01-12T12:00:00"),
    });

    expect(progress.trackedSpend).toBe(1_200);
    expect(progress.matchedTransactionCount).toBe(5);
    expect(progress.dataStatus).toBe("partial");
    expect(progress.cachedAt).toBe("2026-01-11T12:00:00.000Z");
  });

  it("marks progress missing instead of pretending zero spend when no transactions are cached", () => {
    const progress = calculateSignupBonusProgress({
      bonus: {
        id: "bonus-missing",
        cardId: "card-delta",
        rewardAmount: 90000,
        rewardCurrency: "DELTA_SKYMILES",
        spendRequired: 6000,
        endDate: "2026-07-20",
      },
      transactions: [],
      referenceDate: new Date("2026-04-29T12:00:00"),
    });

    expect(progress.trackedSpend).toBe(0);
    expect(progress.dataStatus).toBe("missing");
  });

  it("does not call bonus progress live when only an unrelated card has transactions", () => {
    const progress = calculateSignupBonusProgress({
      bonus: {
        id: "bonus-unrelated",
        cardId: "card-target",
        rewardAmount: 500,
        rewardCurrency: "CASH",
        spendRequired: 3000,
        endDate: "2026-07-20",
      },
      card: {
        id: "card-target",
        _plaidAccountId: "acct-target",
      } as any,
      transactions: [
        {
          linkedCardId: "card-other",
          accountId: "acct-other",
          amount: 400,
          date: "2026-04-20",
          category: "Dining",
        },
      ],
      referenceDate: new Date("2026-04-29T12:00:00"),
    });

    expect(progress.trackedSpend).toBe(0);
    expect(progress.dataStatus).toBe("missing");
  });

  it("fails closed on linked activity and cache when the tracking start is blank", () => {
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
      progressCache: {
        "bonus-blank-start": {
          bonusId: "bonus-blank-start",
          cardId: "card-1",
          cardFingerprint: "card-1",
          rewardAmount: 60000,
          rewardCurrency: "CHASE_UR",
          spendRequired: 3000,
          trackedSpend: 1200,
          effectiveStartDate: "2026-01-05",
          matchedTransactionCount: 3,
          updatedAt: "2026-01-19T12:00:00.000Z",
        },
      },
      referenceDate: new Date("2026-01-20T12:00:00"),
    });

    expect(progress.effectiveStartDate).toBeNull();
    expect(progress.trackedSpend).toBe(0);
    expect(progress.matchedTransactionCount).toBe(0);
    expect(progress.dataStatus).toBe("missing");
    expect(progress.cachedAt).toBeNull();
  });

  it("marks the spend target reached without asserting issuer payout", () => {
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
    expect(progress.status).toBe("target_reached");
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
        ...manualSpend("card-1", 1000, "2026-02-15", "Furniture store"),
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
        startDate: "2026-01-01",
        endDate: "2026-04-01",
        ...manualSpend("card-1", 2600, "2026-01-31", "Contractor invoice"),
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
    expect(progress.status).toBe("target_reached");
  });

  it("prioritizes active bonuses by deadline and retires target-reached bonuses from sorting", () => {
    const progress = buildSignupBonusProgressList({
      bonuses: [
        { id: "done", cardId: "card-1", rewardAmount: 200, rewardCurrency: "CASH", spendRequired: 1000, ...manualSpend("card-1", 1000, "2026-01-20", "Done merchant"), endDate: "2026-05-01" },
        { id: "urgent", cardId: "card-2", rewardAmount: 500, rewardCurrency: "CASH", spendRequired: 3000, ...manualSpend("card-2", 1000, "2026-01-20", "Urgent merchant"), endDate: "2026-02-15" },
        { id: "later", cardId: "card-3", rewardAmount: 900, rewardCurrency: "CASH", spendRequired: 3000, ...manualSpend("card-3", 1000, "2026-01-20", "Later merchant"), endDate: "2026-03-15" },
      ],
      referenceDate: new Date("2026-02-01T12:00:00"),
    });

    expect(progress.map((item) => item.bonus.id)).toEqual(["urgent", "later", "done"]);
    expect(progress[2]?.status).toBe("target_reached");
  });
});
