import { afterEach, describe, expect, it } from "vitest";

import {
  PUBLIC_WELCOME_BONUSES_PAYLOAD_SCHEMA_VERSION,
  getBrowseablePublicWelcomeBonusesForCards,
  injectOTAPublicWelcomeBonuses,
  resetPublicWelcomeBonusesToBundled,
} from "./publicWelcomeBonusCatalog.js";
import { buildSignupBonusManualSpendEvidence } from "./signupBonusEvidence.ts";
import { calculateSignupBonusProgress } from "./signupBonuses.ts";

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

describe("publicWelcomeBonusCatalog vault matching", () => {
  it("shows bonuses only when a vault card matches issuer and product", () => {
    expect(injectOTAPublicWelcomeBonuses(makeEnvelope([VALID_BONUS]))).toBe(true);
    const matches = getBrowseablePublicWelcomeBonusesForCards([
      { id: "card-1", institution: "Chase", name: "Chase Sapphire Preferred" },
      { id: "card-2", institution: "Capital One", name: "Venture X Rewards" },
    ], new Date("2026-07-02T12:00:00Z"));
    expect(matches).toHaveLength(1);
    expect(matches[0].matchedCardId).toBe("card-1");
  });

  it("does not show product-specific bonuses for generic Plaid card names", () => {
    expect(injectOTAPublicWelcomeBonuses(makeEnvelope([VALID_BONUS]))).toBe(true);
    expect(getBrowseablePublicWelcomeBonusesForCards([{ id: "card-1", institution: "Chase", name: "CARD 1234" }], new Date("2026-07-02T12:00:00Z"))).toEqual([]);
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
    expect(getBrowseablePublicWelcomeBonusesForCards([{ id: "card-1", institution: "Capital One", name: "SavorOne Cash Rewards" }], new Date("2026-07-02T12:00:00Z"))).toEqual([]);
  });

  it("matches Bank of America products delivered under Merrill institutions", () => {
    const matches = getBrowseablePublicWelcomeBonusesForCards([
      { id: "merrill-customized", institution: "Merrill", name: "Customized Cash Rewards Visa Signature" },
      { id: "merrill-unlimited", institution: "Merrill Lynch", name: "Unlimited Cash Rewards Visa Signature" },
    ], new Date("2026-07-20T12:00:00Z"));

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

  it("removes an expired public bonus at its exact issuer instant without interrupting saved tracking", () => {
    expect(injectOTAPublicWelcomeBonuses(makeEnvelope([{
      ...VALID_BONUS,
      verifiedAt: "2026-07-29",
      limitedTime: true,
      endsAt: "2026-07-29",
      endsAtInstant: "2026-07-30T06:59:00.000Z",
    }]))).toBe(true);
    const cards = [{ id: "card-1", institution: "Chase", name: "Sapphire Preferred" }];
    const exactPublicExpiry = new Date("2026-07-30T06:59:00.000Z");
    const afterPublicExpiry = new Date("2026-07-30T06:59:00.001Z");

    expect(getBrowseablePublicWelcomeBonusesForCards(cards, exactPublicExpiry)).toHaveLength(1);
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
