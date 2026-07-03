import type { Renewal } from "../../types/index.js";
import type { TransactionRecord } from "../tabs/transactionFeed/types";
import type { ValueProofLineItem } from "./model";

import { normalizeMerchantName } from "../../../shared/merchantIdentity.js";
import { detectRecurringCharges } from "../../../shared/recurringDetection/index.js";
import { getRenewalTombstoneKeys } from "../renewalTombstones.js";
import {
  CREDIT_CARD_PAYMENT_ISSUER_PATTERN,
  VEHICLE_FINANCE_BRAND_PATTERN,
  isNonRewardPaymentLikeText,
  isPaymentTransferOrLoanCategory,
} from "../tabs/transactionFeed/helpers";
import { compactCurrency } from "./format";

export interface RenewalSavingsEntry {
  merchantKey: string;
  label: string;
  amountCents: number;
  reason?: string;
}

export interface RenewalTombstoneEvaluation {
  counted: RenewalSavingsEntry[];
  removed: RenewalSavingsEntry[];
}

export type DeletedRenewalIntent = "deleted" | "cancelled";

export interface EvaluateRenewalTombstonesInput {
  deletedRenewalKeys?: Iterable<string> | string[] | null | undefined;
  deletedRenewalIntents?: Map<string, string> | Record<string, string> | null | undefined;
  transactions?: TransactionRecord[] | null | undefined;
  trackedRenewals?: Renewal[] | null | undefined;
  explicitSavingsOutcomes?: { renewalId?: string | null }[] | null | undefined;
  referenceDate?: Date | string | number | null | undefined;
}

interface RecurringCandidateLike {
  merchantKey?: string;
  displayName?: string;
  cycleAmountCents?: number;
  evidenceLevel?: string;
  cadence?: string;
  lastSeenAt?: string;
  nextDue?: string;
  transactionIds?: string[];
  category?: string;
}

interface TombstoneGroup {
  label: string;
  labelSource: string;
  merchantTexts: Set<string>;
  amounts: Set<number>;
  rawKeys: string[];
}

const RECURRENCE_EVIDENCE_LEVELS = new Set(["confirmed_recurring", "probable_variable"]);
const DELETED_INTENT_EVIDENCE_LEVELS = new Set(["confirmed_recurring"]);
const DAY_MS = 24 * 60 * 60 * 1000;

export const RENEWAL_REMOVED_REASONS = {
  paymentLike: "Loan, card, or transfer-style payment — not a countable service",
  stillTracked: "Still tracked as an active renewal — nothing avoided yet",
  stillCharging: "Charges are still going through — nothing avoided yet",
  noRecurrence: "No repeat charges found for this item",
} as const;

export function parseRenewalTombstoneKey(rawKey: string) {
  const key = String(rawKey || "");
  const amount = Number(key.match(/(?:^|\|)amount:(\d+)/)?.[1] || 0);
  if (!Number.isFinite(amount) || amount <= 0) return null;
  const merchant = key.match(/(?:^|\|)merchant:([^|]+)/)?.[1] || "renewal";
  return {
    amountCents: amount,
    merchantKey: merchant,
    label: merchant
      .split(/\s+/)
      .filter(Boolean)
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join(" ") || "Renewal",
  };
}

function canonicalMerchantKey(merchantText: string) {
  return normalizeMerchantName(merchantText) || merchantText;
}

function merchantTokens(key: string) {
  return String(key || "").split(/\s+/).filter(Boolean);
}

function isTokenSubset(left: string, right: string) {
  const leftTokens = merchantTokens(left);
  const rightTokens = new Set(merchantTokens(right));
  return leftTokens.length > 0 && leftTokens.every((token) => rightTokens.has(token));
}

function merchantKeysMatch(left: string, right: string) {
  if (!left || !right) return false;
  if (left === right) return true;
  return isTokenSubset(left, right) || isTokenSubset(right, left);
}

