import { afterEach, describe, expect, it } from "vitest";

import {
  getActiveLoyaltyProgramCatalog,
  getBundledLoyaltyProgramCatalog,
  injectOTALoyaltyProgramCatalog,
  resetLoyaltyProgramCatalogToBundled,
} from "./loyaltyProgramCatalog.js";

afterEach(() => resetLoyaltyProgramCatalogToBundled());

describe("loyalty program catalog", () => {
  it("ships common hotel, airline, and rental programs", () => {
    const programs = getBundledLoyaltyProgramCatalog();
    expect(programs.map((program) => program.name)).toEqual(expect.arrayContaining([
      "Marriott Bonvoy",
      "World of Hyatt",
      "American Airlines AAdvantage",
      "National Emerald Club",
    ]));
  });

  it("hot-swaps a valid OTA payload and rejects malformed replacements", () => {
    expect(injectOTALoyaltyProgramCatalog([
      { id: "test-program", name: "Test Program", type: "other", currency: "TEST_POINTS", defaultCentsPerPoint: 1.2 },
    ])).toBe(true);
    expect(getActiveLoyaltyProgramCatalog()).toHaveLength(1);

    expect(injectOTALoyaltyProgramCatalog([{ id: "bad", name: "Bad", type: "unknown" }])).toBe(false);
    expect(getActiveLoyaltyProgramCatalog()[0]?.id).toBe("test-program");
  });
});
