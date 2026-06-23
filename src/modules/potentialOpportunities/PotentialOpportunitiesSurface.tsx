import { useEffect, useMemo, useRef } from "react";

import { T } from "../constants.js";
import {
  trackPotentialOpportunitiesViewed,
  trackPotentialOpportunityCtaTapped,
} from "../funnelAnalytics.js";
import { ArrowRight, BadgePercent, Gift, Lock, Repeat, TrendingDown } from "../icons";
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

  if (loading || excludedDemo || items.length === 0) return null;

  return (
    <section
      aria-label="Potential opportunities"
      data-potential-opportunities="true"
      style={{
        borderTop: "1px solid rgba(245, 158, 11, 0.42)",
        borderBottom: `1px solid ${T.border.subtle}`,
        background: "rgba(245, 158, 11, 0.06)",
        padding: "14px 0 12px",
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
                gridTemplateColumns: "minmax(0, 1fr) auto",
                gap: 10,
                alignItems: "center",
                padding: "9px 0",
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
                  minHeight: 34,
                  padding: "7px 9px",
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
            </div>
          );
        })}
      </div>
    </section>
  );
}
