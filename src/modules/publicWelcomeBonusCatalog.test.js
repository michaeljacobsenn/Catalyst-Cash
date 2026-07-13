import { afterEach, describe, expect, it } from "vitest";

import {
  PUBLIC_WELCOME_BONUSES_PAYLOAD_SCHEMA_VERSION,
  formatPublicWelcomeBonusTitle,
  getActivePublicWelcomeBonuses,
  getBrowseablePublicWelcomeBonusesForCards,
  getBundledPublicWelcomeBonusesPayloadEnvelope,
  getPublicWelcomeBonusesWithBundledFallback,
  injectOTAPublicWelcomeBonuses,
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
  verifiedAt: "2026-05-27",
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
  });

  it("round-trips its bundled envelope through validation", () => {
    const envelope = getBundledPublicWelcomeBonusesPayloadEnvelope();
    expect(validatePublicWelcomeBonusesOtaEnvelope(envelope).valid).toBe(true);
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

  it("bundles the Prime Visa instant offer and the Citi Strata Premier bonus", () => {
    const byId = new Map(getActivePublicWelcomeBonuses().map((bonus) => [bonus.id, bonus]));
    expect(byId.get("bonus:chase-prime-visa-150-instant")).toMatchObject({
      issuer: "Chase",
      cardName: "Prime Visa",
      rewardAmount: 150,
      rewardCurrency: "CASH",
      spendRequired: 0,
      spendWindowDays: 0,
      instantOffer: true,
      verifiedAt: "2026-07-08",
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
  });

  it("bundles the current limited-time Royal ONE offer set", () => {
    const byId = new Map(getActivePublicWelcomeBonuses().map((bonus) => [bonus.id, bonus]));

    expect(byId.get("bonus:bofa-royal-one-45000-2000-90")).toMatchObject({
      issuer: "Bank of America",
      cardName: "Royal ONE Visa Signature Credit Card",
      rewardAmount: 45000,
      rewardCurrency: "ROYAL_ONE_POINTS",
      spendRequired: 2000,
      spendWindowDays: 90,
      limitedTime: true,
      endsAt: "2026-07-14",
      verifiedAt: "2026-07-13",
    });
    expect(byId.get("bonus:bofa-royal-one-plus-70000-3000-90")).toMatchObject({
      issuer: "Bank of America",
      cardName: "Royal ONE Plus Visa Signature Credit Card",
      rewardAmount: 70000,
      rewardCurrency: "ROYAL_ONE_POINTS",
      spendRequired: 3000,
      spendWindowDays: 90,
      limitedTime: true,
      endsAt: "2026-07-14",
      verifiedAt: "2026-07-13",
    });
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

  it("hides expired welcome bonuses from browse", () => {
    expect(injectOTAPublicWelcomeBonuses(makeEnvelope([{ ...VALID_BONUS, endsAt: "2025-01-01" }]))).toBe(true);
    expect(getBrowseablePublicWelcomeBonusesForCards([{ id: "card-1", institution: "Chase", name: "Sapphire Preferred" }], new Date("2026-05-27T12:00:00Z"))).toEqual([]);
  });

  it("accepts a boolean limitedTime flag and rejects non-boolean values", () => {
    expect(injectOTAPublicWelcomeBonuses(makeEnvelope([{ ...VALID_BONUS, limitedTime: true, endsAt: "2026-12-31" }]))).toBe(true);
    expect(injectOTAPublicWelcomeBonuses(makeEnvelope([{ ...VALID_BONUS, limitedTime: "yes" }]))).toBe(false);
  });

  it("ages out a limited-time bonus at endsAt without any payload change", () => {
    expect(injectOTAPublicWelcomeBonuses(makeEnvelope([{ ...VALID_BONUS, limitedTime: true, endsAt: "2026-07-29" }]))).toBe(true);
    const cards = [{ id: "card-1", institution: "Chase", name: "Sapphire Preferred" }];
    expect(getBrowseablePublicWelcomeBonusesForCards(cards, new Date("2026-07-29T12:00:00Z"))).toHaveLength(1);
    expect(getBrowseablePublicWelcomeBonusesForCards(cards, new Date("2026-07-30T12:00:00Z"))).toEqual([]);
  });
});
