import type { Renewal } from "../../types/index.js";

import { db } from "../utils.js";

import {
  automaticAcceptanceConflicts,
  INACTIVE_RENEWAL_MESSAGE,
  loadEligiblePersistedRenewal,
  renewalLinkingRevision,
} from "./automaticAcceptanceGuard.js";

import {
  futureMatchingRuleNeedsReview,
  hasOpenFutureMatchingPeriod,
  renewalAllowsFutureMatching,
  resolveFutureMatchingRule,
  withFutureMatchingApproved,
  withFutureMatchingClosed,
} from "./futureMatching.js";
import { assessRenewalFutureMatchingSelection } from "./futureMatchingReview.js";
import { buildRelationshipFromEvidence } from "./relationshipBuilder.js";
import {
  containsRelationshipEvidence,
  decisionFor,
  hasSameExactAnchorEvidence,
  loadMutableStore,
  nowTimestamp,
  removeTransactionOwnership,
} from "./mutationSupport.js";
import {
  isConfirmedSpendEligible,
  transactionAmountCents,
  transactionDate,
  transactionFingerprint,
  transactionId,
  transactionMerchantEntityId,
  transactionMerchantKey,
} from "./normalize.js";
import {
  runRenewalLedgerLinkMutation,
  saveRenewalLedgerLinkStore,
} from "./storage.js";
import type {
  DetectedRenewalSuggestion,
  PriceReviewDismissalRef,
  RenewalLedgerLinkRecord,
  RenewalLedgerTransaction,
  TransactionDecisionOrigin,
  TransactionDecisionRef,
} from "./types.js";

