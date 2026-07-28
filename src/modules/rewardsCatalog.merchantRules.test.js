import { afterEach, describe, expect, it } from "vitest";

import { REWARDS_CATALOG, getCardMultiplier, getRewardCategoryPreferenceConfig, rankOptimalCardsForManualPreview, resolveCatalogCardKey } from "./rewardsCatalog.js";
import { setActiveIssuerBoosts } from "./issuerBoosts.js";

const storage = new Map();

globalThis.localStorage = {
  getItem(key) {
    return storage.has(key) ? storage.get(key) : null;
  },
  setItem(key, value) {
    storage.set(key, String(value));
  },
  removeItem(key) {
    storage.delete(key);
  },
};

afterEach(() => {
  setActiveIssuerBoosts({});
  delete REWARDS_CATALOG["Synthetic Zero Rewards Card"];
  delete REWARDS_CATALOG["Synthetic Rotating Test Card"];
  storage.clear();
});

describe("rewardsCatalog merchant-aware bonuses", () => {
  it("keeps DoorDash bonuses scoped to DoorDash merchants", () => {
    expect(getCardMultiplier("DoorDash Rewards Mastercard", "dining").multiplier).toBe(3);
    expect(
      getCardMultiplier("DoorDash Rewards Mastercard", "dining", {}, { merchantName: "DoorDash" }).multiplier
    ).toBe(4);
  });

  it("does not resolve issuer-qualified products to unrelated generic card names", () => {
    expect(resolveCatalogCardKey("Apple FCU Platinum")).toBe("Apple FCU Platinum");
    expect(resolveCatalogCardKey("DCU Visa Platinum Rewards Credit Card")).toBeNull();
    expect(resolveCatalogCardKey("Golden 1 Platinum Rewards")).toBeNull();
    expect(resolveCatalogCardKey("AARP Travel Rewards Mastercard")).toBeNull();
    expect(resolveCatalogCardKey("Chase Sapphire")).toBeNull();
  });

  it("keeps converted Rewards+ portfolios on the current Citi Strata rules", () => {
    expect(resolveCatalogCardKey("Citi Rewards+ Card")).toBe("Citi Strata Card");
    expect(getCardMultiplier("Citi Rewards+ Card", "groceries").multiplier).toBe(3);
    expect(getCardMultiplier("Citi Rewards+ Card", "dining").multiplier).toBe(2);
  });

  it("keeps Kroger-family legacy keys consistent with the restamped banner rules", () => {
    expect(getCardMultiplier("Kroger Rewards World Elite Mastercard", "groceries").multiplier).toBe(1);
    expect(getCardMultiplier("Kroger Rewards World Elite Mastercard", "groceries", {}, { merchantName: "Kroger" }).multiplier).toBe(2);
    expect(getCardMultiplier("Ralphs Rewards World Elite Mastercard", "groceries", {}, { merchantName: "Ralphs" }).multiplier).toBe(2);
  });

  it("lets local earn-rate overrides beat catalog multipliers", () => {
    const result = getCardMultiplier("Chase Freedom Unlimited", "dining", {}, {
      card: { id: "cfu", name: "Chase Freedom Unlimited", rewardRateOverrides: { dining: 4.5 } },
    });

    expect(result.multiplier).toBe(4.5);
    expect(result.effectiveYield).toBe(6.75);
  });

  it("keeps catalog rates unchanged when no local override is set", () => {
    const baseline = getCardMultiplier("Chase Freedom Unlimited", "dining");
    const withCard = getCardMultiplier("Chase Freedom Unlimited", "dining", {}, {
      card: { id: "cfu", name: "Chase Freedom Unlimited" },
    });

    expect(withCard.multiplier).toBe(baseline.multiplier);
    expect(withCard.effectiveYield).toBe(baseline.effectiveYield);
  });

  it("preserves an explicit zero catch-all multiplier", () => {
    const normalCardBefore = getCardMultiplier("Chase Freedom Unlimited", "dining");

    REWARDS_CATALOG["Synthetic Zero Rewards Card"] = { currency: "CASH", "catch-all": 0 };

    expect(getCardMultiplier("Synthetic Zero Rewards Card", "dining")).toMatchObject({
      multiplier: 0,
      effectiveYield: 0,
    });
    expect(getCardMultiplier("Chase Freedom Unlimited", "dining")).toEqual(normalCardBefore);
  });

  it("clamps absurd local earn-rate overrides before ranking", () => {
    const ranked = rankOptimalCardsForManualPreview(
      [
        { id: "cfu", name: "Chase Freedom Unlimited", rewardRateOverrides: { dining: 999 } },
        { id: "flat", name: "Citi Double Cash Credit Card" },
      ],
      "dining",
      {},
      { spendAmount: 100 }
    );

    expect(ranked?.[0]).toMatchObject({ id: "cfu", multiplier: 20 });
  });

  it("does not overstate Marriott hotel cards on generic travel", () => {
    expect(getCardMultiplier("Marriott Bonvoy Boundless", "travel").multiplier).toBe(2);
    expect(
      getCardMultiplier("Marriott Bonvoy Boundless", "travel", {}, { merchantName: "Courtyard by Marriott" }).multiplier
    ).toBe(6);
  });

  it("keeps airline co-brand brand rates off generic travel purchases", () => {
    expect(getCardMultiplier("JetBlue Plus Card", "travel", {}, { merchantName: "CitySightseeing D.C." }).multiplier).toBe(1);
    expect(getCardMultiplier("JetBlue Plus Card", "travel", {}, { merchantName: "JetBlue Airways" }).multiplier).toBe(6);
    expect(getCardMultiplier("Citi / AAdvantage Platinum Select World Elite Mastercard", "travel", {}, { merchantName: "Hotel Zetta" }).multiplier).toBe(1);
    expect(getCardMultiplier("Citi / AAdvantage Platinum Select World Elite Mastercard", "travel", {}, { merchantName: "American Airlines" }).multiplier).toBe(2);
  });

  it("keeps hotel co-brand brand rates off unrelated hotels", () => {
    expect(getCardMultiplier("IHG One Rewards Traveler", "travel", {}, { merchantName: "Hotel Zetta" }).multiplier).toBe(2);
    expect(getCardMultiplier("IHG One Rewards Traveler", "travel", {}, { merchantName: "Holiday Inn Express" }).multiplier).toBe(5);
    expect(getCardMultiplier("Wyndham Rewards Earner Business Card", "travel", {}, { merchantName: "Hotel Zetta" }).multiplier).toBe(1);
    expect(getCardMultiplier("Wyndham Rewards Earner Business Card", "travel", {}, { merchantName: "Wyndham Garden" }).multiplier).toBe(8);
  });

  it("limits United travel bonuses to United flights and direct hotels", () => {
    expect(getCardMultiplier("United Explorer", "travel").multiplier).toBe(1);
    expect(
      getCardMultiplier("United Explorer", "travel", {}, { merchantName: "United Airlines" }).multiplier
    ).toBe(2);
    expect(
      getCardMultiplier("United Explorer", "travel", {}, { merchantName: "Hilton Garden Inn" }).multiplier
    ).toBe(2);
    expect(
      getCardMultiplier("United Explorer", "travel", {}, { merchantName: "Expedia Hotel Booking" }).multiplier
    ).toBe(1);
  });

  it("does not overstate portal-only travel bonuses on generic travel", () => {
    expect(getCardMultiplier("Chase Freedom Unlimited", "travel").multiplier).toBe(1.5);
    expect(
      getCardMultiplier("Chase Freedom Unlimited", "travel", {}, { merchantName: "Chase Travel Portal", bookingChannel: "Chase Travel" }).multiplier
    ).toBe(5);

    expect(getCardMultiplier("The Platinum Card from American Express", "travel", {}, { merchantName: "Hilton Garden Inn" }).multiplier).toBe(1);
    expect(
      getCardMultiplier("The Platinum Card from American Express", "travel", {}, { merchantName: "Delta Air Lines" }).multiplier
    ).toBe(5);
  });

  it("keeps Graphite's 5% Amex Travel rate scoped to eligible flights and prepaid hotels", () => {
    const cardName = "American Express Graphite Business Cash Unlimited Card";

    expect(getCardMultiplier(cardName, "travel").multiplier).toBe(2);
    expect(getCardMultiplier(cardName, "travel", {}, { merchantName: "Delta Air Lines" }).multiplier).toBe(2);
    expect(getCardMultiplier(cardName, "travel", {}, { merchantName: "Amex Travel", merchantMcc: 4511 }).multiplier).toBe(5);
    expect(getCardMultiplier(cardName, "travel", {}, { merchantName: "Amex Travel", merchantMcc: 7011 }).multiplier).toBe(5);
    expect(getCardMultiplier(cardName, "travel", {}, { merchantName: "Amex Travel", merchantMcc: 7512 }).multiplier).toBe(2);
  });

  it("scopes Royal ONE cruise bonuses to the three eligible Royal Caribbean Group brands", () => {
    const one = "Royal ONE Visa Signature Credit Card";
    const plus = "Royal ONE Plus Visa Signature Credit Card";

    expect(getCardMultiplier(one, "groceries").multiplier).toBe(2);
    expect(getCardMultiplier(one, "travel", {}, { merchantName: "Royal Caribbean" }).multiplier).toBe(3);
    expect(getCardMultiplier(one, "travel", {}, { merchantName: "Celebrity Cruises" }).multiplier).toBe(3);
    expect(getCardMultiplier(one, "travel", {}, { merchantName: "Silversea Cruises" }).multiplier).toBe(3);
    expect(getCardMultiplier(one, "travel", {}, { merchantName: "Delta Air Lines" }).multiplier).toBe(1);

    expect(getCardMultiplier(plus, "travel", {}, { merchantName: "Royal Caribbean" }).multiplier).toBe(4);
    expect(getCardMultiplier(plus, "travel", {}, { merchantName: "Delta Air Lines" }).multiplier).toBe(2);
    expect(getCardMultiplier(plus, "travel", {}, { merchantName: "Hilton Garden Inn" }).multiplier).toBe(2);
    expect(getCardMultiplier(plus, "travel", {}, { merchantName: "Expedia Hotel Booking" }).multiplier).toBe(1);
    expect(getCardMultiplier(plus, "dining").effectiveYield).toBe(2);
  });

  it("returns cap periods for capped cards", () => {
    localStorage.setItem("ota_rotating_categories", JSON.stringify({ "Discover it Cash Back": ["dining"] }));
    localStorage.setItem("reward-card-preferences", JSON.stringify({
      "U.S. Bank Cash+ Visa Signature Card": { selectedCategories: ["streaming"] },
    }));
    expect(getCardMultiplier("American Express Blue Cash Preferred Card", "groceries").capPeriod).toBe("year");
    expect(getCardMultiplier("Citi Custom Cash Card", "dining").capPeriod).toBe("statement");
    // Pin Q2 so this cap-period contract is independent of the live rotating calendar.
    expect(getCardMultiplier("Discover it Cash Back", "dining", {}, {
      card: { name: "Discover it Cash Back", activeRotatingCategories: ["dining"] },
      referenceDate: new Date("2026-05-15T12:00:00Z"),
    }).capPeriod).toBe("quarter");
    expect(getCardMultiplier("U.S. Bank Cash+ Visa Signature Card", "streaming").capPeriod).toBe("quarter");
  });

  it("does not apply selected-category cards until the user category is selected", () => {
    expect(getCardMultiplier("Bank of America Customized Cash Rewards credit card", "gas").multiplier).toBe(1);
    expect(getCardMultiplier("U.S. Bank Cash+ Visa Signature Card", "streaming").multiplier).toBe(1);
    expect(getCardMultiplier("Max Cash Preferred Card", "utilities").multiplier).toBe(1);

    localStorage.setItem("reward-card-preferences", JSON.stringify({
      "Bank of America Customized Cash Rewards credit card": { selectedCategories: ["gas"] },
      "U.S. Bank Cash+ Visa Signature Card": { selectedCategories: ["streaming", "utilities"] },
      "Max Cash Preferred Card": { selectedCategories: ["utilities"] },
    }));

    expect(getCardMultiplier("Bank of America Customized Cash Rewards credit card", "gas").multiplier).toBe(3);
    expect(getCardMultiplier("U.S. Bank Cash+ Visa Signature Card", "streaming").multiplier).toBe(5);
    expect(getCardMultiplier("Max Cash Preferred Card", "utilities").multiplier).toBe(5);
    expect(getCardMultiplier("Merrill Customized Cash Rewards", "gas").multiplier).toBe(3);
    expect(getCardMultiplier("Customized Cash Rewards Visa Signature", "gas").multiplier).toBe(3);
    expect(getCardMultiplier("Unlimited Cash Rewards Visa Signature", "gas").multiplier).toBe(1.5);
  });

  it("applies Preferred Rewards to Merrill-linked Bank of America product names", () => {
    setActiveIssuerBoosts({
      bank_of_america: { program: "bofa_preferred_rewards", tier: "platinum_honors" },
    });

    const unlimited = getCardMultiplier("Unlimited Cash Rewards Visa Signature", "catch-all");
    expect(resolveCatalogCardKey("Unlimited Cash Rewards Visa Signature")).toBe("Bank of America Unlimited Cash Rewards credit card");
    expect(unlimited).toMatchObject({
      multiplier: 2.625,
      effectiveYield: 2.63,
      issuerBoostApplied: true,
      issuerBoostTier: "Platinum Honors",
      rateAttribution: "2.63% with Platinum Honors",
    });

    const customizedName = "Customized Cash Rewards Visa Signature";
    const customized = getCardMultiplier(customizedName, "gas", {}, {
      card: {
        id: "merrill-customized",
        institution: "Merrill",
        name: customizedName,
        selectedBonusCategories: ["gas"],
      },
    });
    expect(resolveCatalogCardKey(customizedName)).toBe("Bank of America Customized Cash Rewards credit card");
    expect(customized).toMatchObject({
      multiplier: 5.25,
      effectiveYield: 5.25,
      issuerBoostApplied: true,
      rateAttribution: "5.25% with Platinum Honors",
    });

    const ranked = rankOptimalCardsForManualPreview([
      { id: "merrill-unlimited", institution: "Merrill", name: "Unlimited Cash Rewards Visa Signature" },
      { id: "amex-gold", institution: "American Express", name: "American Express Gold Card" },
    ], "catch-all");
    expect(ranked?.[0]).toMatchObject({
      id: "merrill-unlimited",
      effectiveYield: 2.63,
      issuerBoostApplied: true,
    });

    const preferenceConfig = getRewardCategoryPreferenceConfig(customizedName);
    expect(preferenceConfig).toMatchObject({
      cardName: "Bank of America Customized Cash Rewards credit card",
      groups: [expect.objectContaining({ key: "selectedBonusCategories", maxSelections: 1 })],
    });
  });

  it("describes selectable reward categories only for applicable cards", () => {
    expect(getRewardCategoryPreferenceConfig("Venture Rewards")).toBeNull();

    const bofaConfig = getRewardCategoryPreferenceConfig("Bank of America Customized Cash Rewards credit card");
    expect(bofaConfig.groups).toHaveLength(1);
    expect(bofaConfig.groups[0].key).toBe("selectedBonusCategories");
    expect(bofaConfig.groups[0].maxSelections).toBe(1);
    expect(bofaConfig.groups[0].categories).toContain("gas");

    const cashPlusConfig = getRewardCategoryPreferenceConfig("U.S. Bank Cash+ Visa Signature Card");
    expect(cashPlusConfig.groups[0].maxSelections).toBe(2);
    expect(cashPlusConfig.groups[0].categories).toContain("utilities");

    const flexConfig = getRewardCategoryPreferenceConfig("Chase Freedom Flex");
    expect(flexConfig.groups[0].key).toBe("activeRotatingCategories");
  });
});
