import type { ExplicitSavingsOutcome } from "./valueProof/model.js";

import {
  normalizeSubscriptionSavingsVerificationInput,
  type VerifySubscriptionSavingsOutcomeInput,
} from "./subscriptionSavingsVerification.js";
import {
  normalizeIsoDate,
  normalizeRenewalIntervalAmount,
  normalizeRenewalIntervalUnit,
} from "./renewalSchedule.js";
import { getRenewalTombstoneKeys } from "./renewalTombstones.js";
import { db } from "./utils.js";

export const SUBSCRIPTION_SAVINGS_OUTCOMES_STORAGE_KEY = "subscription-savings-outcomes-v1";
export const SUBSCRIPTION_SAVINGS_OUTCOMES_UPDATED_EVENT = "catalyst-subscription-savings-outcomes-updated";
const MAX_SAVINGS_OUTCOMES = 5_000;
const MAX_FUTURE_TIMESTAMP_SKEW_MS = 5 * 60 * 1000;
export type SubscriptionSavingsOutcomeKind = "cancelled" | "negotiated";
export type SubscriptionSavingsVerificationStatus =
  | "action_recorded"
  | "user_attested"
  | "ledger_verified"
  | "reversed";
export type SubscriptionSavingsVerificationSource =
  | "ledger_transaction"
  | "ledger_absence_window"
  | "issuer_statement"
  | "user_attestation"
  | "manual_reversal";

export interface SubscriptionSavingsOutcome extends ExplicitSavingsOutcome {
  kind: SubscriptionSavingsOutcomeKind;
  beforeCents: number;
  afterCents: number;
  ts: number;
  renewalId: string;
  verificationStatus: SubscriptionSavingsVerificationStatus;
  effectiveDate?: string;
  verifiedCents?: number;
  verifiedAt?: number;
  reversedAt?: number;
  verificationSource?: SubscriptionSavingsVerificationSource;
  verificationEvidenceId?: string;
  calculationPolicyVersion?: string;
  endedAt?: number;
  label?: string;
}

export interface RecordSubscriptionSavingsOutcomeOptions {
  isDemo?: boolean;
}

let outcomeMutationQueue: Promise<unknown> = Promise.resolve();

function enqueueOutcomeMutation<T>(operation: () => Promise<T>): Promise<T> {
  const pending = outcomeMutationQueue.then(operation, operation);
  outcomeMutationQueue = pending.then(() => undefined, () => undefined);
  return pending;
}

function cleanCents(value: unknown) {
  const cents = Math.round(Number(value) || 0);
  return Number.isFinite(cents) ? Math.max(0, cents) : 0;
}

function cleanSignedCents(value: unknown): number | null {
  const cents = Math.round(Number(value));
  if (!Number.isFinite(cents) || Math.abs(cents) > 100_000_000_000) return null;
  return cents;
}

function cleanTimestamp(value: unknown): number | null {
  const latestAccepted = Date.now() + MAX_FUTURE_TIMESTAMP_SKEW_MS;
  if (typeof value === "number" && Number.isFinite(value) && value > 0 && value <= latestAccepted) return Math.round(value);
  if (typeof value === "string" && value.trim()) {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed) && parsed > 0 && parsed <= latestAccepted) return parsed;
  }
  return null;
}

function timestampForWrite(value: unknown) {
  return cleanTimestamp(value) || Date.now();
}

function cleanKind(value: unknown): SubscriptionSavingsOutcomeKind | null {
  return value === "cancelled" || value === "negotiated" ? value : null;
}

function cleanVerificationStatus(value: unknown): SubscriptionSavingsVerificationStatus {
  if (
    value === "user_attested" ||
    value === "ledger_verified" ||
    value === "reversed"
  ) {
    return value;
  }
  return "action_recorded";
}

function cleanVerificationSource(value: unknown): SubscriptionSavingsVerificationSource | null {
  if (
    value === "ledger_transaction" ||
    value === "ledger_absence_window" ||
    value === "issuer_statement" ||
    value === "user_attestation" ||
    value === "manual_reversal"
  ) {
    return value;
  }
  return null;
}

function cleanOpaqueReference(value: unknown, maxLength = 160) {
  const reference = String(value || "").trim().slice(0, maxLength);
  return /^[A-Za-z0-9:_-]+$/.test(reference) ? reference : "";
}

