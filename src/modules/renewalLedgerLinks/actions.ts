import type { Renewal } from "../../types/index.js";

import {
  canonicalMerchantKey,
  isConfirmedSpendEligible,
  transactionAmountCents,
  transactionDate,
  transactionFingerprint,
  transactionId,
  transactionMerchantEntityId,
  transactionMerchantKey,
} from "./normalize.js";
import {
  loadRenewalLedgerLinkStore,
  runRenewalLedgerLinkMutation,
  saveRenewalLedgerLinkStore,
} from "./storage.js";
import type {
  DetectedRenewalSuggestion,
  PriceReviewDismissalRef,
  RenewalLedgerLinkRecord,
  RenewalLedgerLinkStoreV1,
  RenewalLedgerTransaction,
  TransactionDecisionOrigin,
  TransactionDecisionRef,
} from "./types.js";

function nowTimestamp(now?: string) {
  return now && Number.isFinite(Date.parse(now)) ? now : new Date().toISOString();
}

function decisionFor(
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

function withoutDecision(record: RenewalLedgerLinkRecord, transaction: RenewalLedgerTransaction) {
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

function removeTransactionOwnership(store: RenewalLedgerLinkStoreV1, transaction: RenewalLedgerTransaction) {
  return Object.fromEntries(
    Object.entries(store.byRenewalId).map(([renewalId, record]) => [renewalId, withoutDecision(record, transaction)])
  );
}

async function loadMutableStore() {
  const state = await loadRenewalLedgerLinkStore();
  if (!state.ready) throw state.error || new Error("Renewal Ledger relationships are unavailable");
  if (state.stale || state.error) throw state.error || new Error("Renewal Ledger relationships could not be read safely");
  if (!state.compatible) throw new Error("Renewal Ledger relationships require a newer app version");
  return state.store;
}

function containsRelationshipEvidence(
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

function hasSameExactAnchorEvidence(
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

export function buildRelationshipFromEvidence({
  renewal,
  suggestion,
  transactions,
  approveFuture = true,
  now,
}: {
  renewal: Renewal;
  suggestion: DetectedRenewalSuggestion;
  transactions: RenewalLedgerTransaction[];
  approveFuture?: boolean;
  now?: string;
}): RenewalLedgerLinkRecord {
  const renewalId = String(renewal.id || "").trim();
  if (!renewalId) throw new Error("A stable renewal ID is required before relationship creation");
  const timestamp = nowTimestamp(now);
  const reviewedIds = new Set(suggestion.transactionIds.map(String));
  const reviewed = transactions.filter((transaction) => reviewedIds.has(transactionId(transaction)));
  if (reviewed.length !== reviewedIds.size) throw new Error("Reviewed Ledger evidence is incomplete");
  const latestDate = reviewed.map(transactionDate).filter(Boolean).sort().at(-1) || suggestion.lastSeenAt;
  const merchantKeys = [...new Set([
    canonicalMerchantKey(suggestion.merchantKey),
    ...reviewed.map(transactionMerchantKey),
  ].filter(Boolean))];
  const merchantEntityIds = [...new Set([
    String(suggestion.merchantEntityId || "").trim(),
    ...reviewed.map(transactionMerchantEntityId),
  ].filter(Boolean))];
  const expectedCycleCents = Math.max(1, Math.round(suggestion.cycleAmountCents || Number(renewal.amount) * 100));
  return {
    renewalId,
    mode: approveFuture ? "confirmed_series" : "manual_only",
    futureMatchingApproved: approveFuture,
    merchantKeys,
    merchantEntityIds,
    cadence: {
      interval: Math.max(1, Number(renewal.interval || suggestion.interval) || 1),
      intervalUnit: String(renewal.intervalUnit || suggestion.intervalUnit || "months"),
      ...(latestDate ? { anchorDate: latestDate } : {}),
      dayWindow: 3,
      ...(suggestion.expectedEndDate ? { expectedEndDate: suggestion.expectedEndDate } : {}),
    },
    amountPolicy: {
      expectedCycleCents,
      behavior: suggestion.amountStability === "variable" ? "variable" : "fixed",
      toleranceCents: suggestion.amountStability === "variable" ? Math.max(500, Math.round(expectedCycleCents * 0.5)) : Math.max(200, Math.round(expectedCycleCents * 0.15)),
    },
    anchors: reviewed.map((transaction) => decisionFor(transaction, "confirmed", "detected_acceptance", timestamp)),
    exclusions: [],
    priceReviewDismissals: [],
    provenance: "detected",
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

export function createRelationship(
  record: RenewalLedgerLinkRecord,
  options: { requestBackup?: boolean } = {}
) {
  return runRenewalLedgerLinkMutation(async () => {
    const store = await loadMutableStore();
    const existing = store.byRenewalId[record.renewalId];
    if (existing) {
      if (containsRelationshipEvidence(existing, record)) return store;
      if (hasSameExactAnchorEvidence(existing, record)) {
        const updatedRecord = {
          ...record,
          exclusions: existing.exclusions,
          priceReviewDismissals: existing.priceReviewDismissals,
          createdAt: existing.createdAt,
        };
        return saveRenewalLedgerLinkStore({
          ...store,
          byRenewalId: { ...store.byRenewalId, [record.renewalId]: updatedRecord },
          updatedAt: updatedRecord.updatedAt,
        }, { renewalId: record.renewalId, reason: "creation-retried" }, options);
      }
      throw new Error("A relationship already exists for this expense");
    }
    return saveRenewalLedgerLinkStore({
      ...store,
      byRenewalId: { ...store.byRenewalId, [record.renewalId]: record },
      updatedAt: record.updatedAt,
    }, { renewalId: record.renewalId, reason: "created" }, options);
  });
}

async function acceptDetectedEvidenceForRenewalMutation({
  renewal,
  suggestion,
  transactions,
  approveFuture = true,
  now,
}: {
  renewal: Renewal;
  suggestion: DetectedRenewalSuggestion;
  transactions: RenewalLedgerTransaction[];
  approveFuture?: boolean;
  now?: string;
}) {
  const timestamp = nowTimestamp(now);
  const incoming = buildRelationshipFromEvidence({ renewal, suggestion, transactions, approveFuture, now: timestamp });
  const store = await loadMutableStore();
  const reviewedIds = new Set(suggestion.transactionIds);
  let byRenewalId = store.byRenewalId;
  for (const transaction of transactions) {
    if (reviewedIds.has(transactionId(transaction))) {
      byRenewalId = removeTransactionOwnership({ ...store, byRenewalId }, transaction);
    }
  }
  const previous = byRenewalId[incoming.renewalId];
  byRenewalId = {
    ...byRenewalId,
    [incoming.renewalId]: previous
      ? {
          ...previous,
          mode: approveFuture ? "confirmed_series" : previous.mode,
          futureMatchingApproved: approveFuture || previous.futureMatchingApproved,
          merchantKeys: [...new Set([...previous.merchantKeys, ...incoming.merchantKeys])],
          merchantEntityIds: [...new Set([...previous.merchantEntityIds, ...incoming.merchantEntityIds])],
          cadence: incoming.cadence,
          amountPolicy: incoming.amountPolicy,
          anchors: [...previous.anchors, ...incoming.anchors],
          updatedAt: timestamp,
        }
      : incoming,
  };
  return saveRenewalLedgerLinkStore(
    { ...store, byRenewalId, updatedAt: timestamp },
    { renewalId: incoming.renewalId, reason: "detected-evidence-accepted" }
  );
}

async function removeRenewalLedgerRelationshipMutation(
  renewalId: string,
  options: { requestBackup?: boolean } = {}
) {
  const store = await loadMutableStore();
  if (!store.byRenewalId[renewalId]) return store;
  const byRenewalId = { ...store.byRenewalId };
  delete byRenewalId[renewalId];
  return saveRenewalLedgerLinkStore(
    { ...store, byRenewalId, updatedAt: new Date().toISOString() },
    { renewalId, reason: "removed" },
    options
  );
}

async function linkTransactionToRenewalMutation({
  renewal,
  transaction,
  futureMatchingApproved = false,
  origin = "manual",
  now,
}: {
  renewal: Renewal;
  transaction: RenewalLedgerTransaction;
  futureMatchingApproved?: boolean;
  origin?: TransactionDecisionOrigin;
  now?: string;
}) {
  const renewalId = String(renewal.id || "").trim();
  if (!renewalId) throw new Error("A stable renewal ID is required");
  const timestamp = nowTimestamp(now);
  const store = await loadMutableStore();
  const byRenewalId = removeTransactionOwnership(store, transaction);
  const previous = byRenewalId[renewalId];
  const merchantKey = transactionMerchantKey(transaction);
  const merchantEntityId = transactionMerchantEntityId(transaction);
  const record: RenewalLedgerLinkRecord = previous
    ? {
        ...previous,
        mode: futureMatchingApproved ? "confirmed_series" : previous.mode,
        futureMatchingApproved: futureMatchingApproved || previous.futureMatchingApproved,
        merchantKeys: [...new Set([...previous.merchantKeys, merchantKey].filter(Boolean))],
        merchantEntityIds: [...new Set([...previous.merchantEntityIds, merchantEntityId].filter(Boolean))],
        cadence: {
          ...previous.cadence,
          anchorDate: previous.cadence.anchorDate || transactionDate(transaction),
        },
        anchors: [...previous.anchors, decisionFor(transaction, "confirmed", origin, timestamp)],
        updatedAt: timestamp,
      }
    : {
        renewalId,
        mode: futureMatchingApproved ? "confirmed_series" : "manual_only",
        futureMatchingApproved,
        merchantKeys: [merchantKey].filter(Boolean),
        merchantEntityIds: [merchantEntityId].filter(Boolean),
        cadence: {
          interval: Math.max(1, Number(renewal.interval) || 1),
          intervalUnit: String(renewal.intervalUnit || "months"),
          anchorDate: transactionDate(transaction),
          dayWindow: 3,
        },
        amountPolicy: {
          expectedCycleCents: Math.max(1, Math.round(Number(renewal.amount) * 100) || transactionAmountCents(transaction)),
          behavior: "fixed",
          toleranceCents: Math.max(200, Math.round(Number(renewal.amount) * 15) || 200),
        },
        anchors: [decisionFor(transaction, "confirmed", origin, timestamp)],
        exclusions: [],
        priceReviewDismissals: [],
        provenance: "manual",
        createdAt: timestamp,
        updatedAt: timestamp,
      };
  byRenewalId[renewalId] = record;
  return saveRenewalLedgerLinkStore(
    { ...store, byRenewalId, updatedAt: timestamp },
    { renewalId, transactionId: transactionId(transaction), reason: "linked" }
  );
}

async function keepRenewalTrackedPriceMutation({
  renewalId,
  transaction,
  expectedCycleCents,
  now,
}: {
  renewalId: string;
  transaction: RenewalLedgerTransaction;
  expectedCycleCents?: number;
  now?: string;
}) {
  if (!isConfirmedSpendEligible(transaction)) {
    throw new Error("A stable posted debit is required to keep the tracked price");
  }
  const timestamp = nowTimestamp(now);
  const store = await loadMutableStore();
  const previous = store.byRenewalId[renewalId];
  if (!previous) throw new Error("The linked expense relationship is unavailable");
  const expected = expectedCycleCents === undefined
    ? previous.amountPolicy.expectedCycleCents
    : Math.round(Number(expectedCycleCents));
  if (!Number.isFinite(expected) || expected <= 0) throw new Error("A valid tracked price is required");
  const dismissal: PriceReviewDismissalRef = {
    transactionId: transactionId(transaction),
    fingerprint: transactionFingerprint(transaction),
    expectedCycleCents: expected,
    updatedAt: timestamp,
  };
  const keepOtherEvidence = (item: PriceReviewDismissalRef) =>
    item.transactionId ? item.transactionId !== dismissal.transactionId : item.fingerprint !== dismissal.fingerprint;
  const byRenewalId = {
    ...store.byRenewalId,
    [renewalId]: {
      ...previous,
      priceReviewDismissals: [
        ...previous.priceReviewDismissals.filter(keepOtherEvidence),
        dismissal,
      ],
      updatedAt: timestamp,
    },
  };
  return saveRenewalLedgerLinkStore(
    { ...store, byRenewalId, updatedAt: timestamp },
    { renewalId, transactionId: dismissal.transactionId, reason: "price-review-kept" }
  );
}

async function excludeTransactionFromRenewalMutation({
  renewalId,
  transaction,
  now,
}: {
  renewalId: string;
  transaction: RenewalLedgerTransaction;
  now?: string;
}) {
  const timestamp = nowTimestamp(now);
  const store = await loadMutableStore();
  const byRenewalId = removeTransactionOwnership(store, transaction);
  const previous = byRenewalId[renewalId];
  if (!previous) throw new Error("Cannot exclude a transaction before the expense relationship exists");
  byRenewalId[renewalId] = {
    ...previous,
    exclusions: [...previous.exclusions, decisionFor(transaction, "excluded", "manual", timestamp)],
    updatedAt: timestamp,
  };
  return saveRenewalLedgerLinkStore(
    { ...store, byRenewalId, updatedAt: timestamp },
    { renewalId, transactionId: transactionId(transaction), reason: "excluded" }
  );
}

async function unlinkTransactionFromRenewalMutation({
  renewalId,
  transaction,
  excludeFromPrevious = true,
  now,
}: {
  renewalId: string;
  transaction: RenewalLedgerTransaction;
  excludeFromPrevious?: boolean;
  now?: string;
}) {
  const timestamp = nowTimestamp(now);
  const store = await loadMutableStore();
  const previous = store.byRenewalId[renewalId];
  if (!previous) return store;
  const byRenewalId = removeTransactionOwnership(store, transaction);
  if (excludeFromPrevious) {
    const unlinkedRecord = byRenewalId[renewalId];
    if (!unlinkedRecord) throw new Error("The linked expense relationship is unavailable");
    byRenewalId[renewalId] = {
      ...unlinkedRecord,
      exclusions: [
        ...unlinkedRecord.exclusions,
        decisionFor(transaction, "excluded", "manual", timestamp),
      ],
      updatedAt: timestamp,
    };
  }
  return saveRenewalLedgerLinkStore(
    { ...store, byRenewalId, updatedAt: timestamp },
    { renewalId, transactionId: transactionId(transaction), reason: "unlinked" }
  );
}

async function migratePendingTransactionDecisionMutation(
  pendingId: string,
  postedTransaction: RenewalLedgerTransaction,
  now?: string
) {
  const normalizedPendingId = String(pendingId || "").trim();
  const postedId = transactionId(postedTransaction);
  if (!normalizedPendingId || !postedId) return null;
  const timestamp = nowTimestamp(now);
  const store = await loadMutableStore();
  let changed = false;
  const byRenewalId = Object.fromEntries(Object.entries(store.byRenewalId).map(([renewalId, record]) => {
    let recordChanged = false;
    const migrate = (decision: TransactionDecisionRef) => {
      if (decision.transactionId !== normalizedPendingId) return decision;
      changed = true;
      recordChanged = true;
      return {
        ...decision,
        transactionId: postedId,
        fingerprint: transactionFingerprint(postedTransaction),
        updatedAt: timestamp,
      };
    };
    return [renewalId, {
      ...record,
      anchors: record.anchors.map(migrate),
      exclusions: record.exclusions.map(migrate),
      ...(recordChanged ? { updatedAt: timestamp } : {}),
    }];
  }));
  if (!changed) return store;
  return saveRenewalLedgerLinkStore(
    { ...store, byRenewalId, updatedAt: timestamp },
    { pendingId: normalizedPendingId, transactionId: postedId, reason: "pending-replaced" }
  );
}

export const acceptDetectedEvidenceForRenewal = (...args: Parameters<typeof acceptDetectedEvidenceForRenewalMutation>) =>
  runRenewalLedgerLinkMutation(() => acceptDetectedEvidenceForRenewalMutation(...args));

export const removeRenewalLedgerRelationship = (...args: Parameters<typeof removeRenewalLedgerRelationshipMutation>) =>
  runRenewalLedgerLinkMutation(() => removeRenewalLedgerRelationshipMutation(...args));

export const linkTransactionToRenewal = (...args: Parameters<typeof linkTransactionToRenewalMutation>) =>
  runRenewalLedgerLinkMutation(() => linkTransactionToRenewalMutation(...args));

export const keepRenewalTrackedPrice = (...args: Parameters<typeof keepRenewalTrackedPriceMutation>) =>
  runRenewalLedgerLinkMutation(() => keepRenewalTrackedPriceMutation(...args));

export const excludeTransactionFromRenewal = (...args: Parameters<typeof excludeTransactionFromRenewalMutation>) =>
  runRenewalLedgerLinkMutation(() => excludeTransactionFromRenewalMutation(...args));

export const unlinkTransactionFromRenewal = (...args: Parameters<typeof unlinkTransactionFromRenewalMutation>) =>
  runRenewalLedgerLinkMutation(() => unlinkTransactionFromRenewalMutation(...args));

export const migratePendingTransactionDecision = (...args: Parameters<typeof migratePendingTransactionDecisionMutation>) =>
  runRenewalLedgerLinkMutation(() => migratePendingTransactionDecisionMutation(...args));
