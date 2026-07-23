import { describe, expect, it } from "vitest";

import {
  getCardMultiplier,
  getHomeRewardRuleEvidence,
  injectOTACatalog,
} from "./rewardsCatalog.js";

describe("Home reward rule evidence", () => {
  it("fails closed for unsourced, stale, and unvalued catalog rows", () => {
    expect(getHomeRewardRuleEvidence("Regions Prestige Visa Signature", new Date("2026-07-22T12:00:00Z"))).toMatchObject({
      eligible: true,
      cardKey: "Regions Prestige Visa Signature",
    });
    expect(getHomeRewardRuleEvidence("Chase Freedom Unlimited", new Date("2026-07-22T12:00:00Z"))).toMatchObject({
      eligible: false,
      reason: "reward_rule_unverified",
    });
    expect(getHomeRewardRuleEvidence("Regions Prestige Visa Signature", new Date("2026-10-01T12:00:00Z"))).toMatchObject({
      eligible: false,
      reason: "reward_rule_unverified",
    });
    expect(getHomeRewardRuleEvidence("Chase Sapphire Preferred", new Date("2026-07-22T12:00:00Z"))).toMatchObject({
      eligible: false,
      reason: "valuation_unverified",
    });

    injectOTACatalog({
      "Synthetic Unvalued Evidence Card": {
        currency: "SYNTHETIC_POINTS",
        "catch-all": 2,
        source: "https://issuer.example/rewards",
        lastReviewed: "2026-07-22",
      },
    });
    expect(getHomeRewardRuleEvidence("Synthetic Unvalued Evidence Card", new Date("2026-07-22T12:00:00Z"))).toMatchObject({
      eligible: false,
      reason: "valuation_unverified",
    });
  });

  it("marks zero-value manual rate overrides as overrides instead of trusted catalog math", () => {
    expect(getCardMultiplier("Regions Prestige Visa Signature", "dining", {}, {
      card: {
        id: "regions",
        name: "Regions Prestige Visa Signature",
        rewardRateOverrides: { dining: 0 },
      },
    })).toMatchObject({
      multiplier: 0,
      effectiveYield: 0,
      rateOverrideApplied: true,
    });
  });
});