function cleanRenewalId(value: unknown) {
  return String(value || "").trim().slice(0, 120);
}

function cleanLabel(value: unknown) {
  return String(value || "").replace(/\s+/g, " ").trim().slice(0, 120);
}

function comparableLabel(value: unknown) {
  return cleanLabel(value).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function cleanInterval(value: unknown) {
  const interval = Math.round(Number(value) || 0);
  return Number.isFinite(interval) && interval >= 1 && interval <= 1200 ? interval : null;
}

function cleanIntervalUnit(value: unknown) {
  const unit = String(value || "").trim().toLowerCase().slice(0, 24);
  return /^[a-z-]+$/.test(unit) ? unit : "";
}

type RenewalSavingsIdentityInput = Partial<Pick<SubscriptionSavingsOutcome, "renewalId">> & {
  id?: unknown;
  name?: unknown;
  amount?: unknown;
  interval?: unknown;
  intervalUnit?: unknown;
};

export function getContentBasedRenewalSavingsId(renewal: RenewalSavingsIdentityInput) {
  const cadenceKey = getRenewalTombstoneKeys(renewal).find((key) => key.includes("|cadence:"));
  if (cadenceKey) {
    return `renewal-${cadenceKey
      .replace(/^merchant:/, "")
      .replace("|amount:", "-")
      .replace("|cadence:", "-")
      .replace(":", "-")
      .replace(/\s+/g, "-")}`
      .replace(/-+/g, "-")
      .slice(0, 120);
  }
  const parts = [
    cleanLabel(renewal?.name).toLowerCase().replace(/[^a-z0-9]+/g, "-"),
    Math.round(Number(renewal?.amount) * 100) || 0,
    Number(renewal?.interval) || 1,
    cleanLabel(renewal?.intervalUnit || "months").toLowerCase(),
  ].filter((part) => String(part).trim());
  return `renewal-${parts.join("-")}`.replace(/-+/g, "-").slice(0, 120);
}

export function getStableRenewalSavingsId(renewal: RenewalSavingsIdentityInput) {
  const explicit = cleanRenewalId(renewal?.renewalId || renewal?.id);
  return explicit || getContentBasedRenewalSavingsId(renewal);
}

export function doesSavingsOutcomeMatchRenewal(renewalId: unknown, renewal: RenewalSavingsIdentityInput) {
  const target = cleanRenewalId(renewalId);
  if (!target) return false;
  const explicit = cleanRenewalId(renewal?.renewalId || renewal?.id);
  if (explicit && target === explicit) return true;
  const contentId = getContentBasedRenewalSavingsId(renewal);
  return target === contentId || target.startsWith(`${contentId}-`);
}

export function normalizeSubscriptionSavingsOutcome(
  value: unknown,
  { defaultTimestamp = false }: { defaultTimestamp?: boolean } = {}
): SubscriptionSavingsOutcome | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Partial<SubscriptionSavingsOutcome>;
  const kind = cleanKind(record.kind);
  const renewalId = cleanRenewalId(record.renewalId);
  if (!kind || !renewalId) return null;
  const beforeCents = cleanCents(record.beforeCents);
  const afterCents = cleanCents(record.afterCents);
  if (beforeCents <= afterCents) return null;
  const cycleSavingsCents = cleanCents(record.cycleSavingsCents);
  const timestamp = cleanTimestamp(record.ts);
  if (!timestamp && !defaultTimestamp) return null;
  const endedAt = cleanTimestamp(record.endedAt);
  const nextDue = normalizeIsoDate(record.nextDue || undefined);
  const effectiveDate = normalizeIsoDate(record.effectiveDate || undefined);
  const interval = cleanInterval(record.interval);
  const intervalUnit = cleanIntervalUnit(record.intervalUnit);
  const verificationStatus = cleanVerificationStatus(record.verificationStatus);
  const verifiedCents = cleanSignedCents(record.verifiedCents);
  const verifiedAt = cleanTimestamp(record.verifiedAt);
  const reversedAt = cleanTimestamp(record.reversedAt);
  const verificationSource = cleanVerificationSource(record.verificationSource);
  const verificationEvidenceId = cleanOpaqueReference(record.verificationEvidenceId);
  const calculationPolicyVersion = cleanOpaqueReference(record.calculationPolicyVersion, 80);
  const hasValidVerification =
    (
      (verificationStatus === "ledger_verified" &&
        (verificationSource === "ledger_transaction" || verificationSource === "ledger_absence_window" || verificationSource === "issuer_statement")) ||
      (verificationStatus === "user_attested" && verificationSource === "user_attestation")
    ) &&
    verifiedCents !== null &&
    verifiedCents > 0 &&
    Boolean(verifiedAt) &&
    Boolean(timestamp && verifiedAt && verifiedAt >= timestamp) &&
    Boolean(verificationSource) &&
    Boolean(verificationEvidenceId);
  const hasValidReversal =
    verificationStatus === "reversed" &&
    Boolean(reversedAt) &&
    verificationSource === "manual_reversal";
  const normalizedVerificationStatus = hasValidVerification || hasValidReversal
    ? verificationStatus
    : "action_recorded";
  return {
    kind,
    renewalId,
    beforeCents,
    afterCents,
    ts: timestamp || Date.now(),
    verificationStatus: normalizedVerificationStatus,
    ...(hasValidVerification && verifiedCents !== null ? { verifiedCents } : {}),
    ...(hasValidVerification && verifiedAt ? { verifiedAt } : {}),
    ...(hasValidReversal && reversedAt ? { reversedAt } : {}),
    ...((hasValidVerification || hasValidReversal) && verificationSource ? { verificationSource } : {}),
    ...(hasValidVerification && verificationEvidenceId ? { verificationEvidenceId } : {}),
    ...(calculationPolicyVersion ? { calculationPolicyVersion } : {}),
    ...(cycleSavingsCents > 0 ? { cycleSavingsCents } : {}),
    ...(nextDue ? { nextDue } : {}),
    ...(effectiveDate ? { effectiveDate } : {}),
    ...(interval ? { interval } : {}),
    ...(intervalUnit ? { intervalUnit } : {}),
    ...(endedAt ? { endedAt } : {}),
    ...(cleanLabel(record.label) ? { label: cleanLabel(record.label) } : {}),
  };
}

