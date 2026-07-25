import { describe, expect, it } from "vitest";

import { applyTrackedRewardCap } from "./capUsage.js";

describe("applyTrackedRewardCap", () => {
  const rewardInfo = {
    cap: 500_000,
    multiplier: 5,
    base: 1,
    cpp: 1.5,
  };

  it.each([
    [499_800, 100, 7.5, 5, false],
    [499_900, 100, 7.5, 5, false],
    [499_900, 200, 4.5, 3, false],
    [500_000, 100, 1.5, 1, true],
  ])("uses $%s before a $%s purchase", (used, spend, effectiveYield, currentMultiplier, isCappedOut) => {
    expect(applyTrackedRewardCap(rewardInfo, used, spend)).toMatchObject({
      effectiveYield,
      currentMultiplier,
      isCappedOut,
    });
  });
});
