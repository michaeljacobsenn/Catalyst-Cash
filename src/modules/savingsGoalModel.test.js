import { describe, expect, it } from "vitest";

import {
  resolveGoalCurrentAmount,
  validateAllocations,
} from "./savingsGoalModel.js";

const bankAccounts = [
  { id: "bank_1", _plaidAccountId: "plaid_1", accountType: "savings", balance: 1000, _plaidBalance: 1250 },
  { id: "bank_2", accountType: "checking", balance: 500 },
];

describe("savingsGoalModel", () => {
  it("resolves linked goals from the live account balance", () => {
    expect(
      resolveGoalCurrentAmount(
        { mode: "linked", linkedAccountId: "plaid_1", currentAmount: 300 },
        bankAccounts
      )
    ).toBe(1250);
  });

  it("keeps manual and allocated goals on their entered currentAmount", () => {
    expect(resolveGoalCurrentAmount({ mode: "manual", currentAmount: 300 }, bankAccounts)).toBe(300);
    expect(resolveGoalCurrentAmount({ mode: "allocated", linkedAccountId: "bank_1", currentAmount: 700 }, bankAccounts)).toBe(700);
  });

  it("flags over-allocation against one counted account", () => {
    const result = validateAllocations(
      [
        { mode: "allocated", linkedAccountId: "bank_1", currentAmount: 800 },
        { mode: "allocated", linkedAccountId: "plaid_1", currentAmount: 600 },
        { mode: "linked", linkedAccountId: "bank_1", currentAmount: 9999 },
      ],
      bankAccounts
    );

    expect(result.overAllocatedAccountIds).toEqual(["plaid_1"]);
  });
});
