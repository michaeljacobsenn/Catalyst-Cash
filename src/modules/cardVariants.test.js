import { describe, expect, it } from "vitest";

import { DEFAULT_CATALOG, getIssuerCards } from "./issuerCards.js";
import { fuzzyMatchCardName } from "./plaid/matching.js";
import { getCardCatalogDefaults, getCardMultiplier, getResolvedCatalogCard, resolveCatalogCardKey } from "./rewardsCatalog.js";

describe("reward card variants", () => {
  it("inherits Platinum earning rules while preserving variant valuation and fee overrides", () => {
    const schwabFlight = getCardMultiplier("Charles Schwab Platinum Card", "travel", {}, { merchantName: "Delta Air Lines" });
    expect(schwabFlight).toMatchObject({ multiplier: 5, cpp: 1.1, effectiveYield: 5.5 });
    expect(getResolvedCatalogCard("Charles Schwab Platinum Card")?.rules).toMatchObject({
      annualFee: 895,
      pointValuation: 1.1,
      variantOf: "The Platinum Card from American Express",
    });
    expect(getCardCatalogDefaults("Charles Schwab Platinum Card")).toEqual({
      annualFee: null,
      pointValuation: null,
      variantOf: "The Platinum Card from American Express",
    });

    const morganStanleyFlight = getCardMultiplier("Morgan Stanley Platinum Card", "travel", {}, { merchantName: "Delta Air Lines" });
    expect(morganStanleyFlight).toMatchObject({ multiplier: 5, cpp: 1, effectiveYield: 5 });
    expect(getResolvedCatalogCard("Morgan Stanley Platinum Card")?.rules.annualFee).toBe(895);
    expect(getCardCatalogDefaults("Morgan Stanley Platinum Card").annualFee).toBeNull();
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
    expect(getResolvedCatalogCard("Ritz Carlton Credit Card")?.rules.annualFee).toBe(450);
    expect(getCardCatalogDefaults("Ritz Carlton Credit Card").annualFee).toBeNull();
  });

  it("resolves exact names and aliases to the variant rather than the parent", () => {
    expect(resolveCatalogCardKey("Charles Schwab Platinum Card")).toBe("American Express Platinum Card for Schwab");
    expect(resolveCatalogCardKey("Morgan Stanley Platinum Card")).toBe("Morgan Stanley Platinum Card from American Express");
    expect(resolveCatalogCardKey("Ritz-Carlton Rewards Credit Card")).toBe("The Ritz-Carlton Credit Card");
    expect(getResolvedCatalogCard("Charles Schwab Platinum Card")?.rules.variantOf).toBe("The Platinum Card from American Express");
  });

  it("resolves unambiguous shorthand without guessing between distinct products", () => {
    // "Amex" never matched "American Express", and most of these are under the
    // 8-character floor the partial matcher needs, so they fell through to a 1x
    // heuristic that badly understated the card.
    expect(resolveCatalogCardKey("Amex Gold", { institution: "American Express" })).toBe("American Express Gold Credit Card");
    expect(resolveCatalogCardKey("Amex Platinum", { institution: "American Express" })).toBe("The Platinum Card from American Express");
    expect(resolveCatalogCardKey("Amex Green", { institution: "American Express" })).toBe("American Express Green Card");
    expect(resolveCatalogCardKey("Amex Blue Cash Preferred", { institution: "American Express" })).toBe("American Express Blue Cash Preferred Card");

    // Capital One catalog keys omit the issuer prefix.
    expect(resolveCatalogCardKey("Capital One Venture", { institution: "Capital One" })).toBe("Venture Rewards");
    // Generic "Savor" can mean today's no-fee 3% product or a grandfathered 4%
    // product. Resolving it to the legacy catalog row would silently attach the
    // wrong fee and earn rates.
    expect(resolveCatalogCardKey("Capital One Savor", { institution: "Capital One" })).toBeNull();
    expect(resolveCatalogCardKey("Citi Premier", { institution: "Citi" })).toBe("Citi Strata Premier Card");
  });

  it("keeps business and X/One variants distinct from their base products", () => {
    // The whole risk of aliasing shorthand is collapsing a variant into its base
    // and attaching the wrong fee and earn rates.
    expect(resolveCatalogCardKey("Amex Business Gold", { institution: "American Express" })).toBe("American Express Business Gold Card");
    expect(resolveCatalogCardKey("Amex Business Platinum", { institution: "American Express" })).toBe("The Business Platinum Card from American Express");
    expect(resolveCatalogCardKey("Capital One Venture X", { institution: "Capital One" })).toBe("Venture X Rewards");
    expect(resolveCatalogCardKey("Capital One VentureOne", { institution: "Capital One" })).toBe("VentureOne Rewards");
    expect(resolveCatalogCardKey("Capital One SavorOne", { institution: "Capital One" })).toBe("SavorOne Cash Rewards");
    expect(resolveCatalogCardKey("Capital One QuicksilverOne", { institution: "Capital One" })).toBe("QuicksilverOne Cash Rewards");
  });

  it("models Amex Gold at its real category rate instead of the unknown-card floor", () => {
    // The user-visible payoff: 4x dining rather than a 1x fallback.
    expect(getCardMultiplier("Amex Gold", "dining").multiplier).toBe(4);
    expect(getCardMultiplier("Amex Gold", "groceries").multiplier).toBe(4);
    expect(getResolvedCatalogCard("Amex Gold")?.rules.annualFee).toBeGreaterThan(0);
    expect(getCardCatalogDefaults("Amex Gold").annualFee).toBeNull();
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
