import { describe, expect, it } from "vitest";
import { INSTITUTIONS, ISSUER_COLORS } from "./constants.js";
import { getCardFallbackMonogram, getRewardCardSurfaceTheme, resolveIssuerPalette } from "./RewardCardVisual.js";

describe("resolveIssuerPalette", () => {
  it("covers every supported institution shown by the app", () => {
    for (const institution of INSTITUTIONS.filter((name) => name !== "Other")) {
      expect(resolveIssuerPalette(institution), institution).not.toBeNull();
    }
  });

  it("uses supported banking and investment brand colors across common aliases", () => {
    expect(resolveIssuerPalette("Fidelity Investments")?.accent).toBe(ISSUER_COLORS.Fidelity.accent);
    expect(resolveIssuerPalette("Charles Schwab Bank")?.accent).toBe(ISSUER_COLORS["Charles Schwab"].accent);
    expect(resolveIssuerPalette("Merrill Edge")?.accent).toBe(ISSUER_COLORS["Merrill Lynch"].accent);
    expect(resolveIssuerPalette("Capital One 360")?.accent).toBe(ISSUER_COLORS["Capital One"].accent);
  });

  it("leaves unknown institutions available for the Catalyst fallback", () => {
    expect(resolveIssuerPalette("Neighborhood Community Bank")).toBeNull();
  });
});

describe("getRewardCardSurfaceTheme", () => {
  it("differentiates Chase product families", () => {
    const sapphire = getRewardCardSurfaceTheme({ institution: "Chase", name: "Chase Sapphire Reserve" });
    const freedom = getRewardCardSurfaceTheme({ institution: "Chase", name: "Chase Freedom Unlimited" });
    const amazon = getRewardCardSurfaceTheme({ institution: "Chase", name: "Amazon Visa" });

    expect(sapphire.gradient).toContain("#07111F");
    expect(freedom.gradient).toContain("#1F6FCA");
    expect(amazon.gradient).toContain("#EEF7FF");
    expect(new Set([sapphire.gradient, freedom.gradient, amazon.gradient]).size).toBe(3);
  });

  it("differentiates American Express product families", () => {
    const gold = getRewardCardSurfaceTheme({ institution: "American Express", name: "American Express Gold Credit Card" });
    const blueCash = getRewardCardSurfaceTheme({ institution: "American Express", name: "Blue Cash Everyday Card" });
    const delta = getRewardCardSurfaceTheme({ institution: "American Express", name: "Delta SkyMiles Gold American Express Card" });
    const bonvoy = getRewardCardSurfaceTheme({ institution: "American Express", name: "Marriott Bonvoy Brilliant American Express Card" });

    expect(gold.gradient).toContain("#B17A22");
    expect(blueCash.gradient).toContain("#7EC7F3");
    expect(delta.gradient).toContain("#B31B34");
    expect(bonvoy.gradient).toContain("#75513D");
    expect(new Set([gold.gradient, blueCash.gradient, delta.gradient, bonvoy.gradient]).size).toBe(4);
  });

  it("keeps Capital One Quicksilver distinct from Venture and Savor", () => {
    const quicksilver = getRewardCardSurfaceTheme({ institution: "Capital One", name: "Quicksilver Cash Rewards" });
    const venture = getRewardCardSurfaceTheme({ institution: "Capital One", name: "Venture Rewards" });
    const savor = getRewardCardSurfaceTheme({ institution: "Capital One", name: "Savor Cash Rewards" });

    expect(quicksilver.gradient).toContain("#EEF3F8");
    expect(venture.gradient).toContain("#8C2334");
    expect(savor.gradient).toBe(venture.gradient);
    expect(quicksilver.gradient).not.toBe(venture.gradient);
  });

  it("uses merchant-family colors for synthetic co-brand faces across issuers", () => {
    const costco = getRewardCardSurfaceTheme({ institution: "Citi", name: "Costco Anywhere Visa Card by Citi" });
    const target = getRewardCardSurfaceTheme({ institution: "TD Bank", name: "Target Circle Credit Card" });
    const lowes = getRewardCardSurfaceTheme({ institution: "American Express", name: "Lowe's Business Credit Card" });
    const wayfair = getRewardCardSurfaceTheme({ institution: "Citi", name: "Wayfair's Credit Cards" });

    expect(costco.gradient).toContain("#005DAA");
    expect(target.gradient).toContain("#CC001F");
    expect(lowes.gradient).toContain("#004990");
    expect(wayfair.gradient).toContain("#7B2CBF");
    expect(new Set([costco.gradient, target.gradient, lowes.gradient, wayfair.gradient]).size).toBe(4);
  });

  it("extends merchant-family fallback colors to newly supported co-brands", () => {
    const krogerBanner = getRewardCardSurfaceTheme({ institution: "U.S. Bank", name: "Pick 'n Save Rewards World Elite Mastercard" });
    expect(krogerBanner.accent).toBe("#5AB7E8");
  });

  it("keeps issuer colors for synthetic faces without a recognized co-brand", () => {
    const citi = getRewardCardSurfaceTheme({ institution: "Citi", name: "Citi Simplicity Card" });
    expect(citi.accent).toBe(ISSUER_COLORS.Citi.accent);
  });
});

describe("getCardFallbackMonogram", () => {
  it("uses meaningful product words before generic payment terms", () => {
    expect(getCardFallbackMonogram({ institution: "Citi", name: "Costco Anywhere Visa Card by Citi" })).toBe("CA");
    expect(getCardFallbackMonogram({ institution: "TD Bank", name: "Target Circle Credit Card" })).toBe("TC");
  });

  it("falls back to the issuer when the product name is absent", () => {
    expect(getCardFallbackMonogram({ institution: "PNC Bank", name: "" })).toBe("PB");
  });
});