export async function loadSubscriptionSavingsOutcomes(): Promise<SubscriptionSavingsOutcome[]> {
  const stored = await db.get(SUBSCRIPTION_SAVINGS_OUTCOMES_STORAGE_KEY);
  if (stored === null || stored === undefined) return [];
  if (!Array.isArray(stored)) {
    throw new Error("Subscription savings outcome format is unsupported or corrupt.");
  }
  if (stored.length > MAX_SAVINGS_OUTCOMES) {
    throw new Error("Subscription savings outcome history exceeds the supported limit.");
  }
  const normalized = stored.map((entry) => normalizeSubscriptionSavingsOutcome(entry));
  if (normalized.some((entry) => !entry)) {
    throw new Error("Subscription savings outcome history is partially corrupt.");
  }
  const evidenceKeys = (normalized as SubscriptionSavingsOutcome[])
    .filter((entry) => entry.verificationEvidenceId)
    .map((entry) => `${entry.verificationSource}:${entry.verificationEvidenceId}`);
  if (new Set(evidenceKeys).size !== evidenceKeys.length) {
    throw new Error("Subscription savings outcome history reuses verification evidence.");
  }
  return normalized as SubscriptionSavingsOutcome[];
}

function emitSubscriptionSavingsOutcomesUpdated() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(SUBSCRIPTION_SAVINGS_OUTCOMES_UPDATED_EVENT));
  }
}

async function persistSubscriptionSavingsOutcomes(outcomes: SubscriptionSavingsOutcome[]) {
  const saved = await db.set(SUBSCRIPTION_SAVINGS_OUTCOMES_STORAGE_KEY, outcomes);
  if (saved === false) throw new Error("Subscription savings outcome could not be saved.");
  emitSubscriptionSavingsOutcomesUpdated();
}

function outcomeKey(outcome: Pick<SubscriptionSavingsOutcome, "kind" | "renewalId">) {
  return `${outcome.kind}:${outcome.renewalId}`;
}

