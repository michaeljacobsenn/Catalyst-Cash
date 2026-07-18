import { useMemo, useState } from "react";

import type { Renewal } from "../../../types/index.js";
import { T } from "../../constants.js";
import { maskCurrencyText } from "../../privacyDisplay.js";
import { linkTransactionToRenewal, unlinkTransactionFromRenewal } from "../../renewalLedgerLinks/actions.js";
import { isConfirmedSpendEligible, transactionAmountCents, transactionDate, transactionId } from "../../renewalLedgerLinks/normalize.js";
import { selectRenewalLedgerMatches } from "../../renewalLedgerLinks/selectors.js";
import type { RenewalLedgerMatchResult, RenewalLedgerTransaction } from "../../renewalLedgerLinks/types.js";
import ManualEntryDialog from "../../portfolio/ManualEntryDialog.js";

interface Props {
  renewal: Renewal;
  result: RenewalLedgerMatchResult;
  privacyMode: boolean;
  onClose: () => void;
}

function transactionLabel(transaction: RenewalLedgerTransaction) {
  return String(transaction.merchantName || transaction.description || transaction.name || "Ledger charge");
}

function amountLabel(transaction: RenewalLedgerTransaction, privacyMode: boolean) {
  const amount = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(transactionAmountCents(transaction) / 100);
  return privacyMode ? maskCurrencyText(amount) : amount;
}

function isTransaction(value: RenewalLedgerTransaction | undefined): value is RenewalLedgerTransaction {
  return Boolean(value);
}

