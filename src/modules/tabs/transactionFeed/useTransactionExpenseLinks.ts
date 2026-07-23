import { useCallback, useEffect, useMemo, useState } from "react";

import type { BankAccount, Card, Renewal } from "../../../types/index.js";
import { linkTransactionToRenewal, unlinkTransactionFromRenewal } from "../../renewalLedgerLinks/actions.js";
import { isConfirmedSpendEligible } from "../../renewalLedgerLinks/normalize.js";
import { useRenewalLedgerLinks } from "../../renewalLedgerLinks/useRenewalLedgerLinks.js";
import { buildDetectedSubscriptionDraft } from "../renewals/detectedSubscriptionDraft.js";
import { buildSingleTransactionEvidenceSeed } from "./expenseLinkPresentation.js";
import type { TransactionRecord } from "./types.js";

interface ToastApi {
  success?: (message: string) => void;
}

export function useTransactionExpenseLinks({
  navigationLedgerFilter,
  scopeActive = true,
  transactions,
  renewals,
  cards,
  bankAccounts,
  navTo,
  toast,
}: {
  navigationLedgerFilter: unknown;
  scopeActive?: boolean;
  transactions: TransactionRecord[];
  renewals: Renewal[];
  cards: Card[];
  bankAccounts: BankAccount[];
  navTo: (tab: "cashflow", state: Record<string, unknown>) => void;
  toast?: ToastApi | undefined;
}) {
  const hasNavigationFilter = navigationLedgerFilter !== null && navigationLedgerFilter !== undefined;
  const requestedFilter = navigationLedgerFilter && typeof navigationLedgerFilter === "object" && (navigationLedgerFilter as { type?: unknown }).type === "expense"
    ? navigationLedgerFilter as { type: "expense"; renewalId: string }
    : null;
  const [filter, setFilter] = useState<{ type: "expense"; renewalId: string } | null>(() =>
    scopeActive ? requestedFilter : null
  );
  const links = useRenewalLedgerLinks(renewals);

  useEffect(() => {
    if (!scopeActive) {
      setFilter(null);
      return;
    }
    // A concrete Ledger request owns the scoped mode. A reward-review request
    // therefore clears an older expense scope; null cleanup is ignored after
    // the destination has consumed the request.
    if (!hasNavigationFilter) return;
    setFilter(requestedFilter?.renewalId ? requestedFilter : null);
  }, [hasNavigationFilter, requestedFilter?.renewalId, scopeActive]);

  const relationshipTransactionIds = useMemo(() => {
    if (!filter?.renewalId) return null;
    return new Set((links.matches.byRenewalId.get(filter.renewalId) || []).map((match) => match.transactionId));
  }, [filter?.renewalId, links.matches]);
  const transactionsWithMetadata = useMemo(() => transactions.map((transaction) => {
    const match = transaction.id ? links.matches.byTransactionId.get(transaction.id) : null;
    const linkedRenewal = match?.state === "linked" && match.renewalId
      ? renewals.find((renewal) => renewal.id === match.renewalId)
      : null;
    return linkedRenewal ? { ...transaction, linkedRenewalName: linkedRenewal.name } : transaction;
  }), [links.matches, renewals, transactions]);
  const filteredTransactions = relationshipTransactionIds
    ? transactionsWithMetadata.filter((transaction) => transaction.id && relationshipTransactionIds.has(transaction.id))
    : transactionsWithMetadata;

  const saveLink = useCallback(async (
    transaction: TransactionRecord,
    renewalId: string | null,
    futureMatchingApproved: boolean
  ) => {
    if (!isConfirmedSpendEligible(transaction)) throw new Error("Only posted debit transactions can be linked to an expense.");
    const currentMatch = transaction.id ? links.matches.byTransactionId.get(transaction.id) : null;
    if (renewalId) {
      const renewal = renewals.find((item) => item.id === renewalId);
      if (!renewal) throw new Error("That expense is no longer available.");
      await linkTransactionToRenewal({ renewal, transaction, futureMatchingApproved });
      toast?.success?.("Recurring expense link updated");
    } else if (currentMatch?.state === "linked" && currentMatch.renewalId) {
      await unlinkTransactionFromRenewal({ renewalId: currentMatch.renewalId, transaction });
      toast?.success?.("Transaction unlinked from expense");
    }
  }, [links.matches, renewals, toast]);
  const createExpense = useCallback((transaction: TransactionRecord) => {
    const evidence = buildSingleTransactionEvidenceSeed(transaction);
    const draft = buildDetectedSubscriptionDraft(evidence, cards, bankAccounts);
    if (draft) navTo("cashflow", { cashflowView: "renewals", renewalDraft: draft, renewalEvidence: evidence, ts: Date.now() });
  }, [bankAccounts, cards, navTo]);

  return {
    links,
    active: Boolean(filter?.renewalId),
    title: filter ? `${renewals.find((renewal) => renewal.id === filter.renewalId)?.name || "Expense"} Ledger charges · ${filteredTransactions.length}` : "",
    transactions: filteredTransactions,
    count: filter ? filteredTransactions.length : 0,
    exit: () => setFilter(null),
    matchFor: (transactionId?: string | null) => transactionId ? links.matches.byTransactionId.get(transactionId) || null : null,
    saveLink,
    createExpense,
  };
}
