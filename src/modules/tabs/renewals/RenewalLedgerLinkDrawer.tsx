import { useMemo, useState, type CSSProperties, type ReactNode } from "react";

import type { Renewal } from "../../../types/index.js";
import { Button } from "../../components/Button.js";
import { T } from "../../constants.js";
import { AlertCircle, CheckCircle2, Link2, Search } from "../../icons.js";
import { maskCurrencyText } from "../../privacyDisplay.js";
import {
  linkTransactionToRenewal,
  removeRenewalLedgerRelationship,
  unlinkTransactionFromRenewal,
} from "../../renewalLedgerLinks/actions.js";
import {
  isConfirmedSpendEligible,
  transactionAmountCents,
  transactionDate,
  transactionId,
} from "../../renewalLedgerLinks/normalize.js";
import { selectRenewalLedgerMatches } from "../../renewalLedgerLinks/selectors.js";
import type {
  RenewalLedgerMatchResult,
  RenewalLedgerTransaction,
  RenewalLedgerTransactionMatch,
} from "../../renewalLedgerLinks/types.js";
import ManualEntryDialog from "../../portfolio/ManualEntryDialog.js";

import RenewalLedgerDecisionDialog from "./RenewalLedgerDecisionDialog.js";
import RenewalLedgerViewAction from "./RenewalLedgerViewAction.js";
import "./RenewalLedgerLinkDrawer.css";

interface Props {
  renewal: Renewal;
  result: RenewalLedgerMatchResult;
  privacyMode: boolean;
  onClose: () => void;
  onViewLedger: () => void;
}

interface TransactionRow {
  match: RenewalLedgerTransactionMatch;
  transaction: RenewalLedgerTransaction;
}

function transactionLabel(transaction: RenewalLedgerTransaction) {
  return String(transaction.merchantName || transaction.description || transaction.name || "Ledger charge");
}

function amountLabel(transaction: RenewalLedgerTransaction, privacyMode: boolean) {
  const amount = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(transactionAmountCents(transaction) / 100);
  return privacyMode ? maskCurrencyText(amount) : amount;
}

