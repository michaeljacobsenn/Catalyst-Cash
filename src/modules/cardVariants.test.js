import { describe, expect, it } from "vitest";

import { DEFAULT_CATALOG, getIssuerCards } from "./issuerCards.js";
import { fuzzyMatchCardName } from "./plaid/matching.js";
import { getCardCatalogDefaults, getCardMultiplier, getResolvedCatalogCard, resolveCatalogCardKey } from "./rewardsCatalog.js";

describe("reward card variants", () => {
  it("inherits Platinum earning rules while preserving variant valuation and fee overrides", () => {
    const schwabFlight = getCardMultiplier("Charles Schwab Platinum Card", "travel", {}, { merchantName: "Delta Air Lines" });
    expect(schwabFlight).toMatchObject({ multiplier: 5, cpp: 1.1, effectiveYield: 5.5 });
    expect(getCardCatalogDefaults("Charles Schwab Platinum Card")).toEqual({
      annualFee: 895,
      pointValuation: 1.1,
      variantOf: "The Platinum Card from American Express",
    });

    const morganStanleyFlight = getCardMultiplier("Morgan Stanley Platinum Card", "travel", {}, { merchantName: "Delta Air Lines" });
    expect(morganStanleyFlight).toMatchObject({ multiplier: 5, cpp: 1, effectiveYield: 5 });
    expect(getCardCatalogDefaults("Morgan Stanley Platinum Card").annualFee).toBe(895);
  });

  it("keeps an explicit user valuation above the inherited variant default", () => {
    expect(getCardMultiplier("Schwab Platinum Card", "travel", { AMEX_MR: 2 }, { merchantName: "Delta Air Lines" })).toMatchObject({
      multiplier: 5,
      cpp: 2,
      effectiveYield: 10,
    });
  });

  it("inherits the grandfathered Ritz earning structure from its Chase family parent", () => {
    expect(getCardMultiplier("Ritz Carlton Credit Card", "travel", {}, { merchantName: "The Ritz-Carlton" }).multiplier).toBe(6);
    expect(getCardMultiplier("Ritz Carlton Credit Card", "travel", {}, { merchantName: "Delta Air Lines" }).multiplier).toBe(3);
    expect(getCardMultiplier("Ritz Carlton Credit Card", "travel", {}, { merchantIdentity: { merchantType: "rental_car" } }).multiplier).toBe(3);
    expect(getCardMultiplier("Ritz Carlton Credit Card", "dining").multiplier).toBe(3);
    expect(getCardMultiplier("Ritz Carlton Credit Card", "groceries").multiplier).toBe(2);
    expect(getCardCatalogDefaults("Ritz Carlton Credit Card").annualFee).toBe(450);
  });

  it("resolves exact names and aliases to the variant rather than the parent", () => {
    expect(resolveCatalogCardKey("Charles Schwab Platinum Card")).toBe("American Express Platinum Card for Schwab");
    expect(resolveCatalogCardKey("Morgan Stanley Platinum Card")).toBe("Morgan Stanley Platinum Card from American Express");
    expect(resolveCatalogCardKey("Ritz-Carlton Rewards Credit Card")).toBe("The Ritz-Carlton Credit Card");
    expect(getResolvedCatalogCard("Charles Schwab Platinum Card")?.rules.variantOf).toBe("The Platinum Card from American Express");
  });

  it("exposes all three variants to manual setup and Plaid matching", () => {
    const amexNames = getIssuerCards("American Express", DEFAULT_CATALOG).map((card) => card.name);
    const chaseNames = getIssuerCards("Chase", DEFAULT_CATALOG).map((card) => card.name);
    expect(amexNames).toEqual(expect.arrayContaining([
      "American Express Platinum Card for Schwab",
      "Morgan Stanley Platinum Card from American Express",
    ]));
    expect(chaseNames).toContain("The Ritz-Carlton Credit Card");
    expect(fuzzyMatchCardName("Charles Schwab Platinum Card", amexNames)).toBe("American Express Platinum Card for Schwab");
    expect(fuzzyMatchCardName("Ritz-Carlton Rewards Credit Card", chaseNames)).toBe("The Ritz-Carlton Credit Card");
  });
});
