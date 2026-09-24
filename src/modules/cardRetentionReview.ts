// CARD RETENTION REVIEW — native keep / downgrade / close screening.
//
// "Should I close or downgrade any cards?" previously had no native engine behind
// it, so the AI had to invent a framework from a card name and a balance. This
// module does the deterministic part: compare a known fee with tracked credits,
// project baseline rewards at the recent spend pace, and surface utilization,
// balance, age, and evidence gaps before the prompt narrates the result.
//
// Deliberately conservative: it prefers a product change to a closure review and
// never turns missing benefits, usage, age, or limit data into permission to close.

import { getKnownVisibleCardBalance } from "./portfolio/cardBalances.js";
import { getKnownPositiveLimit, isEligibleRevolvingCard } from "./portfolio/creditUtilization.js";
import { buildCardEarnProfile, type CardEarnProfile } from "./cardEarnProfile.js";
import { getDecisionEligibleAnnualFee } from "./cardAnnualFeeProvenance.js";

import type { Card } from "../types/index.js";
import { isRestrictedRewardCurrency } from "./restrictedRewardCurrencies.js";

export type CardRetentionVerdict = "keep" | "monitor" | "downgrade_candidate" | "close_candidate";

export interface CardRetentionFinding {
  cardName: string;
  verdict: CardRetentionVerdict;
  /** Why the verdict points where it does. */
  reasons: string[];
  /** Facts that specifically argue against closing, even when the fee does not pay. */
  blockers: string[];
  annualFee: number;
  annualFeeKnown: boolean;
  annualFeeWaived: boolean;
  creditsTracked: boolean;
  creditsCaptured: number | null;
  netFeeCost: number | null;
  /**
   * Annualized baseline-reward estimate at the recent 90-day spend pace.
   * Kept under its original transport key for backward compatibility; it is a
   * screening estimate, not a guaranteed floor or an exact annual total.
   */
  minimumRewardValue: number | null;
  spend90Days: number | null;
  accountAgeMonths: number | null;
  utilizationIfClosed: number | null;
  utilizationDelta: number | null;
}

export interface CardRetentionReview {
  utilizationNow: number | null;
  findings: CardRetentionFinding[];
  notes: string[];
}

/** Utilization increase (points) treated as material enough to block a closure. */
const MATERIAL_UTILIZATION_DELTA = 5;
/** Below this age, issuer terms and first-year economics need explicit review. */
const YOUNG_ACCOUNT_MONTHS = 12;

function round(value: number | null, places = 2): number | null {
  if (value == null || !Number.isFinite(value)) return null;
  const factor = 10 ** places;
  return Math.round(value * factor) / factor;
}

interface CardMetrics {
  card: Card;
  name: string;
  isRevolving: boolean;
  limit: number | null;
  balance: number | null;
}

function collectMetrics(cards: Card[], reconnectConnectionIds?: ReadonlySet<string>): CardMetrics[] {
  return cards
    .filter((card) => card && !card.isCancelled)
    .map((card) => {
      const isRevolving = isEligibleRevolvingCard(card);
      return {
        card,
        name: String(card.name || "Card"),
        isRevolving,
        limit: isRevolving ? getKnownPositiveLimit(card) : null,
        balance: (() => {
          const knownBalance = getKnownVisibleCardBalance(card, reconnectConnectionIds);
          return knownBalance == null ? null : Math.max(0, knownBalance);
        })(),
      };
    });
}

/**
 * Builds the keep/downgrade/close review for a card portfolio.
 *
 * @param cards The user's stored cards.
 * @param options.benefitCreditsByCard Credits captured per card id or lowercased name.
 * @param options.spendByCard 90-day spend per card id, from the ledger rollup.
 * @param options.reconnectConnectionIds Plaid connections needing reconnection.
 * @param options.referenceDate "Today" for age math.
 */
