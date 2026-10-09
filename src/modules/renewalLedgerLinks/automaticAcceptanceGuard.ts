import type { Renewal } from "../../types/index.js";
import { db } from "../utils.js";

import { renewalAllowsFutureMatching } from "./futureMatching.js";
import { matchRenewalLedgerTransactions } from "./matcher.js";
import {
  transactionFingerprint,
  transactionId,
  transactionMerchantEntityId,
  transactionMerchantKey,
} from "./normalize.js";
import type {
  RenewalLedgerLinkRecord,
  RenewalLedgerLinkStoreV1,
  RenewalLedgerTransaction,
  TransactionDecisionRef,
} from "./types.js";

export const INACTIVE_RENEWAL_MESSAGE = "That expense is no longer active. Choose another active recurring expense.";

export function renewalLinkingRevision(renewal: Renewal) {
  return JSON.stringify({
    id: String(renewal.id || ""),
    status: String(renewal.status || ""),
    isCancelled: Boolean(renewal.isCancelled),
    archivedAt: String(renewal.archivedAt || ""),
    isExpired: Boolean(renewal.isExpired),
    amount: Number(renewal.amount),
    interval: Number(renewal.interval),
    intervalUnit: String(renewal.intervalUnit || ""),
    nextDue: String(renewal.nextDue || ""),
    chargedToId: String(renewal.chargedToId || renewal.linkedCardId || ""),
  });
}

export async function loadEligiblePersistedRenewal(renewalId: string) {
  const persisted = await db.get("renewals");
  const renewal = Array.isArray(persisted)
    ? persisted.find((candidate) => String(candidate?.id || "") === renewalId)
    : null;
  if (!renewalAllowsFutureMatching(renewal)) throw new Error(INACTIVE_RENEWAL_MESSAGE);
  return renewal as Renewal;
}

function decisionMatchesTransaction(
  decision: Pick<TransactionDecisionRef, "transactionId" | "fingerprint">,
  transaction: RenewalLedgerTransaction
) {
  const id = transactionId(transaction);
  return decision.transactionId
    ? decision.transactionId === id
    : decision.fingerprint === transactionFingerprint(transaction);
}

function renewalSnapshotForOpenRule(record: RenewalLedgerLinkRecord): Renewal | null {
  const openPeriod = record.futureMatching?.periods.find((period) => !period.endDate);
  if (!openPeriod) return null;
  const basis = openPeriod.basis;
  return {
    id: record.renewalId,
    name: record.merchantKeys[0] || record.merchantEntityIds[0] || record.renewalId,
    amount: basis.amountPolicy.expectedCycleCents / 100,
    interval: basis.cadence.interval,
    intervalUnit: basis.cadence.intervalUnit,
    chargedToId: basis.paymentSourceId,
    ...(basis.cadence.anchorDate ? { nextDue: basis.cadence.anchorDate } : {}),
  };
}

export function automaticAcceptanceConflicts(
  store: RenewalLedgerLinkStoreV1,
  renewalId: string,
  transactions: RenewalLedgerTransaction[],
  renewals: Renewal[]
) {
  if (store.byRenewalId[renewalId]) return true;
  const records = Object.values(store.byRenewalId);
  const hasDecisionConflict = records.some((record) => {
    const decisions = [...record.anchors, ...record.exclusions, ...record.priceReviewDismissals];
    return transactions.some((transaction) => decisions.some((decision) => (
      decisionMatchesTransaction(decision, transaction)
    )));
  });
  if (hasDecisionConflict) return true;

  const renewalSnapshots = renewals.filter((candidate) => Boolean(candidate?.id));
  const knownRenewalIds = new Set(renewalSnapshots.map((candidate) => String(candidate.id)));
  for (const record of records) {
    if (knownRenewalIds.has(record.renewalId)) continue;
    const snapshot = renewalSnapshotForOpenRule(record);
    if (snapshot) {
      renewalSnapshots.push(snapshot);
      knownRenewalIds.add(record.renewalId);
    }
  }

  const unverifiableLegacyClaim = records.some((record) => (
    record.renewalId !== renewalId
    && !knownRenewalIds.has(record.renewalId)
    && !record.futureMatching
    && record.mode === "confirmed_series"
    && record.futureMatchingApproved
    && transactions.some((transaction) => (
      record.merchantKeys.includes(transactionMerchantKey(transaction))
      || record.merchantEntityIds.includes(transactionMerchantEntityId(transaction))
    ))
  ));
  if (unverifiableLegacyClaim) return true;

  const authoritative = matchRenewalLedgerTransactions({
    store,
    renewals: renewalSnapshots,
    transactions,
  });
  return transactions.some((transaction) => {
    const match = authoritative.byTransactionId.get(transactionId(transaction));
    if (!match) return false;
    if (match.state === "linked" && match.renewalId && match.renewalId !== renewalId) return true;
    return match.competingRenewalIds.some((ownerId) => ownerId !== renewalId);
  });
}
