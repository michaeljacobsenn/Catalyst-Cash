import type { Renewal } from "../../types/index.js";

import {
  MAX_RENEWAL_FINANCIAL_COMMAND_RECEIPTS,
  RENEWAL_FINANCIAL_JOURNAL_SCHEMA_VERSION,
  RENEWAL_FINANCIAL_STATE_SCHEMA_VERSION,
  type PendingRenewalFinancialCommandV1,
  type RenewalFinancialCommandReceipt,
  type RenewalFinancialMigrationMetadata,
  type RenewalFinancialOutcomeV2,
  type RenewalFinancialStateV2,
  type RenewalFinancialVerificationSource,
} from "./types.js";
import {
  normalizeRenewalFinancialCommand,
  normalizeRenewalOpportunityAttribution,
} from "./normalizeCommand.js";
import {
  cleanCents,
  cleanInteger,
  cleanIsoDate,
  cleanIsoTimestamp,
  cleanLabel,
  cleanOpaqueId,
  cleanSignedCents,
  isRecord,
} from "./normalizationPrimitives.js";

export {
  cleanIsoDate,
  cleanIsoTimestamp,
  cleanOpaqueId,
  MAX_RENEWAL_FINANCIAL_FUTURE_SKEW_MS,
} from "./normalizationPrimitives.js";
export { normalizeRenewalFinancialCommand } from "./normalizeCommand.js";

const MAX_RENEWALS = 10_000;
const MAX_OUTCOMES = 20_000;

type CompatibleResult<T> = { status: "compatible"; value: T; issues: [] };
type IncompatibleResult = {
  status: "future_version" | "corrupt";
  value: null;
  issues: string[];
};

export type NormalizationResult<T> = CompatibleResult<T> | IncompatibleResult;

function canonicalize(value: unknown, seen: WeakSet<object>): unknown {
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "bigint") return value.toString();
  if (Array.isArray(value)) return value.map((item) => canonicalize(item, seen));
  if (!isRecord(value)) return null;
  if (seen.has(value)) throw new TypeError("Cannot fingerprint cyclic data");
  seen.add(value);
  const result: Record<string, unknown> = {};
  for (const key of Object.keys(value).sort()) {
    if (value[key] === undefined || typeof value[key] === "function") continue;
    result[key] = canonicalize(value[key], seen);
  }
  seen.delete(value);
  return result;
}

export function stableSerialize(value: unknown) {
  return JSON.stringify(canonicalize(value, new WeakSet()));
}

export function fingerprintValue(value: unknown) {
  const input = stableSerialize(value);
  let first = 0xdeadbeef;
  let second = 0x41c6ce57;
  for (let index = 0; index < input.length; index += 1) {
    const character = input.charCodeAt(index);
    first = Math.imul(first ^ character, 2654435761);
    second = Math.imul(second ^ character, 1597334677);
  }
  first = Math.imul(first ^ (first >>> 16), 2246822507) ^ Math.imul(second ^ (second >>> 13), 3266489909);
  second = Math.imul(second ^ (second >>> 16), 2246822507) ^ Math.imul(first ^ (first >>> 13), 3266489909);
  return `${(first >>> 0).toString(36)}${(second >>> 0).toString(36)}`;
}

