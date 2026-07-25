// CARD BRIEF — per-card summarization for the compact financial brief.
//
// Split out of transport.ts: the card side now carries account age, annual-fee
// timing, ledger-derived usage, earn structure, and fee-offsetting credits, which
// is more than belongs inside the general brief builder.

import { buildCardEarnProfile, type CardEarnProfile } from "../../cardEarnProfile.js";
import { aggregateCardBenefitCreditsByCard, type CardBenefitAggregate } from "../../cardBenefits.js";
import {
  cardBalanceValue,
  cardLimitValue,
  daysBetween,
  normalizeTransactionDate,
  roundMoney,
  safeContextLabel,
  toNumber,
} from "./briefPrimitives.js";

import type { Card } from "../../../types/index.js";
import type { TransactionRecord } from "../transactionFeed/types";

export type { CardEarnProfile };

/**
 * Resolves the next occurrence of a stored annual-fee date. The stored value can
 * be a past anniversary, so roll it forward to the upcoming hit — "the fee lands
 * in 26 days" is the decision-relevant fact, not the year it first posted.
 */
function annualFeeDaysAway(annualFeeDue: unknown, todayStr: string): number | null {
  const raw = String(annualFeeDue || "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
  const today = new Date(`${todayStr}T12:00:00Z`);
  if (!Number.isFinite(today.getTime())) return null;
  const [, month, day] = raw.split("-");
  for (let yearOffset = 0; yearOffset <= 1; yearOffset += 1) {
    const candidate = `${today.getUTCFullYear() + yearOffset}-${month}-${day}`;
    const days = daysBetween(todayStr, candidate);
    if (days != null && days >= 0) return days;
  }
  return null;
}

export interface CardSpendRollup {
  spend: number;
  count: number;
  lastUsedDate: string | null;
}

const CARD_SPEND_LOOKBACK_DAYS = 90;

function hasTransactionFeed(card: Card | null | undefined): boolean {
  return Boolean(card?._plaidAccountId || card?._plaidConnectionId);
}

/**
 * Rolls retained transactions up per card. Transactions already carry
 * linkedCardId; without this rollup the ledger only reached the AI as anonymous
 * category totals, so "which cards do I actually use" was unanswerable.
 * Refunds and statement credits are excluded so a big refund cannot read as use.
 *
 * A card is present in the result only when its spend is *knowable*: it has
 * in-window activity, or a ledger exists and the card has a feed that would have
 * reported activity. Absent means genuinely unknown, never "unused" — a manual
 * card the user swipes without importing transactions must not look dormant.
 */
export function summarizeCardSpend(
  transactions: TransactionRecord[] | null | undefined,
  todayStr: string,
  cards: Card[] | null | undefined = []
): Map<string, CardSpendRollup> {
  const ledger = Array.isArray(transactions) ? transactions : [];
  const rollup = new Map<string, CardSpendRollup>();
  const everAttributed = new Set<string>();

  for (const transaction of ledger) {
    const cardId = transaction?.linkedCardId ? String(transaction.linkedCardId) : "";
    if (!cardId) continue;
    everAttributed.add(cardId);
    const date = normalizeTransactionDate(transaction?.date);
    if (!date) continue;
    const age = daysBetween(date, todayStr);
    if (age == null || age < 0 || age > CARD_SPEND_LOOKBACK_DAYS) continue;
    const current = rollup.get(cardId) || { spend: 0, count: 0, lastUsedDate: null };
    if (!transaction?.isCredit) {
      current.spend += Math.abs(Number(transaction?.amount) || 0);
      current.count += 1;
      if (!current.lastUsedDate || date > current.lastUsedDate) current.lastUsedDate = date;
    }
    rollup.set(cardId, current);
  }

  // Seed explicit zeros for dormant-but-observable cards. Without this the exact
  // cards a keep/close question is about are indistinguishable from unknowns, and
  // the retention engine would never flag one.
  if (ledger.length > 0) {
    for (const card of Array.isArray(cards) ? cards : []) {
      const cardId = card?.id ? String(card.id) : "";
      if (!cardId || rollup.has(cardId)) continue;
      if (hasTransactionFeed(card) || everAttributed.has(cardId)) {
        rollup.set(cardId, { spend: 0, count: 0, lastUsedDate: null });
      }
    }
  }

  return rollup;
}

/**
 * Builds every card's earn profile once, keyed by card id. Resolving rates is the
 * most expensive step in assembling the brief — each profile runs a catalog lookup
 * per reward category — so the brief and the retention engine share one pass
 * instead of each computing its own.
 */
export function buildCardEarnProfiles(
  cards: Card[] | null | undefined,
  customValuations: Record<string, number | undefined> = {},
  referenceDate: Date = new Date()
): Map<string, CardEarnProfile | null> {
  const profiles = new Map<string, CardEarnProfile | null>();
  for (const card of Array.isArray(cards) ? cards : []) {
    const cardId = card?.id ? String(card.id) : "";
    if (!cardId || profiles.has(cardId)) continue;
    profiles.set(cardId, buildCardEarnProfile(card, customValuations, referenceDate));
  }
  return profiles;
}

/** Looks a card up in the shared benefit aggregate by id, then by name. */
function findBenefitAggregate(card: Card, byKey: Map<string, CardBenefitAggregate>) {
  return (
    (card?.id ? byKey.get(String(card.id)) : undefined) ||
    byKey.get(String(card?.name || "").toLowerCase()) ||
    null
  );
}

function summarizeBenefitCreditsForCard(card: Card, byKey: Map<string, CardBenefitAggregate>) {
  const matched = findBenefitAggregate(card, byKey);
  if (!matched || matched.benefits.length === 0) return null;
  return {
    totalValue: matched.totalValue,
    usedValue: matched.usedValue,
    remainingValue: matched.remainingValue,
    items: matched.benefits.slice(0, 6).map((benefit) => ({
      name: safeContextLabel(benefit.name, "Credit"),
      amount: roundMoney(benefit.amount),
      usedAmount: roundMoney(benefit.usedAmount),
      cadence: benefit.cadence,
    })),
  };
}

export function summarizeCards(
  cards: Card[] | null | undefined,
  todayStr = new Date().toISOString().slice(0, 10),
  cardSpend: Map<string, CardSpendRollup> = new Map(),
  earnProfiles: Map<string, CardEarnProfile | null> = new Map(),
  cardBenefits: unknown = null
) {
  if (!Array.isArray(cards) || cards.length === 0) return [];
  const benefitsByKey = aggregateCardBenefitCreditsByCard(cardBenefits);
  const ownedSinceDates = cards
    .filter(Boolean)
    .map((card) => (card?.ownedSince ? String(card.ownedSince).slice(0, 10) : ""))
    .filter((value) => /^\d{4}-\d{2}-\d{2}$/.test(value))
    .sort();
  const oldestOwnedSince = ownedSinceDates[0] || null;

  return [...cards]
    .filter(Boolean)
    .sort((left, right) => {
      const rightBalance = cardBalanceValue(right);
      const leftBalance = cardBalanceValue(left);
      if (rightBalance !== leftBalance) return rightBalance - leftBalance;
      return cardLimitValue(right) - cardLimitValue(left);
    })
    .slice(0, 12)
    .map((card, index) => {
      const balance = cardBalanceValue(card);
      const limit = cardLimitValue(card);
      const ownedSince = card?.ownedSince ? String(card.ownedSince).slice(0, 10) : null;
      const ageDays = ownedSince ? daysBetween(ownedSince, todayStr) : null;
      const annualFee = toNumber(card?.annualFee);
      // Look up by the real card id; the id exposed in the brief is positional.
      // A missing entry means spend is unknowable for this card, not zero.
      const spend = card?.id ? cardSpend.get(String(card.id)) : undefined;
      return {
        id: `card-${index + 1}`,
        name: safeContextLabel(card?.name, `Credit card ${index + 1}`),
        institution: safeContextLabel(card?.institution || card?.issuer, ""),
        balance,
        limit,
        utilization: limit > 0 ? Math.round((balance / limit) * 1000) / 10 : null,
        apr: toNumber(card?.apr),
        minPayment: toNumber(card?.minPayment),
        annualFee,
        annualFeeDue: card?.annualFeeDue ? String(card.annualFeeDue) : null,
        // A waived fee must never read as a reason to close the card.
        annualFeeWaived: Boolean(card?.annualFeeWaived),
        annualFeeDaysAway: annualFee != null && annualFee > 0 && !card?.annualFeeWaived
          ? annualFeeDaysAway(card?.annualFeeDue, todayStr)
          : null,
        // Account age drives close decisions (average-age-of-accounts damage, and
        // welcome-bonus clawback risk under a year) but was never sent before.
        ownedSince,
        ownedSinceEstimated: Boolean(card?.ownedSinceEstimated),
        accountAgeMonths: ageDays != null && ageDays >= 0 ? Math.floor(ageDays / 30.436875) : null,
        isOldestAccount: Boolean(ownedSince && oldestOwnedSince && ownedSince === oldestOwnedSince),
        // Charge cards have no limit and cannot carry utilization.
        cardType: safeContextLabel(card?.cardType || card?.type, ""),
        statementCloseDay: toNumber(card?.statementCloseDay),
        paymentDueDay: toNumber(card?.paymentDueDay ?? card?.dueDay),
        last4: null,
        plaidLinked: hasTransactionFeed(card),
        // Null (not 0) when no ledger is retained at all, so "no data" never reads
        // as "never used" — the difference decides a close recommendation.
        spend90Days: spend ? roundMoney(spend.spend) : null,
        transactionCount90Days: spend ? spend.count : null,
        lastUsedDate: spend?.lastUsedDate || null,
        daysSinceLastUse: spend?.lastUsedDate ? daysBetween(spend.lastUsedDate, todayStr) : null,
        // What the card earns, and the credits that offset its fee.
        earn: (card?.id ? earnProfiles.get(String(card.id)) : null) ?? null,
        benefitCredits: summarizeBenefitCreditsForCard(card, benefitsByKey),
      };
    });
}
