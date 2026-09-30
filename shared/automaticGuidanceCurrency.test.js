import { describe, expect, it } from "vitest";

import {
  createAutomaticGuidanceCurrencyFormatter,
  formatAutomaticGuidanceCurrency,
  getAutomaticGuidanceCurrencyPrefix,
  normalizeAutomaticGuidanceCurrencyCode,
} from "./automaticGuidanceCurrency.js";

describe("automatic guidance currency context", () => {
  it("uses only deterministic product formatting and never catalog symbol or locale metadata", () => {
    expect(normalizeAutomaticGuidanceCurrencyCode(" chf ")).toBe("CHF");
    expect(normalizeAutomaticGuidanceCurrencyCode("not-a-code")).toBe("USD");
    expect(getAutomaticGuidanceCurrencyPrefix("USD")).toBe("$");
    expect(getAutomaticGuidanceCurrencyPrefix("EUR")).toBe("EUR ");
    expect(formatAutomaticGuidanceCurrency(2500, { code: "CHF" })).toBe("CHF 2,500.00");
    expect(formatAutomaticGuidanceCurrency(2500, { code: "CHF", useGrouping: false })).toBe("CHF 2500.00");
    expect(formatAutomaticGuidanceCurrency(-12.5, { code: "JPY" })).toBe("-JPY 12.50");
  });

  it("fails invalid values closed and binds a formatter to the normalized code", () => {
    expect(formatAutomaticGuidanceCurrency(Number.NaN, { code: "EUR" })).toBe("—");
    const money = createAutomaticGuidanceCurrencyFormatter(" cad ");
    expect(money(19)).toBe("CAD 19.00");
  });
});
