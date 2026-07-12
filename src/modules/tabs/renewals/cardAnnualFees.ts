import type { Card, Renewal } from "../../../types/index.js";

/**
 * Projects Vault card metadata into read-only recurring expenses.
 * These rows are never persisted separately; editing or removing the source card
 * therefore updates or removes the expense automatically.
 */
export function buildVaultCardAnnualFees(cards: Card[] = []): Renewal[] {
  return cards.flatMap((card) => {
    const cardId = card.id;
    const amount = Number(
      typeof card?.annualFee === "string" ? card.annualFee.replace(/[$,\s]/g, "") : card?.annualFee
    );
    if (!cardId || !Number.isFinite(amount) || amount <= 1 || card.isCancelled || card.annualFeeWaived) {
      return [];
    }

    const cardName = card.name;
    const nextDue = String(card.annualFeeDue || "").trim();

    return [{
      id: `card-af:${cardId}`,
      linkedCardId: cardId,
      name: `${cardName} Annual Fee`,
      amount,
      ...(nextDue ? { nextDue } : {}),
      interval: 1,
      intervalUnit: "years",
      chargedToType: "card",
      chargedToId: cardId,
      chargedTo: cardName,
      isCardAF: true,
    }];
  });
}
