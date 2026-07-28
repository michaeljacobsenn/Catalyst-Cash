import { describe, expect, it } from "vitest";

import {
  buildRewardOfferTermsFingerprint,
  calculateRewardOfferTransactionUsage,
  getBestRewardOfferBoost,
  getManualRewardOfferUsedValue,
  getRewardOfferUsageWindow,
  hydrateRewardOffersWithTransactions,
  isRewardOfferActionable,
  isRewardOfferTermsDecisionReady,
  isTrackedRewardOfferEvidenceCurrent,
  normalizeRewardOffers,
  rewardOfferMatches,
  rewardOfferTransactionMatches,
  type RewardOffer,
} from "./rewardOffers";

function confirmedOffer(offer: RewardOffer, confirmedAt = "2026-01-01") {
  const draft: RewardOffer = {
    ...offer,
    termsSource: "user_confirmed",
    termsConfirmedAt: confirmedAt,
  };
  draft.termsFingerprint = buildRewardOfferTermsFingerprint(draft);
  return normalizeRewardOffers([draft])[0] as RewardOffer;
}

function confirmedOffers(offers: RewardOffer[]) {
  return offers.map((offer) => confirmedOffer(offer));
}

describe("rewardOffers", () => {
  it("normalizes and filters unusable offers", () => {
    expect(
      normalizeRewardOffers([
        { id: "ok", merchantName: "Target", percentBack: "10%" },
        { id: "invalid-date", merchantName: "Uber", percentBack: 5, expiresAt: "tomorrow" },
        { id: "missing-value", merchantName: "Amazon" },
        { id: "missing-target", percentBack: 5 },
      ])
    ).toEqual([
      expect.objectContaining({ id: "ok", merchantName: "Target", percentBack: 10 }),
      expect.objectContaining({ id: "invalid-date", merchantName: "Uber", expiresAt: null }),
    ]);
  });

  it("requires an exact unchanged user attestation for decision-ready offer terms", () => {
    const [selfDeclared] = normalizeRewardOffers([{
      id: "pub:self-declared",
      merchantName: "Target",
      percentBack: 5,
      verifiedAt: "2026-07-26",
      evidenceStatus: "VERIFIED",
      evidenceScope: "official-benefit-terms",
      source: "https://issuer.example.test/benefits",
    }]);
    const confirmed = confirmedOffer({
      id: "manual-confirmed",
      merchantName: "Target",
      percentBack: 5,
      startsAt: "2026-07-01",
    }, "2026-07-26");

    expect(isTrackedRewardOfferEvidenceCurrent(selfDeclared, new Date("2026-07-27T12:00:00.000Z"))).toBe(false);
    expect(isRewardOfferTermsDecisionReady(confirmed, new Date("2026-07-27T12:00:00.000Z"))).toBe(true);
    expect(isRewardOfferTermsDecisionReady(
      { ...confirmed, percentBack: 50 },
      new Date("2026-07-27T12:00:00.000Z"),
    )).toBe(false);
  });

  it("normalizes used value and treats expired or fully used offers as cleanup items", () => {
    const offers = normalizeRewardOffers([
      { id: "active", merchantName: "Target", percentBack: 10, maxReward: 20, usedValue: 12, expiresAt: "2026-06-01" },
      { id: "used", merchantName: "Uber", fixedValue: 15, usedValue: 15 },
      { id: "expired", merchantName: "Amazon", percentBack: 5, expiresAt: "2026-04-01" },
    ]);
    expect(offers).toHaveLength(3);
    const [active, utilized, expired] = offers as [typeof offers[number], typeof offers[number], typeof offers[number]];

    expect(active).toMatchObject({ id: "active", usedValue: 12 });
    expect(isRewardOfferActionable(active, new Date("2026-05-01T12:00:00"))).toBe(true);
    expect(isRewardOfferActionable(utilized, new Date("2026-05-01T12:00:00"))).toBe(false);
    expect(isRewardOfferActionable(expired, new Date("2026-05-01T12:00:00"))).toBe(false);
  });

  it("matches active merchant offers to the intended card", () => {
    expect(
      rewardOfferMatches({
        offer: { id: "target", cardId: "prime", merchantName: "Target", percentBack: 10 },
        card: { id: "prime", name: "Prime Visa", institution: "Chase" },
        category: "shopping",
        merchantName: "Target Store",
        referenceDate: new Date("2026-04-15T12:00:00"),
      })
    ).toBe(true);
  });

  it("computes the best value after minimum spend and caps", () => {
    expect(
      getBestRewardOfferBoost({
        offers: confirmedOffers([
          { id: "small", cardId: "prime", merchantName: "Target", percentBack: 5 },
          { id: "best", cardId: "prime", merchantName: "Target", percentBack: 15, maxReward: 12 },
        ]),
        card: { id: "prime", name: "Prime Visa", institution: "Chase" },
        merchantName: "Target",
        category: "shopping",
        spendAmount: 100,
      })
    ).toMatchObject({
      offer: expect.objectContaining({ id: "best" }),
      value: 12,
      yieldBoost: 12,
    });
  });

  it("ignores expired offers and offers that have not met the minimum spend", () => {
    const card = { id: "prime", name: "Prime Visa", institution: "Chase" };

    expect(
      getBestRewardOfferBoost({
        offers: confirmedOffers([
          { id: "expired", cardId: "prime", merchantName: "Target", percentBack: 25, expiresAt: "2026-04-01" },
          { id: "too-small", cardId: "prime", merchantName: "Target", fixedValue: 20, minSpend: 75 },
          { id: "eligible", cardId: "prime", merchantName: "Target", percentBack: 6 },
        ]),
        card,
        merchantName: "Target",
        category: "shopping",
        spendAmount: 50,
        referenceDate: new Date("2026-04-15T12:00:00"),
      })
    ).toMatchObject({
      offer: expect.objectContaining({ id: "eligible" }),
      value: 3,
      yieldBoost: 6,
    });
  });

  it("ignores fully utilized offers when ranking cards", () => {
    const card = { id: "prime", name: "Prime Visa", institution: "Chase" };

    expect(
      getBestRewardOfferBoost({
        offers: confirmedOffers([
          { id: "used-cap", cardId: "prime", merchantName: "Target", percentBack: 25, maxReward: 20, usedValue: 20 },
          { id: "eligible", cardId: "prime", merchantName: "Target", percentBack: 6 },
        ]),
        card,
        merchantName: "Target",
        category: "shopping",
        spendAmount: 100,
      })
    ).toMatchObject({
      offer: expect.objectContaining({ id: "eligible" }),
      value: 6,
      yieldBoost: 6,
    });
  });

  it("supports any-card category offers with customer-friendly category aliases", () => {
    const diningCard = { id: "amex", name: "Amex Gold", institution: "American Express" };
    expect(
      getBestRewardOfferBoost({
        offers: confirmedOffers([
          { id: "any-dining", category: "dining", percentBack: 10 },
          { id: "gas", category: "gas", percentBack: 20 },
        ]),
        card: diningCard,
        merchantName: "Local Restaurant",
        category: "Food & Drink",
        spendAmount: 100,
      })
    ).toMatchObject({
      offer: expect.objectContaining({ id: "any-dining" }),
      value: 10,
      yieldBoost: 10,
    });
  });

  it("respects offer start dates before making offers actionable", () => {
    const [offer] = normalizeRewardOffers([
      { id: "future", merchantName: "Uber", fixedValue: 10, startsAt: "2026-06-01", expiresAt: "2026-12-31" },
    ]);

    expect(isRewardOfferActionable(offer, new Date("2026-05-31T12:00:00"))).toBe(false);
    expect(isRewardOfferActionable(offer, new Date("2026-06-01T12:00:00"))).toBe(true);
  });

  it("clips the active benefit window to current reset period, start date, and end date", () => {
    expect(
      getRewardOfferUsageWindow(
        { id: "monthly", merchantName: "Uber", fixedValue: 10, period: "monthly", startsAt: "2026-06-10", expiresAt: "2026-06-20" },
        new Date("2026-06-15T12:00:00")
      )
    ).toEqual({ startsAt: "2026-06-10", endsAt: "2026-06-20" });

    expect(
      getRewardOfferUsageWindow(
        { id: "quarter", merchantName: "lululemon", fixedValue: 75, period: "quarterly" },
        new Date("2026-05-15T12:00:00")
      )
    ).toEqual({ startsAt: "2026-04-01", endsAt: "2026-06-30" });

    expect(
      getRewardOfferUsageWindow(
        { id: "semi", merchantName: "Resy", fixedValue: 50, period: "semiannual" },
        new Date("2026-08-15T12:00:00")
      )
    ).toEqual({ startsAt: "2026-07-01", endsAt: "2026-12-31" });
  });

  it("anchors weekly offer windows to the offer start date when available", () => {
    expect(
      getRewardOfferUsageWindow(
        { id: "weekly", merchantName: "Cafe", fixedValue: 5, period: "weekly", startsAt: "2026-06-03" },
        new Date("2026-06-12T12:00:00")
      )
    ).toEqual({ startsAt: "2026-06-10", endsAt: "2026-06-16" });
  });

  it("does not auto-match transactions before activation or when activation is unknown", () => {
    const transaction = { id: "tx", date: "2026-06-09", amount: 20, merchantName: "Uber", category: "travel" };
    const referenceDate = new Date("2026-06-15T12:00:00");

    expect(rewardOfferTransactionMatches(
      { id: "undated", merchantName: "Uber", fixedValue: 10 },
      transaction,
      referenceDate
    )).toBe(false);
    expect(rewardOfferTransactionMatches(
      { id: "dated", merchantName: "Uber", fixedValue: 10, startsAt: "2026-06-10" },
      transaction,
      referenceDate
    )).toBe(false);
    expect(rewardOfferTransactionMatches(
      { id: "dated", merchantName: "Uber", fixedValue: 10, startsAt: "2026-06-10" },
      { ...transaction, date: "2026-06-10" },
      referenceDate
    )).toBe(true);
  });

  it("withholds automatic dollars for unverified offer terms", () => {
    const [offer] = normalizeRewardOffers([{
      id: "unverified",
      merchantName: "Target",
      percentBack: 10,
      startsAt: "2026-06-01",
      termsSource: "catalog_reference",
    }]);
    expect(calculateRewardOfferTransactionUsage(offer, [{
      id: "txn",
      date: "2026-06-10",
      amount: 100,
      merchantName: "Target",
    }], new Date("2026-06-15T12:00:00"))).toMatchObject({
      usedValue: 0,
      remainingValue: null,
      targetValue: 0,
      matchedTransactionCount: 0,
    });
    expect(getBestRewardOfferBoost({
      offers: [offer],
      card: { id: "card", name: "Card", institution: "Issuer" },
      merchantName: "Target",
      spendAmount: 100,
    })).toEqual({ offer: null, value: 0, yieldBoost: 0 });
  });

  it("auto-tracks current-window Plaid usage and remaining benefit for recurring offers", () => {
    const offer = confirmedOffer({
      id: "uber",
      cardId: "amex",
      merchantName: "Uber",
      fixedValue: 10,
      maxReward: 120,
      period: "monthly",
      periodLimit: 10,
      startsAt: "2026-06-01",
    });
    const usage = calculateRewardOfferTransactionUsage(offer, [
      { id: "this-month-small", date: "2026-06-03", amount: 6, merchantName: "Uber Trip", linkedCardId: "amex", category: "travel" },
      { id: "this-month-cap", date: "2026-06-08", amount: 20, merchantName: "Uber", linkedCardId: "amex", category: "travel" },
      { id: "last-month", date: "2026-05-31", amount: 20, merchantName: "Uber", linkedCardId: "amex", category: "travel" },
      { id: "wrong-card", date: "2026-06-10", amount: 10, merchantName: "Uber", linkedCardId: "chase", category: "travel" },
      { id: "refund", date: "2026-06-11", amount: 10, merchantName: "Uber", linkedCardId: "amex", category: "travel", isCredit: true },
    ], new Date("2026-06-15T12:00:00"));

    expect(usage).toMatchObject({
      usedValue: 10,
      remainingValue: 0,
      targetValue: 10,
      matchedTransactionCount: 2,
      matchedTransactionIds: ["this-month-small", "this-month-cap"],
      windowStartsAt: "2026-06-01",
      windowEndsAt: "2026-06-30",
    });
  });

  it("caps Citi Globe Turo usage at $30 per trip and $240 per calendar year", () => {
    const offer = confirmedOffer({
      id: "globe-turo",
      cardId: "globe",
      merchantName: "Turo",
      fixedValue: 30,
      maxReward: 240,
      period: "annual",
      periodLimit: 240,
      startsAt: "2026-01-01",
    });
    const transactions = Array.from({ length: 9 }, (_, index) => ({
      id: `trip-${index + 1}`,
      date: `2026-${String(index + 1).padStart(2, "0")}-10`,
      amount: 100,
      merchantName: "Turo",
      linkedCardId: "globe",
      category: "travel",
    }));

    expect(calculateRewardOfferTransactionUsage(offer, transactions.slice(0, 1), new Date("2026-09-30T12:00:00"))).toMatchObject({
      usedValue: 30,
      remainingValue: 210,
      matchedTransactionCount: 1,
    });
    expect(calculateRewardOfferTransactionUsage(offer, transactions, new Date("2026-09-30T12:00:00"))).toMatchObject({
      usedValue: 240,
      remainingValue: 0,
      targetValue: 240,
      matchedTransactionCount: 8,
    });
  });

  it("hydrates offers with derived Plaid usage without persisting calculated fields", () => {
    const [hydrated] = hydrateRewardOffersWithTransactions([
      confirmedOffer({ id: "oura", cardId: "amex", merchantName: "Oura Ring", fixedValue: 200, period: "annual", periodLimit: 200, startsAt: "2026-05-01" }),
    ], [
      { id: "tx-1", date: "2026-05-20", amount: 349, merchantName: "OURA RING", merchantBrand: "ouraring", linkedCardId: "amex", category: "shopping" },
    ], new Date("2026-06-15T12:00:00"));

    expect(hydrated).toMatchObject({
      id: "oura",
      autoTrackedValue: 200,
      autoTrackedTransactionCount: 1,
      autoTrackedTransactionIds: ["tx-1"],
      usageWindowStartsAt: "2026-05-01",
      usageWindowEndsAt: "2026-12-31",
    });
  });

  it("resets dated manual usage when a recurring offer moves into a new window", () => {
    const offer = { id: "monthly", merchantName: "Uber", fixedValue: 10, period: "monthly", periodLimit: 10, usedValue: 10, usedAt: "2026-05-15" };

    expect(getManualRewardOfferUsedValue(offer, new Date("2026-05-20T12:00:00"))).toBe(10);
    expect(getManualRewardOfferUsedValue(offer, new Date("2026-06-01T12:00:00"))).toBe(0);
    expect(isRewardOfferActionable(offer, new Date("2026-06-01T12:00:00"))).toBe(true);
  });

  it("limits offer boosts to remaining current-window benefit", () => {
    expect(
      getBestRewardOfferBoost({
        offers: [{ ...confirmedOffer({ id: "uber", cardId: "amex", merchantName: "Uber", fixedValue: 10, period: "monthly", periodLimit: 10 }), autoTrackedValue: 6 }],
        card: { id: "amex", name: "Amex Platinum", institution: "American Express" },
        merchantName: "Uber",
        category: "travel",
        spendAmount: 50,
        referenceDate: new Date("2026-06-15T12:00:00"),
      })
    ).toMatchObject({
      offer: expect.objectContaining({ id: "uber" }),
      value: 4,
      yieldBoost: 8,
    });
  });

  it("keeps merchant-specific offers from matching every same-category transaction", () => {
    const uberOffer = { id: "uber", merchantName: "Uber", category: "travel", fixedValue: 10, period: "monthly", startsAt: "2026-06-01" };
    const broadTravelOffer = { id: "travel", merchantName: "Travel", category: "travel", fixedValue: 300, period: "annual", startsAt: "2026-06-01" };

    expect(rewardOfferTransactionMatches(uberOffer, { id: "lyft", date: "2026-06-10", amount: 20, merchantName: "Lyft", category: "travel" }, new Date("2026-06-15T12:00:00"))).toBe(false);
    expect(rewardOfferTransactionMatches(broadTravelOffer, { id: "delta", date: "2026-06-10", amount: 200, merchantName: "Delta", category: "travel" }, new Date("2026-06-15T12:00:00"))).toBe(true);
  });
});
