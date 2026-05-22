import type { CSSProperties } from "react";

import { T } from "../constants.js";
import { RefreshCw, Zap } from "../icons";
import { buildPromoLine } from "../planCatalog.js";
import { isGatingEnforced } from "../subscription.js";
import { fmt } from "../utils.js";
import { maskCurrencyText, usePrivacyMode } from "../privacyDisplay.js";
import { SECTION_TONES, sectionOpenStyle } from "../sectionFrame.js";

interface FireProjection {
  savingsRatePct?: number | null;
  status?: string | null;
}

interface SyncState {
  phase?: string;
  message?: string;
  warning?: string | null;
  completedCount?: number;
  requestedCount?: number;
  activeInstitution?: string | null;
}

interface SafetySnapshotSummary {
  level: string;
  safeToSpend: number;
  protectedNeed: number;
}

interface DashboardOverviewProps {
  grade: string;
  score: number;
  scoreColor: string;
  isSmallPhone: boolean;
  isCompactWidth: boolean;
  privacyMode: boolean;
  spendableCash: number;
  ccDebt: number;
  safetySnapshot: SafetySnapshotSummary;
  fireProjection?: FireProjection | null;
  canSync: boolean;
  syncing: boolean;
  syncState: SyncState;
  proEnabled: boolean;
  onOpenAudit: () => void;
  onSync: () => void;
  onViewTransactions: () => void;
  onUpgrade: () => void;
}

interface CompactMetric {
  label: string;
  value: number;
  color: string;
}

