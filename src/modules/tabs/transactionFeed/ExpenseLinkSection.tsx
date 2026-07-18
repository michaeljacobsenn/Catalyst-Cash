import { useMemo, useState } from "react";

import type { Renewal } from "../../../types/index.js";
import BrandMark from "../../components/BrandMark.js";
import { CheckCircle2, Link2, Plus, Search } from "../../icons.js";
import type { RenewalLedgerTransactionMatch } from "../../renewalLedgerLinks/types.js";
import ExpenseReassignmentDialog from "./ExpenseReassignmentDialog";
import { expenseLinkReasonText, getExpenseLinkStatusPresentation } from "./expenseLinkPresentation";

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

function renewalCadence(renewal: Renewal) {
  return String(renewal.cadence || `${renewal.interval || 1} ${renewal.intervalUnit || "months"}`);
}

function RenewalMark({ renewal }: { renewal: Renewal }) {
  return (
    <span aria-hidden="true">
      <BrandMark
        identifier={String(renewal.name || "Recurring expense")}
        fallback={String(renewal.name || "Recurring expense")}
        kind="merchant"
        size="sm"
        allowBrandGlyphs={false}
        genericFallbackMode="bill"
      />
    </span>
  );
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
  const [pickerOpen, setPickerOpen] = useState(false);
  const [moveTarget, setMoveTarget] = useState<string | null>(null);
  const active = useMemo(() => renewals
    .filter((renewal) => renewal.id && !renewal.isCancelled && !renewal.archivedAt), [renewals]);
  const activeRenewalById = useMemo(() => new Map(active.map((renewal) => [String(renewal.id), renewal])), [active]);
  const allRenewalById = useMemo(() => new Map(
    renewals.filter((renewal) => renewal.id).map((renewal) => [String(renewal.id), renewal])
  ), [renewals]);
  const currentRenewalId = match?.state === "linked" ? match.renewalId : null;
  const currentRenewal = currentRenewalId ? allRenewalById.get(currentRenewalId) : null;
  const selectedRenewal = selectedRenewalId ? activeRenewalById.get(selectedRenewalId) : null;
  const displayedRenewal = selectedRenewal || (selectedRenewalId === currentRenewalId ? currentRenewal : null);
  const hasCompetitor = Boolean(match?.reasons.includes("competing_expense") || match?.competingRenewalIds.length);
  const suggestedRenewal = !hasCompetitor && (match?.state === "suggested" || match?.state === "estimated") && match.renewalId
    ? activeRenewalById.get(match.renewalId)
    : null;
  const query = search.trim().toLowerCase();
  const results = useMemo(() => {
    if (!query) return [];
    return active
      .filter((renewal) => String(renewal.name || "").toLowerCase().includes(query))
      .sort((left, right) => {
        const leftName = String(left.name || "").toLowerCase();
        const rightName = String(right.name || "").toLowerCase();
        const leftRank = leftName === query ? 0 : leftName.startsWith(query) ? 1 : 2;
        const rightRank = rightName === query ? 0 : rightName.startsWith(query) ? 1 : 2;
        return leftRank - rightRank || leftName.localeCompare(rightName);
      });
  }, [active, query]);
  const status = getExpenseLinkStatusPresentation({
    match,
    currentRenewalId,
    currentRenewalName: currentRenewal?.name ?? null,
    selectedRenewalId,
    selectedRenewalName: selectedRenewal?.name ?? null,
    suggestedRenewalName: suggestedRenewal?.name ?? null,
  });
  const stagedUnlink = Boolean(currentRenewalId && !selectedRenewalId);
  const stagedMove = Boolean(currentRenewalId && selectedRenewalId && selectedRenewalId !== currentRenewalId);
  const showStatusBanner = stagedUnlink
    || stagedMove
    || (!displayedRenewal && !suggestedRenewal && (match?.state === "excluded" || hasCompetitor));

  const clearSelection = () => {
    onFutureMatchingApprovedChange(false);
    onSelectedRenewalIdChange(null);
    setPickerOpen(false);
    setSearch("");
  };
  const stageRenewal = (renewalId: string) => {
    if (currentRenewalId && currentRenewalId !== renewalId) {
      setMoveTarget(renewalId);
      return;
    }
    onSelectedRenewalIdChange(renewalId);
    setPickerOpen(false);
    setSearch("");
  };
  const confirmMove = () => {
    if (!moveTarget) return;
    onSelectedRenewalIdChange(moveTarget);
    setMoveTarget(null);
    setPickerOpen(false);
    setSearch("");
  };

  if (loading) {
    return <div aria-label="Loading recurring expense links" className="txn-review-link-loading"><div className="txn-empty-shimmer" /></div>;
  }
  if (disabledReason) {
    return (
      <div className="txn-review-link-disabled" role="status">
        <Link2 aria-hidden="true" size={18} />
        <span><strong>Recurring expense linking unavailable</strong><small>{disabledReason}</small></span>
      </div>
    );
  }

  return (
    <div className="txn-review-link" data-status-tone={status.tone}>
      {showStatusBanner ? (
        <div className="txn-review-link-status" role="status" aria-live="polite">
          <span className="txn-review-link-status-icon" aria-hidden="true"><Link2 size={17} /></span>
          <span>
            <strong>{status.label}</strong>
            <small>{status.detail}</small>
          </span>
        </div>
      ) : null}

      {suggestedRenewal && selectedRenewalId !== suggestedRenewal.id ? (
        <div className="txn-review-recommendation">
          <div className="txn-review-recommendation-label">Catalyst suggestion</div>
          <button
            type="button"
            className="txn-review-expense-choice"
            aria-label={`Select suggested recurring expense ${suggestedRenewal.name}`}
            onClick={() => stageRenewal(String(suggestedRenewal.id))}
          >
            <RenewalMark renewal={suggestedRenewal} />
            <span><strong>{suggestedRenewal.name}</strong><small>{expenseLinkReasonText(match?.reasons || [])}</small></span>
            <Link2 aria-hidden="true" size={18} />
          </button>
        </div>
      ) : null}

      {displayedRenewal ? (
        <div className="txn-review-selected-expense" role="status" aria-live="polite">
          <RenewalMark renewal={displayedRenewal} />
          <span>
            <strong>{displayedRenewal.name}</strong>
            <small>{selectedRenewalId === currentRenewalId ? "Linked · counts toward tracked spending" : `Ready to link · ${renewalCadence(displayedRenewal)}`}</small>
          </span>
          <CheckCircle2 aria-label="Selected" size={19} />
        </div>
      ) : null}

      {!displayedRenewal && !suggestedRenewal && !showStatusBanner && active.length ? (
        <div className="txn-review-link-prompt">
          <strong>No confident match</strong>
          <span>Choose an expense, or create one from this charge.</span>
        </div>
      ) : null}

      {active.length ? (
        <button
          type="button"
          className="txn-review-picker-trigger"
          aria-expanded={pickerOpen}
          aria-controls="expense-link-picker"
          onClick={() => setPickerOpen((value) => !value)}
        >
          <Search aria-hidden="true" size={17} />
          {displayedRenewal || suggestedRenewal ? "Choose another expense" : "Choose an expense"}
        </button>
      ) : (
        <div className="txn-review-no-expenses">
          <strong>No recurring expenses yet</strong>
          <span>Create one from this posted charge and review its schedule before saving.</span>
        </div>
      )}

      {pickerOpen ? (
        <div id="expense-link-picker" className="txn-review-expense-picker">
          <label className="txn-review-expense-search">
            <span>Search active expenses</span>
            <span className="txn-review-expense-search-field">
              <Search aria-hidden="true" size={16} />
              <input
                autoFocus
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Type an expense name"
                aria-label="Search active expenses"
              />
            </span>
          </label>
          <div role="radiogroup" aria-label="Recurring expense link" className="txn-review-expense-results">
            {(currentRenewalId || selectedRenewalId) ? (
              <button
                type="button"
                role="radio"
                aria-checked={selectedRenewalId === null}
                className="txn-review-expense-choice"
                data-selected={String(selectedRenewalId === null)}
                onClick={clearSelection}
              >
                <span className="txn-review-expense-choice-placeholder" aria-hidden="true"><Link2 size={16} /></span>
                <span><strong>No recurring expense</strong><small>Keep this charge unlinked</small></span>
                {selectedRenewalId === null ? <CheckCircle2 aria-label="Selected" size={19} /> : <span aria-hidden="true" />}
              </button>
            ) : null}
            {query ? (
              <>
                {results.map((renewal) => {
                  const selected = selectedRenewalId === renewal.id;
                  return (
                    <button
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      className="txn-review-expense-choice"
                      data-selected={String(selected)}
                      key={renewal.id}
                      onClick={() => stageRenewal(String(renewal.id))}
                    >
                      <RenewalMark renewal={renewal} />
                      <span><strong>{renewal.name}</strong><small>{renewalCadence(renewal)}</small></span>
                      {selected ? <CheckCircle2 aria-label="Selected" size={19} /> : <span aria-hidden="true" />}
                    </button>
                  );
                })}
                {!results.length ? <div role="status" className="txn-review-expense-empty">No active expense matches “{search.trim()}.”</div> : null}
              </>
            ) : (
              <div className="txn-review-expense-hint">Type a name to keep the list focused.</div>
            )}
          </div>
        </div>
      ) : null}

      {selectedRenewal ? (
        <div className="txn-review-scope">
          <div><strong>Scope</strong><span>{futureMatchingApproved ? "This charge and future matches" : "This charge only"}</span></div>
          <label>
            <input
              className="txn-expense-link-checkbox"
              type="checkbox"
              checked={futureMatchingApproved}
              onChange={(event) => onFutureMatchingApprovedChange(event.target.checked)}
            />
            <span><strong>Also link future matching charges</strong><small>Only the same merchant, payment source, and billing pattern. Ambiguous charges stay unlinked.</small></span>
          </label>
        </div>
      ) : null}

      {!selectedRenewalId && !stagedUnlink ? (
        <button type="button" className="txn-review-create-expense" onClick={onCreateExpense}>
          <Plus aria-hidden="true" size={17} />
          <span><strong>Create expense from this transaction</strong><small>Continue in Cash Flow with this evidence</small></span>
        </button>
      ) : null}

      {moveTarget && currentRenewalId ? (
        <ExpenseReassignmentDialog
          currentName={String(currentRenewal?.name || "previous expense")}
          targetName={String(activeRenewalById.get(moveTarget)?.name || "selected expense")}
          onCancel={() => setMoveTarget(null)}
          onConfirm={confirmMove}
        />
      ) : null}
    </div>
  );
}
