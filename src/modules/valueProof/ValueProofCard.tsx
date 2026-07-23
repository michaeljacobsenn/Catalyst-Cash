import { useState } from "react";
import { createPortal } from "react-dom";

import { T } from "../constants.js";
import { trackValueProofBreakdownOpened } from "../funnelAnalytics.js";
import { Card } from "../ui.js";
import UiGlyph from "../UiGlyph.js";
import type { ValueProofComponentSummary, ValueProofLineItem, ValueProofResult } from "./model";
import {
  BreakdownRow,
  componentTitle,
  displayMoney,
  formatDetailDate,
  lineAmount,
  merchantRowLabel,
  renderDashboardHeadline,
  sectionSourceNote,
} from "./ValueProofBreakdown.js";
import {
  buildUncountedEntries,
  type CollapsibleUncountedGroupKey,
  UncountedCompactRow,
  UncountedSummaryRow,
} from "./uncountedRows";
import { hasUserAttestedUncountedLine } from "./useValueProof.js";

export { renderDashboardHeadline } from "./ValueProofBreakdown.js";

interface ValueProofCardProps {
  valueProof: {
    config?: { copyTemplates?: { dashboard?: string } } | null;
    display: ValueProofResult;
    ytd: ValueProofResult;
    allTime: ValueProofResult;
    shouldDisplay: boolean;
    loading: boolean;
    minDisplayCents?: number;
    excludeMerchantFromPotential?: (input: {
      merchantName?: string | null;
      pattern?: string | null;
      label?: string | null;
    }) => Promise<boolean>;
  };
  privacyMode?: boolean;
}

const DETAIL_PAGE_SIZE = 10;

