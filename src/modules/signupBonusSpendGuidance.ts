import type { CardSpendSuitability } from "./potentialOpportunities/model.js";
import { MAX_WELCOME_BONUS_CATALOG_AGE_DAYS } from "./potentialOpportunities/thresholds.js";
import {
  buildSignupBonusTermsFingerprint,
  isSignupBonusFingerprint,
  normalizeSignupBonusCatalogVersion,
  normalizeSignupBonusEvidenceDate,
  normalizeSignupBonusSourceUrl,
  signupBonusDateKey,
} from "./signupBonusEvidence.js";
import { isSignupBonusRewardValueEvidenceVerified } from "./signupBonusRewardValue.js";
import { classifySignupBonusTransaction } from "./signupBonuses.js";
import type { SignupBonusProgress } from "./signupBonusTypes.js";

const DAY_MS = 86_400_000;
const MAX_PLANNED_SPEND_AGE_DAYS = 14;

export type SignupBonusSpendGuidanceDenialReason =
  | "allowed"
  | "inactive"
  | "missing_window"
  | "unconfirmed_terms"
  | "stale_catalog"
  | "unverified_value"
  | "incomplete_transactions"
  | "unsafe_spending"
  | "unconfirmed_plan";

export interface SignupBonusGuidanceBonus {
  id?: string | null;
  cardId?: string | null;
  rewardAmount?: number | string | null;
  rewardCurrency?: string | null;
  spendRequired?: number | string | null;
  startDate?: string | null;
  endDate?: string | null;
  sourceKind?: "catalog" | "manual" | null;
  offerTermsSource?: "user_approved" | "catalog_reference" | "unknown" | null;
  deadlineSource?: "user_confirmed" | "unknown" | null;
  userConfirmedAt?: string | null;
  approvedTermsFingerprint?: string | null;
  catalogSourceUrl?: string | null;
  catalogVersion?: string | null;
  catalogTermsFingerprint?: string | null;
  verifiedAt?: string | null;
  reviewedAt?: string | null;
  payoutEvidence?: unknown;
}

export interface SignupBonusGuidanceProgress {
  bonus?: SignupBonusGuidanceBonus | null;
  status?: SignupBonusProgress["status"] | string | null;
  dataStatus?: SignupBonusProgress["dataStatus"] | string | null;
  transactionScopeComplete?: boolean | null;
  remainingSpend?: number | string | null;
  rewardValue?: number | string | null;
  rewardValueEvidenceVerified?: boolean | null;
  rewardValueSource?: "cash" | "custom" | "catalog" | "unverified" | null;
  rewardValueSourceUrl?: string | null;
  rewardValueReviewedAt?: string | null;
  plannedSpendCoversRequirement?: boolean | null;
  remainingPlannedEligibleSpend?: number | string | null;
  plannedSpendEvidenceStatus?: SignupBonusProgress["plannedSpendEvidenceStatus"] | string | null;
  plannedSpendRecordedAt?: string | null;
  plannedSpendValidThrough?: string | null;
}

export interface SignupBonusSpendGuidanceAssessment {
  allowed: boolean;
  denialReason: SignupBonusSpendGuidanceDenialReason;
  daysLeft: number | null;
  activeWindow: boolean;
  userApprovedTerms: boolean;
  catalogEvidenceFresh: boolean;
  rewardValueEvidenceVerified: boolean;
  transactionEvidenceComplete: boolean;
  spendingIsSafe: boolean;
  plannedEvidenceFresh: boolean;
}

export interface SignupBonusPurchaseProjection {
  bonusId: string;
  cardId: string;
  projectedEligibleSpendUsd: number;
  projectedBonusValueUsd: number;
  projectedBonusYield: number;
  remainingSpendUsd: number;
  daysLeft: number;
  label: "Projected Welcome Bonus Allocation";
  caveat: "Conditional on completing the full issuer requirement; not earned now.";
}

