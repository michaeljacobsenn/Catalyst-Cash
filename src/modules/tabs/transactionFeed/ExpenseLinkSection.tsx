import { useMemo, useState } from "react";

import type { Renewal } from "../../../types/index.js";
import { T } from "../../constants.js";
import type { RenewalLedgerTransactionMatch } from "../../renewalLedgerLinks/types.js";
import { expenseLinkReasonText } from "./expenseLinkPresentation.js";

interface Props {
  renewals: Renewal[];
  match: RenewalLedgerTransactionMatch | null;
  selectedRenewalId: string | null;
  futureMatchingApproved: boolean;
  onSelectedRenewalIdChange: (renewalId: string | null) => void;
  onFutureMatchingApprovedChange: (approved: boolean) => void;
  onCreateExpense: () => void;
  loading?: boolean;
  disabledReason?: string | null;
}

export default function ExpenseLinkSection({
  renewals,
  match,
  selectedRenewalId,
  futureMatchingApproved,
  onSelectedRenewalIdChange,
  onFutureMatchingApprovedChange,
  onCreateExpense,
  loading = false,
  disabledReason = null,
}: Props) {
  const [search, setSearch] = useState("");
  const [moveTarget, setMoveTarget] = useState<string | null>(null);
  const linkedRenewalId = match?.state === "linked" ? match.renewalId : null;
  const active = useMemo(() => {
    const query = search.trim().toLowerCase();
    return renewals
      .filter((renewal) => renewal.id && !renewal.isCancelled && !renewal.archivedAt)
      .filter((renewal) => !query || String(renewal.name || "").toLowerCase().includes(query));
  }, [renewals, search]);
  const suggested = match?.state === "suggested"
    ? renewals.find((renewal) => renewal.id === match.renewalId)
    : null;
  const selectRenewal = (renewalId: string) => {
    if (linkedRenewalId && linkedRenewalId !== renewalId) {
      setMoveTarget(renewalId);
      return;
    }
    onSelectedRenewalIdChange(renewalId);
  };

  if (loading) {
    return <section className="txn-filter-panel" aria-label="Loading recurring expense links"><div className="txn-empty-shimmer" style={{ height: 96 }} /></section>;
  }
  if (disabledReason) {
    return (
      <section className="txn-filter-panel" aria-labelledby="expense-link-section-title">
        <div className="txn-filter-section">
          <div id="expense-link-section-title" className="txn-filter-label-row"><span>Recurring expense</span></div>
          <p role="status" style={{ color: T.text.secondary }}>{disabledReason}</p>
        </div>
      </section>
    );
  }

  return (
    <section className="txn-filter-panel" aria-labelledby="expense-link-section-title">
      <div className="txn-filter-section">
        <div id="expense-link-section-title" className="txn-filter-label-row"><span>Recurring expense</span></div>
        <p style={{ margin: 0, color: T.text.secondary, fontSize: 12 }}>
          {linkedRenewalId ? "Linked" : suggested ? "Suggested" : "Not linked"}
          {match?.reasons?.length ? ` · ${expenseLinkReasonText(match.reasons)}` : ""}
        </p>
        {suggested ? (
          <button type="button" className="txn-filter-select-button" onClick={() => selectRenewal(String(suggested.id))}>
            <span><strong>{suggested.name}</strong><small>{expenseLinkReasonText(match?.reasons || []) || "Best deterministic match"}</small></span>
          </button>
        ) : null}
        <label className="txn-date-field">
          <span>Search active expenses</span>
          <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search expenses" />
        </label>
        <div role="radiogroup" aria-label="Recurring expense link" style={{ display: "grid", gap: 6 }}>
          <button
            type="button"
            role="radio"
            aria-checked={selectedRenewalId === null}
            className="txn-filter-select-button"
            data-active={String(selectedRenewalId === null)}
            onClick={() => onSelectedRenewalIdChange(null)}
          >
            <span><strong>No recurring expense</strong><small>Keep this charge unlinked</small></span>
          </button>
          {active.map((renewal) => (
            <button
              type="button"
              role="radio"
              aria-checked={selectedRenewalId === renewal.id}
              className="txn-filter-select-button"
              data-active={String(selectedRenewalId === renewal.id)}
              key={renewal.id}
              onClick={() => selectRenewal(String(renewal.id))}
            >
              <span><strong>{renewal.name}</strong><small>{renewal.cadence || `${renewal.interval || 1} ${renewal.intervalUnit || "months"}`}</small></span>
            </button>
          ))}
        </div>
        <button type="button" className="txn-filter-select-button" onClick={onCreateExpense}>
          <span><strong>Create expense from this transaction</strong><small>Continue in Cash Flow with this evidence</small></span>
        </button>
        <div style={{ color: T.text.secondary, fontSize: 12 }}><strong>Scope:</strong> This charge only</div>
        <label style={{ display: "flex", gap: 10, alignItems: "center", minHeight: 44, color: T.text.primary }}>
          <input
            type="checkbox"
            checked={futureMatchingApproved}
            onChange={(event) => onFutureMatchingApprovedChange(event.target.checked)}
          />
          Also link future matching charges
        </label>
        {moveTarget ? (
          <div className="txn-expense-link-confirm-backdrop">
            <div role="alertdialog" aria-modal="true" aria-labelledby="move-expense-link-title" className="txn-expense-link-confirm">
              <strong id="move-expense-link-title">Move this charge to another expense?</strong>
              <p>Its current expense will keep its other linked charges.</p>
              <div>
                <button type="button" autoFocus className="txn-transaction-review-cancel" onClick={() => setMoveTarget(null)}>Cancel</button>
                <button type="button" className="txn-transaction-review-save" onClick={() => { onSelectedRenewalIdChange(moveTarget); setMoveTarget(null); }}>Move charge</button>
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </section>
  );
}
