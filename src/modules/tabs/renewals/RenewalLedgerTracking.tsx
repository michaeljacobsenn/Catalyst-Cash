import { useEffect, useId, useMemo, useRef, useState } from "react";

import type { Renewal } from "../../../types/index.js";
import { T } from "../../constants.js";
import { AlertCircle } from "../../icons.js";
import { maskCurrencyText } from "../../privacyDisplay.js";
import { keepRenewalTrackedPrice, setRenewalFutureMatching } from "../../renewalLedgerLinks/actions.js";
import { describeFutureMatchingStatus } from "../../renewalLedgerLinks/futureMatching.js";
import { assessRenewalFutureMatchingSelection } from "../../renewalLedgerLinks/futureMatchingReview.js";
import {
  transactionAmountCents,
  transactionDate,
} from "../../renewalLedgerLinks/normalize.js";
import { selectRenewalLedgerMatches, selectRenewalLedgerTracking } from "../../renewalLedgerLinks/selectors.js";
import type { RenewalLedgerLinkRecord, RenewalLedgerMatchResult } from "../../renewalLedgerLinks/types.js";
import NegotiationPlaybookAction from "./NegotiationPlaybookAction.js";
import "./RenewalLedgerTracking.css";

interface Props {
  renewal: Renewal;
  matchResult: RenewalLedgerMatchResult;
  privacyMode: boolean;
  ledgerReady: boolean;
  ledgerStale: boolean;
  ledgerLoading: boolean;
  lastSyncedAt?: string | undefined;
  linkRecord?: RenewalLedgerLinkRecord | null;
  storeHealthy?: boolean;
  onReviewMatches: () => void;
  onViewLedger: () => void;
  onUpdateTrackedPrice: (amount: number, effectiveAt: string) => void | Promise<void>;
  onOpenNegotiation?: () => void;
}

const FUTURE_STATUS_LABELS = {
  on: "On",
  off: "Off",
  paused: "Paused",
  review: "Review",
  scheduled: "Scheduled",
  unavailable: "Unavailable",
  none: "Off",
} as const;

function futureStatusDetail(status: keyof typeof FUTURE_STATUS_LABELS, scheduledStartDate?: string) {
  switch (status) {
    case "on":
      return "New charges matching the reviewed merchant, payment source, and billing pattern link automatically; anything uncertain waits for review.";
    case "scheduled":
      return scheduledStartDate
        ? `Automatic matching starts ${compactDate(scheduledStartDate)}. Until then, new charges wait for review.`
        : "Automatic matching starts soon. Until then, new charges wait for review.";
    case "paused":
      return "Paused while this expense is not active. Matching resumes when it restarts with a new due date.";
    case "review":
      return "The saved merchant, payment source, or schedule changed. New charges wait for review.";
    case "unavailable":
      return "Tracking controls are unavailable until saved relationships can be read and written safely.";
    default:
      return "New charges are only suggested for your review.";
  }
}

function money(cents: number, privacyMode: boolean) {
  const value = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
  return privacyMode ? maskCurrencyText(value) : value;
}