function dateLabel(transaction: RenewalLedgerTransaction) {
  const value = transactionDate(transaction);
  if (!value) return "Date unavailable";
  const parsed = new Date(`${value}T12:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return value;
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(parsed);
}

function isTransaction(value: RenewalLedgerTransaction | undefined): value is RenewalLedgerTransaction {
  return Boolean(value);
}

function reasonLabel(match: RenewalLedgerTransactionMatch, state: "linked" | "suggested" | "excluded" | "search") {
  const reasons = new Set(match.reasons);
  if (state === "search" && match.state === "linked" && match.renewalId) {
    return "Already linked to another recurring expense. Select it to review a move.";
  }
  if (state === "excluded" || reasons.has("explicitly_excluded")) {
    return "You excluded this charge from this expense.";
  }
  if (reasons.has("competing_expense")) {
    return "This could fit more than one expense, so Catalyst left it for you.";
  }
  if (reasons.has("payment_source_changed")) {
    return "Merchant and billing timing match, but the payment source changed.";
  }
  if (reasons.has("amount_changed")) {
    return match.priceReview
      ? "The approved series matches, and its new amount is ready for price review."
      : "The approved series matches even though the amount changed.";
  }
  if (reasons.has("same_merchant") && reasons.has("same_payment_source") && reasons.has("cadence_match")) {
    return "Same merchant, payment source, and billing timing.";
  }
  if (reasons.has("same_merchant") && reasons.has("cadence_match")) {
    return "Same merchant and billing timing.";
  }
  if (reasons.has("explicitly_confirmed")) {
    return "Confirmed by you.";
  }
  if (reasons.has("legacy_fuzzy_estimate")) {
    return "Possible merchant match only; it is not counted as tracked spending.";
  }
  if (match.state === "linked" && match.renewalId) {
    return state === "search" ? "Already linked to another recurring expense." : "Linked by your approved recurring series.";
  }
  if (state === "suggested") return "A deterministic match that needs your review.";
  return "Posted charge available to link.";
}

function rowsFor(
  matches: RenewalLedgerTransactionMatch[],
  result: RenewalLedgerMatchResult,
) {
  const seen = new Set<string>();
  return matches.flatMap((match) => {
    const id = String(match.transactionId || "");
    if (!id || seen.has(id)) return [];
    const transaction = result.transactionsById.get(id);
    if (!isTransaction(transaction)) return [];
    seen.add(id);
    return [{ match, transaction }];
  });
}

function plural(count: number, noun: string) {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

export default function RenewalLedgerLinkDrawer({ renewal, result, privacyMode, onClose, onViewLedger }: Props) {
  const renewalId = String(renewal.id || "");
  const groups = useMemo(() => selectRenewalLedgerMatches(result, renewalId), [renewalId, result]);
  const linkedRows = useMemo(() => rowsFor(groups.linked, result), [groups.linked, result]);
  const suggestedRows = useMemo(() => rowsFor(groups.suggested, result), [groups.suggested, result]);
  const excludedRows = useMemo(() => rowsFor(groups.excluded, result), [groups.excluded, result]);
  const originalLinkedIds = useMemo(() => new Set(groups.linked.map((match) => match.transactionId)), [groups.linked]);
  const displayedIds = useMemo(() => new Set([
    ...linkedRows.map((row) => transactionId(row.transaction)),
    ...suggestedRows.map((row) => transactionId(row.transaction)),
    ...excludedRows.map((row) => transactionId(row.transaction)),
  ]), [excludedRows, linkedRows, suggestedRows]);
  const [selectedIds, setSelectedIds] = useState(() => new Set(originalLinkedIds));
  const [search, setSearch] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmRemoveAll, setConfirmRemoveAll] = useState(false);
  const [confirmReassignment, setConfirmReassignment] = useState(false);
  const query = search.trim().toLowerCase();
  const matchingSearchRows = useMemo(() => [...result.transactionsById.values()]
    .filter(isConfirmedSpendEligible)
    .filter((transaction) => {
      const id = transactionId(transaction);
      if (!id || displayedIds.has(id)) return false;
      if (!query) return false;
      return `${transactionLabel(transaction)} ${transactionDate(transaction)}`.toLowerCase().includes(query);
    })
    .map((transaction) => ({
      transaction,
      match: result.byTransactionId.get(transactionId(transaction)) || {
        transactionId: transactionId(transaction),
        renewalId: null,
        competingRenewalIds: [],
        state: "unlinked" as const,
        reasons: [],
        priceReview: false,
      },
    })), [displayedIds, query, result]);
  const searchable = matchingSearchRows.slice(0, 30);
  const alreadyShownMatchesQuery = query && [...displayedIds].some((id) => {
    const transaction = result.transactionsById.get(id);
    return transaction && `${transactionLabel(transaction)} ${transactionDate(transaction)}`.toLowerCase().includes(query);
  });
  const removedIds = [...originalLinkedIds].filter((id) => !selectedIds.has(id));
  const addedIds = [...selectedIds].filter((id) => !originalLinkedIds.has(id));
  const reassignedIds = addedIds.filter((id) => {
    const match = result.byTransactionId.get(id);
    return match?.state === "linked" && Boolean(match.renewalId) && match.renewalId !== renewalId;
  });
  const newLinkCount = addedIds.length - reassignedIds.length;
  const changed = removedIds.length > 0 || addedIds.length > 0;
  const unavailableLinkedCount = Math.max(0, groups.linked.length - linkedRows.length);

  const style = {
    "--renewal-ledger-bg": T.bg.base,
    "--renewal-ledger-card": T.bg.card,
    "--renewal-ledger-elevated": T.bg.elevated,
    "--renewal-ledger-surface": T.bg.surface,
    "--renewal-ledger-border": T.border.default,
    "--renewal-ledger-border-subtle": T.border.subtle,
    "--renewal-ledger-text": T.text.primary,
    "--renewal-ledger-text-secondary": T.text.secondary,
    "--renewal-ledger-text-dim": T.text.dim,
    "--renewal-ledger-accent": T.accent.primary,
    "--renewal-ledger-accent-dim": T.accent.primaryDim,
    "--renewal-ledger-success": T.status.green,
    "--renewal-ledger-success-dim": T.status.greenDim,
    "--renewal-ledger-warning": T.status.amber,
    "--renewal-ledger-warning-dim": T.status.amberDim,
    "--renewal-ledger-danger": T.status.red,
    "--renewal-ledger-danger-dim": T.status.redDim,
  } as CSSProperties;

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

  const apply = async ({ removeAll = false }: { removeAll?: boolean } = {}) => {
    setSaving(true);
    setError(null);
    try {
      if (removeAll) {
        await removeRenewalLedgerRelationship(renewalId);
      } else {
        for (const id of originalLinkedIds) {
          if (selectedIds.has(id)) continue;
          const transaction = result.transactionsById.get(id);
          if (transaction) await unlinkTransactionFromRenewal({ renewalId, transaction });
        }
        for (const id of selectedIds) {
          if (originalLinkedIds.has(id)) continue;
          const transaction = result.transactionsById.get(id);
          if (!transaction || !isConfirmedSpendEligible(transaction)) {
            throw new Error("Only posted eligible Ledger charges can be linked.");
          }
          await linkTransactionToRenewal({ renewal, transaction, futureMatchingApproved: false });
        }
      }
      onClose();
    } catch {
      setError("Catalyst could not save these Ledger links. Your selections are preserved; try again.");
      setSaving(false);
    }
  };

  const save = () => {
    if (reassignedIds.length > 0) {
      setConfirmReassignment(true);
      return;
    }
    void apply();
  };

  const rowState = (row: TransactionRow, state: "linked" | "suggested" | "excluded" | "search") => {
    const id = transactionId(row.transaction);
    const selected = selectedIds.has(id);
    if (originalLinkedIds.has(id)) return selected ? { label: "Linked", tone: "success" } : { label: "Unlink on save", tone: "danger" };
    if (selected && row.match.state === "linked" && row.match.renewalId && row.match.renewalId !== renewalId) {
      return { label: "Move on save", tone: "warning" };
    }
    if (selected) return { label: "Link on save", tone: "accent" };
    if (state === "suggested") return { label: "Suggested", tone: "accent" };
    if (state === "excluded") return { label: "Excluded", tone: "muted" };
    if (row.match.state === "linked" && row.match.renewalId && row.match.renewalId !== renewalId) {
      return { label: "Linked elsewhere", tone: "warning" };
    }
    return { label: "Available", tone: "muted" };
  };

  const renderRow = (row: TransactionRow, state: "linked" | "suggested" | "excluded" | "search", index: number) => {
    const id = transactionId(row.transaction);
    const selected = selectedIds.has(id);
    const presentation = rowState(row, state);
    const reasonId = `renewal-ledger-row-${state}-${index}-reason`;
    const amount = amountLabel(row.transaction, privacyMode);
    return (
      <li key={`${state}-${id}`} className={`renewal-ledger-row renewal-ledger-row--${presentation.tone}`}>
        <label className="renewal-ledger-row__control">
          <input
            type="checkbox"
            checked={selected}
            aria-describedby={reasonId}
            onChange={() => toggle(id)}
          />
          <span className="renewal-ledger-row__check" aria-hidden="true"><CheckCircle2 size={16} /></span>
          <span className="renewal-ledger-row__body">
            <span className="renewal-ledger-row__topline">
              <strong>{transactionLabel(row.transaction)}</strong>
              <span className={`renewal-ledger-row__state renewal-ledger-row__state--${presentation.tone}`}>{presentation.label}</span>
            </span>
            <span id={reasonId} className="renewal-ledger-row__reason">{reasonLabel(row.match, state)}</span>
            <span className="renewal-ledger-row__meta">{dateLabel(row.transaction)}<span aria-hidden="true"> · </span><span>{amount}</span></span>
          </span>
        </label>
      </li>
    );
  };

  const renderGroup = ({
    id,
    title,
    description,
    rows,
    state,
    action,
    count = rows.length,
  }: {
    id: string;
    title: string;
    description: string;
    rows: TransactionRow[];
    state: "linked" | "suggested" | "excluded";
    action?: ReactNode;
    count?: number;
  }) => count > 0 ? (
    <section className="renewal-ledger-group" aria-labelledby={`${id}-title`}>
      <div className="renewal-ledger-group__heading">
        <div>
          <h3 id={`${id}-title`}>{title} <span>{count}</span></h3>
          <p>{description}</p>
        </div>
        {action}
      </div>
      {rows.length > 0 ? (
        <ul className="renewal-ledger-list">
          {rows.map((row, index) => renderRow(row, state, index))}
        </ul>
      ) : null}
    </section>
  ) : null;

  const changeParts = [
    newLinkCount > 0 ? `${plural(newLinkCount, "charge")} will be linked` : "",
    reassignedIds.length > 0 ? `${plural(reassignedIds.length, "charge")} will move here` : "",
    removedIds.length > 0 ? `${plural(removedIds.length, "charge")} will be unlinked` : "",
  ].filter(Boolean);

  return (
    <ManualEntryDialog
      open
      onClose={onClose}
      eyebrow="Ledger tracking"
      title={`Review matches for ${renewal.name}`}
      description="Confirm the posted charges that belong to this recurring expense. Nothing changes until you save."
      accent={T.accent.primary}
      contentStyle={{ padding: 0, overflow: "hidden", alignContent: "stretch" }}
    >
      <div className="renewal-ledger-drawer" style={style}>
        <div className="renewal-ledger-drawer__scroll">
          <div className="renewal-ledger-summary-tools">
            <div className="renewal-ledger-summary" aria-label="Match summary">
              <div><strong>{groups.linked.length}</strong><span>Tracked</span></div>
              <div><strong>{groups.suggested.length}</strong><span>To review</span></div>
              {groups.excluded.length > 0 ? <div><strong>{groups.excluded.length}</strong><span>Excluded</span></div> : null}
            </div>
            <RenewalLedgerViewAction hasUnsavedChanges={changed} onViewLedger={onViewLedger} />
          </div>

          {groups.linked.length === 0 && groups.suggested.length === 0 ? (
            <div className="renewal-ledger-empty">
              <Link2 size={20} aria-hidden="true" />
              <div><strong>No Ledger charges linked yet</strong><span>Search below to add a posted charge manually.</span></div>
            </div>
          ) : null}

          {renderGroup({
            id: "linked-ledger-charges",
            title: "Linked charges",
            description: "Counted in confirmed spending.",
            rows: linkedRows,
            state: "linked",
            count: groups.linked.length,
            action: groups.linked.length > 0 ? (
              <button type="button" className="renewal-ledger-text-action renewal-ledger-text-action--danger" onClick={() => setConfirmRemoveAll(true)}>
                Remove all links
              </button>
            ) : null,
          })}

          {unavailableLinkedCount > 0 ? (
            <div className="renewal-ledger-note" role="status">
              <AlertCircle size={16} aria-hidden="true" />
              <span>{plural(unavailableLinkedCount, "linked charge")} {unavailableLinkedCount === 1 ? "is" : "are"} unavailable in this Ledger snapshot. The saved relationship is preserved.</span>
            </div>
          ) : null}

          {renderGroup({
            id: "suggested-ledger-charges",
            title: "Suggested matches",
            description: "Not counted until you select and save them.",
            rows: suggestedRows,
            state: "suggested",
          })}

          {excludedRows.length > 0 ? (
            <details className="renewal-ledger-disclosure">
              <summary>Excluded charges <span>{excludedRows.length}</span></summary>
              <p>Previously rejected for this expense. Select one only if you want to reverse that decision.</p>
              <ul className="renewal-ledger-list">
                {excludedRows.map((row, index) => renderRow(row, "excluded", index))}
              </ul>
            </details>
          ) : null}

          <section className="renewal-ledger-search" aria-labelledby="renewal-ledger-search-title">
            <div className="renewal-ledger-search__heading">
              <div>
                <h3 id="renewal-ledger-search-title">Find another charge</h3>
                <p>Only eligible posted debits can be linked.</p>
              </div>
            </div>
            <label className="renewal-ledger-search__field">
              <span className="sr-only">Search posted Ledger charges</span>
              <Search size={17} aria-hidden="true" />
              <input
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search merchant or posted date"
                autoComplete="off"
                spellCheck={false}
              />
            </label>
            {query ? (
              searchable.length > 0 ? (
                <>
                  <ul className="renewal-ledger-list renewal-ledger-search__results">
                    {searchable.map((row, index) => renderRow(row, "search", index))}
                  </ul>
                  {matchingSearchRows.length > searchable.length ? <p className="renewal-ledger-search__hint">Showing the first 30 results. Refine your search to narrow the list.</p> : null}
                </>
              ) : (
                <div className="renewal-ledger-search__none" role="status" aria-live="polite">
                  {alreadyShownMatchesQuery ? "That charge is already shown above." : "No eligible posted charges match this search."}
                </div>
              )
            ) : null}
          </section>

          {changed ? (
            <div className="renewal-ledger-change-summary" role="status" aria-live="polite">
              <CheckCircle2 size={16} aria-hidden="true" />
              <span>{changeParts.join("; ")}. Save to apply.</span>
            </div>
          ) : null}

          {error ? (
            <div className="renewal-ledger-error" role="status" aria-live="polite">
              <AlertCircle size={17} aria-hidden="true" />
              <span>{error}</span>
            </div>
          ) : null}
        </div>

        <div className="renewal-ledger-drawer__footer">
          <Button variant="secondary" size="medium" disabled={saving} onClick={onClose}>Cancel</Button>
          <Button variant="primary" size="medium" loading={saving} disabled={!changed} onClick={save}>
            {error ? "Try saving again" : "Save changes"}
          </Button>
        </div>
      </div>

      {confirmRemoveAll ? (
        <RenewalLedgerDecisionDialog
          id="remove-all-ledger-links"
          tone="danger"
          title={`Remove every Ledger link from ${renewal.name}?`}
          description="This removes the saved charge decisions and approved matching rule. The expense will return to schedule estimates."
          cancelLabel="Keep links"
          confirmLabel="Remove all links"
          saving={saving}
          onCancel={() => setConfirmRemoveAll(false)}
          onConfirm={() => {
            setConfirmRemoveAll(false);
            void apply({ removeAll: true });
          }}
        />
      ) : null}

      {confirmReassignment ? (
        <RenewalLedgerDecisionDialog
          id="confirm-ledger-reassignment"
          tone="warning"
          title={`Move ${reassignedIds.length === 1 ? "this charge" : `${reassignedIds.length} charges`} to ${renewal.name}?`}
          description={`${reassignedIds.length === 1 ? "It is" : "They are"} already linked to another recurring expense. That expense will keep its other confirmed charges.`}
          cancelLabel="Keep current expense"
          confirmLabel={`Move ${reassignedIds.length === 1 ? "charge" : "charges"}`}
          saving={saving}
          onCancel={() => setConfirmReassignment(false)}
          onConfirm={() => {
            setConfirmReassignment(false);
            void apply();
          }}
        />
      ) : null}
    </ManualEntryDialog>
  );
}