function sameRecordedOutcome(left: SubscriptionSavingsOutcome, right: SubscriptionSavingsOutcome) {
  return outcomeKey(left) === outcomeKey(right) &&
    left.ts === right.ts &&
    left.beforeCents === right.beforeCents &&
    left.afterCents === right.afterCents;
}

function latestActiveOutcomeIndex(
  outcomes: SubscriptionSavingsOutcome[],
  kind: SubscriptionSavingsOutcomeKind,
  renewalId: string
) {
  let result = -1;
  for (let index = 0; index < outcomes.length; index += 1) {
    const entry = outcomes[index];
    if (
      entry?.kind === kind && entry.renewalId === renewalId && !entry.endedAt &&
      (result < 0 || entry.ts >= (outcomes[result]?.ts || 0))
    ) {
      result = index;
    }
  }
  return result;
}

function annualizedRenewalCents(renewal: RenewalSavingsIdentityInput) {
  const cycleCents = cleanCents(Math.round((Number(renewal.amount) || 0) * 100));
  if (cycleCents <= 0) return 0;
  const unit = normalizeRenewalIntervalUnit(String(renewal.intervalUnit || "months"));
  const interval = Math.max(1, normalizeRenewalIntervalAmount(Number(renewal.interval) || 1, String(renewal.intervalUnit || "months")));
  if (unit === "one-time") return cycleCents;
  if (unit === "days") return Math.round((cycleCents * 365) / interval);
  if (unit === "weeks") return Math.round((cycleCents * 52) / interval);
  if (unit === "years") return Math.round(cycleCents / interval);
  return Math.round((cycleCents * 12) / interval);
}

function isLegacyOutcomeCandidateForRenewal(outcome: SubscriptionSavingsOutcome, renewal: RenewalSavingsIdentityInput) {
  if (outcome.kind !== "cancelled" || outcome.endedAt) return false;
  const annualCents = annualizedRenewalCents(renewal);
  if (annualCents <= 0 || ![outcome.beforeCents, outcome.afterCents].includes(annualCents)) return false;
  const outcomeLabel = comparableLabel(outcome.label);
  return !outcomeLabel || outcomeLabel === comparableLabel(renewal.name);
}

export async function recordSubscriptionSavingsOutcome(
  outcome: Partial<SubscriptionSavingsOutcome>,
  options: RecordSubscriptionSavingsOutcomeOptions = {}
): Promise<SubscriptionSavingsOutcome | null> {
  if (options.isDemo) return null;
  const normalized = normalizeSubscriptionSavingsOutcome(outcome, { defaultTimestamp: true });
  if (!normalized) return null;
  return enqueueOutcomeMutation(async () => {
    const existing = await loadSubscriptionSavingsOutcomes();
    const duplicate = existing.find((entry) => sameRecordedOutcome(entry, normalized));
    if (duplicate) return duplicate;
    const next = [
      ...existing.map((entry) =>
        outcomeKey(entry) === outcomeKey(normalized) && !entry.endedAt
          ? { ...entry, endedAt: normalized.ts }
          : entry
      ),
      normalized,
    ].sort((left, right) => left.ts - right.ts);
    await persistSubscriptionSavingsOutcomes(next);
    return normalized;
  });
}

export type { VerifySubscriptionSavingsOutcomeInput } from "./subscriptionSavingsVerification.js";

export async function verifySubscriptionSavingsOutcome(
  verification: VerifySubscriptionSavingsOutcomeInput
): Promise<SubscriptionSavingsOutcome | null> {
  const normalizedVerification = normalizeSubscriptionSavingsVerificationInput(verification);
  if (!normalizedVerification) return null;
  const {
    kind,
    renewalId,
    verifiedCents,
    verifiedAt,
    source,
    evidenceId,
    calculationPolicyVersion,
  } = normalizedVerification;

  return enqueueOutcomeMutation(async () => {
    const existing = await loadSubscriptionSavingsOutcomes();
    const targetIndex = latestActiveOutcomeIndex(existing, kind, renewalId);
    if (targetIndex < 0) return null;
    const target = existing[targetIndex];
    if (!target || verifiedAt < target.ts) return null;
    if (existing.some((entry, index) =>
      index !== targetIndex &&
      entry.verificationSource === source &&
      entry.verificationEvidenceId === evidenceId
    )) return null;
    const candidate = normalizeSubscriptionSavingsOutcome({
      ...existing[targetIndex],
      verificationStatus: normalizedVerification.status,
      verifiedCents,
      verifiedAt,
      verificationSource: source,
      verificationEvidenceId: evidenceId,
      calculationPolicyVersion,
      reversedAt: undefined,
    });
    if (!candidate || candidate.verificationStatus !== normalizedVerification.status) return null;
    const next = existing.slice();
    next[targetIndex] = candidate;
    await persistSubscriptionSavingsOutcomes(next);
    return candidate;
  });
}

