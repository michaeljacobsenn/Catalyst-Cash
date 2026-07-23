import { useEffect, useMemo, useRef } from "react";

import { T } from "../constants.js";
import {
  trackPotentialOpportunitiesViewed,
  trackPotentialOpportunityCtaTapped,
} from "../funnelAnalytics.js";
import { ArrowRight, Clock, Lock } from "../icons";
import { maskCurrencyText } from "../privacyDisplay.js";
import { getPotentialOpportunitySnoozeLabel } from "./dismissals.js";
import type { PotentialOpportunityItem, PotentialOpportunitySourceType } from "./model.js";
import SnoozedOpportunitiesManager from "./SnoozedOpportunitiesManager.js";
import NotRelevantOpportunitiesManager from "./NotRelevantOpportunitiesManager.js";
import PotentialOpportunityNotices from "./PotentialOpportunityNotices.js";
import PotentialOpportunityUndoNotices from "./PotentialOpportunityUndoNotices.js";
import {
  formatPotentialOpportunityAmount,
  iconForPotentialOpportunitySource,
  safePotentialOpportunitySourceUrl,
} from "./presentation.js";

interface PotentialOpportunitiesSurfaceProps {
  items: PotentialOpportunityItem[];
  dismissedItems?: PotentialOpportunityItem[];
  notRelevantItems?: PotentialOpportunityItem[];
  recentlySnoozedItem?: PotentialOpportunityItem | null;
  recentlyNotRelevantItem?: PotentialOpportunityItem | null;
  loading?: boolean;
  excludedDemo?: boolean;
  privacyMode?: boolean;
  tier: "free" | "pro";
  hasRealizedProof: boolean;
  sourceTypes: PotentialOpportunitySourceType[];
  sourceCountBucket: string;
  onAction: (item: PotentialOpportunityItem) => void | Promise<void>;
  // Snooze is a display preference only and never counts as acting.
  onDismiss?: (item: PotentialOpportunityItem) => void | Promise<void>;
  onNotRelevant?: (item: PotentialOpportunityItem) => boolean | void | Promise<boolean | void>;
  onUndoSnooze?: (item: PotentialOpportunityItem) => boolean | void | Promise<boolean | void>;
  onRestoreSnoozed?: (item: PotentialOpportunityItem) => boolean | void | Promise<boolean | void>;
  onRestoreAllSnoozed?: () => boolean | void | Promise<boolean | void>;
  onRestoreNotRelevant?: (item: PotentialOpportunityItem) => boolean | void | Promise<boolean | void>;
  onRestoreAllNotRelevant?: () => boolean | void | Promise<boolean | void>;
  onUndoNotRelevant?: (item: PotentialOpportunityItem) => boolean | void | Promise<boolean | void>;
  onRestoredOpportunityConsumed?: (sourceKey: string) => void;
  unavailable?: boolean;
  preferenceError?: string | null;
  onRetryPreferences?: () => void | Promise<void>;
  onResetPreferences?: () => boolean | void | Promise<boolean | void>;
  sourceError?: string | null;
  onRetrySources?: () => void | Promise<void>;
}