export default function RenewalLedgerLinkDrawer({ renewal, result, privacyMode, onClose }: Props) {
  const groups = useMemo(() => selectRenewalLedgerMatches(result, String(renewal.id || "")), [renewal.id, result]);
  const originalLinkedIds = useMemo(() => new Set(groups.linked.map((match) => match.transactionId)), [groups.linked]);
  const [selectedIds, setSelectedIds] = useState(() => new Set(originalLinkedIds));
  const [search, setSearch] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmRemoveAll, setConfirmRemoveAll] = useState(false);
  const [confirmReassignment, setConfirmReassignment] = useState(false);
  const query = search.trim().toLowerCase();
  const searchable = [...result.transactionsById.values()]
    .filter(isConfirmedSpendEligible)
    .filter((transaction) => !query || transactionLabel(transaction).toLowerCase().includes(query))
    .slice(0, 30);
  const changed = selectedIds.size !== originalLinkedIds.size || [...selectedIds].some((id) => !originalLinkedIds.has(id));
  const reassignedIds = [...selectedIds].filter((id) => {
    if (originalLinkedIds.has(id)) return false;
    const match = result.byTransactionId.get(id);
    return match?.state === "linked" && Boolean(match.renewalId) && match.renewalId !== String(renewal.id || "");
  });

  const toggle = (id: string) => setSelectedIds((current) => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id);
    else {
      const transaction = result.transactionsById.get(id);
      if (!transaction || !isConfirmedSpendEligible(transaction)) return current;
      next.add(id);
    }
    return next;
  });
  const apply = async () => {
    setSaving(true);
    setError(null);
    try {
      for (const id of originalLinkedIds) {
        if (selectedIds.has(id)) continue;
        const transaction = result.transactionsById.get(id);
        if (transaction) await unlinkTransactionFromRenewal({ renewalId: String(renewal.id), transaction });
      }
      for (const id of selectedIds) {
        if (originalLinkedIds.has(id)) continue;
        const transaction = result.transactionsById.get(id);
        if (!transaction || !isConfirmedSpendEligible(transaction)) {
          throw new Error("Only posted eligible Ledger charges can be linked.");
        }
        await linkTransactionToRenewal({ renewal, transaction, futureMatchingApproved: false });
      }
      onClose();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Catalyst could not save these links.");
      setSaving(false);
    }
  };
  const save = () => {
    if (originalLinkedIds.size > 0 && selectedIds.size === 0) {
      setConfirmRemoveAll(true);
      return;
    }
    if (reassignedIds.length > 0) {
      setConfirmReassignment(true);
      return;
    }
    void apply();
  };
  const renderRow = (transaction: RenewalLedgerTransaction, state: "linked" | "suggested" | "excluded" | "search") => {
    const id = transactionId(transaction);
    return (
      <label key={`${state}-${id}`} style={{ display: "grid", gridTemplateColumns: "auto minmax(0, 1fr) auto", gap: 10, alignItems: "center", minHeight: 44, color: T.text.primary }}>
        <input type="checkbox" checked={selectedIds.has(id)} onChange={() => toggle(id)} />
        <span><strong>{transactionLabel(transaction)}</strong><small style={{ display: "block", color: T.text.dim }}>{transactionDate(transaction)} · {state}</small></span>
        <span>{amountLabel(transaction, privacyMode)}</span>
      </label>
    );
  };

  return (
    <ManualEntryDialog open onClose={onClose} eyebrow="Ledger tracking" title={`Review matches for ${renewal.name}`} description="Link, unlink, or reassign posted Ledger charges." accent={T.accent.primary}>
      <div style={{ display: "grid", gap: 14, maxHeight: "70vh", overflow: "auto", paddingBottom: 76 }}>
        <section><strong>Linked charges</strong>{groups.linked.map((match) => result.transactionsById.get(match.transactionId)).filter(isTransaction).map((transaction) => renderRow(transaction, "linked"))}</section>
        <section><strong>Suggested matches</strong>{groups.suggested.map((match) => result.transactionsById.get(match.transactionId)).filter(isTransaction).map((transaction) => renderRow(transaction, "suggested"))}</section>
        <section><strong>Excluded rows</strong>{groups.excluded.map((match) => result.transactionsById.get(match.transactionId)).filter(isTransaction).map((transaction) => renderRow(transaction, "excluded"))}</section>
        <label style={{ display: "grid", gap: 6, color: T.text.secondary }}>Search for another Ledger transaction<input type="search" value={search} onChange={(event) => setSearch(event.target.value)} style={{ minHeight: 44 }} /></label>
        {query ? <section>{searchable.map((transaction) => renderRow(transaction, "search"))}</section> : null}
        {error ? <div role="alert" aria-live="polite" style={{ color: T.status.danger }}>{error} Your selections are still here.</div> : null}
      </div>
      <div style={{ position: "sticky", bottom: 0, display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, paddingTop: 10, background: T.bg.base }}>
        <button type="button" disabled={saving} onClick={onClose} style={{ minHeight: 44 }}>Cancel</button>
        <button type="button" disabled={saving || !changed} onClick={save} style={{ minHeight: 44 }}>{saving ? "Saving…" : "Save"}</button>
      </div>
      {confirmRemoveAll ? (
        <div role="alertdialog" aria-modal="true" aria-labelledby="remove-all-links-title" style={{ border: `1px solid ${T.status.danger}`, padding: 12, background: T.bg.elevated }}>
          <strong id="remove-all-links-title">Remove all Ledger links?</strong>
          <p>This expense will return to schedule estimates.</p>
          <button type="button" onClick={() => setConfirmRemoveAll(false)} style={{ minHeight: 44 }}>Keep links</button>
          <button type="button" onClick={() => { setConfirmRemoveAll(false); void apply(); }} style={{ minHeight: 44 }}>Remove all links</button>
        </div>
      ) : null}
      {confirmReassignment ? (
        <div role="alertdialog" aria-modal="true" aria-labelledby="confirm-ledger-reassignment-title" style={{ border: `1px solid ${T.status.warning}`, padding: 12, background: T.bg.elevated }}>
          <strong id="confirm-ledger-reassignment-title">Move {reassignedIds.length === 1 ? "this charge" : `${reassignedIds.length} charges`} to {renewal.name}?</strong>
          <p>{reassignedIds.length === 1 ? "It is" : "They are"} already linked to another recurring expense.</p>
          <button type="button" disabled={saving} onClick={() => setConfirmReassignment(false)} style={{ minHeight: 44 }}>Keep current expense</button>
          <button type="button" disabled={saving} onClick={() => { setConfirmReassignment(false); void apply(); }} style={{ minHeight: 44 }}>Move {reassignedIds.length === 1 ? "charge" : "charges"}</button>
        </div>
      ) : null}
    </ManualEntryDialog>
  );
}
