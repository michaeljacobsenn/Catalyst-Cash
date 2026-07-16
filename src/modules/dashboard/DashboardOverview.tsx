import { T } from "../constants.js";
import { RefreshCw } from "../icons";
import { maskCurrencyText, usePrivacyMode } from "../privacyDisplay.js";
import { fmt } from "../utils.js";
import { getBalanceColor } from "./financialPresentation.js";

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

interface DashboardOverviewProps {
  isCompactWidth: boolean;
  privacyMode: boolean;
  spendableCash: number;
  ccDebt: number;
  fireProjection?: FireProjection | null;
  canSync: boolean;
  syncing: boolean;
  syncState: SyncState;
  proEnabled: boolean;
  isDemo: boolean;
  onSync: () => void;
  onViewTransactions: () => void;
}

interface MetricCellProps {
  color: string;
  detail: string;
  label: string;
  value: string;
}

function finiteCount(value: unknown): number {
  const numeric = typeof value === "number" ? value : Number(value);
  return Number.isFinite(numeric) && numeric > 0 ? Math.floor(numeric) : 0;
}

function savingsRatePresentation(value: unknown) {
  const numeric = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(numeric)) return null;
  const pct = Math.max(-999, Math.min(999, numeric));
  if (pct >= 20) return { pct, color: T.status.green, detail: "Strong savings pace" };
  if (pct >= 10) return { pct, color: T.status.blue, detail: "Healthy savings pace" };
  if (pct >= 0) return { pct, color: T.status.amber, detail: "Limited room to save" };
  return { pct, color: T.status.red, detail: "Spending is above income" };
}

function MetricCell({ color, detail, label, value }: MetricCellProps) {
  return (
    <div style={{ minWidth: 0, padding: "12px", borderRadius: T.radius.sm, background: T.bg.card }}>
      <div style={{ color: T.text.dim, fontSize: 9.5, fontWeight: 850, fontFamily: T.font.mono }}>
        {label}
      </div>
      <div style={{ marginTop: 5, color, fontSize: 18, fontWeight: 900, fontFamily: T.font.mono, fontVariantNumeric: "tabular-nums" }}>
        {value}
      </div>
      <div style={{ marginTop: 4, color: T.text.muted, fontSize: 9.5, lineHeight: 1.35 }}>
        {detail}
      </div>
    </div>
  );
}

