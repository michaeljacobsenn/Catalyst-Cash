import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

import {
  NEGOTIABLE_MERCHANTS,
  getActiveNegotiableMerchants,
  getNegotiableMerchant,
  injectOTANegotiationTemplates,
  resetNegotiationTemplatesToBundled,
} from "./negotiation.js";
import {
  getActivePublicOffers,
  injectOTAPublicOffers,
  resetPublicOffersToBundled,
} from "./publicOffersCatalog.js";
import {
  getActivePublicWelcomeBonuses,
  injectOTAPublicWelcomeBonuses,
  resetPublicWelcomeBonusesToBundled,
} from "./publicWelcomeBonusCatalog.js";
import {
  getActiveCancellationLinks,
  getCancelUrl,
  injectOTACancellationLinks,
  resetCancellationLinksToBundled,
} from "./tabs/renewals/helpers.ts";
import {
  getActiveCardArtManifest,
  injectOTACardArt,
  resetCardArtToBundled,
} from "./cardArt/index.ts";
import {
  grantDecisionSectionRuntimeAuthorization,
  revokeAllDecisionSectionRuntimeAuthorizations,
} from "../../shared/recordCurrentnessRuntime.js";

// Loads the actually-published catalog so the embedded CANCELLATION_LINKS and
// NEGOTIATION_TEMPLATES payloads are verified end-to-end against the real OTA
// inject functions (the same calls syncOTAData makes against payload.* keys).
const PUBLIC_CATALOG_PATH = path.resolve(process.cwd(), "public/data/catalog.json");
const CATALOG_PATH = path.resolve(process.cwd(), "site/data/catalog.json");
const publicCatalog = JSON.parse(fs.readFileSync(PUBLIC_CATALOG_PATH, "utf8"));
const catalog = JSON.parse(fs.readFileSync(CATALOG_PATH, "utf8"));

const TEST_RUNTIME_AUTHORIZATION = Object.freeze({
  releaseId: "test-runtime-release",
  payloadValueHash: "a".repeat(64),
  expiresAt: "2099-01-01T00:00:00.000Z",
});

function authorizeDecisionSection(payloadKey) {
  expect(grantDecisionSectionRuntimeAuthorization({
    ...TEST_RUNTIME_AUTHORIZATION,
    payloadKey,
  })).toBe(true);
}

afterEach(() => {
  resetCancellationLinksToBundled();
  resetNegotiationTemplatesToBundled();
  resetPublicOffersToBundled();
  resetPublicWelcomeBonusesToBundled();
  resetCardArtToBundled();
  revokeAllDecisionSectionRuntimeAuthorizations();
});

