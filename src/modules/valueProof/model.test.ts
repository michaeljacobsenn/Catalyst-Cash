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

const chaseFreedom: PortfolioCard = {
  id: "card-chase",
  institution: "Chase",
  name: "Chase Freedom Unlimited",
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

const sapphireReserve: PortfolioCard = {
  id: "card-sapphire-reserve",
  institution: "Chase",
  name: "Chase Sapphire Reserve",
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

  it("keeps modeled known-card rewards visible but outside verified totals", () => {
    const result = buildValueProof({
      period: "ytd",
      referenceDate: "2026-06-11",
      cards: [citiDoubleCash],
      transactions: [txn({ amount: 12.345, linkedCardId: "card-citi" })],
    });

    const rewards = result.components.find((component) => component.component === "realized_rewards");
    expect(result.totalFoundCents).toBe(0);
    expect(result.totalProjectedCents).toBe(37);
    expect(rewards?.foundCents).toBe(0);
    expect(rewards?.uncountedLines).toEqual([
      expect.objectContaining({ cents: 37, valueStatus: "projected" }),
    ]);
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
    expect(realized?.foundCents).toBe(0);
    expect(realized?.projectedCents).toBeGreaterThan(0);
    expect(realized?.uncountedLines?.map((line) => line.label)).toEqual(expect.arrayContaining(["Apple", "Amazon", "Target"]));
    expect(realized?.uncountedLines?.flatMap((line) => line.transactionDetails || []).map((detail) => detail.cardUsed)).toEqual(
      expect.arrayContaining(["American Express Blue Biz Plus", "Amazon Visa", "Chase Sapphire Preferred"])
    );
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
    expect(realized?.lines).toEqual([]);
    expect(realized?.uncountedLines).toHaveLength(2);
    expect(realized?.uncountedLines?.[0]).toMatchObject({
      label: "Apple",
      transactionCount: 1,
      valueStatus: "projected",
    });
    expect(realized?.uncountedLines?.flatMap((line) => line.transactionDetails || [])).toHaveLength(2);
    expect(realized?.uncountedLines?.[0]?.transactionDetails?.[0]?.earningMath).toContain("effective rewards");
  });

  it("keeps missed rewards separate from found value", () => {
    const result = buildValueProof({
      period: "ytd",
      referenceDate: "2026-06-11",
      cards: [chaseFreedom, citiDoubleCash],
      transactions: [txn({ linkedCardId: "card-chase", amount: 100 })],
    });

    expect(result.totalFoundCents).toBe(0);
    expect(result.totalProjectedCents).toBe(225);
    expect(result.totalMissedCents).toBe(75);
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
      referenceDate: "2026-06-11",
      cards: [quicksilver, appleCard],
      activeOffers: [{
        id: "apple-shopping-boost",
        cardId: "card-apple",
        category: "shopping",
        percentBack: 0.6,
      }],
      transactions: [txn({
        id: "txn-delta",
        amount: 22.67,
        category: "shopping",
        merchantName: "Bookshop",
        linkedCardId: "card-quicksilver",
      })],
    });

    expect(result.totalFoundCents).toBe(0);
    expect(result.totalProjectedCents).toBe(34);
    expect(result.totalMissedCents).toBe(25);
    expect(result.components.find((component) => component.component === "realized_rewards")?.foundCents).toBe(0);
    expect(result.components.find((component) => component.component === "missed_rewards")?.missedCents).toBe(25);
    expect(result.missedLines).toEqual([
      expect.objectContaining({
        label: "Bookshop",
        cents: 25,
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
      referenceDate: "2026-06-11",
      cards: [quicksilver, appleCard],
      transactions: [txn({
        id: "excluded-bookshop",
        amount: 100,
        category: "shopping",
        merchantName: "Bookshop",
        linkedCardId: "card-quicksilver",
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
      referenceDate: "2026-06-11",
      cards: [quicksilver, sapphireReserve],
      transactions: [
        txn({ id: "bk-1", amount: 10, category: "Dining", merchantName: "Burger King", linkedCardId: "card-quicksilver" }),
        txn({ id: "bk-2", amount: 10, category: "Dining", merchantName: "Burger King #219", linkedCardId: "card-quicksilver" }),
        txn({ id: "bk-3", amount: 10, category: "Dining", merchantName: "BURGER KING 481", linkedCardId: "card-quicksilver" }),
        txn({ id: "starbucks", amount: 7, category: "Dining", merchantName: "Starbucks", linkedCardId: "card-quicksilver" }),
        txn({ id: "dunkin", amount: 6, category: "Dining", merchantName: "Dunkin", linkedCardId: "card-quicksilver" }),
        txn({ id: "chipotle", amount: 5, category: "Dining", merchantName: "Chipotle", linkedCardId: "card-quicksilver" }),
        txn({ id: "panera", amount: 4, category: "Dining", merchantName: "Panera Bread", linkedCardId: "card-quicksilver" }),
      ],
    });

    const burgerKing = result.missedLines.find((line) => line.label === "Burger King");

    expect(result.missedLines.filter((line) => /burger king/i.test(line.label))).toHaveLength(1);
    expect(burgerKing).toMatchObject({
      cents: 90,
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

  it("records noncash receipt without inventing a USD value", () => {
    const confirmedAt = "2026-07-20T12:00:00.000Z";
    const payoutEvidence = buildSignupBonusPayoutEvidence({
      bonusId: "bonus-points",
      cardId: "card-points",
      rewardCurrency: "TEST_POINTS",
      startDate: "2026-04-01",
      postedRewardAmount: 60_000,
      postedAt: "2026-07-19",
      confirmedAt,
      referenceTime: confirmedAt,
      valuation: null,
    });
    const result = buildValueProof({
      period: "ytd",
      referenceDate: "2026-07-21",
      signupBonuses: [{
        id: "bonus-points",
        cardId: "card-points",
        cardName: "Points Card",
        rewardAmount: 60_000,
        rewardCurrency: "TEST_POINTS",
        spendRequired: 4_000,
        startDate: "2026-04-01",
        endDate: "2026-07-31",
        payoutEvidence,
      }],
    });

    expect(result.totalAttestedCents).toBe(0);
    expect(result.components.find((component) => component.component === "signup_bonus")?.uncountedLines).toEqual([
      expect.objectContaining({
        cents: 0,
        estimated: true,
        valueStatus: "user_attested",
        detail: expect.stringContaining("no current USD valuation"),
      }),
    ]);
  });

  it("excludes an exact same-card, date, and USD payout collision from the attested subtotal", () => {
    const confirmedAt = "2026-07-20T12:00:00.000Z";
    const payoutEvidence = buildSignupBonusPayoutEvidence({
      bonusId: "bonus-duplicate",
      cardId: "card-shared",
      rewardCurrency: "CASH",
      postedRewardAmount: 25,
      postedAt: "2026-07-18",
      confirmedAt,
      referenceTime: confirmedAt,
      valuation: { valueUsd: 25, centsPerPoint: 100, source: "cash", valuedAt: confirmedAt },
    });
    const result = buildValueProof({
      period: "ytd",
      referenceDate: "2026-07-21",
      signupBonuses: [{
        id: "bonus-duplicate",
        cardId: "card-shared",
        cardName: "Shared Card",
        rewardAmount: 25,
        rewardCurrency: "CASH",
        spendRequired: 100,
        payoutEvidence,
      }],
      cardIncentives: [{
        id: "incentive-duplicate",
        definitionId: "incentive:test",
        kind: "task_chain",
        cardId: "card-shared",
        cardName: "Shared Card",
        issuer: "Issuer",
        status: "received",
        createdAt: "2026-07-01T12:00:00.000Z",
        updatedAt: confirmedAt,
        accountOpenedAt: "2026-07-01",
        eligibilityConfirmedAt: "2026-07-01T12:00:00.000Z",
        confirmedPayout: {
          valueUsd: 25,
          postedAt: "2026-07-18",
          confirmedAt,
          confirmationSource: "user",
        },
      }],
    });

    expect(result.totalAttestedCents).toBe(2_500);
    expect(result.components.find((component) => component.component === "signup_bonus")?.uncountedLines).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ label: "Possible Duplicate · Shared Card", valueStatus: "reversed" }),
        expect.objectContaining({ label: "Confirmed received · Shared Card", valueStatus: "user_attested" }),
      ])
    );
  });

  it("separates user-confirmed issuer payouts from independently verified value", () => {
    const projected = {
      id: "tracked-discover",
      definitionId: "incentive:discover-match",
      kind: "earnings_match",
      cardId: "discover",
      cardName: "Discover it Cash Back",
      issuer: "Discover",
      status: "tracking",
      createdAt: "2026-07-13T20:00:00.000Z",
      updatedAt: "2026-07-13T20:00:00.000Z",
      accountOpenedAt: "2026-07-01",
      matchEndsAt: "2027-07-01",
      eligibilityConfirmedAt: "2026-07-13T20:00:00.000Z",
      projection: {
        estimatedValueUsd: 999,
        calculatedAt: "2026-07-13T20:00:00.000Z",
        label: "estimate",
      },
      realizedValueUsd: 999,
    };
    const projectedOnly = buildValueProof({
      period: "ytd",
      referenceDate: "2026-07-20",
      cardIncentives: [
        projected,
        {
          ...projected,
          id: "tracked-rise",
          definitionId: "incentive:rise",
          kind: "task_chain",
          cardId: "rise",
          cardName: "Chase Freedom Rise",
          issuer: "Chase",
          status: "holding",
          projection: {
            estimatedValueUsd: 25,
            calculatedAt: "2026-07-13T20:00:00.000Z",
            label: "estimate",
          },
        },
      ],
    });

    expect(projectedOnly.totalFoundCents).toBe(0);
    expect(projectedOnly.foundLines).toEqual([]);

    const confirmed = buildValueProof({
      period: "ytd",
      referenceDate: "2026-07-20",
      cardIncentives: [{
        ...projected,
        status: "received",
        confirmedPayout: {
          valueUsd: 12.34,
          postedAt: "2026-07-18",
          confirmedAt: "2026-07-19T12:00:00.000Z",
          confirmationSource: "user",
        },
        archivedAt: "2026-07-20T10:00:00.000Z",
      }],
    });

    expect(confirmed.totalFoundCents).toBe(0);
    expect(confirmed.totalAttestedCents).toBe(1234);
    expect(confirmed.components.find((component) => component.component === "signup_bonus")?.uncountedLines).toEqual([
      expect.objectContaining({
        cents: 1234,
        label: "Confirmed received · Discover it Cash Back",
        detail: expect.stringContaining("Projected value is excluded"),
        source: "Issuer-reported · user confirmed",
        valueStatus: "user_attested",
      }),
    ]);
  });

  it("keeps cessation-inferred renewal tombstones projected until ledger verification", () => {
    const huluCharges = [
      txn({ id: "hulu-1", date: "2026-02-14", amount: 18.99, merchantName: "Hulu" }),
      txn({ id: "hulu-2", date: "2026-03-14", amount: 18.99, merchantName: "Hulu" }),
      txn({ id: "hulu-3", date: "2026-04-14", amount: 18.99, merchantName: "Hulu" }),
    ];
    const deletedRenewalKeys = [
      "merchant:hulu|amount:1899",
      "merchant:hulu|amount:1899|cadence:1:months",
      "merchant:hulu|amount:1899|day:14",
      "id:ren-1",
    ];
    const allTime = buildValueProof({
      period: "all_time",
      referenceDate: "2026-06-11",
      transactions: huluCharges,
      deletedRenewalKeys,
    });
    const ytd = buildValueProof({
      period: "ytd",
      referenceDate: "2026-06-11",
      transactions: huluCharges,
      deletedRenewalKeys,
    });

    expect(allTime.totalFoundCents).toBe(0);
    expect(allTime.totalProjectedCents).toBe(1899);
    expect(allTime.foundLines).toHaveLength(0);
    expect(ytd.totalFoundCents).toBe(0);
  });

  it("re-evaluates legacy tombstones on load, demoting false positives to visible uncounted removed items", () => {
    const result = buildValueProof({
      period: "all_time",
      referenceDate: "2026-06-11",
      transactions: [
        txn({ id: "hulu-1", date: "2026-02-14", amount: 18.99, merchantName: "Hulu" }),
        txn({ id: "hulu-2", date: "2026-03-14", amount: 18.99, merchantName: "Hulu" }),
        txn({ id: "acura-1", date: "2026-02-01", amount: 682, merchantName: "ACURA FINANCIAL SVCS PAYMT" }),
        txn({ id: "acura-2", date: "2026-03-01", amount: 682, merchantName: "ACURA FINANCIAL SVCS PAYMT" }),
        txn({ id: "acura-3", date: "2026-04-01", amount: 682, merchantName: "ACURA FINANCIAL SVCS PAYMT" }),
      ],
      deletedRenewalKeys: [
        "merchant:hulu|amount:1899",
        "merchant:acura loan payment|amount:68200",
        "merchant:gifts annual|amount:350000",
        "merchant:sirius xm|amount:1699",
        "merchant:siriusxm radio|amount:1699",
      ],
    });

    const renewalComponent = result.components.find((component) => component.component === "renewal_savings");
    expect(result.totalFoundCents).toBe(0);
    expect(result.totalProjectedCents).toBe(1899);
    expect(renewalComponent?.foundCents).toBe(0);
    expect(renewalComponent?.uncountedLines?.map((line) => line.label)).toEqual([
      "Hulu",
      "Gifts Annual",
      "Acura Loan Payment",
      "Sirius Xm",
    ]);
    expect(renewalComponent?.uncountedLines?.map((line) => line.detail)).toEqual([
      "Billing stopped — one estimated $18.99 charge avoided. Ledger verification is still required",
      "No repeat charges found for this item",
      "Loan, card, or transfer-style payment — not a countable service",
      "No repeat charges found for this item",
    ]);
    expect(result.foundLines).toEqual([]);
  });

  it("does not count either a cancellation tombstone or action-recorded outcome as verified", () => {
    const cancelledGym = {
      id: "ren-gym",
      name: "Gym Membership",
      amount: 45,
      interval: 1,
      intervalUnit: "months",
      nextDue: "2026-05-15",
      status: "cancelled" as const,
    };
    const withoutOutcome = buildValueProof({
      period: "all_time",
      referenceDate: "2026-06-11",
      deletedRenewalKeys: ["merchant:gym membership|amount:4500", "id:ren-gym"],
      trackedRenewals: [cancelledGym],
    });
    const withOutcome = buildValueProof({
      period: "all_time",
      referenceDate: "2026-06-11",
      deletedRenewalKeys: ["merchant:gym membership|amount:4500", "id:ren-gym"],
      trackedRenewals: [cancelledGym],
      explicitSavingsOutcomes: [{ kind: "cancelled", beforeCents: 54000, afterCents: 0, cycleSavingsCents: 4500, nextDue: "2026-05-15", interval: 1, intervalUnit: "months", ts: "2026-05-01T00:00:00Z", renewalId: "ren-gym", label: "Gym Membership" }],
    });

    expect(withoutOutcome.totalFoundCents).toBe(0);
    expect(withoutOutcome.totalProjectedCents).toBe(4500);
    expect(withOutcome.totalFoundCents).toBe(0);
    expect(withOutcome.totalProjectedCents).toBe(54000);
    expect(withOutcome.components.find((component) => component.component === "renewal_savings")?.uncountedLines?.map((line) => line.source)).toEqual([
      "Savings outcome provider",
    ]);
    expect(withOutcome.components.find((component) => component.component === "renewal_savings")?.uncountedLines?.[0]).toMatchObject({
      label: "Gym Membership",
      detail: "Action recorded; projected savings await ledger verification",
    });
  });

  it("counts only explicitly ledger-verified renewal value", () => {
    const result = buildValueProof({
      period: "ytd",
      referenceDate: "2026-04-15",
      explicitSavingsOutcomes: [
        { kind: "cancelled", beforeCents: 12000, afterCents: 0, cycleSavingsCents: 1000, nextDue: "2026-01-15", interval: 1, intervalUnit: "months", ts: "2026-01-01T00:00:00Z", renewalId: "ren-1", label: "Plan", verificationStatus: "ledger_verified", verifiedCents: 3000, verifiedAt: "2026-04-01T00:00:00Z", verificationSource: "ledger_transaction", verificationEvidenceId: "ledger-proof-1", calculationPolicyVersion: "renewal-v2" },
        { kind: "renewal", beforeCents: 1000, afterCents: 1000, ts: "2026-04-02T00:00:00Z", renewalId: "ren-2" },
        { kind: "renewal", beforeCents: 500, afterCents: 1000, ts: "2026-04-03T00:00:00Z", renewalId: "ren-3" },
      ],
    });

    expect(result.totalFoundCents).toBe(3000);
    expect(result.foundLines[0]).toMatchObject({
      label: "Plan",
      detail: "$30 verified from matched ledger evidence",
      valueStatus: "evidence_verified",
    });
  });

  it("recognizes each renewal outcome in its correct period without demoting old verification", () => {
    const result = buildValueProof({
      period: "ytd",
      referenceDate: "2026-07-21",
      explicitSavingsOutcomes: [
        { kind: "cancelled", beforeCents: 12000, afterCents: 0, ts: "2025-01-01T00:00:00Z", renewalId: "old-verified", label: "Old Verified", verificationStatus: "ledger_verified", verifiedCents: 3000, verifiedAt: "2025-04-01T00:00:00Z", verificationSource: "ledger_transaction", verificationEvidenceId: "ledger-old", calculationPolicyVersion: "renewal-v2" },
        { kind: "cancelled", beforeCents: 12000, afterCents: 0, ts: "2026-01-01T00:00:00Z", renewalId: "current-verified", label: "Current Verified", verificationStatus: "ledger_verified", verifiedCents: 2000, verifiedAt: "2026-04-01T00:00:00Z", verificationSource: "ledger_transaction", verificationEvidenceId: "ledger-current", calculationPolicyVersion: "renewal-v2" },
        { kind: "cancelled", beforeCents: 14400, afterCents: 0, ts: "2025-06-01T00:00:00Z", renewalId: "old-projected", label: "Old Projected", verificationStatus: "action_recorded" },
        { kind: "cancelled", beforeCents: 18000, afterCents: 0, ts: "2026-06-01T00:00:00Z", renewalId: "current-projected", label: "Current Projected", verificationStatus: "action_recorded" },
        { kind: "negotiated", beforeCents: 24000, afterCents: 18000, ts: "2025-12-01T00:00:00Z", renewalId: "current-attested", label: "Current Attested", verificationStatus: "user_attested", verifiedCents: 500, verifiedAt: "2026-02-01T00:00:00Z", verificationSource: "user_attestation", verificationEvidenceId: "attestation-current", calculationPolicyVersion: "renewal-v2" },
        { kind: "negotiated", beforeCents: 24000, afterCents: 18000, ts: "2026-01-01T00:00:00Z", renewalId: "old-attested", label: "Old Attested", verificationStatus: "user_attested", verifiedCents: 400, verifiedAt: "2025-12-31T00:00:00Z", verificationSource: "user_attestation", verificationEvidenceId: "attestation-old", calculationPolicyVersion: "renewal-v2" },
        { kind: "cancelled", beforeCents: 9600, afterCents: 0, ts: "2025-03-01T00:00:00Z", renewalId: "current-reversed", label: "Current Reversed", verificationStatus: "reversed", reversedAt: "2026-03-01T00:00:00Z" },
      ],
    });

    expect(result.totalFoundCents).toBe(2000);
    expect(result.totalProjectedCents).toBe(18000);
    expect(result.totalAttestedCents).toBe(500);
    expect(result.components.find((component) => component.component === "renewal_savings")?.uncountedLines?.map((line) => line.label)).toEqual([
      "Current Projected",
      "Current Attested",
      "Current Reversed",
    ]);
    expect(result.components.find((component) => component.component === "renewal_savings")?.uncountedLines).toEqual([
      expect.objectContaining({ label: "Current Projected", ts: Date.parse("2026-06-01T00:00:00Z") }),
      expect.objectContaining({ label: "Current Attested", ts: Date.parse("2026-02-01T00:00:00Z") }),
      expect.objectContaining({ label: "Current Reversed", ts: Date.parse("2026-03-01T00:00:00Z") }),
    ]);
    expect(JSON.stringify(result)).not.toContain("Old Verified");
    expect(JSON.stringify(result)).not.toContain("Old Projected");
    expect(JSON.stringify(result)).not.toContain("Old Attested");
  });

  it("demotes active-again legacy outcomes without endedAt to uncounted renewal rows", () => {
    const result = buildValueProof({
      period: "all_time",
      referenceDate: "2026-06-11",
      trackedRenewals: [{ name: "Streaming Plus", amount: 15, interval: 1, intervalUnit: "months", nextDue: "2026-07-15" }],
      explicitSavingsOutcomes: [
        {
          kind: "cancelled",
          beforeCents: 18000,
          afterCents: 0,
          ts: "2026-01-01T00:00:00Z",
          renewalId: "renewal-streaming-plus-1500-1-months-2026-03-15",
        },
      ],
    });

    const renewalComponent = result.components.find((component) => component.component === "renewal_savings");
    expect(result.totalFoundCents).toBe(0);
    expect(renewalComponent?.uncountedLines).toEqual([
      expect.objectContaining({
        label: "Streaming Plus",
        detail: "Subscription is active again; savings outcome needs an ended date",
      }),
    ]);
  });
});
