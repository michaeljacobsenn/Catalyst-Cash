import { describe, expect, it } from "vitest";

import {
  buildRenewalPriceHistoryDisplay,
  calculateRenewalLifetimeSpend,
  formatRenewalLifetimeSpend,
} from "./lifetimeSpend";

describe("renewal lifetime spend", () => {
  it("counts only explicitly confirmed Ledger transaction IDs", () => {
    const result = calculateRenewalLifetimeSpend(
      {
        id: "renewal-netflix",
        name: "Netflix",
        amount: 19.99,
        interval: 1,
        intervalUnit: "months",
        chargedToId: "card-1",
        startedAt: "2024-03-01",
      },
      [
        { date: "2024-02-01", amount: 15.99, merchantName: "Other Service", linkedCardId: "card-1" },
        { id: "march", date: "2024-03-01", amount: 15.99, merchantName: "NETFLIX.COM", linkedCardId: "card-1" },
        { id: "april", date: "2024-04-01", amount: 19.99, merchantName: "Netflix", linkedCardId: "card-1" },
        { date: "2024-05-01", amount: 19.99, merchantName: "Netflix", linkedCardId: "other-card" },
        { date: "2024-06-01", amount: 19.99, merchantName: "Netflix", linkedCardId: "card-1", isCredit: true },
      ],
      "2024-06-15",
      ["march", "april"]
    );

    expect(result).toEqual({
      amountCents: 3598,
      sinceDate: "2024-03-01",
      method: "confirmed_ledger",
      transactionCount: 2,
      cycleCount: 0,
      estimated: false,
    });
  });

  it("estimates elapsed cycles against known price phases", () => {
    const result = calculateRenewalLifetimeSpend(
      {
        name: "Cloud Plan",
        amount: 20,
        interval: 1,
        intervalUnit: "months",
        startedAt: "2024-03-01",
        nextDue: "2026-07-01",
        priceHistory: [
          { amount: 10, effectiveAt: "2024-03-01", source: "manual" },
          { amount: 15, effectiveAt: "2024-05-01", source: "manual" },
          { amount: 20, effectiveAt: "2024-07-01", source: "manual" },
        ],
      },
      [],
      "2024-07-15"
    );

    expect(result).toMatchObject({ amountCents: 7000, cycleCount: 5, estimated: true });
    if (!result) throw new Error("Expected schedule estimate");
    expect(formatRenewalLifetimeSpend(result)).toBe("$70 since Mar 2024 (estimated)");
  });

  it("returns no total without linked charges or a start date", () => {
    expect(calculateRenewalLifetimeSpend({
      name: "Unknown Start",
      amount: 12,
      interval: 1,
      intervalUnit: "months",
      nextDue: "2026-07-12",
    }, [], "2026-07-09")).toBeNull();
  });

  it("builds intro history and keeps the lifetime string share-safe", () => {
    const history = buildRenewalPriceHistoryDisplay({
      name: "Private Merchant",
      amount: 19.99,
      interval: 1,
      intervalUnit: "months",
      startedAt: "2024-03-01",
      introPrice: 9.99,
      introCycles: 2,
      chargedTo: "Private Checking",
    });
    const formatted = formatRenewalLifetimeSpend({
      amountCents: 41200,
      sinceDate: "2024-03-01",
      method: "confirmed_ledger",
      transactionCount: 20,
      cycleCount: 0,
      estimated: false,
    });

    expect(history).toEqual([
      { amountCents: 999, effectiveAt: "2024-03-01", sourceLabel: "Promotional price started" },
      { amountCents: 1999, effectiveAt: "2024-05-01", sourceLabel: "Promotional price ended" },
    ]);
    expect(formatted).toBe("$412 since Mar 2024");
    expect(formatted).not.toContain("Private");
  });
});
