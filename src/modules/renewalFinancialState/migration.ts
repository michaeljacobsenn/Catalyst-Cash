import {
  cleanIsoTimestamp,
  cleanOpaqueId,
  fingerprintValue,
  normalizeRenewalFinancialState,
  normalizeRenewalForFinancialState,
} from "./normalize.js";
import {
  RENEWAL_FINANCIAL_STATE_SCHEMA_VERSION,
  type RenewalFinancialOutcomeV2,
  type RenewalFinancialStateV2,
} from "./types.js";

export type RenewalFinancialMigrationPreview =
  | {
      status: "ready";
      state: RenewalFinancialStateV2;
      issues: [];
    }
  | {
      status: "corrupt";
      state: null;
      issues: string[];
    };

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function timestamp(value: unknown) {
  const parsed = typeof value === "number" ? value : Date.parse(String(value || ""));
  return Number.isFinite(parsed) && parsed > 0 ? new Date(parsed).toISOString() : "";
}

function cents(value: unknown) {
  const result = Math.round(Number(value));
  return Number.isSafeInteger(result) && result >= 0 && result <= 100_000_000_000 ? result : null;
}

function signedCents(value: unknown) {
  const result = Math.round(Number(value));
  return Number.isSafeInteger(result) && Math.abs(result) <= 100_000_000_000 ? result : null;
}

function legacyOutcome(value: unknown): RenewalFinancialOutcomeV2 | null {
  if (!isRecord(value)) return null;
  const kind = value.kind === "cancelled" || value.kind === "negotiated" ? value.kind : null;
  const renewalId = cleanOpaqueId(value.renewalId, 200);
  const beforeAnnualCents = cents(value.beforeCents);
  const afterAnnualCents = cents(value.afterCents);
  const actionRecordedAt = timestamp(value.ts);
  if (!kind || !renewalId || beforeAnnualCents === null || afterAnnualCents === null || beforeAnnualCents <= afterAnnualCents || !actionRecordedAt) {
    return null;
  }
  const verificationStatus = ["user_attested", "ledger_verified", "reversed"].includes(String(value.verificationStatus))
    ? value.verificationStatus as RenewalFinancialOutcomeV2["verificationStatus"]
    : "action_recorded";
  const verifiedCents = value.verifiedCents === undefined ? undefined : signedCents(value.verifiedCents);
  const verifiedAt = value.verifiedAt === undefined ? undefined : timestamp(value.verifiedAt);
  const reversedAt = value.reversedAt === undefined ? undefined : timestamp(value.reversedAt);
  const endedAt = value.endedAt === undefined ? undefined : timestamp(value.endedAt);
  const verificationEvidenceId = value.verificationEvidenceId === undefined
    ? undefined
    : cleanOpaqueId(value.verificationEvidenceId, 240);
  const verificationSource = ["ledger_transaction", "ledger_absence_window", "issuer_statement", "user_attestation", "manual_reversal"]
    .includes(String(value.verificationSource))
    ? value.verificationSource as RenewalFinancialOutcomeV2["verificationSource"]
    : undefined;
  const validVerified =
    (
      (verificationStatus === "user_attested" && verificationSource === "user_attestation") ||
      (verificationStatus === "ledger_verified" &&
        (verificationSource === "ledger_transaction" || verificationSource === "ledger_absence_window" || verificationSource === "issuer_statement"))
    ) &&
    verifiedCents !== null && verifiedCents !== undefined && verifiedCents > 0 && Boolean(verifiedAt) &&
    Boolean(verificationEvidenceId) && Boolean(verificationSource);
  const validReversed = verificationStatus === "reversed" && Boolean(reversedAt) && verificationSource === "manual_reversal";
  const normalizedStatus = validVerified || validReversed ? verificationStatus : "action_recorded";
  const cycleSavingsCents = value.cycleSavingsCents === undefined ? undefined : cents(value.cycleSavingsCents);
  const nextDue = value.nextDue === undefined ? undefined : String(value.nextDue || "").slice(0, 10);
  const effectiveDate = value.effectiveDate === undefined ? undefined : String(value.effectiveDate || "").slice(0, 10);
  const rawInterval = value.interval === undefined ? undefined : Math.round(Number(value.interval));
  const interval = rawInterval !== undefined && Number.isSafeInteger(rawInterval) && rawInterval >= 1 && rawInterval <= 1200
    ? rawInterval
    : undefined;
  const intervalUnit = value.intervalUnit === undefined
    ? undefined
    : String(value.intervalUnit || "").trim().slice(0, 32);
  if (
    (value.cycleSavingsCents !== undefined && cycleSavingsCents === null) ||
    (value.nextDue !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(nextDue || "")) ||
    (value.effectiveDate !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(effectiveDate || "")) ||
    (value.interval !== undefined && interval === undefined) ||
    (value.intervalUnit !== undefined && !intervalUnit) ||
    (value.endedAt !== undefined && !endedAt)
  ) {
    return null;
  }
  const calculationPolicyVersion = cleanOpaqueId(value.calculationPolicyVersion, 80);
  const label = String(value.label || "").replace(/\s+/g, " ").trim().slice(0, 160);
  const migratedFields: Omit<RenewalFinancialOutcomeV2, "id" | "commandId" | "commandFingerprint"> = {
    committedRevision: 0,
    kind,
    renewalId,
    beforeAnnualCents,
    afterAnnualCents,
    actionRecordedAt,
    verificationStatus: normalizedStatus,
    ...(cycleSavingsCents !== null && cycleSavingsCents !== undefined ? { cycleSavingsCents } : {}),
    ...(nextDue ? { nextDue } : {}),
    ...(effectiveDate ? { effectiveDate } : {}),
    ...(interval !== undefined ? { interval } : {}),
    ...(intervalUnit ? { intervalUnit } : {}),
    ...(validVerified && verifiedCents !== null && verifiedCents !== undefined ? { verifiedCents } : {}),
    ...(validVerified && verifiedAt ? { verifiedAt } : {}),
    ...(validReversed && reversedAt ? { reversedAt } : {}),
    ...((validVerified || validReversed) && verificationSource ? { verificationSource } : {}),
    ...(validVerified && verificationEvidenceId ? { verificationEvidenceId } : {}),
    ...(calculationPolicyVersion ? { calculationPolicyVersion } : {}),
    ...(endedAt ? { endedAt } : {}),
    ...(label ? { label } : {}),
  };
  const recordFingerprint = fingerprintValue({ source: "legacy_v1", ...migratedFields });
  return {
    id: `legacy-outcome:${recordFingerprint}`,
    commandId: `legacy-command:${recordFingerprint}`,
    commandFingerprint: fingerprintValue({ recordFingerprint, migratedFields }),
    ...migratedFields,
  };
}

