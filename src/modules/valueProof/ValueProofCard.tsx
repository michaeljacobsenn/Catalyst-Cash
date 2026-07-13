import { useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { T } from "../constants.js";
import { trackValueProofBreakdownOpened } from "../funnelAnalytics.js";
import { maskCurrencyText } from "../privacyDisplay.js";
import { Card } from "../ui.js";
import UiGlyph from "../UiGlyph.js";
import type { ValueProofComponentSummary, ValueProofLineItem, ValueProofResult } from "./model";
import { buildUncountedEntries, type CollapsibleUncountedGroupKey, UncountedCompactRow, UncountedSummaryRow } from "./uncountedRows";

interface ValueProofCardProps {
  valueProof: {
    config?: { copyTemplates?: { dashboard?: string } } | null;
    display: ValueProofResult;
    ytd: ValueProofResult;
    allTime: ValueProofResult;
    shouldDisplay: boolean;
    loading: boolean;
    minDisplayCents?: number;
    excludeMerchantFromPotential?: (input: { merchantName?: string | null; pattern?: string | null; label?: string | null }) => Promise<boolean>;
  };
  privacyMode?: boolean;
}

const DETAIL_PAGE_SIZE = 10;

function formatCents(cents: number) {
  const normalized = Math.max(0, Math.round(Number(cents) || 0));
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: normalized % 100 === 0 ? 0 : 2,
    maximumFractionDigits: normalized % 100 === 0 ? 0 : 2,
  }).format(normalized / 100);
}

function displayMoney(cents: number, privacyMode: boolean) {
  const value = formatCents(cents);
  return privacyMode ? maskCurrencyText(value) : value;
}

function componentTitle(component: string) {
  switch (component) {
    case "realized_rewards":
      return "Known-card rewards";
    case "signup_bonus":
      return "Bonuses and incentives";
    case "renewal_savings":
      return "Renewal savings";
    case "missed_rewards":
      return "Missed rewards potential";
    case "move_savings":
      return "Move savings";
    default:
      return "Value";
  }
}

function lineAmount(line: ValueProofLineItem, privacyMode: boolean) {
  return displayMoney(line.cents, privacyMode);
}

function merchantRowLabel(line: ValueProofLineItem) {
  if (line.isRemainder || !line.transactionCount || line.transactionCount <= 1) return line.label;
  return `${line.label} (${line.transactionCount})`;
}

function formatDetailDate(value?: string) {
  if (!value) return "Date unknown";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return value.slice(0, 10);
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" }).format(date);
}

interface BreakdownRowProps {
  line: ValueProofLineItem;
  privacyMode: boolean;
  expanded: boolean;
  onToggle: () => void;
  details?: ReactNode;
  uncounted?: boolean;
}

