import { normalizeMerchantName } from "../../../shared/merchantIdentity.js";

import type {
  FutureMatchingBasis,
  FutureMatchingPeriod,
  FutureMatchingRule,
  PriceReviewDismissalRef,
  RenewalLedgerCadencePolicy,
  RenewalLedgerLinkRecord,
  RenewalLedgerLinkStoreV1,
  RenewalLedgerTransaction,
  TransactionDecisionRef,
} from "./types.js";
import {
  RENEWAL_LEDGER_LINK_SCHEMA_VERSION,
  RENEWAL_LEDGER_MATCHER_VERSION,
} from "./types.js";

export const MAX_TRANSACTION_DECISIONS_PER_LIST = 800;
export const MAX_PRICE_REVIEW_DISMISSALS_PER_LIST = 800;

function text(value: unknown) {
  return String(value || "").trim();
}

function uniqueTexts(value: unknown, cap = 40) {
  return [...new Set((Array.isArray(value) ? value : []).map(text).filter(Boolean))].slice(0, cap);
}

function isoDate(value: unknown) {
  const raw = text(value);
  if (!/^\d{4}-\d{2}-\d{2}/.test(raw)) return "";
  const parsed = new Date(`${raw.slice(0, 10)}T12:00:00Z`);
  return Number.isNaN(parsed.getTime()) ? "" : raw.slice(0, 10);
}

function isoTimestamp(value: unknown, fallback: string) {
  const raw = text(value);
  return Number.isFinite(Date.parse(raw)) ? raw : fallback;
}

function decision(value: unknown, expectedState: "confirmed" | "excluded", now: string): TransactionDecisionRef | null {
  if (!value || typeof value !== "object") return null;
  const source = value as Record<string, unknown>;
  const fingerprint = text(source.fingerprint);
  const transactionId = text(source.transactionId);
  if (!fingerprint || (!transactionId && fingerprint.length < 8)) return null;
  return {
    ...(transactionId ? { transactionId } : {}),
    fingerprint,
    state: expectedState,
    origin: source.origin === "detected_acceptance" || source.origin === "detected_auto_match"
      ? source.origin
      : "manual",
    updatedAt: isoTimestamp(source.updatedAt, now),
  };
}

function decisions(value: unknown, state: "confirmed" | "excluded", now: string) {
  const byIdentity = new Map<string, TransactionDecisionRef>();
  for (const item of Array.isArray(value) ? value : []) {
    const normalized = decision(item, state, now);
    if (!normalized) continue;
    const key = normalized.transactionId ? `id:${normalized.transactionId}` : `fp:${normalized.fingerprint}`;
    const previous = byIdentity.get(key);
    if (!previous || previous.updatedAt < normalized.updatedAt) byIdentity.set(key, normalized);
  }
  return [...byIdentity.values()]
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
    .slice(0, MAX_TRANSACTION_DECISIONS_PER_LIST);
}

function priceReviewDismissal(value: unknown, now: string): PriceReviewDismissalRef | null {
  if (!value || typeof value !== "object") return null;
  const source = value as Record<string, unknown>;
  const fingerprint = text(source.fingerprint);
  const transactionId = text(source.transactionId);
  const expectedCycleCents = Math.round(Number(source.expectedCycleCents) || 0);
  if (
    !fingerprint ||
    (!transactionId && fingerprint.length < 8) ||
    expectedCycleCents <= 0
  ) return null;
  return {
    ...(transactionId ? { transactionId } : {}),
    fingerprint,
    expectedCycleCents,
    updatedAt: isoTimestamp(source.updatedAt, now),
  };
}

function priceReviewDismissals(value: unknown, now: string) {
  const byIdentity = new Map<string, PriceReviewDismissalRef>();
  for (const item of Array.isArray(value) ? value : []) {
    const normalized = priceReviewDismissal(item, now);
    if (!normalized) continue;
    const key = normalized.transactionId ? `id:${normalized.transactionId}` : `fp:${normalized.fingerprint}`;
    const previous = byIdentity.get(key);
    if (!previous || previous.updatedAt < normalized.updatedAt) byIdentity.set(key, normalized);
  }
  return [...byIdentity.values()]
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
    .slice(0, MAX_PRICE_REVIEW_DISMISSALS_PER_LIST);
}

export const MAX_FUTURE_MATCHING_PERIODS = 100;

