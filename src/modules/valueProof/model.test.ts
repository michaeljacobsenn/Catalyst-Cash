import { describe, expect, it } from "vitest";
import type { Card as PortfolioCard } from "../../types/index.js";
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

  it("counts realized known-card rewards in cents and rounds conservatively", () => {
    const result = buildValueProof({
      period: "ytd",
      referenceDate: "2026-06-11",
      cards: [citiDoubleCash],
      transactions: [txn({ amount: 12.345, linkedCardId: "card-citi" })],
    });

    expect(result.totalFoundCents).toBe(37);
    expect(result.components.find((component) => component.component === "realized_rewards")?.foundCents).toBe(37);
  });

  it("counts realized rewards from stored ledger account-name card matches", () => {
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
    expect(realized?.foundCents).toBeGreaterThan(0);
    expect(realized?.lines.map((line) => line.label)).toEqual(expect.arrayContaining(["Apple", "Amazon", "Target"]));
    expect(realized?.lines.flatMap((line) => line.transactionDetails || []).map((detail) => detail.cardUsed)).toEqual(
      expect.arrayContaining(["American Express Blue Biz Plus", "Amazon Visa", "Chase Sapphire Preferred"])
    );
  });

  it("aggregates known-card rewards by merchant with transaction details", () => {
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
    expect(realized?.lines).toHaveLength(1);
    expect(realized?.lines[0]).toMatchObject({
      label: "Apple",
      transactionCount: 2,
      detail: expect.stringContaining("2 purchases"),
    });
    expect(realized?.lines[0]?.transactionDetails).toHaveLength(2);
    expect(realized?.lines[0]?.transactionDetails?.[0]?.earningMath).toContain("effective rewards");
  });

  it("keeps missed rewards separate from found value", () => {
    const result = buildValueProof({
      period: "ytd",
      referenceDate: "2026-06-11",
      cards: [chaseFreedom, citiDoubleCash],
      transactions: [txn({ linkedCardId: "card-chase", amount: 100 })],
    });

    expect(result.totalFoundCents).toBe(225);
    expect(result.totalMissedCents).toBe(75);
    expect(result.foundLines).toHaveLength(1);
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

    expect(result.totalFoundCents).toBe(34);
    expect(result.totalMissedCents).toBe(25);
    expect(result.components.find((component) => component.component === "realized_rewards")?.foundCents).toBe(34);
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

  it("applies merchant exclusions to missed potential without touching realized earned rewards", () => {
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

    expect(before.totalFoundCents).toBeGreaterThan(0);
    expect(before.totalMissedCents).toBeGreaterThan(0);
    expect(after.totalFoundCents).toBe(before.totalFoundCents);
    expect(after.foundLines).toHaveLength(1);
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

  it("counts only completed signup bonus archive entries inside the selected period", () => {
    const result = buildValueProof({
      period: "ytd",
      referenceDate: "2026-06-11",
      signupBonusArchive: [
        { status: "completed", rewardValue: 250, cardName: "Travel Card", completedAt: "2026-02-01T12:00:00Z" },
        { status: "expired", rewardValue: 300, cardName: "Expired Card", archivedAt: "2026-02-01T12:00:00Z" },
        { status: "completed", rewardValue: 500, cardName: "Old Card", completedAt: "2025-12-31T12:00:00Z" },
      ],
    });

    expect(result.totalFoundCents).toBe(25000);
    expect(result.components.find((component) => component.component === "signup_bonus")?.foundCents).toBe(25000);
  });

  it("counts only user-confirmed issuer payouts and never projected incentive value", () => {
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

    expect(confirmed.totalFoundCents).toBe(1234);
    expect(confirmed.foundLines).toEqual([
      expect.objectContaining({
        cents: 1234,
        label: "Confirmed received · Discover it Cash Back",
        detail: expect.stringContaining("Projected value is excluded"),
        source: "Issuer-reported · user confirmed",
      }),
    ]);
  });

  it("counts evidence-backed renewal tombstones once, one cycle, all-time only", () => {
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

    expect(allTime.totalFoundCents).toBe(1899);
    expect(allTime.foundLines).toHaveLength(1);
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
    expect(result.totalFoundCents).toBe(1899);
    expect(renewalComponent?.foundCents).toBe(1899);
    expect(renewalComponent?.uncountedLines?.map((line) => line.label)).toEqual([
      "Gifts Annual",
      "Acura Loan Payment",
      "Sirius Xm",
    ]);
    expect(renewalComponent?.uncountedLines?.map((line) => line.detail)).toEqual([
      "No repeat charges found for this item",
      "Loan, card, or transfer-style payment — not a countable service",
      "No repeat charges found for this item",
    ]);
    expect(result.foundLines.map((line) => line.label)).toEqual(["Hulu"]);
    expect(result.foundLines[0]).toMatchObject({
      detail: "Billing stopped — one estimated $18.99 charge avoided",
      source: "Cancelled renewals",
    });
  });

  it("counts a cancelled tracked renewal once without double-counting its explicit outcome", () => {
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

    expect(withoutOutcome.totalFoundCents).toBe(4500);
    expect(withOutcome.totalFoundCents).toBe(4500);
    expect(withOutcome.components.find((component) => component.component === "renewal_savings")?.lines.map((line) => line.source)).toEqual([
      "Savings outcome provider",
    ]);
    expect(withOutcome.foundLines[0]).toMatchObject({
      label: "Gym Membership",
      detail: "$45 realized after scheduled renewals passed",
    });
  });

  it("counts accrued explicit savings outcome cycles without counting negative or zero deltas", () => {
    const result = buildValueProof({
      period: "ytd",
      referenceDate: "2026-04-15",
      explicitSavingsOutcomes: [
        { kind: "renewal", beforeCents: 12000, afterCents: 0, cycleSavingsCents: 1000, nextDue: "2026-01-15", interval: 1, intervalUnit: "months", ts: "2026-01-01T00:00:00Z", renewalId: "ren-1", label: "Plan" },
        { kind: "renewal", beforeCents: 1000, afterCents: 1000, ts: "2026-04-02T00:00:00Z", renewalId: "ren-2" },
        { kind: "renewal", beforeCents: 500, afterCents: 1000, ts: "2026-04-03T00:00:00Z", renewalId: "ren-3" },
      ],
    });

    expect(result.totalFoundCents).toBe(3000);
    expect(result.foundLines[0]).toMatchObject({
      label: "Plan",
      detail: "$30 realized after scheduled renewals passed",
    });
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
