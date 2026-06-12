import { describe, expect, it } from "vitest";

import {
  extractPlaidProviderError,
  hasLiabilityEligibleAccounts,
  hasPlaidBalancesPayload,
  hasPlaidLiabilitiesPayload,
  hasPlaidTransactionsPayload,
} from "./plaidCache.js";

describe("Plaid cache payload helpers", () => {
  it("detects cached balances, transactions, liabilities, and liability-eligible accounts", () => {
    expect(hasPlaidBalancesPayload({ accounts: [{ account_id: "a" }] })).toBe(true);
    expect(hasPlaidTransactionsPayload({ transactions: [{ transaction_id: "t" }] })).toBe(true);
    expect(hasPlaidLiabilitiesPayload({ liabilities: { credit: [{ account_id: "a" }] } })).toBe(true);
    expect(hasLiabilityEligibleAccounts({ accounts: [{ type: "credit" }, { type: "depository" }] })).toBe(true);

    expect(hasPlaidBalancesPayload({ accounts: [] })).toBe(false);
    expect(hasPlaidTransactionsPayload({ transactions: [] })).toBe(false);
    expect(hasPlaidLiabilitiesPayload({ liabilities: {} })).toBe(false);
  });

  it("extracts reconnect-required Plaid provider errors from wrapped messages", () => {
    const parsed = extractPlaidProviderError(new Error('Plaid failed: {"error_code":"ITEM_LOGIN_REQUIRED","error_type":"ITEM_ERROR","display_message":"Reconnect"}'));

    expect(parsed).toMatchObject({
      errorCode: "ITEM_LOGIN_REQUIRED",
      errorType: "ITEM_ERROR",
      displayMessage: "Reconnect",
      reconnectRequired: true,
    });
  });
});
