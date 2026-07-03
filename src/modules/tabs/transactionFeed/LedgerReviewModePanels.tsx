import { Suspense, lazy } from "react";

import { T } from "../../constants.js";
import { AlertCircle } from "../../icons";

const LazyProPaywall = lazy(() => import("../ProPaywall.js"));

export function LedgerReviewSummaryBar({ title, onExit }: { title: string; onExit: () => void }) {
  return (
    <div
      data-ledger-review-mode="reward-misses"
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 12,
        padding: "12px 16px",
        borderBottom: `1px solid ${T.border.subtle}`,
        background: T.bg.base,
      }}
    >
      <div style={{ minWidth: 0 }}>
        <div style={{ fontSize: 13, fontWeight: 900, color: T.text.primary }}>{title}</div>
        <div style={{ marginTop: 3, fontSize: 11.5, color: T.text.secondary, lineHeight: 1.4 }}>
          Potential only; sorted by estimated incremental rewards.
        </div>
      </div>
      <button
        type="button"
        onClick={onExit}
        style={{
          border: `1px solid ${T.border.default}`,
          background: T.bg.surface,
          color: T.text.secondary,
          borderRadius: 999,
          padding: "8px 12px",
          fontSize: 11,
          fontWeight: 850,
          cursor: "pointer",
          whiteSpace: "nowrap",
        }}
      >
        Full ledger
      </button>
    </div>
  );
}

export function LedgerReviewGate({
  showPaywall,
  onShowPaywall,
  onClosePaywall,
  onExit,
}: {
  showPaywall: boolean;
  onShowPaywall: () => void;
  onClosePaywall: () => void;
  onExit: () => void;
}) {
  return (
    <div style={{ padding: "18px 16px 24px" }}>
      <div style={{ border: `1px solid ${T.border.subtle}`, background: T.bg.card, borderRadius: T.radius.lg, padding: 16, display: "grid", gap: 12 }}>
        <div style={{ display: "grid", gap: 4 }}>
          <div style={{ fontSize: 13, fontWeight: 900, color: T.text.primary }}>Full ledger review is Pro</div>
          <div style={{ fontSize: 12, color: T.text.secondary, lineHeight: 1.5 }}>
            Free keeps the normal 5-transaction ledger preview. Upgrade to review every better-card callout from the cleaned pipeline.
          </div>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button
            type="button"
            onClick={onShowPaywall}
            style={{ border: `1px solid ${T.accent.primary}2a`, background: `${T.accent.primary}14`, color: T.accent.primary, borderRadius: 999, padding: "9px 12px", fontSize: 11, fontWeight: 850, cursor: "pointer" }}
          >
            See Pro
          </button>
          <button
            type="button"
            onClick={onExit}
            style={{ border: `1px solid ${T.border.default}`, background: "transparent", color: T.text.secondary, borderRadius: 999, padding: "9px 12px", fontSize: 11, fontWeight: 850, cursor: "pointer" }}
          >
            Back to ledger preview
          </button>
        </div>
        {showPaywall && (
          <Suspense fallback={null}>
            <LazyProPaywall onClose={onClosePaywall} source="ledger" />
          </Suspense>
        )}
      </div>
    </div>
  );
}

export function LedgerReviewEmptyState({ onExit }: { onExit: () => void }) {
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        padding: "60px 32px",
        textAlign: "center",
        gap: 12,
      }}
    >
      <AlertCircle size={36} color={T.text.dim} strokeWidth={1.5} />
      <p style={{ fontSize: 14, fontWeight: 700, color: T.text.secondary, margin: 0 }}>No rewards decisions to review</p>
      <p style={{ fontSize: 12, color: T.text.dim, lineHeight: 1.5, margin: 0 }}>
        Catalyst did not find cleaned better-card callouts in the last 90 days.
      </p>
      <button
        type="button"
        onClick={onExit}
        style={{
          padding: "10px 20px",
          borderRadius: T.radius.md,
          border: `1px solid ${T.border.default}`,
          background: T.bg.surface,
          color: T.text.secondary,
          fontSize: 12,
          fontWeight: 700,
          cursor: "pointer",
        }}
      >
        Back to full ledger
      </button>
    </div>
  );
}
