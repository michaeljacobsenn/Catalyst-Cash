import type { Renewal } from "../../../types/index.js";

import { normalizeMerchantName } from "../../../../shared/merchantIdentity.js";
import { getStableRenewalSavingsId } from "../../subscriptionSavingsOutcomes.js";
import { sumProjectedAnnualSubscriptionSavingsCents } from "../../subscriptionSavingsRealization.js";
import { normalizeRenewalIntervalAmount, normalizeRenewalIntervalUnit } from "./helpers";

export type RenewalSavingsOpportunityKind = "price_hike" | "bundle";
export type RenewalSavingsOpportunitySource = "local" | "worker";

export interface RenewalPriceHistoryPoint {
  amount?: number | string | null;
  date?: string | null;
  effectiveAt?: string | null;
  source?: string | null;
}

export interface AuditSavingsPriceHikeSignal {
  id?: string | null;
  providerName?: string | null;
  canonicalMerchantKey?: string | null;
  currentAmount?: number | string | null;
  previousMedianAmount?: number | string | null;
  pctIncrease?: number | string | null;
  detectedAt?: string | null;
  confidence?: string | null;
}

export interface AuditSavingsBundleSignal {
  id?: string | null;
  bundleName?: string | null;
  providerName?: string | null;
  currentMonthlyAmount?: number | string | null;
  bundleMonthlyAmount?: number | string | null;
  savingsMonthlyAmount?: number | string | null;
  serviceCount?: number | string | null;
  detectedAt?: string | null;
  confidence?: string | null;
}

export interface RenewalSavingsOpportunity {
  id: string;
  kind: RenewalSavingsOpportunityKind;
  source: RenewalSavingsOpportunitySource;
  renewalId?: string;
  renewalIndex?: number;
  name: string;
  cadence: string;
  beforeCents: number;
  afterCents: number;
  annualDeltaCents: number;
  currentCycleCents?: number;
  previousCycleCents?: number;
  detectedAt?: string;
  pctIncrease?: number;
  confidence?: string;
  serviceCount?: number;
  actionable?: boolean;
}

interface RenewalSavingsInput extends Omit<Renewal, "priceHistory"> {
  originalIndex?: number;
  priceHistory?: RenewalPriceHistoryPoint[];
  amountHistory?: RenewalPriceHistoryPoint[];
  previousAmount?: number | string | null;
  previousMedianAmount?: number | string | null;
  currentAmount?: number | string | null;
}

export interface DetectRenewalSavingsInput {
  renewals?: RenewalSavingsInput[] | null;
  priceHikes?: AuditSavingsPriceHikeSignal[] | null;
  bundleOpportunities?: AuditSavingsBundleSignal[] | null;
  thresholdPct?: number;
}

const DEFAULT_PRICE_HIKE_THRESHOLD = 0.1;

function cleanNumber(value: unknown) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

function calendarDateKey(value: unknown): string | null {
  const key = String(value || "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return null;
  const year = Number(key.slice(0, 4));
  const month = Number(key.slice(5, 7));
  const day = Number(key.slice(8, 10));
  const parsed = new Date(Date.UTC(year, month - 1, day, 12));
  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) {
    return null;
  }
  return key;
}

export function amountToCents(value: unknown): number {
  return Math.max(0, Math.round(cleanNumber(value) * 100));
}

export function annualizeRenewalCents(cents: number, interval?: number, intervalUnit?: string): number {
  const safeCents = Math.max(0, Math.round(Number(cents) || 0));
  if (safeCents <= 0) return 0;
  const safeInterval = Math.max(1, normalizeRenewalIntervalAmount(Number(interval) || 1, intervalUnit));
  const normalizedUnit = normalizeRenewalIntervalUnit(intervalUnit);
  if (normalizedUnit === "one-time") return safeCents;
  if (normalizedUnit === "days") return Math.round((safeCents * 365) / safeInterval);
  if (normalizedUnit === "weeks") return Math.round((safeCents * 52) / safeInterval);
  if (normalizedUnit === "years") return Math.round(safeCents / safeInterval);
  return Math.round((safeCents * 12) / safeInterval);
}

function normalizedRenewalKey(value: unknown) {
  return normalizeMerchantName(String(value || "")).replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
}

