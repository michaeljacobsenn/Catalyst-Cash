import { afterEach, describe, expect, it } from "vitest";

import {
  getActivePublicOffers,
  getBrowseablePublicOffersForCards,
  getBundledPublicOffersPayloadEnvelope,
  getPublicOffersWithBundledFallback,
  getPublicOfferVaultMatches,
  formatPublicOfferTitle,
  injectOTAPublicOffers,
  PUBLIC_OFFERS_PAYLOAD_GENERATED_AT,
  PUBLIC_OFFERS_PAYLOAD_SCHEMA_VERSION,
  PUBLIC_OFFERS_PAYLOAD_VERSION,
  resetPublicOffersToBundled,
  validatePublicOffersOtaEnvelope,
} from "./publicOffersCatalog.js";

afterEach(() => {
  resetPublicOffersToBundled();
});

function makeEnvelope(offers, overrides = {}) {
  return {
    schemaVersion: PUBLIC_OFFERS_PAYLOAD_SCHEMA_VERSION,
    publicOffersVersion: "2026-05-27.test",
    generatedAt: new Date().toISOString(),
    PUBLIC_OFFERS: offers,
    ...overrides,
  };
}

const VALID_OFFER = {
  id: "pub:test-merchant",
  title: "Test merchant promo",
  merchantName: "TestMart",
  category: "groceries",
  percentBack: 5,
  maxReward: 25,
  notes: "Public promo.",
  source: "https://issuer.example.test/benefits",
  evidenceScope: "official-card-benefit-terms",
  evidenceStatus: "EVIDENCE_DEBT",
  evidenceDebtReason: "typed record receipt required",
};

function getCatalogOfferMatchesForCards(cards) {
  return getActivePublicOffers().flatMap((offer) => {
    const matchingCards = getPublicOfferVaultMatches(offer, cards);
    return matchingCards.map((card) => ({
      ...offer,
      matchedCardId: card?.id == null ? null : String(card.id),
      matchedCardName: card?.nickname || card?.name || offer.cardName || null,
      matchedCardCount: matchingCards.length,
    }));
  });
}

