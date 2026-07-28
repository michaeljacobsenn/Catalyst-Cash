import { afterEach, describe, expect, it } from "vitest";

import { REWARDS_CATALOG, VALUATIONS, VALUATIONS_METADATA, getCardMultiplier, getOptimalCardForManualPreview, getRewardCategoryPreferenceConfig, getRewardsCatalogMetadata, rankOptimalCardsForManualPreview, resolveCatalogCardKey } from "./rewardsCatalog.js";
import { setActiveIssuerBoosts } from "./issuerBoosts.js";

afterEach(() => {
  setActiveIssuerBoosts({});
  delete REWARDS_CATALOG["Synthetic Zero Rewards Card"];
  delete REWARDS_CATALOG["Synthetic Rotating Test Card"];
});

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

  it("separates conservative defaults from current aspirational benchmarks", () => {
    expect(VALUATIONS_METADATA.CHASE_UR).toMatchObject({
      reviewedAt: "2026-07-26",
      source: "https://thepointsguy.com/loyalty-programs/monthly-valuations/",
      benchmarkCentsPerPoint: 2.05,
      benchmarkLabel: "TPG July 2026",
      methodology: expect.stringContaining("conservative practical-average default"),
    });
    expect(VALUATIONS_METADATA.MILES_AND_MORE).toMatchObject({
      reviewedAt: "2026-07-26",
      source: null,
      evidenceStatus: "EVIDENCE_DEBT",
      methodology: expect.stringContaining("does not publish a Miles & More value"),
    });
  });
});

