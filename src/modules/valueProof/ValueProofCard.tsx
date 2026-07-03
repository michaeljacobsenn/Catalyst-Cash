import { useState } from "react";
import { createPortal } from "react-dom";

import { T } from "../constants.js";
import { trackValueProofBreakdownOpened } from "../funnelAnalytics.js";
import { maskCurrencyText } from "../privacyDisplay.js";
import { Card } from "../ui.js";
import UiGlyph from "../UiGlyph.js";
import type { ValueProofComponentSummary, ValueProofLineItem, ValueProofResult } from "./model";

interface ValueProofCardProps {
  valueProof: {
    config?: { copyTemplates?: { dashboard?: string } } | null;
    display: ValueProofResult;
    ytd: ValueProofResult;
    allTime: ValueProofResult;
    shouldDisplay: boolean;
    loading: boolean;
  };
  privacyMode?: boolean;
}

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
      return "Welcome bonuses";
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
  const suffix = line.estimated ? " est." : "";
  return `${displayMoney(line.cents, privacyMode)}${suffix}`;
}

function sectionSourceNote(component: ValueProofComponentSummary) {
  const sources = [...new Set(component.lines.map((line) => line.source).filter(Boolean))];
  if (component.component === "missed_rewards" && sources.includes("Stored ledger")) {
    return "Source: Stored ledger estimates. Potential only; not counted.";
  }
  if (sources.length === 1) return `Source: ${sources[0]}`;
  return "";
}

export default function ValueProofCard({ valueProof, privacyMode = false }: ValueProofCardProps) {
  const [open, setOpen] = useState(false);
  const { display, ytd, allTime } = valueProof;
  if (!valueProof.shouldDisplay || valueProof.loading) return null;

  const isDemo = display.excludedDemo;
  const amount = displayMoney(display.totalFoundCents, privacyMode);
  const dashboardCopy = valueProof.config?.copyTemplates?.dashboard || "Tracked value identified: {amount}.";
  const headline = isDemo ? "Demo value excluded" : dashboardCopy.replace("{amount}", amount);
  const periodLabel = display.period === "ytd" ? "YTD" : "All-time";
  const foundLines = display.foundLines.slice(0, 8);
  const missedLines = display.missedLines.slice(0, 4);

  const openBreakdown = () => {
    setOpen(true);
    if (!isDemo) void trackValueProofBreakdownOpened({ surface: "dashboard", status: display.period });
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
                  <div style={{ marginTop: 4, fontSize: 12, color: T.text.secondary }}>
                    {periodLabel} counted value · all-time {displayMoney(allTime.totalFoundCents, privacyMode)}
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
                {display.components.filter((component) => component.foundCents > 0 || component.missedCents > 0).map((component) => {
                  const note = sectionSourceNote(component);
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
                      {component.lines.slice(0, 6).map((line) => (
                        <div key={line.id} style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto", gap: 10, alignItems: "start" }}>
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontSize: 12, color: T.text.primary, fontWeight: 750 }}>{line.label}</div>
                            <div style={{ marginTop: 2, fontSize: 10.5, color: T.text.dim, lineHeight: 1.45 }}>{line.detail}</div>
                          </div>
                          <div style={{ fontSize: 11, fontWeight: 850, color: line.kind === "missed" ? T.status.amber : T.text.primary, fontFamily: T.font.mono }}>
                            {lineAmount(line, privacyMode)}
                          </div>
                        </div>
                      ))}
                    </section>
                  );
                })}
                {missedLines.length > 0 && display.period === "ytd" ? (
                  <div style={{ fontSize: 11.5, color: T.text.secondary, lineHeight: 1.5, borderTop: `1px solid ${T.border.subtle}`, paddingTop: 12 }}>
                    Missed rewards are shown for coaching only and are not included in the found-money total.
                  </div>
                ) : null}
                {ytd.period === "ytd" && display.period !== "ytd" ? (
                  <div style={{ fontSize: 11.5, color: T.text.secondary, lineHeight: 1.5 }}>
                    YTD value is below the display threshold; this card is showing all-time local value.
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
