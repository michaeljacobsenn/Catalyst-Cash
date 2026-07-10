import { describe, expect, it } from "vitest";

import { MERCHANT_DATABASE, getBundledMerchantPayloadEnvelope } from "./merchantDatabase.js";

describe("merchant database recurring coverage", () => {
  it("bundles common recurring merchants named by the deterministic detector", () => {
    const ids = new Set(MERCHANT_DATABASE.map(merchant => merchant.id));
    for (const id of [
      "siriusxm",
      "patreon",
      "substack",
      "github",
      "nordvpn",
      "expressvpn",
      "duolingo",
      "headspace",
      "strava",
    ]) {
      expect(ids.has(id), `${id} should be bundled`).toBe(true);
    }
  });

  it("publishes the expanded catalog through the existing OTA envelope", () => {
    const envelope = getBundledMerchantPayloadEnvelope();
    expect(envelope.merchantVersion).toBe("2026-07-09.1");
    expect(envelope.payload.MERCHANT_DATABASE).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: "siriusxm", category: "streaming" })])
    );
  });
});
