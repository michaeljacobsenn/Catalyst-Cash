// CARD RETENTION REVIEW — native keep / downgrade / close analysis.
//
// "Should I close or downgrade any cards?" previously had no native engine behind
// it, so the AI had to invent a framework from a card name and a balance. This
// module does the deterministic part — fee against captured credits, a floor on
// rewards actually earned, the utilization cost of losing a limit, and the age
// risks that make closing the wrong move — and the prompt narrates the verdict.
//
// Deliberately conservative: it prefers a product change to a closure, and it
// never returns close_candidate for a card whose closure would cost credit
// history or meaningfully raise utilization.

import { getVisibleCardBalance } from "./portfolio/cardBalances.js";
import { getKnownPositiveLimit, isEligibleRevolvingCard } from "./portfolio/creditUtilization.js";
import { buildCardEarnProfile, type CardEarnProfile } from "./cardEarnProfile.js";

import type { Card } from "../types/index.js";

export type CardRetentionVerdict = "keep" | "monitor" | "downgrade_candidate" | "close_candidate";

export interface CardRetentionFinding {
  cardName: string;
  verdict: CardRetentionVerdict;
  /** Why the verdict points where it does. */
  reasons: string[];
  /** Facts that specifically argue against closing, even when the fee does not pay. */
  blockers: string[];
  annualFee: number;
  annualFeeWaived: boolean;
  creditsCaptured: number | null;
  netFeeCost: number | null;
  /** Lower bound on rewards earned; real value can only be higher. */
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
/** Below this age, closing risks welcome-bonus clawback and visible AAoA damage. */
const YOUNG_ACCOUNT_MONTHS = 12;

function round(value: number | null, places = 2): number | null {
  if (value == null || !Number.isFinite(value)) return null;
  const factor = 10 ** places;
  return Math.round(value * factor) / factor;
}

interface CardMetrics {
  card: Card;
  name: string;
  limit: number | null;
  balance: number;
}

function collectMetrics(cards: Card[], reconnectConnectionIds?: ReadonlySet<string>): CardMetrics[] {
  return cards
    .filter((card) => card && !card.isCancelled)
    .map((card) => ({
      card,
      name: String(card.name || "Card"),
      limit: isEligibleRevolvingCard(card) ? getKnownPositiveLimit(card) : null,
      balance: Math.max(0, getVisibleCardBalance(card, reconnectConnectionIds)),
    }));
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
  } = {}
): CardRetentionReview | null {
  const cardList = Array.isArray(cards) ? cards.filter(Boolean) : [];
  if (cardList.length === 0) return null;

  const referenceDate = options.referenceDate || new Date();
  const metrics = collectMetrics(cardList, options.reconnectConnectionIds);
  const modeled = metrics.filter((entry) => entry.limit != null);
  const totalBalance = modeled.reduce((sum, entry) => sum + entry.balance, 0);
  const totalLimit = modeled.reduce((sum, entry) => sum + (entry.limit || 0), 0);
  const utilizationNow = totalLimit > 0 ? (totalBalance / totalLimit) * 100 : null;

  const ownedSinceDates = cardList
    .map((card) => (card.ownedSince ? String(card.ownedSince).slice(0, 10) : ""))
    .filter((value) => /^\d{4}-\d{2}-\d{2}$/.test(value))
    .sort();
  const oldestOwnedSince = ownedSinceDates[0] || null;

  const notes: string[] = [];
  if (metrics.length > modeled.length) {
    notes.push(
      `${metrics.length - modeled.length} card(s) have no known limit, so utilization-if-closed is unavailable for them.`
    );
  }

  const findings = metrics.map((entry) => {
    const { card, name, limit, balance } = entry;
    const annualFee = Math.max(0, Number(card.annualFee) || 0);
    const annualFeeWaived = Boolean(card.annualFeeWaived);
    const feeInEffect = annualFee > 0 && !annualFeeWaived;

    const credits =
      options.benefitCreditsByCard?.get(String(card.id || "")) ||
      options.benefitCreditsByCard?.get(name.toLowerCase()) ||
      null;
    const creditsCaptured = credits ? round(credits.usedValue) : null;
    const netFeeCost = feeInEffect ? round(annualFee - (creditsCaptured || 0)) : null;

    const spend = options.spendByCard?.get(String(card.id || "")) || null;
    const spend90Days = spend ? round(spend.spend) : null;

    // Floor on value returned: annualize observed spend and pay it at the card's
    // baseline rate. Bonus categories can only push the real number higher, so an
    // underwater verdict computed from this floor stays underwater.
    const earn =
      (card.id ? options.earnProfiles?.get(String(card.id)) : null) ??
      buildCardEarnProfile(card, options.customValuations || {}, referenceDate);
    const baselineYield = earn?.catchAllYield ?? earn?.catchAllMultiplier ?? null;
    const minimumRewardValue =
      spend90Days != null && baselineYield != null
        ? round((spend90Days * 4 * baselineYield) / 100)
        : null;

    // Closing removes this card's limit from the denominator; the debt itself does
    // not disappear, so the numerator is unchanged.
    const utilizationIfClosed =
      limit != null && totalLimit - limit > 0 ? round((totalBalance / (totalLimit - limit)) * 100, 1) : null;
    const utilizationDelta =
      utilizationIfClosed != null && utilizationNow != null
        ? round(utilizationIfClosed - utilizationNow, 1)
        : null;

    const ownedSince = card.ownedSince ? String(card.ownedSince).slice(0, 10) : null;
    const ageMonths = ownedSince
      ? Math.floor(
          (referenceDate.getTime() - new Date(`${ownedSince}T12:00:00Z`).getTime()) / (86400000 * 30.436875)
        )
      : null;
    const isOldestAccount = Boolean(ownedSince && oldestOwnedSince && ownedSince === oldestOwnedSince);

    const reasons: string[] = [];
    const blockers: string[] = [];

    if (isOldestAccount) blockers.push("Oldest tracked account; closing it shortens credit history.");
    // A future ownedSince is a data-entry error, not a young account; guard the
    // lower bound so a negative age never reaches the prompt as prose.
    if (ageMonths != null && ageMonths >= 0 && ageMonths < YOUNG_ACCOUNT_MONTHS) {
      blockers.push(`Opened ${ageMonths} month(s) ago; closing early risks welcome-bonus clawback.`);
    }
    if (utilizationDelta != null && utilizationDelta >= MATERIAL_UTILIZATION_DELTA) {
      blockers.push(
        `Closing raises overall utilization by ${utilizationDelta} points (to ${utilizationIfClosed}%).`
      );
    }
    if (balance > 0) blockers.push("Carries a balance; clear it before changing the account.");

    // Reasons carry the *why* only. Every amount they would quote is already a
    // structured field on the finding, which the prompt renderers format in the
    // user's currency — repeating them here produced unlabeled bare numbers
    // sitting next to the same values formatted.
    let verdict: CardRetentionVerdict = "keep";
    if (feeInEffect) {
      if (netFeeCost != null && netFeeCost <= 0) {
        reasons.push("Captured credits already cover the annual fee.");
        verdict = "keep";
      } else if (spend90Days === 0) {
        reasons.push("Pays an annual fee with no spend in the last 90 days.");
        // A 90-day window cannot distinguish a dead card from a seasonal or
        // annual-use one, so the verdict must carry that limit with it.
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
      } else if (minimumRewardValue != null && netFeeCost != null && minimumRewardValue >= netFeeCost) {
        reasons.push("Baseline rewards on observed spend cover the net fee after credits.");
        verdict = "keep";
      } else if (netFeeCost != null) {
        reasons.push("Net fee after credits is not covered by baseline rewards on observed spend.");
        verdict = "downgrade_candidate";
      }
      if (credits && credits.totalValue > credits.usedValue) {
        reasons.push("Some credits are still unused; capturing them changes this math.");
      }
    } else if (spend90Days === 0) {
      // No fee means closing saves nothing while costing limit and age.
      reasons.push("No annual fee and no recent spend; keeping it open costs nothing and preserves limit and age.");
      verdict = "monitor";
    } else if (spend90Days == null) {
      // Unknown usage is not evidence of use, so do not assert the card is active.
      reasons.push("No annual fee, and no usage data is attributed to this card; there is nothing to save by closing it.");
      verdict = "keep";
    } else {
      reasons.push("No annual fee and in active use.");
      verdict = "keep";
    }

    // A downgrade candidate only becomes a close candidate when nothing argues
    // against losing the account outright, and only on observed disuse — never on
    // missing usage data.
    if (verdict === "downgrade_candidate" && blockers.length === 0 && annualFee > 0 && spend90Days != null) {
      reasons.push("No age or utilization cost to closing, so a product change or closure both work.");
      verdict = "close_candidate";
    }
    if (verdict === "close_candidate" && blockers.length > 0) verdict = "downgrade_candidate";

    if (annualFeeWaived && annualFee > 0) {
      reasons.push("The annual fee is marked waived, so it is not a cost to remove.");
    }

    return {
      cardName: name,
      verdict,
      reasons,
      blockers,
      annualFee,
      annualFeeWaived,
      creditsCaptured,
      netFeeCost,
      minimumRewardValue,
      spend90Days,
      accountAgeMonths: ageMonths != null && ageMonths >= 0 ? ageMonths : null,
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
    return (right.netFeeCost || 0) - (left.netFeeCost || 0);
  });

  return {
    utilizationNow: round(utilizationNow, 1),
    findings,
    notes,
  };
}
