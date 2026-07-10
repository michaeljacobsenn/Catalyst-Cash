import { describe, expect, it } from "vitest";

import { getCatalogArtCoverageKeys } from "./coverageModel.mjs";

describe("card-art coverage model", () => {
  it("does not inflate the denominator with variants or abstract inheritance parents", () => {
    expect(getCatalogArtCoverageKeys({
      Parent: { currency: "CASH", "catch-all": 1 },
      Variant: { variantOf: "Parent" },
      "Internal family": { abstract: true, currency: "CASH", "catch-all": 1 },
    })).toEqual(["Parent"]);
  });
});
