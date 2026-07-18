import { useMemo } from "react";

import type { Renewal } from "../../../types/index.js";
import { T } from "../../constants.js";
import { maskCurrencyText } from "../../privacyDisplay.js";
import { selectConfirmedSpendCoverage, selectRenewalLedgerTracking } from "../../renewalLedgerLinks/selectors.js";
import type { RenewalLedgerMatchResult } from "../../renewalLedgerLinks/types.js";
import {
  buildRenewalPriceHistoryDisplay,
  calculateRenewalLifetimeSpend,
  type RenewalLedgerTransaction,
} from "./lifetimeSpend.js";
import RenewalLedgerTracking from "./RenewalLedgerTracking.js";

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
  onReviewMatches?: () => void;
  onViewLedger?: () => void;
  onUpdateTrackedPrice?: (amount: number, effectiveAt: string) => void | Promise<void>;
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
  onReviewMatches = () => undefined,
  onViewLedger = () => undefined,
  onUpdateTrackedPrice = () => undefined,
}: RenewalSpendDetailProps) {
  const estimate = useMemo(
    () => calculateRenewalLifetimeSpend(renewal, transactions, referenceDate),
    [referenceDate, renewal, transactions]
  );
  const tracking = useMemo(
    () => matchResult ? selectRenewalLedgerTracking(matchResult, String(renewal.id || "")) : null,
    [matchResult, renewal.id]
  );
  const hasRelationship = Boolean(matchResult?.byRenewalId.has(String(renewal.id || "")));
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
      style={{
        display: "grid",
        gap: T.spacing.xs,
        paddingTop: T.spacing.xs,
        borderTop: `1px solid ${T.border.subtle}`,
      }}
    >
      <div style={{ display: "grid", gap: 3 }}>
        <div style={{ color: T.text.dim, fontSize: T.type.xs.fontSize, fontWeight: 850 }}>Lifetime paid</div>
        {tracking && coverage && tracking.confirmedCount > 0 ? (
          <>
            <div style={{ color: T.text.primary, fontSize: T.type.base.fontSize, fontWeight: 900 }}>
              {coverage.coverageComplete && ledgerCoverageComplete
                ? `Lifetime paid ${displayAmount(tracking.confirmedTotalCents)} — confirmed from ${tracking.confirmedCount} posted charge${tracking.confirmedCount === 1 ? "" : "s"}`
                : `Confirmed paid ${displayAmount(tracking.confirmedTotalCents)} since ${formatHistoryDate(coverage.earliestConfirmedDate)}`}
            </div>
            {(!coverage.coverageComplete || !ledgerCoverageComplete) && estimate ? (
              <div style={{ color: T.text.dim, fontSize: T.type.xs.fontSize }}>
                Estimated lifetime {displayAmount(estimate.amountCents)} based on schedule
              </div>
            ) : null}
          </>
        ) : estimate ? (
          <>
            <div style={{ color: T.text.primary, fontSize: T.type.base.fontSize, fontWeight: 900 }}>
              Estimated lifetime {displayAmount(estimate.amountCents)}
            </div>
            {!hasRelationship ? (
              <button type="button" onClick={onReviewMatches} style={{ justifySelf: "start", minHeight: 44, padding: 0, border: 0, background: "transparent", color: T.accent.primary, fontWeight: 900 }}>
                Link Ledger charges
              </button>
            ) : null}
          </>
        ) : (
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: T.spacing.xs, flexWrap: "wrap" }}>
            <span style={{ color: T.text.secondary, fontSize: T.type.xs.fontSize }}>
              Since when? Set a start date to see lifetime spend
            </span>
            <button
              type="button"
              onClick={onSetStartDate}
              style={{
                minHeight: 26,
                padding: "0 4px",
                border: "none",
                borderRadius: 0,
                background: "transparent",
                color: T.accent.primary,
                fontFamily: T.font.sans,
                fontSize: 11,
                fontWeight: 900,
                cursor: "pointer",
              }}
            >
              Set start date
            </button>
          </div>
        )}
      </div>

      {history.length > 0 ? (
        <div style={{ display: "grid", gap: T.spacing.xs }}>
          <div style={{ color: T.text.dim, fontSize: T.type.xs.fontSize, fontWeight: 850 }}>Price history</div>
          {history.map((point) => (
            <div
              key={`${point.effectiveAt}-${point.amountCents}-${point.sourceLabel}`}
              style={{
                display: "grid",
                gridTemplateColumns: "minmax(0, 1fr) auto",
                gap: T.spacing.sm,
                color: T.text.secondary,
                fontSize: T.type.xs.fontSize,
              }}
            >
              <span>{point.sourceLabel} - {formatHistoryDate(point.effectiveAt)}</span>
              <span style={{ color: T.text.primary, fontFamily: T.font.mono, fontWeight: 850 }}>
                {displayAmount(point.amountCents)}
              </span>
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
          onReviewMatches={onReviewMatches}
          onViewLedger={onViewLedger}
          onUpdateTrackedPrice={onUpdateTrackedPrice}
        />
      ) : null}
    </section>
  );
}
