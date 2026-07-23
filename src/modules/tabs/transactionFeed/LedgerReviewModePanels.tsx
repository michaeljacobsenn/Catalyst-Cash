import { Suspense, lazy, useEffect, useRef } from "react";

import { T } from "../../constants.js";
import { AlertCircle, Link2 } from "../../icons";

const LazyProPaywall = lazy(() => import("../ProPaywall.js"));

function useDestinationHeadingFocus() {
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  useEffect(() => {
    headingRef.current?.focus({ preventScroll: true });
  }, []);
  return headingRef;
}

export function LedgerReviewSummaryBar({
  title,
  onExit,
  description = "Potential only; sorted by estimated incremental rewards.",
  exitLabel = "Full ledger",
}: {
  title: string;
  onExit: () => void;
  description?: string;
  exitLabel?: string;
}) {
  const headingRef = useDestinationHeadingFocus();

  return (
    <div
      data-ledger-review-mode="reward-misses"
      className="ledger-review-summary-bar"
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
      <div className="ledger-review-summary-bar__copy" style={{ minWidth: 0, flex: "1 1 240px" }}>
        <h2
          ref={headingRef}
          tabIndex={-1}
          style={{ margin: 0, fontSize: 13, fontWeight: 900, color: T.text.primary }}
        >
          {title}
        </h2>
        <div style={{ marginTop: 3, fontSize: 11.5, color: T.text.secondary, lineHeight: 1.4 }}>
          {description}
        </div>
      </div>
      <button
        type="button"
        className="ledger-review-summary-bar__exit"
        onClick={onExit}
        style={{
          minHeight: 44,
          border: `1px solid ${T.border.default}`,
          background: T.bg.surface,
          color: T.text.secondary,
          borderRadius: 999,
          padding: "8px 12px",
          fontSize: 11,
          fontWeight: 850,
          cursor: "pointer",
          whiteSpace: "nowrap",
          flexShrink: 0,
        }}
      >
        {exitLabel}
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
  const headingRef = useDestinationHeadingFocus();
  return (
    <div style={{ padding: "18px 16px 24px" }}>
      <div style={{ border: `1px solid ${T.border.subtle}`, background: T.bg.card, borderRadius: T.radius.lg, padding: 16, display: "grid", gap: 12 }}>
        <div style={{ display: "grid", gap: 4 }}>
          <h2 ref={headingRef} tabIndex={-1} style={{ margin: 0, fontSize: 13, fontWeight: 900, color: T.text.primary }}>Full Ledger Review Is Pro</h2>
          <div style={{ fontSize: 12, color: T.text.secondary, lineHeight: 1.5 }}>
            Free keeps the normal 5-transaction ledger preview. Upgrade to review every better-card callout from the cleaned pipeline.
          </div>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button
            type="button"
            onClick={onShowPaywall}
            style={{ minHeight: 44, border: `1px solid ${T.accent.primary}2a`, background: `${T.accent.primary}14`, color: T.accent.primary, borderRadius: 999, padding: "9px 12px", fontSize: 11, fontWeight: 850, cursor: "pointer" }}
          >
            See Pro
          </button>
          <button
            type="button"
            onClick={onExit}
            style={{ minHeight: 44, border: `1px solid ${T.border.default}`, background: "transparent", color: T.text.secondary, borderRadius: 999, padding: "9px 12px", fontSize: 11, fontWeight: 850, cursor: "pointer" }}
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
  const headingRef = useDestinationHeadingFocus();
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
      <h2 ref={headingRef} tabIndex={-1} style={{ fontSize: 14, fontWeight: 700, color: T.text.secondary, margin: 0 }}>No Rewards Decisions to Review</h2>
      <p style={{ fontSize: 12, color: T.text.dim, lineHeight: 1.5, margin: 0 }}>
        Catalyst did not find cleaned better-card callouts in the last 90 days.
      </p>
      <button
        type="button"
        onClick={onExit}
        style={{
          minHeight: 44,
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

export function ExpenseLedgerEmptyState({ onExit }: { onExit: () => void }) {
  const headingRef = useDestinationHeadingFocus();
  return (
    <div
      style={{
        minHeight: 360,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        padding: "48px 28px",
        textAlign: "center",
        gap: 10,
      }}
    >
      <span
        aria-hidden="true"
        style={{
          width: 52,
          height: 52,
          display: "inline-grid",
          placeItems: "center",
          border: `1px solid ${T.accent.primary}38`,
          borderRadius: 17,
          background: `${T.accent.primary}12`,
          color: T.accent.primary,
        }}
      >
        <Link2 size={23} />
      </span>
      <h2 ref={headingRef} tabIndex={-1} style={{ margin: "4px 0 0", color: T.text.primary, fontSize: 15, fontWeight: 900 }}>No Linked Charges Available</h2>
      <p style={{ maxWidth: 300, margin: 0, color: T.text.dim, fontSize: 12, lineHeight: 1.55 }}>
        This expense has no available Ledger charges in the current snapshot. Its saved relationship remains intact.
      </p>
      <button
        type="button"
        onClick={onExit}
        style={{
          minHeight: 44,
          marginTop: 7,
          padding: "0 18px",
          border: `1px solid ${T.accent.primary}42`,
          borderRadius: 12,
          background: `${T.accent.primary}14`,
          color: T.accent.primary,
          fontSize: 12,
          fontWeight: 850,
          cursor: "pointer",
        }}
      >
        Show all transactions
      </button>
    </div>
  );
}
