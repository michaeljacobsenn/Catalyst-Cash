import type { Card } from "../../types/index.js";
import { getVisibleCardBalance } from "./cardBalances.js";

export interface CreditUtilizationSummary {
  totalCreditBalance: number;
  totalCreditLimit: number;
  creditUtilization: number | null;
  gaugeUtilization: number;
  largestCreditLimit: number | null;
  eligibleCardCount: number;
  modeledCardCount: number;
  unmodeledCardCount: number;
  hasKnownLimit: boolean;
  isPartial: boolean;
}

export function isEligibleRevolvingCard(card: Card | null | undefined): card is Card {
  if (!card || card.isCancelled) return false;
  const cardType = String(card.cardType || "").trim().toLowerCase();
  const accountType = String(card.type || "").trim().toLowerCase();
  return cardType !== "charge" && accountType !== "charge" && accountType !== "business";
}

export function getKnownPositiveLimit(card: Card): number | null {
  for (const candidate of [card._plaidLimit, card.limit, card.creditLimit]) {
    const numeric = Number(candidate);
    if (Number.isFinite(numeric) && numeric > 0) return numeric;
  }
  return null;
}

export function computeCreditUtilizationSummary(
  cards: Card[] = [],
  reconnectConnectionIds?: ReadonlySet<string>,
): CreditUtilizationSummary {
  let totalCreditBalance = 0;
  let totalCreditLimit = 0;
  let largestCreditLimit = 0;
  let eligibleCardCount = 0;
  let modeledCardCount = 0;

  for (const card of cards) {
    if (!isEligibleRevolvingCard(card)) continue;
    eligibleCardCount += 1;

    const limit = getKnownPositiveLimit(card);
    if (limit == null) continue;

    modeledCardCount += 1;
    // Reconnect-aware, matching CreditCardsSection: a card whose Plaid
    // connection needs reconnection falls back to its manual balance rather
    // than a stale live balance, so utilization uses the same per-card figure
    // every other surface shows. Omitting the set understates utilization.
    totalCreditBalance += Math.max(0, getVisibleCardBalance(card, reconnectConnectionIds));
    totalCreditLimit += limit;
    largestCreditLimit = Math.max(largestCreditLimit, limit);
  }

  const unmodeledCardCount = eligibleCardCount - modeledCardCount;
  const hasKnownLimit = modeledCardCount > 0;
  const creditUtilization = hasKnownLimit ? (totalCreditBalance / totalCreditLimit) * 100 : null;
  return {
    totalCreditBalance,
    totalCreditLimit,
    creditUtilization,
    gaugeUtilization: creditUtilization == null ? 0 : Math.max(0, Math.min(creditUtilization, 100)),
    largestCreditLimit: largestCreditLimit > 0 ? largestCreditLimit : null,
    eligibleCardCount,
    modeledCardCount,
    unmodeledCardCount,
    hasKnownLimit,
    isPartial: hasKnownLimit && unmodeledCardCount > 0,
  };
}
