import type { Renewal } from "../../types/index.js";
import type { TransactionRecord } from "../tabs/transactionFeed/types";
import type { ValueProofLineItem } from "./model";

import { normalizeMerchantName } from "../../../shared/merchantIdentity.js";
import { detectRecurringCharges } from "../../../shared/recurringDetection/index.js";
import { getRenewalTombstoneKeys } from "../renewalTombstones.js";
import { isNonRewardPaymentLikeText } from "../tabs/transactionFeed/helpers";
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

export interface EvaluateRenewalTombstonesInput {
  deletedRenewalKeys?: Iterable<string> | string[] | null | undefined;
  transactions?: TransactionRecord[] | null | undefined;
  trackedRenewals?: Renewal[] | null | undefined;
  explicitSavingsOutcomes?: { renewalId?: string | null }[] | null | undefined;
}

interface RecurringCandidateLike {
  merchantKey?: string;
  displayName?: string;
  cycleAmountCents?: number;
  evidenceLevel?: string;
}

interface TombstoneGroup {
  label: string;
  labelSource: string;
  merchantTexts: Set<string>;
  amounts: Set<number>;
  rawKeys: string[];
}

const RECURRENCE_EVIDENCE_LEVELS = new Set(["confirmed_recurring", "probable_variable"]);

export const RENEWAL_REMOVED_REASONS = {
  paymentLike: "Loan, card, or transfer-style payment — not a countable service",
  stillTracked: "Still tracked as an active renewal — nothing avoided yet",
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

function cycleAmountToleranceCents(amountCents: number) {
  return Math.max(200, Math.round(amountCents * 0.15));
}

function isCancelledRenewal(renewal: Renewal) {
  return renewal.isCancelled === true || renewal.status === "cancelled" || Boolean(renewal.cancelledAt);
}

function byAmountThenLabel(left: RenewalSavingsEntry, right: RenewalSavingsEntry) {
  return right.amountCents - left.amountCents || left.label.localeCompare(right.label, undefined, { sensitivity: "base" });
}

export function evaluateRenewalTombstones(input: EvaluateRenewalTombstonesInput = {}): RenewalTombstoneEvaluation {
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
  for (const renewal of input.trackedRenewals || []) {
    for (const key of getRenewalTombstoneKeys(renewal)) trackedByKey.set(key, renewal);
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

    const paymentLike =
      [...group.merchantTexts].some((text) => isNonRewardPaymentLikeText(text)) ||
      merchantCandidates.some((candidate) => isNonRewardPaymentLikeText(candidate.displayName));
    if (paymentLike) {
      removed.push({ ...base, amountCents: largestCycleCents, reason: RENEWAL_REMOVED_REASONS.paymentLike });
      continue;
    }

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

    const evidencedAmount = amounts.find((amount) =>
      merchantCandidates.some(
        (candidate) => Math.abs(Math.round(Number(candidate.cycleAmountCents) || 0) - amount) <= cycleAmountToleranceCents(amount)
      )
    );
    if (evidencedAmount != null) {
      counted.push({ ...base, amountCents: evidencedAmount });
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
    detail: `${compactCurrency(entry.amountCents)} avoided renewal charge · one cycle counted`,
    source: "Renewal tombstone",
    estimated: true,
    merchantKey: entry.merchantKey,
  }));
  const removed: ValueProofLineItem[] = evaluation.removed.map((entry) => ({
    id: `renewal:removed:${entry.merchantKey}`,
    component: "renewal_savings",
    kind: "found",
    cents: entry.amountCents,
    label: entry.label,
    detail: `Not counted · ${entry.reason || "No recurrence evidence"}`,
    source: "Renewal tombstone",
    estimated: true,
    merchantKey: entry.merchantKey,
  }));
  return { counted, removed };
}
