import { describe, expect, it } from "vitest";

import {
  BANK_OF_AMERICA_CARD_PRODUCTS,
  repairKnownPlaidCardProductIdentities,
  repairKnownPlaidCardProductIdentity,
  resolveKnownCardProductIdentity,
} from "./cardProductIdentity.js";

describe("known card product identity", () => {
  it("resolves Merrill and issuer-shortened Bank of America product names", () => {
    expect(resolveKnownCardProductIdentity("Customized Cash Rewards Visa Signature")).toMatchObject({
      institution: "Bank of America",
      catalogKey: BANK_OF_AMERICA_CARD_PRODUCTS.customizedCashRewards,
    });
    expect(resolveKnownCardProductIdentity("Merrill Customized Cash Rewards")).toMatchObject({
      institution: "Bank of America",
      catalogKey: BANK_OF_AMERICA_CARD_PRODUCTS.customizedCashRewards,
    });
    expect(resolveKnownCardProductIdentity("Unlimited Cash Rewards Visa Signature")).toMatchObject({
      institution: "Bank of America",
      catalogKey: BANK_OF_AMERICA_CARD_PRODUCTS.unlimitedCashRewards,
    });
  });

  it("repairs an existing Plaid card without changing its link or user data", () => {
    const card = {
      id: "plaid_card_1",
      institution: "Merrill",
      name: "Customized Cash Rewards Visa Signature",
      nickname: "Gas card",
      notes: "Auto-imported from Plaid (···3092). Review card name and rewards before relying on Best Card rankings.",
      last4: "3092",
      _plaidAccountId: "acct_1",
      _plaidConnectionId: "item_1",
      _plaidReviewRequired: true,
      _plaidReviewReason: "issuer-catalog-miss",
    };

    const repaired = repairKnownPlaidCardProductIdentity(card);

    expect(repaired).toMatchObject({
      id: "plaid_card_1",
      institution: "Bank of America",
      name: BANK_OF_AMERICA_CARD_PRODUCTS.customizedCashRewards,
      nickname: "Gas card",
      notes: "Auto-imported from Plaid (···3092).",
      last4: "3092",
      _plaidAccountId: "acct_1",
      _plaidConnectionId: "item_1",
    });
    expect(repaired).not.toHaveProperty("_plaidReviewRequired");
    expect(repaired).not.toHaveProperty("_plaidReviewReason");
    expect(card.institution).toBe("Merrill");
  });

  it("does not overwrite user-set names or unrelated Merrill records", () => {
    const userNamed = {
      id: "card_1",
      institution: "Merrill",
      name: "Customized Cash Rewards Visa Signature",
      _plaidAccountId: "acct_1",
      _nameUserSet: true,
    };
    const unrelated = {
      id: "card_2",
      institution: "Merrill",
      name: "Merrill+ Visa Signature",
      _plaidAccountId: "acct_2",
    };

    expect(repairKnownPlaidCardProductIdentity(userNamed)).toBe(userNamed);
    expect(repairKnownPlaidCardProductIdentity(unrelated)).toBe(unrelated);
  });

  it("repairs batches once and is idempotent", () => {
    const original = [{
      id: "plaid_card_1",
      institution: "Merrill Lynch",
      name: "Unlimited Cash Rewards Visa Signature",
      _plaidAccountId: "acct_1",
    }];

    const first = repairKnownPlaidCardProductIdentities(original);
    const second = repairKnownPlaidCardProductIdentities(first.cards);

    expect(first.changed).toBe(true);
    expect(first.cards[0]).toMatchObject({
      institution: "Bank of America",
      name: BANK_OF_AMERICA_CARD_PRODUCTS.unlimitedCashRewards,
    });
    expect(second).toEqual({ cards: first.cards, changed: false });
  });
});
