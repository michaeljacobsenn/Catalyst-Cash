import { afterEach, describe, expect, it } from "vitest";

import {
  PUBLIC_WELCOME_BONUS_ROW_MAX_AGE_DAYS,
  getBrowseablePublicWelcomeBonusesForCards,
  injectOTAPublicWelcomeBonuses,
  isPublicWelcomeBonusFresh,
  resetPublicWelcomeBonusesToBundled,
} from "./publicWelcomeBonusCatalog.js";

afterEach(() => {
  resetPublicWelcomeBonusesToBundled();
});

const FRESH_BONUS = {
  id: "bonus:test-sapphire-75000-5000-90",
  issuer: "Chase",
  cardName: "Chase Sapphire Preferred",
  title: "Sapphire Preferred Welcome Bonus",
  rewardAmount: 75000,
  rewardCurrency: "CHASE_UR",
  spendRequired: 5000,
  spendWindowDays: 90,
  verifiedAt: "2026-07-20",
  source: "https://creditcards.chase.com/rewards-credit-cards/sapphire/preferred",
  cardMatchers: [{ issuer: "Chase", names: ["Sapphire Preferred", "Chase Sapphire Preferred"] }],
};

describe("public welcome bonus row freshness", () => {
  it("fails closed when an individual catalog row is stale, invalid, or future-dated", () => {
    const referenceDate = new Date("2026-07-21T12:00:00Z");
    expect(PUBLIC_WELCOME_BONUS_ROW_MAX_AGE_DAYS).toBe(7);
    expect(isPublicWelcomeBonusFresh({ verifiedAt: "2026-07-20" }, referenceDate)).toBe(true);
    expect(isPublicWelcomeBonusFresh({ verifiedAt: "2026-07-14" }, referenceDate)).toBe(true);
    expect(isPublicWelcomeBonusFresh({ verifiedAt: "2026-07-13" }, referenceDate)).toBe(false);
    expect(isPublicWelcomeBonusFresh({ verifiedAt: "2026-07-22" }, referenceDate)).toBe(false);
    expect(isPublicWelcomeBonusFresh({ verifiedAt: "2026-02-31" }, referenceDate)).toBe(false);
    expect(isPublicWelcomeBonusFresh({}, referenceDate)).toBe(false);
  });

  it("omits stale rows from browse and exposes the active OTA catalog version", () => {
    expect(injectOTAPublicWelcomeBonuses({
      publicWelcomeBonusesVersion: "2026-07-01.test",
      PUBLIC_WELCOME_BONUSES: [FRESH_BONUS],
    })).toBe(true);
    const cards = [{ id: "card-1", institution: "Chase", name: "Sapphire Preferred" }];
    const fresh = getBrowseablePublicWelcomeBonusesForCards(cards, new Date("2026-07-21T12:00:00Z"));
    const stale = getBrowseablePublicWelcomeBonusesForCards(cards, new Date("2026-07-28T12:00:00Z"));

    expect(fresh[0]).toMatchObject({
      catalogVersion: "2026-07-01.test",
      source: FRESH_BONUS.source,
      catalogReviewedAt: "2026-07-20",
      termsEvidenceStatus: "unverified",
      evidenceDebtReason: "content_bound_surface_receipt_missing",
      trackingOnly: true,
      decisionEligible: false,
    });
    expect(fresh[0]).not.toHaveProperty("verifiedAt");
    expect(stale).toEqual([]);
  });
});
