import { describe, expect, it } from "vitest";

import { buildHeroSupport, type BestCardResultCard } from "./resultSurface";

describe("Best Card result formatting", () => {
  it("shows the issuer tier attribution supplied by reward resolution", () => {
    const winner = {
      currency: "CASH",
      currentMultiplier: 5.25,
      rateAttribution: "5.25% with Platinum Honors",
    } as BestCardResultCard;
    expect(buildHeroSupport(winner, "dining")).toBe("5.25% with Platinum Honors");
  });
});