export async function reverseSubscriptionSavingsOutcome(
  identity: Pick<SubscriptionSavingsOutcome, "kind" | "renewalId">,
  reversedAt: number | string | Date = Date.now()
): Promise<SubscriptionSavingsOutcome | null> {
  const kind = cleanKind(identity.kind);
  const renewalId = cleanRenewalId(identity.renewalId);
  const reversedAtValue = reversedAt instanceof Date ? reversedAt.getTime() : reversedAt;
  if (!kind || !renewalId) return null;

  return enqueueOutcomeMutation(async () => {
    const existing = await loadSubscriptionSavingsOutcomes();
    const targetIndex = latestActiveOutcomeIndex(existing, kind, renewalId);
    if (targetIndex < 0) return null;
    const candidate = normalizeSubscriptionSavingsOutcome({
      ...existing[targetIndex],
      verificationStatus: "reversed",
      reversedAt: timestampForWrite(reversedAtValue),
      verificationSource: "manual_reversal",
      verifiedCents: undefined,
      verifiedAt: undefined,
      verificationEvidenceId: undefined,
    });
    if (!candidate || candidate.verificationStatus !== "reversed") return null;
    const next = existing.slice();
    next[targetIndex] = candidate;
    await persistSubscriptionSavingsOutcomes(next);
    return candidate;
  });
}

export async function endSubscriptionSavingsOutcome(
  renewalId: string,
  endedAt: number | string | Date = Date.now()
): Promise<SubscriptionSavingsOutcome[]> {
  const normalizedRenewalId = cleanRenewalId(renewalId);
  if (!normalizedRenewalId) return loadSubscriptionSavingsOutcomes();
  const endedAtValue = endedAt instanceof Date ? endedAt.getTime() : endedAt;
  const endedAtTs = timestampForWrite(endedAtValue);
  return enqueueOutcomeMutation(async () => {
    const existing = await loadSubscriptionSavingsOutcomes();
    let changed = false;
    const next = existing.map((entry) => {
      if (entry.renewalId !== normalizedRenewalId || entry.endedAt) return entry;
      changed = true;
      return { ...entry, endedAt: endedAtTs };
    });
    if (changed) await persistSubscriptionSavingsOutcomes(next);
    return next;
  });
}

export async function endSubscriptionSavingsOutcomeForRenewal(
  renewal: RenewalSavingsIdentityInput,
  endedAt: number | string | Date = Date.now()
): Promise<SubscriptionSavingsOutcome[]> {
  const endedAtValue = endedAt instanceof Date ? endedAt.getTime() : endedAt;
  const endedAtTs = timestampForWrite(endedAtValue);
  return enqueueOutcomeMutation(async () => {
    const existing = await loadSubscriptionSavingsOutcomes();
    const directMatches = existing.filter(
      (entry) =>
        entry.kind === "cancelled" &&
        doesSavingsOutcomeMatchRenewal(entry.renewalId, renewal)
    );
    const legacyMatches = directMatches.length === 0
      ? existing.filter((entry) => isLegacyOutcomeCandidateForRenewal(entry, renewal))
      : [];
    const uniqueLegacyMatch = legacyMatches.length === 1 ? legacyMatches[0] : null;
    let changed = false;
    const next = existing.map((entry) => {
      const matches = directMatches.includes(entry) || entry === uniqueLegacyMatch;
      if (entry.endedAt || !matches) return entry;
      changed = true;
      return { ...entry, endedAt: endedAtTs };
    });
    if (changed) await persistSubscriptionSavingsOutcomes(next);
    return next;
  });
}

export async function loadExplicitSavingsOutcomeProvider(): Promise<ExplicitSavingsOutcome[]> {
  return loadSubscriptionSavingsOutcomes();
}
