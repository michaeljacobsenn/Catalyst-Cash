import { afterEach, describe, expect, it } from "vitest";

import {
  PUBLIC_WELCOME_BONUSES_PAYLOAD_GENERATED_AT,
  PUBLIC_WELCOME_BONUSES_PAYLOAD_SCHEMA_VERSION,
  PUBLIC_WELCOME_BONUSES_PAYLOAD_VERSION,
  RETIRED_PUBLIC_WELCOME_BONUS_IDS,
  formatPublicWelcomeBonusTitle,
  getActivePublicWelcomeBonuses,
  getBrowseablePublicWelcomeBonusesForCards,
  getBundledPublicWelcomeBonusesPayloadEnvelope,
  getPublicWelcomeBonusesWithBundledFallback,
  resetPublicWelcomeBonusesToBundled,
  validatePublicWelcomeBonusesOtaEnvelope,
} from "./publicWelcomeBonusCatalog.js";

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
    const matched = first.find((bonus) => bonus.cardMatchers?.[0]?.names?.length);
    matched.cardMatchers[0].names[0] = "Mutated matcher";
    const second = getActivePublicWelcomeBonuses();
    expect(second[0].rewardAmount).not.toBe(9999);
    expect(second.find((bonus) => bonus.id === matched.id).cardMatchers[0].names[0]).not.toBe("Mutated matcher");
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
    const generatedAt = Date.parse(PUBLIC_WELCOME_BONUSES_PAYLOAD_GENERATED_AT);
    const lastFreshTime = generatedAt + 65 * 24 * 60 * 60 * 1000;
    expect(validatePublicWelcomeBonusesOtaEnvelope(envelope, { now: new Date(lastFreshTime) }).valid).toBe(true);
    expect(validatePublicWelcomeBonusesOtaEnvelope(envelope, { now: new Date(lastFreshTime + 1) }))
      .toEqual({ valid: false, reason: "generated_at_stale" });
    expect(PUBLIC_WELCOME_BONUSES_PAYLOAD_VERSION).toBe("2026-09-11.2");
    expect(PUBLIC_WELCOME_BONUSES_PAYLOAD_GENERATED_AT).toBe("2026-09-11T13:57:26.000Z");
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
      verifiedAt: "2026-09-11",
      source: "https://creditcards.chase.com/travel-credit-cards/southwest/priority",
    });
    expect(byId.get("bonus:chase-southwest-premier-55000-1500-90")).toMatchObject({
      cardName: "Southwest Rapid Rewards Premier",
      rewardAmount: 55000,
      spendRequired: 1500,
      verifiedAt: "2026-09-11",
      source: "https://creditcards.chase.com/travel-credit-cards/southwest/premier",
    });
    expect(byId.get("bonus:chase-southwest-plus-50000-1000-90")).toMatchObject({
      cardName: "Southwest Rapid Rewards Plus",
      rewardAmount: 50000,
      spendRequired: 1000,
      verifiedAt: "2026-09-11",
      source: "https://creditcards.chase.com/travel-credit-cards/southwest/plus",
    });

    const matches = getBrowseablePublicWelcomeBonusesForCards([
      { id: "southwest-priority-card", institution: "Chase", name: "Southwest Rapid Rewards Priority" },
    ], new Date("2026-09-12T12:00:00Z"));
    expect(matches).toHaveLength(1);
    expect(matches[0].id).toBe("bonus:chase-southwest-priority-60000-2000-90");
    expect(matches[0].matchedCardId).toBe("southwest-priority-card");
  });
  it("bundles the fixed-term expansion records with their latest verification dates", () => {
    const byId = new Map(getActivePublicWelcomeBonuses().map((bonus) => [bonus.id, bonus]));
    const expected = [
      ["bonus:chase-disney-visa-100-instant", "Disney Visa", 100, "CASH", 0, 0, "2026-09-11"],
      ["bonus:chase-disney-visa-50-500-90", "Disney Visa", 50, "CASH", 500, 90, "2026-09-11"],
      ["bonus:chase-disney-premier-200-instant", "Disney Premier Visa", 200, "CASH", 0, 0, "2026-09-11"],
      ["bonus:chase-disney-premier-100-500-90", "Disney Premier Visa", 100, "CASH", 500, 90, "2026-09-11"],
      ["bonus:chase-marriott-bonvoy-bold-45000-1000-90", "Marriott Bonvoy Bold", 45000, "MARRIOTT_BONVOY", 1000, 90, "2026-10-04"],
      ["bonus:chase-marriott-bonvoy-bountiful-85000-4000-90", "Marriott Bonvoy Bountiful", 85000, "MARRIOTT_BONVOY", 4000, 90, "2026-10-04"],
      ["bonus:chase-marriott-bonvoy-boundless-125000-3000-90", "Marriott Bonvoy Boundless", 125000, "MARRIOTT_BONVOY", 3000, 90],
      ["bonus:chase-ihg-premier-180000-3000-90", "IHG One Rewards Premier", 180000, "IHG_POINTS", 3000, 90, "2026-10-04"],
      ["bonus:chase-ihg-traveler-125000-2000-90", "IHG One Rewards Traveler", 125000, "IHG_POINTS", 2000, 90, "2026-10-04"],
      ["bonus:chase-ihg-business-190000-5000-90", "IHG One Rewards Business", 190000, "IHG_POINTS", 5000, 90, "2026-10-05"],
      ["bonus:chase-aeroplan-75000-4000-90", "Aeroplan", 75000, "AEROPLAN", 4000, 90, "2026-10-04"],
      ["bonus:chase-aer-lingus-75000-5000-90", "Aer Lingus Visa Signature", 75000, "AVIOS", 5000, 90, "2026-09-11"],
      ["bonus:chase-british-airways-75000-5000-90", "British Airways Visa Signature", 75000, "AVIOS", 5000, 90, "2026-09-11"],
      ["bonus:chase-iberia-75000-5000-90", "Iberia Visa Signature", 75000, "AVIOS", 5000, 90, "2026-09-11"],
      ["bonus:chase-southwest-premier-business-80000-3000-90", "Southwest Rapid Rewards Premier Business", 80000, "SOUTHWEST_RR", 3000, 90, "2026-10-04"],
      ["bonus:chase-southwest-performance-business-80000-5000-90", "Southwest Rapid Rewards Performance Business", 80000, "SOUTHWEST_RR", 5000, 90, "2026-10-04"],
      ["bonus:chase-world-of-hyatt-business-70000-7000-90", "World of Hyatt Business", 70000, "HYATT_POINTS", 7000, 90, "2026-09-11"],
      ["bonus:bofa-business-advantage-unlimited-cash-500-5000-90", "Business Advantage Unlimited Cash Rewards Mastercard", 500, "CASH", 5000, 90, "2026-10-05"],
      ["bonus:bofa-business-advantage-customized-cash-500-5000-90", "Business Advantage Customized Cash Rewards Mastercard", 500, "CASH", 5000, 90, "2026-10-05"],
    ];

    for (const [id, cardName, rewardAmount, rewardCurrency, spendRequired, spendWindowDays, verifiedAt = "2026-07-14"] of expected) {
      expect(byId.get(id)).toMatchObject({
        cardName,
        rewardAmount,
        rewardCurrency,
        spendRequired,
        spendWindowDays,
        verifiedAt,
      });
    }

    expect(byId.get("bonus:chase-disney-visa-100-instant")?.instantOffer).toBe(true);
    expect(byId.get("bonus:chase-disney-premier-200-instant")?.instantOffer).toBe(true);
    expect(byId.has("bonus:chase-world-of-hyatt-45000-5000-90")).toBe(false);
    expect(byId.has("bonus:chase-world-of-hyatt-business-60000-5000-90")).toBe(false);
    expect(byId.get("bonus:chase-world-of-hyatt-business-70000-7000-90")?.supersedesId).toBe("bonus:chase-world-of-hyatt-business-60000-5000-90");
    expect(byId.get("bonus:chase-sapphire-preferred-75000-5000-90")).toMatchObject({
      rewardAmount: 75000,
      spendRequired: 5000,
      spendWindowDays: 90,
      verifiedAt: "2026-09-11",
      supersedesId: "bonus:chase-sapphire-preferred-100000-5000-90",
    });
    expect(byId.has("bonus:chase-sapphire-preferred-100000-5000-90")).toBe(false);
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
    ], new Date("2026-07-19T12:00:00Z"));
    expect(atmosMatches).toHaveLength(1);
    expect(atmosMatches[0]).toMatchObject({
      id: "bonus:bofa-atmos-ascent-70000-2500-90",
      matchedCardId: "atmos-ascent",
    });
  });

  it("does not match the business customized-cash bonus to the personal card name", () => {
    const personalMatches = getBrowseablePublicWelcomeBonusesForCards([
      { id: "personal-customized-cash", institution: "Bank of America", name: "Customized Cash Rewards Mastercard Credit Card" },
    ], new Date("2026-10-06T12:00:00Z"));
    expect(personalMatches.some((bonus) => bonus.id === "bonus:bofa-business-advantage-customized-cash-500-5000-90")).toBe(false);

    const businessMatches = getBrowseablePublicWelcomeBonusesForCards([
      { id: "business-customized-cash", institution: "Bank of America", name: "Business Advantage Customized Cash Rewards Mastercard" },
    ], new Date("2026-10-06T12:00:00Z"));
    expect(businessMatches.some((bonus) => bonus.id === "bonus:bofa-business-advantage-customized-cash-500-5000-90")).toBe(true);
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

  it("validates structured stages, source-backed value components, and exact expiry instants", () => {
    const structured = {
      ...VALID_BONUS,
      rewardAmount: 75000,
      spendRequired: 5000,
      spendStages: [
        { rewardAmount: 50000, rewardCurrency: "CHASE_UR", cumulativeSpendRequired: 3000, spendWindowDays: 90 },
        { rewardAmount: 25000, rewardCurrency: "CHASE_UR", cumulativeSpendRequired: 5000, incrementalSpendRequired: 2000, spendWindowDays: 90 },
      ],
      redemptionValue: { amountUsd: 750, kind: "maximum", methods: ["eligible_travel"] },
      statementCredit: { amountUsd: 100, spendRequired: 5000, spendWindowDays: 90 },
      annualFee: { firstYearAmountUsd: 0, ongoingAmountUsd: 150, introductoryPeriodMonths: 12 },
      endsAt: "2026-07-29",
      endsAtInstant: "2026-07-30T06:59:00.000Z",
      supportingSources: ["https://example.com/official-terms"],
    };
    expect(validatePublicWelcomeBonusesOtaEnvelope(makeEnvelope([structured])).valid).toBe(true);
    expect(validatePublicWelcomeBonusesOtaEnvelope(makeEnvelope([{
      ...structured,
      spendStages: structured.spendStages.map((stage) => ({ ...stage, rewardAmount: 1 })),
    }])).valid).toBe(false);
    expect(validatePublicWelcomeBonusesOtaEnvelope(makeEnvelope([{
      ...structured,
      endsAtInstant: "2026-07-30T06:59:00-07:00",
    }])).valid).toBe(false);
  });

  it("rejects retired definitions and only accepts declared supersession links", () => {
    expect(RETIRED_PUBLIC_WELCOME_BONUS_IDS).toContain("bonus:amex-gold-100000-6000-180");
    expect(validatePublicWelcomeBonusesOtaEnvelope(makeEnvelope([{
      ...VALID_BONUS,
      id: RETIRED_PUBLIC_WELCOME_BONUS_IDS[0],
    }])).valid).toBe(false);
    expect(validatePublicWelcomeBonusesOtaEnvelope(makeEnvelope([{
      ...VALID_BONUS,
      supersedesId: "bonus:unknown-retired-definition",
    }])).valid).toBe(false);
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
      verifiedAt: "2026-09-11",
    });
    expect(byId.get("bonus:chase-disney-inspire-300-instant")).toMatchObject({
      issuer: "Chase",
      cardName: "Disney Inspire Visa",
      rewardAmount: 300,
      rewardCurrency: "CASH",
      spendRequired: 0,
      spendWindowDays: 0,
      instantOffer: true,
      verifiedAt: "2026-09-11",
    });
    expect(byId.get("bonus:chase-disney-inspire-200-1000-90")).toMatchObject({
      issuer: "Chase",
      cardName: "Disney Inspire Visa",
      rewardAmount: 200,
      rewardCurrency: "CASH",
      spendRequired: 1000,
      spendWindowDays: 90,
      verifiedAt: "2026-09-11",
    });
    expect(byId.get("bonus:citi-strata-premier-60000-4000-90")).toMatchObject({
      issuer: "Citi",
      cardName: "Citi Strata Premier Card",
      rewardAmount: 60000,
      rewardCurrency: "CITI_TYP",
      spendRequired: 4000,
      spendWindowDays: 90,
      verifiedAt: "2026-10-04",
    });

    const disneyMatches = getBrowseablePublicWelcomeBonusesForCards([
      { id: "disney-inspire-card", institution: "Chase", name: "Disney Inspire Visa" },
    ], new Date("2026-09-12T12:00:00Z"));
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
      ["bonus:chase-united-explorer-70000-3000-90", "Chase", 70000, "UNITED_MILES", 3000, 90, "2026-10-04"],
      ["bonus:chase-united-quest-80000-4000-90", "Chase", 80000, "UNITED_MILES", 4000, 90, "2026-10-04"],
      ["bonus:chase-united-gateway-40000-1000-90", "Chase", 40000, "UNITED_MILES", 1000, 90, "2026-10-04"],
      ["bonus:chase-united-club-90000-5000-90", "Chase", 90000, "UNITED_MILES", 5000, 90, "2026-10-04"],
      ["bonus:chase-united-business-90000-5000-90", "Chase", 90000, "UNITED_MILES", 5000, 90, "2026-10-04"],
      ["bonus:chase-united-club-business-90000-5000-90", "Chase", 90000, "UNITED_MILES", 5000, 90, "2026-10-04"],
      ["bonus:bofa-business-advantage-travel-50000-5000-90", "Bank of America", 50000, "BOFA_POINTS", 5000, 90, "2026-10-05"],
      ["bonus:citi-aadvantage-business-65000-4000-120", "Citi", 65000, "AA_AADVANTAGE", 4000, 120],
      ["bonus:chase-world-of-hyatt-30000-3000-90", "Chase", 30000, "HYATT_POINTS", 3000, 90, "2026-10-04"],
    ];

    for (const [id, issuer, rewardAmount, rewardCurrency, spendRequired, spendWindowDays, verifiedAt = "2026-07-14"] of expected) {
      expect(byId.get(id)).toMatchObject({
        issuer,
        rewardAmount,
        rewardCurrency,
        spendRequired,
        spendWindowDays,
        verifiedAt,
      });
    }

    const exactNameMatches = getBrowseablePublicWelcomeBonusesForCards([
      { id: "united-explorer", institution: "Chase", name: "United℠ Explorer Card" },
      { id: "bofa-business-travel", institution: "Bank of America", name: "Business Advantage Travel Rewards World Mastercard®" },
      { id: "citi-aadvantage-business", institution: "Citi", name: "Citi® / AAdvantage Business™ World Elite Mastercard®" },
      { id: "world-of-hyatt", institution: "Chase", name: "World of Hyatt® Credit Card" },
    ], new Date("2026-07-15T12:00:00Z"));
    expect(exactNameMatches.map((bonus) => bonus.id)).toEqual(expect.arrayContaining([
      "bonus:citi-aadvantage-business-65000-4000-120",
    ]));
    expect(getBrowseablePublicWelcomeBonusesForCards([
      { id: "united-explorer", institution: "Chase", name: "United℠ Explorer Card" },
      { id: "world-of-hyatt", institution: "Chase", name: "World of Hyatt® Credit Card" },
    ], new Date("2026-10-05T12:00:00Z"))).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: "bonus:chase-united-explorer-70000-3000-90", matchedCardId: "united-explorer" }),
      expect.objectContaining({ id: "bonus:chase-world-of-hyatt-30000-3000-90", matchedCardId: "world-of-hyatt" }),
    ]));
    const refreshedTravel = getBrowseablePublicWelcomeBonusesForCards([
      { id: "bofa-business-travel", institution: "Bank of America", name: "Business Advantage Travel Rewards World Mastercard®" },
    ], new Date("2026-10-06T12:00:00Z"));
    expect(refreshedTravel.map((bonus) => bonus.id)).toContain("bonus:bofa-business-advantage-travel-50000-5000-90");
  });

  it("bundles the source-verified Amex offer set", () => {
    const byId = new Map(getActivePublicWelcomeBonuses().map((bonus) => [bonus.id, bonus]));
    const expected = [
      ["bonus:amex-delta-reserve-50000-10000-180", 50000, "DELTA_SKYMILES", 10000, 180, true],
      ["bonus:amex-delta-platinum-90000-4000-180", 90000, "DELTA_SKYMILES", 4000, 180, true],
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
        verifiedAt: id.includes("amex-delta-") ? "2026-10-04" : "2026-07-13",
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
        verifiedAt: "2026-07-26",
        limitedTime: true,
        endsAt: "2026-07-29",
        endsAtInstant: "2026-07-30T06:59:00.000Z",
      });
    }
    expect(byId.get("bonus:amex-hilton-honors-100000-2000-180").statementCredit).toEqual({
      amountUsd: 100,
      spendRequired: 2000,
      spendWindowDays: 180,
    });
    expect(byId.get("bonus:amex-hilton-surpass-130000-3000-180").annualFee).toEqual({
      firstYearAmountUsd: 0,
      ongoingAmountUsd: 150,
      introductoryPeriodMonths: 12,
    });
  });


  it("falls back to bundled bonuses when an envelope is invalid", () => {
    expect(getPublicWelcomeBonusesWithBundledFallback({ schemaVersion: 999 })).toEqual(getActivePublicWelcomeBonuses());
  });
});
