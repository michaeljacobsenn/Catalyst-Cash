import { describe, expect, it } from "vitest";

import {
  deriveConnectionInventoryFromPortfolio,
  reconcileHealthyPlaidPortfolioLinks,
} from "./inventoryRepair.js";

describe("Plaid inventory repair helpers", () => {
  it("derives one connection inventory row from linked portfolio records", () => {
    const inventory = deriveConnectionInventoryFromPortfolio(
      [{ id: "card-1", institution: "Chase", _plaidConnectionId: "conn-1", _plaidAccountId: "acct-card" }],
      [{ id: "bank-1", bank: "Chase", _plaidConnectionId: "conn-1", _plaidAccountId: "acct-bank" }],
      [{ id: "inv-1", institution: "Chase", _plaidConnectionId: "conn-1", _plaidAccountId: "acct-invest" }]
    );

    expect(inventory).toHaveLength(1);
    expect(inventory[0].accounts.map(account => account.plaidAccountId)).toEqual(["acct-card", "acct-bank", "acct-invest"]);
  });

  it("repairs healthy manual fallback card links from connection accounts", () => {
    const result = reconcileHealthyPlaidPortfolioLinks(
      [{ id: "conn-1", accounts: [{ plaidAccountId: "acct-card", balance: { current: 25, available: 75 } }] }],
      [{ id: "card-1", _plaidManualFallback: true, _plaidConnectionId: "conn-1", _plaidAccountId: "acct-card", limit: 100 }],
      [],
      []
    );

    expect(result.cardsChanged).toBe(true);
    expect(result.updatedCards[0]).toMatchObject({
      _plaidManualFallback: false,
      _plaidBalance: 25,
      _plaidAvailable: 75,
      _plaidLimit: 100,
    });
  });
});
