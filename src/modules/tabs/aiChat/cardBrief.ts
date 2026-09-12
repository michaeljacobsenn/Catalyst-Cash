// CARD BRIEF — per-card summarization for the compact financial brief.
//
// Split out of transport.ts: the card side now carries account age, annual-fee
// timing, ledger-derived usage, earn structure, and fee-offsetting credits, which
// is more than belongs inside the general brief builder.

import { buildCardEarnProfile, type CardEarnProfile } from "../../cardEarnProfile.js";
import { getRewardsCatalogMetadata, resolveCatalogCardKey } from "../../rewardsCatalog.js";
import { getDecisionEligibleAnnualFee } from "../../cardAnnualFeeProvenance.js";
import { aggregateCardBenefitCreditsByCard, type CardBenefitAggregate } from "../../cardBenefits.js";
import {
  daysBetween,
  hasTransactionFeed,
  summarizeCardSpend,
  type CardSpendRollup,
} from "../../cardSpendWindow.js";
import {
  cardBalanceValue,
  cardLimitValue,
  knownCardBalanceValue,
  knownCardLimitValue,
  roundMoney,
  safeContextLabel,
  toNumber,
} from "./briefPrimitives.js";

import type { Card } from "../../../types/index.js";

export type { CardEarnProfile, CardSpendRollup };
export { summarizeCardSpend };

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

