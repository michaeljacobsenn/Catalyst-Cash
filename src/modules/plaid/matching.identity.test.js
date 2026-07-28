import { describe, expect, it } from "vitest";

import { DEFAULT_CATALOG } from "../issuerCards.js";
import { autoMatchAccounts, dedupePlaidPortfolioRecords, fuzzyMatchCardName } from "./matching.js";

describe("Plaid card-product identity", () => {
  it("never promotes a partial-token guess into a catalog product", () => {
    expect(fuzzyMatchCardName("Sapphire", [
      "Chase Sapphire Preferred",
      "Chase Sapphire Reserve",
    ])).toBe("Sapphire");

    const connection = {
      id: "item_partial_product",
      institutionName: "Chase",
      accounts: [{
        plaidAccountId: "acct_partial_product",
        name: "Sapphire",
        officialName: "Sapphire",
        type: "credit",
        subtype: "credit card",
        mask: "1234",
        balance: { current: 10, available: 990, limit: 1000 },
      }],
    };

    const result = autoMatchAccounts(connection, [], [], DEFAULT_CATALOG);
    expect(result.newCards).toHaveLength(1);
    expect(result.newCards[0]).toMatchObject({
      name: "Sapphire",
      annualFee: null,
      _plaidReviewRequired: true,
    });
    expect(result.newCards[0]._plaidReviewReason).toContain("unverified-card-product");
  });

  it("withholds catalog annual fees from exact Plaid imports until a current receipt is live", () => {
    const connection = {
      id: "item_exact_product",
      institutionName: "Chase",
      accounts: [{
        plaidAccountId: "acct_exact_product",
        name: "Chase Sapphire Preferred",
        officialName: "Chase Sapphire Preferred",
        type: "credit",
        subtype: "credit card",
        mask: "9876",
        balance: { current: 0, available: 5000, limit: 5000 },
      }],
    };

    const result = autoMatchAccounts(connection, [], [], DEFAULT_CATALOG);
    expect(result.newCards[0]).toMatchObject({
      name: "Chase Sapphire Preferred",
      annualFee: null,
      annualFeeSource: "legacy_unknown",
      annualFeeCurrencyCode: null,
      annualFeeRecordBinding: null,
    });
  });

  it("keeps annual-fee value and provenance from the strongest atomic source during dedupe", () => {
    const result = dedupePlaidPortfolioRecords([
      {
        id: "plaid_card",
        institution: "Chase",
        name: "Chase Sapphire Preferred",
        last4: "9876",
        annualFee: 695,
        annualFeeSource: "legacy_unknown",
        annualFeeDue: "2026-08-01",
        apr: 29.99,
        minPayment: 35,
        limit: 5000,
        notes: "Auto-imported from Plaid",
      },
      {
        id: "manual_card",
        institution: "Chase",
        name: "Chase Sapphire Preferred",
        last4: "9876",
        annualFee: 95,
        annualFeeSource: "user_confirmed",
        annualFeeCurrencyCode: "USD",
      },
    ], []);

    expect(result.cards).toHaveLength(1);
    expect(result.cards[0]).toMatchObject({
      annualFee: 95,
      annualFeeSource: "user_confirmed",
      annualFeeCurrencyCode: "USD",
      annualFeeRecordBinding: null,
    });
  });

  it("still accepts exact catalog names and unambiguous catalog aliases", () => {
    const names = [
      "American Express Platinum Card for Schwab",
      "Morgan Stanley Platinum Card from American Express",
    ];
    expect(fuzzyMatchCardName("American Express Platinum Card for Schwab", names))
      .toBe("American Express Platinum Card for Schwab");
    expect(fuzzyMatchCardName("Charles Schwab Platinum Card", names))
      .toBe("American Express Platinum Card for Schwab");
  });
});
