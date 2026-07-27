import { describe, expect, it } from "vitest";
import type { Card as PortfolioCard } from "../../types/index.js";
import { buildSignupBonusPayoutEvidence } from "../signupBonusPayoutEvidence.js";
import { buildMerchantPotentialExclusionRule } from "../tabs/transactionFeed/merchantCategoryRules";
import type { TransactionRecord } from "../tabs/transactionFeed/types";
import { buildValueProof } from "./model";
import { qualifiesFoundMoneyProof } from "./qualification";

const citiDoubleCash: PortfolioCard = {
  id: "card-citi",
  institution: "Citi",
  name: "Citi Double Cash Credit Card",
};

const quicksilver: PortfolioCard = {
  id: "card-quicksilver",
  institution: "Capital One",
  name: "Quicksilver Cash Rewards",
};

const appleCard: PortfolioCard = {
  id: "card-apple",
  institution: "Apple",
  name: "Apple Card",
};

const alliant: PortfolioCard = {
  id: "card-alliant",
  institution: "Alliant",
  name: "Alliant Cashback Visa Signature Credit Card",
};

const tMobile: PortfolioCard = {
  id: "card-tmobile",
  institution: "Capital One",
  name: "T-Mobile Visa",
};

function txn(overrides: Partial<TransactionRecord>): TransactionRecord {
  return {
    id: "txn-1",
    date: "2026-03-10",
    amount: 100,
    category: "catch-all",
    description: "Purchase",
    linkedCardId: "card-citi",
    ...overrides,
  };
}

