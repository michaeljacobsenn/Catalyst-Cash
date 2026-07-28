import type React from "react";
import type { CardIncentivePurchaseProjection } from "../../cardIncentiveRecommendation.js";
import type { CategoryEvidenceProvenance } from "../../nearbyMerchants.js";

export interface TransactionRewardComparison {
  usedDisplayName: string;
  bestCardNotes?: string | null;
  actualYield: number | null;
  optimalYield: number | null;
  actualRewardValue: number | null;
  optimalRewardValue: number | null;
  incrementalRewardValue: number | null;
  projectedOptimalMatchValue?: number | null;
  projectedActualMatchValue?: number | null;
  projectedGuidanceIncrementalValue?: number | null;
  optimalGuidanceYield?: number | null;
  actualGuidanceYield?: number | null;
  incentiveProjection?: CardIncentivePurchaseProjection | null;
  recommendationReasoning?: string | null;
  usedCardMatched: boolean;
  usedCardMatchConfidence?: "high" | "medium" | "low" | "none" | "bank";
  usedCardMatchSource?: string;
  categoryEvidenceQualified?: boolean;
  usedCardEvidenceQualified?: boolean;
  homeEvidenceQualified?: boolean;
  evidenceMode?: "verified" | "manual-preview";
  potentialExcluded?: boolean;
}

export interface TransactionRecord {
  id?: string;
  date: string;
  amount: number;
  description?: string;
  name?: string;
  merchantName?: string | null;
  category?: string;
  originalCategory?: string | null;
  categoryRuleId?: string | null;
  _categoryUserSet?: boolean;
  categoryEvidence?: CategoryEvidenceProvenance | null;
  subcategory?: string;
  pending?: boolean;
  institution?: string;
  accountName?: string;
  originalAccountName?: string;
  accountId?: string | null;
  linkedCardId?: string | null;
  linkedBankAccountId?: string | null;
  linkedInvestmentId?: string | null;
  paymentSourceId?: string | null;
  paymentSourceType?: string | null;
  pendingTransactionId?: string | null;
  linkedRenewalName?: string | null;
  merchantId?: string | null;
  merchantMcc?: number | string | null;
  merchantKey?: string | null;
  merchantBrand?: string | null;
  merchantConfidence?: string | null;
  merchantWebsite?: string | null;
  isCredit?: boolean;
  optimalCard?: { name?: string; effectiveYield?: number; guidanceYield?: number; rewardNotes?: string | null; rewardReasoning?: string | null } | null;
  usedOptimal?: boolean;
  rewardComparison?: TransactionRewardComparison | null;
}

export interface LegacyTransactionResult {
  transactions?: TransactionRecord[];
  data?: TransactionRecord[];
  fetchedAt: string;
}

export type TransactionLinkOverrideMap = Record<string, {
  linkedCardId?: string | null;
  linkedBankAccountId?: string | null;
  linkedInvestmentId?: string | null;
  paymentSourceId?: string | null;
  paymentSourceType?: string | null;
  updatedAt?: string;
}>;

export interface PlaidConnection {
  id: string;
  institutionName?: string;
  institutionId?: string;
  lastSync?: string;
  accounts?: unknown[];
  _needsReconnect?: boolean;
}

export type IconComponent = React.ComponentType<{ size?: number; color?: string; strokeWidth?: number }>;

export interface TransactionGroup {
  date: string;
  total: number;
  creditTotal: number;
  txns: TransactionRecord[];
}

export interface TransactionStats {
  totalSpent: number;
  totalReceived: number;
  count: number;
}

export interface CategoryMeta {
  icon?: IconComponent;
  color: string;
  bg: string;
}

export interface CategoryBreakdownItem {
  category: string;
  amount: number;
  pct: number;
  meta: CategoryMeta;
}

export type CategoryPeriodTrend = "up" | "down" | "flat" | "new";

export interface CategoryPeriodInsightItem extends CategoryBreakdownItem {
  previousAmount: number;
  deltaAmount: number;
  deltaPct: number | null;
  trend: CategoryPeriodTrend;
}

export interface MissedOpportunitySummary {
  totalMissedValue: number;
  optimalTxns: number;
  badTxns: number;
  totalTxns: number;
}
