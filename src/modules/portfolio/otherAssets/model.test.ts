import { describe, expect, it } from "vitest";

import { getCountedDebtBalanceTotal, getCountedOtherAssetTotal, getLinkedAssetDebtEquity } from "./model.js";

describe("other asset valuation helpers", () => {
  it("totals only counted manual assets and debts", () => {
    expect(getCountedOtherAssetTotal([
      { id: "home", name: "Home", value: 400000 },
      { id: "car", name: "Car", value: 20000 },
      { id: "watch", name: "Watch", value: -1 },
    ], ["other-asset:car"])).toBe(400000);

    expect(getCountedDebtBalanceTotal([
      { id: "mortgage", name: "Mortgage", balance: 310000, minPayment: 0, apr: 0 },
      { id: "auto", name: "Auto", balance: 12000, minPayment: 0, apr: 0 },
    ], ["non-card-debt:auto"])).toBe(310000);
  });

  it("computes linked asset equity from current values", () => {
    expect(getLinkedAssetDebtEquity(
      { id: "car", name: "Car", value: 18000 },
      { id: "auto", name: "Auto", balance: 12500, minPayment: 300, apr: 6.5 },
    )).toBe(5500);
  });
});
