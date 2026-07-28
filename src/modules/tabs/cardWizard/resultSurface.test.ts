import { describe, expect, it } from "vitest";

import { buildContextSlot, buildHeroSupport, type BestCardResultCard } from "./resultSurface";

describe("Best Card result formatting", () => {
  it("shows the issuer tier attribution supplied by reward resolution", () => {
    const winner = {
      currency: "CASH",
      currentMultiplier: 5.25,
      rateAttribution: "5.25% with Platinum Honors",
    } as BestCardResultCard;
    expect(buildHeroSupport(winner, "dining")).toBe("5.25% with Platinum Honors");
  });

  it("labels an annual cap with an unambiguous short period", () => {
    const slot = buildContextSlot({
      cap: 500_000,
      capPeriod: "year",
      rotating: null,
      usedCap: 499_900,
    } as BestCardResultCard);

    expect(slot).toMatchObject({
      label: "Cap status",
      value: "$500,000/yr category cap",
      detail: "Tracked $499,900 used.",
    });
  });

  it("shows a zero cap as exhausted instead of uncapped", () => {
    const slot = buildContextSlot({
      cap: 0,
      capPeriod: "year",
      rotating: null,
      usedCap: 0,
      isCappedOut: true,
    } as BestCardResultCard);

    expect(slot).toMatchObject({
      label: "Cap status",
      value: "$0/yr category cap",
      detail: "Cap exhausted.",
    });
  });
});
