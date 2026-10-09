import type { Renewal } from "../../types/index.js";

export const RENEWAL_LEDGER_LINKS_STORAGE_KEY = "renewal-ledger-links-v1";
export const RENEWAL_LEDGER_LINKS_UPDATED_EVENT = "catalyst-renewal-ledger-links-updated";
export const RENEWAL_LEDGER_LINK_SCHEMA_VERSION = 1;
export const RENEWAL_LEDGER_MATCHER_VERSION = 1;

export type TransactionDecisionState = "confirmed" | "excluded";
export type TransactionDecisionOrigin = "detected_acceptance" | "detected_auto_match" | "manual";

export interface TransactionDecisionRef {
  transactionId?: string;
  fingerprint: string;
  state: TransactionDecisionState;
  origin: TransactionDecisionOrigin;
  updatedAt: string;
}

export interface PriceReviewDismissalRef {
  transactionId?: string;
  fingerprint: string;
  expectedCycleCents: number;
  updatedAt: string;
}

export interface RenewalLedgerCadencePolicy {
  interval: number;
  intervalUnit: string;
  anchorDate?: string;
  dayWindow: number;
  expectedEndDate?: string;
}

export interface RenewalLedgerAmountPolicy {
  expectedCycleCents: number;
  behavior: "fixed" | "variable";
  toleranceCents: number;
}

export interface FutureMatchingBasis {
  paymentSourceId: string;
  merchantKeys: string[];
  merchantEntityIds: string[];
  cadence: RenewalLedgerCadencePolicy;
  amountPolicy: RenewalLedgerAmountPolicy;
}

export type FutureMatchingPeriodOpenedBy = "user_approval" | "detected_auto_match" | "lifecycle_restore" | "legacy_migration";
export type FutureMatchingPeriodClosedBy = "user_disabled" | "lifecycle_suspended" | "superseded";

export interface FutureMatchingPeriod {
  startDate: string;
  endDate?: string;
  basis: FutureMatchingBasis;
  openedBy: FutureMatchingPeriodOpenedBy;
  closedBy?: FutureMatchingPeriodClosedBy;
  updatedAt: string;
}

export interface FutureMatchingRule {
  state: "on" | "off";
  userDisabledAt?: string;
  periods: FutureMatchingPeriod[];
}

export interface RenewalLedgerLinkRecord {
  renewalId: string;
  mode: "manual_only" | "confirmed_series";
  futureMatchingApproved: boolean;
  futureMatching?: FutureMatchingRule;
  merchantKeys: string[];
  merchantEntityIds: string[];
  cadence: RenewalLedgerCadencePolicy;
  amountPolicy: RenewalLedgerAmountPolicy;
  anchors: TransactionDecisionRef[];
  exclusions: TransactionDecisionRef[];
  priceReviewDismissals: PriceReviewDismissalRef[];
  provenance: "detected" | "manual";
  createdAt: string;
  updatedAt: string;
}

export interface RenewalLedgerLinkStoreV1 {
  schemaVersion: 1;
  matcherVersion: 1;
  byRenewalId: Record<string, RenewalLedgerLinkRecord>;
  updatedAt: string;
}

export interface RenewalLedgerTransaction {
  id?: string | null;
  transactionId?: string | null;
  transaction_id?: string | null;
  pendingTransactionId?: string | null;
  pending_transaction_id?: string | null;
  date?: string | null;
  authorized_date?: string | null;
  amount?: number | string | null;
  amountCents?: number | string | null;
  amount_cents?: number | string | null;
  pending?: boolean;
  isCredit?: boolean;
  credit?: boolean;
  merchantKey?: string | null;
  merchantName?: string | null;
  merchantId?: string | null;
  merchantEntityId?: string | null;
  merchant_entity_id?: string | null;
  description?: string | null;
  name?: string | null;
  linkedCardId?: string | null;
  linkedBankAccountId?: string | null;
  linkedInvestmentId?: string | null;
  paymentSourceId?: string | null;
  accountId?: string | null;
  account_id?: string | null;
  category?: string | null;
  subcategory?: string | null;
  isTransfer?: boolean;
  isAccountPayment?: boolean;
}

export interface DetectedRenewalSuggestion {
  id: string;
  dismissalKey: string;
  laneDismissalKey?: string;
  name: string;
  merchantKey: string;
  merchantEntityId?: string | null;
  transactionIds: string[];
  occurrenceCount: number;
  evidenceLevel: string;
  amountStability: "stable" | "variable" | "unknown" | string;
  cycleAmountCents: number;
  monthlyAmountCents: number;
  annualAmountCents: number;
  interval: number;
  intervalUnit: string;
  cadence: string;
  nextDue: string;
  lastSeenAt: string;
  paymentSource: {
    id: string;
    type: string;
    label: string;
  };
  seriesId: string;
  laneId: string;
  matchTier: "strong" | "likely" | "possible";
  category: string;
  source: string;
  expectedEndDate?: string;
  amount: number;
  chargedTo: string;
  chargedToId: string;
  chargedToType: string;
  txDate: string;
  frequency: string;
  relationshipReview?: {
    renewalId: string;
    renewalName: string;
    state: "review";
    reasons: string[];
  };
}

export type RenewalLedgerMatchReason =
  | "same_merchant"
  | "same_payment_source"
  | "cadence_match"
  | "amount_changed"
  | "payment_source_changed"
  | "competing_expense"
  | "pending"
  | "explicitly_excluded"
  | "explicitly_confirmed"
  | "legacy_fuzzy_estimate";

export interface RenewalLedgerTransactionMatch {
  transactionId: string;
  renewalId: string | null;
  competingRenewalIds: string[];
  state: "linked" | "suggested" | "excluded" | "estimated" | "unlinked";
  reasons: RenewalLedgerMatchReason[];
  priceReview: boolean;
}

export interface RenewalLedgerMatchResult {
  byTransactionId: Map<string, RenewalLedgerTransactionMatch>;
  byRenewalId: Map<string, RenewalLedgerTransactionMatch[]>;
  transactionsById: Map<string, RenewalLedgerTransaction>;
  fingerprintCollisions: Set<string>;
}

export interface RenewalLedgerMatcherInput {
  store: RenewalLedgerLinkStoreV1;
  renewals: Renewal[];
  transactions: RenewalLedgerTransaction[];
}
