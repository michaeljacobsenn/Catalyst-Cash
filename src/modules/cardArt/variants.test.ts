import { afterEach, describe, expect, it } from "vitest";
import { readFile } from "node:fs/promises";

import { getCardArt, injectOTACardArt, resetCardArtToBundled } from "./index.js";

afterEach(() => resetCardArtToBundled());

const OWNER_CARD_ART_CASES = [
  ["American Express Blue Biz Plus", "American Express Blue Business Plus Card"],
  ["American Express Blue Cash Everyday", "American Express Blue Cash Everyday Card"],
  ["Delta SkyMiles Gold Business", "Delta SkyMiles Gold Business American Express Card"],
  ["Marriott Bonvoy Business", "Marriott Bonvoy Business American Express Card"],
  ["JetBlue Plus", "JetBlue Plus Card"],
  ["Quicksilver Cash Rewards", "Quicksilver Cash Rewards"],
  ["SavorOne Cash Rewards", "SavorOne Cash Rewards"],
  ["Venture Rewards", "Venture Rewards"],
  ["Amazon Visa", "Amazon Visa"],
  ["Chase Freedom Flex", "Chase Freedom Flex"],
  ["Chase Freedom Unlimited", "Chase Freedom Unlimited"],
  ["Chase Sapphire Preferred", "Chase Sapphire Preferred"],
  ["Citi Custom Cash", "Citi Custom Cash Card"],
  ["Citi Strata Premier", "Citi Strata Premier Card"],
  ["Discover it Cash Back", "Discover it Cash Back"],
  ["Discover it Miles", "Discover it Miles"],
] as const;

describe("variant card art", () => {
  it("lets newer OTA art replace an app-bundled offline seed", () => {
    expect(injectOTACardArt({
      "Chase Freedom Unlimited": {
        slug: "chase-freedom-unlimited-newer",
        path: "/img/card-art/chase-freedom-unlimited-newer.123456789abc.webp",
        retinaPath: "/img/card-art/chase-freedom-unlimited-newer.123456789abc@2x.webp",
        bundled: false,
        aspect: 1.584,
        orientation: "landscape",
        accent: "#174870",
        source: "https://www.chase.com/personal/credit-cards/freedom/unlimited",
        sourcedAt: "2026-07-16",
      },
    })).toBe(true);

    expect(getCardArt("Chase Freedom Unlimited")).toMatchObject({
      bundled: false,
      src: "https://catalystcash.app/img/card-art/chase-freedom-unlimited-newer.123456789abc.webp",
      fallbackSrc: expect.stringContaining("/assets/card-art/chase-freedom-unlimited"),
    });
  });

  it("bundles an exact local fallback for every card label observed in the owner's live Vault", () => {
    for (const [vaultLabel, cardKey] of OWNER_CARD_ART_CASES) {
      expect(getCardArt(vaultLabel), vaultLabel).toMatchObject({
        cardKey,
        bundled: true,
        src: expect.stringContaining("/assets/card-art/"),
      });
    }
  });

  it("keeps every owner card mapped after the production OTA manifest takes authority", async () => {
    const envelope = JSON.parse(await readFile("public/data/catalog.json", "utf8"));
    expect(injectOTACardArt(envelope.CARD_ART)).toBe(true);

    for (const [vaultLabel, cardKey] of OWNER_CARD_ART_CASES) {
      const expectedEntry = envelope.CARD_ART[cardKey];
      expect(getCardArt(vaultLabel), vaultLabel).toMatchObject({
        cardKey,
        bundled: expectedEntry.bundled,
        src: expectedEntry.bundled
          ? expect.stringContaining("/assets/card-art/")
          : expect.stringContaining("https://catalystcash.app/img/card-art/"),
        ...(expectedEntry.bundled ? {} : { fallbackSrc: expect.stringContaining("/assets/card-art/") }),
      });
    }
  });

  it("resolves Merrill Vault labels to matching Bank of America OTA art", async () => {
    const envelope = JSON.parse(await readFile("public/data/catalog.json", "utf8"));
    expect(injectOTACardArt(envelope.CARD_ART)).toBe(true);

    expect(getCardArt({ institution: "Merrill", name: "Customized Cash Rewards Visa Signature" })).toMatchObject({
      cardKey: "Bank of America Customized Cash Rewards credit card",
      bundled: false,
      src: expect.stringContaining("https://catalystcash.app/img/card-art/bank-of-america-customized-cash-rewards-credit-card"),
    });
    expect(getCardArt({ institution: "Merrill Lynch", name: "Unlimited Cash Rewards Visa Signature" })).toMatchObject({
      cardKey: "Bank of America Unlimited Cash Rewards credit card",
      bundled: false,
      src: expect.stringContaining("https://catalystcash.app/img/card-art/bank-of-america-unlimited-cash-rewards-credit-card"),
    });
  });

  it("resolves the short Discover it name to the Cash Back card art", () => {
    expect(injectOTACardArt({
      "Discover it Cash Back": {
        slug: "discover-it-cash-back",
        path: "/img/card-art/discover-it-cash-back.123456789abc.webp",
        retinaPath: "/img/card-art/discover-it-cash-back.123456789abc@2x.webp",
        bundled: false,
        aspect: 1.587,
        orientation: "landscape",
        accent: "#1769AA",
        source: "https://www.discover.com/company/newsroom/media-downloads/",
        sourcedAt: "2026-07-16",
      },
    })).toBe(true);

    expect(getCardArt("Discover it")).toMatchObject({
      cardKey: "Discover it Cash Back",
      bundled: false,
      src: "https://catalystcash.app/img/card-art/discover-it-cash-back.123456789abc.webp",
      fallbackSrc: expect.stringContaining("/assets/card-art/discover-it-cash-back"),
    });
  });

  it("falls back through variantOf when the variant has no distinct face", () => {
    expect(injectOTACardArt({
      "The Platinum Card from American Express": {
        slug: "amex-platinum-parent",
        path: "/img/card-art/amex-platinum-parent.123456789abc.webp",
        retinaPath: "/img/card-art/amex-platinum-parent.123456789abc@2x.webp",
        bundled: false,
        aspect: 1.579,
        orientation: "landscape",
        accent: "#B9B6B4",
        source: "https://www.americanexpress.com/us/credit-cards/card/platinum/",
        sourcedAt: "2026-07-10",
      },
    })).toBe(true);

    expect(getCardArt("Charles Schwab Platinum Card")).toMatchObject({
      cardKey: "The Platinum Card from American Express",
      src: "https://catalystcash.app/img/card-art/amex-platinum-parent.123456789abc.webp",
    });
  });
});
