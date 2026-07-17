import type { CSSProperties, ReactNode } from "react";

import { Badge as UIBadge, Card as UICard } from "../../ui.js";
import { Zap } from "../../icons";
import { T } from "../../constants.js";
import { formatIsoDateMmDdYyyy } from "../../dateDisplay.js";
import { haptic } from "../../haptics.js";
import { maskCurrencyText, usePrivacyMode } from "../../privacyDisplay.js";
import type { DetectedRenewalSuggestion } from "../../renewalLedgerLinks/types.js";
import { fmt } from "../../utils.js";

interface DetectedSubscriptionsCardProps {
  detected: DetectedRenewalSuggestion[];
  onReviewSuggestion: (suggestion: DetectedRenewalSuggestion) => void;
  onNotRecurring: (suggestion: DetectedRenewalSuggestion) => void;
}

interface CardProps {
  children?: ReactNode;
  animate?: boolean;
  variant?: string;
  style?: CSSProperties;
}

interface BadgeProps {
  children?: ReactNode;
  variant?: string;
  size?: string;
}

const Card = UICard as unknown as (props: CardProps) => ReactNode;
const Badge = UIBadge as unknown as (props: BadgeProps) => ReactNode;

export default function DetectedSubscriptionsCard({
  detected,
  onReviewSuggestion,
  onNotRecurring,
}: DetectedSubscriptionsCardProps) {
  const privacyMode = usePrivacyMode();
  if (!detected.length) return null;

  return (
    <Card
      animate
      variant="glass"
      style={{
        marginBottom: 16,
        padding: 0,
        overflow: "hidden",
        border: `1px solid ${T.border.default}`,
        boxShadow: T.shadow.card
      }}
    >
      <div
        style={{
          padding: "12px 14px",
          background: T.bg.elevated,
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          borderBottom: `1px solid ${T.accent.primary}20`
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <Zap size={14} color={T.accent.primary} />
          <span style={{ fontSize: 13, fontWeight: 700, color: T.text.primary }}>
            Suggested recurring expenses
          </span>
        </div>
        <Badge variant="accent" size="sm">{detected.length} found</Badge>
      </div>
      <div style={{ padding: "8px 14px" }}>
        {detected.map((sub, i) => (
          <div
            key={sub.id}
            style={{
              display: "flex",
              alignItems: "flex-start",
              justifyContent: "space-between",
              padding: "12px 0",
              borderBottom: i === detected.length - 1 ? "none" : `1px solid ${T.border.subtle}`
            }}
          >
            <div style={{ display: "flex", gap: 10, minWidth: 0 }}>
              <div aria-hidden="true" style={{ width: 36, height: 36, flex: "0 0 36px", display: "grid", placeItems: "center", border: `1px solid ${T.border.default}`, color: T.accent.primary, fontWeight: 900 }}>
                {sub.name.slice(0, 1).toUpperCase()}
              </div>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 14, fontWeight: 700, color: T.text.primary }}>{sub.name}</div>
                <div style={{ fontSize: 12, color: T.text.secondary, marginTop: 3 }}>
                  {privacyMode ? maskCurrencyText(fmt(sub.amount)) : fmt(sub.amount)} · {sub.cadence}
                </div>
                <div style={{ fontSize: 12, color: T.text.dim, marginTop: 3 }}>
                  {sub.occurrenceCount || sub.transactionIds?.length || 0} posted charge{(sub.occurrenceCount || sub.transactionIds?.length) === 1 ? "" : "s"} · last {formatIsoDateMmDdYyyy(sub.lastSeenAt || sub.txDate, sub.lastSeenAt || sub.txDate)}
                  {sub.paymentSource?.label || sub.chargedTo ? ` · ${sub.paymentSource?.label || sub.chargedTo}` : ""}
                </div>
                <div style={{ fontSize: 11, color: T.accent.primary, marginTop: 4, fontWeight: 800 }}>
                  {sub.matchTier === "strong" ? "Strong match" : sub.matchTier === "possible" ? "Possible match" : "Likely match"}
                </div>
              </div>
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "flex-end", gap: 4 }}>
                <button type="button"
                  aria-label={`Review suggested recurring expense ${sub.name}`}
                  onClick={() => {
                    onReviewSuggestion(sub);
                    haptic.selection();
                  }}
                  style={{
                    background: "transparent", color: T.accent.primary, border: "none",
                    minHeight: 44, padding: "0 10px", fontWeight: 800, cursor: "pointer"
                  }}
                >
                  Review
                </button>
                <button type="button"
                  aria-label={`Mark ${sub.name} as not recurring`}
                  onClick={() => {
                    onNotRecurring(sub);
                    haptic.light();
                  }}
                  style={{
                    background: "transparent", color: T.text.secondary, border: "none",
                    minHeight: 44, padding: "0 10px", fontWeight: 800, cursor: "pointer"
                  }}
                >
                  Not recurring
                </button>
            </div>
          </div>
        ))}
      </div>
    </Card>
  );
}
