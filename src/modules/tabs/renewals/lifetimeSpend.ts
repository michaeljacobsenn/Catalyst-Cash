import { normalizeMerchantName } from "../../../../shared/merchantIdentity.js";
import { localIsoDate } from "../../dateHelpers.js";
import type { Renewal } from "../../../types/index.js";
import {
  addRenewalInterval,
  getRenewalEffectiveAmount,
  getRenewalIntroEndDate,
  normalizeIsoDate,
  normalizeRenewalIntervalUnit,
} from "../../renewalSchedule.js";

export interface RenewalLedgerTransaction {
  amount?: number | string | null;
  date?: string | null;
  description?: string | null;
  name?: string | null;
  merchantName?: string | null;
  merchantKey?: string | null;
  linkedCardId?: string | null;
  linkedBankAccountId?: string | null;
  accountId?: string | null;
  isCredit?: boolean;
  pending?: boolean;
}

export interface RenewalLifetimeSpend {
  amountCents: number;
  sinceDate: string;
  method: "linked_ledger" | "schedule_estimate";
  transactionCount: number;
  cycleCount: number;
  estimated: boolean;
}

export interface RenewalPriceHistoryDisplayPoint {
  amountCents: number;
  effectiveAt: string;
  sourceLabel: string;
}

function amountToCents(value: unknown) {
  const amount = Number(value);
  return Number.isFinite(amount) ? Math.max(0, Math.round(amount * 100)) : 0;
}

function merchantKey(value: unknown) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  return normalizeMerchantName(raw, { merchantName: raw })
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");
}

function transactionMerchantKey(transaction: RenewalLedgerTransaction) {
  return merchantKey(
    transaction.merchantKey ||
      transaction.merchantName ||
      transaction.description ||
      transaction.name
  );
}

function isSameMerchant(left: string, right: string) {
  if (!left || !right) return false;
  return left === right || (Math.min(left.length, right.length) >= 5 && (left.includes(right) || right.includes(left)));
}

function matchesLinkedPaymentSource(renewal: Renewal, transaction: RenewalLedgerTransaction) {
  const renewalSourceId = String(renewal.chargedToId || renewal.linkedCardId || "").trim();
  if (!renewalSourceId) return true;
  const transactionSourceIds = [
    transaction.linkedCardId,
    transaction.linkedBankAccountId,
    transaction.accountId,
  ]
    .map((value) => String(value || "").trim())
    .filter(Boolean);
  return transactionSourceIds.length === 0 || transactionSourceIds.includes(renewalSourceId);
}

export function findLinkedRenewalTransactions(
  renewal: Renewal,
  transactions: RenewalLedgerTransaction[] = []
) {
  const targetMerchant = merchantKey(renewal.name);
  const startedAt = normalizeIsoDate(renewal.startedAt);
  return (Array.isArray(transactions) ? transactions : [])
    .filter((transaction) => {
      const date = normalizeIsoDate(String(transaction?.date || ""));
      if (!date || (startedAt && date < startedAt)) return false;
      if (transaction?.isCredit || transaction?.pending || amountToCents(transaction?.amount) <= 0) return false;
      if (!matchesLinkedPaymentSource(renewal, transaction)) return false;
      return isSameMerchant(targetMerchant, transactionMerchantKey(transaction));
    })
    .sort((left, right) => String(left.date || "").localeCompare(String(right.date || "")));
}

function normalizedHistory(renewal: Renewal) {
  return (Array.isArray(renewal.priceHistory) ? renewal.priceHistory : [])
    .map((point) => ({
      amountCents: amountToCents(point?.amount),
      effectiveAt: normalizeIsoDate(point?.effectiveAt) || "",
      source: point?.source || "manual",
    }))
    .filter((point) => point.effectiveAt)
    .sort((left, right) => left.effectiveAt.localeCompare(right.effectiveAt));
}

function amountForCycle(renewal: Renewal, date: string, history: ReturnType<typeof normalizedHistory>) {
  const historicalPoint = [...history].reverse().find((point) => point.effectiveAt <= date);
  return historicalPoint ? historicalPoint.amountCents : amountToCents(getRenewalEffectiveAmount(renewal, date));
}

export function calculateRenewalLifetimeSpend(
  renewal: Renewal,
  transactions: RenewalLedgerTransaction[] = [],
  referenceDate: string = localIsoDate()
): RenewalLifetimeSpend | null {
  const referenceKey = normalizeIsoDate(referenceDate);
  if (!referenceKey) return null;

  const linked = findLinkedRenewalTransactions(renewal, transactions).filter(
    (transaction) => String(transaction.date || "").slice(0, 10) <= referenceKey
  );
  if (linked.length > 0) {
    return {
      amountCents: linked.reduce((sum, transaction) => sum + amountToCents(transaction.amount), 0),
      sinceDate: normalizeIsoDate(renewal.startedAt) || String(linked[0]?.date || "").slice(0, 10),
      method: "linked_ledger",
      transactionCount: linked.length,
      cycleCount: 0,
      estimated: false,
    };
  }

  const startedAt = normalizeIsoDate(renewal.startedAt);
  if (!startedAt || startedAt > referenceKey) return null;

  const history = normalizedHistory(renewal);
  const oneTime = normalizeRenewalIntervalUnit(renewal.intervalUnit) === "one-time";
  let cursor = startedAt;
  let amountCents = 0;
  let cycleCount = 0;

  while (cursor <= referenceKey && cycleCount < 2400) {
    amountCents += amountForCycle(renewal, cursor, history);
    cycleCount += 1;
    if (oneTime) break;
    const next = addRenewalInterval(cursor, renewal.interval, renewal.intervalUnit);
    if (!next || next <= cursor) break;
    cursor = next;
  }

  return {
    amountCents,
    sinceDate: startedAt,
    method: "schedule_estimate",
    transactionCount: 0,
    cycleCount,
    estimated: true,
  };
}

function sourceLabel(source: string) {
  if (source === "intro_step_up") return "Promotional price ended";
  if (source === "detected") return "Detected price change";
  return "Price updated";
}

export function buildRenewalPriceHistoryDisplay(renewal: Renewal): RenewalPriceHistoryDisplayPoint[] {
  const points = normalizedHistory(renewal).map((point) => ({
    amountCents: point.amountCents,
    effectiveAt: point.effectiveAt,
    sourceLabel: sourceLabel(point.source),
  }));
  if (points.length > 0) return points;

  const introEnd = getRenewalIntroEndDate(renewal);
  const introStart = normalizeIsoDate(renewal.startedAt || renewal.nextDue);
  if (introEnd && introStart) {
    return [
      {
        amountCents: renewal.freeTrial ? 0 : amountToCents(renewal.introPrice),
        effectiveAt: introStart,
        sourceLabel: renewal.freeTrial ? "Free trial started" : "Promotional price started",
      },
      {
        amountCents: amountToCents(renewal.amount),
        effectiveAt: introEnd,
        sourceLabel: "Promotional price ended",
      },
    ];
  }
  return [];
}

export function formatRenewalLifetimeSpend(result: RenewalLifetimeSpend) {
  const amount = new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: result.amountCents % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(result.amountCents / 100);
  const since = new Intl.DateTimeFormat("en-US", { month: "short", year: "numeric", timeZone: "UTC" }).format(
    new Date(`${result.sinceDate}T12:00:00Z`)
  );
  return `${amount} since ${since}${result.estimated ? " (estimated)" : ""}`;
}