describe("publicOffersCatalog bundled defaults", () => {
  it("exposes a non-empty bundled list with stable ids", () => {
    const offers = getActivePublicOffers();
    expect(offers.length).toBeGreaterThan(0);
    for (const offer of offers) {
      expect(typeof offer.id).toBe("string");
      expect(offer.id.length).toBeGreaterThan(0);
      expect(typeof offer.title).toBe("string");
      const hasValue = (Number(offer.percentBack) || 0) > 0 || (Number(offer.fixedValue) || 0) > 0;
      expect(hasValue).toBe(true);
    }
  });

  it("returns copies, not the live runtime array (no external mutation)", () => {
    const first = getActivePublicOffers();
    first[0].percentBack = 9999;
    const second = getActivePublicOffers();
    expect(second[0].percentBack).not.toBe(9999);
  });

  it("normalizes offer titles to title case for display", () => {
    expect(formatPublicOfferTitle("doordash non-restaurant credit")).toBe("DoorDash Non-Restaurant Credit");
    expect(formatPublicOfferTitle("global entry or tsa precheck credit")).toBe("Global Entry or TSA PreCheck Credit");
  });

  it("ships the July public-offer expansion with the inaccurate rideshare row removed", () => {
    const offers = getActivePublicOffers();
    const ids = new Set(offers.map((offer) => offer.id));
    const addedIds = [
      "pub:chase-sapphire-preferred-apple-tv",
      "pub:chase-united-explorer-instacart-credit",
      "pub:chase-southwest-plus-instacart-credit",
      "pub:chase-southwest-priority-instacart-credit",
      "pub:chase-southwest-plus-doordash-nonrestaurant-credit",
      "pub:chase-southwest-priority-doordash-nonrestaurant-credit",
      "pub:amex-platinum-uber-cash-december-bonus-2026",
      "pub:amex-business-platinum-chatgpt-business-credit",
      "pub:amex-business-platinum-dell-credit",
      "pub:amex-business-platinum-indeed-credit",
      "pub:amex-hilton-surpass-hilton-credit",
      "pub:amex-hilton-business-hilton-credit",
      "pub:amex-hilton-aspire-resort-credit",
      "pub:amex-hilton-aspire-clear-plus-credit",
      "pub:amex-delta-gold-stays-credit",
      "pub:amex-delta-gold-business-stays-credit",
      "pub:amex-delta-platinum-stays-credit",
      "pub:amex-delta-platinum-business-stays-credit",
      "pub:amex-delta-reserve-stays-credit",
      "pub:amex-delta-reserve-business-stays-credit",
      "pub:amex-delta-platinum-business-resy-credit",
      "pub:amex-delta-reserve-business-resy-credit",
      "pub:amex-business-gold-squarespace-credit",
      "pub:amex-business-platinum-dell-spend-credit",
      "pub:amex-business-platinum-adobe-credit",
      "pub:amex-business-platinum-wireless-credit",
    ];

    expect(offers).toHaveLength(105);
    expect(addedIds).toHaveLength(26);
    expect(addedIds.every((id) => ids.has(id))).toBe(true);
    for (const parkedId of [
      "pub:us-bank-business-altitude-connect-rideshare-credit",
      "pub:chase-southwest-instacart-credit",
      "pub:chase-southwest-doordash-nonrestaurant-credit",
      "pub:amex-platinum-saks-credit",
      "pub:chase-sapphire-reserve-doordash-nonrestaurant-credit",
      "pub:chase-sapphire-reserve-business-doordash-nonrestaurant-credit",
      "pub:chase-united-explorer-hotels-credit",
      "pub:chase-united-explorer-jsx-credit",
      "pub:chase-united-quest-travelbank-credit",
      "pub:chase-united-quest-renowned-hotels-credit",
      "pub:chase-united-quest-jsx-credit",
      "pub:chase-united-club-renowned-hotels-credit",
      "pub:chase-united-club-jsx-credit",
    ]) {
      expect(ids.has(parkedId), parkedId).toBe(false);
    }
    expect(PUBLIC_OFFERS_PAYLOAD_VERSION).toBe("2026-07-22.1");
    expect(PUBLIC_OFFERS_PAYLOAD_GENERATED_AT).toBe("2026-07-22T18:08:14.000Z");
  });

  it("pins the verified Amex offer amounts and spend thresholds", () => {
    const offers = Object.fromEntries(getActivePublicOffers().map((offer) => [offer.id, offer]));
    expect(offers["pub:amex-business-gold-walmart-plus-credit"]).toMatchObject({ fixedValue: 12.95, period: "monthly", periodLimit: 12.95 });
    expect(offers["pub:amex-platinum-walmart-plus-credit"]).toMatchObject({ fixedValue: 12.95, period: "monthly", periodLimit: 12.95 });
    expect(offers["pub:amex-business-gold-squarespace-credit"]).toMatchObject({ fixedValue: 150, period: "annual", periodLimit: 150 });
    expect(offers["pub:amex-business-platinum-dell-spend-credit"]).toMatchObject({ fixedValue: 1000, minSpend: 5000, period: "annual" });
    expect(offers["pub:amex-business-platinum-adobe-credit"]).toMatchObject({ fixedValue: 250, minSpend: 600, period: "annual" });
    expect(offers["pub:amex-business-platinum-wireless-credit"]).toMatchObject({ fixedValue: 10, maxReward: 120, period: "monthly" });
  });

  it("round-trips its own bundled envelope through validation", () => {
    const envelope = getBundledPublicOffersPayloadEnvelope();
    expect(validatePublicOffersOtaEnvelope(envelope).valid).toBe(true);
  });

  it("infers reset cadence and per-window limits for bundled recurring credits", () => {
    const offers = getActivePublicOffers();
    expect(offers.find((offer) => offer.id === "pub:amex-platinum-lululemon-credit")).toMatchObject({
      period: "quarterly",
      periodLimit: 75,
    });
    expect(offers.find((offer) => offer.id === "pub:chase-sapphire-reserve-stubhub-credit")).toMatchObject({
      period: "semiannual",
      periodLimit: 150,
    });
    expect(offers.find((offer) => offer.id === "pub:amex-platinum-digital-entertainment-credit")).toMatchObject({
      period: "monthly",
      periodLimit: 25,
    });
    expect(offers.find((offer) => offer.id === "pub:citi-aadvantage-globe-turo-credit")).toMatchObject({
      fixedValue: 30,
      maxReward: 240,
      period: "annual",
      periodLimit: 240,
    });
    const platinumUber = offers.find((offer) => offer.id === "pub:amex-platinum-uber-cash");
    const platinumDecemberUber = offers.find((offer) => offer.id === "pub:amex-platinum-uber-cash-december-bonus-2026");
    expect(platinumUber).toMatchObject({
      fixedValue: 15,
      maxReward: 180,
      period: "monthly",
      periodLimit: 15,
    });
    expect(platinumDecemberUber).toMatchObject({
      fixedValue: 20,
      maxReward: 20,
      startsAt: "2026-12-01",
      expiresAt: "2026-12-31",
      period: "once",
    });
    expect(platinumUber.maxReward + platinumDecemberUber.maxReward).toBe(200);
    for (const id of ["pub:amex-platinum-clear-plus-credit", "pub:amex-business-platinum-clear-plus-credit"]) {
      expect(offers.find((offer) => offer.id === id)).toMatchObject({
        fixedValue: 219,
        period: "annual",
        periodLimit: 219,
      });
    }
    for (const id of ["pub:amex-green-clear-plus-credit", "pub:amex-hilton-aspire-clear-plus-credit"]) {
      expect(offers.find((offer) => offer.id === id)).toMatchObject({
        fixedValue: 209,
        period: "annual",
        periodLimit: 209,
      });
    }
    expect(offers.find((offer) => offer.id === "pub:chase-sapphire-preferred-apple-tv")).toMatchObject({
      fixedValue: 156,
      maxReward: 156,
      period: "once",
      periodLimit: 156,
      startsAt: "2026-06-15",
      expiresAt: "2026-12-31",
    });
  });
});

