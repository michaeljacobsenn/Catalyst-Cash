import { describe, expect, it } from "vitest";

import { getCardProductDisplayName } from "./cards.js";

describe("getCardProductDisplayName", () => {
  it.each([
    ["American Express Gold Credit Card", "American Express", "Gold"],
    ["The Platinum Card from American Express", "American Express", "The Platinum"],
    ["Delta SkyMiles Gold American Express Card", "American Express", "Delta SkyMiles Gold"],
    ["Bank of America Unlimited Cash Rewards credit card", "Bank of America", "Unlimited Cash Rewards"],
    ["Chase Sapphire Preferred", "Chase", "Sapphire Preferred"],
    ["Citi / AAdvantage Globe Mastercard", "Citi", "AAdvantage Globe Mastercard"],
    ["Costco Anywhere Visa Card by Citi", "Citi", "Costco Anywhere Visa"],
    ["U.S. Bank Smartly Visa Signature Card", "US Bank", "Smartly Visa Signature"],
    ["DCU Platinum Card", "Digital Federal Credit Union (DCU)", "Platinum"],
    ["American Express Gold Card", "Amex", "Gold"],
    ["Bank of America Premium Rewards credit card", "BofA", "Premium Rewards"],
  ])("formats %s under %s as %s", (name, institution, expected) => {
    expect(getCardProductDisplayName(name, institution)).toBe(expected);
  });

  it("preserves another issuer used as the card network", () => {
    expect(getCardProductDisplayName("Bread Cashback American Express Credit Card", "Bread Financial"))
      .toBe("Cashback American Express");
  });

  it("never returns an empty product label", () => {
    expect(getCardProductDisplayName("Apple Card", "Apple")).toBe("Card");
    expect(getCardProductDisplayName("Credit Card", "Other")).toBe("Card");
  });
});
