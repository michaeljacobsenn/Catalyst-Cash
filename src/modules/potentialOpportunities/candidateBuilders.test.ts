import { describe, expect, it } from "vitest";

import { cleanDisplayLabel } from "./candidateBuilders.js";
import { buildDecisionRank, buildWelcomeBonusDecisionValue, decisionRankScore } from "./candidateBuilderUtils.js";

describe("potential opportunity display labels", () => {
  it.each([
    ["ebay", "eBay"],
    ["IPHONE", "iPhone"],
    ["mcdonald's", "McDonald's"],
    ["1-800-FLOWERS", "1-800-Flowers"],
    ["at&t", "AT&T"],
    ["DOORDASH", "DoorDash"],
    ["walmart+", "Walmart+"],
    ["aadvantage", "AAdvantage"],
    ["VIAGOGO", "Viagogo"],
    ["travel card", "Travel Card"],
    ["O'BRIEN-CARD", "O'Brien-Card"],
    ["ÉCLAIR CLUB", "Éclair Club"],
    ["vIcToR jAcObSeN", "Victor Jacobsen"],
    ["pAyPaL", "PayPal"],
    ["HBO max", "HBO Max"],
    ["USAA VISA", "USAA Visa"],
    ["UBER rewards", "Uber Rewards"],
    ["AT&T unlimited", "AT&T Unlimited"],
    ["YOUTUBE TV premium", "YouTube TV Premium"],
    ["PNC CASH REWARDS", "PNC Cash Rewards"],
    ["BMW CARD", "BMW Card"],
    ["UPS BUSINESS", "UPS Business"],
    ["NFCU VISA", "NFCU Visa"],
    ["T-MOBILE MONEY", "T-Mobile Money"],
  ])("normalizes unverified %s without producing sentence-case headlines", (input, expected) => {
    expect(cleanDisplayLabel(input, "Tracked Item")).toBe(expected);
  });

  it.each(["eBay", "HBO Max", "iCloud+", "USAA Visa", "YouTube TV", "DoorDash", "McDonald's", "AAdvantage", "PayPal"])(
    "preserves intentional mixed-case brand %s byte-for-byte",
    (input) => {
      expect(cleanDisplayLabel(input, "Tracked Item")).toBe(input);
    }
  );
});

describe("potential opportunity decision scoring", () => {
  it("uses probability-adjusted incremental welcome-bonus value instead of gross marketing value", () => {
    const value = buildWelcomeBonusDecisionValue({
      rewardValueCents: 75_000,
      remainingSpendCents: 400_000,
      dataStatus: "live",
      status: "on-track",
      remainingPlannedSpendCents: 400_000,
      spendGuidanceAllowed: true,
    });

    expect(value).toMatchObject({
      grossRewardCents: 75_000,
      baselineRewardCostCents: 8_000,
      incrementalRewardCents: 67_000,
    });
    expect(value.completionProbability).toBeCloseTo(0.81, 4);
    expect(value.expectedValueCents).toBe(54_270);
    expect(value.expectedValueCents).toBeLessThan(value.grossRewardCents);
  });

  it("compares twelve-month economic value while explicitly accounting for confidence, urgency, effort, and reversibility", () => {
    const baseline = decisionRankScore({
      valueCents: 10_000,
      confidence: 0.7,
      urgency: 0.5,
      freshness: 0.8,
      effort: 0.5,
      reversibility: 0.7,
    });
    expect(decisionRankScore({
      valueCents: 20_000,
      confidence: 0.7,
      urgency: 0.5,
      freshness: 0.8,
      effort: 0.5,
      reversibility: 0.7,
    })).toBeGreaterThan(baseline);
    expect(decisionRankScore({
      valueCents: 10_000,
      confidence: 0.9,
      urgency: 0.8,
      freshness: 1,
      effort: 0.2,
      reversibility: 1,
    })).toBeGreaterThan(baseline);
    expect(decisionRankScore({
      valueCents: 10_000,
      confidence: 0.4,
      urgency: 0.2,
      freshness: 0.3,
      effort: 0.9,
      reversibility: 0.2,
    })).toBeLessThan(baseline);
  });

  it("retains the economic horizon and basis used to explain a rank", () => {
    expect(buildDecisionRank({
      valueCents: 12_345,
      horizonDays: 365,
      basis: "gross_pre_tax_annual",
      confidence: 0.8,
      controllability: 0.6,
      urgency: 0.3,
      freshness: 1,
      effort: 0.7,
      reversibility: 0.8,
    })).toMatchObject({
      rankScore: expect.any(Number),
      rankFactors: {
        expectedValueCents: 12_345,
        horizonDays: 365,
        basis: "gross_pre_tax_annual",
        controllability: 0.6,
      },
    });
  });
});