function renewalMerchantKeys(renewal: Partial<RenewalSavingsInput>) {
  return [
    renewal.name,
    renewal.stackParentMerchant,
    renewal.stackParentName,
  ].map(normalizedRenewalKey).filter(Boolean);
}

function signalKeys(signal: Partial<AuditSavingsPriceHikeSignal>) {
  return [signal.canonicalMerchantKey, signal.providerName].map(normalizedRenewalKey).filter(Boolean);
}

function tokenBoundaryContains(container: string, candidate: string) {
  if (!container || !candidate || container === candidate) return false;
  return `_${container}_`.includes(`_${candidate}_`);
}

function keyMatchStrength(left: string, right: string) {
  if (!left || !right) return 0;
  if (left === right) return 2;
  return tokenBoundaryContains(left, right) || tokenBoundaryContains(right, left) ? 1 : 0;
}

function renewalMatchStrength(signalIdentityKeys: string[], renewalIdentityKeys: string[]) {
  let best = 0;
  for (const signalKey of signalIdentityKeys) {
    for (const renewalKey of renewalIdentityKeys) {
      const strength = keyMatchStrength(signalKey, renewalKey);
      if (strength === 2) return strength;
      if (strength > best) best = strength;
    }
  }
  return best;
}

function opportunityRenewalId(renewal: Partial<RenewalSavingsInput>, fallback: string) {
  return getStableRenewalSavingsId(renewal) || String(renewal.originalIndex ?? fallback);
}

function cadenceLabel(renewal: Partial<RenewalSavingsInput>) {
  const interval = Math.max(1, Number(renewal.interval) || 1);
  const unit = String(renewal.intervalUnit || "months").toLowerCase();
  if (unit.startsWith("year") || unit === "annual") return interval === 1 ? "yearly" : `every ${interval} years`;
  if (unit.startsWith("week")) return interval === 1 ? "weekly" : `every ${interval} weeks`;
  if (unit.startsWith("day")) return interval === 1 ? "daily" : `every ${interval} days`;
  return interval === 1 ? "monthly" : `every ${interval} months`;
}

function isActiveSubscription(renewal: Partial<RenewalSavingsInput>) {
  if (!renewal || renewal.isCardAF || renewal.isAnnualFee) return false;
  if (renewal.isCancelled || renewal.status === "cancelled" || renewal.archivedAt || renewal.isExpired) return false;
  if (normalizeRenewalIntervalUnit(renewal.intervalUnit) === "one-time") return false;
  return amountToCents(renewal.amount) > 0;
}

function median(values: number[]) {
  if (!values.length) return 0;
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[middle] || 0;
  return Math.round(((sorted[middle - 1] || 0) + (sorted[middle] || 0)) / 2);
}

function readPriceHistory(renewal: RenewalSavingsInput) {
  const raw = Array.isArray(renewal.priceHistory)
    ? renewal.priceHistory
    : Array.isArray(renewal.amountHistory)
      ? renewal.amountHistory
      : [];
  return raw
    .map((point, index) => ({
      amountCents: amountToCents(point?.amount),
      date: calendarDateKey(point?.date || point?.effectiveAt),
      source: String(point?.source || ""),
      index,
    }))
    .filter((point): point is typeof point & { date: string } => point.amountCents > 0 && Boolean(point.date))
    .sort((left, right) => left.date.localeCompare(right.date) || left.index - right.index);
}

