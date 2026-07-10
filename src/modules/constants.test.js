import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

import { INSTITUTIONS } from "./constants.js";
import { DEFAULT_CATALOG, getIssuerCards } from "./issuerCards.js";

describe("INSTITUTIONS issuer picker list", () => {
  it("is alphabetically sorted with Other pinned last", () => {
    expect(INSTITUTIONS[INSTITUTIONS.length - 1]).toBe("Other");
    const names = INSTITUTIONS.slice(0, -1);
    const sorted = [...names].sort((a, b) => a.localeCompare(b));
    expect(names).toEqual(sorted);
  });

  it("has no duplicate entries", () => {
    expect(new Set(INSTITUTIONS).size).toBe(INSTITUTIONS.length);
  });

  it("covers every issuer that has a card list in the catalog", () => {
    // A card catalog issuer missing from the picker makes its cards
    // unreachable through manual add.
    const missing = Object.keys(DEFAULT_CATALOG.issuers).filter(
      issuer => !INSTITUTIONS.includes(issuer)
    );
    expect(missing).toEqual([]);
  });

  it("keeps every card-art product reachable unless it is explicitly discontinued", async () => {
    const catalog = JSON.parse(await readFile("public/data/catalog.json", "utf8"));
    const issuerEntries = Object.values(DEFAULT_CATALOG.issuers);
    const cardRecords = Object.keys(DEFAULT_CATALOG.issuers).flatMap(issuer => getIssuerCards(issuer, DEFAULT_CATALOG));
    const reachable = new Set(cardRecords.filter(card => card.status !== "discontinued").map(card => card.name));
    const discontinued = new Set([
      ...issuerEntries.flatMap(entry => entry.discontinued || []),
      ...cardRecords.filter(card => card.status === "discontinued").map(card => card.name),
    ]);
    const unreachableActiveArt = Object.keys(catalog.CARD_ART || {}).filter(
      cardName => !reachable.has(cardName) && !discontinued.has(cardName)
    );

    expect(unreachableActiveArt).toEqual([]);
    expect(discontinued.has("X1 Card")).toBe(true);
  });

  it("provides product lists for every supported credit union issuer", () => {
    const creditUnions = [
      "Alliant Credit Union",
      "BECU",
      "First Tech FCU",
      "SchoolsFirst FCU",
      "State Employees' CU",
    ];

    creditUnions.forEach((issuer) => {
      expect(DEFAULT_CATALOG.issuers[issuer]?.personal.length, issuer).toBeGreaterThan(0);
    });
  });
});
