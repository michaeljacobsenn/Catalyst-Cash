import type { Card as PortfolioCard, CustomValuations, Renewal } from "../../types/index.js";
import type { RewardOffer } from "../rewardOffers.js";
import type { SignupBonus, SignupBonusPayoutEvidence } from "../signupBonusTypes.js";
import type { MerchantCategoryRule } from "../tabs/transactionFeed/merchantCategoryRules";
import type { TransactionRecord } from "../tabs/transactionFeed/types";

export type ValueProofPeriod = "ytd" | "all_time";
export type ValueProofComponent =
  | "realized_rewards"
  | "missed_rewards"
  | "renewal_savings"
  | "signup_bonus"
  | "move_savings";
export type ValueProofLineKind = "found" | "missed";
export type ValueProofValueStatus =
  | "projected"
  | "user_attested"
  | "evidence_verified"
  | "reversed";

export interface ExplicitSavingsOutcome {
  kind: string;
  beforeCents: number;
  afterCents: number;
  cycleSavingsCents?: number | null;
  nextDue?: string | null;
  interval?: number | null;
  intervalUnit?: string | null;
  ts: number | string;
  renewalId?: string | null;
  endedAt?: number | string | null;
  label?: string | null;
  verificationStatus?: "action_recorded" | "user_attested" | "ledger_verified" | "reversed" | null;
  verifiedCents?: number | null;
  verifiedAt?: number | string | null;
  reversedAt?: number | string | null;
  verificationSource?: "ledger_transaction" | "ledger_absence_window" | "issuer_statement" | "user_attestation" | "manual_reversal" | null;
  verificationEvidenceId?: string | null;
  calculationPolicyVersion?: string | null;
}

export interface SignupBonusArchiveEntry {
  bonusId?: string | null;
  cardId?: string | null;
  status?: string | null;
  rewardAmount?: number | string | null;
  rewardValue?: number | string | null;
  rewardValueEvidenceVerified?: boolean | null;
  rewardValueSource?: string | null;
  rewardValueSourceUrl?: string | null;
  rewardValueReviewedAt?: string | null;
  rewardCurrency?: string | null;
  startDate?: string | null;
  deadline?: string | null;
  cardName?: string | null;
  completedAt?: string | null;
  archivedAt?: string | null;
  payoutEvidence?: SignupBonusPayoutEvidence | null;
}

export interface ValueProofTransactionDetail {
  id: string;
  date?: string;
  amountCents: number;
  cardUsed: string;
  bestCardName?: string | null;
  actualRewardCents: number;
  optimalRewardCents?: number;
  missedCents?: number;
  earningMath: string;
  deltaMath?: string;
}

export interface ValueProofLineItem {
  id: string;
  component: ValueProofComponent;
  kind: ValueProofLineKind;
  cents: number;
  label: string;
  detail: string;
  source: string;
  ts?: number;
  estimated?: boolean;
  valueStatus?: ValueProofValueStatus;
  merchantKey?: string;
  merchantExclusionPattern?: string;
  transactionCount?: number;
  transactionDetails?: ValueProofTransactionDetail[];
  remainderLines?: ValueProofLineItem[];
  isRemainder?: boolean;
}

export interface ValueProofComponentSummary {
  component: ValueProofComponent;
  foundCents: number;
  missedCents: number;
  projectedCents?: number;
  attestedCents?: number;
  lines: ValueProofLineItem[];
  uncountedLines?: ValueProofLineItem[];
}

export interface ValueProofResult {
  period: ValueProofPeriod;
  totalFoundCents: number;
  totalMissedCents: number;
  totalProjectedCents?: number;
  totalAttestedCents?: number;
  components: ValueProofComponentSummary[];
  foundLines: ValueProofLineItem[];
  missedLines: ValueProofLineItem[];
  excludedDemo: boolean;
}

export interface BuildValueProofInput {
  transactions?: TransactionRecord[] | null;
  cards?: PortfolioCard[] | null;
  customValuations?: CustomValuations | null;
  activeOffers?: RewardOffer[] | null;
  merchantCategoryRules?: MerchantCategoryRule[] | null;
  signupBonusArchive?: SignupBonusArchiveEntry[] | null;
  signupBonuses?: SignupBonus[] | null;
  cardIncentives?: unknown;
  deletedRenewalKeys?: Iterable<string> | string[] | null;
  deletedRenewalIntents?: Map<string, string> | Record<string, string> | null;
  trackedRenewals?: Renewal[] | null;
  explicitSavingsOutcomes?: ExplicitSavingsOutcome[] | null;
  period?: ValueProofPeriod;
  referenceDate?: Date | string | number;
  excludeDemo?: boolean;
}