function buildOpportunityFromAmounts({
  renewal,
  beforeCycleCents,
  afterCycleCents,
  source,
  signal,
  detectedAt,
  confidence,
  fallbackId,
}: {
  renewal: RenewalSavingsInput;
  beforeCycleCents: number;
  afterCycleCents: number;
  source: RenewalSavingsOpportunitySource;
  signal?: AuditSavingsPriceHikeSignal;
  detectedAt?: string | null;
  confidence?: string | null;
  fallbackId: string;
}): RenewalSavingsOpportunity | null {
  if (beforeCycleCents <= 0 || afterCycleCents <= beforeCycleCents) return null;
  const beforeCents = annualizeRenewalCents(beforeCycleCents, renewal.interval, renewal.intervalUnit);
  const afterCents = annualizeRenewalCents(afterCycleCents, renewal.interval, renewal.intervalUnit);
  const annualDeltaCents = Math.max(0, afterCents - beforeCents);
  if (annualDeltaCents <= 0) return null;
  const renewalId = opportunityRenewalId(renewal, fallbackId);
  const evidenceDate = calendarDateKey(signal?.detectedAt || detectedAt);
  const evidenceConfidence = String(signal?.confidence || confidence || "").trim().toLowerCase();
  return {
    id: signal?.id ? `signal:${signal.id}` : `local:${renewalId}`,
    kind: "price_hike",
    source,
    renewalId,
    ...(renewal.originalIndex != null ? { renewalIndex: renewal.originalIndex } : {}),
    name: String(signal?.providerName || renewal.name || "Subscription"),
    cadence: cadenceLabel(renewal),
    beforeCents,
    afterCents,
    annualDeltaCents,
    currentCycleCents: afterCycleCents,
    previousCycleCents: beforeCycleCents,
    ...(evidenceDate ? { detectedAt: evidenceDate } : {}),
    ...(beforeCycleCents > 0 ? { pctIncrease: (afterCycleCents - beforeCycleCents) / beforeCycleCents } : {}),
    ...(evidenceConfidence ? { confidence: evidenceConfidence } : {}),
    actionable: renewal.originalIndex != null,
  };
}

function detectLocalPriceHike(renewal: RenewalSavingsInput, thresholdPct: number) {
  const currentCycleCents = amountToCents(renewal.currentAmount ?? renewal.amount);
  const history = readPriceHistory(renewal);
  const latest = history.at(-1);
  const prior = latest ? history.slice(0, -1) : [];
  if (latest?.source === "intro_step_up") return null;

  const explicitPreviousCents = amountToCents(renewal.previousMedianAmount ?? renewal.previousAmount);
  const previousCycleCents = explicitPreviousCents > 0
    ? explicitPreviousCents
    : median(prior.map((point) => point.amountCents));
  if (previousCycleCents <= 0 || currentCycleCents <= previousCycleCents) return null;
  const pctIncrease = (currentCycleCents - previousCycleCents) / previousCycleCents;
  if (pctIncrease <= thresholdPct) return null;

  const latestMatchesCurrent = Boolean(latest && Math.abs(latest.amountCents - currentCycleCents) <= 1);
  const baselineMedian = median(prior.map((point) => point.amountCents));
  const baselineStable = baselineMedian > 0 && prior.every(
    (point) => Math.abs(point.amountCents - baselineMedian) / baselineMedian <= 0.05
  );
  const confidence = latestMatchesCurrent && baselineStable
    ? prior.length >= 3
      ? "high"
      : prior.length >= 2
        ? "medium"
        : "low"
    : "low";

  return buildOpportunityFromAmounts({
    renewal,
    beforeCycleCents: previousCycleCents,
    afterCycleCents: currentCycleCents,
    source: "local",
    detectedAt: latestMatchesCurrent && latest?.date ? latest.date : null,
    confidence,
    fallbackId: String(renewal.originalIndex ?? renewal.name ?? "renewal"),
  });
}

function evidenceScore(opportunity: RenewalSavingsOpportunity) {
  const confidence = String(opportunity.confidence || "").toLowerCase();
  const confidenceScore = confidence === "high" ? 30 : confidence === "medium" ? 20 : confidence === "low" ? 10 : 0;
  return (opportunity.detectedAt ? 100 : 0) + confidenceScore + (opportunity.source === "worker" ? 1 : 0);
}

function upsertPriceOpportunity(
  opportunitiesByRenewal: Map<string, RenewalSavingsOpportunity>,
  opportunity: RenewalSavingsOpportunity | null
) {
  if (!opportunity?.renewalId) return;
  const existing = opportunitiesByRenewal.get(opportunity.renewalId);
  if (
    !existing ||
    evidenceScore(opportunity) > evidenceScore(existing) ||
    (evidenceScore(opportunity) === evidenceScore(existing) && opportunity.annualDeltaCents > existing.annualDeltaCents)
  ) {
    opportunitiesByRenewal.set(opportunity.renewalId, opportunity);
  }
}