function legacyRenewalId(source: Record<string, unknown>) {
  const name = cleanLabel(source.name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  const amountCents = Math.round(Math.max(0, Number(source.amount) || 0) * 100);
  const interval = Math.max(1, Math.round(Number(source.interval) || 1));
  const intervalUnit = cleanLabel(source.intervalUnit || "months", 32).toLowerCase().replace(/[^a-z-]+/g, "-");
  return `renewal-${name || "unnamed"}-${amountCents}-${interval}-${intervalUnit || "months"}`
    .replace(/-+/g, "-")
    .slice(0, 200);
}

export function normalizeRenewalForFinancialState(
  value: unknown,
  { allowGeneratedId = false }: { allowGeneratedId?: boolean } = {}
): Renewal | null {
  if (!isRecord(value)) return null;
  const name = cleanLabel(value.name);
  const amount = Number(value.amount);
  const interval = cleanInteger(Math.round(Number(value.interval)), 1, 1200);
  const intervalUnit = cleanLabel(value.intervalUnit, 32);
  const explicitId = cleanOpaqueId(value.id);
  const id = explicitId || (allowGeneratedId ? legacyRenewalId(value) : "");
  if (!id || !name || !Number.isFinite(amount) || amount < 0 || amount > 1_000_000_000 || !interval || !intervalUnit) {
    return null;
  }
  const normalized = {
    ...value,
    id,
    name,
    amount,
    interval,
    intervalUnit,
  } as Record<string, unknown>;
  if (
    normalized.status !== undefined &&
    !["active", "skipped", "cancelled", "paused"].includes(String(normalized.status))
  ) {
    delete normalized.status;
  }
  return normalized as unknown as Renewal;
}

export function fingerprintRenewal(renewal: Renewal) {
  return fingerprintValue({
    id: renewal.id || "",
    name: renewal.name,
    amountCents: Math.round((Number(renewal.amount) || 0) * 100),
    interval: renewal.interval,
    intervalUnit: renewal.intervalUnit,
    status: renewal.status || "active",
    isCancelled: Boolean(renewal.isCancelled),
    nextDue: renewal.nextDue || "",
    cancelledAt: renewal.cancelledAt || "",
    negotiatedAt: renewal.negotiatedAt || "",
  });
}

function normalizeOutcome(value: unknown): RenewalFinancialOutcomeV2 | null {
  if (!isRecord(value)) return null;
  const id = cleanOpaqueId(value.id, 240);
  const commandId = cleanOpaqueId(value.commandId, 200);
  const commandFingerprint = cleanOpaqueId(value.commandFingerprint, 240);
  const committedRevision = cleanInteger(value.committedRevision, 0);
  const renewalId = cleanOpaqueId(value.renewalId, 200);
  const beforeAnnualCents = cleanCents(value.beforeAnnualCents);
  const afterAnnualCents = cleanCents(value.afterAnnualCents);
  const actionRecordedAt = cleanIsoTimestamp(value.actionRecordedAt);
  const kind = value.kind === "cancelled" || value.kind === "negotiated" ? value.kind : null;
  const verificationStatus = ["action_recorded", "user_attested", "ledger_verified", "reversed"].includes(String(value.verificationStatus))
    ? value.verificationStatus as RenewalFinancialOutcomeV2["verificationStatus"]
    : null;
  if (
    !id || !commandId || !commandFingerprint || committedRevision === null || !kind || !renewalId ||
    beforeAnnualCents === null || afterAnnualCents === null || beforeAnnualCents <= afterAnnualCents ||
    !actionRecordedAt || !verificationStatus
  ) {
    return null;
  }
  const sourceAttribution = value.sourceAttribution === undefined
    ? undefined
    : normalizeRenewalOpportunityAttribution(value.sourceAttribution) || null;
  if (sourceAttribution === null) return null;
  const verifiedCents = value.verifiedCents === undefined ? undefined : cleanSignedCents(value.verifiedCents);
  const verifiedAt = value.verifiedAt === undefined ? undefined : cleanIsoTimestamp(value.verifiedAt);
  const reversedAt = value.reversedAt === undefined ? undefined : cleanIsoTimestamp(value.reversedAt);
  const endedAt = value.endedAt === undefined ? undefined : cleanIsoTimestamp(value.endedAt);
  const verificationEvidenceId = value.verificationEvidenceId === undefined
    ? undefined
    : cleanOpaqueId(value.verificationEvidenceId, 240);
  const verificationSource = ["ledger_transaction", "ledger_absence_window", "issuer_statement", "user_attestation", "manual_reversal"]
    .includes(String(value.verificationSource))
    ? value.verificationSource as RenewalFinancialVerificationSource
    : undefined;
  if (verifiedCents === null || verifiedAt === "" || reversedAt === "" || endedAt === "" || verificationEvidenceId === "") return null;
  const validVerifiedPair =
    (verificationStatus === "ledger_verified" &&
      (verificationSource === "ledger_transaction" || verificationSource === "ledger_absence_window" || verificationSource === "issuer_statement")) ||
    (verificationStatus === "user_attested" && verificationSource === "user_attestation");
  if (
    (verificationStatus === "ledger_verified" || verificationStatus === "user_attested") &&
    (!validVerifiedPair || verifiedCents === undefined || verifiedCents <= 0 || !verifiedAt || !verificationEvidenceId)
  ) {
    return null;
  }
  if (verificationStatus === "reversed" && (!reversedAt || verificationSource !== "manual_reversal")) return null;
  if (
    verificationStatus === "action_recorded" &&
    (verifiedCents !== undefined || verifiedAt || reversedAt || verificationEvidenceId || verificationSource)
  ) return null;
  if (
    verificationStatus === "reversed" &&
    (verifiedCents !== undefined || verifiedAt || verificationEvidenceId)
  ) return null;
  if (
    (verifiedAt && verifiedAt < actionRecordedAt) ||
    (reversedAt && reversedAt < actionRecordedAt) ||
    (endedAt && endedAt < actionRecordedAt)
  ) return null;
  const verificationCommandId = value.verificationCommandId === undefined
    ? undefined
    : cleanOpaqueId(value.verificationCommandId, 200);
  const verificationCommandFingerprint = value.verificationCommandFingerprint === undefined
    ? undefined
    : cleanOpaqueId(value.verificationCommandFingerprint, 240);
  const verificationCommittedRevision = value.verificationCommittedRevision === undefined
    ? undefined
    : cleanInteger(value.verificationCommittedRevision, 1);
  const hasVerificationCommandMetadata = verificationCommandId !== undefined ||
    verificationCommandFingerprint !== undefined || verificationCommittedRevision !== undefined;
  if (
    verificationCommandId === "" || verificationCommandFingerprint === "" || verificationCommittedRevision === null ||
    (hasVerificationCommandMetadata && (
      verificationStatus !== "ledger_verified" || !verificationCommandId ||
      !verificationCommandFingerprint || verificationCommittedRevision === undefined
    ))
  ) return null;
  const endedByCommandId = value.endedByCommandId === undefined
    ? undefined
    : cleanOpaqueId(value.endedByCommandId, 200);
  const endedByCommandFingerprint = value.endedByCommandFingerprint === undefined
    ? undefined
    : cleanOpaqueId(value.endedByCommandFingerprint, 240);
  const endedCommittedRevision = value.endedCommittedRevision === undefined
    ? undefined
    : cleanInteger(value.endedCommittedRevision, 1);
  const hasEndedCommandMetadata = endedByCommandId !== undefined ||
    endedByCommandFingerprint !== undefined || endedCommittedRevision !== undefined;
  if (
    endedByCommandId === "" || endedByCommandFingerprint === "" || endedCommittedRevision === null ||
    (hasEndedCommandMetadata && (
      !endedAt || !endedByCommandId || !endedByCommandFingerprint || endedCommittedRevision === undefined
    ))
  ) return null;
  const cycleSavingsCents = value.cycleSavingsCents === undefined ? undefined : cleanCents(value.cycleSavingsCents);
  const nextDue = value.nextDue === undefined ? undefined : cleanIsoDate(value.nextDue);
  const effectiveDate = value.effectiveDate === undefined ? undefined : cleanIsoDate(value.effectiveDate);
  const interval = value.interval === undefined ? undefined : cleanInteger(value.interval, 1, 1200);
  const intervalUnit = value.intervalUnit === undefined ? undefined : cleanLabel(value.intervalUnit, 32);
  const supersededByCommandId = value.supersededByCommandId === undefined
    ? undefined
    : cleanOpaqueId(value.supersededByCommandId, 200);
  if (
    cycleSavingsCents === null || nextDue === "" || effectiveDate === "" || interval === null || intervalUnit === "" ||
    supersededByCommandId === ""
  ) {
    return null;
  }
  const calculationPolicyVersion = value.calculationPolicyVersion === undefined
    ? undefined
    : cleanOpaqueId(value.calculationPolicyVersion, 80);
  if (calculationPolicyVersion === "") return null;
  const label = cleanLabel(value.label);
  return {
    id,
    commandId,
    commandFingerprint,
    committedRevision,
    kind,
    renewalId,
    beforeAnnualCents,
    afterAnnualCents,
    actionRecordedAt,
    verificationStatus,
    ...(cycleSavingsCents !== undefined ? { cycleSavingsCents } : {}),
    ...(nextDue ? { nextDue } : {}),
    ...(effectiveDate ? { effectiveDate } : {}),
    ...(interval !== undefined ? { interval } : {}),
    ...(intervalUnit ? { intervalUnit } : {}),
    ...(verifiedCents !== undefined ? { verifiedCents } : {}),
    ...(verifiedAt ? { verifiedAt } : {}),
    ...(reversedAt ? { reversedAt } : {}),
    ...(verificationSource ? { verificationSource } : {}),
    ...(verificationEvidenceId ? { verificationEvidenceId } : {}),
    ...(verificationCommandId ? { verificationCommandId } : {}),
    ...(verificationCommandFingerprint ? { verificationCommandFingerprint } : {}),
    ...(verificationCommittedRevision !== undefined ? { verificationCommittedRevision } : {}),
    ...(calculationPolicyVersion ? { calculationPolicyVersion } : {}),
    ...(endedAt ? { endedAt } : {}),
    ...(endedByCommandId ? { endedByCommandId } : {}),
    ...(endedByCommandFingerprint ? { endedByCommandFingerprint } : {}),
    ...(endedCommittedRevision !== undefined ? { endedCommittedRevision } : {}),
    ...(supersededByCommandId ? { supersededByCommandId } : {}),
    ...(sourceAttribution ? { sourceAttribution } : {}),
    ...(label ? { label } : {}),
  };
}

function normalizeReceipt(value: unknown): RenewalFinancialCommandReceipt | null {
  if (!isRecord(value)) return null;
  const commandId = cleanOpaqueId(value.commandId, 200);
  const commandFingerprint = cleanOpaqueId(value.commandFingerprint, 240);
  const committedRevision = cleanInteger(value.committedRevision, 1);
  const committedAt = cleanIsoTimestamp(value.committedAt);
  const renewalId = cleanOpaqueId(value.renewalId, 200);
  const outcomeId = cleanOpaqueId(value.outcomeId, 240);
  if (!commandId || !commandFingerprint || committedRevision === null || !committedAt || !renewalId || !outcomeId) return null;
  return { commandId, commandFingerprint, committedRevision, committedAt, renewalId, outcomeId };
}

function normalizeMigration(value: unknown): RenewalFinancialMigrationMetadata | null {
  if (!isRecord(value) || value.source !== "legacy_v1") return null;
  const previewedAt = cleanIsoTimestamp(value.previewedAt);
  const legacyRenewalsFingerprint = cleanOpaqueId(value.legacyRenewalsFingerprint, 240);
  const legacyOutcomesFingerprint = cleanOpaqueId(value.legacyOutcomesFingerprint, 240);
  const legacyRenewalCount = cleanInteger(value.legacyRenewalCount, 0, MAX_RENEWALS);
  const legacyOutcomeCount = cleanInteger(value.legacyOutcomeCount, 0, MAX_OUTCOMES);
  const deduplicatedOutcomeCount = cleanInteger(value.deduplicatedOutcomeCount, 0, MAX_OUTCOMES);
  if (
    !previewedAt || !legacyRenewalsFingerprint || !legacyOutcomesFingerprint || legacyRenewalCount === null ||
    legacyOutcomeCount === null || deduplicatedOutcomeCount === null
  ) {
    return null;
  }
  return {
    source: "legacy_v1",
    previewedAt,
    legacyRenewalsFingerprint,
    legacyOutcomesFingerprint,
    legacyRenewalCount,
    legacyOutcomeCount,
    deduplicatedOutcomeCount,
  };
}

function duplicateValues(values: string[]) {
  const seen = new Set<string>();
  return values.filter((value) => {
    if (seen.has(value)) return true;
    seen.add(value);
    return false;
  });
}

export function createEmptyRenewalFinancialState(now = new Date().toISOString()): RenewalFinancialStateV2 {
  const updatedAt = cleanIsoTimestamp(now);
  if (!updatedAt) throw new TypeError("A valid timestamp is required");
  return {
    schemaVersion: RENEWAL_FINANCIAL_STATE_SCHEMA_VERSION,
    revision: 0,
    updatedAt,
    renewals: [],
    outcomes: [],
    recentReceipts: [],
    compatibilityShadowRevision: 0,
  };
}

export function normalizeRenewalFinancialState(value: unknown): NormalizationResult<RenewalFinancialStateV2> {
  if (!isRecord(value)) return { status: "corrupt", value: null, issues: ["state_not_object"] };
  const schemaVersion = cleanInteger(value.schemaVersion, 0);
  if (schemaVersion !== null && schemaVersion > RENEWAL_FINANCIAL_STATE_SCHEMA_VERSION) {
    return { status: "future_version", value: null, issues: ["future_schema_version"] };
  }
  if (schemaVersion !== RENEWAL_FINANCIAL_STATE_SCHEMA_VERSION) {
    return { status: "corrupt", value: null, issues: ["unsupported_schema_version"] };
  }
  const revision = cleanInteger(value.revision, 0);
  const updatedAt = cleanIsoTimestamp(value.updatedAt);
  const compatibilityShadowRevision = cleanInteger(value.compatibilityShadowRevision, 0);
  if (
    revision === null || !updatedAt || compatibilityShadowRevision === null || compatibilityShadowRevision > revision ||
    !Array.isArray(value.renewals) || value.renewals.length > MAX_RENEWALS ||
    !Array.isArray(value.outcomes) || value.outcomes.length > MAX_OUTCOMES ||
    !Array.isArray(value.recentReceipts) || value.recentReceipts.length > MAX_RENEWAL_FINANCIAL_COMMAND_RECEIPTS
  ) {
    return { status: "corrupt", value: null, issues: ["invalid_state_shape"] };
  }
  const renewals = value.renewals.map((entry) => normalizeRenewalForFinancialState(entry));
  const outcomes = value.outcomes.map(normalizeOutcome);
  const recentReceipts = value.recentReceipts.map(normalizeReceipt);
  if (renewals.some((entry) => !entry) || outcomes.some((entry) => !entry) || recentReceipts.some((entry) => !entry)) {
    return { status: "corrupt", value: null, issues: ["invalid_state_record"] };
  }
  const normalizedRenewals = renewals as Renewal[];
  const normalizedOutcomes = outcomes as RenewalFinancialOutcomeV2[];
  const normalizedReceipts = recentReceipts as RenewalFinancialCommandReceipt[];
  if (
    duplicateValues(normalizedRenewals.map((entry) => String(entry.id))).length > 0 ||
    duplicateValues(normalizedOutcomes.map((entry) => entry.id)).length > 0 ||
    duplicateValues(normalizedOutcomes.map((entry) => entry.commandId)).length > 0 ||
    duplicateValues(normalizedOutcomes.flatMap((entry) => [
      entry.commandId,
      entry.verificationCommandId,
      entry.endedByCommandId,
    ].filter(Boolean) as string[])).length > 0 ||
    duplicateValues(normalizedOutcomes
      .filter((entry) => entry.verificationEvidenceId)
      .map((entry) => `${entry.verificationSource}:${entry.verificationEvidenceId}`)).length > 0 ||
    duplicateValues(normalizedReceipts.map((entry) => entry.commandId)).length > 0
  ) {
    return { status: "corrupt", value: null, issues: ["duplicate_record_identity"] };
  }
  if (
    normalizedOutcomes.some((entry) => entry.committedRevision > revision) ||
    normalizedOutcomes.some((entry) => (entry.verificationCommittedRevision || 0) > revision) ||
    normalizedOutcomes.some((entry) => (entry.endedCommittedRevision || 0) > revision) ||
    normalizedReceipts.some((entry) => entry.committedRevision > revision)
  ) {
    return { status: "corrupt", value: null, issues: ["record_revision_ahead_of_state"] };
  }
  const outcomesByCommand = new Map<string, {
    outcome: RenewalFinancialOutcomeV2;
    commandFingerprint: string;
    committedRevision: number;
  }>();
  for (const outcome of normalizedOutcomes) {
    outcomesByCommand.set(outcome.commandId, {
      outcome,
      commandFingerprint: outcome.commandFingerprint,
      committedRevision: outcome.committedRevision,
    });
    if (outcome.verificationCommandId && outcome.verificationCommandFingerprint && outcome.verificationCommittedRevision) {
      outcomesByCommand.set(outcome.verificationCommandId, {
        outcome,
        commandFingerprint: outcome.verificationCommandFingerprint,
        committedRevision: outcome.verificationCommittedRevision,
      });
    }
    if (outcome.endedByCommandId && outcome.endedByCommandFingerprint && outcome.endedCommittedRevision) {
      outcomesByCommand.set(outcome.endedByCommandId, {
        outcome,
        commandFingerprint: outcome.endedByCommandFingerprint,
        committedRevision: outcome.endedCommittedRevision,
      });
    }
  }
  if (normalizedReceipts.some((receipt) => {
    const mutation = outcomesByCommand.get(receipt.commandId);
    return !mutation ||
      mutation.outcome.id !== receipt.outcomeId ||
      mutation.outcome.renewalId !== receipt.renewalId ||
      mutation.commandFingerprint !== receipt.commandFingerprint ||
      mutation.committedRevision !== receipt.committedRevision;
  })) {
    return { status: "corrupt", value: null, issues: ["receipt_outcome_mismatch"] };
  }
  const migration = value.migration === undefined ? undefined : normalizeMigration(value.migration);
  if (value.migration !== undefined && !migration) {
    return { status: "corrupt", value: null, issues: ["invalid_migration_metadata"] };
  }
  return {
    status: "compatible",
    value: {
      schemaVersion: RENEWAL_FINANCIAL_STATE_SCHEMA_VERSION,
      revision,
      updatedAt,
      renewals: normalizedRenewals,
      outcomes: normalizedOutcomes,
      recentReceipts: normalizedReceipts,
      compatibilityShadowRevision,
      ...(migration ? { migration } : {}),
    },
    issues: [],
  };
}

export function normalizePendingRenewalFinancialCommand(
  value: unknown
): NormalizationResult<PendingRenewalFinancialCommandV1> {
  if (!isRecord(value)) return { status: "corrupt", value: null, issues: ["journal_not_object"] };
  const schemaVersion = cleanInteger(value.schemaVersion, 0);
  if (schemaVersion !== null && schemaVersion > RENEWAL_FINANCIAL_JOURNAL_SCHEMA_VERSION) {
    return { status: "future_version", value: null, issues: ["future_journal_version"] };
  }
  if (schemaVersion !== RENEWAL_FINANCIAL_JOURNAL_SCHEMA_VERSION) {
    return { status: "corrupt", value: null, issues: ["unsupported_journal_version"] };
  }
  const preparedAt = cleanIsoTimestamp(value.preparedAt);
  const preparedAgainstRevision = cleanInteger(value.preparedAgainstRevision, 0);
  const command = normalizeRenewalFinancialCommand(value.command);
  if (!preparedAt || preparedAgainstRevision === null || !command || preparedAgainstRevision !== command.expectedRevision) {
    return { status: "corrupt", value: null, issues: ["invalid_journal_record"] };
  }
  return {
    status: "compatible",
    value: {
      schemaVersion: RENEWAL_FINANCIAL_JOURNAL_SCHEMA_VERSION,
      preparedAt,
      preparedAgainstRevision,
      command,
    },
    issues: [],
  };
}