function futureMatchingCadence(value: unknown): RenewalLedgerCadencePolicy | null {
  if (!value || typeof value !== "object") return null;
  const source = value as Record<string, unknown>;
  const intervalUnit = text(source.intervalUnit).toLowerCase();
  if (!intervalUnit) return null;
  return {
    interval: Math.max(1, Math.round(Number(source.interval) || 1)),
    intervalUnit,
    ...(isoDate(source.anchorDate) ? { anchorDate: isoDate(source.anchorDate) } : {}),
    dayWindow: Math.min(14, Math.max(0, Math.round(Number(source.dayWindow) || 3))),
    ...(isoDate(source.expectedEndDate) ? { expectedEndDate: isoDate(source.expectedEndDate) } : {}),
  };
}

function futureMatchingBasis(value: unknown): FutureMatchingBasis | null {
  if (!value || typeof value !== "object") return null;
  const source = value as Record<string, unknown>;
  const amountSource = source.amountPolicy && typeof source.amountPolicy === "object"
    ? source.amountPolicy as Record<string, unknown>
    : {};
  const cadence = futureMatchingCadence(source.cadence);
  const expectedCycleCents = Math.max(0, Math.round(Number(amountSource.expectedCycleCents) || 0));
  if (!cadence || !expectedCycleCents) return null;
  return {
    paymentSourceId: text(source.paymentSourceId),
    merchantKeys: uniqueTexts(source.merchantKeys).map((key) => canonicalMerchantKey(key)).filter(Boolean),
    merchantEntityIds: uniqueTexts(source.merchantEntityIds),
    cadence,
    amountPolicy: {
      expectedCycleCents,
      behavior: amountSource.behavior === "variable" ? "variable" : "fixed",
      toleranceCents: Math.max(0, Math.round(Number(amountSource.toleranceCents) || 0)),
    },
  };
}

function futureMatchingPeriod(value: unknown, now: string): FutureMatchingPeriod | null {
  if (!value || typeof value !== "object") return null;
  const source = value as Record<string, unknown>;
  const startDate = isoDate(source.startDate);
  const basis = futureMatchingBasis(source.basis);
  if (!startDate || !basis) return null;
  const endDate = isoDate(source.endDate);
  if (endDate && endDate < startDate) return null;
  const openedBy = source.openedBy === "lifecycle_restore" ||
    source.openedBy === "legacy_migration" ||
    source.openedBy === "detected_auto_match"
    ? source.openedBy
    : "user_approval";
  const closedBy = source.closedBy === "lifecycle_suspended" || source.closedBy === "superseded"
    ? source.closedBy
    : source.closedBy === "user_disabled" ? "user_disabled" : undefined;
  return {
    startDate,
    ...(endDate ? { endDate } : {}),
    basis,
    openedBy,
    ...(endDate && closedBy ? { closedBy } : {}),
    updatedAt: isoTimestamp(source.updatedAt, now),
  };
}

function futureMatchingRule(value: unknown, now: string): FutureMatchingRule | null {
  if (!value || typeof value !== "object") return null;
  const source = value as Record<string, unknown>;
  if (source.state !== "on" && source.state !== "off") return null;
  const periods = (Array.isArray(source.periods) ? source.periods : [])
    .map((period) => futureMatchingPeriod(period, now))
    .filter((period): period is FutureMatchingPeriod => Boolean(period))
    .sort((left, right) => left.startDate.localeCompare(right.startDate))
    .slice(0, MAX_FUTURE_MATCHING_PERIODS);
  const userDisabledAt = text(source.userDisabledAt);
  return {
    state: source.state,
    ...(userDisabledAt && Number.isFinite(Date.parse(userDisabledAt)) ? { userDisabledAt } : {}),
    periods,
  };
}

export function createEmptyRenewalLedgerLinkStore(now = new Date().toISOString()): RenewalLedgerLinkStoreV1 {
  return {
    schemaVersion: RENEWAL_LEDGER_LINK_SCHEMA_VERSION,
    matcherVersion: RENEWAL_LEDGER_MATCHER_VERSION,
    byRenewalId: {},
    updatedAt: now,
  };
}

