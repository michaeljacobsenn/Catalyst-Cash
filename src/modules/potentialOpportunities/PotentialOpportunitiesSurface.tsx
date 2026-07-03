import { useEffect, useMemo, useRef } from "react";

import { T } from "../constants.js";
import {
  trackPotentialOpportunitiesViewed,
  trackPotentialOpportunityCtaTapped,
} from "../funnelAnalytics.js";
import { ArrowRight, BadgePercent, Gift, Lock, Repeat, TrendingDown, X } from "../icons";
import { maskCurrencyText } from "../privacyDisplay.js";
import type { PotentialOpportunityItem, PotentialOpportunitySourceType } from "./model.js";

interface PotentialOpportunitiesSurfaceProps {
  items: PotentialOpportunityItem[];
  loading?: boolean;
  excludedDemo?: boolean;
  privacyMode?: boolean;
  tier: "free" | "pro";
  hasRealizedProof: boolean;
  sourceTypes: PotentialOpportunitySourceType[];
  sourceCountBucket: string;
  onAction: (item: PotentialOpportunityItem) => void | Promise<void>;
  /** Hide an item (display preference only — never counts as acting on it). */
  onDismiss?: (item: PotentialOpportunityItem) => void | Promise<void>;
  onRestoreDismissed?: () => void | Promise<void>;
  dismissedCount?: number;
}

function formatPotentialAmount(cents?: number | null, privacyMode = false) {
  if (!cents || cents <= 0) return null;
  const formatted = (cents / 100).toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  });
  return privacyMode ? maskCurrencyText(formatted) : formatted;
}

function iconForSource(sourceType: PotentialOpportunitySourceType) {
  if (sourceType === "missed_rewards") return BadgePercent;
  if (sourceType === "welcome_bonus") return Gift;
  if (sourceType === "renewal_savings") return TrendingDown;
  return Repeat;
}

