import { describe, expect, it } from "vitest";

import { getManualHoldingValue, getPlaidHoldingValue, getPlaidInvestmentAccountValue } from "./model.js";

describe("investment valuation helpers", () => {
  it("uses refreshed prices unless the manual holding is price locked", () => {
    expect(getManualHoldingValue({ symbol: "AAPL", shares: 3, manualValue: 100 }, { AAPL: { price: 20 } })).toBe(60);
    expect(getManualHoldingValue({ symbol: "AAPL", shares: 3, manualValue: 100, priceLocked: true }, { AAPL: { price: 20 } })).toBe(100);
    expect(getManualHoldingValue({ symbol: "AAPL", shares: 3, lastKnownPrice: 20 }, {})).toBe(60);
  });

  it("falls back from Plaid balances to reported holding values", () => {
    expect(getPlaidHoldingValue({ quantity: 2, price: 15 } as never)).toBe(30);
    expect(getPlaidInvestmentAccountValue({
      _plaidBalance: 0,
      holdings: [
        { id: "h1", accountId: "a1", securityId: "s1", value: 40 },
        { id: "h2", accountId: "a1", securityId: "s2", quantity: 3, price: 20 },
      ],
    } as never)).toBe(100);
  });
});
