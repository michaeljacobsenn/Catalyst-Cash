import { describe, expect, it } from "vitest";

import { getActivePublicWelcomeBonuses, getBrowseablePublicWelcomeBonusesForCards } from "./publicWelcomeBonusCatalog.js";

describe("publicWelcomeBonusCatalog July 19, 2026 expansion", () => {
  it("bundles every source-verified active addition with stable terms", () => {
    const byId = new Map(getActivePublicWelcomeBonuses().map((bonus) => [bonus.id, bonus]));
    const expected = [
      ["bonus:td-cash-200-1000-90", 200, "CASH", 1000, 90, "2026-10-04"],
      ["bonus:td-double-up-200-1500-90", 200, "CASH", 1500, 90, "2026-10-04"],
      ["bonus:td-business-solutions-250-1500-90", 250, "CASH", 1500, 90, "2026-10-04"],
      ["bonus:navy-federal-cashrewards-250-2500-90", 250, "CASH", 2500, 90, "2026-10-04"],
      ["bonus:navy-federal-more-rewards-20000-2000-90", 200, "CASH", 2000, 90, "2026-10-04"],
      ["bonus:navy-federal-flagship-premier-500-cash-4000-90", 500, "CASH", 4000, 90, "2026-10-04"],
      ["bonus:wells-fargo-choice-60000-1000-90", 60000, "CHOICE_POINTS", 1000, 90, "2026-09-11"],
      ["bonus:wells-fargo-choice-select-60000-3000-90", 60000, "CHOICE_POINTS", 3000, 90, "2026-09-11"],
      ["bonus:citi-aadvantage-mileup-15000-500-90", 15000, "AA_AADVANTAGE", 500, 90, "2026-10-04"],
      ["bonus:amex-delta-blue-10000-1000-180", 10000, "DELTA_SKYMILES", 1000, 180, "2026-10-04"],
      ["bonus:amex-delta-gold-business-90000-6000-180", 90000, "DELTA_SKYMILES", 6000, 180, "2026-10-04"],
      ["bonus:amex-delta-platinum-business-100000-8000-180", 100000, "DELTA_SKYMILES", 8000, 180, "2026-10-04"],
      ["bonus:amex-delta-reserve-business-200000-20000-180", 200000, "DELTA_SKYMILES", 20000, 180, "2026-10-04"],
      ["bonus:barclays-wyndham-earner-30000-1000-90", 30000, "WYNDHAM", 1000, 90, "2026-09-11"],
      ["bonus:barclays-wyndham-earner-plus-45000-1000-90", 45000, "WYNDHAM", 1000, 90, "2026-09-11"],
      ["bonus:barclays-wyndham-earner-business-45000-3000-90", 45000, "WYNDHAM", 3000, 90, "2026-10-04"],
      ["bonus:bofa-atmos-business-70000-4000-90", 70000, "ALASKA_MILES", 4000, 90, "2026-09-11"],
      ["bonus:barclays-emirates-premium-70000-3000-90", 70000, "EMIRATES_SKYWARDS", 3000, 90, "2026-10-04"],
      ["bonus:barclays-emirates-rewards-40000-3000-90", 40000, "EMIRATES_SKYWARDS", 3000, 90, "2026-10-04"],
      ["bonus:barclays-princess-20000-princess-points-1000-90", 20000, "PRINCESS_POINTS", 1000, 90, "2026-07-26"],
      ["bonus:barclays-holland-america-20000-1000-90", 200, "CASH", 1000, 90],
      ["bonus:barclays-jetblue-10000-1000-90", 10000, "JETBLUE_POINTS", 1000, 90, "2026-10-04"],
      ["bonus:aaa-daily-advantage-100-1000-90", 100, "CASH", 1000, 90],
      ["bonus:aaa-travel-advantage-100-1000-90", 100, "CASH", 1000, 90],
      ["bonus:penfed-power-cash-100-1500-90", 100, "CASH", 1500, 90],
      ["bonus:verizon-visa-150-1500-90", 150, "CASH", 1500, 90],
    ];

    for (const [id, rewardAmount, rewardCurrency, spendRequired, spendWindowDays, verifiedAt = "2026-07-19"] of expected) {
      expect(byId.get(id)).toMatchObject({
        rewardAmount,
        rewardCurrency,
        spendRequired,
        spendWindowDays,
        verifiedAt,
      });
      expect(byId.get(id)?.source).toMatch(/^https:\/\//);
    }

    expect(byId.get("bonus:bofa-atmos-business-70000-4000-90")).not.toHaveProperty("isVariableOffer");
    expect(byId.get("bonus:barclays-princess-20000-princess-points-1000-90")).toMatchObject({
      supersedesId: "bonus:barclays-princess-20000-1000-90",
      redemptionValue: {
        amountUsd: 200,
        kind: "method_specific",
        methods: ["princess_onboard_credit"],
      },
      supportingSources: ["https://www.princess.com/faq/additional-faq/princess-visa-card"],
    });
    expect(byId.has("bonus:barclays-princess-20000-1000-90")).toBe(false);
  });

  it("preserves Merrill matching for both priority cards", () => {
    const cards = [
      { id: "merrill-customized", institution: "Merrill", name: "Customized Cash Rewards Visa Signature" },
      { id: "merrill-unlimited", institution: "Merrill", name: "Unlimited Cash Rewards Visa Signature" },
    ];
    const matches = getBrowseablePublicWelcomeBonusesForCards(cards, new Date("2026-07-19T12:00:00Z"));

    expect(matches).toEqual(expect.arrayContaining([
      expect.objectContaining({
        id: "bonus:bofa-customized-cash-200-1000-90",
        matchedCardId: "merrill-customized",
        catalogReviewedAt: "2026-07-19",
        termsEvidenceStatus: "unverified",
        trackingOnly: true,
        decisionEligible: false,
      }),
      expect.objectContaining({
        id: "bonus:bofa-unlimited-cash-200-1000-90",
        matchedCardId: "merrill-unlimited",
        catalogReviewedAt: "2026-07-19",
        termsEvidenceStatus: "unverified",
        trackingOnly: true,
        decisionEligible: false,
      }),
    ]));
    expect(matches.every((match) => !Object.hasOwn(match, "verifiedAt"))).toBe(true);
  });

  it("keeps schema-dependent offers parked instead of converting their terms", () => {
    const ids = new Set(getActivePublicWelcomeBonuses().map((bonus) => bonus.id));
    for (const id of [
      "bonus:wells-fargo-one-key-250-1000-90",
      "bonus:hsbc-premier-50000-4000-90",
      "bonus:fnbo-amtrak-preferred-25000-1500-90",
      "bonus:target-circle-50-50-60",
    ]) {
      expect(ids.has(id)).toBe(false);
    }
  });
});