export default function PotentialOpportunitiesSurface({
  items,
  loading = false,
  excludedDemo = false,
  privacyMode = false,
  tier,
  hasRealizedProof,
  sourceTypes,
  sourceCountBucket,
  onAction,
  onDismiss,
  onRestoreDismissed,
  dismissedCount = 0,
}: PotentialOpportunitiesSurfaceProps) {
  const viewKey = useMemo(
    () => `${tier}:${sourceCountBucket}:${sourceTypes.join("|")}:${hasRealizedProof ? "realized" : "none"}`,
    [hasRealizedProof, sourceCountBucket, sourceTypes, tier]
  );
  const trackedViewKey = useRef<string | null>(null);

  useEffect(() => {
    if (loading || excludedDemo || items.length === 0 || trackedViewKey.current === viewKey) return;
    trackedViewKey.current = viewKey;
    void trackPotentialOpportunitiesViewed({
      surface: "dashboard",
      sourceCountBucket,
      sourceTypes,
      hasRealizedProof,
      tier,
    });
  }, [excludedDemo, hasRealizedProof, items.length, loading, sourceCountBucket, sourceTypes, tier, viewKey]);

  const showRestore = Boolean(onRestoreDismissed) && dismissedCount > 0;
  // Keep the section mounted while everything is dismissed so the restore
  // affordance stays reachable; hidden items must never be unrecoverable.
  if (loading || excludedDemo || (items.length === 0 && !showRestore)) return null;

  return (
    <section
      aria-label="Potential opportunities"
      data-potential-opportunities="true"
      style={{
        // Amber emphasis lives in the border, not a background wash: a
        // full-bleed tint under a top rule read as a smeared glow on device.
        border: "1px solid rgba(245, 158, 11, 0.38)",
        borderRadius: T.radius.sm,
        background: "transparent",
        padding: "14px 14px 12px",
        display: "flex",
        flexDirection: "column",
        gap: 10,
      }}
    >
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ color: T.status.amber, fontSize: 10, fontWeight: 900, fontFamily: T.font.mono, letterSpacing: 0, textTransform: "uppercase" }}>
            Potential opportunities
          </div>
          <div style={{ marginTop: 4, color: T.text.secondary, fontSize: 12, lineHeight: 1.45, maxWidth: 580 }}>
            These are signals from your tracked activity. They are not counted as tracked value until you act and record the outcome.
          </div>
        </div>
        {tier === "free" ? (
          <span style={{ display: "inline-flex", alignItems: "center", gap: 5, color: T.text.dim, fontSize: 10, fontWeight: 850, fontFamily: T.font.mono }}>
            <Lock size={12} strokeWidth={2.4} />
            Details gated
          </span>
        ) : null}
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        {items.map((item) => {
          const Icon = iconForSource(item.sourceType);
          const amount = item.restricted ? null : formatPotentialAmount(item.amountCents, privacyMode);
          return (
            <div
              key={item.id}
              style={{
                display: "grid",
                gap: 9,
                padding: "10px 0",
                borderTop: `1px solid ${T.border.subtle}`,
              }}
            >
              <div style={{ minWidth: 0, display: "flex", alignItems: "flex-start", gap: 9 }}>
                <span
                  aria-hidden="true"
                  style={{
                    width: 28,
                    height: 28,
                    borderRadius: 8,
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                    flex: "0 0 auto",
                    color: T.status.amber,
                    background: "rgba(245, 158, 11, 0.12)",
                    border: "1px solid rgba(245, 158, 11, 0.28)",
                  }}
                >
                  <Icon size={15} strokeWidth={2.4} />
                </span>
                <span style={{ minWidth: 0 }}>
                  <span style={{ display: "flex", alignItems: "baseline", gap: 8, flexWrap: "wrap" }}>
                    <span style={{ color: T.text.primary, fontSize: 13, fontWeight: 850, lineHeight: 1.25 }}>{item.title}</span>
                    {amount ? (
                      <span style={{ color: T.status.amber, fontSize: 11, fontWeight: 900, fontFamily: T.font.mono }}>
                        Potential {amount}
                      </span>
                    ) : null}
                  </span>
                  <span style={{ display: "block", marginTop: 3, color: T.text.secondary, fontSize: 11.5, lineHeight: 1.35 }}>
                    {item.detail}
                  </span>
                </span>
              </div>
              {/* Action row sits under the copy, aligned with the text column
                  (28px icon + 9px gap), so the CTA never squeezes the copy
                  into a narrow column on phones. */}
              <span style={{ display: "flex", alignItems: "center", gap: 6, paddingLeft: 37 }}>
                <button
                  type="button"
                  className="hover-btn"
                  onClick={(event) => {
                    event.stopPropagation();
                    void trackPotentialOpportunityCtaTapped({
                      surface: "dashboard",
                      sourceType: item.sourceType,
                      action: item.action,
                      tier,
                    });
                    void onAction(item);
                  }}
                  style={{
                    flex: "1 1 auto",
                    minHeight: 34,
                    padding: "7px 12px",
                    borderRadius: 8,
                    border: "1px solid rgba(245, 158, 11, 0.34)",
                    background: "rgba(15, 23, 42, 0.18)",
                    color: T.text.primary,
                    fontSize: 11,
                    fontWeight: 850,
                    cursor: "pointer",
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 6,
                    whiteSpace: "nowrap",
                  }}
                >
                  {item.actionLabel}
                  <ArrowRight size={13} strokeWidth={2.5} />
                </button>
                {onDismiss ? (
                  <button
                    type="button"
                    className="hover-btn"
                    aria-label={`Dismiss: ${item.title}`}
                    // Display preference only — intentionally no CTA telemetry
                    // and no outcome recording on this path.
                    onClick={(event) => {
                      event.stopPropagation();
                      void onDismiss(item);
                    }}
                    style={{
                      flex: "0 0 auto",
                      minHeight: 34,
                      minWidth: 34,
                      padding: 0,
                      borderRadius: 8,
                      border: `1px solid ${T.border.subtle}`,
                      background: "transparent",
                      color: T.text.dim,
                      cursor: "pointer",
                      display: "inline-flex",
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <X size={13} strokeWidth={2.5} />
                  </button>
                ) : null}
              </span>
            </div>
          );
        })}
      </div>

      {showRestore ? (
        <div style={{ borderTop: `1px solid ${T.border.subtle}`, paddingTop: 8 }}>
          <button
            type="button"
            className="hover-btn"
            onClick={() => {
              void onRestoreDismissed?.();
            }}
            style={{
              border: "none",
              background: "transparent",
              padding: "4px 0",
              color: T.text.dim,
              fontSize: 11,
              fontWeight: 800,
              fontFamily: T.font.mono,
              cursor: "pointer",
            }}
          >
            Show {dismissedCount} dismissed opportunit{dismissedCount === 1 ? "y" : "ies"}
          </button>
        </div>
      ) : null}
    </section>
  );
}
