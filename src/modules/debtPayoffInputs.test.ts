import { describe, expect, it } from "vitest";
import type { Card, CatalystCashConfig } from "../types/index.js";
import { buildDebtPayoffInputs } from "./debtPayoffInputs.js";

function card(overrides: Partial<Card>): Card {
  return {
    id: "card-1",
    institution: "Bank",
    name: "Card",
    ...overrides,
  };
}

describe("buildDebtPayoffInputs", () => {
  it("uses the live linked card balance even when the manual mirror is zero", () => {
    const result = buildDebtPayoffInputs([
      card({ balance: 0, _plaidBalance: 2450, apr: 22.9, minPayment: 75 }),
    ]);

    expect(result).toHaveLength(1);
    expect(result[0]?.balance).toBe(2450);
    expect(result[0]?.minPayment).toBe(75);
  });

  it("uses the manual balance when a linked card is in manual fallback mode", () => {
    const result = buildDebtPayoffInputs([
      card({ balance: 800, _plaidBalance: 2450, _plaidManualFallback: true, apr: 0 }),
    ]);

    expect(result[0]?.balance).toBe(800);
    expect(result[0]?.knownZeroApr).toBe(true);
  });

  it("prefers linked loan balance and liability terms", () => {
    const financialConfig = {
      nonCardDebts: [{
        id: "loan-1",
        name: "Student loan",
        balance: 0,
        _plaidBalance: 12500,
        minPayment: 0,
        apr: 0,
        _plaidLiability: {
          kind: "student",
          apr: 5.25,
          minimumPayment: 185,
        },
      }],
    } as Partial<CatalystCashConfig>;

    const result = buildDebtPayoffInputs([], financialConfig);

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ balance: 12500, apr: 5.25, minPayment: 185 });
  });
});
