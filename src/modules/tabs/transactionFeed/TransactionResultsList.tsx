import { Suspense, lazy } from "react";

import { ChevronDown, Lock } from "../../icons";
import { haptic } from "../../haptics.js";
import { T } from "../../constants.js";
import { maskCurrencyText, usePrivacyMode } from "../../privacyDisplay.js";
import { Card } from "../../ui.js";
import { formatDateHeader } from "./helpers";
import { TransactionRow } from "./TransactionRow";
import type { IconComponent, TransactionGroup, TransactionRecord, TransactionStats } from "./types";

const LazyProPaywall = lazy(() => import("../ProPaywall.js"));

interface TransactionResultsListProps {
  grouped: TransactionGroup[];
  stats: TransactionStats;
  fetchedAt: string | null;
  filteredCount: number;
  visibleCount: number;
  visibleTransactionCount: number;
  embedded: boolean;
  proEnabled: boolean;
  isDemoLedger: boolean;
  showPaywall: boolean;
  categoryIconMap: Record<string, IconComponent>;
  reviewingTransactionId: string | null;
  onToggleReview: (transaction: TransactionRecord) => void;
  onRemoveTransaction: ((transaction: TransactionRecord) => void | Promise<void>) | undefined;
  onShowMore: () => void;
  onShowPaywall: () => void;
  onClosePaywall: () => void;
}

export function TransactionResultsList({
  grouped,
  stats,
  fetchedAt,
  filteredCount,
  visibleCount,
  visibleTransactionCount,
  embedded,
  proEnabled,
  isDemoLedger,
  showPaywall,
  categoryIconMap,
  reviewingTransactionId,
  onToggleReview,
  onRemoveTransaction,
  onShowMore,
  onShowPaywall,
  onClosePaywall,
}: TransactionResultsListProps) {
  const privacyMode = usePrivacyMode();
  const displayGroupTotal = (value: number) => {
    const formatted = value.toLocaleString("en-US", { style: "currency", currency: "USD" });
    return privacyMode ? maskCurrencyText(formatted) : formatted;
  };

  return (
    <>
      {grouped.map((group, gi) => (
        <div key={group.date}>
          <div className="txn-date-header" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "8px 16px", background: T.bg.navGlass, borderBottom: `1px solid ${T.border.subtle}`, animationDelay: `${gi * 0.03}s` }}>
            <span style={{ fontSize: 12, fontWeight: 800, color: T.text.primary, letterSpacing: "0.01em" }}>{formatDateHeader(group.date)}</span>
            <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
              {group.creditTotal > 0 && <span style={{ fontSize: 11, fontWeight: 700, color: T.status.green, fontVariantNumeric: "tabular-nums" }}>+{displayGroupTotal(group.creditTotal)}</span>}
              <span style={{ fontSize: 11, fontWeight: 700, color: T.text.dim, fontVariantNumeric: "tabular-nums" }}>−{displayGroupTotal(group.total)}</span>
            </div>
          </div>

          {group.txns.map((txn, ti) => (
            <TransactionRow
              key={txn.id || `${group.date}-${ti}`}
              txn={txn}
              animationDelay={`${(gi * 5 + ti) * 0.02}s`}
              categoryIconMap={categoryIconMap}
              isReviewing={reviewingTransactionId === txn.id}
              onRemove={onRemoveTransaction}
              onToggleReview={() => onToggleReview(txn)}
            />
          ))}
        </div>
      ))}

      {!embedded && !proEnabled && !isDemoLedger && visibleTransactionCount > 0 && (
        <div style={{ padding: "8px 16px 24px" }}>
          <Card style={{ background: `linear-gradient(135deg, ${T.bg.card}, ${T.accent.primary}0F)`, border: `1px solid ${T.border.subtle}`, display: "flex", flexDirection: "column", alignItems: "stretch", textAlign: "left", padding: 18, gap: 14 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
              <div style={{ width: 42, height: 42, borderRadius: 14, background: `${T.accent.primary}18`, border: `1px solid ${T.accent.primary}20`, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                <Lock size={20} color={T.accent.primary} />
              </div>
              <div>
                <div style={{ fontSize: 10, fontWeight: 900, color: T.accent.primary, fontFamily: T.font.mono, letterSpacing: "0.08em", marginBottom: 3 }}>PRO LEDGER</div>
                <h4 style={{ fontSize: 16, fontWeight: 800, color: T.text.primary, margin: 0 }}>Unlock Full Ledger</h4>
              </div>
            </div>
            <p style={{ fontSize: 13, color: T.text.secondary, margin: 0, lineHeight: 1.55 }}>
              Free includes a live 5-transaction preview for one linked institution. Upgrade to Pro for full multi-account search, deeper filtering, export, and the complete ledger.
            </p>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
              <div style={{ fontSize: 11, color: T.text.dim, lineHeight: 1.45 }}>Better for cleanup, audits, and recurring-spend analysis.</div>
              <button type="button" onClick={() => { haptic.medium(); onShowPaywall(); }} style={{ padding: "10px 14px", borderRadius: 12, border: `1px solid ${T.accent.primary}2a`, background: `${T.accent.primary}14`, color: T.accent.primary, fontSize: 12, fontWeight: 800, cursor: "pointer" }}>
                See Pro
              </button>
            </div>
          </Card>
        </div>
      )}

      {showPaywall && (
        <Suspense fallback={null}>
          <LazyProPaywall onClose={onClosePaywall} source="ledger" />
        </Suspense>
      )}

      {proEnabled && visibleCount < filteredCount && (
        <div style={{ padding: "16px", display: "flex", justifyContent: "center" }}>
          <button type="button" onClick={onShowMore} style={{ display: "flex", alignItems: "center", gap: 6, padding: "10px 24px", borderRadius: T.radius.lg, border: `1px solid ${T.border.default}`, background: T.bg.surface, color: T.text.secondary, fontSize: 12, fontWeight: 700, cursor: "pointer", fontFamily: T.font.mono }}>
            <ChevronDown size={14} />
            Show More ({filteredCount - visibleCount} remaining)
          </button>
        </div>
      )}

      <div style={{ padding: "16px", textAlign: "center", fontSize: 10, color: T.text.muted, fontFamily: T.font.mono }}>
        {stats.count} transaction{stats.count !== 1 ? "s" : ""}
        {fetchedAt && ` · Updated ${new Date(fetchedAt).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}`}
      </div>
    </>
  );
}
