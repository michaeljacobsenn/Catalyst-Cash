import { TrendingDown, TrendingUp, X, Zap } from "../../icons";
import { T } from "../../constants.js";
import { maskCurrencyText, usePrivacyMode } from "../../privacyDisplay.js";
import { SECTION_TONES, sectionOpenStyle } from "../../sectionFrame.js";
import type { MissedOpportunitySummary, TransactionStats } from "./types";

function formatCurrency(value: number, privacyMode: boolean) {
  const formatted = value.toLocaleString("en-US", { style: "currency", currency: "USD" });
  return privacyMode ? maskCurrencyText(formatted) : formatted;
}

interface StatsHeaderProps {
  stats: TransactionStats;
}

export function TransactionStatsHeader({ stats }: StatsHeaderProps) {
  const privacyMode = usePrivacyMode();

  return (
    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, padding: "10px 16px 8px", borderBottom: `1px solid ${T.border.subtle}`, background: T.bg.base }}>
      <div style={{ minWidth: 0, display: "flex", alignItems: "center", gap: 6, padding: "10px 12px", borderRadius: T.radius.md, background: T.bg.card, border: `1px solid ${T.border.subtle}`, borderTop: sectionOpenStyle(SECTION_TONES.debt).borderTop }}>
        <TrendingDown size={13} color={T.status.red} />
        <span style={{ fontSize: 11, color: T.text.dim, fontWeight: 600 }}>Spent</span>
        <span style={{ fontSize: 13, fontWeight: 800, color: T.text.primary, fontVariantNumeric: "tabular-nums" }}>
          {formatCurrency(stats.totalSpent, privacyMode)}
        </span>
      </div>
      <div style={{ minWidth: 0, display: "flex", alignItems: "center", gap: 6, padding: "10px 12px", borderRadius: T.radius.md, background: T.bg.card, border: `1px solid ${T.border.subtle}`, borderTop: sectionOpenStyle(SECTION_TONES.cash).borderTop }}>
        <TrendingUp size={13} color={T.status.green} />
        <span style={{ fontSize: 11, color: T.text.dim, fontWeight: 600 }}>Received</span>
        <span style={{ fontSize: 13, fontWeight: 800, color: T.status.green, fontVariantNumeric: "tabular-nums" }}>
          {formatCurrency(stats.totalReceived, privacyMode)}
        </span>
      </div>
    </div>
  );
}

interface MissedOpportunityBannerProps {
  summary: MissedOpportunitySummary;
  onDismiss?: () => void;
}

export function MissedOpportunityBanner({ summary, onDismiss }: MissedOpportunityBannerProps) {
  const privacyMode = usePrivacyMode();

  return (
    <div className="txn-missed-opp-banner" style={{ position: "relative", margin: "10px 16px", background: T.bg.card, border: `1px solid ${T.status.red}18`, borderRadius: T.radius.lg, padding: 14, paddingRight: onDismiss ? 48 : 14, display: "flex", alignItems: "flex-start", gap: 12, animation: "txnSlideDown 0.4s cubic-bezier(0.16, 1, 0.3, 1)" }}>
      <div style={{ width: 30, height: 30, borderRadius: 15, background: `${T.status.red}18`, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
        <Zap size={15} color={T.status.red} strokeWidth={2.5} />
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <h4 style={{ fontSize: 13, fontWeight: 800, color: T.text.primary, margin: "0 0 4px 0", letterSpacing: "0.02em", textTransform: "uppercase" }}>
          Missed Opportunity
        </h4>
        <p style={{ fontSize: 12, color: T.text.secondary, lineHeight: 1.45, margin: 0 }}>
          About <strong style={{ color: T.text.primary, fontVariantNumeric: "tabular-nums" }}>{formatCurrency(summary.totalMissedValue, privacyMode)}</strong> in value was left on the table this month across {summary.badTxns} transactions. The ledger rows below call out the better card when Catalyst can identify one.
        </p>
      </div>
      {onDismiss ? (
        <button
          type="button"
          aria-label="Dismiss missed opportunity summary"
          onClick={onDismiss}
          style={{
            position: "absolute",
            top: 8,
            right: 8,
            width: 36,
            height: 36,
            minWidth: 36,
            minHeight: 36,
            padding: 0,
            border: "none",
            borderRadius: 999,
            background: "transparent",
            color: T.text.dim,
            display: "grid",
            placeItems: "center",
            cursor: "pointer",
          }}
        >
          <X size={15} strokeWidth={2.4} />
        </button>
      ) : null}
    </div>
  );
}
