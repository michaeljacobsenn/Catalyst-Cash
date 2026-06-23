import type { ExplicitSavingsOutcome } from "./valueProof/model.js";

import { trackPotentialOpportunityRealized } from "./funnelAnalytics.js";
import { db } from "./utils.js";

export const SUBSCRIPTION_SAVINGS_OUTCOMES_STORAGE_KEY = "subscription-savings-outcomes-v1";
export type SubscriptionSavingsOutcomeKind = "cancelled" | "negotiated";

export interface SubscriptionSavingsOutcome extends ExplicitSavingsOutcome {
  kind: SubscriptionSavingsOutcomeKind;
  beforeCents: number;
  afterCents: number;
  ts: number;
  renewalId: string;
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

export function normalizeSubscriptionSavingsOutcome(value: unknown): SubscriptionSavingsOutcome | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Partial<SubscriptionSavingsOutcome>;
  const kind = cleanKind(record.kind);
  const renewalId = cleanRenewalId(record.renewalId);
  if (!kind || !renewalId) return null;
  const beforeCents = cleanCents(record.beforeCents);
  const afterCents = cleanCents(record.afterCents);
  if (beforeCents <= afterCents) return null;
  return {
    kind,
    renewalId,
    beforeCents,
    afterCents,
    ts: cleanTimestamp(record.ts),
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

export async function loadExplicitSavingsOutcomeProvider(): Promise<ExplicitSavingsOutcome[]> {
  return loadSubscriptionSavingsOutcomes();
}
