import { afterEach, describe, expect, it } from "vitest";

import {
  PUBLIC_OFFERS_PAYLOAD_SCHEMA_VERSION,
  getActivePublicOffers,
  getBrowseablePublicOffersForCards,
  injectOTAPublicOffers,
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
  verifiedAt: "2026-07-26",
  evidenceScope: "official-card-benefit-terms",
  evidenceStatus: "VERIFIED",
};

describe("publicOffersCatalog extended matcher compatibility", () => {
  it("preserves validated payload display casing verbatim", () => {
    const offer = {
      ...VALID_OFFER,
      title: "chatgpt business credit",
      displayTitle: "ChatGPT Business Credit",
      merchantName: "NEXUS",
      cardName: "BECU Visa",
    };
    expect(injectOTAPublicOffers(makeEnvelope([offer]))).toBe(true);
    expect(getActivePublicOffers()[0]).toMatchObject({
      title: "ChatGPT Business Credit",
      displayTitle: "ChatGPT Business Credit",
      merchantName: "NEXUS",
      cardName: "BECU Visa",
    });
  });

  it("supports exact names and exclusions without sibling-product collisions", () => {
    const offers = [
      {
        ...VALID_OFFER,
        id: "pub:test-premium-rewards",
        title: "Premium Rewards test",
        cardMatchers: [{
          issuer: "Bank of America",
          exactNames: ["Bank of America Premium Rewards"],
          excludedTokens: ["elite"],
        }],
      },
      {
        ...VALID_OFFER,
        id: "pub:test-southwest-premier",
        title: "Southwest Premier test",
        cardMatchers: [{
          issuer: "Chase",
          exactNames: ["Southwest Rapid Rewards Premier"],
          excludedNames: ["Southwest Rapid Rewards Premier Business"],
        }],
      },
      {
        ...VALID_OFFER,
        id: "pub:test-sapphire-reserve",
        title: "Sapphire Reserve test",
        cardMatchers: [{
          issuer: "Chase",
          exactNames: ["Chase Sapphire Reserve"],
          excludedTokens: ["business"],
        }],
      },
    ];
    expect(injectOTAPublicOffers(makeEnvelope(offers))).toBe(true);

    const matches = getBrowseablePublicOffersForCards([
      { id: "premium", institution: "Bank of America", name: "Bank of America Premium Rewards" },
      { id: "premium-elite", institution: "Bank of America", name: "Bank of America Premium Rewards Elite" },
      { id: "southwest-premier", institution: "Chase", name: "Southwest Rapid Rewards Premier" },
      { id: "southwest-premier-business", institution: "Chase", name: "Southwest Rapid Rewards Premier Business" },
      { id: "sapphire-reserve", institution: "Chase", name: "Chase Sapphire Reserve" },
      { id: "sapphire-reserve-business", institution: "Chase", name: "Chase Sapphire Reserve for Business" },
    ], new Date("2026-07-27T12:00:00Z"));

    expect(matches.map((offer) => [offer.id, offer.matchedCardId])).toEqual([
      ["pub:test-premium-rewards", "premium"],
      ["pub:test-southwest-premier", "southwest-premier"],
      ["pub:test-sapphire-reserve", "sapphire-reserve"],
    ]);
  });

  it("rejects unknown matcher audiences and malformed exclusions", () => {
    expect(validatePublicOffersOtaEnvelope(makeEnvelope([{
      ...VALID_OFFER,
      cardMatchers: [{ issuer: "Chase", audience: "consumer" }],
    }])).valid).toBe(false);
    expect(validatePublicOffersOtaEnvelope(makeEnvelope([{
      ...VALID_OFFER,
      cardMatchers: [{ issuer: "Chase", excludedTokens: ["small business"] }],
    }])).valid).toBe(false);
    expect(validatePublicOffersOtaEnvelope(makeEnvelope([{
      ...VALID_OFFER,
      displayTitle: " ChatGPT Business Credit",
    }])).valid).toBe(false);
  });
});
