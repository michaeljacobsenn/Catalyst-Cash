import { afterEach, describe, expect, it } from "vitest";

import {
  PUBLIC_WELCOME_BONUSES_PAYLOAD_SCHEMA_VERSION,
  getActivePublicWelcomeBonuses,
  getBrowseablePublicWelcomeBonusesForCards,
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
  verifiedAt: "2026-07-25",
  source: "https://creditcards.chase.com/rewards-credit-cards/sapphire/preferred",
  cardMatchers: [{ issuer: "Chase", names: ["Sapphire Preferred", "Chase Sapphire Preferred"] }],
  notes: "Public promo.",
};

describe("publicWelcomeBonusCatalog extended matcher compatibility", () => {
  it("preserves validated issuer and product display casing verbatim", () => {
    const bonus = {
      ...VALID_BONUS,
      issuer: "Fnbo",
      displayIssuer: "FNBO",
      cardName: "KeyBank Latitude® Mastercard®",
      title: "fnbo evergreen business bonus",
      displayTitle: "FNBO Evergreen® Business Bonus",
      cardMatchers: [{ issuer: "FNBO", exactNames: ["KeyBank Latitude® Mastercard®"] }],
    };
    expect(injectOTAPublicWelcomeBonuses(makeEnvelope([bonus]))).toBe(true);
    expect(getActivePublicWelcomeBonuses()[0]).toMatchObject({
      issuer: "FNBO",
      displayIssuer: "FNBO",
      cardName: "KeyBank Latitude® Mastercard®",
      title: "FNBO Evergreen® Business Bonus",
      displayTitle: "FNBO Evergreen® Business Bonus",
    });
  });

  it("keeps consumer Gold and Platinum bonuses off business and unknown-audience cards", () => {
    const bonuses = [
      {
        ...VALID_BONUS,
        id: "bonus:test-amex-gold",
        issuer: "American Express",
        cardName: "American Express Gold Card",
        title: "Gold welcome bonus",
        cardMatchers: [{
          issuer: "American Express",
          exactNames: ["American Express Gold Card"],
          audience: "personal",
        }],
      },
      {
        ...VALID_BONUS,
        id: "bonus:test-amex-platinum",
        issuer: "American Express",
        cardName: "American Express Platinum Card",
        title: "Platinum welcome bonus",
        cardMatchers: [{
          issuer: "American Express",
          exactNames: ["American Express Platinum Card"],
          audience: "personal",
        }],
      },
    ];
    expect(injectOTAPublicWelcomeBonuses(makeEnvelope(bonuses))).toBe(true);

    const matches = getBrowseablePublicWelcomeBonusesForCards([
      { id: "gold-personal", institution: "American Express", name: "American Express Gold Card", type: "personal" },
      { id: "gold-business", institution: "American Express", name: "American Express Business Gold Card", type: "business" },
      { id: "platinum-personal", institution: "American Express", name: "American Express Platinum Card", type: "personal" },
      { id: "platinum-business", institution: "American Express", name: "The Business Platinum Card from American Express", type: "business" },
      { id: "gold-unknown", institution: "American Express", name: "American Express Gold Card" },
    ], new Date("2026-07-25T12:00:00Z"));

    expect(matches.map((bonus) => [bonus.id, bonus.matchedCardId])).toEqual([
      ["bonus:test-amex-gold", "gold-personal"],
      ["bonus:test-amex-platinum", "platinum-personal"],
    ]);
  });

  it("owns all matcher name lists across injection and returned copies", () => {
    const matcher = {
      issuer: "Chase",
      names: ["Sapphire Preferred"],
      exactNames: ["Chase Sapphire Preferred"],
      excludedNames: ["Chase Sapphire Reserve"],
      excludedTokens: ["business"],
    };
    expect(injectOTAPublicWelcomeBonuses(makeEnvelope([{ ...VALID_BONUS, cardMatchers: [matcher] }]))).toBe(true);
    const expected = structuredClone(matcher);
    for (const key of ["names", "exactNames", "excludedNames", "excludedTokens"]) matcher[key][0] = "mutated input";
    const first = getActivePublicWelcomeBonuses()[0].cardMatchers[0];
    expect(first).toEqual(expected);
    for (const key of ["names", "exactNames", "excludedNames", "excludedTokens"]) first[key][0] = "mutated output";
    expect(getActivePublicWelcomeBonuses()[0].cardMatchers[0]).toEqual(expected);
  });

  it("rejects an unknown matcher audience before injection", () => {
    expect(validatePublicWelcomeBonusesOtaEnvelope(makeEnvelope([{
      ...VALID_BONUS,
      cardMatchers: [{ issuer: "Chase", audience: "consumer" }],
    }])).valid).toBe(false);
    expect(validatePublicWelcomeBonusesOtaEnvelope(makeEnvelope([{
      ...VALID_BONUS,
      displayIssuer: " FNBO",
    }])).valid).toBe(false);
    expect(validatePublicWelcomeBonusesOtaEnvelope(makeEnvelope([{
      ...VALID_BONUS,
      displayTitle: "",
    }])).valid).toBe(false);
  });
});