export default function DashboardOverview({
  grade,
  score,
  scoreColor,
  isSmallPhone,
  isCompactWidth,
  privacyMode: privacyModeProp,
  spendableCash,
  ccDebt,
  safetySnapshot,
  fireProjection,
  canSync,
  syncing,
  syncState,
  proEnabled,
  onOpenAudit,
  onSync,
  onViewTransactions,
  onUpgrade,
}: DashboardOverviewProps) {
  const privacyMode = usePrivacyMode();
  void privacyModeProp;
  const safeColor =
    safetySnapshot.level === "urgent"
      ? T.status.red
      : safetySnapshot.level === "caution"
        ? T.status.amber
        : T.status.green;

  const metrics: CompactMetric[] = [
    { label: "Checking", value: spendableCash, color: T.text.primary },
    { label: "Card Debt", value: ccDebt, color: ccDebt > 0 ? T.status.red : T.status.green },
  ];

  const showSavingsRate = fireProjection?.savingsRatePct != null && fireProjection.status === "ok";
  const showFreeBanner = shouldShowFreeBanner(proEnabled);
  const runwayPct = Math.max(0, Math.min(100, Number.isFinite(score) ? score : 0));
  const runwayMarkerPct = Math.max(2, Math.min(98, runwayPct));
  const formatPrivateCurrency = (value: number) => {
    const formatted = fmt(value);
    return privacyMode ? maskCurrencyText(formatted) : formatted;
  };

  return (
    <>
      <section
        className="money-runway-detail"
        style={{
          ...sectionOpenStyle(SECTION_TONES.cash, { gap: 0, padding: isSmallPhone ? "16px 0" : "18px 0" }),
          padding: isSmallPhone ? "16px 0" : "18px 0",
          marginBottom: 12,
          background: "transparent",
          boxShadow: "none",
          overflow: "hidden",
        }}
      >
        <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", flexWrap: "wrap", gap: 10, marginBottom: 10 }}>
          <span style={{ fontSize: 10, fontWeight: 850, color: safeColor, letterSpacing: "0.08em", fontFamily: T.font.mono, textTransform: "uppercase" }}>
            Cash Outlook
          </span>
          <button type="button"
            onClick={(event) => {
              event.stopPropagation();
              onOpenAudit();
            }}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: score > 0 ? 6 : 5,
              padding: "6px 10px",
              borderRadius: 99,
              background: "transparent",
              border: "none",
              borderBottom: `1px solid ${score > 0 ? `${scoreColor}40` : T.border.default}`,
              cursor: "pointer",
              borderBottomLeftRadius: 0,
              borderBottomRightRadius: 0,
            }}
          >
            {score > 0 ? (
              <>
                <div style={{ width: 6, height: 6, borderRadius: "50%", background: scoreColor }} />
                <span style={{ fontSize: 11, fontWeight: 800, color: scoreColor, fontFamily: T.font.mono, letterSpacing: "0.02em" }}>
                  Audit {grade} · {score}/100
                </span>
              </>
            ) : (
              <>
                <Zap size={10} color={T.accent.primary} strokeWidth={3} />
                <span style={{ fontSize: 10, fontWeight: 700, color: T.accent.primary }}>Refresh Briefing</span>
              </>
            )}
          </button>
        </div>

        <div style={{ fontSize: 11, color: T.text.secondary, lineHeight: 1.35 }}>
          Portfolio view: accounts, debt, ledger detail · {safetySnapshot.level === "urgent" ? "Action needed" : safetySnapshot.level === "caution" ? "Watch" : "Clear"}
        </div>
        <div
          className="runway-rail"
          aria-label={`Audit score marker ${Math.round(runwayPct)} percent`}
          role="img"
          style={{ marginTop: 10 }}
        >
          <div
            className="runway-fill"
            style={{ width: `${runwayPct}%`, background: `linear-gradient(90deg, ${safeColor}, ${scoreColor})` }}
          />
          <div
            className="runway-marker"
            style={{ left: `${runwayMarkerPct}%`, borderColor: scoreColor, boxShadow: `0 0 0 4px ${scoreColor}12` }}
          />
        </div>
        <div
          style={{
            display: "flex",
            alignItems: "baseline",
            flexWrap: "wrap",
            gap: "8px 18px",
            marginTop: 10,
          }}
        >
          {metrics.map((metric) => (
            <div
              key={metric.label}
              style={{
                display: "flex",
                alignItems: "baseline",
                gap: 7,
                minWidth: isCompactWidth ? "calc(50% - 12px)" : undefined,
              }}
            >
              <div style={{ fontSize: 11, fontWeight: 800, color: T.text.dim, letterSpacing: 0, textTransform: "none", fontFamily: T.font.sans }}>
                {metric.label}
              </div>
              <div style={{ fontSize: 14, fontWeight: 900, color: privacyMode ? T.text.dim : metric.color, fontFamily: T.font.mono, letterSpacing: "-0.02em", fontVariantNumeric: "tabular-nums", fontFeatureSettings: '"tnum" 1' }}>
                {formatPrivateCurrency(metric.value)}
              </div>
            </div>
          ))}
        </div>
      </section>

      {showSavingsRate && (
        <SavingsRateCard pct={fireProjection?.savingsRatePct as number} />
      )}

      <div style={{ display: "flex", gap: 8, marginBottom: 12, flexWrap: "wrap" }}>
        {canSync && (
          <button type="button"
            onClick={onSync}
            disabled={syncing}
            className="hover-btn"
            style={actionButtonStyle(syncing ? "wait" : "pointer")}
          >
            <RefreshCw size={12} strokeWidth={2.5} style={{ animation: syncing ? "ringSweep 1s linear infinite" : "none" }} />
            {syncing ? "SYNC…" : "SYNC"}
          </button>
        )}
        <button type="button"
          onClick={onViewTransactions}
          className="hover-btn"
          style={{
            ...actionButtonStyle("pointer"),
            flex: "1 1 160px",
            position: "relative",
            borderRadius: T.radius.md,
            border: `1px solid ${T.border.default}`,
            background: T.bg.surface,
            color: T.text.primary,
            boxShadow: "none",
          }}
        >
          Ledger{!proEnabled ? " · Pro" : ""}
        </button>
      </div>

      {(syncState.phase === "syncing" || syncState.phase === "warning") && (
        <div
          style={{
            marginBottom: 12,
            padding: "12px 14px",
            borderRadius: T.radius.md,
            border: `1px solid ${syncState.phase === "warning" ? `${T.status.amber}35` : `${T.status.blue}28`}`,
            background:
              syncState.phase === "warning"
                ? `linear-gradient(180deg, ${T.bg.elevated}, ${T.bg.card})`
                : `linear-gradient(180deg, ${T.bg.elevated}, ${T.bg.card})`,
            boxShadow: `inset 0 1px 0 rgba(255,255,255,0.03)`,
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, marginBottom: 8 }}>
            <div style={{ fontSize: 12, fontWeight: 800, color: T.text.primary }}>
              {syncState.phase === "warning" ? "Bank sync needs attention" : syncState.message}
            </div>
            {syncState.phase === "syncing" && (
              <div style={{ fontSize: 11, fontWeight: 700, color: T.text.secondary, fontFamily: T.font.mono }}>
                {(syncState.completedCount || 0)}/{Math.max(syncState.requestedCount || 0, 1)}
              </div>
            )}
          </div>
          {syncState.phase === "syncing" ? (
            <>
              <div
                style={{
                  height: 6,
                  borderRadius: 999,
                  background: T.bg.elevated,
                  overflow: "hidden",
                  border: `1px solid ${T.border.subtle}`,
                  marginBottom: 8,
                }}
              >
                <div
                  style={{
                    width: `${Math.round(((syncState.completedCount || 0) / Math.max(syncState.requestedCount || 0, 1)) * 100)}%`,
                    height: "100%",
                    background: `linear-gradient(90deg, ${T.status.blue}, ${T.accent.primary})`,
                    transition: "width .25s ease",
                  }}
                />
              </div>
              <div style={{ fontSize: 11, color: T.text.secondary }}>
                {syncState.activeInstitution ? `Refreshing ${syncState.activeInstitution}...` : "Refreshing linked accounts..."}
              </div>
            </>
          ) : (
            <div style={{ fontSize: 11, color: T.text.secondary, lineHeight: 1.5 }}>
              {syncState.warning}
            </div>
          )}
        </div>
      )}

      {showFreeBanner && (
        <button type="button"
          onClick={onUpgrade}
          style={{
            display: "inline-flex",
            alignItems: "baseline",
            flexWrap: "wrap",
            gap: "0 4px",
            padding: 0,
            marginBottom: 12,
            border: "none",
            background: "transparent",
            color: T.accent.primary,
            fontSize: 11,
            fontWeight: 700,
            cursor: "pointer",
            textAlign: "left",
            lineHeight: 1.45,
          }}
        >
          Unlock Catalyst Cash Pro · <span style={{ whiteSpace: "nowrap" }}>{buildPromoLine(["chats", "plaid", "ledger"])} →</span>
        </button>
      )}
    </>
  );
}

