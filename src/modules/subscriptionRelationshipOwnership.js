import { matchRenewalLedgerTransactions } from "./renewalLedgerLinks/matcher.js";

/**
 * Matcher-derived ownership of ledger transactions by existing tracked
 * expenses. Detection suppression must use this — not raw anchor overlap — so
 * that charges confidently claimed by an approved matching rule can never
 * resurface as duplicate "new subscription" suggestions, while uncertain
 * (merely suggested) evidence never hides a genuinely new subscription.
 */
export function buildSubscriptionRelationshipOwnership({
  relationshipStore = null,
  existingRenewals = [],
  transactions = [],
} = {}) {
  const ownedTransactionIds = new Set();
  if (relationshipStore && Object.keys(relationshipStore.byRenewalId || {}).length > 0) {
    const result = matchRenewalLedgerTransactions({
      store: relationshipStore,
      renewals: existingRenewals || [],
      transactions: transactions || [],
    });
    for (const [transactionId, match] of result.byTransactionId) {
      if (match.state === "linked" || match.state === "excluded") {
        ownedTransactionIds.add(String(transactionId));
      }
    }
  }
  return {
    ownedTransactionIds,
    ownsTransaction(transactionId) {
      return ownedTransactionIds.has(String(transactionId || ""));
    },
    suggestionIsOwned(candidate) {
      const ids = Array.isArray(candidate?.transactionIds) ? candidate.transactionIds : [];
      return ids.some((id) => ownedTransactionIds.has(String(id || "")));
    },
  };
}
