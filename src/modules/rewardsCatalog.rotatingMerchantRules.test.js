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

describe("rewardsCatalog rotating and merchant ranking rules", () => {
  it("applies rotating categories only when the live quarter category is active", () => {
    // Pin to 2026-Q2 so this intersection test does not drift when live quarterly calendars roll over.
    const referenceDate = new Date("2026-05-15T12:00:00Z");
    const options = { referenceDate };

    expect(getCardMultiplier("Chase Freedom Flex", "groceries", {}, options).multiplier).toBe(1);
    expect(getCardMultiplier("Discover it Cash Back", "dining", {}, options).multiplier).toBe(1);

    const rotatingCategories = {
      "Chase Freedom Flex": ["groceries"],
      "Discover it Cash Back": { categories: ["gas", "dining"], activated: true },
    };
    localStorage.setItem("ota_rotating_categories", JSON.stringify(rotatingCategories));

    // Unsigned legacy storage is ignored.
    expect(getCardMultiplier("Chase Freedom Flex", "groceries", {}, options).multiplier).toBe(1);
    expect(getCardMultiplier("Discover it Cash Back", "dining", {}, options).multiplier).toBe(1);

    // Explicit manual-preview input remains available to user-controlled tooling.
    const manualOptions = { ...options, rotatingCategories };
    expect(getCardMultiplier("Chase Freedom Flex", "groceries", {}, manualOptions).multiplier).toBe(5);
    expect(getCardMultiplier("Discover it Cash Back", "groceries", {}, manualOptions).multiplier).toBe(1);
    expect(getCardMultiplier("Discover it Cash Back", "gas", {}, manualOptions).multiplier).toBe(1);
    expect(getCardMultiplier("Discover it Cash Back", "dining", {}, manualOptions).multiplier).toBe(5);
  });

  it("auto-switches rotating categories at a quarter boundary and falls back on a tba quarter", () => {
    // Fully synthetic card and quarters (2098-2099) so this contract never
    // depends on the live issuer calendar rolling over.
    REWARDS_CATALOG["Synthetic Rotating Test Card"] = {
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
      };
    const at = (iso) => ({
      referenceDate: new Date(iso),
      rotatingCategories: {
        "Synthetic Rotating Test Card": ["dining", "gas"],
      },
    });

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

    const ranked = rankOptimalCardsForManualPreview(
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

    const ranked = rankOptimalCardsForManualPreview(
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
    const ranked = rankOptimalCardsForManualPreview(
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
      rankOptimalCardsForManualPreview([{ id: "prime", name: "Prime Visa" }], "groceries", {}, { merchantName: "AMZN*PRIME", spendAmount: 100 })?.[0]
        ?.rewardReasoning
    ).toContain("Amazon");
    expect(
      rankOptimalCardsForManualPreview([{ id: "prime", name: "Prime Visa" }], "streaming", {}, { merchantName: "NFLX*SUBSCRIPTION", spendAmount: 20 })?.[0]
        ?.rewardReasoning
    ).toContain("Netflix");
    expect(
      rankOptimalCardsForManualPreview([{ id: "prime", name: "Prime Visa" }], "streaming", {}, { merchantName: "APPLE.COM/BILL", spendAmount: 10 })?.[0]
        ?.rewardReasoning
    ).toContain("Apple");
  });
});