describe("publicOffersCatalog validation", () => {
  it("accepts a well-formed envelope", () => {
    const result = validatePublicOffersOtaEnvelope(makeEnvelope([VALID_OFFER]));
    expect(result.valid).toBe(true);
    expect(result.count).toBe(1);
  });

  it("rejects an unsupported schema version", () => {
    const result = validatePublicOffersOtaEnvelope(makeEnvelope([VALID_OFFER], { schemaVersion: 999 }));
    expect(result.valid).toBe(false);
    expect(result.reason).toBe("unsupported_schema_version");
  });

  it("rejects a future generatedAt", () => {
    const future = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    const result = validatePublicOffersOtaEnvelope(makeEnvelope([VALID_OFFER], { generatedAt: future }));
    expect(result.valid).toBe(false);
    expect(result.reason).toBe("generated_at_in_future");
  });

  it("rejects a stale generatedAt", () => {
    const stale = new Date(Date.now() - 365 * 24 * 60 * 60 * 1000).toISOString();
    const result = validatePublicOffersOtaEnvelope(makeEnvelope([VALID_OFFER], { generatedAt: stale }));
    expect(result.valid).toBe(false);
    expect(result.reason).toBe("generated_at_stale");
  });

  it("rejects offers with no value field", () => {
    const noValue = { ...VALID_OFFER, percentBack: undefined, fixedValue: undefined };
    const result = validatePublicOffersOtaEnvelope(makeEnvelope([noValue]));
    expect(result.valid).toBe(false);
  });

  it("rejects ids that do not use the public-offer prefix", () => {
    const result = validatePublicOffersOtaEnvelope(makeEnvelope([{ ...VALID_OFFER, id: "test-merchant" }]));
    expect(result.valid).toBe(false);
  });

  it("rejects offers with neither merchant nor category", () => {
    const noTarget = { ...VALID_OFFER, merchantName: undefined, category: undefined };
    const result = validatePublicOffersOtaEnvelope(makeEnvelope([noTarget]));
    expect(result.valid).toBe(false);
  });

  it("rejects an unknown category", () => {
    const badCategory = { ...VALID_OFFER, category: "rocket-fuel" };
    const result = validatePublicOffersOtaEnvelope(makeEnvelope([badCategory]));
    expect(result.valid).toBe(false);
  });

  it("accepts valid reset metadata", () => {
    const result = validatePublicOffersOtaEnvelope(makeEnvelope([{
      ...VALID_OFFER,
      startsAt: "2026-06-01",
      expiresAt: "2026-06-30",
      period: "weekly",
      periodLimit: 10,
    }]));
    expect(result.valid).toBe(true);
  });

  it("rejects invalid reset metadata", () => {
    expect(validatePublicOffersOtaEnvelope(makeEnvelope([{ ...VALID_OFFER, period: "whenever" }])).valid).toBe(false);
    expect(validatePublicOffersOtaEnvelope(makeEnvelope([{ ...VALID_OFFER, startsAt: "2026-07-01", expiresAt: "2026-06-30" }])).valid).toBe(false);
  });

  it("rejects duplicate ids", () => {
    const result = validatePublicOffersOtaEnvelope(makeEnvelope([VALID_OFFER, { ...VALID_OFFER }]));
    expect(result.valid).toBe(false);
  });

  it("rejects a negative numeric field", () => {
    const negative = { ...VALID_OFFER, maxReward: -5 };
    const result = validatePublicOffersOtaEnvelope(makeEnvelope([negative]));
    expect(result.valid).toBe(false);
  });

  it("rejects malformed card matchers", () => {
    const result = validatePublicOffersOtaEnvelope(makeEnvelope([{ ...VALID_OFFER, cardMatchers: [{ names: [] }] }]));
    expect(result.valid).toBe(false);
  });
});

