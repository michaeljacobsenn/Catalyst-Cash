import { describe, expect, it } from "vitest";

import {
  getRewardRateOverride,
  hasRewardRateOverrides,
  sanitizeRewardRateOverrides,
} from "./rewardRateOverrides";

describe("reward rate overrides", () => {
  it("normalizes aliases and clamps local earn rates", () => {
    expect(sanitizeRewardRateOverrides({ Online: "7.257x", Dining: 999, gas: -4, unknown: 5 })).toEqual({
      online_shopping: 7.26,
      dining: 20,
      gas: 0,
    });
  });

  it("falls back to the catch-all rate when a category override is absent", () => {
    const card = { rewardRateOverrides: { "catch-all": 2.25 } };

    expect(getRewardRateOverride(card, "dining")).toBe(2.25);
    expect(hasRewardRateOverrides(card.rewardRateOverrides)).toBe(true);
  });
});
