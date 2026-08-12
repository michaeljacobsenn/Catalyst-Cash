import type { Renewal } from "../../types/index.js";

import {
  futureMatchingRuleNeedsReview,
  hasOpenFutureMatchingPeriod,
  resolveFutureMatchingRule,
  withFutureMatchingApproved,
  withFutureMatchingClosed,
} from "./futureMatching.js";
import { assessRenewalFutureMatchingSelection } from "./futureMatchingReview.js";
import { matchRenewalLedgerTransactions } from "./matcher.js";
import {
  decisionFor,
  loadMutableStore,
  nowTimestamp,
  removeTransactionOwnership,
  withoutDecision,
} from "./mutationSupport.js";
import {
  isConfirmedSpendEligible,
  transactionAmountCents,
  transactionDate,
  transactionId,
  transactionMerchantEntityId,
  transactionMerchantKey,
} from "./normalize.js";
import {
  runRenewalLedgerLinkMutation,
  saveRenewalLedgerLinkStore,
} from "./storage.js";
import type {
  RenewalLedgerLinkRecord,
  RenewalLedgerLinkStoreV1,
  RenewalLedgerTransaction,
} from "./types.js";

export interface RenewalLedgerSelectionInput {
  renewal: Renewal;
  transactions: RenewalLedgerTransaction[];
  /** The exact set of transaction IDs the user wants linked after saving. */
  selectedIds: Iterable<string>;
  /** The linked IDs the drawer displayed; deselections are honored only for IDs the user actually saw. */
  reviewedLinkedIds: Iterable<string>;
  /** Render-time owner for each newly selected row. Missing entries mean the row was reviewed as unowned. */
  reviewedOwnerRenewalIds?: Readonly<Record<string, string | null | undefined>>;
  approveFutureMatching: boolean;
  now?: string;
}

