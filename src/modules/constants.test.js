import { describe, expect, it } from "vitest";

import { INSTITUTIONS } from "./constants.js";
import { DEFAULT_CATALOG } from "./issuerCards.js";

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
});