export default function DashboardOverview({
  isCompactWidth,
  privacyMode: privacyModeProp,
  spendableCash,
  ccDebt,
  fireProjection,
  canSync,
  syncing,
  syncState,
  proEnabled,
  isDemo,
  onSync,
  onViewTransactions,
}: DashboardOverviewProps) {
  const privacyMode = usePrivacyMode();
  void privacyModeProp;
  const checking = Number.isFinite(spendableCash) ? spendableCash : 0;
  const cardDebt = Number.isFinite(ccDebt) ? Math.max(0, ccDebt) : 0;
  const savingsRate = fireProjection?.status === "ok"
    ? savingsRatePresentation(fireProjection.savingsRatePct)
    : null;
  const completedCount = finiteCount(syncState.completedCount);
  const requestedCount = Math.max(1, finiteCount(syncState.requestedCount));
  const syncPercent = Math.max(0, Math.min(100, Math.round((completedCount / requestedCount) * 100)));
  const formatPrivateCurrency = (value: number) => {
    const formatted = fmt(value);
    return privacyMode ? maskCurrencyText(formatted) : formatted;
  };
  const ledgerTitle = isDemo ? "Preview Demo Ledger" : proEnabled ? "Review Ledger" : "Preview Ledger";
  const ledgerDetail = isDemo
    ? "Sample transactions · No live data pull"
    : proEnabled
      ? "Transactions and card decisions"
      : "5 cached transactions · Pro unlocks full review";
  const ledgerAction = isDemo ? "Sample" : proEnabled ? "Open" : "Preview";

  return (
    <section data-account-summary="true" style={{ display: "grid", gap: 14, marginBottom: 12 }}>
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 16 }}>
        <div>
          <div style={{ color: T.text.primary, fontSize: 14, fontWeight: 850 }}>Cash &amp; Debt</div>
          <div style={{ marginTop: 3, color: T.text.secondary, fontSize: 10.5, lineHeight: 1.4 }}>
            Current tracked balances and savings pace.
          </div>
        </div>
        {canSync ? (
          <button
            type="button"
            onClick={onSync}
            disabled={syncing}
            style={{
              minHeight: 36,
              padding: "0 10px",
              gap: 6,
              borderRadius: 99,
              border: `1px solid ${T.border.subtle}`,
              background: "transparent",
              color: T.text.secondary,
              fontSize: 9.5,
              fontWeight: 800,
              opacity: syncing ? 0.65 : 1,
            }}
          >
            <RefreshCw size={11} strokeWidth={2.4} style={{ animation: syncing ? "ringSweep 1s linear infinite" : "none" }} />
            {syncing ? "Syncing" : "Sync"}
          </button>
        ) : null}
      </div>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: isCompactWidth ? "repeat(2, minmax(0, 1fr))" : `repeat(${savingsRate ? 3 : 2}, minmax(0, 1fr))`,
          gap: 8,
        }}
      >
        <MetricCell
          label="Checking"
          value={formatPrivateCurrency(checking)}
          color={privacyMode ? T.text.dim : getBalanceColor(checking, T.text.secondary)}
          detail="Tracked checking balance"
        />
        <MetricCell
          label="Card Debt"
          value={formatPrivateCurrency(cardDebt)}
          color={privacyMode ? T.text.dim : cardDebt > 0 ? T.status.red : T.status.green}
          detail={cardDebt > 0 ? "Tracked revolving balance" : "No tracked card debt"}
        />
        {savingsRate ? (
          <div style={{ gridColumn: isCompactWidth ? "1 / -1" : undefined }}>
            <MetricCell
              label="Savings rate"
              value={`${savingsRate.pct.toFixed(0)}%`}
              color={savingsRate.color}
              detail={savingsRate.detail}
            />
          </div>
        ) : null}
      </div>

      <button
        type="button"
        onClick={onViewTransactions}
        style={{
          width: "100%",
          minHeight: 52,
          display: "flex",
          justifyContent: "space-between",
          gap: 14,
          padding: "10px 12px",
          borderRadius: T.radius.sm,
          border: `1px solid ${T.border.subtle}`,
          background: "transparent",
          color: T.text.primary,
          textAlign: "left",
          boxShadow: "none",
        }}
      >
        <span style={{ display: "grid", gap: 2 }}>
          <span style={{ fontSize: 11.5, fontWeight: 850 }}>{ledgerTitle}</span>
          <span style={{ color: T.text.muted, fontSize: 9.5, fontWeight: 600 }}>
            {ledgerDetail}
          </span>
        </span>
        <span style={{ color: proEnabled ? T.text.secondary : T.accent.primary, fontSize: 10, fontWeight: 850 }}>
          {ledgerAction} →
        </span>
      </button>

      {(syncState.phase === "syncing" || syncState.phase === "warning") ? (
        <div
          style={{
            padding: "12px",
            borderRadius: T.radius.sm,
            border: `1px solid ${syncState.phase === "warning" ? `${T.status.amber}35` : `${T.status.blue}28`}`,
            background: T.bg.card,
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", gap: 12, color: T.text.primary, fontSize: 11, fontWeight: 800 }}>
            <span>{syncState.phase === "warning" ? "Bank sync needs attention" : syncState.message}</span>
            {syncState.phase === "syncing" ? <span style={{ color: T.text.secondary, fontFamily: T.font.mono }}>{completedCount}/{requestedCount}</span> : null}
          </div>
          {syncState.phase === "syncing" ? (
            <>
              <div style={{ height: 5, marginTop: 9, borderRadius: 99, overflow: "hidden", background: T.bg.surface }}>
                <div style={{ width: `${syncPercent}%`, height: "100%", background: T.status.blue, transition: "width .25s ease" }} />
              </div>
              <div style={{ marginTop: 7, color: T.text.secondary, fontSize: 10 }}>
                {syncState.activeInstitution ? `Refreshing ${syncState.activeInstitution}...` : "Refreshing linked accounts..."}
              </div>
            </>
          ) : (
            <div style={{ marginTop: 6, color: T.text.secondary, fontSize: 10.5, lineHeight: 1.45 }}>{syncState.warning}</div>
          )}
        </div>
      ) : null}
    </section>
  );
}