describe("value proof model", () => {
  it("returns an empty result for fresh installs", () => {
    const result = buildValueProof({ referenceDate: "2026-06-11", period: "ytd" });
    expect(result.totalFoundCents).toBe(0);
    expect(result.totalMissedCents).toBe(0);
    expect(result.foundLines).toEqual([]);
  });

  it("excludes demo data instead of counting it", () => {
    const result = buildValueProof({
      excludeDemo: true,
      period: "ytd",
      referenceDate: "2026-06-11",
      cards: [citiDoubleCash],
      transactions: [txn({ amount: 100 })],
    });

    expect(result.excludedDemo).toBe(true);
    expect(result.totalFoundCents).toBe(0);
  });

  it("omits modeled known-card rewards without current evidence", () => {
    const result = buildValueProof({
      period: "ytd",
      referenceDate: "2026-06-11",
      cards: [citiDoubleCash],
      transactions: [txn({ amount: 12.345, linkedCardId: "card-citi" })],
    });

    const rewards = result.components.find((component) => component.component === "realized_rewards");
    expect(result.totalFoundCents).toBe(0);
    expect(result.totalProjectedCents).toBe(0);
    expect(rewards).toMatchObject({ foundCents: 0, projectedCents: 0, lines: [] });
  });

  it("keeps modeled rewards from account-name matches in the projected lane", () => {
    const result = buildValueProof({
      period: "all_time",
      referenceDate: "2026-07-03",
      cards: [
        { id: "blue-biz", institution: "American Express", name: "American Express Blue Biz Plus" },
        { id: "amex-gold", institution: "American Express", name: "American Express Gold Card" },
        { id: "amazon", institution: "Chase", name: "Amazon Visa" },
        { id: "sapphire", institution: "Chase", name: "Chase Sapphire Preferred" },
      ] as PortfolioCard[],
      transactions: [
        txn({
          id: "apple-blue-business",
          date: "2026-06-26",
          amount: 25.02,
          category: "shopping",
          merchantName: "Apple",
          description: "Apple",
          linkedCardId: undefined,
          accountName: "American Express Blue Business Plus",
          institution: "American Express",
        }),
        txn({
          id: "amazon-visa",
          date: "2026-06-27",
          amount: 7.45,
          category: "shopping",
          merchantName: "Amazon",
          description: "Amazon",
          linkedCardId: undefined,
          accountName: "Amazon Visa",
          institution: "Chase",
        }),
        txn({
          id: "target-sapphire",
          date: "2026-06-28",
          amount: 8.95,
          category: "groceries",
          merchantName: "Target",
          description: "Target",
          linkedCardId: undefined,
          accountName: "Chase Sapphire Preferred",
          institution: "Chase",
        }),
      ],
    });

    const realized = result.components.find((component) => component.component === "realized_rewards");
    expect(result.totalProjectedCents).toBe(0);
    expect(realized).toMatchObject({ foundCents: 0, projectedCents: 0, lines: [] });
  });

  it("retains transaction evidence for projected known-card rewards", () => {
    const result = buildValueProof({
      period: "ytd",
      referenceDate: "2026-06-11",
      cards: [citiDoubleCash],
      transactions: [
        txn({ id: "apple-1", amount: 10, merchantName: "Apple", linkedCardId: "card-citi" }),
        txn({ id: "apple-2", amount: 15, merchantName: "APPLE.COM/BILL", linkedCardId: "card-citi" }),
      ],
    });

    const realized = result.components.find((component) => component.component === "realized_rewards");
    expect(result.totalProjectedCents).toBe(0);
    expect(realized).toMatchObject({ foundCents: 0, projectedCents: 0, lines: [] });
  });

  it("keeps missed rewards separate from found value", () => {
    const result = buildValueProof({
      period: "ytd",
      referenceDate: "2026-07-27",
      cards: [alliant, tMobile],
      transactions: [txn({ date: "2026-07-27", linkedCardId: "card-alliant", amount: 100 })],
    });

    expect(result.totalFoundCents).toBe(0);
    expect(result.totalProjectedCents).toBe(150);
    expect(result.totalMissedCents).toBe(50);
    expect(result.foundLines).toHaveLength(0);
    expect(result.missedLines).toHaveLength(1);
  });

  it("shares ledger reward eligibility and owned-since filtering for missed rewards", () => {
    const result = buildValueProof({
      period: "ytd",
      referenceDate: "2026-06-11",
      cards: [
        { ...appleCard, ownedSince: "2026-06-15" },
        quicksilver,
      ],
      transactions: [
        txn({
          id: "brokerage",
          amount: 1000,
          category: "Other",
          description: "VANGUARD BUY INVESTMENT",
          linkedCardId: "card-quicksilver",
        }),
        txn({
          id: "old-purchase",
          date: "2026-04-08",
          amount: 100,
          category: "shopping",
          merchantName: "Bookshop",
          linkedCardId: "card-quicksilver",
        }),
      ],
    });

    expect(result.totalMissedCents).toBe(0);
    expect(result.missedLines).toEqual([]);
  });

  it("counts missed rewards as incremental delta, not the full best-card value", () => {
    const result = buildValueProof({
      period: "ytd",
      referenceDate: "2026-07-27",
      cards: [alliant, tMobile],
      activeOffers: [{
        id: "ignored-shopping-boost",
        cardId: "card-tmobile",
        category: "shopping",
        percentBack: 0.6,
      }],
      transactions: [txn({
        id: "txn-delta",
        date: "2026-07-27",
        amount: 22.67,
        category: "shopping",
        merchantName: "Bookshop",
        linkedCardId: "card-alliant",
      })],
    });

    expect(result.totalFoundCents).toBe(0);
    expect(result.totalProjectedCents).toBe(34);
    expect(result.totalMissedCents).toBe(11);
    expect(result.components.find((component) => component.component === "realized_rewards")?.foundCents).toBe(0);
    expect(result.components.find((component) => component.component === "missed_rewards")?.missedCents).toBe(11);
    expect(result.missedLines).toEqual([
      expect.objectContaining({
        label: "Bookshop",
        cents: 11,
        detail: expect.stringContaining("1 purchase"),
        transactionDetails: [
          expect.objectContaining({
            deltaMath: expect.stringContaining("would have earned"),
          }),
        ],
      }),
    ]);
    const transactionDetail = result.missedLines[0]?.transactionDetails?.[0];
    expect(transactionDetail?.earningMath).toContain(" → ");
    expect(transactionDetail?.deltaMath).toContain(" → missed ");
    expect(transactionDetail?.earningMath).not.toContain(" -> ");
    expect(transactionDetail?.deltaMath).not.toContain(" -> ");
  });

  it("applies merchant exclusions without promoting projected earned rewards", () => {
    const exclusion = buildMerchantPotentialExclusionRule({ merchantName: "Bookshop" });
    const baseInput = {
      period: "ytd" as const,
      referenceDate: "2026-07-27",
      cards: [alliant, tMobile],
      transactions: [txn({
        id: "excluded-bookshop",
        date: "2026-07-27",
        amount: 100,
        category: "shopping",
        merchantName: "Bookshop",
        linkedCardId: "card-alliant",
      })],
    };
    const before = buildValueProof(baseInput);
    const after = buildValueProof({
      ...baseInput,
      merchantCategoryRules: exclusion ? [exclusion] : [],
    });

    expect(before.totalFoundCents).toBe(0);
    expect(before.totalProjectedCents).toBeGreaterThan(0);
    expect(before.totalMissedCents).toBeGreaterThan(0);
    expect(after.totalFoundCents).toBe(before.totalFoundCents);
    expect(after.totalProjectedCents).toBe(before.totalProjectedCents);
    expect(after.foundLines).toHaveLength(0);
    expect(after.totalMissedCents).toBe(0);
    expect(after.missedLines).toEqual([]);
    expect(
      qualifiesFoundMoneyProof({ display: after, loading: false, shouldDisplay: true, minDisplayCents: 1 }, { minRewardsCents: 1 })
    ).toBe(
      qualifiesFoundMoneyProof({ display: before, loading: false, shouldDisplay: true, minDisplayCents: 1 }, { minRewardsCents: 1 })
    );
  });

  it("aggregates missed reward rows by merchant and adds a remainder row", () => {
    const result = buildValueProof({
      period: "ytd",
      referenceDate: "2026-07-27",
      cards: [alliant, tMobile],
      transactions: [
        txn({ id: "bk-1", date: "2026-07-27", amount: 20, category: "Dining", merchantName: "Burger King", linkedCardId: "card-alliant" }),
        txn({ id: "bk-2", date: "2026-07-27", amount: 20, category: "Dining", merchantName: "Burger King #219", linkedCardId: "card-alliant" }),
        txn({ id: "bk-3", date: "2026-07-27", amount: 20, category: "Dining", merchantName: "BURGER KING 481", linkedCardId: "card-alliant" }),
        txn({ id: "starbucks", date: "2026-07-27", amount: 30, category: "Dining", merchantName: "Starbucks", linkedCardId: "card-alliant" }),
        txn({ id: "dunkin", date: "2026-07-27", amount: 28, category: "Dining", merchantName: "Dunkin", linkedCardId: "card-alliant" }),
        txn({ id: "chipotle", date: "2026-07-27", amount: 26, category: "Dining", merchantName: "Chipotle", linkedCardId: "card-alliant" }),
        txn({ id: "panera", date: "2026-07-27", amount: 24, category: "Dining", merchantName: "Panera Bread", linkedCardId: "card-alliant" }),
      ],
    });

    const burgerKing = result.missedLines.find((line) => line.label === "Burger King");

    expect(result.missedLines.filter((line) => /burger king/i.test(line.label))).toHaveLength(1);
    expect(burgerKing).toMatchObject({
      cents: 30,
      detail: expect.stringContaining("3 purchases"),
    });
    expect(result.missedLines.at(-1)).toMatchObject({
      label: "+1 more",
      kind: "missed",
    });
  });

  it("keeps completed spend-target archives projected until payout evidence exists", () => {
    const result = buildValueProof({
      period: "ytd",
      referenceDate: "2026-06-11",
      signupBonusArchive: [
        {
          status: "completed",
          rewardAmount: 250,
          rewardValue: 250,
          rewardCurrency: "CASH",
          rewardValueEvidenceVerified: true,
          rewardValueSource: "cash",
          cardName: "Travel Card",
          completedAt: "2026-02-01T12:00:00Z",
        },
        { status: "expired", rewardValue: 300, cardName: "Expired Card", archivedAt: "2026-02-01T12:00:00Z" },
        {
          status: "completed",
          rewardAmount: 500,
          rewardValue: 500,
          rewardCurrency: "CASH",
          rewardValueEvidenceVerified: true,
          rewardValueSource: "cash",
          cardName: "Old Card",
          completedAt: "2025-12-31T12:00:00Z",
        },
      ],
    });

    expect(result.totalFoundCents).toBe(0);
    expect(result.totalProjectedCents).toBe(25000);
    expect(result.components.find((component) => component.component === "signup_bonus")?.uncountedLines).toEqual([
      expect.objectContaining({ label: "Travel Card", valueStatus: "projected" }),
    ]);
  });

  it("keeps one active-or-archived issuer-confirmed payout in the attested lane using its posted date", () => {
    const confirmedAt = "2026-07-20T12:00:00.000Z";
    const payoutEvidence = buildSignupBonusPayoutEvidence({
      bonusId: "bonus-received",
      cardId: "card-received",
      rewardCurrency: "CASH",
      startDate: "2026-04-01",
      postedRewardAmount: 215.25,
      postedAt: "2026-07-19",
      confirmedAt,
      referenceTime: confirmedAt,
      valuation: {
        valueUsd: 215.25,
        centsPerPoint: 100,
        source: "cash",
        valuedAt: confirmedAt,
      },
    });
    expect(payoutEvidence).toBeTruthy();
    const result = buildValueProof({
      period: "ytd",
      referenceDate: "2026-07-21",
      signupBonuses: [{
        id: "bonus-received",
        cardId: "card-received",
        cardName: "Travel Card",
        rewardAmount: 200,
        rewardCurrency: "CASH",
        spendRequired: 500,
        startDate: "2026-04-01",
        endDate: "2026-07-31",
        payoutEvidence,
      }],
      signupBonusArchive: [{
        bonusId: "bonus-received",
        cardId: "card-received",
        cardName: "Travel Card",
        rewardCurrency: "CASH",
        startDate: "2026-04-01",
        status: "target_reached",
        rewardValue: 200,
        archivedAt: "2026-07-21T10:00:00.000Z",
        payoutEvidence,
      }],
    });

    expect(result.totalFoundCents).toBe(0);
    expect(result.totalProjectedCents).toBe(0);
    expect(result.totalAttestedCents).toBe(21_525);
    expect(result.components.find((component) => component.component === "signup_bonus")?.uncountedLines).toEqual([
      expect.objectContaining({
        id: `signup:bonus-received:${payoutEvidence?.fingerprint}`,
        cents: 21_525,
        label: "Received · Travel Card",
        valueStatus: "user_attested",
        ts: Date.parse("2026-07-19"),
      }),
    ]);
  });

  it("includes a January 1 payout in YTD regardless of the local UTC offset", () => {
    const confirmedAt = "2026-01-02T12:00:00.000Z";
    const payoutEvidence = buildSignupBonusPayoutEvidence({
      bonusId: "new-year-bonus",
      cardId: "new-year-card",
      rewardCurrency: "CASH",
      postedRewardAmount: 100,
      postedAt: "2026-01-01",
      confirmedAt,
      referenceTime: confirmedAt,
      valuation: { valueUsd: 100, centsPerPoint: 100, source: "cash", valuedAt: confirmedAt },
    });
    const result = buildValueProof({
      period: "ytd",
      referenceDate: "2026-06-11",
      signupBonuses: [{
        id: "new-year-bonus",
        cardId: "new-year-card",
        cardName: "New Year Card",
        rewardAmount: 100,
        rewardCurrency: "CASH",
        spendRequired: 500,
        payoutEvidence,
      }],
    });

    expect(result.totalAttestedCents).toBe(10_000);
  });
});
