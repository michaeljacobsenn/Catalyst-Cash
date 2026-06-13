import { describe, expect, it } from "vitest";

import { getInvestmentAccountTypeLabel, getManualHoldingGainSummary } from "./model.js";

describe("investment display helpers", () => {
  it("computes manual holding gain/loss from cost basis", () => {
    expect(getManualHoldingGainSummary({ symbol: "VTI", shares: 4, manualValue: 120, costBasis: 100 } as never)).toEqual({
      value: 120,
      costBasis: 100,
      gain: 20,
      gainPct: 20,
    });
  });

  it("labels known Plaid investment account types", () => {
    expect(getInvestmentAccountTypeLabel({ name: "Roth retirement", bucket: "brokerage" } as never, "Brokerage")).toBe("Roth IRA");
    expect(getInvestmentAccountTypeLabel({ name: "Taxable brokerage", bucket: "brokerage" } as never, "Brokerage")).toBe("Brokerage account");
  });
});
