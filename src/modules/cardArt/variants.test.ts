import { afterEach, describe, expect, it } from "vitest";
import { readFile } from "node:fs/promises";

import { getCardArt, injectOTACardArt, resetCardArtToBundled } from "./index.js";

afterEach(() => resetCardArtToBundled());

describe("variant card art", () => {
  it("resolves every card label observed in the owner's live Vault", async () => {
    const envelope = JSON.parse(await readFile("public/data/catalog.json", "utf8"));
    expect(injectOTACardArt(envelope.CARD_ART)).toBe(true);

    const expectedCards = [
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
    ] as const;

    for (const [vaultLabel, cardKey] of expectedCards) {
      expect(getCardArt(vaultLabel), vaultLabel).toMatchObject({ cardKey });
    }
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
      src: "https://catalystcash.app/img/card-art/discover-it-cash-back.123456789abc.webp",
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
