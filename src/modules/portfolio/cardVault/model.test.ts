import { describe, expect, it } from "vitest";

import { mergePlaidCardDuplicate, mergeUniqueById, remapRenewalPaymentIds } from "./model.js";

describe("card vault collection helpers", () => {
  it("merges incoming records by new ids only", () => {
    expect(mergeUniqueById([{ id: "a", value: 1 }], [{ id: "a", value: 2 }, { id: "b", value: 3 }])).toEqual([
      { id: "a", value: 1 },
      { id: "b", value: 3 },
    ]);
  });

  it("remaps card and bank renewal payment references", () => {
    expect(remapRenewalPaymentIds([
      { name: "Fee", amount: 95, interval: 1, intervalUnit: "year", linkedCardId: "old", chargedToType: "card", chargedToId: "old" },
      { name: "Rent", amount: 1000, interval: 1, intervalUnit: "month", chargedToType: "bank", chargedToId: "bank-old" },
    ], "card", "old", "new")).toEqual([
      { name: "Fee", amount: 95, interval: 1, intervalUnit: "year", linkedCardId: "new", chargedToType: "card", chargedToId: "new" },
      { name: "Rent", amount: 1000, interval: 1, intervalUnit: "month", chargedToType: "bank", chargedToId: "bank-old" },
    ]);
  });

  it("keeps annual-fee provenance atomic and prefers user confirmation during Plaid duplicate merges", () => {
    const merged = mergePlaidCardDuplicate(
      {
        id: "plaid",
        institution: "Issuer",
        name: "Imported Card",
        annualFee: 695,
        annualFeeSource: "legacy_unknown",
        annualFeeCurrencyCode: null,
        annualFeeRecordBinding: null,
        _plaidAccountId: "account",
        _plaidConnectionId: "connection",
      },
      {
        id: "manual",
        institution: "Issuer",
        name: "Confirmed Card",
        annualFee: 95,
        annualFeeSource: "user_confirmed",
        annualFeeCurrencyCode: "USD",
        annualFeeRecordBinding: null,
      },
    );

    expect(merged).toMatchObject({
      id: "plaid",
      annualFee: 95,
      annualFeeSource: "user_confirmed",
      annualFeeCurrencyCode: "USD",
      annualFeeRecordBinding: null,
    });
  });
});