export function buildRewardsComparisonCoverage(
  cards: Card[] | null | undefined,
  earnProfiles: Map<string, CardEarnProfile | null>
) {
  const wallet = Array.isArray(cards) ? cards.filter(Boolean) : [];
  const ids = wallet.map((card) => String(card?.id || "").trim());
  const profiles = ids.map((id) => earnProfiles.get(id) || null);
  const catalogKeys = profiles.map((profile) => profile?.catalogKey || null);
  const walletCardNames = wallet
    .map((card) => resolveCatalogCardKey(card?.name, {
      institution: card?.institution,
      issuer: card?.issuer,
    }))
    .filter((name): name is string => Boolean(name));
  const eligibleCardCount = profiles.filter((profile) => profile?.catalogMatched === true).length;
  const identityClosed = ids.every(Boolean)
    && new Set(ids).size === ids.length
    && catalogKeys.every(Boolean)
    && new Set(catalogKeys).size === catalogKeys.length;
  const globalCoverage = getRewardsCatalogMetadata().coverage;
  return {
    comparisonEligible: false,
    walletCardNames: [...new Set(walletCardNames)].sort(),
    eligibleCardCount: identityClosed ? eligibleCardCount : 0,
    walletCardCount: wallet.length,
    globalEligibleRecordCount: globalCoverage.eligible,
    globalRecordCount: globalCoverage.denominator,
  };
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
  cardBenefits: unknown = null,
  reconnectConnectionIds?: ReadonlySet<string>,
  currencyCode?: string | null
) {
  if (!Array.isArray(cards) || cards.length === 0) return [];
  const benefitsByKey = aggregateCardBenefitCreditsByCard(cardBenefits);
  const referenceCandidate = new Date(`${todayStr}T12:00:00.000Z`);
  const referenceDate = Number.isFinite(referenceCandidate.getTime()) ? referenceCandidate : new Date();
  const ownedSinceDates = cards
    .filter(Boolean)
    .map((card) => (card?.ownedSince ? String(card.ownedSince).slice(0, 10) : ""))
    .filter((value) => /^\d{4}-\d{2}-\d{2}$/.test(value))
    .sort();
  const oldestOwnedSince = ownedSinceDates[0] || null;

  return [...cards]
    .filter(Boolean)
    .sort((left, right) => {
      const rightBalance = cardBalanceValue(right, reconnectConnectionIds);
      const leftBalance = cardBalanceValue(left, reconnectConnectionIds);
      if (rightBalance !== leftBalance) return rightBalance - leftBalance;
      return cardLimitValue(right) - cardLimitValue(left);
    })
    .map((card, index) => {
      const balance = knownCardBalanceValue(card, reconnectConnectionIds);
      const limit = knownCardLimitValue(card);
      const ownedSince = card?.ownedSince ? String(card.ownedSince).slice(0, 10) : null;
      const ageDays = ownedSince ? daysBetween(ownedSince, todayStr) : null;
      const annualFeeDecision = getDecisionEligibleAnnualFee(card, {
        currencyCode,
        referenceDate,
      });
      const annualFee = annualFeeDecision?.amount ?? null;
      const earn = (card?.id ? earnProfiles.get(String(card.id)) : null) ?? null;
      const canonicalProductName = resolveCatalogCardKey(card?.name, {
        institution: card?.institution,
        issuer: card?.issuer,
      });
      const publicProductName =
        earn?.catalogMatched && earn.catalogKey ? earn.catalogKey : null;
      // Look up by the real card id; the id exposed in the brief is positional.
      // A missing entry means spend is unknowable for this card, not zero.
      const spend = card?.id ? cardSpend.get(String(card.id)) : undefined;
      const promoAprExp = card?.hasPromoApr && card?.promoAprExp ? String(card.promoAprExp).slice(0, 10) : null;
      const promoAprDaysAway = promoAprExp ? daysBetween(todayStr, promoAprExp) : null;
      const promoMonthsRemaining = promoAprDaysAway != null && promoAprDaysAway >= 0
        ? Math.max(1, Math.ceil(promoAprDaysAway / 30.436875))
        : null;
      const reconnectRequired = Boolean(
        card?._plaidManualFallback ||
        (card?._plaidConnectionId && reconnectConnectionIds?.has(String(card._plaidConnectionId)))
      );
      return {
        id: `card-${index + 1}`,
        // A catalog match emits only the canonical public product, not an alias
        // decorated with user-authored text or prompt-like instructions.
        name: safeContextLabel(publicProductName || card?.name, `Credit card ${index + 1}`),
        canonicalProductName,
        institution: safeContextLabel(card?.institution || card?.issuer, ""),
        balance,
        limit,
        utilization: balance != null && limit != null ? Math.round((Math.max(0, balance) / limit) * 1000) / 10 : null,
        apr: toNumber(card?.apr),
        hasPromoApr: Boolean(card?.hasPromoApr),
        promoApr: card?.hasPromoApr ? toNumber(card?.promoAprAmount) : null,
        promoAprExp,
        promoAprDaysAway,
        promoMonthlyPayoffNeeded: promoMonthsRemaining != null && balance != null && balance > 0
          ? roundMoney(balance / promoMonthsRemaining)
          : null,
        minPayment: toNumber(card?.minPayment),
        annualFee,
        annualFeeSource: annualFeeDecision?.source ?? null,
        annualFeeCurrencyCode: annualFeeDecision?.currencyCode ?? null,
        annualFeeDue: card?.annualFeeDue ? String(card.annualFeeDue) : null,
        // A waived fee must never read as a reason to close the card.
        annualFeeWaived: Boolean(card?.annualFeeWaived),
        annualFeeDaysAway: annualFee != null && annualFee > 0 && !card?.annualFeeWaived
          ? annualFeeDaysAway(card?.annualFeeDue, todayStr)
          : null,
        // Account age is a closure-review input, but its effect is not immediate
        // deletion: positive closed accounts can remain on reports for years.
        // First-year cards also require issuer-specific terms review.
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
        reconnectRequired,
        balanceObservedAt: reconnectRequired
          ? card?.balanceObservedAt || null
          : card?._plaidBalanceObservedAt || card?._plaidLastSync || card?.balanceObservedAt || null,
        // Null (not 0) when no ledger is retained at all, so "no data" never reads
        // as "never used" — the difference decides a close recommendation.
        spend90Days: spend ? roundMoney(spend.spend) : null,
        transactionCount90Days: spend ? spend.count : null,
        lastUsedDate: spend?.lastUsedDate || null,
        daysSinceLastUse: spend?.lastUsedDate ? daysBetween(spend.lastUsedDate, todayStr) : null,
        // What the card earns, and the credits that offset its fee.
        earn,
        benefitCredits: summarizeBenefitCreditsForCard(card, benefitsByKey),
      };
    });
}
