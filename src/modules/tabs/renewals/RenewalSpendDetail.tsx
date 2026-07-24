import { useMemo } from "react";

import type { Renewal } from "../../../types/index.js";
import { maskCurrencyText } from "../../privacyDisplay.js";
import { selectConfirmedSpendCoverage, selectRenewalLedgerTracking } from "../../renewalLedgerLinks/selectors.js";
import type { RenewalLedgerLinkRecord, RenewalLedgerMatchResult } from "../../renewalLedgerLinks/types.js";
import {
  buildRenewalPriceHistoryDisplay,
  calculateRenewalLifetimeSpend,
  type RenewalLedgerTransaction,
} from "./lifetimeSpend.js";
import RenewalLedgerTracking from "./RenewalLedgerTracking.js";
import "./RenewalLedgerTracking.css";

interface RenewalSpendDetailProps {
  renewal: Renewal;
  transactions?: RenewalLedgerTransaction[];
  privacyMode?: boolean;
  onSetStartDate: () => void;
  referenceDate?: string;
  matchResult?: RenewalLedgerMatchResult;
  ledgerReady?: boolean;
  ledgerStale?: boolean;
  ledgerLoading?: boolean;
  lastSyncedAt?: string;
  ledgerCoverageComplete?: boolean;
  linkRecord?: RenewalLedgerLinkRecord | null;
  storeHealthy?: boolean;
  onReviewMatches?: () => void;
  onViewLedger?: () => void;
  onUpdateTrackedPrice?: (amount: number, effectiveAt: string) => void | Promise<void>;
  onOpenNegotiation?: () => void;
}

function formatHistoryAmount(cents: number) {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: cents % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(cents / 100);
}

function formatHistoryDate(value: string) {
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }).format(
    new Date(`${value}T12:00:00Z`)
  );
}

export default function RenewalSpendDetail({
  renewal,
  transactions = [],
  privacyMode = false,
  onSetStartDate,
  referenceDate,
  matchResult,
  ledgerReady = true,
  ledgerStale = false,
  ledgerLoading = false,
  lastSyncedAt,
  ledgerCoverageComplete = true,
  linkRecord = null,
  storeHealthy = true,
  onReviewMatches = () => undefined,
  onViewLedger = () => undefined,
  onUpdateTrackedPrice = () => undefined,
  onOpenNegotiation,
}: RenewalSpendDetailProps) {
  const estimate = useMemo(
    () => calculateRenewalLifetimeSpend(renewal, transactions, referenceDate),
    [referenceDate, renewal, transactions]
  );
  const tracking = useMemo(
    () => matchResult ? selectRenewalLedgerTracking(matchResult, String(renewal.id || "")) : null,
    [matchResult, renewal.id]
  );
  const coverage = useMemo(
    () => matchResult ? selectConfirmedSpendCoverage(renewal, matchResult, transactions) : null,
    [matchResult, renewal, transactions]
  );
  const history = useMemo(() => buildRenewalPriceHistoryDisplay(renewal), [renewal]);
  const displayAmount = (cents: number) => privacyMode ? maskCurrencyText(formatHistoryAmount(cents)) : formatHistoryAmount(cents);

  return (
    <section
      data-renewal-spend-detail="true"
      aria-label={`Spend history for ${renewal.name}`}
      className="renewal-spend-detail"
    >
      <div className="renewal-spend-detail__metrics">
        {tracking && coverage && tracking.confirmedCount > 0 ? (
          <>
            <div className="renewal-spend-metric">
              <span>{coverage.coverageComplete && ledgerCoverageComplete ? "Lifetime cost " : "Confirmed cost "}</span>
              <strong>{displayAmount(tracking.confirmedTotalCents)}</strong>
              <small>
                {coverage.coverageComplete && ledgerCoverageComplete
                  ? `Confirmed from ${tracking.confirmedCount} posted charge${tracking.confirmedCount === 1 ? "" : "s"}`
                  : `${tracking.confirmedCount} posted charge${tracking.confirmedCount === 1 ? "" : "s"} · since ${formatHistoryDate(coverage.earliestConfirmedDate)}`}
              </small>
            </div>
            {(!coverage.coverageComplete || !ledgerCoverageComplete) && estimate ? (
              <div className="renewal-spend-metric renewal-spend-metric--secondary">
                <span>Estimated lifetime cost </span>
                <strong>{displayAmount(estimate.amountCents)}</strong>
                <small>Based on schedule</small>
              </div>
            ) : null}
          </>
        ) : estimate ? (
          <div className="renewal-spend-metric">
            <span>Estimated lifetime cost </span>
            <strong>{displayAmount(estimate.amountCents)}</strong>
            {!matchResult ? (
              <button type="button" onClick={onReviewMatches} className="renewal-spend-action">
                Link Ledger charges
              </button>
            ) : null}
          </div>
        ) : (
          <div className="renewal-spend-start">
            <span>Lifetime cost</span>
            <button
              type="button"
              onClick={onSetStartDate}
              className="renewal-spend-action"
            >
              Set start date
            </button>
          </div>
        )}
      </div>

      {history.length > 0 ? (
        <div className="renewal-spend-history">
          <div className="renewal-spend-history__label">Price history</div>
          {history.map((point) => (
            <div
              key={`${point.effectiveAt}-${point.amountCents}-${point.sourceLabel}`}
              className="renewal-spend-history__row"
            >
              <span>{point.sourceLabel} - {formatHistoryDate(point.effectiveAt)}</span>
              <strong>
                {displayAmount(point.amountCents)}
              </strong>
            </div>
          ))}
        </div>
      ) : null}
      {matchResult ? (
        <RenewalLedgerTracking
          renewal={renewal}
          matchResult={matchResult}
          privacyMode={privacyMode}
          ledgerReady={ledgerReady}
          ledgerStale={ledgerStale}
          ledgerLoading={ledgerLoading}
          lastSyncedAt={lastSyncedAt}
          linkRecord={linkRecord}
          storeHealthy={storeHealthy}
          onReviewMatches={onReviewMatches}
          onViewLedger={onViewLedger}
          onUpdateTrackedPrice={onUpdateTrackedPrice}
          {...(onOpenNegotiation ? { onOpenNegotiation } : {})}
        />
      ) : null}
    </section>
  );
}