export function normalizeRenewalLedgerLinkRecord(
  value: unknown,
  renewalIdHint = "",
  now = new Date().toISOString()
): RenewalLedgerLinkRecord | null {
  if (!value || typeof value !== "object") return null;
  const source = value as Record<string, unknown>;
  const renewalId = text(source.renewalId || renewalIdHint);
  if (!renewalId || (renewalIdHint && renewalId !== renewalIdHint)) return null;
  const cadenceSource = source.cadence && typeof source.cadence === "object"
    ? source.cadence as Record<string, unknown>
    : {};
  const amountSource = source.amountPolicy && typeof source.amountPolicy === "object"
    ? source.amountPolicy as Record<string, unknown>
    : {};
  const interval = Math.max(1, Math.round(Number(cadenceSource.interval) || 1));
  const intervalUnit = text(cadenceSource.intervalUnit).toLowerCase();
  const expectedCycleCents = Math.max(0, Math.round(Number(amountSource.expectedCycleCents) || 0));
  if (!intervalUnit || !expectedCycleCents) return null;
  const createdAt = isoTimestamp(source.createdAt, now);
  const updatedAt = isoTimestamp(source.updatedAt, createdAt);
  const anchors = decisions(source.anchors, "confirmed", now);
  const anchorIdentities = new Set(anchors.map((item) => item.transactionId || item.fingerprint));
  const exclusions = decisions(source.exclusions, "excluded", now)
    .filter((item) => !anchorIdentities.has(item.transactionId || item.fingerprint));
  const futureMatching = futureMatchingRule(source.futureMatching, now);
  // When the explicit rule exists it is the single source of truth: the legacy
  // boolean must never claim more approval than the rule's open periods grant.
  const futureMatchingApproved = futureMatching
    ? futureMatching.state === "on" && futureMatching.periods.some((period) => !period.endDate)
    : source.futureMatchingApproved === true;
  return {
    renewalId,
    mode: source.mode === "confirmed_series" ? "confirmed_series" : "manual_only",
    futureMatchingApproved,
    ...(futureMatching ? { futureMatching } : {}),
    merchantKeys: uniqueTexts(source.merchantKeys).map((key) => canonicalMerchantKey(key)).filter(Boolean),
    merchantEntityIds: uniqueTexts(source.merchantEntityIds),
    cadence: {
      interval,
      intervalUnit,
      ...(isoDate(cadenceSource.anchorDate) ? { anchorDate: isoDate(cadenceSource.anchorDate) } : {}),
      dayWindow: Math.min(14, Math.max(0, Math.round(Number(cadenceSource.dayWindow) || 3))),
      ...(isoDate(cadenceSource.expectedEndDate) ? { expectedEndDate: isoDate(cadenceSource.expectedEndDate) } : {}),
    },
    amountPolicy: {
      expectedCycleCents,
      behavior: amountSource.behavior === "variable" ? "variable" : "fixed",
      toleranceCents: Math.max(0, Math.round(Number(amountSource.toleranceCents) || 0)),
    },
    anchors,
    exclusions,
    priceReviewDismissals: priceReviewDismissals(source.priceReviewDismissals, now),
    provenance: source.provenance === "detected" ? "detected" : "manual",
    createdAt,
    updatedAt,
  };
}

export function normalizeRenewalLedgerLinkStore(value: unknown, now = new Date().toISOString()) {
  const empty = createEmptyRenewalLedgerLinkStore(now);
  if (!value || typeof value !== "object") return { store: empty, compatible: true, discardedRenewalIds: [] as string[] };
  const source = value as Record<string, unknown>;
  if (
    Number(source.schemaVersion) !== RENEWAL_LEDGER_LINK_SCHEMA_VERSION ||
    Number(source.matcherVersion) !== RENEWAL_LEDGER_MATCHER_VERSION
  ) {
    return { store: empty, compatible: false, discardedRenewalIds: Object.keys((source.byRenewalId as object) || {}) };
  }
  const byRenewalIdSource = source.byRenewalId && typeof source.byRenewalId === "object"
    ? source.byRenewalId as Record<string, unknown>
    : {};
  const byRenewalId: Record<string, RenewalLedgerLinkRecord> = {};
  const discardedRenewalIds: string[] = [];
  for (const [renewalId, recordValue] of Object.entries(byRenewalIdSource)) {
    const record = normalizeRenewalLedgerLinkRecord(recordValue, renewalId, now);
    if (record) byRenewalId[renewalId] = record;
    else discardedRenewalIds.push(renewalId);
  }
  return {
    store: {
      schemaVersion: 1 as const,
      matcherVersion: 1 as const,
      byRenewalId,
      updatedAt: isoTimestamp(source.updatedAt, now),
    },
    compatible: true,
    discardedRenewalIds,
  };
}