function SavingsRateCard({ pct }: { pct: number }) {
  const clampedPct = Math.max(0, Math.min(100, pct));
  const rateColor =
    pct >= 20 ? T.status.green : pct >= 10 ? T.status.blue : pct >= 0 ? T.status.amber : T.status.red;
  const rateLabel = pct >= 20 ? "Excellent" : pct >= 10 ? "Good" : pct >= 0 ? "Low" : "Negative";

  return (
    <div style={{ display: "grid", gap: 6, marginBottom: 12 }}>
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 12 }}>
        <div style={{ fontSize: 10, fontWeight: 850, color: T.text.dim, letterSpacing: 0, textTransform: "uppercase", fontFamily: T.font.mono }}>
          SAVINGS RATE
        </div>
        <div style={{ fontSize: 16, fontWeight: 900, color: rateColor, fontFamily: T.font.mono }}>
          {pct.toFixed(0)}%
        </div>
      </div>
      <div style={{ height: 5, borderRadius: 999, background: T.bg.surface, overflow: "hidden", border: `1px solid ${T.border.subtle}` }}>
        <div style={{ width: `${clampedPct}%`, height: "100%", background: rateColor, transition: "width .6s ease" }} />
      </div>
      <div style={{ minWidth: 0, flex: 1 }}>
        <div style={{ fontSize: 13, fontWeight: 800, color: T.text.primary, lineHeight: 1.3 }}>
          {rateLabel}
        </div>
        <div style={{ fontSize: 10, color: T.text.secondary, lineHeight: 1.35, marginTop: 2 }}>
          {pct >= 20
            ? "You're saving more than most. Keep it up."
            : pct >= 10
              ? "Solid ground. Push toward 20% for faster FIRE progress."
              : pct >= 0
                ? "Low savings rate. Look for expenses to cut or income to increase."
                : "Spending exceeds income. Prioritize cash flow repair."}
        </div>
      </div>
    </div>
  );
}

function actionButtonStyle(cursor: "pointer" | "wait"): CSSProperties {
  return {
    flex: 1,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    padding: "12px 14px",
    borderRadius: T.radius.lg,
    border: `1px solid ${T.border.default}`,
    background: T.bg.card,
    color: T.text.primary,
    cursor,
    transition: "transform .2s, opacity .2s, background-color .2s, border-color .2s, color .2s, box-shadow .2s",
    opacity: cursor === "wait" ? 0.7 : 1,
    fontSize: 11,
    fontWeight: 700,
    fontFamily: T.font.sans,
    letterSpacing: 0,
  };
}

function shouldShowFreeBanner(proEnabled: boolean) {
  return isGatingEnforced() && !proEnabled;
}
