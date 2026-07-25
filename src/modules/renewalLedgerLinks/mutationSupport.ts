import { transactionFingerprint, transactionId } from "./normalize.js";
import { loadRenewalLedgerLinkStore } from "./storage.js";
import type {
  RenewalLedgerLinkRecord,
  RenewalLedgerLinkStoreV1,
  RenewalLedgerTransaction,
  TransactionDecisionOrigin,
  TransactionDecisionRef,
} from "./types.js";

export function nowTimestamp(now?: string) {
  return now && Number.isFinite(Date.parse(now)) ? now : new Date().toISOString();
}

export function decisionFor(
  transaction: RenewalLedgerTransaction,
  state: "confirmed" | "excluded",
  origin: TransactionDecisionOrigin,
  now: string
): TransactionDecisionRef {
  const id = transactionId(transaction);
  if (!id) throw new Error("A stable posted transaction ID is required");
  return {
    transactionId: id,
    fingerprint: transactionFingerprint(transaction),
    state,
    origin,
    updatedAt: now,
  };
}

export function withoutDecision(record: RenewalLedgerLinkRecord, transaction: RenewalLedgerTransaction) {
  const id = transactionId(transaction);
  const fingerprint = transactionFingerprint(transaction);
  const keep = (decision: { transactionId?: string; fingerprint: string }) =>
    decision.transactionId ? decision.transactionId !== id : decision.fingerprint !== fingerprint;
  return {
    ...record,
    anchors: record.anchors.filter(keep),
    exclusions: record.exclusions.filter(keep),
    priceReviewDismissals: record.priceReviewDismissals.filter(keep),
  };
}

export function removeTransactionOwnership(store: RenewalLedgerLinkStoreV1, transaction: RenewalLedgerTransaction) {
  return Object.fromEntries(
    Object.entries(store.byRenewalId).map(([renewalId, record]) => [renewalId, withoutDecision(record, transaction)])
  );
}

export async function loadMutableStore() {
  const state = await loadRenewalLedgerLinkStore();
  if (!state.ready) throw state.error || new Error("Renewal Ledger relationships are unavailable");
  if (state.stale || state.error) throw state.error || new Error("Renewal Ledger relationships could not be read safely");
  if (!state.compatible) throw new Error("Renewal Ledger relationships require a newer app version");
  if (state.discardedRenewalIds.length > 0) {
    throw new Error("Renewal Ledger relationships could not be read without data loss");
  }
  return state.store;
}

export function hasSameExactAnchorEvidence(
  existing: RenewalLedgerLinkRecord,
  incoming: RenewalLedgerLinkRecord
) {
  if (
    existing.provenance !== "detected" ||
    incoming.provenance !== "detected" ||
    existing.anchors.length === 0 ||
    existing.anchors.length !== incoming.anchors.length
  ) return false;
  const existingEvidence = new Set(existing.anchors.map((anchor) => (
    anchor.transactionId ? `${anchor.transactionId}:${anchor.fingerprint}` : ""
  )));
  return !existingEvidence.has("") && incoming.anchors.every((anchor) => (
    Boolean(anchor.transactionId) && existingEvidence.has(`${anchor.transactionId}:${anchor.fingerprint}`)
  ));
}

export function containsRelationshipEvidence(
  existing: RenewalLedgerLinkRecord,
  incoming: RenewalLedgerLinkRecord
) {
  const containsMerchants = incoming.merchantKeys.every((key) => existing.merchantKeys.includes(key)) &&
    incoming.merchantEntityIds.every((id) => existing.merchantEntityIds.includes(id));
  const sameCadence = existing.cadence.interval === incoming.cadence.interval &&
    existing.cadence.intervalUnit.toLowerCase() === incoming.cadence.intervalUnit.toLowerCase() &&
    existing.cadence.anchorDate === incoming.cadence.anchorDate &&
    existing.cadence.dayWindow === incoming.cadence.dayWindow &&
    existing.cadence.expectedEndDate === incoming.cadence.expectedEndDate;
  const sameAmountPolicy = existing.amountPolicy.expectedCycleCents === incoming.amountPolicy.expectedCycleCents &&
    existing.amountPolicy.behavior === incoming.amountPolicy.behavior &&
    existing.amountPolicy.toleranceCents === incoming.amountPolicy.toleranceCents;
  return hasSameExactAnchorEvidence(existing, incoming) && containsMerchants && sameCadence && sameAmountPolicy &&
    existing.mode === incoming.mode &&
    existing.futureMatchingApproved === incoming.futureMatchingApproved &&
    existing.provenance === incoming.provenance;
}
