import { describe, expect, it } from "vitest";

import { buildInvestmentAllocation, buildInvestmentSourceIds, formatAllocationPercent, getInvestmentTotalValue } from "./model.js";

const sections = [
  { key: "roth", label: "Roth IRA", enabled: true, color: "#1" },
  { key: "brokerage", label: "Brokerage", enabled: true, color: "#2" },
] as const;

describe("investment allocation helpers", () => {
  it("merges manual and Plaid values by bucket", () => {
    const allocation = buildInvestmentAllocation(sections as never, {
      roth: [{ id: "r1", symbol: "VTI", shares: 2, manualValue: 80 }],
    }, [{ id: "p1", name: "Brokerage", bucket: "brokerage", _plaidBalance: 120 } as never]);

    expect(allocation).toEqual([
      { key: "roth", label: "Roth IRA", color: "#1", value: 80 },
      { key: "brokerage", label: "Brokerage", color: "#2", value: 120 },
    ]);
    expect(getInvestmentTotalValue(allocation)).toBe(200);
  });

  it("builds source ids and allocation percentages for display", () => {
    expect(buildInvestmentSourceIds(sections as never, {
      roth: [{ id: "r1", symbol: "VTI", shares: 1 }],
    }, [{ id: "p1", name: "Brokerage", bucket: "brokerage" } as never])).toEqual([
      "manual-holding:roth:r1",
      "plaid:p1",
    ]);
    expect(formatAllocationPercent(45.4)).toBe("45%");
    expect(formatAllocationPercent(4.44)).toBe("4.4%");
    expect(formatAllocationPercent(Number.NaN)).toBe("0%");
  });
});