describe("published catalog.json embedded OTA payloads", () => {
  it("carries embedded OTA payloads alongside REWARDS_CATALOG", () => {
    expect(catalog.REWARDS_CATALOG && typeof catalog.REWARDS_CATALOG === "object").toBe(true);
    expect(catalog.CANCELLATION_LINKS && typeof catalog.CANCELLATION_LINKS === "object").toBe(true);
    expect(Array.isArray(catalog.NEGOTIATION_TEMPLATES)).toBe(true);
    expect(Array.isArray(catalog.PUBLIC_OFFERS)).toBe(true);
    expect(Array.isArray(catalog.PUBLIC_WELCOME_BONUSES)).toBe(true);
    expect(catalog.CARD_ART && typeof catalog.CARD_ART === "object").toBe(true);
    expect(Object.keys(catalog.CANCELLATION_LINKS).length).toBeGreaterThan(0);
    expect(catalog.NEGOTIATION_TEMPLATES.length).toBeGreaterThan(0);
    expect(catalog.PUBLIC_OFFERS.length).toBeGreaterThan(0);
    expect(catalog.PUBLIC_WELCOME_BONUSES.length).toBeGreaterThan(0);
    expect(Object.keys(catalog.CARD_ART).length).toBeGreaterThan(0);
  });

  it("CANCELLATION_LINKS payload is accepted by injectOTACancellationLinks and resolves via getCancelUrl", () => {
    const applied = injectOTACancellationLinks(catalog.CANCELLATION_LINKS);
    expect(applied).toBe(true);
    expect(getActiveCancellationLinks()).toEqual({});
    expect(getCancelUrl("Netflix")).toBeNull();

    authorizeDecisionSection("CANCELLATION_LINKS");
    const active = getActiveCancellationLinks();
    expect(Object.keys(active).length).toBe(Object.keys(catalog.CANCELLATION_LINKS).length);
    // Every published link is https-only (validator guarantees this on accept).
    for (const url of Object.values(active)) {
      expect(String(url).startsWith("https://")).toBe(true);
    }
    // A well-known link resolves through the live runtime map.
    expect(getCancelUrl("Netflix")).toContain("https://");
  });

  it("NEGOTIATION_TEMPLATES payload is accepted by injectOTANegotiationTemplates and matches via getNegotiableMerchant", () => {
    const shipped = getActiveNegotiableMerchants();
    const applied = injectOTANegotiationTemplates(catalog.NEGOTIATION_TEMPLATES);
    expect(applied).toBe(true);
    // Injected scripts replace the shipped ones only once their section is authorized.
    expect(getActiveNegotiableMerchants()).toBe(shipped);

    authorizeDecisionSection("NEGOTIATION_TEMPLATES");
    expect(getActiveNegotiableMerchants().length).toBe(catalog.NEGOTIATION_TEMPLATES.length);
    // A known negotiable merchant still matches after applying the published set.
    const match = getNegotiableMerchant("Comcast Xfinity autopay");
    expect(match).not.toBeNull();
  });

  it("keeps the exact neutral negotiation corrections in source, public, and site parity", () => {
    const expectedTactics = {
      "Adobe Creative Cloud": "Open your Adobe account, select Manage plan, and review the cancellation details and any fee shown for that plan. Ask whether an account-specific alternative is available, but do not assume a discount or fee waiver; confirm the recurring total and commitment before changing plans.",
      ADT: "Use ADT's official cancellation-request form. Review your contract term and any termination charge before submitting. Ask whether an account-specific option is available, but do not assume a price match or discount.",
      "Amazon Prime": "Use Amazon's Prime membership page to review or end your membership. Check Prime for Young Adults or Prime Access only if you meet the published eligibility rules; do not assume a personalized retention offer.",
      "American Home Shield": "To cancel an American Home Shield plan agreement, call 833-706-2865. Review the agreement for state- and timing-specific fees or refunds, and ask whether any account-specific option is available; no discount or reduced service fee is guaranteed.",
    };

    expect(fs.readFileSync(PUBLIC_CATALOG_PATH)).toEqual(fs.readFileSync(CATALOG_PATH));
    for (const [merchant, tactic] of Object.entries(expectedTactics)) {
      const sourceTemplate = NEGOTIABLE_MERCHANTS.find((template) => template.merchant === merchant);
      const publicTemplate = publicCatalog.NEGOTIATION_TEMPLATES.find((template) => template.merchant === merchant);
      const siteTemplate = catalog.NEGOTIATION_TEMPLATES.find((template) => template.merchant === merchant);
      expect(sourceTemplate?.tactic).toBe(tactic);
      expect(publicTemplate).toEqual(sourceTemplate);
      expect(siteTemplate).toEqual(sourceTemplate);
    }
  });

  it("PUBLIC_OFFERS payload is accepted by injectOTAPublicOffers", () => {
    const applied = injectOTAPublicOffers(catalog.PUBLIC_OFFERS);
    expect(applied).toBe(true);
    expect(getActivePublicOffers()).toHaveLength(catalog.PUBLIC_OFFERS.length);
  });

  it("PUBLIC_WELCOME_BONUSES payload is accepted by injectOTAPublicWelcomeBonuses", () => {
    const applied = injectOTAPublicWelcomeBonuses(catalog.PUBLIC_WELCOME_BONUSES);
    expect(applied).toBe(true);
    expect(getActivePublicWelcomeBonuses()).toHaveLength(catalog.PUBLIC_WELCOME_BONUSES.length);
  });

  it("CARD_ART payload is accepted by injectOTACardArt", () => {
    const applied = injectOTACardArt(catalog.CARD_ART);
    expect(applied).toBe(true);
    expect(Object.keys(getActiveCardArtManifest()).length).toBe(Object.keys(catalog.CARD_ART).length);
    expect(getActiveCardArtManifest()["Chase Freedom Unlimited"]?.path).toContain("/img/card-art/");
    for (const discoverCard of [
      "Discover it Cash Back",
      "Discover it Miles",
      "Discover it Chrome",
      "Discover it Secured",
      "Discover it Student Cash Back",
      "Discover it Student Chrome",
      "Discover NHL Credit Card",
    ]) {
      expect(getActiveCardArtManifest()[discoverCard]?.path).toContain("/img/card-art/");
    }
  });
});