export function buildCardRetentionReview(
  cards: Card[] | null | undefined,
  options: {
    benefitCreditsByCard?: Map<string, { totalValue: number; usedValue: number }>;
    spendByCard?: Map<string, { spend: number; count: number }>;
    customValuations?: Record<string, number | undefined>;
    /** Precomputed per-card earn profiles; recomputed here when not supplied. */
    earnProfiles?: Map<string, CardEarnProfile | null>;
    reconnectConnectionIds?: ReadonlySet<string> | undefined;
    referenceDate?: Date;
    currencyCode?: string | null | undefined;
  } = {}
): CardRetentionReview | null {
  const cardList = Array.isArray(cards) ? cards.filter(Boolean) : [];
  if (cardList.length === 0) return null;

  const referenceDate = options.referenceDate || new Date();
  const metrics = collectMetrics(cardList, options.reconnectConnectionIds);
  const modeled = metrics.filter((entry) => entry.limit != null);
  const unknownModeledBalanceCount = modeled.filter((entry) => entry.balance == null).length;
  const totalBalance = modeled.reduce((sum, entry) => sum + (entry.balance ?? 0), 0);
  const totalLimit = modeled.reduce((sum, entry) => sum + (entry.limit || 0), 0);
  const utilizationNow = totalLimit > 0 && unknownModeledBalanceCount === 0
    ? (totalBalance / totalLimit) * 100
    : null;

  const ownedSinceDates = cardList
    .map((card) => (card.ownedSince ? String(card.ownedSince).slice(0, 10) : ""))
    .filter((value) => /^\d{4}-\d{2}-\d{2}$/.test(value))
    .sort();
  const oldestOwnedSince = ownedSinceDates[0] || null;

  const notes: string[] = [
    "This screening does not predict a credit-score change. Closing can reduce available credit promptly, while a positive closed account may remain on credit reports for years.",
  ];
  const revolvingWithoutKnownLimit = metrics.filter((entry) => entry.isRevolving && entry.limit == null).length;
  if (revolvingWithoutKnownLimit > 0) {
    notes.push(
      `${revolvingWithoutKnownLimit} revolving card(s) have no known limit, so utilization-if-closed is unavailable for them.`
    );
  }
  if (unknownModeledBalanceCount > 0) {
    notes.push(
      `${unknownModeledBalanceCount} card(s) with a known limit have no usable balance, so portfolio utilization and closure impact are unavailable.`
    );
  }

  const findings = metrics.map((entry) => {
    const { card, name, isRevolving, limit, balance } = entry;
    const annualFeeDecision = getDecisionEligibleAnnualFee(card, {
      currencyCode: options.currencyCode,
      referenceDate,
    });
    const annualFeeKnown = annualFeeDecision != null;
    const annualFee = annualFeeDecision?.amount ?? 0;
    const annualFeeWaived = Boolean(card.annualFeeWaived);
    const feeInEffect = annualFeeKnown && annualFee > 0 && !annualFeeWaived;

    const credits =
      options.benefitCreditsByCard?.get(String(card.id || "")) ||
      options.benefitCreditsByCard?.get(name.toLowerCase()) ||
      null;
    const creditsTracked = Boolean(
      credits &&
        Number.isFinite(Number(credits.totalValue)) &&
        Number.isFinite(Number(credits.usedValue))
    );
    const creditsCaptured = creditsTracked ? round(Number(credits?.usedValue)) : null;
    const netFeeCost =
      feeInEffect && creditsCaptured != null ? round(annualFee - creditsCaptured) : null;

    const spend = options.spendByCard?.get(String(card.id || "")) || null;
    const spend90Days = spend ? round(spend.spend) : null;

    // Screening estimate only: annualize the recent 90-day spend pace and apply
    // the baseline earn rate. Bonus categories can lift value, but seasonality,
    // exclusions, and a nonrepresentative quarter can move the annual result in
    // either direction. Never use a shortfall here as proof the card is underwater.
    const earn =
      (card.id ? options.earnProfiles?.get(String(card.id)) : null) ??
      buildCardEarnProfile(card, options.customValuations || {}, referenceDate);
    // A merchant-restricted reward has no cash value to screen against a fee: unknown, never $0.
    const baselineYield = isRestrictedRewardCurrency(earn?.currency)
      ? null
      : earn?.catchAllYield ?? earn?.catchAllMultiplier ?? null;
    const minimumRewardValue =
      spend90Days != null && baselineYield != null
        ? round((spend90Days * 4 * baselineYield) / 100)
        : null;

    // Closing removes this card's limit from the denominator; the debt itself does
    // not disappear, so the numerator is unchanged.
    const utilizationIfClosed =
      utilizationNow != null && limit != null && totalLimit - limit > 0
        ? round((totalBalance / (totalLimit - limit)) * 100, 1)
        : null;
    const utilizationDelta =
      utilizationIfClosed != null && utilizationNow != null
        ? round(utilizationIfClosed - utilizationNow, 1)
        : null;

    const ownedSince = card.ownedSince ? String(card.ownedSince).slice(0, 10) : null;
    const calculatedAgeMonths = ownedSince
      ? Math.floor(
          (referenceDate.getTime() - new Date(`${ownedSince}T12:00:00Z`).getTime()) / (86400000 * 30.436875)
        )
      : null;
    const ageMonths =
      calculatedAgeMonths != null &&
      Number.isFinite(calculatedAgeMonths) &&
      calculatedAgeMonths >= 0
        ? calculatedAgeMonths
        : null;
    const isOldestAccount = Boolean(
      ageMonths != null && ownedSince && oldestOwnedSince && ownedSince === oldestOwnedSince
    );

    const reasons: string[] = [];
    const blockers: string[] = [];

    if (feeInEffect && !creditsTracked) {
      blockers.push("Benefit usage is not tracked; verify current credits and perks before changing or closing.");
    }
    if (ageMonths == null) {
      blockers.push("Open date is unknown or invalid; credit-age impact cannot be evaluated.");
    } else if (card.ownedSinceEstimated) {
      blockers.push("Open date is estimated; verify account age before closing.");
    }
    if (isOldestAccount) {
      blockers.push(
        "Oldest tracked account; review long-term credit-age impact before closing (a positive closed account can remain on reports for years)."
      );
    }
    if (ageMonths != null && ageMonths < YOUNG_ACCOUNT_MONTHS) {
      blockers.push(
        `Opened ${ageMonths} month(s) ago; review the cardholder agreement, welcome-offer terms, and annual-fee timing before any change.`
      );
    }
    if (isRevolving && limit == null) {
      blockers.push("Credit limit is unknown; utilization impact cannot be evaluated.");
    } else if (limit != null && totalLimit - limit <= 0) {
      blockers.push("Only modeled revolving credit limit; closing would leave no modeled revolving limit.");
    }
    if (utilizationDelta != null && utilizationDelta >= MATERIAL_UTILIZATION_DELTA) {
      blockers.push(
        `Closing raises overall utilization by ${utilizationDelta} points (to ${utilizationIfClosed}%).`
      );
    }
    if (balance == null) {
      blockers.push("Balance is unknown; confirm the current balance before any closure decision.");
    } else if (balance > 0) {
      blockers.push("Carries a balance; closing does not erase the debt, so confirm payment and transfer terms.");
    }

    // Reasons carry the *why* only. Every amount they would quote is already a
    // structured field on the finding, which the prompt renderers format in the
    // user's currency — repeating them here produced unlabeled bare numbers
    // sitting next to the same values formatted.
    let verdict: CardRetentionVerdict = "keep";
    if (!annualFeeKnown) {
      reasons.push(
        "Annual-fee data is missing or invalid, so the cost of keeping this card cannot be evaluated."
      );
      verdict = "monitor";
    } else if (feeInEffect) {
      if (!creditsTracked || netFeeCost == null) {
        reasons.push(
          "Pays a known annual fee, but benefit usage is not tracked, so the net cost is unknown."
        );
        if (spend90Days === 0) {
          reasons.push(
            "No spend is observed in the 90-day window, but missing benefit data prevents an action recommendation."
          );
        }
        verdict = "monitor";
      } else if (netFeeCost <= 0) {
        reasons.push("Tracked credits already cover the annual fee.");
        verdict = "keep";
      } else if (spend90Days === 0) {
        reasons.push("Pays an annual fee with no spend observed in the last 90 days.");
        reasons.push(
          "Disuse is measured over 90 days only, so confirm this is not a seasonal or once-a-year card before acting."
        );
        verdict = "downgrade_candidate";
      } else if (spend90Days == null) {
        // The rewards floor is unknowable without usage, so the fee cannot be
        // judged. Absent evidence must not become an action recommendation.
        reasons.push(
          "Pays an annual fee, but no usage data is attributed to this card, so whether it pays for itself is unknown."
        );
        verdict = "monitor";
      } else if (minimumRewardValue != null && minimumRewardValue >= netFeeCost) {
        reasons.push(
          "At the recent 90-day spend pace, annualized baseline rewards are projected to cover the net fee after tracked credits."
        );
        reasons.push("Confirm the recent period is representative before relying on this projection.");
        verdict = "keep";
      } else if (minimumRewardValue != null) {
        reasons.push(
          "The annualized baseline estimate is below the tracked net fee, but category bonuses, other perks, and seasonality can change total value; this does not prove the card is underwater."
        );
        verdict = "monitor";
      } else {
        reasons.push(
          "The net fee is known, but the card's earn structure is unresolved, so value cannot be evaluated."
        );
        verdict = "monitor";
      }
      if (creditsTracked && Number(credits?.totalValue) > Number(credits?.usedValue)) {
        reasons.push("Some tracked credits are still unused; capturing them changes this screening.");
      }
    } else if (spend90Days === 0) {
      reasons.push(
        "No annual fee is currently in effect and no recent spend is observed; closing saves no fee."
      );
      verdict = "monitor";
    } else if (spend90Days == null) {
      reasons.push(
        "No annual fee is currently in effect, and no usage data is attributed to this card; closing saves no fee."
      );
      verdict = "keep";
    } else {
      reasons.push("No annual fee is currently in effect and the card has observed recent use.");
      verdict = "keep";
    }

    // Closure is only a review candidate: known fee, explicitly tracked benefits,
    // fresh observable zero spend, known age and limit impact, no balance, and no
    // closure caution. The product-change path remains preferable.
    if (
      verdict === "downgrade_candidate" &&
      blockers.length === 0 &&
      feeInEffect &&
      creditsTracked &&
      spend90Days === 0
    ) {
      reasons.push(
        "Known fee, tracked benefits, and observable zero spend make both product change and closure worth reviewing; verify issuer eligibility and terms before acting."
      );
      verdict = "close_candidate";
    }

    if (annualFeeWaived && annualFee > 0) {
      reasons.push("The annual fee is marked waived, so it is not a cost to remove.");
    }

    return {
      cardName: name,
      verdict,
      reasons,
      blockers,
      annualFee,
      annualFeeKnown,
      annualFeeWaived,
      creditsTracked,
      creditsCaptured,
      netFeeCost,
      minimumRewardValue,
      spend90Days,
      accountAgeMonths: ageMonths,
      utilizationIfClosed,
      utilizationDelta,
    };
  });

  const verdictRank: Record<CardRetentionVerdict, number> = {
    close_candidate: 0,
    downgrade_candidate: 1,
    monitor: 2,
    keep: 3,
  };
  findings.sort((left, right) => {
    const rankDelta = verdictRank[left.verdict] - verdictRank[right.verdict];
    if (rankDelta !== 0) return rankDelta;
    return (right.netFeeCost ?? -1) - (left.netFeeCost ?? -1);
  });

  return {
    utilizationNow: round(utilizationNow, 1),
    findings,
    notes,
  };
}
