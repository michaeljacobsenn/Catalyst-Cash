import { normalizeMerchantName } from "../../../../shared/merchantIdentity.js";
import { cleanPaymentMethodLabel } from "../../components/PaymentMethodMeta.js";
import type { SignalSeverity } from "../../components/SignalCard.js";
import { formatInterval } from "../../constants.js";
import { formatIsoDateMmDdYyyy } from "../../dateDisplay.js";
import type { buildBillRewardRecommendation } from "../../rewardsBillsIntelligence.js";

import type { GroupedRenewalItem, SortMode } from "./model";

export const RENEWAL_SORT_OPTIONS: Array<{ mode: SortMode; label: string }> = [
  { mode: "date", label: "Next Due" },
  { mode: "type", label: "Type" },
  { mode: "amount", label: "Amount" },
  { mode: "name", label: "A-Z" },
];

export interface MissedRewardDetail {
  id?: string | null;
  date?: string | null;
  merchantName?: string | null;
  optimalCard?: string | null;
  delta?: number | null;
  reasoning?: string | null;
}

export interface AuditSavingsSignal {
  id?: string;
  providerName?: string;
  canonicalMerchantKey?: string;
  confidence?: "high" | "medium" | "low" | string;
  detectedAt?: string;
  currentAmount?: number;
  previousMedianAmount?: number;
  pctIncrease?: number;
  conversionDate?: string;
  trialAmount?: number;
  paidAmount?: number;
  daysSinceConversion?: number;
  lookbackDays?: number;
  lastActivityDate?: string | null;
  lastChargeDate?: string | null;
  nextActiveRenewalDate?: string;
  originalRenewalDate?: string;
  bundleName?: string;
  serviceCount?: number;
  currentMonthlyAmount?: number;
  bundleMonthlyAmount?: number;
  savingsMonthlyAmount?: number;
}

interface AuditSavingsSectionLike {
  signals?: {
    priceHikes?: AuditSavingsSignal[];
    zombieCandidates?: AuditSavingsSignal[];
    trialConversions?: AuditSavingsSignal[];
    skippedRenewals?: AuditSavingsSignal[];
    bundleOpportunities?: AuditSavingsSignal[];
  };
}

interface AuditSavingsAuditLike {
  parsed?: {
    structured?: {
      auditSavingsSection?: AuditSavingsSectionLike;
      audit_savings_section?: AuditSavingsSectionLike;
    };
    auditSavingsSection?: AuditSavingsSectionLike;
    compactState?: {
      auditSavingsSection?: AuditSavingsSectionLike;
    };
  };
  auditSavingsSection?: AuditSavingsSectionLike;
}

export interface RowSignal {
  id: string;
  kind: "priceHike" | "zombie" | "trialConversion" | "skipped";
  severity: SignalSeverity;
  title: string;
  description: string;
  detectedAt?: string;
}

export function getRenewalSortLabel(sortBy: SortMode): string {
  return RENEWAL_SORT_OPTIONS.find((option) => option.mode === sortBy)?.label || "Next Due";
}

export function getNextRenewalSortMode(sortBy: SortMode): SortMode {
  const currentIndex = RENEWAL_SORT_OPTIONS.findIndex((option) => option.mode === sortBy);
  return RENEWAL_SORT_OPTIONS[(currentIndex + 1) % RENEWAL_SORT_OPTIONS.length]?.mode || "date";
}

export function formatRenewalDueDate(dateValue?: string) {
  if (!dateValue) return "";
  const parsed = new Date(dateValue);
  if (Number.isNaN(parsed.getTime())) return dateValue;
  return formatIsoDateMmDdYyyy(dateValue, dateValue);
}

