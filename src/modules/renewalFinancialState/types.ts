import type { Renewal } from "../../types/index.js";

export const RENEWAL_FINANCIAL_STATE_SCHEMA_VERSION = 2 as const;
export const RENEWAL_FINANCIAL_JOURNAL_SCHEMA_VERSION = 1 as const;
export const RENEWAL_FINANCIAL_STATE_STORAGE_KEY = "renewal-financial-state-v2";
export const RENEWAL_FINANCIAL_JOURNAL_STORAGE_KEY = "renewal-financial-state-v2-pending";
export const MAX_RENEWAL_FINANCIAL_COMMAND_RECEIPTS = 100;

export type RenewalFinancialCompatibility =
  | "compatible"
  | "future_version"
  | "corrupt"
  | "unavailable";

export type RenewalFinancialOutcomeKind = "cancelled" | "negotiated";
export type RenewalFinancialVerificationStatus =
  | "action_recorded"
  | "user_attested"
  | "ledger_verified"
  | "reversed";
export type RenewalFinancialVerificationSource =
  | "ledger_transaction"
  | "ledger_absence_window"
  | "issuer_statement"
  | "user_attestation"
  | "manual_reversal";
export type RenewalFinancialLedgerVerificationSource =
  | "ledger_transaction"
  | "ledger_absence_window";

export interface RenewalOpportunityAttribution {
  sourceType: "renewal_savings";
  originSource?: "potential_opportunities" | "manual";
  opportunityId: string;
  evidenceFingerprint: string;
  observedAt: string;
}

export interface RenewalFinancialOutcomeV2 {
  id: string;
  commandId: string;
  commandFingerprint: string;
  committedRevision: number;
  kind: RenewalFinancialOutcomeKind;
  renewalId: string;
  beforeAnnualCents: number;
  afterAnnualCents: number;
  cycleSavingsCents?: number;
  nextDue?: string;
  effectiveDate?: string;
  interval?: number;
  intervalUnit?: string;
  actionRecordedAt: string;
  verificationStatus: RenewalFinancialVerificationStatus;
  verifiedCents?: number;
  verifiedAt?: string;
  reversedAt?: string;
  verificationSource?: RenewalFinancialVerificationSource;
  verificationEvidenceId?: string;
  verificationCommandId?: string;
  verificationCommandFingerprint?: string;
  verificationCommittedRevision?: number;
  calculationPolicyVersion?: string;
  endedAt?: string;
  endedByCommandId?: string;
  endedByCommandFingerprint?: string;
  endedCommittedRevision?: number;
  supersededByCommandId?: string;
  sourceAttribution?: RenewalOpportunityAttribution;
  label?: string;
}

export interface RenewalFinancialCommandReceipt {
  commandId: string;
  commandFingerprint: string;
  committedRevision: number;
  committedAt: string;
  renewalId: string;
  outcomeId: string;
}

export interface RenewalFinancialMigrationMetadata {
  source: "legacy_v1";
  previewedAt: string;
  legacyRenewalsFingerprint: string;
  legacyOutcomesFingerprint: string;
  legacyRenewalCount: number;
  legacyOutcomeCount: number;
  deduplicatedOutcomeCount: number;
}

export interface RenewalFinancialStateV2 {
  schemaVersion: typeof RENEWAL_FINANCIAL_STATE_SCHEMA_VERSION;
  revision: number;
  updatedAt: string;
  renewals: Renewal[];
  outcomes: RenewalFinancialOutcomeV2[];
  recentReceipts: RenewalFinancialCommandReceipt[];
  compatibilityShadowRevision: number;
  migration?: RenewalFinancialMigrationMetadata;
}

interface RenewalFinancialCommandBase {
  commandId: string;
  expectedRevision: number;
  renewalId: string;
  expectedRenewalFingerprint: string;
  sourceAttribution: RenewalOpportunityAttribution;
  occurredAt: string;
  calculationPolicyVersion: string;
}

export interface RecordRenewalCancellationCommand extends RenewalFinancialCommandBase {
  kind: "record_cancellation";
  effectiveDate: string;
}

export interface RecordRenewalNegotiationCommand extends RenewalFinancialCommandBase {
  kind: "record_negotiation";
  nextCycleAmountCents: number;
}

export interface RecordRenewalLedgerVerificationCommand extends RenewalFinancialCommandBase {
  kind: "record_ledger_verification";
  outcomeId: string;
  verificationSource: RenewalFinancialLedgerVerificationSource;
  verificationEvidenceId: string;
  verifiedAt: string;
  evidenceAmountCents?: number;
  absenceWindowStart?: string;
  absenceWindowEnd?: string;
}

export interface RecordRenewalRestoreCommand extends RenewalFinancialCommandBase {
  kind: "record_restore";
  outcomeId: string;
  restartDate: string;
}

export type RenewalFinancialCommand =
  | RecordRenewalCancellationCommand
  | RecordRenewalNegotiationCommand
  | RecordRenewalLedgerVerificationCommand
  | RecordRenewalRestoreCommand;

export interface PendingRenewalFinancialCommandV1 {
  schemaVersion: typeof RENEWAL_FINANCIAL_JOURNAL_SCHEMA_VERSION;
  preparedAt: string;
  preparedAgainstRevision: number;
  command: RenewalFinancialCommand;
}

export type RenewalFinancialCommandRejectionReason =
  | "invalid_command"
  | "command_id_conflict"
  | "stale_revision"
  | "renewal_missing"
  | "renewal_changed"
  | "outcome_missing"
  | "evidence_changed"
  | "evidence_reused"
  | "invalid_transition"
  | "invariant_failed";

export type ApplyRenewalFinancialCommandResult =
  | {
      status: "applied" | "already_applied";
      state: RenewalFinancialStateV2;
      receipt: RenewalFinancialCommandReceipt;
    }
  | {
      status: "rejected";
      state: RenewalFinancialStateV2;
      reason: RenewalFinancialCommandRejectionReason;
    };

export interface RenewalFinancialStorageAdapter {
  get: (key: string) => Promise<unknown>;
  set: (key: string, value: unknown) => Promise<unknown>;
  del: (key: string) => Promise<unknown>;
}

export type RenewalFinancialEvidenceResolver = (
  command: RenewalFinancialCommand
) => string | null | Promise<string | null>;
