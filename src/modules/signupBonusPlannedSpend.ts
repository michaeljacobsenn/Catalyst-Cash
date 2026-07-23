import { addDaysToSignupBonusDate } from "./signupBonusEvidence.js";
import type {
  SignupBonusPlannedSpendEvidence,
  SignupBonusPlannedSpendEvidenceStatus,
  SignupBonusProgress,
} from "./signupBonusTypes.js";

export const PLANNED_SPEND_CONFIRMATION_MAX_AGE_DAYS = 14;

export function calculateSignupBonusPlannedSpendState({
  plannedEligibleSpend: rawPlannedEligibleSpend,
  evidence,
  totalSpend,
  remainingSpend,
  latestRefundDate,
  referenceDateKey,
  dataStatus,
  endDate,
}: {
  plannedEligibleSpend?: number | null | undefined;
  evidence?: SignupBonusPlannedSpendEvidence | null | undefined;
  totalSpend: number;
  remainingSpend: number;
  latestRefundDate?: string | null | undefined;
  referenceDateKey: string;
  dataStatus: SignupBonusProgress["dataStatus"];
  endDate?: string | null | undefined;
}) {
  const numericPlannedSpend = Number(rawPlannedEligibleSpend);
  const plannedEligibleSpend = rawPlannedEligibleSpend == null || !Number.isFinite(numericPlannedSpend)
    ? null
    : Math.max(0, numericPlannedSpend);
  const plannedSpendRecordedAt = evidence?.recordedAt || null;
  const confirmationExpiresAt = plannedSpendRecordedAt
    ? addDaysToSignupBonusDate(plannedSpendRecordedAt, PLANNED_SPEND_CONFIRMATION_MAX_AGE_DAYS)
    : null;
  const plannedSpendValidThrough = confirmationExpiresAt
    ? endDate && endDate < confirmationExpiresAt ? endDate : confirmationExpiresAt
    : null;
  let remainingPlannedEligibleSpend: number | null = null;
  let plannedSpendEvidenceStatus: SignupBonusPlannedSpendEvidenceStatus =
    plannedEligibleSpend !== null && plannedEligibleSpend > 0 ? "unverified" : "none";

  if (plannedEligibleSpend !== null && plannedEligibleSpend > 0 && evidence) {
    const spendDelta = Math.round((totalSpend - evidence.countedSpendAtRecord) * 100) / 100;
    const refundAfterConfirmation = Boolean(
      latestRefundDate && latestRefundDate >= evidence.recordedAt
    );
    if (evidence.recordedAt > referenceDateKey || spendDelta < -0.01 || refundAfterConfirmation) {
      plannedSpendEvidenceStatus = "needs_reconfirmation";
    } else if (plannedSpendValidThrough && referenceDateKey > plannedSpendValidThrough) {
      plannedSpendEvidenceStatus = "expired";
    } else if (dataStatus !== "live") {
      plannedSpendEvidenceStatus = "data_incomplete";
    } else {
      plannedSpendEvidenceStatus = "fresh";
      remainingPlannedEligibleSpend = Math.max(
        0,
        Math.round((evidence.amount - Math.max(0, spendDelta)) * 100) / 100
      );
    }
  }

  return {
    plannedEligibleSpend,
    remainingPlannedEligibleSpend,
    plannedSpendEvidenceStatus,
    plannedSpendRecordedAt,
    plannedSpendValidThrough,
    plannedSpendCoversRequirement:
      plannedSpendEvidenceStatus === "fresh" && remainingPlannedEligibleSpend !== null
        ? remainingPlannedEligibleSpend + 0.01 >= remainingSpend
        : null,
  };
}
