import { fingerprintValue } from "./normalize.js";
import type { RenewalFinancialOutcomeV2, RenewalFinancialStateV2 } from "./types.js";

export type LegacyOutcomeCompatibility = "compatible" | "diverged" | "mutated";

function legacyOutcomeMatchKey(outcome: RenewalFinancialOutcomeV2) {
  return `${outcome.kind}:${outcome.renewalId}:${outcome.actionRecordedAt}`;
}

function compatibilityOutcomeFingerprint(outcome: RenewalFinancialOutcomeV2) {
  return fingerprintValue({
    kind: outcome.kind,
    renewalId: outcome.renewalId,
    beforeAnnualCents: outcome.beforeAnnualCents,
    afterAnnualCents: outcome.afterAnnualCents,
    actionRecordedAt: outcome.actionRecordedAt,
    cycleSavingsCents: outcome.cycleSavingsCents,
    nextDue: outcome.nextDue,
    effectiveDate: outcome.effectiveDate,
    interval: outcome.interval,
    intervalUnit: outcome.intervalUnit,
    verificationStatus: outcome.verificationStatus,
    verifiedCents: outcome.verifiedCents,
    verifiedAt: outcome.verifiedAt,
    reversedAt: outcome.reversedAt,
    verificationSource: outcome.verificationSource,
    verificationEvidenceId: outcome.verificationEvidenceId,
    calculationPolicyVersion: outcome.calculationPolicyVersion,
    endedAt: outcome.endedAt,
    label: outcome.label,
  });
}

export function classifyLegacyOutcomeCompatibility(
  canonicalOutcomes: RenewalFinancialOutcomeV2[],
  legacyOutcomes: RenewalFinancialOutcomeV2[]
): LegacyOutcomeCompatibility {
  const legacyByKey = new Map(legacyOutcomes.map((outcome) => [legacyOutcomeMatchKey(outcome), outcome]));
  if (
    legacyByKey.size !== legacyOutcomes.length ||
    canonicalOutcomes.length !== legacyOutcomes.length ||
    canonicalOutcomes.some((outcome) => !legacyByKey.has(legacyOutcomeMatchKey(outcome)))
  ) return "diverged";
  if (canonicalOutcomes.some((outcome) => {
    const legacy = legacyByKey.get(legacyOutcomeMatchKey(outcome));
    return !legacy || compatibilityOutcomeFingerprint(legacy) !== compatibilityOutcomeFingerprint(outcome);
  })) return "mutated";
  return "compatible";
}

function renewalStatus(renewal: RenewalFinancialStateV2["renewals"][number]) {
  if (renewal.status === "cancelled" || renewal.isCancelled) return "cancelled";
  return renewal.status || "active";
}

function renewalCadenceOrAmountChanged(
  previous: RenewalFinancialStateV2["renewals"][number],
  next: RenewalFinancialStateV2["renewals"][number]
) {
  return Math.round((Number(previous.amount) || 0) * 100) !== Math.round((Number(next.amount) || 0) * 100) ||
    Number(previous.interval) !== Number(next.interval) ||
    String(previous.intervalUnit || "") !== String(next.intervalUnit || "");
}

function shouldEndOutcomeForRenewalSnapshot(
  outcome: RenewalFinancialOutcomeV2,
  previous: RenewalFinancialStateV2["renewals"][number] | undefined,
  next: RenewalFinancialStateV2["renewals"][number] | undefined
) {
  if (outcome.endedAt || !previous || !next) return !outcome.endedAt && (!previous || !next);
  if (renewalCadenceOrAmountChanged(previous, next)) return true;
  if (outcome.kind === "cancelled") {
    return renewalStatus(next) !== "cancelled" ||
      String(previous.cancelledAt || "") !== String(next.cancelledAt || "");
  }
  return renewalStatus(next) !== "active";
}

export function reconcileOutcomesForRenewalSnapshot(
  state: RenewalFinancialStateV2,
  nextRenewals: RenewalFinancialStateV2["renewals"],
  reconciledAt: string
) {
  const previousById = new Map(state.renewals.map((renewal) => [String(renewal.id || ""), renewal]));
  const nextById = new Map(nextRenewals.map((renewal) => [String(renewal.id || ""), renewal]));
  return state.outcomes.map((outcome) => {
    if (!shouldEndOutcomeForRenewalSnapshot(
      outcome,
      previousById.get(outcome.renewalId),
      nextById.get(outcome.renewalId)
    )) return outcome;
    return {
      ...outcome,
      endedAt: reconciledAt < outcome.actionRecordedAt ? outcome.actionRecordedAt : reconciledAt,
    };
  });
}
