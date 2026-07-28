import { afterEach, describe, expect, it } from "vitest";

import {
  getActivePublicOffers,
  getBrowseablePublicOffersForCards,
  isPublicOfferEvidenceCurrent,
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
  source: "https://issuer.example.test/benefits",
  verifiedAt: "2026-07-26",
  evidenceScope: "official-card-benefit-terms",
  evidenceStatus: "VERIFIED",
};

describe("publicOffersCatalog evidence gating", () => {
  it("preserves every offer while separating semantic verification from evidence debt", () => {
    const offers = getActivePublicOffers();
    const verified = offers.filter((offer) => offer.evidenceStatus === "VERIFIED");
    const debt = offers.filter((offer) => offer.evidenceStatus === "EVIDENCE_DEBT");

    expect(offers).toHaveLength(105);
    expect(verified).toHaveLength(62);
    expect(debt).toHaveLength(43);
    expect(offers.every((offer) => offer.source?.startsWith("https://"))).toBe(true);
    expect(verified.every((offer) => offer.verifiedAt === "2026-07-26" && !offer.evidenceDebtReason)).toBe(true);
    expect(debt.every((offer) => !offer.verifiedAt && Boolean(offer.evidenceDebtReason))).toBe(true);
    expect(offers.find((offer) => offer.id === "pub:amex-platinum-walmart-plus-credit")).toMatchObject({
      evidenceStatus: "EVIDENCE_DEBT",
    });
    expect(offers.find((offer) => offer.id === "pub:wells-fargo-autograph-journey-airline-credit")).toMatchObject({
      evidenceStatus: "VERIFIED",
      verifiedAt: "2026-07-26",
    });
  });

  it("keeps evidence debt and stale reviews out of the user browse surface", () => {
    const offers = getActivePublicOffers();
    const verified = offers.find((offer) => offer.id === "pub:amex-gold-dining-credit");
    const debt = offers.find((offer) => offer.id === "pub:amex-platinum-walmart-plus-credit");

    expect(isPublicOfferEvidenceCurrent(verified, new Date("2026-07-27T12:00:00.000Z"))).toBe(true);
    expect(isPublicOfferEvidenceCurrent(verified, new Date("2026-07-28T12:00:00.000Z"))).toBe(false);
    expect(isPublicOfferEvidenceCurrent(debt, new Date("2026-07-27T12:00:00.000Z"))).toBe(false);

    const browseable = getBrowseablePublicOffersForCards([{
      id: "platinum",
      institution: "American Express",
      name: "American Express Platinum Card",
    }], new Date("2026-07-27T12:00:00.000Z"));
    expect(browseable.length).toBeGreaterThan(0);
    expect(browseable.every((offer) => offer.evidenceStatus === "VERIFIED")).toBe(true);
    expect(browseable.some((offer) => offer.id === "pub:amex-platinum-walmart-plus-credit")).toBe(false);
  });

  it("accepts explicit or legacy evidence debt without a fresh date and rejects unverifiable status claims", () => {
    const debtOffer = {
      ...VALID_OFFER,
      verifiedAt: undefined,
      evidenceStatus: "EVIDENCE_DEBT",
      evidenceDebtReason: "official source is known, but the benefit-specific amount is not present in deterministic source content",
    };
    expect(validatePublicOffersOtaEnvelope(makeEnvelope([debtOffer])).valid).toBe(true);
    expect(validatePublicOffersOtaEnvelope(makeEnvelope([{
      ...debtOffer,
      evidenceStatus: "VERIFIED",
    }])).valid).toBe(false);
    const legacyDebt = {
      ...VALID_OFFER,
      source: undefined,
      verifiedAt: undefined,
      evidenceScope: undefined,
      evidenceStatus: undefined,
    };
    expect(validatePublicOffersOtaEnvelope(makeEnvelope([legacyDebt])).valid).toBe(true);
    expect(validatePublicOffersOtaEnvelope(makeEnvelope([{
      ...legacyDebt,
      source: "javascript:alert(1)",
    }])).valid).toBe(false);
  });
});