export function formatShortRenewalDate(dateValue?: string) {
  if (!dateValue) return "";
  const parsed = new Date(`${dateValue}T12:00:00`);
  if (Number.isNaN(parsed.getTime())) return dateValue;
  return parsed.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

export function formatLongRenewalDate(dateValue?: string) {
  if (!dateValue) return "";
  const parsed = new Date(`${dateValue}T12:00:00`);
  if (Number.isNaN(parsed.getTime())) return formatRenewalDueDate(dateValue);
  return parsed.toLocaleDateString("en-US", { month: "long", day: "numeric" });
}

export function getCompactRenewalCadence(item: GroupedRenewalItem) {
  return item.cadence || formatInterval(item.interval, item.intervalUnit);
}

export function cleanRenewalPaymentLabel(label?: string | null) {
  return cleanPaymentMethodLabel(label);
}

export function getVisibleStackName(merchantName?: string | null, stackName?: string | null) {
  const display = String(stackName || "").trim();
  if (!display) return null;
  const merchantKey = normalizeMerchantName(String(merchantName || ""), { merchantName: String(merchantName || "") });
  const stackKey = normalizeMerchantName(display, { merchantName: display });
  return merchantKey && stackKey && merchantKey === stackKey ? null : display;
}

export function getStackChildrenSummary(children: GroupedRenewalItem[] = []) {
  const names = children
    .map((child) => String(child.name || "").trim())
    .filter(Boolean)
    .slice(0, 3);
  if (names.length === 0) return "No active subscriptions";
  const suffix = children.length > names.length ? ` +${children.length - names.length} more` : "";
  return `${names.join(", ")}${suffix}`;
}

export function getStackScheduleSummary(children: GroupedRenewalItem[] = []) {
  const upcoming = children
    .filter((child) => child.nextDue)
    .map((child) => ({ child, time: new Date(String(child.nextDue)).getTime() }))
    .filter((entry) => Number.isFinite(entry.time))
    .sort((left, right) => left.time - right.time)[0];
  if (!upcoming) return getStackChildrenSummary(children);
  return `Next: ${upcoming.child.name} · ${formatShortRenewalDate(String(upcoming.child.nextDue))}`;
}

export function getRenewalRecommendationReasoning(
  recommendation: ReturnType<typeof buildBillRewardRecommendation> | null
) {
  if (!recommendation?.bestCard) return "";
  if (recommendation.action === "keep") return "";
  if (recommendation.action === "move" && Number(recommendation.valueEstimate || 0) <= 0 && Number(recommendation.projectedValueEstimate || 0) <= 0) return "";
  return recommendation.detail || "";
}

export function reasoningMentionsCard(reasoning: string, cardName?: string | null) {
  const normalizedReasoning = reasoning.toLowerCase();
  const normalizedCardName = String(cardName || "").trim().toLowerCase();
  if (!normalizedReasoning || !normalizedCardName) return false;
  if (normalizedReasoning.includes(normalizedCardName)) return true;
  return normalizedCardName
    .split(/\s+/)
    .filter((word) => word.length >= 4)
    .some((word) => normalizedReasoning.includes(word));
}

export function getRecommendationTone(recommendation: ReturnType<typeof buildBillRewardRecommendation> | null): "success" | "neutral" {
  return recommendation?.action === "move" || recommendation?.action === "choose" ? "success" : "neutral";
}

export function getVisibleRenewalRecommendation({
  recommendation,
  showBestCards,
}: {
  recommendation: ReturnType<typeof buildBillRewardRecommendation> | null;
  showBestCards: boolean;
}) {
  if (!showBestCards) return null;
  const reasoning = getRenewalRecommendationReasoning(recommendation);
  if (!reasoning) return null;
  const bestCardName = recommendation?.bestCard?.name || "";
  const bestCardCallout = bestCardName && !reasoningMentionsCard(reasoning, bestCardName)
    ? `Best card: ${bestCardName}`
    : "";
  return {
    reasoning,
    tone: getRecommendationTone(recommendation),
    bestCardCallout,
  };
}

export function getRenewalExpansionKey(item: Pick<GroupedRenewalItem, "name" | "nextDue" | "amount">) {
  return `${item.name || "item"}-${item.nextDue || ""}-${item.amount || 0}`;
}

export function daysUntil(dateValue?: string | null) {
  if (!dateValue) return null;
  const due = new Date(dateValue);
  if (Number.isNaN(due.getTime())) return null;
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const dueStart = new Date(due.getFullYear(), due.getMonth(), due.getDate()).getTime();
  return Math.round((dueStart - start) / 86400000);
}

export function getAuditSavingsSection(currentAudit: unknown): AuditSavingsSectionLike | null {
  const audit = currentAudit as AuditSavingsAuditLike | null | undefined;
  const candidates = [
    audit?.parsed?.structured?.auditSavingsSection,
    audit?.parsed?.structured?.audit_savings_section,
    audit?.parsed?.auditSavingsSection,
    audit?.parsed?.compactState?.auditSavingsSection,
    audit?.auditSavingsSection,
  ];
  return candidates.find((candidate) => candidate && typeof candidate === "object" && candidate.signals) || null;
}

export function normalizeSignalMerchantKey(value?: string | null) {
  return normalizeMerchantName(String(value || "")).replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
}

export function signalKey(signal: AuditSavingsSignal) {
  return normalizeSignalMerchantKey(signal.canonicalMerchantKey || signal.providerName || "");
}

export function itemSignalKeys(item: Pick<GroupedRenewalItem, "name" | "chargedTo" | "source" | "stackParentMerchant" | "stackParentName">) {
  return [
    item.name,
    item.chargedTo,
    item.source,
    item.stackParentMerchant,
    item.stackParentName,
  ]
    .map((value) => normalizeSignalMerchantKey(value))
    .filter(Boolean);
}

export function renewalRewardMerchantKeys(item: Pick<GroupedRenewalItem, "name" | "source" | "stackParentMerchant" | "stackParentName">) {
  return [
    item.name,
    item.source,
    item.stackParentMerchant,
    item.stackParentName,
  ]
    .map((value) => normalizeSignalMerchantKey(value))
    .filter(Boolean);
}

export function getMissedRewardMerchantKey(detail: MissedRewardDetail) {
  return normalizeSignalMerchantKey(detail?.merchantName || "");
}

export function signalRecencyValue(signal: AuditSavingsSignal) {
  return String(signal.detectedAt || signal.conversionDate || signal.lastChargeDate || signal.originalRenewalDate || "");
}

export function formatPercentIncrease(value?: number) {
  const number = Number(value);
  return Number.isFinite(number) ? `${Math.round(number * 1000) / 10}%` : "";
}

export function buildSkippedLabel(item: GroupedRenewalItem) {
  const resumeDate = item.nextActiveRenewalDate || item.nextDue;
  return resumeDate ? `Skipped. Resumes ${formatRenewalDueDate(resumeDate)}` : "Skipped renewal";
}