describe("publicOffersCatalog injection", () => {
  it("hot-swaps the runtime set when a valid payload is injected", () => {
    expect(injectOTAPublicOffers(makeEnvelope([VALID_OFFER]))).toBe(true);
    const offers = getActivePublicOffers();
    expect(offers).toHaveLength(1);
    expect(offers[0].id).toBe("pub:test-merchant");
  });

  it("keeps the bundled set when an invalid payload is injected", () => {
    const before = getActivePublicOffers();
    expect(injectOTAPublicOffers(makeEnvelope([{ id: "pub:bad" }]))).toBe(false);
    expect(getActivePublicOffers()).toEqual(before);
  });

  it("falls back to bundled offers when the envelope is invalid", () => {
    const fallback = getPublicOffersWithBundledFallback({ schemaVersion: 999 });
    expect(fallback).toEqual(getActivePublicOffers());
  });
});

describe("publicOffersCatalog vault matching", () => {
  it("uses row-level Merrill matchers without confusing Premium Rewards and Elite", () => {
    const matches = getCatalogOfferMatchesForCards([
      { id: "merrill-premium", institution: "Merrill Edge", name: "Premium Rewards Visa Signature" },
      { id: "merrill-elite", institution: "Merrill", name: "Premium Rewards Elite Visa Infinite" },
      { id: "merrill-customized", institution: "Merrill Lynch", name: "Customized Cash Rewards Visa Signature" },
    ]);
    const idsFor = (cardId) => matches.filter((offer) => offer.matchedCardId === cardId).map((offer) => offer.id);

    expect(idsFor("merrill-premium")).toEqual([
      "pub:bofa-premium-rewards-airline-incidental-credit",
      "pub:bofa-premium-rewards-trusted-traveler-credit",
    ]);
    expect(idsFor("merrill-elite")).toEqual([
      "pub:bofa-premium-rewards-elite-lifestyle-credit",
      "pub:bofa-premium-rewards-elite-airline-incidental-credit",
      "pub:bofa-premium-rewards-elite-trusted-traveler-credit",
    ]);
    expect(idsFor("merrill-customized")).toEqual([]);
  });

  it("uses data-only product phrases to keep new consumer offers off business variants", () => {
    const matches = getCatalogOfferMatchesForCards([
      { id: "southwest-plus", institution: "Chase", name: "Southwest Rapid Rewards Plus" },
      { id: "southwest-priority", institution: "Chase", name: "Southwest Rapid Rewards Priority" },
      { id: "southwest-business", institution: "Chase", name: "Southwest Rapid Rewards Premier Business" },
      { id: "delta-consumer", institution: "American Express", name: "Delta SkyMiles Gold American Express Card" },
      { id: "delta-business", institution: "American Express", name: "Delta SkyMiles Gold Business American Express Card" },
      { id: "platinum-consumer", institution: "American Express", name: "American Express Platinum Card" },
      { id: "platinum-business", institution: "American Express", name: "American Express Business Platinum Card" },
    ]);
    const idsByCard = new Map(matches.map((offer) => [`${offer.id}:${offer.matchedCardId}`, true]));

    expect(idsByCard.has("pub:chase-southwest-plus-instacart-credit:southwest-plus")).toBe(true);
    expect(idsByCard.has("pub:chase-southwest-plus-instacart-credit:southwest-priority")).toBe(false);
    expect(idsByCard.has("pub:chase-southwest-priority-instacart-credit:southwest-priority")).toBe(true);
    expect(idsByCard.has("pub:chase-southwest-priority-instacart-credit:southwest-plus")).toBe(false);
    expect(idsByCard.has("pub:chase-southwest-plus-doordash-nonrestaurant-credit:southwest-plus")).toBe(true);
    expect(idsByCard.has("pub:chase-southwest-priority-doordash-nonrestaurant-credit:southwest-priority")).toBe(true);
    expect(matches.filter((offer) => offer.id.startsWith("pub:chase-southwest-")).every((offer) => offer.matchedCardCount === 1)).toBe(true);
    expect(matches.some((offer) => offer.id.startsWith("pub:chase-southwest-") && offer.matchedCardId === "southwest-business")).toBe(false);
    expect(idsByCard.has("pub:amex-delta-gold-stays-credit:delta-consumer")).toBe(true);
    expect(idsByCard.has("pub:amex-delta-gold-stays-credit:delta-business")).toBe(false);
    expect(idsByCard.has("pub:amex-delta-gold-business-stays-credit:delta-business")).toBe(true);
    expect(idsByCard.has("pub:amex-platinum-uber-cash:platinum-consumer")).toBe(true);
    expect(idsByCard.has("pub:amex-platinum-uber-cash:platinum-business")).toBe(false);
  });

  it("keeps the Triple Cash software credit on the explicit business product", () => {
    const matches = getCatalogOfferMatchesForCards([
      { id: "triple-cash-business", institution: "U.S. Bank", name: "U.S. Bank Triple Cash Rewards Visa Business Card" },
      { id: "cash-plus-personal", institution: "U.S. Bank", name: "U.S. Bank Cash+ Visa Signature Card" },
    ]);

    expect(matches.some((offer) => offer.id === "pub:us-bank-triple-cash-software-credit" && offer.matchedCardId === "triple-cash-business")).toBe(true);
    expect(matches.some((offer) => offer.id === "pub:us-bank-triple-cash-software-credit" && offer.matchedCardId === "cash-plus-personal")).toBe(false);
  });

  it("shows the limited Apple TV subscription only for Sapphire Preferred", () => {
    const matches = getCatalogOfferMatchesForCards([
      { id: "preferred", institution: "Chase", name: "Chase Sapphire Preferred" },
      { id: "reserve", institution: "Chase", name: "Chase Sapphire Reserve" },
    ]);

    expect(matches.some((offer) => offer.id === "pub:chase-sapphire-preferred-apple-tv" && offer.matchedCardId === "preferred")).toBe(true);
    expect(matches.some((offer) => offer.id === "pub:chase-sapphire-preferred-apple-tv" && offer.matchedCardId === "reserve")).toBe(false);
  });

  it("preserves vault matching while withholding unbound offers from browse", () => {
    const offer = {
      ...VALID_OFFER,
      id: "pub:test-sapphire",
      title: "Test Sapphire Promo",
      cardMatchers: [{ issuer: "Chase", names: ["Sapphire Preferred"] }],
    };
    expect(injectOTAPublicOffers(makeEnvelope([offer]))).toBe(true);
    const cards = [
      { id: "card-1", institution: "Chase", name: "Chase Sapphire Preferred" },
      { id: "card-2", institution: "American Express", name: "American Express Gold Card" },
    ];
    expect(getPublicOfferVaultMatches(getActivePublicOffers()[0], cards)).toEqual([
      expect.objectContaining({ id: "card-1" }),
    ]);
    expect(getBrowseablePublicOffersForCards(cards)).toEqual([]);
  });

  it("includes the bundled Freedom DoorDash public perk for demo-style cards", () => {
    const matches = getCatalogOfferMatchesForCards([
      { id: "demo-card-1", institution: "Chase", name: "Freedom Unlimited", nickname: "Freedom" },
      { id: "demo-card-2", institution: "Capital One", name: "SavorOne Cash Rewards", nickname: "SavorOne" },
    ]);
    expect(matches.some((offer) => offer.id === "pub:chase-freedom-doordash-quarterly-nonrestaurant-credit")).toBe(true);
  });

  it("withholds all travel credits until exact record evidence is bound", () => {
    const matches = getBrowseablePublicOffersForCards([
      { id: "card-1", institution: "Chase", name: "Chase Sapphire Reserve" },
      { id: "card-2", institution: "Wells Fargo", name: "Wells Fargo Autograph Journey Card" },
      { id: "card-3", institution: "American Express", name: "American Express Green Card" },
    ], new Date("2026-07-27T12:00:00Z"));
    const ids = new Set(matches.map((offer) => offer.id));

    expect(ids.has("pub:chase-sapphire-reserve-annual-travel-credit")).toBe(false);
    expect(ids.has("pub:chase-sapphire-reserve-trusted-traveler-credit")).toBe(false);
    expect(ids.has("pub:wells-fargo-autograph-journey-airline-credit")).toBe(false);
    expect(ids.has("pub:amex-green-clear-plus-credit")).toBe(false);
  });

  it("does not show product-specific offers for generic Plaid card names", () => {
    const offer = {
      ...VALID_OFFER,
      id: "pub:test-reserve",
      title: "Test Reserve Promo",
      cardMatchers: [{ issuer: "Chase", names: ["Sapphire Reserve"] }],
    };
    expect(injectOTAPublicOffers(makeEnvelope([offer]))).toBe(true);
    expect(getBrowseablePublicOffersForCards([{ id: "card-1", institution: "Chase", name: "CARD 1234" }])).toEqual([]);
  });

  it("does not unlock broad product-name false positives", () => {
    const platinumOffer = {
      ...VALID_OFFER,
      id: "pub:test-amex-platinum",
      title: "Test Platinum Promo",
      cardMatchers: [{ issuer: "American Express", names: ["American Express Platinum", "Amex Platinum", "Platinum Card"] }],
    };
    expect(injectOTAPublicOffers(makeEnvelope([platinumOffer]))).toBe(true);
    expect(getBrowseablePublicOffersForCards([{ id: "card-1", institution: "American Express", name: "Delta SkyMiles Platinum American Express Card" }])).toEqual([]);
  });

  it("hides expired public offers from browse", () => {
    const offer = {
      ...VALID_OFFER,
      id: "pub:test-expired",
      title: "Test Expired Promo",
      expiresAt: "2025-01-01",
      cardMatchers: [{ issuer: "Chase", names: ["Sapphire Preferred"] }],
    };
    expect(injectOTAPublicOffers(makeEnvelope([offer]))).toBe(true);
    expect(getBrowseablePublicOffersForCards([{ id: "card-1", institution: "Chase", name: "Sapphire Preferred" }], new Date("2026-05-27T12:00:00Z"))).toEqual([]);
  });

  it("hides public offers before their start date", () => {
    const offer = {
      ...VALID_OFFER,
      id: "pub:test-future",
      title: "Test Future Promo",
      startsAt: "2026-07-01",
      cardMatchers: [{ issuer: "Chase", names: ["Sapphire Preferred"] }],
    };
    expect(injectOTAPublicOffers(makeEnvelope([offer]))).toBe(true);
    expect(getBrowseablePublicOffersForCards([{ id: "card-1", institution: "Chase", name: "Sapphire Preferred" }], new Date("2026-06-27T12:00:00Z"))).toEqual([]);
  });
});
