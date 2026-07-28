import type { CustomValuations } from "../types/index.js";

import { VALUATIONS, VALUATIONS_METADATA } from "./rewardsCatalog.js";
import { isValuationMetadataDecisionReady } from "./rewardsCatalogTrust.js";
import {
  normalizeSignupBonusEvidenceDate,
  normalizeSignupBonusSourceUrl,
  signupBonusDateKey,
} from "./signupBonusEvidence.js";
import type { SignupBonus } from "./signupBonusTypes.js";

export const SIGNUP_BONUS_VALUATION_MAX_AGE_DAYS = 7;

export type SignupBonusRewardValueMode = "verified" | "manual-preview";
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

export interface SignupBonusRewardValueClaim {
  rewardAmount?: unknown;
  rewardCurrency?: unknown;
  rewardValue?: unknown;
  rewardValueEvidenceVerified?: unknown;
  rewardValueSource?: unknown;
  rewardValueSourceUrl?: unknown;
  rewardValueReviewedAt?: unknown;
}

function positiveNumber(value: unknown) {
  const number = typeof value === "string" ? Number(value.replace(/[^0-9.-]/g, "")) : Number(value);
  return Number.isFinite(number) && number > 0 ? number : 0;
}

function strictPositiveNumber(value: unknown) {
  const number = typeof value === "string" ? Number(value.trim()) : Number(value);
  return Number.isFinite(number) && number > 0 ? number : 0;
}

function rewardValue(amount: number, centsPerPoint: number) {
  return Math.round(((amount * centsPerPoint) / 100) * 100) / 100;
}

function currentCatalogEvidence(currency: string, referenceDate: Date) {
  if (!Number.isFinite(referenceDate.getTime())) return null;
  const metadata = VALUATIONS_METADATA[currency];
  if (!isValuationMetadataDecisionReady(metadata)) return null;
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

export function isSignupBonusRewardValueEvidenceVerified(
  claim: SignupBonusRewardValueClaim,
  referenceDate = new Date()
) {
  const amount = strictPositiveNumber(claim?.rewardAmount);
  const value = strictPositiveNumber(claim?.rewardValue);
  const currency = String(claim?.rewardCurrency || "").trim().toUpperCase();
  const source = String(claim?.rewardValueSource || "").trim();
  if (!(amount > 0) || !(value > 0) || !currency) return false;

  if (currency === "CASH" || currency === "USD") {
    return claim.rewardValueEvidenceVerified === true &&
      source === "cash" &&
      value === amount;
  }

  if (claim.rewardValueEvidenceVerified !== true || source !== "catalog") return false;
  const currentEvidence = currentCatalogEvidence(currency, referenceDate);
  const centsPerPoint = positiveNumber(VALUATIONS[currency]);
  return Boolean(
    currentEvidence &&
    centsPerPoint > 0 &&
    normalizeSignupBonusSourceUrl(claim.rewardValueSourceUrl) === currentEvidence.sourceUrl &&
    normalizeSignupBonusEvidenceDate(claim.rewardValueReviewedAt) === currentEvidence.reviewedAt &&
    value === rewardValue(amount, centsPerPoint)
  );
}

export function getSignupBonusRewardValueEvidence(
  bonus: SignupBonus,
  customValuations: CustomValuations = {},
  referenceDate = new Date(),
  options: { evidenceMode?: SignupBonusRewardValueMode } = {}
): SignupBonusRewardValueEvidence {
  const amount = Math.max(0, positiveNumber(bonus?.rewardAmount));
  const currency = String(bonus?.rewardCurrency || "").trim().toUpperCase();
  if (!currency) {
    return {
      value: 0,
      currency: "",
      centsPerPoint: 0,
      verified: false,
      source: "unverified",
      sourceUrl: null,
      reviewedAt: null,
    };
  }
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
  if (customCentsPerPoint > 0 && options.evidenceMode === "manual-preview") {
    return {
      value: rewardValue(amount, customCentsPerPoint),
      currency,
      centsPerPoint: customCentsPerPoint,
      verified: false,
      source: "custom",
      sourceUrl: null,
      reviewedAt: null,
    };
  }

  const catalogCentsPerPoint = positiveNumber(VALUATIONS[currency]);
  const catalogEvidence = catalogCentsPerPoint > 0
    ? currentCatalogEvidence(currency, referenceDate)
    : null;
  if (!catalogEvidence && options.evidenceMode !== "manual-preview") {
    return {
      value: 0,
      currency,
      centsPerPoint: 0,
      verified: false,
      source: "unverified",
      sourceUrl: null,
      reviewedAt: null,
    };
  }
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
  referenceDate = new Date(),
  options: { evidenceMode?: SignupBonusRewardValueMode } = {}
) {
  return getSignupBonusRewardValueEvidence(bonus, customValuations, referenceDate, options).value;
}
