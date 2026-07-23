import type { CustomValuations } from "../types/index.js";

import { VALUATIONS, VALUATIONS_METADATA } from "./rewardsCatalog.js";
import {
  normalizeSignupBonusEvidenceDate,
  normalizeSignupBonusSourceUrl,
  signupBonusDateKey,
} from "./signupBonusEvidence.js";
import type { SignupBonus } from "./signupBonusTypes.js";

export const SIGNUP_BONUS_VALUATION_MAX_AGE_DAYS = 45;

export type SignupBonusRewardValueSource = "cash" | "custom" | "catalog" | "unverified";

export interface SignupBonusRewardValueEvidence {
  value: number;
  currency: string;
  centsPerPoint: number;
  verified: boolean;
  source: SignupBonusRewardValueSource;
  sourceUrl: string | null;
  reviewedAt: string | null;
}

function positiveNumber(value: unknown) {
  const number = typeof value === "string" ? Number(value.replace(/[^0-9.-]/g, "")) : Number(value);
  return Number.isFinite(number) && number > 0 ? number : 0;
}

function rewardValue(amount: number, centsPerPoint: number) {
  return Math.round(((amount * centsPerPoint) / 100) * 100) / 100;
}

function currentCatalogEvidence(currency: string, referenceDate: Date) {
  if (!Number.isFinite(referenceDate.getTime())) return null;
  const metadata = VALUATIONS_METADATA[currency];
  const sourceUrl = normalizeSignupBonusSourceUrl(metadata?.source);
  const reviewedAt = normalizeSignupBonusEvidenceDate(metadata?.reviewedAt);
  const referenceKey = signupBonusDateKey(referenceDate);
  if (!sourceUrl || !reviewedAt || reviewedAt > referenceKey) return null;
  const ageDays = Math.round(
    (Date.parse(`${referenceKey}T00:00:00.000Z`) - Date.parse(`${reviewedAt}T00:00:00.000Z`)) /
      (24 * 60 * 60 * 1000)
  );
  return ageDays <= SIGNUP_BONUS_VALUATION_MAX_AGE_DAYS ? { sourceUrl, reviewedAt } : null;
}

export function getSignupBonusRewardValueEvidence(
  bonus: SignupBonus,
  customValuations: CustomValuations = {},
  referenceDate = new Date()
): SignupBonusRewardValueEvidence {
  const amount = Math.max(0, positiveNumber(bonus?.rewardAmount));
  const currency = String(bonus?.rewardCurrency || "CASH").trim().toUpperCase() || "CASH";
  if (currency === "CASH" || currency === "USD") {
    return {
      value: amount,
      currency,
      centsPerPoint: 100,
      verified: true,
      source: "cash",
      sourceUrl: null,
      reviewedAt: null,
    };
  }

  const customCentsPerPoint = positiveNumber(customValuations[currency]);
  if (customCentsPerPoint > 0) {
    return {
      value: rewardValue(amount, customCentsPerPoint),
      currency,
      centsPerPoint: customCentsPerPoint,
      verified: true,
      source: "custom",
      sourceUrl: null,
      reviewedAt: null,
    };
  }

  const catalogCentsPerPoint = positiveNumber(VALUATIONS[currency]);
  const catalogEvidence = catalogCentsPerPoint > 0
    ? currentCatalogEvidence(currency, referenceDate)
    : null;
  return {
    value: rewardValue(amount, catalogCentsPerPoint || 1),
    currency,
    centsPerPoint: catalogCentsPerPoint || 1,
    verified: Boolean(catalogEvidence),
    source: catalogEvidence ? "catalog" : "unverified",
    sourceUrl: catalogEvidence?.sourceUrl || null,
    reviewedAt: catalogEvidence?.reviewedAt || null,
  };
}

export function getSignupBonusRewardValue(
  bonus: SignupBonus,
  customValuations: CustomValuations = {},
  referenceDate = new Date()
) {
  return getSignupBonusRewardValueEvidence(bonus, customValuations, referenceDate).value;
}
