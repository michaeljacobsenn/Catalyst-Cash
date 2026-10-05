import { describe, expect, it } from "vitest";

import { getActivePublicWelcomeBonuses } from "./publicWelcomeBonusCatalog.js";

describe("publicWelcomeBonusCatalog July 2026 data", () => {
it("bundles the source-verified 2026-07-18 refresh without retired rows", () => {
  const byId = new Map(getActivePublicWelcomeBonuses().map((bonus) => [bonus.id, bonus]));
  const expected = [
    ["bonus:amex-delta-gold-80000-3000-180", "American Express", 80000, "DELTA_SKYMILES", 3000, 180, "2026-10-04"],
    ["bonus:bofa-air-france-klm-50000-2000-90", "Bank of America", 50000, "FLYING_BLUE", 2000, 90],
    ["bonus:bofa-allways-30000-1500-90", "Bank of America", 300, "CASH", 1500, 90],
    ["bonus:bofa-ncl-20000-1000-90", "Bank of America", 200, "CASH", 1000, 90],
    ["bonus:bofa-royal-one-30000-1500-90", "Bank of America", 300, "CASH", 1500, 90],
    ["bonus:bofa-royal-one-plus-60000-2500-90", "Bank of America", 600, "CASH", 2500, 90],
    ["bonus:amex-marriott-bevy-135000-7000-180", "American Express", 135000, "MARRIOTT_BONVOY", 7000, 180, "2026-07-26"],
    ["bonus:amex-hilton-business-130000-8000-180", "American Express", 130000, "HILTON_HONORS", 8000, 180, "2026-07-26"],
    ["bonus:becu-cash-back-200-2000-90", "Becu", 200, "CASH", 2000, 90, "2026-10-04"],
    ["bonus:keybank-business-rewards-100000-1000-60", "Keybank", 200, "CASH", 1000, 60],
    ["bonus:regions-cash-rewards-200-1000-90", "Regions Bank", 200, "CASH", 1000, 90],
    ["bonus:regions-prestige-200-1000-90", "Regions Bank", 200, "CASH", 1000, 90],
    ["bonus:andrews-titanium-10000-andrews-points-1500-90", "Andrews Fcu", 10000, "ANDREWS_POINTS", 1500, 90, "2026-10-04"],
  ];

  for (const [id, issuer, rewardAmount, rewardCurrency, spendRequired, spendWindowDays, verifiedAt = "2026-07-18"] of expected) {
    expect(byId.get(id)).toMatchObject({
      issuer,
      rewardAmount,
      rewardCurrency,
      spendRequired,
      spendWindowDays,
      verifiedAt,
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
    ["bonus:us-bank-business-leverage-60000-6000-120", 600],
    ["bonus:us-bank-business-altitude-power-75000-10000-120", 750],
  ]) {
    expect(byId.get(id)).toMatchObject({ rewardAmount, rewardCurrency: "CASH", verifiedAt: "2026-07-18" });
  }

  for (const product of ["go", "connect"]) {
    expect(byId.get(`bonus:us-bank-altitude-${product}-20000-us-bank-points-1000-90`)).toMatchObject({rewardAmount:20000,rewardCurrency:"US_BANK_POINTS",spendRequired:1000,spendWindowDays:90,verifiedAt:"2026-10-04"});
    expect(byId.has(`bonus:us-bank-altitude-${product}-20000-1000-90`)).toBe(false);
  }

  expect(byId.get("bonus:us-bank-business-altitude-connect-75000-us-bank-points-6000-180")).toMatchObject({
    supersedesId: "bonus:us-bank-business-altitude-connect-75000-6000-180",
    rewardAmount: 75000,
    rewardCurrency: "US_BANK_POINTS",
    spendRequired: 6000,
    verifiedAt: "2026-10-04",
  });

  expect(byId.get("bonus:us-bank-business-altitude-connect-75000-us-bank-points-6000-180")).not.toHaveProperty("redemptionValue");
  expect(byId.get("bonus:andrews-titanium-10000-andrews-points-1500-90")).not.toHaveProperty("supportingSources");

  for (const [id, verifiedAt] of [
    ["bonus:chase-ink-business-premier-1000-10000-90", "2026-10-04"],
    ["bonus:capital-one-venture-x-business-150000-30000-90", "2026-10-04"],
    ["bonus:amex-gold-100000-8000-180", "2026-07-26"],
    ["bonus:amex-marriott-brilliant-150000-8000-180", "2026-07-26"],
    ["bonus:bofa-unlimited-cash-200-1000-90", "2026-07-19"],
    ["bonus:bofa-travel-rewards-25000-1000-90", "2026-07-18"],
    ["bonus:bofa-premium-rewards-elite-75000-5000-90", "2026-07-18"],
    ["bonus:wells-fargo-autograph-20000-1000-90", "2026-10-04"],
    ["bonus:wells-fargo-signify-business-cash-500-5000-90", "2026-10-04"],
    ["bonus:us-bank-triple-cash-business-750-6000-180", "2026-10-04"],
  ]) {
    expect(byId.get(id)?.verifiedAt).toBe(verifiedAt);
  }

  expect(byId.get("bonus:amex-marriott-bevy-135000-7000-180").spendStages).toEqual([
    { rewardAmount: 85000, rewardCurrency: "MARRIOTT_BONVOY", cumulativeSpendRequired: 5000, spendWindowDays: 180 },
    { rewardAmount: 50000, rewardCurrency: "MARRIOTT_BONVOY", cumulativeSpendRequired: 7000, incrementalSpendRequired: 2000, spendWindowDays: 180 },
  ]);
  expect(byId.get("bonus:amex-hilton-business-130000-8000-180")).toMatchObject({
    endsAtInstant: "2026-07-30T06:59:00.000Z",
    annualFee: { firstYearAmountUsd: 0, ongoingAmountUsd: 195, introductoryPeriodMonths: 12 },
  });
  expect(byId.has("bonus:andrews-titanium-10000-1500-90")).toBe(false);
  expect(byId.has("bonus:us-bank-business-altitude-connect-75000-6000-180")).toBe(false);
});
});