export default function PotentialOpportunitiesSurface({
  items,
  dismissedItems = [],
  notRelevantItems = [],
  recentlySnoozedItem = null,
  recentlyNotRelevantItem = null,
  loading = false,
  excludedDemo = false,
  privacyMode = false,
  tier,
  hasRealizedProof,
  sourceTypes,
  sourceCountBucket,
  onAction,
  onDismiss,
  onNotRelevant,
  onUndoSnooze,
  onRestoreSnoozed,
  onRestoreAllSnoozed,
  onRestoreNotRelevant,
  onRestoreAllNotRelevant,
  onUndoNotRelevant,
  onRestoredOpportunityConsumed,
  unavailable = false,
  preferenceError = null,
  onRetryPreferences,
  onResetPreferences,
  sourceError = null,
  onRetrySources,
}: PotentialOpportunitiesSurfaceProps) {
  const viewKey = useMemo(
    () => `${tier}:${sourceCountBucket}:${sourceTypes.join("|")}:${items.map((item) => item.id).join("|")}:${hasRealizedProof ? "realized" : "none"}`,
    [hasRealizedProof, items, sourceCountBucket, sourceTypes, tier]
  );
  const trackedViewKey = useRef<string | null>(null);
  const headingRef = useRef<HTMLHeadingElement | null>(null);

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

  const hasPreferenceNotice = unavailable || Boolean(preferenceError);
  const hasSourceNotice = Boolean(sourceError);
  if (
    loading ||
    excludedDemo ||
    (items.length === 0 && dismissedItems.length === 0 && notRelevantItems.length === 0 && !recentlySnoozedItem && !recentlyNotRelevantItem && !hasPreferenceNotice && !hasSourceNotice)
  ) {
    return null;
  }

  return (
    <div data-potential-opportunities-area="true" style={{ display: "grid", gap: 8 }}>
      <PotentialOpportunityNotices
        unavailable={unavailable}
        preferenceError={preferenceError}
        sourceError={sourceError}
        {...(onRetryPreferences ? { onRetryPreferences } : {})}
        {...(onResetPreferences ? { onResetPreferences } : {})}
        {...(onRetrySources ? { onRetrySources } : {})}
      />
      {items.length > 0 || dismissedItems.length > 0 || notRelevantItems.length > 0 ? (
        <section
          aria-labelledby="potential-opportunities-heading"
          data-potential-opportunities="true"
          style={{
            border: "1px solid rgba(245, 158, 11, 0.38)",
            borderRadius: T.radius.sm,
            background: "transparent",
            padding: "12px 14px 10px",
            display: "flex",
            flexDirection: "column",
            gap: 8,
          }}
        >
          <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
            <div style={{ minWidth: 0 }}>
              <h2
                id="potential-opportunities-heading"
                ref={headingRef}
                tabIndex={-1}
                style={{
                  margin: 0,
                  color: T.text.primary,
                  fontSize: "0.875rem",
                  fontWeight: 900,
                  fontFamily: T.font.mono,
                  letterSpacing: "0.025em",
                }}
              >
                Potential Opportunities
              </h2>
              <div style={{ marginTop: 4, color: T.text.secondary, fontSize: "0.875rem", lineHeight: 1.45, maxWidth: 580 }}>
                Only timely, material signals from your data. Estimates stay out of verified value until supporting evidence confirms the result. Not Relevant hides only the current evidence version.
              </div>
            </div>
          </div>

          {items.length > 0 ? <div role="list" style={{ display: "flex", flexDirection: "column" }}>
            {items.map((item) => {
              const Icon = iconForPotentialOpportunitySource(item.sourceType);
              const amount = item.restricted ? null : formatPotentialOpportunityAmount(item.amountCents, privacyMode);
              const detail = privacyMode ? maskCurrencyText(item.detail) : item.detail;
              const sourceUrl = safePotentialOpportunitySourceUrl(item.sourceUrl);
              const evidenceLinks = (item.evidenceLinks || [])
                .map((link) => ({ ...link, url: safePotentialOpportunitySourceUrl(link.url) }))
                .filter((link): link is typeof link & { url: string } => Boolean(link.url));
              if (evidenceLinks.length === 0 && sourceUrl) {
                evidenceLinks.push({ label: "Official Rate Source", url: sourceUrl });
              }
              const snoozeLabel = getPotentialOpportunitySnoozeLabel(item);
              return (
                <div
                  key={item.id}
                  role="listitem"
                  data-potential-opportunity-source-key={item.sourceKey}
                  onBlur={(event) => {
                    const nextTarget = event.relatedTarget;
                    if (!nextTarget || !event.currentTarget.contains(nextTarget as Node)) {
                      onRestoredOpportunityConsumed?.(item.sourceKey);
                    }
                  }}
                  style={{
                    display: "grid",
                    gap: 8,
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
                    <div style={{ minWidth: 0, overflowWrap: "anywhere" }}>
                      <div style={{ minWidth: 0, display: "flex", alignItems: "baseline", gap: 8, flexWrap: "wrap" }}>
                        <h3
                          style={{
                            minWidth: 0,
                            margin: 0,
                            color: T.text.primary,
                            fontSize: "1rem",
                            fontWeight: 850,
                            lineHeight: 1.25,
                            overflowWrap: "anywhere",
                          }}
                        >
                          {item.title}
                        </h3>
                        {item.restricted ? (
                          <span
                            aria-label="Pro details"
                            style={{ display: "inline-flex", alignItems: "center", gap: 4, color: T.text.dim, fontSize: "0.75rem", fontWeight: 850 }}
                          >
                            <Lock aria-hidden="true" size={12} strokeWidth={2.4} />
                            Pro
                          </span>
                        ) : null}
                        {amount ? (
                          <span style={{ color: T.text.primary, fontSize: "0.875rem", fontWeight: 900, fontFamily: T.font.mono }}>
                            {item.amountLabel || "Estimate"} {amount}{item.amountSuffix || ""}
                          </span>
                        ) : null}
                      </div>
                      <span
                        style={{
                          minWidth: 0,
                          display: "block",
                          marginTop: 3,
                          color: T.text.secondary,
                          fontSize: "0.875rem",
                          lineHeight: 1.45,
                          overflowWrap: "anywhere",
                        }}
                      >
                        {detail}
                      </span>
                      {evidenceLinks.length > 0 ? (
                        <span style={{ display: "flex", alignItems: "center", columnGap: 14, rowGap: 0, flexWrap: "wrap" }}>
                          {evidenceLinks.map((link) => (
                            <a
                              key={`${link.label}:${link.url}`}
                              href={link.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={(event) => event.stopPropagation()}
                              style={{
                                display: "inline-flex",
                                minHeight: 44,
                                alignItems: "center",
                                marginTop: 2,
                                color: T.accent.primary,
                                fontSize: "0.8125rem",
                                fontWeight: 800,
                              }}
                            >
                              {link.label}
                            </a>
                          ))}
                        </span>
                      ) : null}
                    </div>
                  </div>

                  <span
                    data-potential-opportunity-actions="true"
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "flex-end",
                      gap: 6,
                      paddingLeft: 0,
                      width: "100%",
                      maxWidth: "100%",
                      minWidth: 0,
                      boxSizing: "border-box",
                      flexWrap: "wrap",
                    }}
                  >
                    <button
                      type="button"
                      className="hover-btn"
                      data-potential-opportunity-primary-action="true"
                      aria-label={`${item.actionLabel}: ${item.title}`}
                      onClick={(event) => {
                        event.stopPropagation();
                        onRestoredOpportunityConsumed?.(item.sourceKey);
                        void trackPotentialOpportunityCtaTapped({
                          surface: "dashboard",
                          sourceType: item.sourceType,
                          action: item.action,
                          tier,
                        });
                        void onAction(item);
                      }}
                      style={{
                        flex: "1 0 100%",
                        minWidth: 0,
                        maxWidth: "100%",
                        minHeight: 44,
                        padding: "9px 12px",
                        borderRadius: 8,
                        border: "1px solid rgba(245, 158, 11, 0.34)",
                        background: "rgba(15, 23, 42, 0.18)",
                        color: T.text.primary,
                        fontSize: "0.875rem",
                        fontWeight: 850,
                        cursor: "pointer",
                        display: "inline-flex",
                        alignItems: "center",
                        justifyContent: "center",
                        gap: 6,
                        whiteSpace: "normal",
                        overflowWrap: "anywhere",
                        textAlign: "center",
                      }}
                    >
                      {item.actionLabel}
                      <ArrowRight size={13} strokeWidth={2.5} />
                    </button>
                    {onDismiss ? (
                      <button
                        type="button"
                        className="hover-btn"
                        data-potential-opportunity-snooze="true"
                        aria-label={`${snoozeLabel}: ${item.title}`}
                        onClick={(event) => {
                          event.stopPropagation();
                          void trackPotentialOpportunityCtaTapped({
                            surface: "dashboard",
                            sourceType: item.sourceType,
                            action: "snooze",
                            tier,
                          });
                          void onDismiss(item);
                        }}
                        style={{
                          flex: "1 1 0px",
                          minHeight: 44,
                          minWidth: 44,
                          maxWidth: "100%",
                          padding: "8px 10px",
                          borderRadius: 8,
                          border: `1px solid ${T.border.subtle}`,
                          background: "transparent",
                          color: T.text.secondary,
                          fontSize: "0.875rem",
                          fontWeight: 800,
                          cursor: "pointer",
                          display: "inline-flex",
                          alignItems: "center",
                          justifyContent: "center",
                          gap: 5,
                          whiteSpace: "normal",
                        }}
                      >
                        <Clock size={13} strokeWidth={2.4} />
                        {snoozeLabel}
                      </button>
                    ) : null}
                    {onNotRelevant ? (
                      <button
                        type="button"
                        className="hover-btn"
                        data-potential-opportunity-not-relevant="true"
                        aria-label={`Not Relevant: ${item.title}`}
                        onClick={(event) => {
                          event.stopPropagation();
                          void trackPotentialOpportunityCtaTapped({
                            surface: "dashboard",
                            sourceType: item.sourceType,
                            action: "not_relevant",
                            tier,
                          });
                          void onNotRelevant(item);
                        }}
                        style={{
                          flex: "1 1 0px",
                          minWidth: 0,
                          minHeight: 44,
                          maxWidth: "100%",
                          padding: "8px 10px",
                          borderRadius: 8,
                          border: `1px solid ${T.border.subtle}`,
                          background: "transparent",
                          color: T.text.secondary,
                          fontSize: "0.875rem",
                          fontWeight: 800,
                          cursor: "pointer",
                          display: "inline-flex",
                          alignItems: "center",
                          justifyContent: "center",
                          whiteSpace: "normal",
                        }}
                      >
                        Not Relevant
                      </button>
                    ) : null}
                  </span>
                </div>
              );
            })}
          </div> : (
            <p style={{ margin: "4px 0", color: T.text.secondary, fontSize: "0.875rem", lineHeight: 1.45 }}>
              No active opportunities right now.{" "}
              {dismissedItems.length > 0 && notRelevantItems.length > 0
                ? "Snoozed and Not Relevant opportunities remain available below."
                : dismissedItems.length > 0
                  ? "Snoozed opportunities remain available below."
                  : "Not Relevant opportunities remain available below."}
            </p>
          )}
          <SnoozedOpportunitiesManager
            items={dismissedItems}
            {...(onRestoreSnoozed ? { onRestore: onRestoreSnoozed } : {})}
            {...(onRestoreAllSnoozed ? { onRestoreAll: onRestoreAllSnoozed } : {})}
          />
          <NotRelevantOpportunitiesManager
            items={notRelevantItems}
            {...(onRestoreNotRelevant ? { onRestore: onRestoreNotRelevant } : {})}
            {...(onRestoreAllNotRelevant ? { onRestoreAll: onRestoreAllNotRelevant } : {})}
          />
        </section>
      ) : null}

      <PotentialOpportunityUndoNotices
        recentlySnoozedItem={recentlySnoozedItem}
        recentlyNotRelevantItem={recentlyNotRelevantItem}
        tier={tier}
        {...(onUndoSnooze ? { onUndoSnooze } : {})}
        {...(onUndoNotRelevant ? { onUndoNotRelevant } : {})}
      />
    </div>
  );
}
