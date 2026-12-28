import fs from "node:fs";
import { describe, expect, it } from "vitest";

import { rowFacts } from "../shared/catalogRowFacts.js";
import { rowCheckedAt } from "../shared/catalogRowFreshness.js";
import { buildDailyCatalogStart } from "./build-daily-catalog-start.mjs";
import { DAILY_START_CORRECTIONS, correctedStartCards } from "./daily-catalog-start-corrections.mjs";

const { REWARDS_CATALOG } = JSON.parse(fs.readFileSync(new URL("../site/data/catalog.json", import.meta.url), "utf8"));
const names = Object.keys(DAILY_START_CORRECTIONS);

describe("limits recorded in the first daily catalog", () => {
  it("changes exactly the named cards and nothing else in the catalog", async () => {
    const { content } = await buildDailyCatalogStart();
    const changed = Object.keys(REWARDS_CATALOG).filter((name) => JSON.stringify(content.REWARDS_CATALOG[name]) !== JSON.stringify(REWARDS_CATALOG[name]));
    expect(changed.sort()).toEqual([...names].sort());
    expect(Object.keys(content.REWARDS_CATALOG)).toEqual(Object.keys(REWARDS_CATALOG));
  });

  it("puts each limit where a reader is asked about it", async () => {
    const { content: { REWARDS_CATALOG: cards } } = await buildDailyCatalogStart();
    const fact = (name, path) => rowFacts("REWARDS_CATALOG", cards[name]).find((entry) => entry.path === path);
    expect(fact("American Express Business Gold Card", "highest-spend").limits).toEqual([150000]);
    expect(fact("American Express Business Gold Card", "catch-all").limits).toBeUndefined();
    expect(cards["Venture X Business"]).not.toHaveProperty("travel");
    expect(cards["Venture X Business"].bonusRules.every(({ portalOnly }) => portalOnly)).toBe(true);
    expect(cards["Citi Prestige Card"]).not.toHaveProperty("travel");
  });

  it("records no limit that restarts on an account anniversary, and leaves that card unconfirmed", async () => {
    // The app reads "year" as January 1, so such a cap would promise the high rate after it is used up.
    expect(Object.values(DAILY_START_CORRECTIONS).filter(({ quote }) => /anniversary/i.test(quote))).toEqual([]);
    const { content } = await buildDailyCatalogStart();
    const name = "Ink Business Preferred";
    expect(content.REWARDS_CATALOG[name]).toEqual(REWARDS_CATALOG[name]);
    expect(rowFacts("REWARDS_CATALOG", content.REWARDS_CATALOG[name]).find(({ path }) => path === "travel").limits).toBeUndefined();
    expect(rowCheckedAt(content.ROW_FRESHNESS, "REWARDS_CATALOG", name)).toBeNull();
  });

  it("refuses a card that has moved on since its page was read", () => {
    for (const name of names) {
      for (const change of [{ source: "https://example.com" }, Object.fromEntries(Object.keys(DAILY_START_CORRECTIONS[name].was).map((field) => [field, "changed"]))]) {
        expect(() => correctedStartCards({ ...REWARDS_CATALOG, [name]: { ...REWARDS_CATALOG[name], ...change } })).toThrow(`daily_start_correction_outdated:${name}`);
      }
      const { [name]: _gone, ...others } = REWARDS_CATALOG;
      expect(() => correctedStartCards(others)).toThrow(`daily_start_correction_outdated:${name}`);
    }
  });

  it("keeps the official words behind every limit", () => {
    for (const { sourceUrl, observedAt, quote } of Object.values(DAILY_START_CORRECTIONS)) {
      expect(sourceUrl).toMatch(/^https:\/\//);
      expect(observedAt).toMatch(/^2026-\d\d-\d\d$/);
      expect(quote.length).toBeGreaterThan(30);
    }
  });
});