export { buildRelationshipFromEvidence };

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
  acceptanceOrigin = "user",
  now,
}: {
  renewal: Renewal;
  suggestion: DetectedRenewalSuggestion;
  transactions: RenewalLedgerTransaction[];
  renewals?: Renewal[];
  approveFuture?: boolean;
  acceptanceOrigin?: "user" | "automatic_strong_match";
  now?: string;
}) {
  if (!renewalAllowsFutureMatching(renewal)) throw new Error(INACTIVE_RENEWAL_MESSAGE);
  const renewalId = String(renewal.id || "").trim();
  const authoritativeRenewal = await loadEligiblePersistedRenewal(renewalId);
  const authoritativeRevision = renewalLinkingRevision(authoritativeRenewal);
  const timestamp = nowTimestamp(now);
  const incoming = buildRelationshipFromEvidence({
    renewal: authoritativeRenewal,
    suggestion,
    transactions,
    approveFuture,
    acceptanceOrigin,
    now: timestamp,
  });
  const store = await loadMutableStore();
  const reviewedIds = new Set(suggestion.transactionIds);
  const reviewed = transactions.filter((transaction) => reviewedIds.has(transactionId(transaction)));
  let byRenewalId = store.byRenewalId;
  for (const transaction of transactions) {
    if (reviewedIds.has(transactionId(transaction))) {
      byRenewalId = removeTransactionOwnership({ ...store, byRenewalId }, transaction);
    }
  }
  const previous = byRenewalId[incoming.renewalId];
  const incomingBasis = incoming.futureMatching?.periods.at(-1)?.basis;
  let merged: RenewalLedgerLinkRecord;
  if (!previous) {
    merged = incoming;
  } else {
    merged = {
      ...previous,
      mode: incomingBasis ? "confirmed_series" : previous.mode,
      merchantKeys: [...new Set([...previous.merchantKeys, ...incoming.merchantKeys])],
      merchantEntityIds: [...new Set([...previous.merchantEntityIds, ...incoming.merchantEntityIds])],
      cadence: incoming.cadence,
      amountPolicy: incoming.amountPolicy,
      anchors: [...previous.anchors, ...incoming.anchors],
      updatedAt: timestamp,
    };
    if (incomingBasis) {
      merged = withFutureMatchingApproved(merged, {
        renewal: authoritativeRenewal,
        startDate: incoming.cadence.anchorDate || timestamp.slice(0, 10),
        openedBy: acceptanceOrigin === "automatic_strong_match" ? "detected_auto_match" : "user_approval",
        now: timestamp,
        basis: incomingBasis,
      });
    }
  }
  byRenewalId = { ...byRenewalId, [incoming.renewalId]: merged };
  const latestRenewal = await loadEligiblePersistedRenewal(renewalId);
  if (renewalLinkingRevision(latestRenewal) !== authoritativeRevision) {
    throw new Error("The expense changed while Ledger links were being saved. Review it again.");
  }
  if (acceptanceOrigin === "automatic_strong_match") {
    const persistedRenewals = await db.get("renewals");
    if (!Array.isArray(persistedRenewals)) {
      throw new Error("The expense changed while Ledger links were being saved. Review it again.");
    }
    const authoritativeRenewals = persistedRenewals.filter(
      (candidate): candidate is Renewal => Boolean(candidate && typeof candidate === "object")
    );
    const persistedTarget = authoritativeRenewals.find((candidate) => String(candidate.id || "") === renewalId);
    if (!persistedTarget || renewalLinkingRevision(persistedTarget) !== authoritativeRevision) {
      throw new Error("The expense changed while Ledger links were being saved. Review it again.");
    }
    if (automaticAcceptanceConflicts(store, incoming.renewalId, reviewed, authoritativeRenewals)) {
      throw new Error("Automatic matching stopped because Ledger decisions changed. Review this suggestion before linking it.");
    }
  }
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

async function setRenewalFutureMatchingMutation({
  renewal,
  approved,
  evidenceTransaction,
  now,
}: {
  renewal: Renewal;
  approved: boolean;
  evidenceTransaction?: RenewalLedgerTransaction;
  now?: string;
}) {
  const renewalId = String(renewal.id || "").trim();
  if (!renewalId) throw new Error("A stable renewal ID is required");
  const timestamp = nowTimestamp(now);
  const store = await loadMutableStore();
  const previous = store.byRenewalId[renewalId];
  if (!previous) throw new Error("The linked expense relationship is unavailable");
  const today = timestamp.slice(0, 10);
  let record = previous;
  if (approved) {
    const approvalNeeded = !hasOpenFutureMatchingPeriod(previous) ||
      futureMatchingRuleNeedsReview(previous, renewal);
    if (approvalNeeded) {
      const assessment = assessRenewalFutureMatchingSelection({
        renewal,
        transactions: evidenceTransaction ? [evidenceTransaction] : [],
        relationship: previous,
      });
      if (!assessment.eligible || !assessment.basis) throw new Error(assessment.message);
      record = withFutureMatchingApproved(previous, {
        renewal,
        startDate: today,
        now: timestamp,
        basis: assessment.basis,
      });
    }
  } else {
    const rule = resolveFutureMatchingRule(previous, renewal);
    if (rule && rule.state === "on") {
      record = withFutureMatchingClosed(previous, { renewal, endDate: today, closedBy: "user_disabled", now: timestamp });
    }
  }
  if (record === previous) return store;
  return saveRenewalLedgerLinkStore(
    { ...store, byRenewalId: { ...store.byRenewalId, [renewalId]: record }, updatedAt: timestamp },
    { renewalId, reason: approved ? "future-matching-approved" : "future-matching-disabled" }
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
  if (!isConfirmedSpendEligible(transaction)) {
    throw new Error("Only posted Ledger debits or outgoing transfers can be linked.");
  }
  const timestamp = nowTimestamp(now);
  const store = await loadMutableStore();
  const byRenewalId = removeTransactionOwnership(store, transaction);
  const previous = byRenewalId[renewalId];
  const merchantKey = transactionMerchantKey(transaction);
  const merchantEntityId = transactionMerchantEntityId(transaction);
  let record: RenewalLedgerLinkRecord = previous
    ? {
        ...previous,
        mode: futureMatchingApproved ? "confirmed_series" : previous.mode,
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
        futureMatchingApproved: false,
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
  if (futureMatchingApproved && (
    !hasOpenFutureMatchingPeriod(record) ||
    futureMatchingRuleNeedsReview(record, renewal)
  )) {
    const assessment = assessRenewalFutureMatchingSelection({
      renewal,
      transactions: [transaction],
      relationship: record,
    });
    if (!assessment.eligible || !assessment.basis) throw new Error(assessment.message);
    record = withFutureMatchingApproved(record, {
      renewal,
      startDate: transactionDate(transaction) || timestamp.slice(0, 10),
      now: timestamp,
      basis: assessment.basis,
    });
  }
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

export const setRenewalFutureMatching = (...args: Parameters<typeof setRenewalFutureMatchingMutation>) =>
  runRenewalLedgerLinkMutation(() => setRenewalFutureMatchingMutation(...args));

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
