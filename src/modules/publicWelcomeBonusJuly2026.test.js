import { describe, expect, it } from "vitest";

import { getActivePublicWelcomeBonuses } from "./publicWelcomeBonusCatalog.js";

describe("publicWelcomeBonusCatalog July 2026 data", () => {
it("bundles the source-verified 2026-07-18 refresh without retired rows", () => {
  const byId = new Map(getActivePublicWelcomeBonuses().map((bonus) => [bonus.id, bonus]));
  const expected = [
    ["bonus:amex-delta-gold-80000-2000-180", "American Express", 80000, "DELTA_SKYMILES", 2000, 180],
    ["bonus:bofa-air-france-klm-50000-2000-90", "Bank of America", 50000, "FLYING_BLUE", 2000, 90],
    ["bonus:bofa-allways-30000-1500-90", "Bank of America", 300, "CASH", 1500, 90],
    ["bonus:bofa-ncl-20000-1000-90", "Bank of America", 200, "CASH", 1000, 90],
    ["bonus:bofa-royal-one-30000-1500-90", "Bank of America", 300, "CASH", 1500, 90],
    ["bonus:bofa-royal-one-plus-60000-2500-90", "Bank of America", 600, "CASH", 2500, 90],
    ["bonus:amex-marriott-bevy-135000-7000-180", "American Express", 135000, "MARRIOTT_BONVOY", 7000, 180],
    ["bonus:amex-hilton-business-130000-8000-180", "American Express", 130000, "HILTON_HONORS", 8000, 180],
    ["bonus:becu-cash-back-200-2000-90", "Becu", 200, "CASH", 2000, 90],
    ["bonus:keybank-business-rewards-100000-1000-60", "Keybank", 200, "CASH", 1000, 60],
    ["bonus:regions-cash-rewards-200-1000-90", "Regions Bank", 200, "CASH", 1000, 90],
    ["bonus:regions-prestige-200-1000-90", "Regions Bank", 200, "CASH", 1000, 90],
    ["bonus:andrews-titanium-10000-1500-90", "Andrews Fcu", 100, "CASH", 1500, 90],
  ];

  for (const [id, issuer, rewardAmount, rewardCurrency, spendRequired, spendWindowDays] of expected) {
    expect(byId.get(id)).toMatchObject({
      issuer,
      rewardAmount,
      rewardCurrency,
      spendRequired,
      spendWindowDays,
      verifiedAt: "2026-07-18",
    });
  }

  for (const id of [
    "bonus:capital-one-ventureone-20000-500-90",
    "bonus:amex-delta-gold-90000-5000-180",
    "bonus:bofa-atmos-ascent-50000-2000-90",
  ]) {
    expect(byId.has(id)).toBe(false);
  }

  for (const [id, rewardAmount] of [
    ["bonus:us-bank-altitude-go-20000-1000-90", 200],
    ["bonus:us-bank-altitude-connect-20000-1000-90", 200],
    ["bonus:us-bank-business-altitude-connect-75000-6000-180", 750],
    ["bonus:us-bank-business-leverage-60000-6000-120", 600],
    ["bonus:us-bank-business-altitude-power-75000-10000-120", 750],
  ]) {
    expect(byId.get(id)).toMatchObject({ rewardAmount, rewardCurrency: "CASH", verifiedAt: "2026-07-18" });
  }

  for (const [id, verifiedAt] of [
    ["bonus:chase-ink-business-premier-1000-10000-90", "2026-07-19"],
    ["bonus:capital-one-venture-x-business-150000-30000-90", "2026-07-18"],
    ["bonus:amex-gold-100000-6000-180", "2026-07-18"],
    ["bonus:amex-marriott-brilliant-150000-8000-180", "2026-07-18"],
    ["bonus:bofa-unlimited-cash-200-1000-90", "2026-07-19"],
    ["bonus:bofa-travel-rewards-25000-1000-90", "2026-07-18"],
    ["bonus:bofa-premium-rewards-elite-75000-5000-90", "2026-07-18"],
    ["bonus:wells-fargo-autograph-20000-1000-90", "2026-07-18"],
    ["bonus:wells-fargo-signify-business-cash-500-5000-90", "2026-07-18"],
    ["bonus:us-bank-triple-cash-business-750-6000-180", "2026-07-18"],
  ]) {
    expect(byId.get(id)?.verifiedAt).toBe(verifiedAt);
  }
});
});
