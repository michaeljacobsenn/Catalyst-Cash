import { afterEach, describe, expect, it } from "vitest";

import {
  PUBLIC_WELCOME_BONUSES_PAYLOAD_GENERATED_AT,
  PUBLIC_WELCOME_BONUSES_PAYLOAD_SCHEMA_VERSION,
  PUBLIC_WELCOME_BONUSES_PAYLOAD_VERSION,
  formatPublicWelcomeBonusTitle,
  getActivePublicWelcomeBonuses,
  getBrowseablePublicWelcomeBonusesForCards,
  getBundledPublicWelcomeBonusesPayloadEnvelope,
  getPublicWelcomeBonusesWithBundledFallback,
  injectOTAPublicWelcomeBonuses,
  resetPublicWelcomeBonusesToBundled,
  validatePublicWelcomeBonusesOtaEnvelope,
} from "./publicWelcomeBonusCatalog.js";
import { calculateSignupBonusProgress } from "./signupBonuses.ts";
import { buildSignupBonusManualSpendEvidence } from "./signupBonusEvidence.ts";

afterEach(() => {
  resetPublicWelcomeBonusesToBundled();
});

function makeEnvelope(bonuses, overrides = {}) {
  return {
    schemaVersion: PUBLIC_WELCOME_BONUSES_PAYLOAD_SCHEMA_VERSION,
    publicWelcomeBonusesVersion: "2026-05-27.test",
    generatedAt: new Date().toISOString(),
    PUBLIC_WELCOME_BONUSES: bonuses,
    ...overrides,
  };
}

const VALID_BONUS = {
  id: "bonus:test-sapphire-75000-5000-90",
  issuer: "Chase",
  cardName: "Chase Sapphire Preferred",
  title: "Sapphire Preferred welcome bonus",
  rewardAmount: 75000,
  rewardCurrency: "CHASE_UR",
  spendRequired: 5000,
  spendWindowDays: 90,
  verifiedAt: "2026-07-01",
  source: "https://creditcards.chase.com/rewards-credit-cards/sapphire/preferred",
  cardMatchers: [{ issuer: "Chase", names: ["Sapphire Preferred", "Chase Sapphire Preferred"] }],
  notes: "Public promo.",
};

