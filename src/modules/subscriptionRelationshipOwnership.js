import { renewalAllowsFutureMatching } from "./renewalLedgerLinks/futureMatching.js";
import { matchRenewalLedgerTransactions } from "./renewalLedgerLinks/matcher.js";

function transactionIdsFor(candidate) {
  return [...new Set((Array.isArray(candidate?.transactionIds) ? candidate.transactionIds : [])
    .map((id) => String(id || "").trim())
    .filter(Boolean))];
}

/**
 * A recurring suggestion is owned only when every supporting transaction is
 * unambiguously linked to one active expense. Partial, excluded, competing,
 * stale, or inactive evidence stays visible for review.
 */
export function buildSubscriptionRelationshipOwnership({
  relationshipStore = null,
  existingRenewals = [],
  transactions = [],
} = {}) {
  const ownedTransactionIds = new Set();
  const relationshipIds = new Set(Object.keys(relationshipStore?.byRenewalId || {}));
  const activeRenewalById = new Map((existingRenewals || [])
    .filter(renewalAllowsFutureMatching)
    .map((renewal) => [String(renewal.id || ""), renewal]));
  const result = relationshipIds.size > 0
    ? matchRenewalLedgerTransactions({
        store: relationshipStore,
        renewals: existingRenewals || [],
        transactions: transactions || [],
      })
    : null;

  for (const [transactionId, match] of result?.byTransactionId || []) {
    if (
      match.state === "linked" &&
      match.renewalId &&
      relationshipIds.has(match.renewalId) &&
      activeRenewalById.has(match.renewalId) &&
      match.competingRenewalIds.length === 0
    ) {
      ownedTransactionIds.add(String(transactionId));
    }
  }

  const classifySuggestion = (candidate) => {
    const ids = transactionIdsFor(candidate);
    if (ids.length === 0 || !result) return null;
    const matches = ids.map((id) => result.byTransactionId.get(id));
    const linkedOwners = matches.flatMap((match) => (
      match?.state === "linked" &&
      match.renewalId &&
      relationshipIds.has(match.renewalId) &&
      activeRenewalById.has(match.renewalId) &&
      match.competingRenewalIds.length === 0
        ? [match.renewalId]
        : []
    ));
    const ownerIds = new Set(linkedOwners);
    if (linkedOwners.length === ids.length && ownerIds.size === 1) {
      const renewalId = linkedOwners[0];
      return { state: "owned", renewalId, reasons: ["all_evidence_linked"] };
    }
    const relationshipTouched = matches.some((match) => [
      match?.renewalId,
      ...(match?.competingRenewalIds || []),
    ].some((renewalId) => Boolean(renewalId && relationshipIds.has(renewalId))));
    if (!relationshipTouched) return null;
    if (ownerIds.size === 1) {
      const renewalId = linkedOwners[0];
      const renewal = activeRenewalById.get(renewalId);
      return {
        state: "review",
        renewalId,
        renewalName: String(renewal?.name || "this expense"),
        reasons: ["partial_evidence_linked"],
      };
    }
    return {
      state: "unresolved",
      renewalId: "",
      renewalName: "saved Ledger decisions",
      reasons: ["relationship_conflict"],
    };
  };

  return {
    ownedTransactionIds,
    ownsTransaction(transactionId) {
      return ownedTransactionIds.has(String(transactionId || ""));
    },
    classifySuggestion,
    suggestionIsOwned(candidate) {
      return classifySuggestion(candidate)?.state === "owned";
    },
  };
}
