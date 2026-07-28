import { describe, it, expect } from "vitest";
import { buildCardEarnProfile as buildVerifiedCardEarnProfile } from "./cardEarnProfile.js";

import type { Card } from "../types/index.js";

const card = (overrides: Partial<Card>): Card =>
  ({ id: "card_1", institution: "Chase", name: "Chase Sapphire Preferred", ...overrides }) as Card;

function buildCardEarnProfile(
  input: Card | null,
  customValuations: Record<string, number | undefined> = {},
  referenceDate: Date = new Date()
) {
  return buildVerifiedCardEarnProfile(input, customValuations, referenceDate, {
    evidenceMode: "manual-preview",
  });
}

describe("buildCardEarnProfile", () => {
  it("fails automatic AI earn profiles closed until exact record receipts are integrated", () => {
    expect(buildVerifiedCardEarnProfile(
      card({ name: "Alliant Cashback Visa Signature Credit Card" }),
      {},
      new Date("2026-07-27T12:00:00.000Z")
    )).toBeNull();
    expect(buildVerifiedCardEarnProfile(
      card({ name: "Chase Sapphire Preferred" }),
      {},
      new Date("2026-07-27T12:00:00.000Z")
    )).toBeNull();
  });

  it("summarizes a catalog card's baseline and bonus categories", () => {
    const profile = buildCardEarnProfile(card({ name: "Chase Sapphire Preferred" }));

    expect(profile?.catalogMatched).toBe(true);
    expect(profile?.catalogKey).toBe("Chase Sapphire Preferred");
    expect(profile?.catchAllMultiplier).toBe(1);
    expect(profile?.currency).toBe("CHASE_UR");

    // Only categories that beat the card's own baseline are kept, best first.
    const categories = profile?.bonusRates.map((rate) => rate.category) ?? [];
    expect(categories).toContain("dining");
    expect(categories).toContain("travel");
    expect(categories).not.toContain("catch-all");
    const yields = profile?.bonusRates.map((rate) => rate.effectiveYield) ?? [];
    expect([...yields]).toEqual([...yields].sort((a, b) => b - a));
  });

  it("does not report a bonus category that only matches the baseline rate", () => {
    // Freedom Unlimited earns 1.5x on everything, so 1.5x categories are not bonuses.
    const profile = buildCardEarnProfile(card({ name: "Chase Freedom Unlimited" }));

    expect(profile?.catchAllMultiplier).toBe(1.5);
    for (const rate of profile?.bonusRates ?? []) {
      expect(rate.multiplier).toBeGreaterThan(1.5);
    }
  });

  it("flags an unmatched card so estimated rates are not read as catalog facts", () => {
    const profile = buildCardEarnProfile(card({ name: "My Local Credit Union Visa", institution: "Sunrise CU" }));

    expect(profile?.catalogMatched).toBe(false);
    expect(profile?.catalogKey).toBeNull();
  });

  it("respects the user's stored rate overrides", () => {
    const profile = buildCardEarnProfile(
      card({ name: "Chase Sapphire Preferred", rewardRateOverrides: { dining: 6 } })
    );

    const dining = profile?.bonusRates.find((rate) => rate.category === "dining");
    expect(dining?.multiplier).toBe(6);
  });

  it("returns null for a card with no name", () => {
    expect(buildCardEarnProfile(card({ name: "" }))).toBeNull();
    expect(buildCardEarnProfile(null)).toBeNull();
  });
});
