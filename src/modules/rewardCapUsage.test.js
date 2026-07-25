import { describe, expect, it } from "vitest";

import { calculateCappedRewardYield } from "./rewardCapUsage.js";

const platinum = {
  cap: 500_000,
  multiplier: 5,
  baseMultiplier: 1,
  cpp: 1.5,
};

describe("calculateCappedRewardYield", () => {
  it.each([
    ["below", 499_800, 100, 7.5, 5, false],
    ["exact", 499_900, 100, 7.5, 5, false],
    ["straddle", 499_900, 200, 4.5, 3, false],
    ["exhausted", 500_000, 100, 1.5, 1, true],
    ["above", 500_100, 100, 1.5, 1, true],
  ])("%s the annual cap", (_label, used, spend, effectiveYield, currentMultiplier, isCappedOut) => {
    expect(calculateCappedRewardYield({ ...platinum, used, spend })).toMatchObject({
      effectiveYield,
      currentMultiplier,
      isCappedOut,
    });
  });

  it("leaves uncapped rates unchanged", () => {
    expect(calculateCappedRewardYield({
      cap: null,
      used: 999_999,
      spend: 200,
      multiplier: 5,
      baseMultiplier: 1,
      cpp: 1.5,
    })).toMatchObject({
      effectiveYield: 7.5,
      currentMultiplier: 5,
      isCappedOut: false,
      availableCap: null,
    });
  });
});
