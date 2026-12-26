// Evidence for reward cards the daily catalog maintains.
//
// The daily job checks a whole row against its official page, so one check inside the window covers
// every fact stored on that row. Each function returns undefined when the catalog in use is not a
// daily one, and the caller then applies the older evidence-receipt rules.

import { isCheckFresh } from "../../shared/catalogRowFreshness.js";
import { hashCatalogValueSync } from "../../shared/catalogValueHash.js";
import { getDecisionRowCheck, getDecisionRowWindowDays } from "../../shared/recordCurrentnessRuntime.js";
import { isRestrictedRewardCurrency } from "./restrictedRewardCurrencies.js";

function officialUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password ? url.toString() : null;
  } catch {
    return null;
  }
}

/** The card's own row followed by every row it inherits facts from. */
function inheritedRows(cardKey, catalog) {
  const rows = [];
  for (let key = cardKey; key && catalog?.[key] && !rows.some(([seen]) => seen === key); key = catalog[key].variantOf) {
    rows.push([key, catalog[key]]);
  }
  return rows;
}

// A variant's facts are partly its parent's, so every row it draws on must be inside the window and
// the oldest of those checks is the one reported.
function rowCheck(cardKey, catalog, referenceDate) {
  if (getDecisionRowCheck("REWARDS_CATALOG", cardKey) === undefined) return undefined;
  const rows = inheritedRows(cardKey, catalog);
  const checks = rows.map(([key]) => getDecisionRowCheck("REWARDS_CATALOG", key));
  const row = Object.assign({}, ...rows.map(([, facts]) => facts).reverse());
  const sourceUrl = officialUrl(row.source);
  if (!sourceUrl || checks.some((checkedAt) => !checkedAt)) return { failure: "reward_rule_unverified" };
  const now = new Date(referenceDate);
  const windowDays = getDecisionRowWindowDays("REWARDS_CATALOG");
  if (!checks.every((checkedAt) => isCheckFresh("REWARDS_CATALOG", checkedAt, now, windowDays))) return { failure: "evidence_receipt_stale" };
  return { row, checkedAt: checks.sort()[0], sourceUrl, rowFactHash: hashCatalogValueSync(row) };
}

/**
 * The checked estimate behind a points card, or null. A card's own point value is used only when it
 * is no higher than the checked one, so an unchecked number can never raise a card's rank.
 */
function pointValueCheck(rules, currency, valuations, metadata, now) {
  const checkedAt = getDecisionRowCheck("VALUATIONS", currency);
  if (!checkedAt || !isCheckFresh("VALUATIONS", checkedAt, now, getDecisionRowWindowDays("VALUATIONS"))) return null;
  if (!(valuations?.[currency] > 0) || rules.pointValuation > valuations[currency]) return null;
  return { reviewedAt: checkedAt.slice(0, 10), sourceUrl: officialUrl(metadata?.[currency]?.source) };
}

export function getDailyRewardRuleEvidence({ cardKey, catalog, referenceDate, resolveRules, getCurrentRewardQuarter, valuations, valuationsMetadata }) {
  const check = rowCheck(cardKey, catalog, referenceDate);
  if (!check) return undefined;
  if (check.failure) return { eligible: false, cardKey, reason: check.failure };
  const rules = resolveRules(cardKey);
  const currency = String(rules?.currency || "CASH").trim() || "CASH";
  const needsPointValue = currency !== "CASH" && !isRestrictedRewardCurrency(currency);
  const pointValue = needsPointValue
    ? pointValueCheck(rules, currency, valuations, valuationsMetadata, new Date(referenceDate)) : null;
  if (needsPointValue && !pointValue) return { eligible: false, cardKey, currency, reason: "valuation_unverified" };
  const currentQuarter = getCurrentRewardQuarter(new Date(referenceDate));
  const quarter = check.row.rotatingCalendar?.[currentQuarter];
  return {
    eligible: true,
    cardKey,
    currency,
    ruleSourceUrl: check.sourceUrl,
    ruleReviewedAt: check.checkedAt.slice(0, 10),
    evidenceObservedAt: check.checkedAt,
    evidenceAlgorithmVersion: "daily-row-check-v1",
    rowFactHash: check.rowFactHash,
    claimSetHash: check.rowFactHash,
    sourcePolicyHash: hashCatalogValueSync(check.sourceUrl),
    currentQuarter,
    rotatingEligible: Number(rules?.rotating) > 0
      ? Boolean(quarter?.verifiedAt && quarter.categories?.length > 0)
      : null,
    // The rate is a checked fact; the value of a point is always an estimate.
    valueEstimated: Boolean(pointValue),
    valuationSourceUrl: pointValue?.sourceUrl ?? null,
    valuationReviewedAt: pointValue?.reviewedAt ?? null,
  };
}

export function getDailyAnnualFeeEvidence({ cardKey, catalog, referenceDate }) {
  const check = rowCheck(cardKey, catalog, referenceDate);
  if (!check) return undefined;
  const annualFee = check.row?.annualFee;
  const stated = typeof annualFee === "number" && Number.isFinite(annualFee) && annualFee >= 0;
  if (check.failure || !stated) {
    return { eligible: false, cardKey, annualFee: null, reason: check.failure || "annual_fee_unverified" };
  }
  return {
    eligible: true,
    cardKey,
    annualFee,
    sourceUrl: check.sourceUrl,
    evidenceObservedAt: check.checkedAt,
    rowFactHash: check.rowFactHash,
    claimSetHash: check.rowFactHash,
  };
}

/** One freshness summary for a wallet, or null when the daily catalog is not in use. */
export function summarizeDailyCardChecks(evidence) {
  const cards = evidence.filter((entry) => entry?.cardKey);
  if (cards.length === 0 || getDecisionRowCheck("REWARDS_CATALOG", cards[0].cardKey) === undefined) return null;
  const checked = cards.map((entry) => entry.ruleReviewedAt).filter(Boolean).sort();
  const complete = checked.length === cards.length;
  return {
    reviewedAt: complete ? checked[0] : null,
    status: complete ? "current" : "unverified",
    isStale: !complete,
    evidenceAuthoritative: complete,
    label: `${checked.length} of ${cards.length} cards checked`,
    coverage: { eligible: checked.length, unavailable: cards.length - checked.length, denominator: cards.length },
    detail: complete
      ? "Every card in your wallet was checked against its official page."
      : `${cards.length - checked.length} of your ${cards.length} cards could not be checked recently, so automatic comparisons are paused.`,
  };
}
