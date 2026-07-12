import { describe, expect, it } from "vitest";

import type { Card } from "../../../types/index.js";
import { buildVaultCardAnnualFees } from "./cardAnnualFees";

describe("Vault card annual-fee projection", () => {
  it("tracks the current Vault card name, fee, and due date without copying state", () => {
    const card: Card = {
      id: "sapphire",
      institution: "Chase",
      name: "CARD 9382",
      annualFee: 95,
      annualFeeDue: "2026-11-02",
    };

    expect(buildVaultCardAnnualFees([card])).toEqual([
      expect.objectContaining({
        id: "card-af:sapphire",
        linkedCardId: "sapphire",
        name: "CARD 9382 Annual Fee",
        amount: 95,
        nextDue: "2026-11-02",
      }),
    ]);

    expect(buildVaultCardAnnualFees([{ ...card, name: "Chase Sapphire Preferred", annualFee: 125 }])).toEqual([
      expect.objectContaining({
        id: "card-af:sapphire",
        linkedCardId: "sapphire",
        name: "Chase Sapphire Preferred Annual Fee",
        amount: 125,
        nextDue: "2026-11-02",
      }),
    ]);
  });

  it("includes a qualifying fee without inventing a due date", () => {
    const [expense] = buildVaultCardAnnualFees([
      {
        id: "gold",
        institution: "American Express",
        name: "American Express Gold Card",
        annualFee: "$325",
      },
    ]);

    expect(expense).toMatchObject({
      id: "card-af:gold",
      name: "American Express Gold Card Annual Fee",
      amount: 325,
    });
    expect(expense).not.toHaveProperty("nextDue");
  });

  it("removes the projection when the Vault card is removed, cancelled, waived, or not above the threshold", () => {
    const base: Card = {
      id: "venture",
      institution: "Capital One",
      name: "Venture",
      annualFee: 395,
    };

    expect(buildVaultCardAnnualFees([])).toEqual([]);
    expect(buildVaultCardAnnualFees([{ ...base, isCancelled: true }])).toEqual([]);
    expect(buildVaultCardAnnualFees([{ ...base, annualFeeWaived: true }])).toEqual([]);
    expect(buildVaultCardAnnualFees([{ ...base, annualFee: 1 }])).toEqual([]);
    expect(buildVaultCardAnnualFees([{ ...base, annualFee: 0 }])).toEqual([]);
  });
});
