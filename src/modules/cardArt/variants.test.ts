import { afterEach, describe, expect, it } from "vitest";

import { getCardArt, injectOTACardArt, resetCardArtToBundled } from "./index.js";

afterEach(() => resetCardArtToBundled());

describe("variant card art", () => {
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