function hash53(value: string, seed: number) {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let index = 0; index < value.length; index += 1) {
    const character = value.charCodeAt(index);
    h1 = Math.imul(h1 ^ character, 2654435761);
    h2 = Math.imul(h2 ^ character, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

export function canonicalMerchantKey(value: unknown) {
  const raw = text(value);
  if (!raw) return "";
  return normalizeMerchantName(raw, { merchantName: raw })
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

export function transactionId(transaction: RenewalLedgerTransaction) {
  return text(transaction.id || transaction.transactionId || transaction.transaction_id);
}

export function transactionDate(transaction: RenewalLedgerTransaction) {
  return isoDate(transaction.date || transaction.authorized_date);
}

export function transactionAmountCents(transaction: RenewalLedgerTransaction) {
  const explicit = Number(transaction.amountCents ?? transaction.amount_cents);
  if (Number.isFinite(explicit)) return Math.max(0, Math.round(Math.abs(explicit)));
  const amount = Number(transaction.amount);
  return Number.isFinite(amount) ? Math.max(0, Math.round(Math.abs(amount) * 100)) : 0;
}

export function transactionMerchantKey(transaction: RenewalLedgerTransaction) {
  const explicitKey = text(transaction.merchantKey);
  if (explicitKey) {
    return explicitKey
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "");
  }
  return canonicalMerchantKey(transaction.merchantName || transaction.description || transaction.name);
}

export function transactionMerchantEntityId(transaction: RenewalLedgerTransaction) {
  return text(transaction.merchantEntityId || transaction.merchant_entity_id || transaction.merchantId);
}

export function transactionPaymentSourceId(transaction: RenewalLedgerTransaction) {
  return text(
    transaction.paymentSourceId ||
    transaction.linkedCardId ||
    transaction.linkedBankAccountId ||
    transaction.linkedInvestmentId ||
    transaction.accountId ||
    transaction.account_id
  );
}

export function isLedgerAccountPayment(transaction: RenewalLedgerTransaction) {
  if (transaction.isAccountPayment === true) return true;
  const classification = `${text(transaction.category)} ${text(transaction.subcategory)}`.toLowerCase();
  return /\b(credit card payment|card payment|loan payment|account payment)\b/.test(classification);
}

export function isLedgerPaymentOrTransfer(transaction: RenewalLedgerTransaction) {
  if (transaction.isTransfer === true) return true;
  const classification = `${text(transaction.category)} ${text(transaction.subcategory)}`.toLowerCase();
  return /\btransfer\b/.test(classification) || isLedgerAccountPayment(transaction);
}

export function isConfirmedSpendEligible(transaction: RenewalLedgerTransaction) {
  return Boolean(
    transactionId(transaction) &&
    transactionDate(transaction) &&
    transactionAmountCents(transaction) > 0 &&
    transaction.pending !== true &&
    transaction.isCredit !== true &&
    transaction.credit !== true
    && !isLedgerAccountPayment(transaction)
  );
}

function fingerprintFromParts({
  merchantEntityId,
  merchantKey,
  date,
  amountCents,
  paymentSourceId,
}: {
  merchantEntityId: string;
  merchantKey: string;
  date: string;
  amountCents: number;
  paymentSourceId: string;
}) {
  const identity = [
    merchantEntityId || merchantKey || "unknown-merchant",
    date || "unknown-date",
    amountCents,
    paymentSourceId || "unknown-source",
  ].join("|");
  return `txnfp1_${hash53(identity, 0)}${hash53(identity, 9719)}`;
}

export function describeRenewalLedgerTransaction(transaction: RenewalLedgerTransaction) {
  const id = transactionId(transaction);
  const date = transactionDate(transaction);
  const amountCents = transactionAmountCents(transaction);
  const merchantKey = transactionMerchantKey(transaction);
  const merchantEntityId = transactionMerchantEntityId(transaction);
  const paymentSourceId = transactionPaymentSourceId(transaction);
  return {
    id,
    date,
    amountCents,
    merchantKey,
    merchantEntityId,
    paymentSourceId,
    fingerprint: fingerprintFromParts({ merchantEntityId, merchantKey, date, amountCents, paymentSourceId }),
    eligible: Boolean(
      id &&
      date &&
      amountCents > 0 &&
      transaction.pending !== true &&
      transaction.isCredit !== true &&
      transaction.credit !== true
      && !isLedgerAccountPayment(transaction)
    ),
  };
}

export function transactionFingerprint(transaction: RenewalLedgerTransaction) {
  return describeRenewalLedgerTransaction(transaction).fingerprint;
}