export function previewLegacyRenewalFinancialStateMigration({
  legacyRenewals,
  legacyOutcomes,
  previewedAt,
}: {
  legacyRenewals: unknown;
  legacyOutcomes: unknown;
  previewedAt: string;
}): RenewalFinancialMigrationPreview {
  const normalizedPreviewedAt = cleanIsoTimestamp(previewedAt);
  const renewalsSource = legacyRenewals == null ? [] : legacyRenewals;
  const outcomesSource = legacyOutcomes == null ? [] : legacyOutcomes;
  const issues: string[] = [];
  if (!normalizedPreviewedAt) issues.push("invalid_preview_timestamp");
  if (!Array.isArray(renewalsSource)) issues.push("legacy_renewals_not_array");
  if (!Array.isArray(outcomesSource)) issues.push("legacy_outcomes_not_array");
  if (issues.length > 0) return { status: "corrupt", state: null, issues };

  const renewalRecords = renewalsSource as unknown[];
  const outcomeRecords = outcomesSource as unknown[];

  const renewals = renewalRecords.map((entry) => normalizeRenewalForFinancialState(entry, { allowGeneratedId: true }));
  if (renewals.some((entry) => !entry)) issues.push("invalid_legacy_renewal");
  const renewalIds = renewals.filter(Boolean).map((entry) => String(entry?.id || ""));
  if (new Set(renewalIds).size !== renewalIds.length) issues.push("duplicate_legacy_renewal_id");

  const normalizedOutcomes = outcomeRecords.map(legacyOutcome);
  if (normalizedOutcomes.some((entry) => !entry)) issues.push("invalid_legacy_outcome");
  if (issues.length > 0) return { status: "corrupt", state: null, issues };

  const uniqueOutcomes = new Map<string, RenewalFinancialOutcomeV2>();
  for (const outcome of normalizedOutcomes as RenewalFinancialOutcomeV2[]) {
    if (!uniqueOutcomes.has(outcome.commandFingerprint)) {
      uniqueOutcomes.set(outcome.commandFingerprint, outcome);
    }
  }
  const sortedOutcomes = [...uniqueOutcomes.values()].sort((left, right) =>
    left.actionRecordedAt.localeCompare(right.actionRecordedAt) || left.id.localeCompare(right.id)
  );
  const outcomes = sortedOutcomes.map((outcome, index) => {
    if (outcome.endedAt) return outcome;
    const key = `${outcome.kind}:${outcome.renewalId}`;
    const next = sortedOutcomes.slice(index + 1).find((candidate) =>
      `${candidate.kind}:${candidate.renewalId}` === key
    );
    return next ? { ...outcome, endedAt: next.actionRecordedAt } : outcome;
  });
  const candidate: RenewalFinancialStateV2 = {
    schemaVersion: RENEWAL_FINANCIAL_STATE_SCHEMA_VERSION,
    revision: 0,
    updatedAt: normalizedPreviewedAt,
    renewals: renewals.filter(Boolean) as RenewalFinancialStateV2["renewals"],
    outcomes,
    recentReceipts: [],
    compatibilityShadowRevision: 0,
    migration: {
      source: "legacy_v1",
      previewedAt: normalizedPreviewedAt,
      legacyRenewalsFingerprint: fingerprintValue(renewalsSource),
      legacyOutcomesFingerprint: fingerprintValue(outcomesSource),
      legacyRenewalCount: renewalRecords.length,
      legacyOutcomeCount: outcomeRecords.length,
      deduplicatedOutcomeCount: outcomeRecords.length - outcomes.length,
    },
  };
  const normalized = normalizeRenewalFinancialState(candidate);
  return normalized.status === "compatible"
    ? { status: "ready", state: normalized.value, issues: [] }
    : { status: "corrupt", state: null, issues: normalized.issues };
}