function BreakdownRow({ line, privacyMode, expanded, onToggle, details, uncounted = false }: BreakdownRowProps) {
  const amountColor = uncounted ? T.text.dim : line.kind === "missed" ? T.status.amber : T.text.primary;
  const expandable = !uncounted && (line.transactionDetails?.length ?? 0) > 0;
  return (
    <div style={{ width: "100%", justifySelf: "stretch", display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto auto", columnGap: 10, alignItems: "start" }}>
      <button
        type="button"
        aria-expanded={expandable ? expanded : undefined}
        onClick={expandable ? onToggle : undefined}
        style={{
          width: "100%",
          minWidth: 0,
          padding: 0,
          border: "none",
          background: "transparent",
          textAlign: "left",
          cursor: expandable ? "pointer" : "default",
          display: "grid",
          gap: 2,
          justifyItems: "start",
        }}
      >
        <div style={{ fontSize: 12, color: uncounted ? T.text.secondary : T.text.primary, fontWeight: 750, overflowWrap: "anywhere" }}>
          {merchantRowLabel(line)}
        </div>
        <div style={{ fontSize: 10.5, color: T.text.dim, lineHeight: 1.45 }}>{line.detail}</div>
      </button>
      <div
        style={{
          fontSize: 11,
          fontWeight: 850,
          color: amountColor,
          fontFamily: T.font.mono,
          whiteSpace: "nowrap",
          textAlign: "right",
          alignSelf: "start",
          paddingTop: 1,
        }}
      >
        {lineAmount(line, privacyMode)}
      </div>
      {expandable ? (
        <button
          type="button"
          aria-label={`${expanded ? "Collapse" : "Expand"} ${line.label}`}
          onClick={onToggle}
          style={{
            border: `1px solid ${T.border.subtle}`,
            borderRadius: 6,
            background: "transparent",
            color: T.text.secondary,
            fontSize: 10,
            fontWeight: 850,
            fontFamily: T.font.mono,
            padding: "4px 8px",
            cursor: "pointer",
            whiteSpace: "nowrap",
          }}
        >
          {expanded ? "Hide" : "Details"}
        </button>
      ) : (
        <div aria-hidden="true" />
      )}
      {expanded && details ? details : null}
    </div>
  );
}

function sectionSourceNote(component: ValueProofComponentSummary) {
  const sources = [...new Set(component.lines.map((line) => line.source).filter(Boolean))];
  if (component.component === "missed_rewards" && sources.includes("Stored ledger")) {
    return "Source: Stored ledger estimates. Potential only; not counted.";
  }
  if (sources.length === 1) return `Source: ${sources[0]}`;
  return "";
}

export function renderDashboardHeadline(template: string, amount: string) {
  const copy = (template || "Tracked value identified: {amount}").includes("{amount}")
    ? template.replace("{amount}", amount)
    : `${template} ${amount}`;
  const normalized = copy
    .replace(/\s+/g, " ")
    .replace(/([.!?]){2,}$/g, "$1")
    .trim();
  if (/[0-9]$/.test(amount) && [".", "!", "?"].some((punctuation) => normalized.endsWith(`${amount}${punctuation}`))) {
    return normalized.slice(0, -1);
  }
  return normalized;
}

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
  const dashboardCopy = valueProof.config?.copyTemplates?.dashboard || "Tracked value identified: {amount}";
  const headline = isDemo ? "Demo value excluded" : renderDashboardHeadline(dashboardCopy, amount);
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
                <span style={{ fontSize: 10, fontWeight: 850, color: isDemo ? T.text.dim : T.accent.emerald, fontFamily: T.font.mono, letterSpacing: "0.07em", textTransform: "uppercase" }}>
                  {isDemo ? "Demo guard" : `Value proof · ${periodLabel}`}
                </span>
              </div>
              <div style={{ fontSize: 16, fontWeight: 900, color: T.text.primary, lineHeight: 1.25, letterSpacing: 0 }}>
                {headline}
              </div>
              <div style={{ fontSize: 11.5, color: T.text.secondary, lineHeight: 1.45 }}>
                {isDemo
                  ? "Sample data is excluded from real value totals."
                  : `${foundLines.length} counted source${foundLines.length === 1 ? "" : "s"}${display.totalMissedCents > 0 ? ` · ${displayMoney(display.totalMissedCents, privacyMode)} potential not counted` : ""}`}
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
          aria-label="Value proof breakdown"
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
                <div style={{ fontSize: 10, fontWeight: 850, color: T.accent.emerald, fontFamily: T.font.mono, letterSpacing: "0.07em", textTransform: "uppercase", marginBottom: 6 }}>
                  Value proof breakdown
                </div>
                <div style={{ fontSize: 24, fontWeight: 950, color: T.text.primary, letterSpacing: 0 }}>
                  {isDemo ? "Demo excluded" : displayMoney(display.totalFoundCents, privacyMode)}
                </div>
                {!isDemo ? (
                  <div style={{ marginTop: 4, display: "grid", gap: 2, fontSize: 12, color: T.text.secondary }}>
                    <div>{usingAllTimeFallback ? "All-time" : `${periodLabel} counted value · all-time ${displayMoney(allTime.totalFoundCents, privacyMode)}`}</div>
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
