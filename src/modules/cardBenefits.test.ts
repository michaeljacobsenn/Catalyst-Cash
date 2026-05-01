import { describe, expect, it } from "vitest";

import { normalizeCardBenefitCredits, summarizeCardBenefitCredits, suggestBenefitTemplatesForCard } from "./cardBenefits";

describe("card benefits", () => {
  it("normalizes tracked credits and clamps used amount", () => {
    const benefits = normalizeCardBenefitCredits([
      {
        cardName: "Chase Sapphire Reserve",
        name: "Travel credit",
        amount: "$300",
        usedAmount: "400",
        cadence: "annual",
        expiresAt: "2026-12-31",
      },
    ]);

    expect(benefits[0].usedAmount).toBe(300);
    expect(benefits[0].status).toBe("active");
  });

  it("summarizes remaining active credit value", () => {
    const summary = summarizeCardBenefitCredits([
      { cardName: "Card", name: "Credit", amount: 100, usedAmount: 25, expiresAt: "2026-12-31" },
      { cardName: "Card", name: "Expired", amount: 100, usedAmount: 0, expiresAt: "2026-01-01" },
    ], new Date("2026-05-01T12:00:00.000Z"));

    expect(summary.totalAvailable).toBe(75);
    expect(summary.active).toBe(1);
    expect(summary.hasCreditsToUse).toBe(true);
  });

  it("suggests conservative templates for known premium cards", () => {
    const templates = suggestBenefitTemplatesForCard({ id: "csr", name: "Chase Sapphire Reserve" });

    expect(templates[0]?.name).toBe("Travel credit");
    expect(templates[0]?.amount).toBe(300);
    expect(templates[0]?.source).toBe("template");
  });
});
