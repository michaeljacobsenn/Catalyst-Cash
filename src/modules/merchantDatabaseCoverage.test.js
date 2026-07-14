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
    expect(envelope.merchantVersion).toMatch(/^\d{4}-\d{2}-\d{2}\.\d+$/);
    expect(envelope.payload.MERCHANT_DATABASE).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: "siriusxm", category: "streaming" })])
    );
  });

  it("bundles the audited merchant swatches and supported category corrections", () => {
    expect(MERCHANT_DATABASE).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: "gemini", category: "catch-all", color: "#3186FF" }),
      expect.objectContaining({ id: "perplexity", category: "catch-all", color: "#20808D" }),
      expect.objectContaining({ id: "copilot", category: "catch-all", color: "#272320" }),
      expect.objectContaining({ id: "midjourney", category: "catch-all", color: "#000000" }),
      expect.objectContaining({ id: "new_york_times", category: "catch-all", color: "#1A1A1A" }),
      expect.objectContaining({ id: "wall_street_journal", category: "catch-all", color: "#1C1C21" }),
      expect.objectContaining({ id: "washington_post", category: "catch-all", color: "#231F20" }),
      expect.objectContaining({ id: "box", category: "catch-all", color: "#0061D5" }),
      expect.objectContaining({ id: "nintendo", category: "catch-all", color: "#ED1C24" }),
      expect.objectContaining({ id: "onedrive", category: "catch-all", color: "#4894FE" }),
      expect.objectContaining({ id: "usaa", category: "catch-all", color: "#0D2F4C" }),
      expect.objectContaining({ id: "live_nation", category: "entertainment" }),
      expect.objectContaining({ id: "staples", category: "office_supply" }),
      expect.objectContaining({ id: "fedex_office", category: "shipping" }),
      expect.objectContaining({ id: "att", category: "utilities" }),
    ]));
  });
});
