import { describe, expect, it } from "vitest";

import { createCurrencyFormatter, formatCurrency, getCurrency } from "./promptSupport.js";

describe("prompt currency formatting", () => {
  it("uses explicit ISO-code formatting for a valid currency missing from the bundled symbol map", () => {
    expect(getCurrency("mxn")).toMatchObject({
      code: "MXN",
      symbol: "MXN ",
      locale: "en-US",
      decimals: 2,
    });
    expect(formatCurrency(1000, { code: "MXN" })).toBe("MXN 1,000.00");
  });

  it("creates a catalog-independent CHF formatter with an unambiguous code prefix", () => {
    const money = createCurrencyFormatter("chf");

    expect(money.code).toBe("CHF");
    expect(money.symbol).toBe("CHF ");
    expect(money(2500)).toBe("CHF 2,500.00");
    expect(money(-125)).toBe("-CHF 125.00");
  });

  it("keeps USD as the deterministic product default only when no valid ISO code was supplied", () => {
    expect(getCurrency(null).code).toBe("USD");
    expect(getCurrency("not-a-code").code).toBe("USD");
    expect(createCurrencyFormatter(null).symbol).toBe("$");
  });
});
