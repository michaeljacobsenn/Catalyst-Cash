import {
  cleanCents,
  cleanInteger,
  cleanIsoDate,
  cleanIsoTimestamp,
  cleanOpaqueId,
  isRecord,
} from "./normalizationPrimitives.js";
import type {
  RenewalFinancialCommand,
  RenewalOpportunityAttribution,
} from "./types.js";

export function normalizeRenewalOpportunityAttribution(value: unknown): RenewalOpportunityAttribution | null {
  if (!isRecord(value) || value.sourceType !== "renewal_savings") return null;
  const opportunityId = cleanOpaqueId(value.opportunityId, 240);
  const evidenceFingerprint = cleanOpaqueId(value.evidenceFingerprint, 240);
  const observedAt = cleanIsoDate(value.observedAt);
  if (!opportunityId || !evidenceFingerprint || !observedAt) return null;
  const originSource = value.originSource === "potential_opportunities" || value.originSource === "manual"
    ? value.originSource
    : undefined;
  return {
    sourceType: "renewal_savings",
    ...(originSource ? { originSource } : {}),
    opportunityId,
    evidenceFingerprint,
    observedAt,
  };
}

export function normalizeRenewalFinancialCommand(value: unknown): RenewalFinancialCommand | null {
  if (!isRecord(value)) return null;
  const commandId = cleanOpaqueId(value.commandId, 200);
  const expectedRevision = cleanInteger(value.expectedRevision, 0);
  const renewalId = cleanOpaqueId(value.renewalId, 200);
  const expectedRenewalFingerprint = cleanOpaqueId(value.expectedRenewalFingerprint, 240);
  const sourceAttribution = normalizeRenewalOpportunityAttribution(value.sourceAttribution);
  const occurredAt = cleanIsoTimestamp(value.occurredAt);
  const calculationPolicyVersion = cleanOpaqueId(value.calculationPolicyVersion, 80);
  if (
    !commandId || expectedRevision === null || !renewalId || !expectedRenewalFingerprint ||
    !sourceAttribution || !occurredAt || !calculationPolicyVersion
  ) return null;
  const base = {
    commandId,
    expectedRevision,
    renewalId,
    expectedRenewalFingerprint,
    sourceAttribution,
    occurredAt,
    calculationPolicyVersion,
  };
  if (value.kind === "record_cancellation") {
    const effectiveDate = cleanIsoDate(value.effectiveDate);
    return effectiveDate ? { ...base, kind: "record_cancellation", effectiveDate } : null;
  }
  if (value.kind === "record_negotiation") {
    const nextCycleAmountCents = cleanCents(value.nextCycleAmountCents);
    return nextCycleAmountCents !== null && nextCycleAmountCents > 0
      ? { ...base, kind: "record_negotiation", nextCycleAmountCents }
      : null;
  }
  if (value.kind === "record_ledger_verification") {
    const outcomeId = cleanOpaqueId(value.outcomeId, 240);
    const verificationSource = value.verificationSource === "ledger_transaction" ||
      value.verificationSource === "ledger_absence_window"
      ? value.verificationSource
      : null;
    const verificationEvidenceId = cleanOpaqueId(value.verificationEvidenceId, 240);
    const verifiedAt = cleanIsoTimestamp(value.verifiedAt);
    if (!outcomeId || !verificationSource || !verificationEvidenceId || !verifiedAt || verifiedAt !== occurredAt) {
      return null;
    }
    if (verificationSource === "ledger_transaction") {
      const evidenceAmountCents = cleanCents(value.evidenceAmountCents);
      if (
        evidenceAmountCents === null || evidenceAmountCents <= 0 ||
        value.absenceWindowStart !== undefined || value.absenceWindowEnd !== undefined
      ) return null;
      return {
        ...base,
        kind: "record_ledger_verification",
        outcomeId,
        verificationSource,
        verificationEvidenceId,
        verifiedAt,
        evidenceAmountCents,
      };
    }
    const absenceWindowStart = cleanIsoDate(value.absenceWindowStart);
    const absenceWindowEnd = cleanIsoDate(value.absenceWindowEnd);
    if (
      !absenceWindowStart || !absenceWindowEnd || absenceWindowStart > absenceWindowEnd ||
      value.evidenceAmountCents !== undefined || verifiedAt.slice(0, 10) <= absenceWindowEnd
    ) return null;
    return {
      ...base,
      kind: "record_ledger_verification",
      outcomeId,
      verificationSource,
      verificationEvidenceId,
      verifiedAt,
      absenceWindowStart,
      absenceWindowEnd,
    };
  }
  if (value.kind === "record_restore") {
    const outcomeId = cleanOpaqueId(value.outcomeId, 240);
    const restartDate = cleanIsoDate(value.restartDate);
    return outcomeId && restartDate
      ? { ...base, kind: "record_restore", outcomeId, restartDate }
      : null;
  }
  return null;
}
