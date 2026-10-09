// CARD EARN PROFILE — compact per-card reward structure for AI prompts.
//
// The app already resolves earn rates natively (rewardsCatalog), but none of that
// reached the AI: it saw a card's name, balance, and fee with no idea what the card
// actually earns. Without the earn side, "is this fee worth it?" and "what would I
// lose by downgrading?" are unanswerable, which is why those answers read generic.
//
// This summarizes rates through the receipt-gated multiplier entrypoint rather than
// reading catalog fields directly. Automatic AI context excludes user rate overrides
// and unverified issuer modifiers; explicit manual previews preserve them.

import {
  getCardMultiplier,
  getHomeRewardRuleEvidence,
  getVerifiedCardMultiplier,
  getRotatingCalendarCategories,
  resolveCatalogCardKey,
} from "./rewardsCatalog.js";

import type { Card, MerchantCategory } from "../types/index.js";

const EARN_CATEGORIES: MerchantCategory[] = [
  "dining",
  "groceries",
  "gas",
  "travel",
  "transit",
  "online_shopping",
  "home_improvement",
  "wholesale_clubs",
  "streaming",
  "drugstores",
  "utilities",
  "shipping",
];

/** Number of bonus categories kept per card — enough to characterize the card. */
const MAX_BONUS_CATEGORIES = 5;

export interface CardEarnRate {
  category: MerchantCategory;
  multiplier: number;
  effectiveYield: number;
  cap: number | null;
  capPeriod: string | null;
}

export interface CardEarnProfile {
  catalogKey: string | null;
  /** False when the card is not in the catalog and rates are heuristic guesses. */
  catalogMatched: boolean;
  currency: string | null;
  centsPerPoint: number | null;
  catchAllMultiplier: number | null;
  catchAllYield: number | null;
  bonusRates: CardEarnRate[];
  rotatingCategories: string[];
  /** True when the card needs quarterly activation or category selection. */
  requiresCategorySelection: boolean;
}

function round(value: unknown, places = 2): number | null {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return null;
  const factor = 10 ** places;
  return Math.round(numeric * factor) / factor;
}

/**
 * Builds the earn-side summary for one owned card.
 *
 * @param card The user's stored card (carries rate overrides and selected categories).
 * @param customValuations Optional user cents-per-point overrides.
 * @param referenceDate Used to resolve which rotating quarter is active.
 */
export function buildCardEarnProfile(
  card: Card | null | undefined,
  customValuations: Record<string, number | undefined> = {},
  referenceDate: Date = new Date(),
  options: { evidenceMode?: "verified" | "manual-preview" } = {}
): CardEarnProfile | null {
  const name = String(card?.name || "").trim();
  if (!name) return null;

  const manualPreview = options.evidenceMode === "manual-preview";
  const rewardRuleEvidence = manualPreview ? null : getHomeRewardRuleEvidence(name, referenceDate);
  if (!manualPreview && !rewardRuleEvidence?.eligible) return null;
  const { rewardRateOverrides: _ignoredRewardRateOverrides, ...evidenceSafeCard } = card || {};
  const getMultiplier = (category: MerchantCategory | "catch-all") => manualPreview
    ? getCardMultiplier(name, category, customValuations, { card })
    : getVerifiedCardMultiplier(evidenceSafeCard, category, { evidenceReferenceDate: referenceDate });

  const catalogKey = resolveCatalogCardKey(name, { institution: card?.institution, issuer: card?.issuer });
  const catchAll = getMultiplier("catch-all");
  const catchAllMultiplier = round(catchAll?.multiplier);

  const bonusRates: CardEarnRate[] = [];
  for (const category of EARN_CATEGORIES) {
    const reward = getMultiplier(category);
    const multiplier = round(reward?.multiplier);
    if (multiplier == null) continue;
    // Only categories that beat the card's own baseline say anything useful.
    if (catchAllMultiplier != null && multiplier <= catchAllMultiplier) continue;
    bonusRates.push({
      category,
      multiplier,
      effectiveYield: round(reward?.effectiveYield) ?? multiplier,
      cap: round(reward?.cap),
      capPeriod: reward?.capPeriod ? String(reward.capPeriod) : null,
    });
  }
  bonusRates.sort((left, right) => right.effectiveYield - left.effectiveYield);

  const rotatingCategories = catalogKey && (manualPreview || rewardRuleEvidence?.rotatingEligible === true)
    ? (getRotatingCalendarCategories(catalogKey, referenceDate) || []).map((entry: unknown) => String(entry))
    : [];
  const selectedCategories = [
    ...(Array.isArray(card?.selectedBonusCategories) ? card.selectedBonusCategories : []),
    ...(Array.isArray(card?.choiceBonusCategories) ? card.choiceBonusCategories : []),
    ...(Array.isArray(card?.activeRotatingCategories) ? card.activeRotatingCategories : []),
  ];

  return {
    catalogKey,
    catalogMatched: Boolean(catalogKey),
    currency: catchAll?.currency ? String(catchAll.currency) : null,
    centsPerPoint: round(catchAll?.cpp),
    catchAllMultiplier,
    catchAllYield: round(catchAll?.effectiveYield),
    bonusRates: bonusRates.slice(0, MAX_BONUS_CATEGORIES),
    rotatingCategories,
    requiresCategorySelection: rotatingCategories.length > 0 || selectedCategories.length > 0,
  };
}
