import { CheckCircle2 } from "../../icons.js";
import { maskCurrencyText } from "../../privacyDisplay.js";
import {
  transactionAmountCents,
  transactionDate,
  transactionId,
} from "../../renewalLedgerLinks/normalize.js";
import type {
  RenewalLedgerTransaction,
  RenewalLedgerTransactionMatch,
} from "../../renewalLedgerLinks/types.js";

import "./RenewalLedgerActivityList.css";

export interface RenewalLedgerTransactionRow {
  match: RenewalLedgerTransactionMatch;
  transaction: RenewalLedgerTransaction;
}

export type RenewalLedgerActivityState = "linked" | "suggested" | "excluded" | "search";

interface Props {
  rows: RenewalLedgerTransactionRow[];
  state: RenewalLedgerActivityState;
  page: number;
  label: string;
  privacyMode: boolean;
  renewalId: string;
  selectedIds: ReadonlySet<string>;
  originalLinkedIds: ReadonlySet<string>;
  onToggle: (transactionId: string) => void;
  onPageChange: (page: number) => void;
}

type RowTone = "success" | "danger" | "warning" | "accent" | "muted";

const PAGE_SIZE = 5;

function transactionLabel(transaction: RenewalLedgerTransaction) {
  return String(transaction.merchantName || transaction.description || transaction.name || "Ledger entry");
}

function amountLabel(transaction: RenewalLedgerTransaction, privacyMode: boolean) {
  const amount = new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
  }).format(transactionAmountCents(transaction) / 100);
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

function reasonLabel(match: RenewalLedgerTransactionMatch, state: RenewalLedgerActivityState) {
  const reasons = new Set(match.reasons);
  if (state === "search" && match.state === "linked" && match.renewalId) {
    return "Already linked to another recurring expense. Select it to review a move.";
  }
  if (state === "excluded" || reasons.has("explicitly_excluded")) {
    return "You excluded this activity from this expense.";
  }
  if (reasons.has("competing_expense")) {
    return "This could fit more than one expense, so Catalyst left it for you.";
  }
  if (reasons.has("payment_source_changed")) {
    return "Merchant and billing timing match, but the payment source changed.";
  }
  if (reasons.has("amount_changed")) {
    // Only a genuinely auto-linked charge may be described as an approved
    // match. A changed amount that fell outside the safe range is demoted to a
    // suggestion, and must not be presented as confirmed.
    if (match.state !== "linked") {
      return "Same merchant and billing timing, but the amount is unusual — review before it counts as tracked spend.";
    }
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
  if (reasons.has("explicitly_confirmed")) return "Confirmed by you.";
  if (reasons.has("legacy_fuzzy_estimate")) {
    return "Possible merchant match only; it is not counted as tracked spending.";
  }
  if (match.state === "linked" && match.renewalId) {
    return state === "search"
      ? "Already linked to another recurring expense."
      : "Linked by your approved recurring series.";
  }
  if (state === "suggested") return "A deterministic match that needs your review.";
  return "Posted Ledger activity available to link.";
}

function rowPresentation({
  row,
  state,
  renewalId,
  selectedIds,
  originalLinkedIds,
}: Pick<Props, "state" | "renewalId" | "selectedIds" | "originalLinkedIds"> & {
  row: RenewalLedgerTransactionRow;
}): { label: string; tone: RowTone } {
  const id = transactionId(row.transaction);
  const selected = selectedIds.has(id);
  if (originalLinkedIds.has(id)) {
    if (!selected) return { label: "Unlink on save", tone: "danger" };
    const autoLinked = row.match.state === "linked" && !row.match.reasons.includes("explicitly_confirmed");
    return { label: autoLinked ? "Auto-linked" : "Linked", tone: "success" };
  }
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
}

export default function RenewalLedgerActivityList({
  rows,
  state,
  page: requestedPage,
  label,
  privacyMode,
  renewalId,
  selectedIds,
  originalLinkedIds,
  onToggle,
  onPageChange,
}: Props) {
  const pageCount = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const page = Math.min(requestedPage, pageCount - 1);
  const start = page * PAGE_SIZE;
  const visibleRows = rows.slice(start, start + PAGE_SIZE);
  const end = start + visibleRows.length;

  return (
    <>
      <ul className="renewal-ledger-list">
        {visibleRows.map((row, index) => {
          const id = transactionId(row.transaction);
          const presentation = rowPresentation({
            row,
            state,
            renewalId,
            selectedIds,
            originalLinkedIds,
          });
          const reasonId = `renewal-ledger-row-${state}-${start + index}-reason`;
          return (
            <li key={`${state}-${id}`} className={`renewal-ledger-row renewal-ledger-row--${presentation.tone}`}>
              <label className="renewal-ledger-row__control">
                <input
                  type="checkbox"
                  checked={selectedIds.has(id)}
                  aria-describedby={reasonId}
                  onChange={() => onToggle(id)}
                />
                <span className="renewal-ledger-row__check" aria-hidden="true">
                  <CheckCircle2 size={16} />
                </span>
                <span className="renewal-ledger-row__body">
                  <span className="renewal-ledger-row__topline">
                    <strong>{transactionLabel(row.transaction)}</strong>
                    <span className={`renewal-ledger-row__state renewal-ledger-row__state--${presentation.tone}`}>
                      {presentation.label}
                    </span>
                  </span>
                  <span id={reasonId} className="renewal-ledger-row__reason">
                    {reasonLabel(row.match, state)}
                  </span>
                  <span className="renewal-ledger-row__meta">
                    {dateLabel(row.transaction)}
                    <span aria-hidden="true"> · </span>
                    <span>{amountLabel(row.transaction, privacyMode)}</span>
                  </span>
                </span>
              </label>
            </li>
          );
        })}
      </ul>
      {rows.length > PAGE_SIZE ? (
        <nav className="renewal-ledger-pagination" aria-label={`${label} pages`}>
          <span>{start + 1}–{end} of {rows.length}</span>
          <div>
            <button
              type="button"
              disabled={page === 0}
              aria-label={`Previous ${label} page`}
              onClick={() => onPageChange(Math.max(0, page - 1))}
            >
              Previous
            </button>
            <button
              type="button"
              disabled={page >= pageCount - 1}
              aria-label={`Next ${label} page`}
              onClick={() => onPageChange(Math.min(pageCount - 1, page + 1))}
            >
              Next
            </button>
          </div>
        </nav>
      ) : null}
    </>
  );
}