describe("publicWelcomeBonusCatalog bundled defaults", () => {
  it("exposes a non-empty bundled list with stable bonus ids", () => {
    const bonuses = getActivePublicWelcomeBonuses();
    expect(bonuses.length).toBeGreaterThan(0);
    for (const bonus of bonuses) {
      expect(String(bonus.id)).toMatch(/^bonus:/);
      expect(typeof bonus.issuer).toBe("string");
      expect(Number(bonus.rewardAmount)).toBeGreaterThan(0);
      if (bonus.instantOffer === true) {
        expect(Number(bonus.spendRequired)).toBe(0);
        expect(Number(bonus.spendWindowDays)).toBe(0);
      } else {
        expect(Number(bonus.spendRequired)).toBeGreaterThan(0);
      }
    }
  });

  it("returns copies, not the live runtime array", () => {
    const first = getActivePublicWelcomeBonuses();
    first[0].rewardAmount = 9999;
    const second = getActivePublicWelcomeBonuses();
    expect(second[0].rewardAmount).not.toBe(9999);
  });

  it("normalizes bonus titles for display", () => {
    expect(formatPublicWelcomeBonusTitle("sapphire preferred welcome bonus")).toBe("Sapphire Preferred Welcome Bonus");
    expect(formatPublicWelcomeBonusTitle("amex platinum card offer")).toBe("Amex Platinum Card Offer");
    expect(formatPublicWelcomeBonusTitle("disney inspire egift on approval")).toBe("Disney Inspire eGift On Approval");
    expect(formatPublicWelcomeBonusTitle("at&t points plus statement credit")).toBe("AT&T Points Plus Statement Credit");
    expect(formatPublicWelcomeBonusTitle("td cashrewards and aaa mileup offer")).toBe("TD cashRewards and AAA MileUp Offer");
    expect(formatPublicWelcomeBonusTitle("penfed skymiles jetblue bonus")).toBe("PenFed SkyMiles JetBlue Bonus");
  });

  it("round-trips its bundled envelope through validation", () => {
    const envelope = getBundledPublicWelcomeBonusesPayloadEnvelope();
    expect(validatePublicWelcomeBonusesOtaEnvelope(envelope).valid).toBe(true);
    expect(PUBLIC_WELCOME_BONUSES_PAYLOAD_VERSION).toBe("2026-07-22.2");
    expect(PUBLIC_WELCOME_BONUSES_PAYLOAD_GENERATED_AT).toBe("2026-07-22T20:58:56.000Z");
  });

  it("includes current Chase Southwest personal-card public bonuses", () => {
    const bonuses = getActivePublicWelcomeBonuses();
    const byId = new Map(bonuses.map((bonus) => [bonus.id, bonus]));

    expect(byId.get("bonus:chase-southwest-priority-60000-2000-90")).toMatchObject({
      issuer: "Chase",
      cardName: "Southwest Rapid Rewards Priority",
      rewardAmount: 60000,
      rewardCurrency: "SOUTHWEST_RR",
      spendRequired: 2000,
      spendWindowDays: 90,
      verifiedAt: "2026-07-02",
      source: "https://creditcards.chase.com/travel-credit-cards/southwest/priority",
    });
    expect(byId.get("bonus:chase-southwest-premier-55000-1500-90")).toMatchObject({
      cardName: "Southwest Rapid Rewards Premier",
      rewardAmount: 55000,
      spendRequired: 1500,
      source: "https://creditcards.chase.com/travel-credit-cards/southwest/premier",
    });
    expect(byId.get("bonus:chase-southwest-plus-50000-1000-90")).toMatchObject({
      cardName: "Southwest Rapid Rewards Plus",
      rewardAmount: 50000,
      spendRequired: 1000,
      source: "https://creditcards.chase.com/travel-credit-cards/southwest/plus",
    });

    const matches = getBrowseablePublicWelcomeBonusesForCards([
      { id: "southwest-priority-card", institution: "Chase", name: "Southwest Rapid Rewards Priority" },
    ]);
    expect(matches).toHaveLength(1);
    expect(matches[0].id).toBe("bonus:chase-southwest-priority-60000-2000-90");
    expect(matches[0].matchedCardId).toBe("southwest-priority-card");
  });
  it("bundles the fixed-term expansion records verified on 2026-07-14", () => {
    const byId = new Map(getActivePublicWelcomeBonuses().map((bonus) => [bonus.id, bonus]));
    const expected = [
      ["bonus:chase-disney-visa-100-instant", "Disney Visa", 100, "CASH", 0, 0],
      ["bonus:chase-disney-visa-50-500-90", "Disney Visa", 50, "CASH", 500, 90],
      ["bonus:chase-disney-premier-200-instant", "Disney Premier Visa", 200, "CASH", 0, 0],
      ["bonus:chase-disney-premier-100-500-90", "Disney Premier Visa", 100, "CASH", 500, 90],
      ["bonus:chase-marriott-bonvoy-bold-60000-1000-90", "Marriott Bonvoy Bold", 60000, "MARRIOTT_BONVOY", 1000, 90],
      ["bonus:chase-marriott-bonvoy-bountiful-85000-4000-90", "Marriott Bonvoy Bountiful", 85000, "MARRIOTT_BONVOY", 4000, 90],
      ["bonus:chase-marriott-bonvoy-boundless-125000-3000-90", "Marriott Bonvoy Boundless", 125000, "MARRIOTT_BONVOY", 3000, 90],
      ["bonus:chase-ihg-premier-140000-3000-90", "IHG One Rewards Premier", 140000, "IHG_POINTS", 3000, 90],
      ["bonus:chase-ihg-traveler-80000-2000-90", "IHG One Rewards Traveler", 80000, "IHG_POINTS", 2000, 90],
      ["bonus:chase-ihg-premier-business-140000-4000-90", "IHG One Rewards Premier Business", 140000, "IHG_POINTS", 4000, 90],
      ["bonus:chase-aeroplan-60000-3000-90", "Aeroplan", 60000, "AEROPLAN", 3000, 90],
      ["bonus:chase-aer-lingus-75000-5000-90", "Aer Lingus Visa Signature", 75000, "AVIOS", 5000, 90],
      ["bonus:chase-british-airways-75000-5000-90", "British Airways Visa Signature", 75000, "AVIOS", 5000, 90],
      ["bonus:chase-iberia-75000-5000-90", "Iberia Visa Signature", 75000, "AVIOS", 5000, 90],
      ["bonus:chase-southwest-premier-business-60000-3000-90", "Southwest Rapid Rewards Premier Business", 60000, "SOUTHWEST_RR", 3000, 90],
      ["bonus:chase-southwest-performance-business-80000-5000-90", "Southwest Rapid Rewards Performance Business", 80000, "SOUTHWEST_RR", 5000, 90],
      ["bonus:chase-world-of-hyatt-business-60000-5000-90", "World of Hyatt Business", 60000, "HYATT_POINTS", 5000, 90],
      ["bonus:bofa-business-advantage-unlimited-cash-500-5000-90", "Business Advantage Unlimited Cash Rewards Mastercard", 500, "CASH", 5000, 90],
      ["bonus:bofa-business-advantage-customized-cash-500-5000-90", "Business Advantage Customized Cash Rewards Mastercard", 500, "CASH", 5000, 90],
    ];

    for (const [id, cardName, rewardAmount, rewardCurrency, spendRequired, spendWindowDays] of expected) {
      expect(byId.get(id)).toMatchObject({
        cardName,
        rewardAmount,
        rewardCurrency,
        spendRequired,
        spendWindowDays,
        verifiedAt: "2026-07-14",
      });
    }

    expect(byId.get("bonus:chase-disney-visa-100-instant")?.instantOffer).toBe(true);
    expect(byId.get("bonus:chase-disney-premier-200-instant")?.instantOffer).toBe(true);
    expect(byId.has("bonus:chase-world-of-hyatt-30000-3000-90")).toBe(false);
    expect(byId.get("bonus:bofa-atmos-ascent-70000-2500-90")).toMatchObject({
      cardName: "Alaska Airlines Visa Signature credit card",
      rewardAmount: 70000,
      rewardCurrency: "ALASKA_MILES",
      spendRequired: 2500,
      spendWindowDays: 90,
      verifiedAt: "2026-07-18",
    });

    const atmosMatches = getBrowseablePublicWelcomeBonusesForCards([
      { id: "atmos-ascent", institution: "Bank of America", name: "Atmos Rewards Ascent" },
    ]);
    expect(atmosMatches).toHaveLength(1);
    expect(atmosMatches[0]).toMatchObject({
      id: "bonus:bofa-atmos-ascent-70000-2500-90",
      matchedCardId: "atmos-ascent",
    });
  });
});

