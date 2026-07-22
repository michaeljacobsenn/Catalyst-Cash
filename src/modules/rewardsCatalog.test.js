import { afterEach, describe, expect, it } from "vitest";

import { REWARDS_CATALOG, VALUATIONS, getCardMultiplier, getOptimalCard, getRewardCategoryPreferenceConfig, getRewardsCatalogMetadata, injectOTACatalog, rankOptimalCards, resolveCatalogCardKey } from "./rewardsCatalog.js";
import { setActiveIssuerBoosts } from "./issuerBoosts.js";

afterEach(() => setActiveIssuerBoosts({}));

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

describe("rewardsCatalog valuation defaults", () => {
  it("keeps the approved conservative transferable-currency values", () => {
    expect(VALUATIONS).toMatchObject({
      CHASE_UR: 1.5,
      AMEX_MR: 1.5,
      CAPITAL_ONE: 1.45,
      CITI_TYP: 1.5,
    });
  });
});

describe("rewardsCatalog merchant-aware bonuses", () => {
  afterEach(() => {
    storage.clear();
  });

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

    injectOTACatalog({
      "Synthetic Zero Rewards Card": { currency: "CASH", "catch-all": 0 },
    });

    expect(getCardMultiplier("Synthetic Zero Rewards Card", "dining")).toMatchObject({
      multiplier: 0,
      effectiveYield: 0,
    });
    expect(getCardMultiplier("Chase Freedom Unlimited", "dining")).toEqual(normalCardBefore);
  });

  it("clamps absurd local earn-rate overrides before ranking", () => {
    const ranked = rankOptimalCards(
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
    expect(getCardMultiplier("Discover it Cash Back", "dining", {}, { referenceDate: new Date("2026-05-15T12:00:00Z") }).capPeriod).toBe("quarter");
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

    const ranked = rankOptimalCards([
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

  it("applies rotating categories only when the live quarter category is active", () => {
    // Pin to 2026-Q2 so this intersection test does not drift when live quarterly calendars roll over.
    const referenceDate = new Date("2026-05-15T12:00:00Z");
    const options = { referenceDate };

    expect(getCardMultiplier("Chase Freedom Flex", "groceries", {}, options).multiplier).toBe(1);
    expect(getCardMultiplier("Discover it Cash Back", "dining", {}, options).multiplier).toBe(1);

    localStorage.setItem("ota_rotating_categories", JSON.stringify({
      "Chase Freedom Flex": ["groceries"],
      "Discover it Cash Back": { categories: ["gas", "dining"], activated: true },
    }));

    expect(getCardMultiplier("Chase Freedom Flex", "groceries", {}, options).multiplier).toBe(5);
    expect(getCardMultiplier("Discover it Cash Back", "groceries", {}, options).multiplier).toBe(1);
    expect(getCardMultiplier("Discover it Cash Back", "gas", {}, options).multiplier).toBe(1);
    expect(getCardMultiplier("Discover it Cash Back", "dining", {}, options).multiplier).toBe(5);
  });

  it("auto-switches rotating categories at a quarter boundary and falls back on a tba quarter", () => {
    // Fully synthetic card and quarters (2098-2099) so this contract never
    // depends on the live issuer calendar rolling over.
    injectOTACatalog({
      "Synthetic Rotating Test Card": {
        currency: "CASH",
        "catch-all": 1,
        rotating: 5,
        caps: { rotating: 1500 },
        capPeriods: { rotating: "quarter" },
        rotatingCalendar: {
          "2098-Q4": { categories: ["dining"], source: "https://example.com/2098-q4", verifiedAt: "2098-09-15" },
          "2099-Q1": { categories: ["gas"], source: "https://example.com/2099-q1", verifiedAt: "2098-12-15" },
          "2099-Q2": { categories: [], status: "tba" },
        },
      },
    });
    localStorage.setItem("ota_rotating_categories", JSON.stringify({
      "Synthetic Rotating Test Card": ["dining", "gas"],
    }));
    const at = (iso) => ({ referenceDate: new Date(iso) });

    // Populated -> populated: identical activation data, the earning category
    // flips at the UTC quarter boundary with no push or deploy.
    expect(getCardMultiplier("Synthetic Rotating Test Card", "dining", {}, at("2098-12-31T12:00:00Z")).multiplier).toBe(5);
    expect(getCardMultiplier("Synthetic Rotating Test Card", "gas", {}, at("2098-12-31T12:00:00Z")).multiplier).toBe(1);
    expect(getCardMultiplier("Synthetic Rotating Test Card", "dining", {}, at("2099-01-01T12:00:00Z")).multiplier).toBe(1);
    expect(getCardMultiplier("Synthetic Rotating Test Card", "gas", {}, at("2099-01-01T12:00:00Z")).multiplier).toBe(5);

    // Explicit tba quarter: no categories are offered and manual entry is required.
    const config = getRewardCategoryPreferenceConfig("Synthetic Rotating Test Card", at("2099-04-15T12:00:00Z"));
    expect(config.groups[0].calendarStatus).toBe("tba");
    expect(config.groups[0].requiresManualEntry).toBe(true);
    expect(config.groups[0].categories).toEqual([]);
  });

  it("applies Citi Custom Cash only to the currently tracked top spend category", () => {
    const card = { id: "citi-custom", name: "Citi Custom Cash Card" };

    expect(getCardMultiplier(card.name, "dining", {}, { card }).multiplier).toBe(1);
    expect(
      getCardMultiplier(card.name, "dining", {}, {
        card,
        usedCaps: { "citi-custom": { dining: 240, groceries: 80 } },
      }).multiplier
    ).toBe(5);
    expect(
      getCardMultiplier(card.name, "groceries", {}, {
        card,
        usedCaps: { "citi-custom": { dining: 240, groceries: 80 } },
      }).multiplier
    ).toBe(1);
  });

  it("uses Autograph Journey travel tiers instead of treating all travel as 5x", () => {
    expect(getCardMultiplier("Wells Fargo Autograph Journey Card", "travel", {}, { merchantName: "Hilton Garden Inn" }).multiplier).toBe(5);
    expect(getCardMultiplier("Wells Fargo Autograph Journey Card", "travel", {}, { merchantName: "Delta Air Lines" }).multiplier).toBe(4);
    expect(getCardMultiplier("Wells Fargo Autograph Journey Card", "travel", {}, { merchantName: "Expedia" }).multiplier).toBe(3);
    expect(getCardMultiplier("Wells Fargo Autograph Journey Card", "dining").multiplier).toBe(3);
    expect(getCardMultiplier("Wells Fargo Autograph Journey Card", "gas").multiplier).toBe(1);
    expect(getCardMultiplier("Wells Fargo Autograph Journey Card", "transit").multiplier).toBe(1);
    expect(getCardMultiplier("Wells Fargo Autograph Journey Card", "streaming").multiplier).toBe(1);
  });

  it("applies the June 2026 Sapphire Preferred gas and vacation-home rates", () => {
    const cardName = "Chase Sapphire Preferred";

    expect(getCardMultiplier(cardName, "gas").multiplier).toBe(3);
    expect(getCardMultiplier(cardName, "travel", {}, { merchantName: "Airbnb" }).multiplier).toBe(3);
    expect(getCardMultiplier(cardName, "travel", {}, { merchantName: "Vrbo" }).multiplier).toBe(3);
    expect(getCardMultiplier(cardName, "travel", {}, { merchantName: "Expedia" }).multiplier).toBe(2);
    expect(getCardMultiplier(cardName, "travel", {}, { merchantName: "Chase Travel Portal" }).multiplier).toBe(5);
  });

  it("keeps Costco bonuses scoped to Costco and shares the annual gas cap", () => {
    for (const cardName of ["Costco Anywhere Visa Card by Citi", "Costco Anywhere Visa Business Card by Citi"]) {
      expect(getCardMultiplier(cardName, "gas")).toMatchObject({ multiplier: 4, cap: 7000, capPeriod: "year" });
      expect(getCardMultiplier(cardName, "gas", {}, { merchantName: "Costco Gas", merchantMcc: 5541 })).toMatchObject({
        multiplier: 5,
        cap: 7000,
        capPeriod: "year",
      });
      expect(getCardMultiplier(cardName, "gas", {}, { merchantName: "Costco Gas" }).multiplier).toBe(2);
      expect(getCardMultiplier(cardName, "wholesale_clubs", {}, { merchantName: "Costco" }).multiplier).toBe(2);
      expect(getCardMultiplier(cardName, "wholesale_clubs", {}, { merchantName: "Sam's Club" }).multiplier).toBe(1);
    }
  });

  it("uses PayPal's current safe catch-all rate without guessing checkout context", () => {
    expect(getCardMultiplier("PayPal Cashback Mastercard", "online_shopping").multiplier).toBe(1.5);
    expect(getCardMultiplier("PayPal Cashback Mastercard", "online_shopping", {}, { merchantName: "PayPal" }).multiplier).toBe(1.5);
  });

  it("uses the T-Mobile Visa safe base rate without guessing item-level eligibility", () => {
    expect(resolveCatalogCardKey("T-Mobile Visa Signature")).toBe("T-Mobile Visa");
    expect(getCardMultiplier("T Mobile Visa", "utilities", {}, { merchantName: "T-Mobile" }).multiplier).toBe(2);
    expect(getCardMultiplier("T-Mobile Visa", "online_shopping", {}, { merchantName: "T-Mobile", merchantMcc: 4812 }).multiplier).toBe(2);
    expect(getCardMultiplier("T-Mobile Visa", "utilities", {}, { merchantName: "T-Mobile", merchantMcc: 4814 }).multiplier).toBe(2);
  });

  it("keeps store-specific cards scoped to their actual merchants", () => {
    expect(getCardMultiplier("Prime Visa", "online_shopping").multiplier).toBe(1);
    expect(getCardMultiplier("Prime Business Card", "online_shopping").multiplier).toBe(1);
    expect(getCardMultiplier("Amazon Business Prime Card", "online_shopping").multiplier).toBe(1);
    expect(getCardMultiplier("Amazon Store Card", "online_shopping").multiplier).toBe(0);
    expect(getCardMultiplier("My Best Buy Credit Cards", "online_shopping").multiplier).toBe(1);

    expect(getCardMultiplier("Prime Visa", "shopping", {}, { merchantName: "Amazon" }).multiplier).toBe(5);
    expect(resolveCatalogCardKey("Amazon Business Card")).toBe("Amazon Business Card");
    expect(resolveCatalogCardKey("Amazon Business American Express")).toBe("Amazon Business Card");
    expect(resolveCatalogCardKey("Amazon Business World Elite Mastercard")).toBe("U.S. Bank Amazon Business Card");
    expect(resolveCatalogCardKey("U.S. Bank Amazon Business Card")).toBe("U.S. Bank Amazon Business Card");
    expect(getCardMultiplier("Prime Business Card", "shopping", {}, { merchantName: "Amazon Web Services" }).multiplier).toBe(5);
    expect(getCardMultiplier("U.S. Bank Amazon Business Card", "shopping", {}, { merchantName: "AWS" }).multiplier).toBe(3);
    expect(getCardMultiplier("Amazon Business Card", "shopping", {}, { merchantName: "AWS" }).multiplier).toBe(3);
    expect(getCardMultiplier("Amazon Business Prime Card", "shopping", {}, { merchantName: "Amazon Web Services" }).multiplier).toBe(5);
    expect(getCardMultiplier("Amazon Business American Express", "shopping", {}, { merchantName: "AWS" }).multiplier).toBe(3);
    expect(getCardMultiplier("Prime Business Card", "gas").multiplier).toBe(1);
    expect(getCardMultiplier("Amazon Business World Elite Mastercard", "dining").multiplier).toBe(1);
    expect(getCardMultiplier("U.S. Bank Amazon Business Card", "dining").multiplier).toBe(1);
    expect(getCardMultiplier("Amazon Business Prime Amex", "gas").multiplier).toBe(2);
    expect(getCardMultiplier("Amazon Business Amex", "dining").multiplier).toBe(2);
    expect(getCardMultiplier("Amazon Business Card", "dining").multiplier).toBe(2);
    expect(getCardMultiplier("Prime Business Card", "travel", {}, { merchantName: "U.S. Bank Travel Center" }).multiplier).toBe(1);
    expect(getCardMultiplier("U.S. Bank Amazon Business Card", "travel", {}, { merchantName: "U.S. Bank Travel Center" }).multiplier).toBe(1);
    expect(getCardMultiplier("Amazon Store Card", "shopping", {}, { merchantName: "Amazon Marketplace" }).multiplier).toBe(5);
    expect(getCardMultiplier("My Best Buy Credit Cards", "shopping", {}, { merchantName: "Best Buy" }).multiplier).toBe(5);
  });

  it("distinguishes Prime Visa aliases from the non-Prime Amazon Visa", () => {
    expect(getCardMultiplier("Chase Amazon Prime Visa", "shopping", {}, { merchantName: "Amazon" }).multiplier).toBe(5);
    expect(getCardMultiplier("Chase Amazon Visa", "shopping", {}, { merchantName: "Amazon" }).multiplier).toBe(3);
  });

  it("resolves transition and legacy aliases without duplicating catalog entries", () => {
    expect(getCardMultiplier("Chase Apple Card", "shopping").multiplier).toBe(2);
    expect(getCardMultiplier("Wells Fargo Bilt Mastercard", "dining").multiplier).toBe(3);
    expect(resolveCatalogCardKey("Atmos Rewards Ascent")).toBe("Alaska Airlines Visa Signature credit card");
    expect(resolveCatalogCardKey("Atmos Rewards Ascent Visa Signature credit card")).toBe("Alaska Airlines Visa Signature credit card");
  });

  it("lets high-confidence merchant identity override conflicting category labels, then ranks by effective yield", () => {
    const groceryTaggedAmazon = getCardMultiplier("Prime Visa", "groceries", {}, { merchantName: "AMZN*PRIME" });
    expect(groceryTaggedAmazon.multiplier).toBe(5);
    expect(groceryTaggedAmazon.merchantBrand).toBe("amazon");

    const ranked = rankOptimalCards(
      [
        { id: "prime", name: "Prime Visa" },
        { id: "flat", name: "Citi Double Cash Credit Card" },
      ],
      "groceries",
      {},
      { merchantName: "AMZN*PRIME", spendAmount: 100 }
    );

    expect(ranked?.[0]).toMatchObject({
      id: "prime",
      effectiveYield: 5,
    });
    expect(ranked?.[0]?.rewardReasoning).toContain("5% on Amazon");
  });

  it("lets known non-streaming subscription merchants demote stale streaming labels", () => {
    expect(getCardMultiplier("Chase Sapphire Preferred Card", "streaming", {}, { merchantName: "ChatGPT" }).multiplier).toBe(1);
    expect(getCardMultiplier("Chase Sapphire Preferred Card", "streaming", {}, { merchantName: "iCloud+ 200GB" }).multiplier).toBe(1);
    expect(getCardMultiplier("Chase Sapphire Preferred Card", "streaming", {}, { merchantName: "AppleCare One" }).multiplier).toBe(1);

    const ranked = rankOptimalCards(
      [
        { id: "sapphire", name: "Chase Sapphire Preferred Card" },
        { id: "venture", name: "Capital One Venture Rewards Credit Card" },
      ],
      "streaming",
      {},
      { merchantName: "ChatGPT", spendAmount: 21.76 }
    );

    expect(ranked?.[0]).toMatchObject({
      id: "venture",
      multiplier: 2,
    });
    expect(ranked?.[0]?.rewardReasoning).not.toContain("streaming");
  });

  it("does not rank cards before their owned-since date", () => {
    const ranked = rankOptimalCards(
      [
        { id: "future-card", name: "Apple Card", ownedSince: "2026-06-15" },
        { id: "owned-card", name: "Quicksilver Cash Rewards" },
      ],
      "shopping",
      {},
      { transactionDate: "2026-04-08", spendAmount: 100 }
    );

    expect(ranked?.[0]?.id).toBe("owned-card");
    expect(ranked?.map((card) => card.id)).not.toContain("future-card");
  });

  it("uses display-cased merchant names in recommendation reasoning", () => {
    expect(
      rankOptimalCards([{ id: "prime", name: "Prime Visa" }], "groceries", {}, { merchantName: "AMZN*PRIME", spendAmount: 100 })?.[0]
        ?.rewardReasoning
    ).toContain("Amazon");
    expect(
      rankOptimalCards([{ id: "prime", name: "Prime Visa" }], "streaming", {}, { merchantName: "NFLX*SUBSCRIPTION", spendAmount: 20 })?.[0]
        ?.rewardReasoning
    ).toContain("Netflix");
    expect(
      rankOptimalCards([{ id: "prime", name: "Prime Visa" }], "streaming", {}, { merchantName: "APPLE.COM/BILL", spendAmount: 10 })?.[0]
        ?.rewardReasoning
    ).toContain("Apple");
  });
});

describe("rewards catalog metadata", () => {
  afterEach(() => {
    storage.clear();
  });

  it("uses built-in metadata when no live catalog has synced", () => {
    const metadata = getRewardsCatalogMetadata(new Date("2026-05-01T12:00:00.000Z"));

    expect(metadata.source).toBe("built-in");
    expect(metadata.version).toBe("2026.07.18");
    expect(metadata.status).toBe("fresh");
  });

  it("ignores an older cached OTA review than the bundled catalog", () => {
    localStorage.setItem("ota_catalog_version", "2026.07.08");
    localStorage.setItem("ota_catalog_synced_at", "2026-07-08T10:00:00.000Z");
    localStorage.setItem("ota_catalog_reviewed_at", "2026-07-08T10:00:00.000Z");

    const metadata = getRewardsCatalogMetadata(new Date("2026-07-14T20:00:00.000Z"));

    expect(metadata.source).toBe("built-in");
    expect(metadata.version).toBe("2026.07.18");
    expect(metadata.reviewedAt).toBe("2026-07-18T23:58:32.000Z");
    expect(metadata.status).toBe("fresh");
  });

  it("pins issuer sources refreshed with the built-in catalog", () => {
    expect(REWARDS_CATALOG["Amex EveryDay Credit Card"]).toMatchObject({
      source: "https://www.americanexpress.com/content/dam/amex/us/rewards/membership-rewards/mr-terms-conditions-june-2026-v2.pdf",
      lastReviewed: "2026-07-18",
    });
    expect(REWARDS_CATALOG["Amex EveryDay Preferred Credit Card"]).toMatchObject({
      source: "https://www.americanexpress.com/content/dam/amex/us/rewards/membership-rewards/mr-terms-conditions-june-2026-v2.pdf",
      lastReviewed: "2026-07-18",
    });
    expect(REWARDS_CATALOG["American Express Graphite Business Cash Unlimited Card"]).toMatchObject({
      source: "https://www.americanexpress.com/us/credit-cards/business/business-credit-cards/graphite-business-cash-unlimited-card/",
      lastReviewed: "2026-07-22",
    });
    expect(REWARDS_CATALOG["Air France KLM Visa Signature Credit Card"]).toMatchObject({
      source: "https://www.bankofamerica.com/credit-cards/products/air-france-credit-card/",
      lastReviewed: "2026-07-18",
    });
    expect(REWARDS_CATALOG["Santander Sphere"]).toMatchObject({
      source: "https://www.santanderbank.com/card-agreement-sphere",
      lastReviewed: "2026-07-18",
    });
  });

  it("reports stale live catalog metadata after the review window", () => {
    localStorage.setItem("ota_catalog_version", "2026.08.01");
    localStorage.setItem("ota_catalog_synced_at", "2026-08-01T10:00:00.000Z");
    localStorage.setItem("ota_catalog_reviewed_at", "2026-08-01T10:00:00.000Z");

    const metadata = getRewardsCatalogMetadata(new Date("2026-10-10T12:00:00.000Z"));

    expect(metadata.source).toBe("live");
    expect(metadata.version).toBe("2026.08.01");
    expect(metadata.status).toBe("stale");
    expect(metadata.isStale).toBe(true);
  });

  it("uses current-quarter rotating categories in preference configuration", () => {
    const config = getRewardCategoryPreferenceConfig("Discover it Cash Back", {
      referenceDate: new Date("2026-05-13T12:00:00.000Z"),
    });

    expect(config.groups[0].categories).toContain("dining");
    expect(config.groups[0].categories).toContain("home_improvement");
    expect(config.groups[0].categories).not.toContain("gas");
    expect(config.groups[0].requiresManualEntry).toBe(false);
  });

  it("keeps Discover Q3 transportation mapping conservative", () => {
    const referenceDate = new Date("2026-07-15T12:00:00.000Z");
    const config = getRewardCategoryPreferenceConfig("Discover it Cash Back", { referenceDate });

    expect(config.groups[0].categories).toContain("gas");
    expect(config.groups[0].categories).toContain("transit");
    expect(config.groups[0].categories).toContain("drugstores");
    expect(config.groups[0].categories).not.toContain("travel");

    const card = {
      id: "discover",
      name: "Discover it Cash Back",
      activeRotatingCategories: ["gas", "transit", "drugstores", "travel"],
    };
    expect(getCardMultiplier("Discover it Cash Back", "transit", {}, { referenceDate, card }).multiplier).toBe(5);
    expect(getCardMultiplier("Discover it Cash Back", "travel", {}, { referenceDate, card }).multiplier).toBe(1);
  });

  it("marks freshness expired when an owned rotating card lacks current-quarter data", () => {
    // Far-future date: a quarter that will never be preloaded, so this test
    // cannot re-break each time the real calendar gains a new year.
    const metadata = getRewardsCatalogMetadata(new Date("2099-01-01T12:00:00.000Z"), {
      cards: [{ id: "discover", name: "Discover it Cash Back" }],
    });

    expect(metadata.status).toBe("expired");
    expect(metadata.rotatingGaps).toContain("Discover it Cash Back");
  });
});

describe("getOptimalCard", () => {
  it("applies verified relationship tiers and lets explicit card overrides win", () => {
    const card = {
      id: "bofa-customized",
      name: "Bank of America Customized Cash Rewards credit card",
      selectedBonusCategories: ["dining"],
    };
    const platinumHonors = {
      bank_of_america: { program: "bofa_preferred_rewards", tier: "platinum_honors" },
    };

    expect(getCardMultiplier(card.name, "dining", {}, { card }).effectiveYield).toBe(3);
    expect(getCardMultiplier(card.name, "dining", {}, { card, issuerBoosts: platinumHonors })).toMatchObject({
      multiplier: 5.25,
      effectiveYield: 5.25,
      rateAttribution: "5.25% with Platinum Honors",
      issuerBoostApplied: true,
    });
    expect(getCardMultiplier(card.name, "groceries", {}, { card, issuerBoosts: platinumHonors }).effectiveYield).toBe(3.5);

    const overridden = getCardMultiplier(card.name, "dining", {}, {
      card: { ...card, rewardRateOverrides: { dining: 4.25 } },
      issuerBoosts: platinumHonors,
    });
    expect(overridden).toMatchObject({ multiplier: 4.25, effectiveYield: 4.25, rateOverrideApplied: true, issuerBoostApplied: false });
  });

  it("flips Best Card when a selected 3% category becomes 5.25%", () => {
    const cards = [
      { id: "bofa", name: "Bank of America Customized Cash Rewards credit card", selectedBonusCategories: ["dining"] },
      { id: "altitude", name: "U.S. Bank Altitude Go Visa Signature Card" },
    ];
    expect(getOptimalCard(cards, "dining")?.id).toBe("altitude");
    expect(getOptimalCard(cards, "dining", {}, {
      issuerBoosts: { bank_of_america: { program: "bofa_preferred_rewards", tier: "platinum_honors" } },
    })?.id).toBe("bofa");
  });

  it("returns the Smartly relationship cap only for eligible purchases", () => {
    const options = {
      issuerBoosts: { us_bank: { program: "us_bank_smartly", tier: "balance_100k" } },
    };
    expect(getCardMultiplier("U.S. Bank Smartly Visa Signature Card", "dining", {}, options)).toMatchObject({
      effectiveYield: 4,
      cap: 10000,
      capPeriod: "statement",
      capKey: "issuer-boost",
    });
    expect(getCardMultiplier("U.S. Bank Smartly Visa Signature Card", "tax", {}, options)).toMatchObject({ effectiveYield: 2, cap: null });
  });

  it("falls back to base earnings for capped cards when cap usage is unknown in conservative mode", () => {
    const best = getOptimalCard(
      [
        { id: "bcp", name: "American Express Blue Cash Preferred Card" },
        { id: "flat", name: "Citi Double Cash Credit Card" },
      ],
      "groceries",
      {},
      { spendAmount: 120, capMode: "conservative" }
    );

    expect(best?.name).toBe("Citi Double Cash Credit Card");
    expect(best?.effectiveYield).toBe(3);
  });

  it("reads nested cap-usage maps by card and category", () => {
    const best = getOptimalCard(
      [
        { id: "bcp", name: "American Express Blue Cash Preferred Card" },
        { id: "flat", name: "Citi Double Cash Credit Card" },
      ],
      "groceries",
      {},
      {
        spendAmount: 200,
        capMode: "conservative",
        usedCaps: {
          bcp: { groceries: 6000 },
        },
      }
    );

    expect(best?.name).toBe("Citi Double Cash Credit Card");
    expect(best?.effectiveYield).toBe(3);
  });

  it("preserves card caveat notes on the selected recommendation", () => {
    const best = getOptimalCard(
      [{ id: "cfu", name: "Chase Freedom Unlimited" }],
      "travel",
      {},
      { merchantName: "Hilton Garden Inn" }
    );

    expect(best?.rewardNotes).toContain("Chase Travel");
    expect(best?.effectiveYield).toBe(2.25);
  });

  it("uses credit headroom and utilization as safety tie-breakers", () => {
    const best = getOptimalCard(
      [
        { id: "nearly-full", name: "Apple Card", balance: 980, limit: 1000 },
        { id: "roomy", name: "Citi Double Cash Credit Card", balance: 100, limit: 5000 },
      ],
      "shopping",
      {},
      { spendAmount: 75 }
    );

    expect(best?.id).toBe("roomy");
    expect(best?.availableCredit).toBe(4900);
  });

  it("returns a ranked stack for explanation and runner-up comparisons", () => {
    const ranked = rankOptimalCards(
      [
        { id: "flat", name: "Citi Double Cash Credit Card" },
        { id: "dining", name: "Chase Freedom Flex" },
      ],
      "dining"
    );

    expect(ranked?.[0]?.id).toBe("dining");
    expect(ranked?.[1]?.id).toBe("flat");
  });

  it("skips discontinued catalog cards as ranking candidates", () => {
    const ranked = rankOptimalCards(
      [
        { id: "legacy-bilt", name: "Bilt World Elite Mastercard" },
        { id: "flat", name: "Citi Double Cash Credit Card" },
      ],
      "shopping"
    );

    expect(ranked?.map((card) => card.id)).toEqual(["flat"]);
  });

  it("keeps closed X1 accounts rankable at the current flat earn rate", () => {
    expect(getCardMultiplier("X1 Card", "shopping").multiplier).toBe(1.5);
  });

  it("labels unknown imported cards as review-required instead of implying catalog precision", () => {
    const result = getCardMultiplier("Hudson Valley Credit Union credit card ···9876", "dining");

    expect(result.multiplier).toBe(1);
    expect(result.notes).toContain("Rewards unknown");
  });
});
