import { describe, expect, it } from "vitest";

import { getExcludedDebtCount, getExcludedOtherAssetCount, setAssetLiquidityExclusion } from "./model.js";

describe("other asset exclusion helpers", () => {
  it("counts excluded asset and debt source ids", () => {
    expect(getExcludedOtherAssetCount([
      { id: "asset-a", name: "A", value: 1 },
      { id: "asset-b", name: "B", value: 2 },
    ], ["other-asset:asset-b"])).toBe(1);

    expect(getExcludedDebtCount([
      { id: "debt-a", name: "A", balance: 1, minPayment: 0, apr: 0 },
      { id: "debt-b", name: "B", balance: 2, minPayment: 0, apr: 0 },
    ], ["non-card-debt:debt-a"])).toBe(1);
  });

  it("adds illiquid assets to exclusions and removes liquid assets", () => {
    expect(setAssetLiquidityExclusion([], "other-asset:car", false)).toEqual(["other-asset:car"]);
    expect(setAssetLiquidityExclusion(["other-asset:car"], "other-asset:car", true)).toEqual([]);
  });
});
