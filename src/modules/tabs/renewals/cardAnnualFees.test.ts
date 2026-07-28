import { describe, expect, it } from "vitest";

import type { Card } from "../../../types/index.js";
import { advanceExpiredDate } from "../../format.js";
import { addRenewalInterval } from "../../renewalSchedule.js";
import { buildVaultCardAnnualFees as buildVaultCardAnnualFeesProduction } from "./cardAnnualFees";

const confirmedAnnualFee = (annualFee: Card["annualFee"]) => ({
  annualFee,
  annualFeeSource: "user_confirmed" as const,
  annualFeeCurrencyCode: "USD",
});

const buildVaultCardAnnualFees = (cards: Card[]) =>
  buildVaultCardAnnualFeesProduction(cards, { currencyCode: "USD" });

describe("Vault card annual-fee projection", () => {
  it("tracks the current Vault card name, fee, and due date without copying state", () => {
    const card: Card = {
      id: "sapphire",
      institution: "Chase",
      name: "CARD 9382",
      ...confirmedAnnualFee(95),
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

    expect(buildVaultCardAnnualFees([{ ...card, name: "Chase Sapphire Preferred", ...confirmedAnnualFee(125) }])).toEqual([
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
        ...confirmedAnnualFee("$325"),
      },
    ]);

    expect(expense).toMatchObject({
      id: "card-af:gold",
      name: "American Express Gold Card Annual Fee",
      amount: 325,
    });
    expect(expense).not.toHaveProperty("nextDue");
  });

  it("keeps an untagged legacy fee display-only and out of projected renewal math", () => {
    const legacyCard: Card = {
      id: "legacy",
      institution: "Chase",
      name: "Legacy Sapphire",
      annualFee: 550,
    };

    expect(legacyCard.annualFee).toBe(550);
    expect(buildVaultCardAnnualFees([legacyCard])).toEqual([]);
  });

  it("removes the projection when the Vault card is removed, cancelled, unscheduled-waived, or not above the threshold", () => {
    const base: Card = {
      id: "venture",
      institution: "Capital One",
      name: "Venture",
      ...confirmedAnnualFee(395),
    };

    expect(buildVaultCardAnnualFees([])).toEqual([]);
    expect(buildVaultCardAnnualFees([{ ...base, isCancelled: true }])).toEqual([]);
    expect(buildVaultCardAnnualFees([{ ...base, annualFeeWaived: true }])).toEqual([]);
    expect(buildVaultCardAnnualFees([{ ...base, annualFee: 1 }])).toEqual([]);
    expect(buildVaultCardAnnualFees([{ ...base, annualFee: 0 }])).toEqual([]);
  });

  it("derives the next fee date from the opening date when no explicit date is set", () => {
    const openedLastYear = new Date();
    openedLastYear.setUTCFullYear(openedLastYear.getUTCFullYear() - 1);
    openedLastYear.setUTCDate(openedLastYear.getUTCDate() - 30);
    const ownedSince = openedLastYear.toISOString().slice(0, 10);
    const expectedAnniversary = advanceExpiredDate(ownedSince, 1, "years");

    const [expense] = buildVaultCardAnnualFees([
      { id: "csr", institution: "Chase", name: "Sapphire Reserve", ...confirmedAnnualFee(550), ownedSince },
    ]);

    expect(expense?.nextDue).toBe(expectedAnniversary);
    expect(expectedAnniversary > new Date().toISOString().slice(0, 10)).toBe(true);
  });

  it("keeps a first-year-waived fee visible from the first anniversary on", () => {
    const openedRecently = new Date();
    openedRecently.setUTCDate(openedRecently.getUTCDate() - 90);
    const ownedSince = openedRecently.toISOString().slice(0, 10);
    const firstAnniversary = addRenewalInterval(ownedSince, 1, "years");

    const [expense] = buildVaultCardAnnualFees([
      { id: "gold", institution: "American Express", name: "Amex Gold", ...confirmedAnnualFee(325), annualFeeWaived: true, ownedSince },
    ]);

    expect(expense?.nextDue).toBe(firstAnniversary);
  });

  it("prefers an explicit fee due date and ignores estimated opening dates", () => {
    const [explicit] = buildVaultCardAnnualFees([
      { id: "a", institution: "Chase", name: "A", ...confirmedAnnualFee(95), annualFeeDue: "2027-03-01", ownedSince: "2024-01-15" },
    ]);
    expect(explicit?.nextDue).toBe("2027-03-01");

    const [estimated] = buildVaultCardAnnualFees([
      { id: "b", institution: "Chase", name: "B", ...confirmedAnnualFee(95), ownedSince: "2024-01-15", ownedSinceEstimated: true },
    ]);
    expect(estimated).not.toHaveProperty("nextDue");
  });
});
