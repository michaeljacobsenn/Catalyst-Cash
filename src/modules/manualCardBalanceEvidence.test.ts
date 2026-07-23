import { describe, expect, it } from "vitest";

import { withManualCardBalanceEvidence } from "./manualCardBalanceEvidence.js";

describe("withManualCardBalanceEvidence", () => {
  it("timestamps a finite manual balance, including zero", () => {
    expect(withManualCardBalanceEvidence(
      { id: "card-1", name: "Card" },
      0,
      "2026-07-22T12:00:00.000Z"
    )).toMatchObject({
      balance: 0,
      balanceObservedAt: "2026-07-22T12:00:00.000Z",
    });
  });

  it("clears freshness for blank balances or invalid observation times", () => {
    expect(withManualCardBalanceEvidence(
      { id: "card-1", balanceObservedAt: "2026-07-22T12:00:00.000Z" },
      null,
      "2026-07-22T13:00:00.000Z"
    )).toMatchObject({ balance: null, balanceObservedAt: null });
    expect(withManualCardBalanceEvidence(
      { id: "card-1" },
      0,
      "not-a-time"
    )).toMatchObject({ balance: 0, balanceObservedAt: null });
    expect(withManualCardBalanceEvidence(
      { id: "card-1", balanceObservedAt: "2026-07-22T12:00:00.000Z" },
      "1200oops",
      "2026-07-22T13:00:00.000Z"
    )).toMatchObject({ balance: null, balanceObservedAt: null });
  });
});