describe("publicWelcomeBonusCatalog validation", () => {
  it("accepts a well-formed envelope", () => {
    const result = validatePublicWelcomeBonusesOtaEnvelope(makeEnvelope([VALID_BONUS]));
    expect(result.valid).toBe(true);
    expect(result.count).toBe(1);
  });

  it("rejects malformed shape, duplicate ids, and unsafe URLs", () => {
    expect(validatePublicWelcomeBonusesOtaEnvelope(makeEnvelope([{ ...VALID_BONUS, id: "pub:not-a-bonus" }])).valid).toBe(false);
    expect(validatePublicWelcomeBonusesOtaEnvelope(makeEnvelope([VALID_BONUS, { ...VALID_BONUS }])).valid).toBe(false);
    expect(validatePublicWelcomeBonusesOtaEnvelope(makeEnvelope([{ ...VALID_BONUS, source: "http://example.com" }])).valid).toBe(false);
  });

  it("rejects impossible spend or reward values", () => {
    expect(validatePublicWelcomeBonusesOtaEnvelope(makeEnvelope([{ ...VALID_BONUS, rewardAmount: 0 }])).valid).toBe(false);
    expect(validatePublicWelcomeBonusesOtaEnvelope(makeEnvelope([{ ...VALID_BONUS, spendRequired: -1 }])).valid).toBe(false);
    expect(validatePublicWelcomeBonusesOtaEnvelope(makeEnvelope([{ ...VALID_BONUS, spendWindowDays: 999 }])).valid).toBe(false);
  });

  it("accepts granted-on-approval instant offers with zero spend and rejects non-boolean flags", () => {
    const instant = { ...VALID_BONUS, id: "bonus:test-instant", instantOffer: true, spendRequired: 0, spendWindowDays: 0 };
    expect(validatePublicWelcomeBonusesOtaEnvelope(makeEnvelope([instant])).valid).toBe(true);
    expect(validatePublicWelcomeBonusesOtaEnvelope(makeEnvelope([{ ...instant, instantOffer: "yes" }])).valid).toBe(false);
  });

  it("bundles the Prime Visa, Disney Inspire, and Citi Strata Premier offers", () => {
    const byId = new Map(getActivePublicWelcomeBonuses().map((bonus) => [bonus.id, bonus]));
    expect(byId.get("bonus:chase-prime-visa-150-instant")).toMatchObject({
      issuer: "Chase",
      cardName: "Prime Visa",
      rewardAmount: 150,
      rewardCurrency: "CASH",
      spendRequired: 0,
      spendWindowDays: 0,
      instantOffer: true,
      verifiedAt: "2026-07-19",
    });
    expect(byId.get("bonus:chase-disney-inspire-300-instant")).toMatchObject({
      issuer: "Chase",
      cardName: "Disney Inspire Visa",
      rewardAmount: 300,
      rewardCurrency: "CASH",
      spendRequired: 0,
      spendWindowDays: 0,
      instantOffer: true,
      verifiedAt: "2026-07-13",
    });
    expect(byId.get("bonus:chase-disney-inspire-200-1000-90")).toMatchObject({
      issuer: "Chase",
      cardName: "Disney Inspire Visa",
      rewardAmount: 200,
      rewardCurrency: "CASH",
      spendRequired: 1000,
      spendWindowDays: 90,
      verifiedAt: "2026-07-13",
    });
    expect(byId.get("bonus:citi-strata-premier-60000-4000-90")).toMatchObject({
      issuer: "Citi",
      cardName: "Citi Strata Premier Card",
      rewardAmount: 60000,
      rewardCurrency: "CITI_TYP",
      spendRequired: 4000,
      spendWindowDays: 90,
      verifiedAt: "2026-07-08",
    });

    const disneyMatches = getBrowseablePublicWelcomeBonusesForCards([
      { id: "disney-inspire-card", institution: "Chase", name: "Disney Inspire Visa" },
    ]);
    expect(disneyMatches.map((bonus) => bonus.id)).toEqual([
      "bonus:chase-disney-inspire-300-instant",
      "bonus:chase-disney-inspire-200-1000-90",
    ]);
  });

  it("bundles the browser-verified Citi offer set", () => {
    const byId = new Map(getActivePublicWelcomeBonuses().map((bonus) => [bonus.id, bonus]));
    const expected = [
      ["bonus:citi-strata-20000-1000-90", 20000, "CITI_TYP", 1000, 90],
      ["bonus:citi-strata-elite-75000-6000-90", 75000, "CITI_TYP", 6000, 90],
      ["bonus:citi-aadvantage-globe-60000-4000-90", 60000, "AA_AADVANTAGE", 4000, 90],
      ["bonus:citi-aadvantage-platinum-select-80000-3500-120", 80000, "AA_AADVANTAGE", 3500, 120],
      ["bonus:citi-aadvantage-executive-70000-7000-90", 70000, "AA_AADVANTAGE", 7000, 90],
      ["bonus:citi-att-points-plus-200-1000-90", 200, "CASH", 1000, 90],
    ];

    for (const [id, rewardAmount, rewardCurrency, spendRequired, spendWindowDays] of expected) {
      expect(byId.get(id)).toMatchObject({
        issuer: "Citi",
        rewardAmount,
        rewardCurrency,
        spendRequired,
        spendWindowDays,
        verifiedAt: "2026-07-13",
      });
    }
  });

  it("bundles the nine newly cleared welcome bonuses", () => {
    const byId = new Map(getActivePublicWelcomeBonuses().map((bonus) => [bonus.id, bonus]));
    const expected = [
      ["bonus:chase-united-explorer-50000-3000-90", "Chase", 50000, "UNITED_MILES", 3000, 90],
      ["bonus:chase-united-quest-60000-4000-90", "Chase", 60000, "UNITED_MILES", 4000, 90],
      ["bonus:chase-united-gateway-30000-1000-90", "Chase", 30000, "UNITED_MILES", 1000, 90],
      ["bonus:chase-united-club-infinite-80000-5000-90", "Chase", 80000, "UNITED_MILES", 5000, 90],
      ["bonus:chase-united-business-100000-5000-90", "Chase", 100000, "UNITED_MILES", 5000, 90],
      ["bonus:chase-united-club-business-100000-5000-90", "Chase", 100000, "UNITED_MILES", 5000, 90],
      ["bonus:bofa-business-advantage-travel-50000-5000-90", "Bank of America", 50000, "BOFA_POINTS", 5000, 90],
      ["bonus:citi-aadvantage-business-65000-4000-120", "Citi", 65000, "AA_AADVANTAGE", 4000, 120],
      ["bonus:chase-world-of-hyatt-45000-5000-90", "Chase", 45000, "HYATT_POINTS", 5000, 90],
    ];

    for (const [id, issuer, rewardAmount, rewardCurrency, spendRequired, spendWindowDays] of expected) {
      expect(byId.get(id)).toMatchObject({
        issuer,
        rewardAmount,
        rewardCurrency,
        spendRequired,
        spendWindowDays,
        verifiedAt: "2026-07-14",
      });
    }

    const exactNameMatches = getBrowseablePublicWelcomeBonusesForCards([
      { id: "united-explorer", institution: "Chase", name: "United℠ Explorer Card" },
      { id: "bofa-business-travel", institution: "Bank of America", name: "Business Advantage Travel Rewards World Mastercard®" },
      { id: "citi-aadvantage-business", institution: "Citi", name: "Citi® / AAdvantage Business™ World Elite Mastercard®" },
      { id: "world-of-hyatt", institution: "Chase", name: "World of Hyatt® Credit Card" },
    ]);
    expect(exactNameMatches.map((bonus) => bonus.id)).toEqual(expect.arrayContaining([
      "bonus:chase-united-explorer-50000-3000-90",
      "bonus:bofa-business-advantage-travel-50000-5000-90",
      "bonus:citi-aadvantage-business-65000-4000-120",
      "bonus:chase-world-of-hyatt-45000-5000-90",
    ]));
  });

  it("bundles the source-verified Amex offer set", () => {
    const byId = new Map(getActivePublicWelcomeBonuses().map((bonus) => [bonus.id, bonus]));
    const expected = [
      ["bonus:amex-delta-reserve-100000-5000-180", 100000, "DELTA_SKYMILES", 5000, 180, true],
      ["bonus:amex-delta-platinum-90000-3000-180", 90000, "DELTA_SKYMILES", 3000, 180, true],
      ["bonus:amex-business-platinum-300000-20000-90", 300000, "AMEX_MR", 20000, 90, true],
      ["bonus:amex-business-gold-200000-15000-90", 200000, "AMEX_MR", 15000, 90, true],
      ["bonus:amex-blue-business-plus-15000-3000-90", 15000, "AMEX_MR", 3000, 90, undefined],
      ["bonus:amex-blue-business-cash-250-3000-90", 250, "CASH", 3000, 90, undefined],
      ["bonus:amex-graphite-business-cash-1500-50000-180", 1500, "CASH", 50000, 180, undefined],
    ];

    for (const [id, rewardAmount, rewardCurrency, spendRequired, spendWindowDays, isVariableOffer] of expected) {
      const expectedOffer = {
        issuer: "American Express",
        rewardAmount,
        rewardCurrency,
        spendRequired,
        spendWindowDays,
        verifiedAt: "2026-07-13",
      };
      if (isVariableOffer === true) expectedOffer.isVariableOffer = true;
      expect(byId.get(id)).toMatchObject(expectedOffer);
    }
  });

  it("drops expired Royal ONE offers and keeps the reverified Hilton set", () => {
    const byId = new Map(getActivePublicWelcomeBonuses().map((bonus) => [bonus.id, bonus]));

    expect(byId.has("bonus:bofa-royal-one-45000-2000-90")).toBe(false);
    expect(byId.has("bonus:bofa-royal-one-plus-70000-3000-90")).toBe(false);
    expect(byId.get("bonus:bofa-royal-one-30000-1500-90")).toMatchObject({
      rewardAmount: 300,
      rewardCurrency: "CASH",
      spendRequired: 1500,
      verifiedAt: "2026-07-18",
    });
    expect(byId.get("bonus:bofa-royal-one-plus-60000-2500-90")).toMatchObject({
      rewardAmount: 600,
      rewardCurrency: "CASH",
      spendRequired: 2500,
      verifiedAt: "2026-07-18",
    });

    for (const id of [
      "bonus:amex-hilton-honors-100000-2000-180",
      "bonus:amex-hilton-surpass-130000-3000-180",
      "bonus:amex-hilton-aspire-175000-6000-180",
    ]) {
      expect(byId.get(id)).toMatchObject({
        issuer: "American Express",
        verifiedAt: "2026-07-15",
        limitedTime: true,
        endsAt: "2026-07-29",
        source: "https://www.americanexpress.com/us/credit-cards/category/rewards-hilton-honors/",
      });
    }
  });


  it("falls back to bundled bonuses when an envelope is invalid", () => {
    expect(getPublicWelcomeBonusesWithBundledFallback({ schemaVersion: 999 })).toEqual(getActivePublicWelcomeBonuses());
  });
});