function buildNewRelationship(
  renewal: Renewal,
  added: RenewalLedgerTransaction[],
  timestamp: string
): RenewalLedgerLinkRecord {
  const renewalId = String(renewal.id || "").trim();
  const anchorDate = added.map(transactionDate).filter(Boolean).sort().at(-1);
  const [firstAdded] = added;
  const firstAmount = firstAdded ? transactionAmountCents(firstAdded) : 0;
  return {
    renewalId,
    mode: "manual_only",
    futureMatchingApproved: false,
    merchantKeys: [...new Set(added.map(transactionMerchantKey).filter(Boolean))],
    merchantEntityIds: [...new Set(added.map(transactionMerchantEntityId).filter(Boolean))],
    cadence: {
      interval: Math.max(1, Number(renewal.interval) || 1),
      intervalUnit: String(renewal.intervalUnit || "months"),
      ...(anchorDate ? { anchorDate } : {}),
      dayWindow: 3,
    },
    amountPolicy: {
      expectedCycleCents: Math.max(1, Math.round(Number(renewal.amount) * 100) || firstAmount),
      behavior: "fixed",
      toleranceCents: Math.max(200, Math.round(Number(renewal.amount) * 15) || 200),
    },
    anchors: [],
    exclusions: [],
    priceReviewDismissals: [],
    provenance: "manual",
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

async function applyRenewalLedgerSelectionMutation({
  renewal,
  transactions,
  selectedIds,
  reviewedLinkedIds,
  reviewedOwnerRenewalIds = {},
  approveFutureMatching,
  now,
}: RenewalLedgerSelectionInput) {
  const renewalId = String(renewal.id || "").trim();
  if (!renewalId) throw new Error("A stable renewal ID is required");
  const timestamp = nowTimestamp(now);
  const today = timestamp.slice(0, 10);
  const selected = new Set([...selectedIds].map(String).filter(Boolean));
  const reviewed = new Set([...reviewedLinkedIds].map(String).filter(Boolean));
  const store = await loadMutableStore();

  const transactionsById = new Map<string, RenewalLedgerTransaction>();
  for (const transaction of transactions) {
    const id = transactionId(transaction);
    if (id) transactionsById.set(id, transaction);
  }

  // The store, not the caller, decides what is currently linked: deselections
  // are honored only when this authoritative state agrees the entry is linked
  // to this expense AND the drawer actually displayed it to the user.
  const authoritative = matchRenewalLedgerTransactions({ store, renewals: [renewal], transactions });
  const authoritativeLinked = new Set(
    (authoritative.byRenewalId.get(renewalId) || [])
      .filter((match) => match.state === "linked" && match.renewalId === renewalId)
      .map((match) => match.transactionId)
  );

  const addIds = [...selected].filter((id) => !authoritativeLinked.has(id));
  const removeIds = [...authoritativeLinked].filter((id) => reviewed.has(id) && !selected.has(id));

  for (const id of addIds) {
    const match = authoritative.byTransactionId.get(id);
    const currentOwner = match?.state === "linked" && match.renewalId
      ? String(match.renewalId)
      : null;
    const reviewedOwner = Object.prototype.hasOwnProperty.call(reviewedOwnerRenewalIds, id)
      ? String(reviewedOwnerRenewalIds[id] || "") || null
      : null;
    if (currentOwner !== reviewedOwner) {
      throw new Error("Ledger ownership changed after review. Reopen the expense and confirm the current owner.");
    }
  }

  const added: RenewalLedgerTransaction[] = [];
  for (const id of addIds) {
    const transaction = transactionsById.get(id);
    if (!transaction || !isConfirmedSpendEligible(transaction)) {
      throw new Error("Only posted Ledger debits or outgoing transfers can be linked.");
    }
    added.push(transaction);
  }

  let byRenewalId: RenewalLedgerLinkStoreV1["byRenewalId"] = store.byRenewalId;
  for (const transaction of added) {
    byRenewalId = removeTransactionOwnership({ ...store, byRenewalId }, transaction);
  }

  let record = byRenewalId[renewalId];
  if (!record) {
    if (added.length === 0) throw new Error("Select at least one posted charge to start Ledger tracking.");
    record = buildNewRelationship(renewal, added, timestamp);
  }

  for (const transaction of added) {
    record = {
      ...record,
      merchantKeys: [...new Set([...record.merchantKeys, transactionMerchantKey(transaction)].filter(Boolean))],
      merchantEntityIds: [...new Set([...record.merchantEntityIds, transactionMerchantEntityId(transaction)].filter(Boolean))],
      cadence: {
        ...record.cadence,
        anchorDate: record.cadence.anchorDate || transactionDate(transaction),
      },
      anchors: [...record.anchors, decisionFor(transaction, "confirmed", "manual", timestamp)],
    };
  }
  for (const id of removeIds) {
    const transaction = transactionsById.get(id) || authoritative.transactionsById.get(id);
    if (!transaction) continue;
    // Anchored history loses its anchor; auto-linked history had none. Both
    // gain an exclusion so the approved rule cannot silently relink them.
    const cleared = withoutDecision(record, transaction);
    record = {
      ...cleared,
      exclusions: [...cleared.exclusions, decisionFor(transaction, "excluded", "manual", timestamp)],
    };
  }

  if (approveFutureMatching) {
    const approvalNeeded = !hasOpenFutureMatchingPeriod(record) ||
      futureMatchingRuleNeedsReview(record, renewal);
    record = { ...record, mode: "confirmed_series" };
    if (approvalNeeded) {
      const selectedTransactions = [...selected]
        .map((id) => transactionsById.get(id))
        .filter((transaction): transaction is RenewalLedgerTransaction => Boolean(transaction))
        .sort((left, right) => transactionDate(right).localeCompare(transactionDate(left)));
      if (selectedTransactions.length !== selected.size) {
        throw new Error("Every selected charge must be available before automatic matching can be approved.");
      }
      const assessment = assessRenewalFutureMatchingSelection({
        renewal,
        transactions: selectedTransactions,
        relationship: record,
      });
      if (!assessment.eligible || !assessment.basis) throw new Error(assessment.message);
      record = withFutureMatchingApproved(record, {
        renewal,
        startDate: today,
        now: timestamp,
        basis: assessment.basis,
      });
    }
  } else {
    const rule = resolveFutureMatchingRule(record, renewal);
    if (rule && rule.state === "on") {
      record = withFutureMatchingClosed(record, { renewal, endDate: today, closedBy: "user_disabled", now: timestamp });
    }
  }

  record = { ...record, updatedAt: timestamp };
  return saveRenewalLedgerLinkStore(
    { ...store, byRenewalId: { ...byRenewalId, [renewalId]: record }, updatedAt: timestamp },
    {
      renewalId,
      reason: "selection-applied",
      linked: addIds.length,
      unlinked: removeIds.length,
      futureMatching: approveFutureMatching,
    }
  );
}

export const applyRenewalLedgerSelection = (...args: Parameters<typeof applyRenewalLedgerSelectionMutation>) =>
  runRenewalLedgerLinkMutation(() => applyRenewalLedgerSelectionMutation(...args));
