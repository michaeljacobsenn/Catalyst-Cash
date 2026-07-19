import { describe, expect, it } from "vitest";

import {
  applyStoredTransactionOverrides,
  normalizeStoredTransactions,
  pruneOrphanedStoredTransactions,
} from "./storedTransactions.js";

describe("storedTransactions", () => {
  it("normalizes legacy transaction payloads", () => {
    expect(normalizeStoredTransactions({ transactions: [{ id: "1" }], fetchedAt: "now" })).toEqual({
      data: [{ id: "1" }],
      fetchedAt: "now",
    });

    expect(normalizeStoredTransactions({ data: [{ id: "2" }] })).toEqual({
      data: [{ id: "2" }],
      fetchedAt: "",
    });
  });

  it("applies persisted manual link overrides to cached transactions", () => {
    expect(
      applyStoredTransactionOverrides(
        [{ id: "txn_1", linkedCardId: "card_old", linkedBankAccountId: null, amount: 25 }],
        { txn_1: { linkedCardId: "card_new", linkedBankAccountId: null } }
      )
    ).toEqual([
      { id: "txn_1", linkedCardId: "card_new", linkedBankAccountId: null, amount: 25 },
    ]);
  });

  it("preserves non-card portfolio payment-source overrides", () => {
    expect(applyStoredTransactionOverrides(
      [{ id: "txn_investment", amount: 25 }],
      { txn_investment: { linkedInvestmentId: "investment_1", paymentSourceId: "portfolio_source_1", paymentSourceType: "investment" } }
    )).toEqual([{
      id: "txn_investment",
      amount: 25,
      linkedCardId: null,
      linkedBankAccountId: null,
      linkedInvestmentId: "investment_1",
      paymentSourceId: "portfolio_source_1",
      paymentSourceType: "investment",
    }]);
  });

  it("removes cached rows for deleted linked accounts while keeping manual-tracked records", () => {
    const records = [
      { id: "card-kept", accountId: "acct_old_card", linkedCardId: "manual_card", amount: 24 },
      { id: "card-deleted", accountId: "acct_deleted_card", linkedCardId: "deleted_card", amount: 52 },
      { id: "bank-active", accountId: "acct_active_bank", amount: 10 },
      { id: "bank-deleted", accountId: "acct_deleted_bank", amount: 14 },
      { id: "manual-import", amount: 8 },
    ];

    expect(
      pruneOrphanedStoredTransactions(records, {
        cards: [{ id: "manual_card", _plaidManualFallback: true, _plaidDetachedReason: "user_keep_manual" }],
        bankAccounts: [],
        connections: [{ accounts: [{ plaidAccountId: "acct_active_bank" }] }],
      }).map(record => record.id)
    ).toEqual(["card-kept", "bank-active", "manual-import"]);
  });
});