describe("publicWelcomeBonusCatalog vault matching", () => {
  it("shows bonuses only when a vault card matches issuer and product", () => {
    expect(injectOTAPublicWelcomeBonuses(makeEnvelope([VALID_BONUS]))).toBe(true);
    const matches = getBrowseablePublicWelcomeBonusesForCards([
      { id: "card-1", institution: "Chase", name: "Chase Sapphire Preferred" },
      { id: "card-2", institution: "Capital One", name: "Venture X Rewards" },
    ]);
    expect(matches).toHaveLength(1);
    expect(matches[0].matchedCardId).toBe("card-1");
  });

  it("does not show product-specific bonuses for generic Plaid card names", () => {
    expect(injectOTAPublicWelcomeBonuses(makeEnvelope([VALID_BONUS]))).toBe(true);
    expect(getBrowseablePublicWelcomeBonusesForCards([{ id: "card-1", institution: "Chase", name: "CARD 1234" }])).toEqual([]);
  });

  it("does not show sibling-product false positives", () => {
    const savorBonus = {
      ...VALID_BONUS,
      id: "bonus:test-savor-200-500-90",
      issuer: "Capital One",
      cardName: "Savor Cash Rewards",
      title: "Savor cash bonus",
      rewardAmount: 200,
      rewardCurrency: "CASH",
      spendRequired: 500,
      cardMatchers: [{ issuer: "Capital One", names: ["Savor Cash Rewards", "Capital One Savor Cash Rewards"] }],
    };
    expect(injectOTAPublicWelcomeBonuses(makeEnvelope([savorBonus]))).toBe(true);
    expect(getBrowseablePublicWelcomeBonusesForCards([{ id: "card-1", institution: "Capital One", name: "SavorOne Cash Rewards" }])).toEqual([]);
  });

  it("matches Bank of America products delivered under Merrill institutions", () => {
    const matches = getBrowseablePublicWelcomeBonusesForCards([
      { id: "merrill-customized", institution: "Merrill", name: "Customized Cash Rewards Visa Signature" },
      { id: "merrill-unlimited", institution: "Merrill Lynch", name: "Unlimited Cash Rewards Visa Signature" },
    ]);

    expect(matches).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: "bonus:bofa-customized-cash-200-1000-90", matchedCardId: "merrill-customized" }),
      expect.objectContaining({ id: "bonus:bofa-unlimited-cash-200-1000-90", matchedCardId: "merrill-unlimited" }),
    ]));
  });

  it("hides expired welcome bonuses from browse", () => {
    expect(injectOTAPublicWelcomeBonuses(makeEnvelope([{ ...VALID_BONUS, endsAt: "2025-01-01" }]))).toBe(true);
    expect(getBrowseablePublicWelcomeBonusesForCards([{ id: "card-1", institution: "Chase", name: "Sapphire Preferred" }], new Date("2026-05-27T12:00:00Z"))).toEqual([]);
  });

  it("accepts a boolean limitedTime flag and rejects non-boolean values", () => {
    expect(injectOTAPublicWelcomeBonuses(makeEnvelope([{ ...VALID_BONUS, limitedTime: true, endsAt: "2026-12-31" }]))).toBe(true);
    expect(injectOTAPublicWelcomeBonuses(makeEnvelope([{ ...VALID_BONUS, limitedTime: "yes" }]))).toBe(false);
  });

  it("removes an expired public bonus from browse without interrupting saved tracking", () => {
    expect(injectOTAPublicWelcomeBonuses(makeEnvelope([{ ...VALID_BONUS, limitedTime: true, endsAt: "2026-07-29" }]))).toBe(true);
    const cards = [{ id: "card-1", institution: "Chase", name: "Sapphire Preferred" }];
    const afterPublicExpiry = new Date("2026-07-30T12:00:00Z");

    expect(getBrowseablePublicWelcomeBonusesForCards(cards, new Date("2026-07-29T12:00:00Z"))).toHaveLength(1);
    expect(getBrowseablePublicWelcomeBonusesForCards(cards, afterPublicExpiry)).toEqual([]);

    const progress = calculateSignupBonusProgress({
      bonus: {
        id: VALID_BONUS.id,
        cardId: "card-1",
        cardName: "Sapphire Preferred",
        rewardAmount: VALID_BONUS.rewardAmount,
        rewardCurrency: VALID_BONUS.rewardCurrency,
        spendRequired: 1000,
        startDate: "2026-07-29",
        endDate: "2026-10-26",
        manualSpent: 100,
        manualSpendEvidence: buildSignupBonusManualSpendEvidence({
          cardId: "card-1",
          amount: 100,
          transactionDate: "2026-07-29",
          merchant: "Manual purchase",
          recordedAt: "2026-07-29",
        }),
      },
      card: cards[0],
      transactions: [],
      referenceDate: afterPublicExpiry,
    });

    expect(progress).toMatchObject({
      status: "on-track",
      manualSpent: 100,
      totalSpend: 100,
      remainingSpend: 900,
    });
    expect(progress.daysLeft).toBeGreaterThan(0);
  });
});
