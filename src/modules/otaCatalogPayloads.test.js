import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

import {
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

// Loads the actually-published catalog so the embedded CANCELLATION_LINKS and
// NEGOTIATION_TEMPLATES payloads are verified end-to-end against the real OTA
// inject functions (the same calls syncOTAData makes against payload.* keys).
const CATALOG_PATH = path.resolve(process.cwd(), "site/data/catalog.json");
const catalog = JSON.parse(fs.readFileSync(CATALOG_PATH, "utf8"));

afterEach(() => {
  resetCancellationLinksToBundled();
  resetNegotiationTemplatesToBundled();
  resetPublicOffersToBundled();
  resetPublicWelcomeBonusesToBundled();
  resetCardArtToBundled();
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
    const applied = injectOTANegotiationTemplates(catalog.NEGOTIATION_TEMPLATES);
    expect(applied).toBe(true);
    expect(getActiveNegotiableMerchants().length).toBe(catalog.NEGOTIATION_TEMPLATES.length);
    // A known negotiable merchant still matches after applying the published set.
    const match = getNegotiableMerchant("Comcast Xfinity autopay");
    expect(match).not.toBeNull();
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
