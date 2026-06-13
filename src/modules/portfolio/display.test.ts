import { describe, expect, it } from "vitest";

import { formatPortfolioMoney, maskPortfolioMoneyText } from "./display.js";

describe("portfolio display privacy", () => {
  it("formats portfolio dollars normally", () => {
    expect(formatPortfolioMoney(1234.56)).toBe("$1,234.56");
    expect(formatPortfolioMoney(-45)).toBe("-$45.00");
  });

  it("masks currency strings when privacy mode is enabled", () => {
    expect(formatPortfolioMoney(1234.56, true)).toBe("$••••••");
    expect(formatPortfolioMoney("Planned $45.00", true)).toBe("Planned $••••••");
    expect(maskPortfolioMoneyText("-$22.10 / $500.00", true)).toBe("-$•••••• / $••••••");
  });
});
