import type { Card, Renewal } from "../../../types/index.js";

import { advanceExpiredDate } from "../../format.js";
import { getDecisionEligibleAnnualFee } from "../../cardAnnualFeeProvenance.js";
import { addRenewalInterval } from "../../renewalSchedule.js";

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * "Waived" means the first-year fee was waived, not that the card never
 * charges one — so the projected charge anchors to the first account
 * anniversary instead of disappearing.
 */
function deriveNextFeeDue(card: Card): string {
  const explicitDue = String(card.annualFeeDue || "").trim();
  if (explicitDue) return explicitDue;

  const ownedSince = String(card.ownedSince || "").trim();
  if (!ISO_DATE_RE.test(ownedSince) || card.ownedSinceEstimated) return "";

  const anchor = card.annualFeeWaived
    ? addRenewalInterval(ownedSince, 1, "years") || ""
    : ownedSince;
  if (!anchor) return "";
  return advanceExpiredDate(anchor, 1, "years") || "";
}

/**
 * Projects Vault card metadata into read-only recurring expenses.
 * These rows are never persisted separately; editing or removing the source card
 * therefore updates or removes the expense automatically.
 */
export function buildVaultCardAnnualFees(
  cards: Card[] = [],
  options: { currencyCode?: string | null; referenceDate?: Date } = {},
): Renewal[] {
  return cards.flatMap((card) => {
    const cardId = card.id;
    const annualFeeDecision = getDecisionEligibleAnnualFee(card, options);
    const amount = annualFeeDecision?.amount ?? null;
    if (!cardId || !annualFeeDecision || amount == null || amount <= 1 || card.isCancelled) {
      return [];
    }

    const nextDue = deriveNextFeeDue(card);
    // A waived fee with no known schedule stays hidden; once a date is known
    // (explicit or derived from the opening date) the future charge is real.
    if (card.annualFeeWaived && !nextDue) {
      return [];
    }

    const cardName = card.name;

    return [{
      id: `card-af:${cardId}`,
      linkedCardId: cardId,
      name: `${cardName} Annual Fee`,
      amount,
      currencyCode: annualFeeDecision.currencyCode,
      annualFeeSource: annualFeeDecision.source,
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
