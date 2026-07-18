import { useMemo, useState } from "react";

import type { Renewal } from "../../../types/index.js";
import { T } from "../../constants.js";
import { maskCurrencyText } from "../../privacyDisplay.js";
import { keepRenewalTrackedPrice } from "../../renewalLedgerLinks/actions.js";
import { transactionAmountCents, transactionDate } from "../../renewalLedgerLinks/normalize.js";
import { selectRenewalLedgerMatches, selectRenewalLedgerTracking } from "../../renewalLedgerLinks/selectors.js";
import type { RenewalLedgerMatchResult } from "../../renewalLedgerLinks/types.js";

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

const primaryPriceAction = {
  minHeight: 44,
  padding: "0 14px",
  border: `1px solid ${T.accent.primary}`,
  borderRadius: 10,
  background: T.accent.primaryDim,
  color: T.accent.primary,
  fontWeight: 800,
};

const secondaryPriceAction = {
  ...primaryPriceAction,
  border: `1px solid ${T.border.default}`,
  background: T.bg.elevated,
  color: T.text.primary,
};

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
  const priceReview = useMemo(() => selectRenewalLedgerMatches(matchResult, String(renewal.id || ""))
    .linked
    .filter((match) => match.priceReview)
    .sort((left, right) => {
      const rightTransaction = matchResult.transactionsById.get(right.transactionId);
      const leftTransaction = matchResult.transactionsById.get(left.transactionId);
      return transactionDate(rightTransaction || {}).localeCompare(transactionDate(leftTransaction || {}));
    })[0] || null,
  [matchResult, renewal.id]);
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
        <div role="status" style={{ border: `1px solid ${T.status.warning}`, padding: 10, color: T.text.primary }}>
          Latest linked charge was {money(transactionAmountCents(priceTransaction), privacyMode)}; tracked price is {money(Math.round(Number(renewal.amount) * 100), privacyMode)}.
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 8 }}>
            <button type="button" disabled={priceSaving} style={primaryPriceAction} onClick={() => setConfirmPriceUpdate(true)}>Update tracked price</button>
            <button type="button" disabled={priceSaving} style={secondaryPriceAction} onClick={() => { void keepPrice(); }}>Keep {money(Math.round(Number(renewal.amount) * 100), privacyMode)}</button>
          </div>
          {priceError ? <div role="alert" aria-live="polite" style={{ color: T.status.danger, marginTop: 8 }}>{priceError}</div> : null}
          {confirmPriceUpdate ? (
            <div role="alertdialog" aria-modal="true" aria-labelledby="confirm-price-update-title" style={{ marginTop: 10, padding: 12, border: `1px solid ${T.border.default}`, background: T.bg.base }}>
              <strong id="confirm-price-update-title">Update the tracked price?</strong>
              <p style={{ color: T.text.secondary, fontSize: 12 }}>Catalyst will add this detected change to price history. Existing linked charges will not change.</p>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                <button type="button" disabled={priceSaving} style={secondaryPriceAction} onClick={() => setConfirmPriceUpdate(false)}>Cancel</button>
                <button type="button" disabled={priceSaving} style={primaryPriceAction} onClick={() => { void updatePrice(); }}>{priceSaving ? "Saving…" : `Confirm ${money(transactionAmountCents(priceTransaction), privacyMode)}`}</button>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
