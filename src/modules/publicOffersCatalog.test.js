import { afterEach, describe, expect, it } from "vitest";

import {
  getActivePublicOffers,
  getBrowseablePublicOffersForCards,
  getBundledPublicOffersPayloadEnvelope,
  getPublicOffersWithBundledFallback,
  formatPublicOfferTitle,
  injectOTAPublicOffers,
  PUBLIC_OFFERS_PAYLOAD_SCHEMA_VERSION,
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
};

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
  it("shows active offers only when a vault card matches the issuer and product", () => {
    const offer = {
      ...VALID_OFFER,
      id: "pub:test-sapphire",
      title: "Test Sapphire Promo",
      cardMatchers: [{ issuer: "Chase", names: ["Sapphire Preferred"] }],
    };
    expect(injectOTAPublicOffers(makeEnvelope([offer]))).toBe(true);
    const matches = getBrowseablePublicOffersForCards([
      { id: "card-1", institution: "Chase", name: "Chase Sapphire Preferred" },
      { id: "card-2", institution: "American Express", name: "American Express Gold Card" },
    ]);
    expect(matches).toHaveLength(1);
    expect(matches[0].matchedCardId).toBe("card-1");
  });

  it("includes the bundled Freedom DoorDash public perk for demo-style cards", () => {
    const matches = getBrowseablePublicOffersForCards([
      { id: "demo-card-1", institution: "Chase", name: "Freedom Unlimited", nickname: "Freedom" },
      { id: "demo-card-2", institution: "Capital One", name: "SavorOne Cash Rewards", nickname: "SavorOne" },
    ], new Date("2026-05-27T12:00:00Z"));
    expect(matches.some((offer) => offer.id === "pub:chase-freedom-doordash-quarterly-nonrestaurant-credit")).toBe(true);
  });

  it("includes newly verified bundled travel credits for matching premium cards", () => {
    const matches = getBrowseablePublicOffersForCards([
      { id: "card-1", institution: "Chase", name: "Chase Sapphire Reserve" },
      { id: "card-2", institution: "Wells Fargo", name: "Wells Fargo Autograph Journey Card" },
      { id: "card-3", institution: "American Express", name: "American Express Green Card" },
    ], new Date("2026-06-01T12:00:00Z"));
    const ids = new Set(matches.map((offer) => offer.id));

    expect(ids.has("pub:chase-sapphire-reserve-annual-travel-credit")).toBe(true);
    expect(ids.has("pub:chase-sapphire-reserve-trusted-traveler-credit")).toBe(true);
    expect(ids.has("pub:wells-fargo-autograph-journey-airline-credit")).toBe(true);
    expect(ids.has("pub:amex-green-clear-plus-credit")).toBe(true);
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
