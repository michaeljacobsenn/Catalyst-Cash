import type { ExplicitSavingsOutcome } from "./valueProof/model.js";

import { trackPotentialOpportunityRealized } from "./funnelAnalytics.js";
import {
  normalizeIsoDate,
  normalizeRenewalIntervalAmount,
  normalizeRenewalIntervalUnit,
} from "./renewalSchedule.js";
import { getRenewalTombstoneKeys } from "./renewalTombstones.js";
import { db } from "./utils.js";

export const SUBSCRIPTION_SAVINGS_OUTCOMES_STORAGE_KEY = "subscription-savings-outcomes-v1";
export type SubscriptionSavingsOutcomeKind = "cancelled" | "negotiated";

export interface SubscriptionSavingsOutcome extends ExplicitSavingsOutcome {
  kind: SubscriptionSavingsOutcomeKind;
  beforeCents: number;
  afterCents: number;
  ts: number;
  renewalId: string;
  endedAt?: number;
  label?: string;
}

export interface RecordSubscriptionSavingsOutcomeOptions {
  isDemo?: boolean;
}

function cleanCents(value: unknown) {
  const cents = Math.round(Number(value) || 0);
  return Number.isFinite(cents) ? Math.max(0, cents) : 0;
}

function cleanTimestamp(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) return Math.round(value);
  if (typeof value === "string" && value.trim()) {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return Date.now();
}

function cleanKind(value: unknown): SubscriptionSavingsOutcomeKind | null {
  return value === "cancelled" || value === "negotiated" ? value : null;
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

export function normalizeSubscriptionSavingsOutcome(value: unknown): SubscriptionSavingsOutcome | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Partial<SubscriptionSavingsOutcome>;
  const kind = cleanKind(record.kind);
  const renewalId = cleanRenewalId(record.renewalId);
  if (!kind || !renewalId) return null;
  const beforeCents = cleanCents(record.beforeCents);
  const afterCents = cleanCents(record.afterCents);
  if (beforeCents <= afterCents) return null;
  const cycleSavingsCents = cleanCents(record.cycleSavingsCents);
  const nextDue = normalizeIsoDate(record.nextDue || undefined);
  const interval = cleanInterval(record.interval);
  const intervalUnit = cleanIntervalUnit(record.intervalUnit);
  return {
    kind,
    renewalId,
    beforeCents,
    afterCents,
    ts: cleanTimestamp(record.ts),
    ...(cycleSavingsCents > 0 ? { cycleSavingsCents } : {}),
    ...(nextDue ? { nextDue } : {}),
    ...(interval ? { interval } : {}),
    ...(intervalUnit ? { intervalUnit } : {}),
    ...(record.endedAt ? { endedAt: cleanTimestamp(record.endedAt) } : {}),
    ...(cleanLabel(record.label) ? { label: cleanLabel(record.label) } : {}),
  };
}

export async function loadSubscriptionSavingsOutcomes(): Promise<SubscriptionSavingsOutcome[]> {
  const stored = await db.get(SUBSCRIPTION_SAVINGS_OUTCOMES_STORAGE_KEY).catch(() => []);
  if (!Array.isArray(stored)) return [];
  return stored
    .map((entry) => normalizeSubscriptionSavingsOutcome(entry))
    .filter((entry): entry is SubscriptionSavingsOutcome => Boolean(entry));
}

function outcomeKey(outcome: Pick<SubscriptionSavingsOutcome, "kind" | "renewalId">) {
  return `${outcome.kind}:${outcome.renewalId}`;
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
  const normalized = normalizeSubscriptionSavingsOutcome(outcome);
  if (!normalized) return null;
  const existing = await loadSubscriptionSavingsOutcomes();
  const nextKey = outcomeKey(normalized);
  const next = [
    ...existing.filter((entry) => outcomeKey(entry) !== nextKey),
    normalized,
  ].sort((left, right) => left.ts - right.ts);
  await db.set(SUBSCRIPTION_SAVINGS_OUTCOMES_STORAGE_KEY, next);
  void trackPotentialOpportunityRealized({
    sourceType: "renewal_savings",
    realizedKind: normalized.kind,
  });
  return normalized;
}

export async function endSubscriptionSavingsOutcome(
  renewalId: string,
  endedAt: number | string | Date = Date.now()
): Promise<SubscriptionSavingsOutcome[]> {
  const normalizedRenewalId = cleanRenewalId(renewalId);
  if (!normalizedRenewalId) return loadSubscriptionSavingsOutcomes();
  const endedAtValue = endedAt instanceof Date ? endedAt.getTime() : endedAt;
  const endedAtTs = cleanTimestamp(endedAtValue);
  const existing = await loadSubscriptionSavingsOutcomes();
  let changed = false;
  const next = existing.map((entry) => {
    if (entry.renewalId !== normalizedRenewalId || entry.endedAt) return entry;
    changed = true;
    return { ...entry, endedAt: endedAtTs };
  });
  if (changed) await db.set(SUBSCRIPTION_SAVINGS_OUTCOMES_STORAGE_KEY, next);
  return next;
}

export async function endSubscriptionSavingsOutcomeForRenewal(
  renewal: RenewalSavingsIdentityInput,
  endedAt: number | string | Date = Date.now()
): Promise<SubscriptionSavingsOutcome[]> {
  const endedAtValue = endedAt instanceof Date ? endedAt.getTime() : endedAt;
  const endedAtTs = cleanTimestamp(endedAtValue);
  const existing = await loadSubscriptionSavingsOutcomes();
  const directMatches = existing.filter((entry) => doesSavingsOutcomeMatchRenewal(entry.renewalId, renewal));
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
  if (changed) await db.set(SUBSCRIPTION_SAVINGS_OUTCOMES_STORAGE_KEY, next);
  return next;
}

export async function loadExplicitSavingsOutcomeProvider(): Promise<ExplicitSavingsOutcome[]> {
  return loadSubscriptionSavingsOutcomes();
}