describe("rewardsCatalog July 2026 source corrections", () => {
  afterEach(() => {
    storage.clear();
  });

  it("models the current Alliant card as uncapped flat 1.5% cash back", () => {
    const rules = REWARDS_CATALOG["Alliant Cashback Visa Signature Credit Card"];

    expect(rules).not.toHaveProperty("bonusRules");
    expect(rules).not.toHaveProperty("caps");
    expect(rules).not.toHaveProperty("capPeriods");
    expect(rules.source).toBe("https://www.alliantcreditunion.org/images/uploads/files/CashbackVisaSignatureProgramTermsConditions.pdf");
    expect(getCardMultiplier("Alliant Cashback Visa Signature Credit Card", "dining")).toMatchObject({
      multiplier: 1.5,
      cap: null,
      capPeriod: null,
    });
  });

  it("models only safely distinguishable Hyatt Business top-three categories", () => {
    const config = getRewardCategoryPreferenceConfig("World of Hyatt Business");
    expect(config.groups).toEqual([
      expect.objectContaining({
        key: "activeHighestSpendCategories",
        categories: ["dining", "shipping", "transit", "gas"],
        maxSelections: 3,
      }),
    ]);

    const options = {
      card: {
        name: "World of Hyatt Business",
        activeHighestSpendCategories: ["dining", "shipping", "transit"],
      },
    };
    expect(getCardMultiplier("World of Hyatt Business", "dining", {}, options).multiplier).toBe(2);
    expect(getCardMultiplier("World of Hyatt Business", "shipping", {}, options).multiplier).toBe(2);
    expect(getCardMultiplier("World of Hyatt Business", "transit", {}, options).multiplier).toBe(2);
    expect(getCardMultiplier("World of Hyatt Business", "gas", {}, options).multiplier).toBe(1);
    expect(getCardMultiplier("World of Hyatt Business", "utilities", {}, options).multiplier).toBe(1);
    expect(getCardMultiplier("World of Hyatt Business", "travel", {}, options).multiplier).toBe(1);
    expect(getCardMultiplier("World of Hyatt Business", "travel", {}, { merchantName: "Hyatt Regency" }).multiplier).toBe(4);
    expect(REWARDS_CATALOG["World of Hyatt Business"].notes).toContain("fitness clubs and gym memberships");
  });

  it("keeps the current and legacy Lowe's business products distinct", () => {
    const legacyName = "Lowe's Business Rewards Card";
    const currentName = "MyLowe's Pro Rewards American Express Card";

    expect(resolveCatalogCardKey("Lowe's Business Rewards Card from American Express")).toBe(legacyName);
    expect(REWARDS_CATALOG[legacyName].availability).toBe("grandfathered");
    expect(resolveCatalogCardKey(currentName)).toBe(currentName);
    expect(REWARDS_CATALOG[currentName].source).toBe("https://www.lowes.com/l/Credit/business-credit-center");
    expect(getCardMultiplier(currentName, "home_improvement", {}, { merchantName: "Lowe's" }).multiplier).toBe(5);
    expect(getCardMultiplier(currentName, "dining").multiplier).toBe(0);
    expect(getCardMultiplier(legacyName, "dining").multiplier).toBe(2);
    expect(getCardMultiplier(legacyName, "office_supply").multiplier).toBe(2);
    expect(getCardMultiplier(legacyName, "catch-all").multiplier).toBe(1);
    expect(getCardMultiplier(legacyName, "home_improvement", {}, { merchantName: "Lowe's" }).multiplier).toBe(2);
  });

  it("keeps OneKeyCash out of cash semantics while preserving nominal booking yield", () => {
    expect(REWARDS_CATALOG["One Key Card"].currency).toBe("ONEKEY_CASH");
    expect(REWARDS_CATALOG["One Key+ Card"].currency).toBe("ONEKEY_CASH");
    expect(VALUATIONS.ONEKEY_CASH).toBe(1);
    expect(VALUATIONS_METADATA.ONEKEY_CASH).toMatchObject({
      source: "https://creditcards.wellsfargo.com/compare-one-key-credit-cards/",
      methodology: expect.stringContaining("not as cash"),
    });
    expect(getCardMultiplier("One Key Card", "dining")).toMatchObject({ multiplier: 3, effectiveYield: 3 });
    expect(REWARDS_CATALOG["One Key Card"].notes).toContain("does not imply cash liquidity");
  });

  it("uses dedicated issuer pages for Synchrony Premier and Tractor Supply", () => {
    expect(REWARDS_CATALOG["Synchrony Premier World Mastercard"].source).toBe(
      "https://www.synchrony.com/financing/synchrony-mastercards"
    );
    expect(REWARDS_CATALOG["TSC Store Card"].source).toBe(
      "https://www.citi.com/credit-cards/citi-tractor-supply-credit-cards"
    );
    expect(REWARDS_CATALOG["TSC Visa Card"].source).toBe(
      "https://www.citi.com/credit-cards/citi-tractor-supply-credit-cards"
    );
  });

  it("parks unsupported BlockFi and Rakuten dates instead of inventing replacements", () => {
    const blockFi = REWARDS_CATALOG["BlockFi Rewards Visa Signature Card"];
    const rakuten = REWARDS_CATALOG["Rakuten Cash Back Visa"];

    expect(blockFi).not.toHaveProperty("discontinuedAt");
    expect(blockFi.source).toContain("BlockFi_Rewards_Program_and_Crypto_Account_Terms_and_Conditions");
    expect(blockFi.retirementSource).toBe("https://blockfi.com/blockfi-platform-shutdown/");
    expect(blockFi.notes).toContain("no unsupported discontinuation date is encoded");

    expect(rakuten).not.toHaveProperty("discontinuedAt");
    expect(rakuten).not.toHaveProperty("source");
    expect(rakuten.evidenceStatus).toBe("EVIDENCE_DEBT");
    expect(rakuten.currentDistinctProductSource).toContain("rakuten-card-faq");
    expect(rakuten.notes).toContain("exact retirement date remains historical evidence debt");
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
    expect(metadata.status).toBe("unverified");
    expect(metadata.reviewedAt).toBeNull();
    expect(metadata.evidenceAuthoritative).toBe(false);
  });

  it("does not treat a transport sync timestamp as factual review evidence", () => {
    localStorage.setItem("ota_catalog_version", "2099.01.01");
    localStorage.setItem("ota_catalog_synced_at", "2099-01-01T00:00:00.000Z");

    const metadata = getRewardsCatalogMetadata(new Date("2026-07-27T12:00:00.000Z"));

    expect(metadata.source).toBe("built-in");
    expect(metadata.reviewedAt).toBeNull();
    expect(metadata.syncedAt).toBeNull();
    expect(metadata.status).toBe("unverified");
  });

  it("ignores an older cached OTA review than the bundled catalog", () => {
    localStorage.setItem("ota_catalog_version", "2026.07.08");
    localStorage.setItem("ota_catalog_synced_at", "2026-07-08T10:00:00.000Z");
    localStorage.setItem("ota_catalog_reviewed_at", "2026-07-08T10:00:00.000Z");

    const metadata = getRewardsCatalogMetadata(new Date("2026-07-14T20:00:00.000Z"));

    expect(metadata.source).toBe("built-in");
    expect(metadata.version).toBe("2026.07.18");
    expect(metadata.reviewedAt).toBeNull();
    expect(metadata.status).toBe("unverified");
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

  it("never converts cached transport dates into catalog currentness", () => {
    localStorage.setItem("ota_catalog_version", "2026.08.01");
    localStorage.setItem("ota_catalog_synced_at", "2026-08-01T10:00:00.000Z");
    localStorage.setItem("ota_catalog_reviewed_at", "2026-08-01T10:00:00.000Z");

    const metadata = getRewardsCatalogMetadata(new Date("2026-10-10T12:00:00.000Z"));

    expect(metadata.source).toBe("built-in");
    expect(metadata.version).toBe("2026.07.18");
    expect(metadata.status).toBe("unverified");
    expect(metadata.reviewedAt).toBeNull();
    expect(metadata.isStale).toBe(true);
    expect(metadata.evidenceAuthoritative).toBe(false);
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

    expect(metadata.status).toBe("unverified");
    expect(metadata.rotatingGaps).toContain("Discover it Cash Back");
    expect(metadata.detail).toContain("unverified");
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
    expect(getOptimalCardForManualPreview(cards, "dining")?.id).toBe("altitude");
    expect(getOptimalCardForManualPreview(cards, "dining", {}, {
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
    const best = getOptimalCardForManualPreview(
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
    const best = getOptimalCardForManualPreview(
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
    const best = getOptimalCardForManualPreview(
      [{ id: "cfu", name: "Chase Freedom Unlimited" }],
      "travel",
      {},
      { merchantName: "Hilton Garden Inn" }
    );

    expect(best?.rewardNotes).toContain("Chase Travel");
    expect(best?.effectiveYield).toBe(2.25);
  });

  it("uses credit headroom and utilization as safety tie-breakers", () => {
    const best = getOptimalCardForManualPreview(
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
    const ranked = rankOptimalCardsForManualPreview(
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
    const ranked = rankOptimalCardsForManualPreview(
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