function cycleAmountToleranceCents(amountCents: number) {
  return Math.max(200, Math.round(amountCents * 0.15));
}

function isCancelledRenewal(renewal: Renewal) {
  return renewal.isCancelled === true || renewal.status === "cancelled" || Boolean(renewal.cancelledAt);
}

function toDateKey(value: Date | string | number | null | undefined) {
  if (!value) return "";
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  return date.toISOString().slice(0, 10);
}

function parseDateKey(value: string | null | undefined) {
  const key = String(value || "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return null;
  const parsed = new Date(`${key}T12:00:00Z`);
  return Number.isFinite(parsed.getTime()) ? parsed : null;
}

function cadenceGapDays(candidate: RecurringCandidateLike) {
  const lastSeen = parseDateKey(candidate.lastSeenAt);
  const nextDue = parseDateKey(candidate.nextDue);
  if (lastSeen && nextDue && nextDue > lastSeen) {
    return Math.max(1, Math.round((nextDue.getTime() - lastSeen.getTime()) / DAY_MS));
  }
  const cadence = String(candidate.cadence || "").toLowerCase();
  if (cadence.includes("week") && cadence.includes("bi")) return 14;
  if (cadence.includes("week")) return 7;
  if (cadence.includes("quarter")) return 91;
  if (cadence.includes("annual") || cadence.includes("year")) return 365;
  return 30;
}

function hasStoppedCharging(candidate: RecurringCandidateLike, referenceDate: Date) {
  const nextDue = parseDateKey(candidate.nextDue);
  if (!nextDue) return false;
  const graceDays = Math.min(45, Math.max(7, Math.round(cadenceGapDays(candidate) * 0.4)));
  const cutoff = new Date(nextDue.getTime());
  cutoff.setUTCDate(cutoff.getUTCDate() + graceDays);
  return referenceDate.getTime() > cutoff.getTime();
}

function normalizeIntent(value: string | null | undefined): DeletedRenewalIntent | "" {
  const intent = String(value || "").trim().toLowerCase();
  return intent === "deleted" || intent === "cancelled" ? intent : "";
}

function getIntentForKey(
  intents: EvaluateRenewalTombstonesInput["deletedRenewalIntents"],
  key: string
): DeletedRenewalIntent | "" {
  if (!intents) return "";
  if (intents instanceof Map) return normalizeIntent(intents.get(key));
  if (typeof intents === "object") return normalizeIntent(intents[key]);
  return "";
}

function groupIntent(
  intents: EvaluateRenewalTombstonesInput["deletedRenewalIntents"],
  group: TombstoneGroup
): DeletedRenewalIntent | "" {
  const values = group.rawKeys.map((key) => getIntentForKey(intents, key)).filter(Boolean);
  if (values.includes("cancelled")) return "cancelled";
  if (values.includes("deleted")) return "deleted";
  return "";
}

function candidateAmountMatches(candidate: RecurringCandidateLike, amountCents: number) {
  return Math.abs(Math.round(Number(candidate.cycleAmountCents) || 0) - amountCents) <= cycleAmountToleranceCents(amountCents);
}

function candidateEvidenceAllowed(candidate: RecurringCandidateLike, intent: DeletedRenewalIntent | "") {
  const evidence = String(candidate.evidenceLevel || "");
  if (intent === "deleted") return DELETED_INTENT_EVIDENCE_LEVELS.has(evidence);
  return RECURRENCE_EVIDENCE_LEVELS.has(evidence);
}

function transactionDescriptor(transaction: TransactionRecord | null | undefined) {
  return `${transaction?.description || ""} ${transaction?.name || ""} ${transaction?.merchantName || ""}`.trim();
}

function transactionsForCandidate(candidate: RecurringCandidateLike, transactions: TransactionRecord[]) {
  const ids = new Set((candidate.transactionIds || []).map((id) => String(id || "").trim()).filter(Boolean));
  if (ids.size > 0) return transactions.filter((transaction) => ids.has(String(transaction.id || "").trim()));
  return transactions.filter((transaction) => canonicalMerchantKey(transactionDescriptor(transaction)) === candidate.merchantKey);
}

function candidateHasPaymentLikeEvidence(candidate: RecurringCandidateLike, transactions: TransactionRecord[]) {
  const evidenceTransactions = transactionsForCandidate(candidate, transactions);
  return evidenceTransactions.some((transaction) => {
    const descriptor = transactionDescriptor(transaction);
    const hasPaymentBrand =
      VEHICLE_FINANCE_BRAND_PATTERN.test(descriptor) ||
      CREDIT_CARD_PAYMENT_ISSUER_PATTERN.test(descriptor);
    return hasPaymentBrand && isPaymentTransferOrLoanCategory(transaction.category, transaction.subcategory, descriptor);
  });
}

function byAmountThenLabel(left: RenewalSavingsEntry, right: RenewalSavingsEntry) {
  return right.amountCents - left.amountCents || left.label.localeCompare(right.label, undefined, { sensitivity: "base" });
}

export function evaluateRenewalTombstones(input: EvaluateRenewalTombstonesInput = {}): RenewalTombstoneEvaluation {
  const referenceDate = parseDateKey(toDateKey(input.referenceDate)) || new Date();
  referenceDate.setUTCHours(12, 0, 0, 0);
  const groups = new Map<string, TombstoneGroup>();
  for (const rawKey of input.deletedRenewalKeys || []) {
    const parsed = parseRenewalTombstoneKey(String(rawKey));
    if (!parsed) continue;
    const canonical = canonicalMerchantKey(parsed.merchantKey);
    const group = groups.get(canonical) || {
      label: parsed.label,
      labelSource: parsed.merchantKey,
      merchantTexts: new Set<string>(),
      amounts: new Set<number>(),
      rawKeys: [],
    };
    // Prefer the shortest descriptor variant as the display label; billing
    // descriptors only ever add junk tokens ("Siriusxm Radio Inc" vs "Sirius Xm").
    if (parsed.merchantKey.length < group.labelSource.length) {
      group.label = parsed.label;
      group.labelSource = parsed.merchantKey;
    }
    group.merchantTexts.add(parsed.merchantKey);
    group.amounts.add(parsed.amountCents);
    group.rawKeys.push(String(rawKey));
    groups.set(canonical, group);
  }
  if (groups.size === 0) return { counted: [], removed: [] };

  const candidatesByMerchant = new Map<string, RecurringCandidateLike[]>();
  for (const candidate of detectRecurringCharges(input.transactions || []) as RecurringCandidateLike[]) {
    if (!RECURRENCE_EVIDENCE_LEVELS.has(String(candidate.evidenceLevel))) continue;
    const key = String(candidate.merchantKey || "");
    if (!key) continue;
    const list = candidatesByMerchant.get(key) || [];
    list.push(candidate);
    candidatesByMerchant.set(key, list);
  }

  const trackedByKey = new Map<string, Renewal>();
  const activeTrackedMerchantKeys: string[] = [];
  for (const renewal of input.trackedRenewals || []) {
    for (const key of getRenewalTombstoneKeys(renewal)) trackedByKey.set(key, renewal);
    if (!isCancelledRenewal(renewal)) {
      const key = canonicalMerchantKey(String(renewal.name || ""));
      if (key) activeTrackedMerchantKeys.push(key);
    }
  }
  const outcomeRenewalIds = new Set(
    (input.explicitSavingsOutcomes || [])
      .map((outcome) => String(outcome?.renewalId || "").trim())
      .filter(Boolean)
  );

  const counted: RenewalSavingsEntry[] = [];
  const removed: RenewalSavingsEntry[] = [];
  for (const [merchantKey, group] of groups.entries()) {
    const amounts = [...group.amounts].sort((left, right) => left - right);
    const smallestCycleCents = amounts[0] ?? 0;
    const largestCycleCents = amounts[amounts.length - 1] ?? 0;
    const base = { merchantKey, label: group.label };
    const merchantCandidates = candidatesByMerchant.get(merchantKey) || [];

    const tracked = group.rawKeys.map((key) => trackedByKey.get(key)).find(Boolean);
    if (tracked) {
      if (!isCancelledRenewal(tracked)) {
        removed.push({ ...base, amountCents: largestCycleCents, reason: RENEWAL_REMOVED_REASONS.stillTracked });
        continue;
      }
      // Confirmed cancellations record an explicit savings outcome; counting
      // the tombstone too would double-count the same cancellation.
      if (tracked.id && outcomeRenewalIds.has(String(tracked.id).trim())) continue;
      const trackedCycleCents = Math.round(Math.abs(Number(tracked.amount) || 0) * 100);
      counted.push({ ...base, amountCents: trackedCycleCents > 0 ? trackedCycleCents : smallestCycleCents });
      continue;
    }

    if (activeTrackedMerchantKeys.some((trackedKey) => merchantKeysMatch(merchantKey, trackedKey))) {
      removed.push({ ...base, amountCents: largestCycleCents, reason: RENEWAL_REMOVED_REASONS.stillTracked });
      continue;
    }

    const paymentLike =
      [...group.merchantTexts].some((text) => isNonRewardPaymentLikeText(text)) ||
      merchantCandidates.some((candidate) => isNonRewardPaymentLikeText(candidate.displayName)) ||
      merchantCandidates.some((candidate) => candidateHasPaymentLikeEvidence(candidate, input.transactions || []));
    if (paymentLike) {
      removed.push({ ...base, amountCents: largestCycleCents, reason: RENEWAL_REMOVED_REASONS.paymentLike });
      continue;
    }

    const intent = groupIntent(input.deletedRenewalIntents, group);
    const evidenced = amounts
      .flatMap((amount) =>
        merchantCandidates
          .filter((candidate) => candidateAmountMatches(candidate, amount) && candidateEvidenceAllowed(candidate, intent))
          .map((candidate) => ({ amount, candidate }))
      )
      .sort((left, right) => left.amount - right.amount)[0];

    if (evidenced) {
      // Accepted limitation: a housekeeping delete can later look like one
      // avoided cycle if the merchant genuinely stops charging; without
      // durable intent telemetry, cessation is the best available proxy.
      if (hasStoppedCharging(evidenced.candidate, referenceDate)) {
        counted.push({ ...base, amountCents: evidenced.amount });
      } else {
        removed.push({ ...base, amountCents: evidenced.amount, reason: RENEWAL_REMOVED_REASONS.stillCharging });
      }
      continue;
    }

    removed.push({ ...base, amountCents: largestCycleCents, reason: RENEWAL_REMOVED_REASONS.noRecurrence });
  }

  return { counted: counted.sort(byAmountThenLabel), removed: removed.sort(byAmountThenLabel) };
}

export function buildRenewalSavingsLineItems(evaluation: RenewalTombstoneEvaluation) {
  const counted: ValueProofLineItem[] = evaluation.counted.map((entry) => ({
    id: `renewal:${entry.merchantKey}:${entry.amountCents}`,
    component: "renewal_savings",
    kind: "found",
    cents: entry.amountCents,
    label: entry.label,
    detail: `Billing stopped — one estimated ${compactCurrency(entry.amountCents)} charge avoided`,
    source: "Cancelled renewals",
    estimated: true,
    merchantKey: entry.merchantKey,
  }));
  const removed: ValueProofLineItem[] = evaluation.removed.map((entry) => ({
    id: `renewal:removed:${entry.merchantKey}`,
    component: "renewal_savings",
    kind: "found",
    cents: entry.amountCents,
    label: entry.label,
    detail: entry.reason || "No recurrence evidence",
    source: "Cancelled renewals",
    estimated: true,
    merchantKey: entry.merchantKey,
  }));
  return { counted, removed };
}
