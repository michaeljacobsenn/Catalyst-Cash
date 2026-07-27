import type { Card as PortfolioCard } from "../types/index.js";
import type { SignupBonusRewardValueSource } from "./signupBonusRewardValue.js";

export type SignupBonusOfferTermsSource = "user_approved" | "catalog_reference" | "unknown";

export interface SignupBonusManualSpendEvidence {
  amount: number;
  transactionDate: string;
  merchant: string;
  recordedAt: string;
  fingerprint: string;
}

export interface SignupBonusPlannedSpendEvidence {
  version: 1;
  amount: number;
  recordedAt: string;
  countedSpendAtRecord: number;
  termsFingerprint: string;
  manualSpendFingerprintAtRecord: string | null;
  fingerprint: string;
}

export type SignupBonusPayoutValuationSource = Exclude<SignupBonusRewardValueSource, "unverified">;

export interface SignupBonusPayoutValuationSnapshot {
  version: 1;
  valueUsd: number;
  centsPerPoint: number;
  source: SignupBonusPayoutValuationSource;
  sourceUrl: string | null;
  reviewedAt: string | null;
  valuedAt: string;
  fingerprint: string;
}

export interface SignupBonusPayoutEvidence {
  version: 1;
  postedRewardAmount: number;
  rewardCurrency: string;
  postedAt: string;
  confirmedAt: string;
  confirmationSource: "user_issuer_activity";
  subjectFingerprint: string;
  fingerprint: string;
  valuation: SignupBonusPayoutValuationSnapshot | null;
}

export interface SignupBonus {
  id: string;
  cardId: string;
  cardName?: string | null;
  rewardAmount: number;
  rewardCurrency: string;
  spendRequired: number;
  startDate?: string | null;
  endDate?: string | null;
  manualSpent?: number;
  manualSpendEvidence?: SignupBonusManualSpendEvidence | null;
  plannedEligibleSpend?: number | null;
  plannedSpendEvidence?: SignupBonusPlannedSpendEvidence | null;
  payoutEvidence?: SignupBonusPayoutEvidence | null;
  sourceKind?: "catalog" | "manual";
  catalogDefinitionId?: string | null;
  offerTermsSource?: SignupBonusOfferTermsSource;
  deadlineSource?: "user_confirmed" | "unknown";
  userConfirmedAt?: string | null;
  approvedTermsFingerprint?: string | null;
  catalogSourceUrl?: string | null;
  catalogVersion?: string | null;
  catalogTermsFingerprint?: string | null;
  /** Legacy input only; normalization migrates this to reviewedAt and never treats it as terms proof. */
  verifiedAt?: string | null;
  reviewedAt?: string | null;
  notes?: string | null;
}

export type SignupBonusManualSpendReconciliation =
  | "not_needed"
  | "unverified"
  | "counted"
  | "matched_live"
  | "refunded"
  | "cached_overlap_unknown";

export type SignupBonusPlannedSpendEvidenceStatus =
  | "none"
  | "unverified"
  | "fresh"
  | "expired"
  | "data_incomplete"
  | "needs_reconfirmation";

export interface SignupBonusProgress {
  bonus: SignupBonus;
  card: PortfolioCard | null;
  trackedSpend: number;
  manualSpent: number;
  manualSpendReconciliation: SignupBonusManualSpendReconciliation;
  postWindowRefundAmount: number;
  plannedEligibleSpend: number | null;
  remainingPlannedEligibleSpend: number | null;
  plannedSpendEvidenceStatus: SignupBonusPlannedSpendEvidenceStatus;
  plannedSpendRecordedAt: string | null;
  plannedSpendValidThrough: string | null;
  plannedSpendCoversRequirement: boolean | null;
  totalSpend: number;
  remainingSpend: number;
  progressPct: number;
  effectiveStartDate: string | null;
  daysLeft: number | null;
  requiredDailySpend: number;
  rewardValue: number;
  rewardValueEvidenceVerified: boolean;
  rewardValueSource: SignupBonusRewardValueSource;
  rewardValueSourceUrl: string | null;
  rewardValueReviewedAt: string | null;
  bonusYield: number;
  matchedTransactionCount: number;
  latestEligibleTransactionDate: string | null;
  transactionScopeComplete: boolean;
  dataStatus: "live" | "cached" | "partial" | "missing";
  cachedAt?: string | null;
  status: "not-started" | "on-track" | "behind" | "target_reached" | "expired";
}

export interface SignupBonusTransaction {
  amount?: number | string | null;
  date?: string | null;
  isCredit?: boolean;
  pending?: boolean;
  category?: string | null;
  description?: string | null;
  name?: string | null;
  merchantName?: string | null;
  institution?: string | null;
  accountId?: string | null;
  accountName?: string | null;
  linkedCardId?: string | null;
}

export interface SignupBonusProgressCacheEntry {
  bonusId: string;
  cardId: string;
  cardFingerprint: string;
  termsFingerprint?: string | null;
  rewardAmount: number;
  rewardCurrency: string;
  spendRequired: number;
  trackedSpend: number;
  effectiveStartDate: string | null;
  matchedTransactionCount: number;
  updatedAt: string;
}

export type SignupBonusProgressCache = Record<string, SignupBonusProgressCacheEntry>;