function positiveNumber(value: unknown) {
  const parsed = typeof value === "string" ? Number(value.replace(/[^0-9.-]/g, "")) : Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function dateAgeDays(observedDate: string, referenceDate: string) {
  return Math.round(
    (Date.parse(`${referenceDate}T12:00:00.000Z`) - Date.parse(`${observedDate}T12:00:00.000Z`)) /
      DAY_MS
  );
}

function guidanceReferenceDate(value: Date | string) {
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? signupBonusDateKey(value) : null;
  return normalizeSignupBonusEvidenceDate(String(value).slice(0, 10));
}

function termsAreApproved(bonus: SignupBonusGuidanceBonus, referenceDate: string) {
  const confirmedAt = normalizeSignupBonusEvidenceDate(bonus.userConfirmedAt);
  const approvedFingerprint = String(bonus.approvedTermsFingerprint || "");
  const cardId = String(bonus.cardId || "").trim();
  const rewardAmount = positiveNumber(bonus.rewardAmount);
  const rewardCurrency = String(bonus.rewardCurrency || "").trim();
  const spendRequired = positiveNumber(bonus.spendRequired);
  const startDate = normalizeSignupBonusEvidenceDate(bonus.startDate);
  const endDate = normalizeSignupBonusEvidenceDate(bonus.endDate);
  if (
    !cardId || !rewardAmount || !rewardCurrency || !spendRequired || !startDate || !endDate ||
    bonus.offerTermsSource !== "user_approved" ||
    bonus.deadlineSource !== "user_confirmed" ||
    !confirmedAt ||
    confirmedAt > referenceDate ||
    !isSignupBonusFingerprint(approvedFingerprint)
  ) return false;
  return approvedFingerprint === buildSignupBonusTermsFingerprint({
    cardId,
    rewardAmount,
    rewardCurrency,
    spendRequired,
    startDate,
    endDate,
  });
}

function catalogIsFresh(bonus: SignupBonusGuidanceBonus, referenceDate: string) {
  if (bonus.sourceKind !== "catalog") return true;
  const reviewedAt = normalizeSignupBonusEvidenceDate(bonus.reviewedAt || bonus.verifiedAt);
  if (!reviewedAt) return false;
  const ageDays = dateAgeDays(reviewedAt, referenceDate);
  return ageDays >= 0 &&
    ageDays <= MAX_WELCOME_BONUS_CATALOG_AGE_DAYS &&
    Boolean(normalizeSignupBonusSourceUrl(bonus.catalogSourceUrl)) &&
    Boolean(normalizeSignupBonusCatalogVersion(bonus.catalogVersion)) &&
    isSignupBonusFingerprint(bonus.catalogTermsFingerprint);
}

function planIsFresh(progress: SignupBonusGuidanceProgress, referenceDate: string, remainingSpend: number) {
  const recordedAt = normalizeSignupBonusEvidenceDate(progress.plannedSpendRecordedAt);
  const validThrough = normalizeSignupBonusEvidenceDate(progress.plannedSpendValidThrough);
  const remainingPlannedSpend = positiveNumber(progress.remainingPlannedEligibleSpend);
  if (!recordedAt || !validThrough) return false;
  const planAgeDays = dateAgeDays(recordedAt, referenceDate);
  return progress.plannedSpendEvidenceStatus === "fresh" &&
    progress.plannedSpendCoversRequirement === true &&
    planAgeDays >= 0 &&
    planAgeDays <= MAX_PLANNED_SPEND_AGE_DAYS &&
    validThrough >= referenceDate &&
    remainingPlannedSpend + 0.01 >= remainingSpend;
}

export function assessSignupBonusSpendGuidance({
  progress,
  cardSpendSuitability,
  referenceDate,
}: {
  progress: SignupBonusGuidanceProgress;
  cardSpendSuitability: CardSpendSuitability;
  referenceDate: Date | string;
}): SignupBonusSpendGuidanceAssessment {
  const referenceKey = guidanceReferenceDate(referenceDate);
  const bonus = progress.bonus || {};
  const startDate = normalizeSignupBonusEvidenceDate(bonus.startDate);
  const endDate = normalizeSignupBonusEvidenceDate(bonus.endDate);
  const remainingSpend = positiveNumber(progress.remainingSpend);
  const status = String(progress.status || "").toLowerCase();
  const daysLeft = referenceKey && endDate ? dateAgeDays(referenceKey, endDate) + 1 : null;
  const activeWindow = Boolean(
    referenceKey && startDate && endDate &&
    startDate <= referenceKey && endDate >= referenceKey &&
    daysLeft !== null && daysLeft > 0 && remainingSpend > 0 &&
    !bonus.payoutEvidence &&
    status !== "target_reached" && status !== "expired" && status !== "not-started"
  );
  const userApprovedTerms = Boolean(referenceKey && termsAreApproved(bonus, referenceKey));
  const catalogEvidenceFresh = Boolean(referenceKey && catalogIsFresh(bonus, referenceKey));
  const rewardCurrency = String(bonus.rewardCurrency || "").trim().toUpperCase();
  const rewardValueEvidenceVerified = Boolean(referenceKey && isSignupBonusRewardValueEvidenceVerified({
    rewardAmount: bonus.rewardAmount,
    rewardCurrency,
    rewardValue: progress.rewardValue,
    rewardValueEvidenceVerified: progress.rewardValueEvidenceVerified,
    rewardValueSource: progress.rewardValueSource,
    rewardValueSourceUrl: progress.rewardValueSourceUrl,
    rewardValueReviewedAt: progress.rewardValueReviewedAt,
  }, new Date(referenceKey + "T12:00:00.000Z")));
  const transactionEvidenceComplete = progress.dataStatus === "live" && progress.transactionScopeComplete === true;
  const spendingIsSafe = cardSpendSuitability === "safe";
  const plannedEvidenceFresh = Boolean(referenceKey && planIsFresh(progress, referenceKey, remainingSpend));

  let denialReason: SignupBonusSpendGuidanceDenialReason = "allowed";
  if (!referenceKey || !startDate || !endDate) denialReason = "missing_window";
  else if (!activeWindow) denialReason = "inactive";
  else if (!userApprovedTerms) denialReason = "unconfirmed_terms";
  else if (!catalogEvidenceFresh) denialReason = "stale_catalog";
  else if (!rewardValueEvidenceVerified) denialReason = "unverified_value";
  else if (!transactionEvidenceComplete) denialReason = "incomplete_transactions";
  else if (!spendingIsSafe) denialReason = "unsafe_spending";
  else if (!plannedEvidenceFresh) denialReason = "unconfirmed_plan";

  return {
    allowed: denialReason === "allowed",
    denialReason,
    daysLeft,
    activeWindow,
    userApprovedTerms,
    catalogEvidenceFresh,
    rewardValueEvidenceVerified,
    transactionEvidenceComplete,
    spendingIsSafe,
    plannedEvidenceFresh,
  };
}

export function buildSignupBonusPurchaseProjection({
  progress,
  cardSpendSuitability,
  referenceDate,
  spendAmountUsd,
  category,
  merchantName,
}: {
  progress: SignupBonusGuidanceProgress;
  cardSpendSuitability: CardSpendSuitability;
  referenceDate: Date | string;
  spendAmountUsd: number;
  category?: string | null;
  merchantName?: string | null;
}): SignupBonusPurchaseProjection | null {
  const assessment = assessSignupBonusSpendGuidance({ progress, cardSpendSuitability, referenceDate });
  const spend = positiveNumber(spendAmountUsd);
  const remainingSpend = positiveNumber(progress.remainingSpend);
  const rewardValue = positiveNumber(progress.rewardValue);
  const spendRequired = positiveNumber(progress.bonus?.spendRequired);
  const bonusId = String(progress.bonus?.id || "").trim();
  const cardId = String(progress.bonus?.cardId || "").trim();
  if (!assessment.allowed || !spend || !remainingSpend || !rewardValue || !spendRequired || !bonusId || !cardId) {
    return null;
  }
  const classification = classifySignupBonusTransaction({
    amount: spend,
    date: guidanceReferenceDate(referenceDate),
    category: category || null,
    merchantName: merchantName || null,
  });
  if (classification.status !== "eligible") return null;
  const projectedEligibleSpendUsd = Math.min(spend, remainingSpend);
  const projectedBonusValueUsd = Math.round(
    Math.min(rewardValue, (projectedEligibleSpendUsd * rewardValue) / spendRequired) * 100
  ) / 100;
  const projectedBonusYield = Math.round(((projectedBonusValueUsd / spend) * 100) * 100) / 100;
  return {
    bonusId,
    cardId,
    projectedEligibleSpendUsd,
    projectedBonusValueUsd,
    projectedBonusYield,
    remainingSpendUsd: remainingSpend,
    daysLeft: assessment.daysLeft || 0,
    label: "Projected Welcome Bonus Allocation",
    caveat: "Conditional on completing the full issuer requirement; not earned now.",
  };
}
