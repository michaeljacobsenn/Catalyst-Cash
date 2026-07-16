import { useEffect, useMemo, useRef, useState } from "react";

import { T } from "../constants.js";
import {
  trackPotentialOpportunitiesViewed,
  trackPotentialOpportunityCtaTapped,
} from "../funnelAnalytics.js";
import { ArrowRight, BadgePercent, Banknote, Gift, Lock, Repeat, RotateCw, Trash2, TrendingDown, X } from "../icons";
import { maskCurrencyText } from "../privacyDisplay.js";
import { titleCaseHeading } from "../textCase.js";
import type { PotentialOpportunityItem, PotentialOpportunitySourceType } from "./model.js";

interface PotentialOpportunitiesSurfaceProps {
  items: PotentialOpportunityItem[];
  dismissedItems?: PotentialOpportunityItem[];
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
  onRestoreDismissedItem?: (item: PotentialOpportunityItem) => void | Promise<void>;
  onDeleteDismissedItem?: (item: PotentialOpportunityItem) => void | Promise<void>;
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
  if (sourceType === "idle_cash") return Banknote;
  if (sourceType === "renewal_savings") return TrendingDown;
  return Repeat;
}

function DismissedOpportunitiesReview({
  items,
  onRestore,
  onDeleteForever,
}: {
  items: PotentialOpportunityItem[];
  onRestore?: (item: PotentialOpportunityItem) => void | Promise<void>;
  onDeleteForever?: (item: PotentialOpportunityItem) => void | Promise<void>;
}) {
  const [expanded, setExpanded] = useState(false);
  const count = items.length;

  return (
    <section
      aria-label="Dismissed opportunities"
      data-potential-opportunities-dismissed="true"
      style={{
        borderTop: `1px solid ${T.border.subtle}`,
        borderBottom: `1px solid ${T.border.subtle}`,
        background: "transparent",
      }}
    >
      <div style={{ minHeight: 42, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, padding: "8px 2px" }}>
        <span style={{ color: T.text.secondary, fontSize: 11.5, fontWeight: 800, fontFamily: T.font.mono }}>
          {count} dismissed opportunit{count === 1 ? "y" : "ies"}
        </span>
        {expanded ? (
          <button
            type="button"
            className="hover-btn"
            aria-label="Close dismissed opportunities review"
            onClick={() => setExpanded(false)}
            style={{
              width: 30,
              minWidth: 30,
              height: 30,
              minHeight: 30,
              border: "none",
              background: "transparent",
              color: T.text.dim,
              cursor: "pointer",
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <X size={14} strokeWidth={2.5} />
          </button>
        ) : (
          <button
            type="button"
            className="hover-btn"
            aria-expanded={false}
            onClick={() => setExpanded(true)}
            style={{
              border: "none",
              background: "transparent",
              padding: "5px 2px",
              color: T.accent.primary,
              fontSize: 11.5,
              fontWeight: 850,
              cursor: "pointer",
            }}
          >
            · View
          </button>
        )}
      </div>

      {expanded ? (
        <div data-dismissed-opportunities-review="true" style={{ display: "grid", gap: 0, paddingBottom: 4 }}>
          {items.map((item) => (
            <div key={item.id} style={{ display: "grid", gap: 8, padding: "10px 2px", borderTop: `1px solid ${T.border.subtle}` }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ color: T.text.primary, fontSize: 12.5, fontWeight: 850, lineHeight: 1.3 }}>{titleCaseHeading(item.title)}</div>
                <div style={{ marginTop: 3, color: T.text.secondary, fontSize: 10.5, lineHeight: 1.35 }}>{item.detail}</div>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 7, flexWrap: "wrap" }}>
                <button
                  type="button"
                  className="hover-btn"
                  onClick={() => void onRestore?.(item)}
                  style={{
                    minHeight: 32,
                    padding: "6px 10px",
                    borderRadius: 8,
                    border: `1px solid ${T.border.subtle}`,
                    background: "transparent",
                    color: T.text.primary,
                    fontSize: 10.5,
                    fontWeight: 850,
                    cursor: "pointer",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 6,
                  }}
                >
                  <RotateCw size={12} strokeWidth={2.4} />
                  Restore
                </button>
                <button
                  type="button"
                  className="hover-btn"
                  onClick={() => {
                    const confirmed = window.confirm(`Delete "${item.title}" forever? It will stay hidden unless its source identity changes.`);
                    if (confirmed) void onDeleteForever?.(item);
                  }}
                  style={{
                    minHeight: 32,
                    padding: "6px 10px",
                    borderRadius: 8,
                    border: `1px solid ${T.status.red}44`,
                    background: "transparent",
                    color: T.status.red,
                    fontSize: 10.5,
                    fontWeight: 850,
                    cursor: "pointer",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 6,
                  }}
                >
                  <Trash2 size={12} strokeWidth={2.4} />
                  Delete forever
                </button>
              </div>
            </div>
          ))}
        </div>
      ) : null}
    </section>
  );
}

export default function PotentialOpportunitiesSurface({
  items,
  dismissedItems = [],
  loading = false,
  excludedDemo = false,
  privacyMode = false,
  tier,
  hasRealizedProof,
  sourceTypes,
  sourceCountBucket,
  onAction,
  onDismiss,
  onRestoreDismissedItem,
  onDeleteDismissedItem,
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

  const hasDismissedItems = dismissedCount > 0 && dismissedItems.length > 0;
  if (loading || excludedDemo || (items.length === 0 && !hasDismissedItems)) return null;

  return (
    <div data-potential-opportunities-area="true" style={{ display: "grid", gap: 8 }}>
      {items.length > 0 ? (
        <section
      aria-label="Potential Opportunities"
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
          <div style={{ color: T.status.amber, fontSize: 10, fontWeight: 900, fontFamily: T.font.mono, letterSpacing: "0.025em" }}>
            Potential Opportunities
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
                    <span style={{ color: T.text.primary, fontSize: 13, fontWeight: 850, lineHeight: 1.25 }}>{titleCaseHeading(item.title)}</span>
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

        </section>
      ) : null}
      {hasDismissedItems ? (
        <DismissedOpportunitiesReview
          items={dismissedItems}
          {...(onRestoreDismissedItem ? { onRestore: onRestoreDismissedItem } : {})}
          {...(onDeleteDismissedItem ? { onDeleteForever: onDeleteDismissedItem } : {})}
        />
      ) : null}
    </div>
  );
}