function compactDate(value: string) {
  if (!value) return "Date unavailable";
  const parsed = new Date(`${value}T12:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return value;
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" }).format(parsed);
}

export default function RenewalLedgerTracking({
  renewal,
  matchResult,
  privacyMode,
  ledgerReady,
  ledgerStale,
  ledgerLoading,
  lastSyncedAt,
  linkRecord = null,
  storeHealthy = true,
  onReviewMatches,
  onViewLedger,
  onUpdateTrackedPrice,
  onOpenNegotiation,
}: Props) {
  const [priceSaving, setPriceSaving] = useState(false);
  const [priceError, setPriceError] = useState<string | null>(null);
  const [futureSaving, setFutureSaving] = useState(false);
  const [futureError, setFutureError] = useState<string | null>(null);
  const [confirmPriceUpdate, setConfirmPriceUpdate] = useState(false);
  const priceConfirmationRef = useRef<HTMLDivElement | null>(null);
  const priceConfirmationTitleId = useId();
  const priceConfirmationDescriptionId = useId();
  const tracking = useMemo(() => selectRenewalLedgerTracking(matchResult, String(renewal.id || "")), [matchResult, renewal.id]);
  const hasRelationship = matchResult.byRenewalId.has(String(renewal.id || ""));
  const hasLedgerData = matchResult.transactionsById.size > 0;
  const relationshipNeedsVerification = hasRelationship && tracking.status === "not_linked";
  const needsLedgerConnection = !ledgerReady || !hasLedgerData;
  const trackingLabel = !ledgerReady
    ? "Reconnect to verify"
    : !hasLedgerData
      ? hasRelationship ? "Reconnect to verify" : "No Ledger data"
      : relationshipNeedsVerification
        ? "Reconnect to verify"
        : tracking.status === "tracked"
          ? `Tracked · ${tracking.confirmedCount} charge${tracking.confirmedCount === 1 ? "" : "s"}`
          : tracking.status === "review"
            ? `Review · ${tracking.suggestedCount} suggested`
            : "Not Linked";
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
  const futureStatus = useMemo(
    () => describeFutureMatchingStatus({
      record: linkRecord,
      renewal,
      today: new Date().toISOString().slice(0, 10),
      storeHealthy,
    }),
    [linkRecord, renewal, storeHealthy]
  );
  const futureToggleTarget = futureStatus.status === "off" || futureStatus.status === "none";
  const futureEnableAssessment = futureToggleTarget
    ? assessRenewalFutureMatchingSelection({
        renewal,
        transactions: tracking.lastConfirmed ? [tracking.lastConfirmed] : [],
        relationship: linkRecord,
      })
    : null;
  const futureNeedsReviewAction = futureStatus.status === "review" ||
    Boolean(futureEnableAssessment && !futureEnableAssessment.eligible);
  const showFutureLine = Boolean(linkRecord);

  const toggleFutureMatching = async () => {
    setFutureSaving(true);
    setFutureError(null);
    try {
      await setRenewalFutureMatching({
        renewal,
        approved: futureToggleTarget,
        ...(tracking.lastConfirmed ? { evidenceTransaction: tracking.lastConfirmed } : {}),
      });
    } catch {
      setFutureError("Catalyst could not change future matching. Try again.");
    } finally {
      setFutureSaving(false);
    }
  };

  useEffect(() => {
    if (confirmPriceUpdate) priceConfirmationRef.current?.focus();
  }, [confirmPriceUpdate]);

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
    return (
      <section aria-label="Loading Ledger Tracking" className="renewal-ledger-tracking renewal-ledger-tracking--loading">
        <div className="txn-empty-shimmer" />
      </section>
    );
  }

  return (
    <section aria-label="Ledger Tracking" className="renewal-ledger-tracking">
      <div className="renewal-ledger-tracking__summary">
        <div className="renewal-ledger-tracking__copy">
          <div className="renewal-ledger-tracking__status">
            <span>Ledger Tracking:</span>
            <strong style={tracking.status === "not_linked" ? { color: T.status.red } : undefined}>{trackingLabel}</strong>
          </div>
          {tracking.lastConfirmed ? (
            <div className="renewal-ledger-tracking__confirmed">
              Last confirmed {compactDate(transactionDate(tracking.lastConfirmed))} · {money(transactionAmountCents(tracking.lastConfirmed), privacyMode)}
            </div>
          ) : null}
          {ledgerStale ? <div className="renewal-ledger-tracking__warning">Using saved Ledger data{lastSyncedAt ? ` · last synced ${new Date(lastSyncedAt).toLocaleString()}` : ""}.</div> : null}
        </div>
        <button
          type="button"
          className="renewal-ledger-tracking__action"
          onClick={needsLedgerConnection ? onViewLedger : onReviewMatches}
        >
          {needsLedgerConnection ? "Sync or connect Ledger" : "Review matches"}
        </button>
      </div>
      {showFutureLine ? (
        <div className="renewal-ledger-tracking__future">
          <div className="renewal-ledger-tracking__future-status">
            <span>Future matching:</span>
            <strong className={`renewal-ledger-tracking__future-state renewal-ledger-tracking__future-state--${futureStatus.status}`}>
              {FUTURE_STATUS_LABELS[futureStatus.status]}
            </strong>
            {futureStatus.status !== "unavailable" ? (
              <button
                type="button"
                className="renewal-ledger-tracking__future-toggle"
                disabled={futureSaving}
                onClick={() => {
                  if (futureNeedsReviewAction) {
                    (needsLedgerConnection ? onViewLedger : onReviewMatches)();
                  } else {
                    void toggleFutureMatching();
                  }
                }}
              >
                {futureSaving ? "Saving…" : futureNeedsReviewAction ? "Review automatic matching" : futureToggleTarget ? "Turn on" : "Turn off"}
              </button>
            ) : null}
          </div>
          <p className="renewal-ledger-tracking__future-detail">
            {futureStatusDetail(futureStatus.status, futureStatus.scheduledStartDate)}
          </p>
          {futureError ? (
            <div role="alert" aria-live="polite" className="renewal-ledger-tracking__future-error">
              <AlertCircle size={14} aria-hidden="true" />
              <span>{futureError}</span>
            </div>
          ) : null}
        </div>
      ) : null}
      {priceReview && priceTransaction ? (
        <section aria-labelledby={priceConfirmationTitleId} className="renewal-ledger-price-review">
          <div className="renewal-ledger-price-review__heading">
            <span className="renewal-ledger-price-review__icon" aria-hidden="true"><AlertCircle size={18} /></span>
            <span>
              <strong id={priceConfirmationTitleId}>Price Change to Review</strong>
              <small>Latest linked {money(transactionAmountCents(priceTransaction), privacyMode)} · tracked {money(Math.round(Number(renewal.amount) * 100), privacyMode)}</small>
            </span>
          </div>
          <p className="renewal-ledger-price-review__explanation">
            Charge stays linked; tracked price is unchanged.
          </p>
          <div className="renewal-ledger-price-review__actions">
            <button type="button" disabled={priceSaving} className="renewal-ledger-price-review__action" onClick={() => setConfirmPriceUpdate(true)}>Update tracked price</button>
            <button type="button" disabled={priceSaving} className="renewal-ledger-price-review__action renewal-ledger-price-review__action--secondary" onClick={() => { void keepPrice(); }}>Keep {money(Math.round(Number(renewal.amount) * 100), privacyMode)}</button>
          </div>
          {onOpenNegotiation ? <NegotiationPlaybookAction onClick={onOpenNegotiation} /> : null}
          <p className="renewal-ledger-price-review__hint">
            Keep dismisses this charge only; a later change may prompt again.
          </p>
          {priceError ? (
            <div role="alert" aria-live="polite" className="renewal-ledger-price-review__error">
              <AlertCircle size={16} aria-hidden="true" />
              <span>{priceError}</span>
            </div>
          ) : null}
          {confirmPriceUpdate ? (
            <div
              ref={priceConfirmationRef}
              role="group"
              tabIndex={-1}
              aria-labelledby={`${priceConfirmationTitleId}-confirmation`}
              aria-describedby={priceConfirmationDescriptionId}
              className="renewal-ledger-price-review__confirmation"
            >
              <strong id={`${priceConfirmationTitleId}-confirmation`}>Update the Tracked Price?</strong>
              <p id={priceConfirmationDescriptionId}>Catalyst will add this detected change to price history. Existing linked charges will not change.</p>
              <div className="renewal-ledger-price-review__confirmation-actions">
                <button type="button" disabled={priceSaving} className="renewal-ledger-price-review__action renewal-ledger-price-review__action--secondary" onClick={() => setConfirmPriceUpdate(false)}>Cancel</button>
                <button type="button" disabled={priceSaving} className="renewal-ledger-price-review__action" onClick={() => { void updatePrice(); }}>{priceSaving ? "Saving…" : `Confirm ${money(transactionAmountCents(priceTransaction), privacyMode)}`}</button>
              </div>
            </div>
          ) : null}
        </section>
      ) : null}
    </section>
  );
}