function findMatchingRenewal(signal: AuditSavingsPriceHikeSignal, renewals: RenewalSavingsInput[]) {
  const keys = signalKeys(signal);
  if (!keys.length) return null;

  const matches = renewals
    .map((renewal) => ({
      renewal,
      strength: renewalMatchStrength(keys, renewalMerchantKeys(renewal)),
    }))
    .filter((match) => match.strength > 0);
  if (!matches.length) return null;

  const bestStrength = Math.max(...matches.map((match) => match.strength));
  const bestMatches = matches.filter((match) => match.strength === bestStrength);
  return bestMatches.length === 1 ? bestMatches[0]?.renewal || null : null;
}

export function detectRenewalSavingsOpportunities(input: DetectRenewalSavingsInput = {}): RenewalSavingsOpportunity[] {
  const thresholdPct = Number.isFinite(input.thresholdPct) ? Math.max(0, Number(input.thresholdPct)) : DEFAULT_PRICE_HIKE_THRESHOLD;
  const renewals = (Array.isArray(input.renewals) ? input.renewals : []).filter(isActiveSubscription);
  const opportunities: RenewalSavingsOpportunity[] = [];
  const opportunitiesByRenewal = new Map<string, RenewalSavingsOpportunity>();

  for (const renewal of renewals) {
    upsertPriceOpportunity(opportunitiesByRenewal, detectLocalPriceHike(renewal, thresholdPct));
  }

  for (const signal of Array.isArray(input.priceHikes) ? input.priceHikes : []) {
    const matchedRenewal = findMatchingRenewal(signal, renewals);
    if (!matchedRenewal) continue;
    const opportunity = buildOpportunityFromAmounts({
      renewal: matchedRenewal,
      beforeCycleCents: amountToCents(signal.previousMedianAmount),
      afterCycleCents: amountToCents(signal.currentAmount ?? matchedRenewal.amount),
      source: "worker",
      signal,
      fallbackId: String(signal.id || signal.providerName || "signal"),
    });
    upsertPriceOpportunity(opportunitiesByRenewal, opportunity);
  }

  opportunities.push(...opportunitiesByRenewal.values());

  for (const signal of Array.isArray(input.bundleOpportunities) ? input.bundleOpportunities : []) {
    const monthlySavingsCents = amountToCents(signal.savingsMonthlyAmount);
    const currentMonthlyCents = amountToCents(signal.currentMonthlyAmount);
    const bundleMonthlyCents = amountToCents(signal.bundleMonthlyAmount);
    const annualDeltaCents = monthlySavingsCents > 0
      ? monthlySavingsCents * 12
      : Math.max(0, currentMonthlyCents - bundleMonthlyCents) * 12;
    if (annualDeltaCents <= 0) continue;
    opportunities.push({
      id: `bundle:${String(signal.id || signal.bundleName || signal.providerName || opportunities.length)}`,
      kind: "bundle",
      source: "worker",
      name: String(signal.bundleName || signal.providerName || "Bundle Opportunity"),
      cadence: "monthly",
      beforeCents: currentMonthlyCents * 12,
      afterCents: bundleMonthlyCents > 0 ? bundleMonthlyCents * 12 : Math.max(0, currentMonthlyCents * 12 - annualDeltaCents),
      annualDeltaCents,
      currentCycleCents: currentMonthlyCents,
      previousCycleCents: bundleMonthlyCents,
      ...(calendarDateKey(signal.detectedAt) ? { detectedAt: calendarDateKey(signal.detectedAt) as string } : {}),
      ...(signal.confidence ? { confidence: String(signal.confidence).toLowerCase() } : {}),
      ...(Number(signal.serviceCount) > 0 ? { serviceCount: Number(signal.serviceCount) } : {}),
      actionable: false,
    });
  }

  return opportunities.sort((left, right) => right.annualDeltaCents - left.annualDeltaCents || left.name.localeCompare(right.name));
}

export function sumConfirmedAnnualSavingsCents(outcomes: Array<{ beforeCents?: number; afterCents?: number; endedAt?: number | string | null }> = []): number {
  return sumProjectedAnnualSubscriptionSavingsCents(outcomes);
}
