import { useMemo, useState } from "react";

import type { Renewal } from "../../../types/index.js";
import { T } from "../../constants.js";
import { AlertCircle } from "../../icons.js";
import { maskCurrencyText } from "../../privacyDisplay.js";
import { keepRenewalTrackedPrice } from "../../renewalLedgerLinks/actions.js";
import { transactionAmountCents, transactionDate } from "../../renewalLedgerLinks/normalize.js";
import { selectRenewalLedgerMatches, selectRenewalLedgerTracking } from "../../renewalLedgerLinks/selectors.js";
import type { RenewalLedgerMatchResult } from "../../renewalLedgerLinks/types.js";
import "./RenewalLedgerTracking.css";

interface Props {
  renewal: Renewal;
  matchResult: RenewalLedgerMatchResult;
  privacyMode: boolean;
  ledgerReady: boolean;
  ledgerStale: boolean;
  ledgerLoading: boolean;
  lastSyncedAt?: string | undefined;
  onReviewMatches: () => void;
  onViewLedger: () => void;
  onUpdateTrackedPrice: (amount: number, effectiveAt: string) => void | Promise<void>;
}

function money(cents: number, privacyMode: boolean) {
  const value = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
  return privacyMode ? maskCurrencyText(value) : value;
}

export default function RenewalLedgerTracking({
  renewal,
  matchResult,
  privacyMode,
  ledgerReady,
  ledgerStale,
  ledgerLoading,
  lastSyncedAt,
  onReviewMatches,
  onViewLedger,
  onUpdateTrackedPrice,
}: Props) {
  const [priceSaving, setPriceSaving] = useState(false);
  const [priceError, setPriceError] = useState<string | null>(null);
  const [confirmPriceUpdate, setConfirmPriceUpdate] = useState(false);
  const tracking = useMemo(() => selectRenewalLedgerTracking(matchResult, String(renewal.id || "")), [matchResult, renewal.id]);
  const hasRelationship = matchResult.byRenewalId.has(String(renewal.id || ""));
  const hasLedgerData = matchResult.transactionsById.size > 0;
  const relationshipNeedsVerification = hasRelationship && tracking.status === "not_linked";
  const priceReview = useMemo(() => {
    const latestLinkedMatch = selectRenewalLedgerMatches(matchResult, String(renewal.id || ""))
      .linked
      .sort((left, right) => {
        const rightTransaction = matchResult.transactionsById.get(right.transactionId);
        const leftTransaction = matchResult.transactionsById.get(left.transactionId);
        return transactionDate(rightTransaction || {}).localeCompare(transactionDate(leftTransaction || {}));
      })[0] || null;
    return latestLinkedMatch?.priceReview ? latestLinkedMatch : null;
  }, [matchResult, renewal.id]);
  const priceTransaction = priceReview ? matchResult.transactionsById.get(priceReview.transactionId) : null;
  const updatePrice = async () => {
    if (!priceTransaction) return;
    setPriceSaving(true);
    setPriceError(null);
    try {
      await onUpdateTrackedPrice(
        transactionAmountCents(priceTransaction) / 100,
        transactionDate(priceTransaction)
      );
      setConfirmPriceUpdate(false);
    } catch {
      setPriceError("Catalyst could not save the tracked price. Try again.");
    } finally {
      setPriceSaving(false);
    }
  };
  const keepPrice = async () => {
    if (!priceTransaction) return;
    setPriceSaving(true);
    setPriceError(null);
    try {
      await keepRenewalTrackedPrice({
        renewalId: String(renewal.id || ""),
        transaction: priceTransaction,
        expectedCycleCents: Math.round(Number(renewal.amount) * 100),
      });
    } catch {
      setPriceError("Catalyst could not save your price choice. Try again.");
    } finally {
      setPriceSaving(false);
    }
  };

  if (ledgerLoading) {
    return <section aria-label="Loading Ledger tracking" className="txn-empty-shimmer" style={{ height: 92, borderTop: `1px solid ${T.border.subtle}` }} />;
  }

  return (
    <section aria-label="Ledger tracking" style={{ display: "grid", gap: 8, borderTop: `1px solid ${T.border.subtle}`, paddingTop: 10 }}>
      <strong style={{ color: T.text.primary }}>Ledger tracking</strong>
      <div style={{ color: T.text.secondary, fontSize: 12 }}>
        {!ledgerReady
          ? "Reconnect to verify"
          : !hasLedgerData
            ? hasRelationship ? "Reconnect to verify" : "No Ledger data"
          : relationshipNeedsVerification
            ? "Reconnect to verify"
          : tracking.status === "tracked"
            ? `Tracked · ${tracking.confirmedCount} charge${tracking.confirmedCount === 1 ? "" : "s"}`
            : tracking.status === "review"
              ? `Review · ${tracking.suggestedCount} suggested`
              : "Not linked"}
      </div>
      {ledgerStale ? <div style={{ color: T.status.warning, fontSize: 12 }}>Using saved Ledger data{lastSyncedAt ? ` · last synced ${new Date(lastSyncedAt).toLocaleString()}` : ""}.</div> : null}
      {tracking.lastConfirmed ? (
        <div style={{ color: T.text.secondary, fontSize: 12 }}>
          Last confirmed {transactionDate(tracking.lastConfirmed)} · {money(transactionAmountCents(tracking.lastConfirmed), privacyMode)}
        </div>
      ) : null}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
        {hasLedgerData ? <button type="button" onClick={onReviewMatches} style={{ minHeight: 44, border: 0, background: "transparent", color: T.accent.primary, fontWeight: 800 }}>Review matches</button> : null}
        <button type="button" onClick={onViewLedger} style={{ minHeight: 44, border: 0, background: "transparent", color: T.accent.primary, fontWeight: 800 }}>{hasLedgerData ? "View in Ledger" : "Sync or connect Ledger"}</button>
      </div>
      {priceReview && priceTransaction ? (
        <div role="status" className="renewal-ledger-price-review">
          <div className="renewal-ledger-price-review__heading">
            <span className="renewal-ledger-price-review__icon" aria-hidden="true"><AlertCircle size={18} /></span>
            <span>
              <strong>Price change to review</strong>
              <small>Linked charge · tracked price unchanged</small>
            </span>
          </div>
          <div className="renewal-ledger-price-review__comparison" aria-label="Price comparison">
            <div>
              <span>Latest linked charge</span>
              <strong>{money(transactionAmountCents(priceTransaction), privacyMode)}</strong>
            </div>
            <div>
              <span>Tracked price</span>
              <strong>{money(Math.round(Number(renewal.amount) * 100), privacyMode)}</strong>
            </div>
          </div>
          <p className="renewal-ledger-price-review__explanation">
            This charge remains linked. Catalyst has not changed your tracked price.
          </p>
          <div className="renewal-ledger-price-review__actions">
            <button type="button" disabled={priceSaving} className="renewal-ledger-price-review__action" onClick={() => setConfirmPriceUpdate(true)}>Update tracked price</button>
            <button type="button" disabled={priceSaving} className="renewal-ledger-price-review__action renewal-ledger-price-review__action--secondary" onClick={() => { void keepPrice(); }}>Keep {money(Math.round(Number(renewal.amount) * 100), privacyMode)}</button>
          </div>
          <p className="renewal-ledger-price-review__hint">
            Keep dismisses this charge&apos;s review only. A later changed charge may prompt you again.
          </p>
          {priceError ? (
            <div role="alert" aria-live="polite" className="renewal-ledger-price-review__error">
              <AlertCircle size={16} aria-hidden="true" />
              <span>{priceError}</span>
            </div>
          ) : null}
          {confirmPriceUpdate ? (
            <div role="alertdialog" aria-modal="true" aria-labelledby="confirm-price-update-title" aria-describedby="confirm-price-update-description" className="renewal-ledger-price-review__confirmation">
              <strong id="confirm-price-update-title">Update the tracked price?</strong>
              <p id="confirm-price-update-description">Catalyst will add this detected change to price history. Existing linked charges will not change.</p>
              <div className="renewal-ledger-price-review__confirmation-actions">
                <button type="button" disabled={priceSaving} className="renewal-ledger-price-review__action renewal-ledger-price-review__action--secondary" onClick={() => setConfirmPriceUpdate(false)}>Cancel</button>
                <button type="button" disabled={priceSaving} className="renewal-ledger-price-review__action" onClick={() => { void updatePrice(); }}>{priceSaving ? "Saving…" : `Confirm ${money(transactionAmountCents(priceTransaction), privacyMode)}`}</button>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