export default function ValueProofCard({ valueProof, privacyMode = false }: ValueProofCardProps) {
  const [open, setOpen] = useState(false);
  const [expandedRows, setExpandedRows] = useState<Record<string, number>>({});
  const [expandedUncounted, setExpandedUncounted] = useState<Record<string, boolean>>({});
  const [expandedUncountedGroups, setExpandedUncountedGroups] = useState<Record<string, boolean>>({});
  const [excludingRows, setExcludingRows] = useState<Record<string, boolean>>({});
  const { display, ytd, allTime } = valueProof;
  if (!valueProof.shouldDisplay || valueProof.loading) return null;

  const isDemo = display.excludedDemo;
  const usingAllTimeFallback = ytd.period === "ytd" && display.period !== "ytd";
  const amount = displayMoney(display.totalFoundCents, privacyMode);
  const projectedAmount = displayMoney((display.totalProjectedCents || 0) + (display.totalAttestedCents || 0), privacyMode);
  const awaitingAmountCents = (display.totalProjectedCents || 0) + (display.totalAttestedCents || 0);
  const zeroDollarAttestation = awaitingAmountCents <= 0 && hasUserAttestedUncountedLine(display);
  const awaitingVerification = !isDemo && display.totalFoundCents <= 0 && (awaitingAmountCents > 0 || zeroDollarAttestation);
  const dashboardCopy = valueProof.config?.copyTemplates?.dashboard || "Tracked value identified: {amount}";
  const headline = isDemo
    ? "Demo Value Excluded"
    : awaitingVerification
      ? zeroDollarAttestation ? "Payout Awaiting Verification" : `${projectedAmount} Awaiting Verification`
      : renderDashboardHeadline(dashboardCopy, amount);
  const periodLabel = display.period === "ytd" ? "YTD" : "All-time";
  const foundLines = display.foundLines.slice(0, 8);
  const missedLines = display.missedLines.slice(0, 4);

  const openBreakdown = () => {
    setOpen(true);
    if (!isDemo) void trackValueProofBreakdownOpened({ surface: "dashboard", status: display.period });
  };

  const toggleLine = (line: ValueProofLineItem) => {
    setExpandedRows((previous) => {
      if (previous[line.id]) {
        const next = { ...previous };
        delete next[line.id];
        return next;
      }
      return { ...previous, [line.id]: DETAIL_PAGE_SIZE };
    });
  };

  const showMoreDetails = (lineId: string) => {
    setExpandedRows((previous) => ({
      ...previous,
      [lineId]: Math.min((previous[lineId] || DETAIL_PAGE_SIZE) + DETAIL_PAGE_SIZE, Number.MAX_SAFE_INTEGER),
    }));
  };

  const toggleUncounted = (component: ValueProofComponentSummary) => {
    setExpandedUncounted((previous) => ({
      ...previous,
      [component.component]: !previous[component.component],
    }));
  };

  const toggleUncountedGroup = (component: ValueProofComponentSummary, groupKey: CollapsibleUncountedGroupKey) => {
    const key = `${component.component}:${groupKey}`;
    setExpandedUncountedGroups((previous) => ({
      ...previous,
      [key]: !previous[key],
    }));
  };

  const excludeMerchant = async (line: ValueProofLineItem) => {
    if (!valueProof.excludeMerchantFromPotential || !line.merchantExclusionPattern) return;
    setExcludingRows((previous) => ({ ...previous, [line.id]: true }));
    try {
      await valueProof.excludeMerchantFromPotential({
        merchantName: line.label,
        pattern: line.merchantExclusionPattern,
        label: line.label,
      });
    } finally {
      setExcludingRows((previous) => ({ ...previous, [line.id]: false }));
    }
  };

  const renderLineDetails = (line: ValueProofLineItem) => {
    const visibleCount = expandedRows[line.id] || 0;
    if (!visibleCount) return null;
    const details = line.transactionDetails || [];
    const visibleDetails = details.slice(0, visibleCount);
    const canExcludeMerchant = line.kind === "missed" && !line.isRemainder && Boolean(line.merchantExclusionPattern && valueProof.excludeMerchantFromPotential);
    return (
      <div style={{ gridColumn: "1 / -1", display: "grid", gap: 8, padding: "8px 0 2px 16px", borderLeft: `2px solid ${line.kind === "missed" ? T.status.amber : T.accent.emerald}44` }}>
        {visibleDetails.map((detail) => (
          <div key={detail.id} style={{ display: "grid", gap: 3 }}>
            <div style={{ fontSize: 10.5, color: T.text.secondary, lineHeight: 1.35 }}>
              {formatDetailDate(detail.date)} · {displayMoney(detail.amountCents, privacyMode)} · {detail.cardUsed}
            </div>
            <div style={{ fontSize: 10.5, color: T.text.dim, lineHeight: 1.45 }}>{detail.earningMath}</div>
            {line.kind === "missed" && detail.deltaMath ? (
              <div style={{ fontSize: 10.5, color: T.status.amber, lineHeight: 1.45 }}>{detail.deltaMath}</div>
            ) : null}
          </div>
        ))}
        {details.length > visibleDetails.length ? (
          <button
            type="button"
            onClick={() => showMoreDetails(line.id)}
            style={{ justifySelf: "start", border: "none", background: "transparent", color: T.text.primary, fontSize: 11, fontWeight: 800, padding: "3px 0", cursor: "pointer" }}
          >
            Show {Math.min(DETAIL_PAGE_SIZE, details.length - visibleDetails.length)} more
          </button>
        ) : null}
        {canExcludeMerchant ? (
          <button
            type="button"
            onClick={() => void excludeMerchant(line)}
            disabled={Boolean(excludingRows[line.id])}
            style={{ justifySelf: "start", border: `1px solid ${T.border.subtle}`, borderRadius: 6, background: T.bg.subtle, color: T.text.primary, fontSize: 11, fontWeight: 850, padding: "6px 8px", cursor: excludingRows[line.id] ? "default" : "pointer" }}
          >
            {excludingRows[line.id] ? "Saving..." : "Don't count this merchant"}
          </button>
        ) : null}
      </div>
    );
  };

  return (
    <>
      <button
        type="button"
        onClick={(event) => {
          event.stopPropagation();
          openBreakdown();
        }}
        style={{
          display: "block",
          width: "100%",
          padding: 0,
          border: "none",
          background: "transparent",
          textAlign: "left",
          cursor: "pointer",
        }}
      >
        <Card
          variant="glass"
          style={{
            padding: "14px 0",
            border: "none",
            borderTop: `1px solid ${T.accent.emerald}33`,
            borderBottom: `1px solid ${T.border.subtle}`,
            borderRadius: 0,
            background: "transparent",
            boxShadow: "none",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 14 }}>
            <div style={{ minWidth: 0, display: "grid", gap: 5 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <UiGlyph glyph="💰" size={15} color={isDemo ? T.text.dim : T.accent.emerald} />
                <span style={{ fontSize: 10, fontWeight: 850, color: isDemo ? T.text.dim : T.accent.emerald, fontFamily: T.font.mono, letterSpacing: "0.035em" }}>
                  {isDemo ? "Demo Guard" : `Value Proof · ${periodLabel}`}
                </span>
              </div>
              <div style={{ fontSize: 16, fontWeight: 900, color: T.text.primary, lineHeight: 1.25, letterSpacing: 0 }}>
                {headline}
              </div>
              <div style={{ fontSize: 11.5, color: T.text.secondary, lineHeight: 1.45 }}>
                {isDemo
                  ? "Sample data is excluded from real value totals."
                  : awaitingVerification
                    ? "Projected or user-confirmed value stays outside verified totals until supporting evidence is recorded."
                    : `${foundLines.length} verified source${foundLines.length === 1 ? "" : "s"}${display.totalMissedCents > 0 ? ` · ${displayMoney(display.totalMissedCents, privacyMode)} potential not counted` : ""}`}
              </div>
            </div>
            <div style={{ flexShrink: 0, color: T.text.dim }}>
              <UiGlyph glyph="📊" size={18} color={T.text.dim} />
            </div>
          </div>
        </Card>
      </button>

      {open && typeof document !== "undefined" ? createPortal((
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Value Proof Breakdown"
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 10000,
            background: "rgba(2, 6, 23, 0.62)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: "calc(env(safe-area-inset-top, 0px) + 18px) 18px calc(env(safe-area-inset-bottom, 0px) + 18px)",
          }}
          onClick={() => setOpen(false)}
        >
          <div
            onClick={(event) => event.stopPropagation()}
            style={{
              width: "100%",
              maxWidth: 560,
              maxHeight: "min(78vh, calc(100dvh - 48px))",
              overflowY: "auto",
              background: T.bg.card,
              border: `1px solid ${T.border.subtle}`,
              borderRadius: 8,
              padding: 18,
              boxShadow: T.shadow.modal,
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "flex-start", marginBottom: 14 }}>
              <div>
                <div style={{ fontSize: 10, fontWeight: 850, color: T.accent.emerald, fontFamily: T.font.mono, letterSpacing: "0.035em", marginBottom: 6 }}>
                  Value Proof Breakdown
                </div>
                <div style={{ fontSize: 24, fontWeight: 950, color: T.text.primary, letterSpacing: 0 }}>
                  {isDemo ? "Demo Excluded" : awaitingVerification ? "$0 Verified" : displayMoney(display.totalFoundCents, privacyMode)}
                </div>
                {!isDemo ? (
                  <div style={{ marginTop: 4, display: "grid", gap: 2, fontSize: 12, color: T.text.secondary }}>
                    <div>{usingAllTimeFallback ? "All-time" : `${periodLabel} verified value · all-time ${displayMoney(allTime.totalFoundCents, privacyMode)}`}</div>
                    {awaitingVerification ? <div>{projectedAmount} projected or user-confirmed · not counted</div> : null}
                    {usingAllTimeFallback ? <div style={{ color: T.text.dim }}>Nothing counted yet this year</div> : null}
                  </div>
                ) : null}
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                style={{ border: "none", background: "transparent", color: T.text.secondary, fontSize: 20, cursor: "pointer", lineHeight: 1 }}
                aria-label="Close value proof breakdown"
              >
                ×
              </button>
            </div>

            {isDemo ? (
              <div style={{ fontSize: 13, color: T.text.secondary, lineHeight: 1.55 }}>
                Demo data is useful for product tours, but it is not counted in your real tracked value total.
              </div>
            ) : (
              <div style={{ display: "grid", gap: 14 }}>
                {display.components.filter((component) => component.foundCents > 0 || component.missedCents > 0 || (component.uncountedLines?.length ?? 0) > 0).map((component) => {
                  const note = sectionSourceNote(component);
                  const uncountedEntries = buildUncountedEntries(component.uncountedLines);
                  return (
                    <section key={component.component} style={{ display: "grid", gap: 8, borderTop: `1px solid ${T.border.subtle}`, paddingTop: 12 }}>
                      <div style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "baseline" }}>
                        <div style={{ fontSize: 12, fontWeight: 850, color: T.text.primary }}>{componentTitle(component.component)}</div>
                        <div style={{ fontSize: 12, fontWeight: 850, color: component.component === "missed_rewards" ? T.status.amber : T.accent.emerald, fontFamily: T.font.mono }}>
                          {displayMoney(component.foundCents || component.missedCents, privacyMode)}
                        </div>
                      </div>
                      {note ? (
                        <div style={{ fontSize: 10.5, color: T.text.dim, lineHeight: 1.45 }}>{note}</div>
                      ) : null}
                      {component.lines.map((line) => (
                        <BreakdownRow
                          key={line.id}
                          line={line}
                          privacyMode={privacyMode}
                          expanded={Boolean(expandedRows[line.id])}
                          onToggle={() => toggleLine(line)}
                          details={renderLineDetails(line)}
                        />
                      ))}
                      {(component.uncountedLines?.length ?? 0) > 0 ? (
                        <>
                          <button
                            type="button"
                            aria-expanded={Boolean(expandedUncounted[component.component])}
                            onClick={() => toggleUncounted(component)}
                            style={{
                              marginTop: 4,
                              border: `1px solid ${T.border.subtle}`,
                              borderRadius: 6,
                              background: "transparent",
                              color: T.text.secondary,
                              display: "flex",
                              justifyContent: "space-between",
                              gap: 10,
                              alignItems: "center",
                              padding: "7px 8px",
                              textAlign: "left",
                              cursor: "pointer",
                            }}
                          >
                            <span style={{ minWidth: 0, fontSize: 11, fontWeight: 850 }}>
                              {component.uncountedLines?.length} item{component.uncountedLines?.length === 1 ? "" : "s"} not counted · Why?
                            </span>
                            <span style={{ flexShrink: 0, fontSize: 10, fontWeight: 850, color: T.text.dim, fontFamily: T.font.mono }}>
                              {expandedUncounted[component.component] ? "Hide" : "Details"}
                            </span>
                          </button>
                          {expandedUncounted[component.component] ? (
                            uncountedEntries.map((entry) => {
                              if (entry.kind === "line") {
                                return (
                                  <BreakdownRow
                                    key={entry.line.id}
                                    line={entry.line}
                                    privacyMode={privacyMode}
                                    expanded={false}
                                    onToggle={() => {}}
                                    uncounted
                                  />
                                );
                              }
                              const groupKey = `${component.component}:${entry.key}`;
                              const groupExpanded = Boolean(expandedUncountedGroups[groupKey]);
                              return (
                                <div key={groupKey} style={{ display: "grid", gap: 6 }}>
                                  <UncountedSummaryRow
                                    entry={entry}
                                    expanded={groupExpanded}
                                    onToggle={() => toggleUncountedGroup(component, entry.key)}
                                  />
                                  {groupExpanded ? entry.lines.map((line) => (
                                    <UncountedCompactRow key={line.id} label={merchantRowLabel(line)} amount={lineAmount(line, privacyMode)} />
                                  )) : null}
                                </div>
                              );
                            })
                          ) : null}
                        </>
                      ) : null}
                    </section>
                  );
                })}
                {missedLines.length > 0 && display.period === "ytd" ? (
                  <div style={{ fontSize: 11.5, color: T.text.secondary, lineHeight: 1.5, borderTop: `1px solid ${T.border.subtle}`, paddingTop: 12 }}>
                    Missed rewards are shown for coaching only and are not included in the found-money total.
                  </div>
                ) : null}
              </div>
            )}
          </div>
        </div>
      ), document.body) : null}
    </>
  );
}
