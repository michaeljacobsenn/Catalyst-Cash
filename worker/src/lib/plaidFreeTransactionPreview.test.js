import { describe, expect, it } from "vitest";

import {
  FREE_TRANSACTION_PREVIEW_LIMIT,
  limitFreeTransactionPreview,
  shouldRefreshTransactionsForTier,
} from "./plaidFreeTransactionPreview.js";

describe("Plaid Free transaction preview", () => {
  it("allows one Free transaction pull and preserves Pro refreshes", () => {
    expect(shouldRefreshTransactionsForTier({ tierId: "free", lastTransactionSyncAt: 0 })).toBe(true);
    expect(shouldRefreshTransactionsForTier({ tierId: "free", lastTransactionSyncAt: Date.now() })).toBe(false);
    expect(shouldRefreshTransactionsForTier({ tierId: "pro", lastTransactionSyncAt: Date.now() })).toBe(true);
  });

  it("returns only the newest five transactions while retaining an honest total", () => {
    const transactions = Array.from({ length: 8 }, (_, index) => ({
      transaction_id: `transaction-${index + 1}`,
      date: `2026-07-${String(index + 1).padStart(2, "0")}`,
    }));
    const preview = limitFreeTransactionPreview({ transactions, total_transactions: 12 });

    expect(preview.transactions).toHaveLength(FREE_TRANSACTION_PREVIEW_LIMIT);
    expect(preview.transactions.map((transaction) => transaction.transaction_id)).toEqual([
      "transaction-8",
      "transaction-7",
      "transaction-6",
      "transaction-5",
      "transaction-4",
    ]);
    expect(preview.total_transactions).toBe(12);
    expect(preview.preview_limited).toBe(true);
  });
});
