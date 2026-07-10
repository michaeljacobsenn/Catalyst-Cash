import { useMemo, useState } from "react";

import { DynamicFitText } from "../components/DynamicFitText.js";
import { T } from "../constants.js";
import { haptic } from "../haptics.js";
import {
  ArrowUpRight,
  MessageCircle,
} from "../icons";
import { buildSpendCheckPresets, evaluateBeforeSpend } from "./dailyBrief.js";
import { maskCurrencyText, usePrivacyMode } from "../privacyDisplay.js";
import { SECTION_TONES, sectionOpenStyle } from "../sectionFrame.js";

interface DailyBriefCardProps {
  visible: boolean;
  dailyBrief: {
    headline?: string;
    action?: string;
    todayStr?: string | undefined;
    rawSafeToSpend?: number;
    safeToSpend?: number;
    protectedNeed?: number;
    level?: string;
    runwayWeeks?: number | null;
    todayRoom?: number;
    paycheckSpend?: number;
    dailyAverageSpend?: number;
    daysToPayday?: number;
    pendingCharges?: number;
    nextBill?: {
      name?: string;
      amount?: number;
      daysUntilDue?: number | null;
    } | null;
    spendPace?: {
      spent7d?: number;
      allowance?: number;
      percent?: number | null;
      label?: string;
      level?: string;
    };
    todayMove?: {
      tone?: string;
      title?: string;
      detail?: string;
    };
    quickPrompts?: string[];
  };
  safetyColor: string;
  isSmallPhone: boolean;
  isCompactWidth: boolean;
  privacyMode: boolean;
  onAskAI?: (prompt: string) => void;
}

const formatMoney = (value: number, privacyMode: boolean) => {
  const formatted = Number(value || 0).toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: Math.abs(value) >= 100 ? 0 : 2,
  });
  return privacyMode ? maskCurrencyText(formatted) : formatted;
};

const clampAmount = (value: string) => value.replace(/[^\d.]/g, "").replace(/^(\d*\.\d{0,2}).*$/, "$1");

export default function DailyBriefCard({
  visible,
  dailyBrief,
  safetyColor,
  isSmallPhone,
  isCompactWidth,
  privacyMode: privacyModeProp,
  onAskAI,
}: DailyBriefCardProps) {
  const privacyMode = usePrivacyMode();
  const [amount, setAmount] = useState("");
  const decision = useMemo(() => evaluateBeforeSpend(amount, dailyBrief), [amount, dailyBrief]);
  void privacyModeProp;

  if (!visible) return null;
  const isLightMode = T._mode === "light";
  const viewportWidth = typeof window !== "undefined" ? Math.min(window.innerWidth, window.visualViewport?.width || window.innerWidth) : 0;
  const compactLayout = isSmallPhone || isCompactWidth || viewportWidth <= 1024;
  const todayRoom = Math.max(0, Number(dailyBrief.dailyAverageSpend ?? dailyBrief.todayRoom ?? 0));
  const safeToSpend = Math.max(0, Number(dailyBrief.paycheckSpend ?? dailyBrief.safeToSpend ?? 0));
  const protectedNeed = Math.max(0, Number(dailyBrief.protectedNeed || 0));
  const roomRatio = safeToSpend > 0 ? Math.max(6, Math.min(100, Math.round((safeToSpend / Math.max(safeToSpend + protectedNeed, 1)) * 100))) : 6;
  const daysToPayday = Math.max(1, Number(dailyBrief.daysToPayday || 7));
  const theme = {
    glassPanelStrong: "transparent",
    glassBorder: isLightMode ? "rgba(108,124,154,0.15)" : "rgba(166,184,216,0.12)",
    inputBg: isLightMode ? "rgba(255,255,255,0.88)" : "rgba(114,215,255,0.055)",
    chipBg: isLightMode ? "rgba(255,255,255,0.78)" : "rgba(255,255,255,0.035)",
    promptButtonBg: isLightMode ? "rgba(255,255,255,0.88)" : "rgba(8,13,24,0.55)",
    promptButtonBorder: isLightMode ? "rgba(94,121,201,0.17)" : "rgba(155,108,255,0.20)",
    decisionBg: isLightMode ? "rgba(255,255,255,0.72)" : "rgba(255,255,255,0.035)",
  };

  const canAskAI = Boolean(onAskAI);
  const nextBillName = dailyBrief.nextBill?.name || "No bill due";
  const nextBillDays = dailyBrief.nextBill?.daysUntilDue;
  const nextBillLabel =
    nextBillDays == null
      ? "Next 30 days clear"
      : nextBillDays === 0
        ? "Due today"
        : `${nextBillDays}d away`;
  const pacePercent = dailyBrief.spendPace?.percent;
  const paceColor =
    dailyBrief.spendPace?.level === "hot"
      ? T.status.red
      : dailyBrief.spendPace?.level === "watch"
        ? T.status.amber
        : T.status.green;
  const decisionColor =
    decision.level === "blocked"
      ? T.status.red
      : decision.level === "caution"
        ? T.status.amber
        : decision.level === "clear"
          ? T.status.green
          : safetyColor;
  const dayLabel = dailyBrief.daysToPayday === 1 ? "1 day to payday" : `${dailyBrief.daysToPayday || 7} days to payday`;
  const runwayLabel = dailyBrief.runwayWeeks == null ? "Learning" : `${Number(dailyBrief.runwayWeeks).toFixed(Number(dailyBrief.runwayWeeks) >= 10 ? 0 : 1)} wk`;
  const remainingAfterSpend = Number(decision.remaining);
  const remainingLabel = Number.isFinite(remainingAfterSpend) ? formatMoney(Math.max(0, remainingAfterSpend), privacyMode) : "Learning";
  const overDailyPace = Math.max(0, Number(amount || 0) - todayRoom);
  const roomUsedPercent = safeToSpend > 0 ? Math.max(4, Math.min(100, Math.round((Number(amount || 0) / safeToSpend) * 100))) : 100;
  const spendPresets = buildSpendCheckPresets(todayRoom);
  const dailyAnswer =
    String(dailyBrief.level || "").toLowerCase() === "urgent"
      ? "Hold optional spending until payday."
      : safeToSpend > 0
        ? `You have about ${formatMoney(safeToSpend, privacyMode)} until payday.`
        : "Keep spending tight until payday.";
  const protectedLabel = protectedNeed > 0 ? `${formatMoney(protectedNeed, privacyMode)} reserved` : "Bills covered";
  const dailyAverageLabel = todayRoom > 0 ? `${formatMoney(todayRoom, privacyMode)}/day avg` : "No daily room";
  const spendPaceLabel =
    pacePercent == null
      ? "Learning from activity"
      : dailyBrief.spendPace?.level === "hot"
        ? "Running high"
        : dailyBrief.spendPace?.level === "watch"
          ? "Getting close"
          : "On track";
  const hasPurchaseAmount = Number(amount || 0) > 0;

  const askPrompt = (prompt: string) => {
    if (!canAskAI || !onAskAI) return;
    haptic.light();
    const nextBillContext = dailyBrief.nextBill
      ? `${dailyBrief.nextBill.name || "Bill"} ${formatMoney(dailyBrief.nextBill.amount || 0, false)} due in ${dailyBrief.nextBill.daysUntilDue ?? "?"} days`
      : "No bill due in the next 30 days";
    const decisionContext =
      amount && Number(amount) > 0
        ? ` Current purchase check for ${formatMoney(Number(amount || 0), false)}: ${decision.title}; ${decision.message}`
        : "";
    const reasonContext = Array.isArray(decision.reasons) && decision.reasons.length ? ` Reasons: ${decision.reasons.slice(0, 3).join(" ")}` : "";
    onAskAI(
      `${prompt}\n\nDashboard context: money left until payday ${formatMoney(safeToSpend, false)}, daily pace ${formatMoney(todayRoom, false)}, reserved commitments ${formatMoney(protectedNeed, false)}, ${dayLabel}, next bill: ${nextBillContext}, weekly pace: ${dailyBrief.spendPace?.label || "unknown"}.${decisionContext}${reasonContext} Give me a direct yes/caution/no answer with one practical tradeoff.`
    );
  };

  const spendCheckPrompt = () => {
    askPrompt(`Before I spend ${formatMoney(Number(amount || 0), false)} before payday, should I do it?`);
  };

  return (
    <section
      className="daily-brief-card"
      style={{
        ...sectionOpenStyle(SECTION_TONES.cash, { gap: 0, padding: compactLayout ? "16px 0" : "18px 0" }),
        position: "relative",
        overflow: "hidden",
        padding: compactLayout ? "16px 0" : "18px 0",
        marginBottom: 12,
        background: "transparent",
        borderBottom: "1px solid rgba(148,163,184,0.24)",
        boxShadow: "none",
      }}
    >
      <div style={{ position: "relative", display: "flex", flexDirection: "column", gap: compactLayout ? 10 : 12 }}>
        <div>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 10, fontWeight: 900, color: safetyColor, fontFamily: T.font.mono, letterSpacing: "0.12em", textTransform: "uppercase", marginBottom: 7 }}>
              PAYCHECK PLAN <span style={{ color: T.text.dim, letterSpacing: "0.04em", textTransform: "none" }}>· {daysToPayday} day plan</span>
            </div>
            <h2 style={{ margin: 0, fontFamily: T.font.display, color: T.text.primary, fontSize: compactLayout ? 24 : 26, lineHeight: 1.02, letterSpacing: 0, fontWeight: 950 }}>
              {dailyAnswer}
            </h2>
          </div>
        </div>

        <section aria-label="Paycheck plan summary" style={{ minWidth: 0 }}>
              <DynamicFitText
                dataRole="daily-brief-payday"
                steps={compactLayout ? [T.type.heroSm, T.type["3xl"], T.type["2xl"]] : [T.type.heroMd, T.type.heroSm, T.type["3xl"], T.type["2xl"]]}
                style={{ fontFamily: T.font.display, fontWeight: 950, letterSpacing: 0, color: privacyMode ? T.text.dim : safetyColor, fontVariantNumeric: "tabular-nums", fontFeatureSettings: '"tnum" 1' }}
              >
                {formatMoney(safeToSpend, privacyMode)}
              </DynamicFitText>
              <p style={{ margin: compactLayout ? "8px 0 10px" : "9px 0 12px", color: T.text.secondary, fontSize: 12, lineHeight: 1.38 }}>
                {dailyBrief.action || "Use this as the daily spending guardrail before your next paycheck."}
              </p>
              <div style={{ display: "flex", flexWrap: "wrap", gap: "6px 14px", color: T.text.secondary, fontSize: 11, lineHeight: 1.35, marginBottom: 10 }}>
                <span><strong style={{ color: safetyColor, fontWeight: 900 }}>{protectedLabel}</strong></span>
                <span>{dailyAverageLabel}</span>
                <span>{dayLabel}</span>
                <span>Next bill <strong style={{ color: T.text.primary, fontWeight: 850 }}>{nextBillName}</strong> · {nextBillLabel}{dailyBrief.nextBill ? ` · ${formatMoney(dailyBrief.nextBill.amount || 0, privacyMode)}` : ""}</span>
                <span>SPEND PACE <strong style={{ color: paceColor, fontWeight: 850 }}>{pacePercent == null ? "Learning" : `${pacePercent}%`}</strong> · {spendPaceLabel}</span>
              </div>
              <div style={{ height: 7, borderRadius: 999, overflow: "hidden", background: isLightMode ? "rgba(41,149,106,0.10)" : "rgba(255,255,255,0.06)", border: `1px solid ${isLightMode ? "rgba(41,149,106,0.08)" : "rgba(255,255,255,0.05)"}` }}>
                <div
                  style={{
                    width: `${roomRatio}%`,
                    height: "100%",
                    borderRadius: 999,
                    background: `linear-gradient(90deg, ${safetyColor}, ${T.status.blue})`,
                    boxShadow: "none",
                  }}
                />
              </div>
        </section>

        <div
          style={{
            display: "grid",
            gridTemplateColumns: compactLayout ? "1fr" : "minmax(0, 0.95fr) minmax(0, 1.05fr)",
            gap: 10,
            alignItems: "stretch",
          }}
        >
          <div
            style={{
              padding: compactLayout ? "10px 0 0" : "12px 0 0",
              borderRadius: 0,
              background: theme.glassPanelStrong,
              border: "none",
              borderTop: "1px solid rgba(148,163,184,0.11)",
              boxShadow: "none",
              minWidth: 0,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginBottom: 10 }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 10, color: T.text.dim, fontWeight: 900, fontFamily: T.font.mono, letterSpacing: "0.09em", textTransform: "uppercase" }}>
                  Check a purchase
                </div>
                <div style={{ fontSize: 12, color: T.text.secondary, marginTop: 2 }}>
                  Type a purchase. Catalyst checks payday cash and daily pace before you buy.
                </div>
              </div>
              {canAskAI && hasPurchaseAmount && (
                <button
                  type="button"
                  onClick={spendCheckPrompt}
                  style={{
                    width: 40,
                    minWidth: 40,
                    height: 40,
                    minHeight: 40,
                    borderRadius: 16,
                    border: `1px solid ${decisionColor}30`,
                    background: `linear-gradient(145deg, ${decisionColor}20, ${decisionColor}0d)`,
                    color: decisionColor,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    cursor: "pointer",
                    opacity: 1,
                    boxShadow: `0 12px 26px ${decisionColor}14`,
                    flexShrink: 0,
                  }}
                  aria-label="Ask AI if this purchase fits the payday plan"
                >
                  <ArrowUpRight size={17} strokeWidth={2.6} />
                </button>
              )}
            </div>
            <div style={{ display: "grid", gridTemplateColumns: compactLayout ? "1fr" : "minmax(0, 1fr) auto", gap: 8, alignItems: "stretch" }}>
              <div
                style={{
                  minWidth: 0,
                  display: "flex",
                  alignItems: "center",
                  gap: 6,
                  borderRadius: 17,
                  border: `1px solid ${T.border.default}`,
                  background: theme.inputBg,
                  padding: "9px 12px",
                  boxShadow: isLightMode ? "inset 0 1px 0 rgba(255,255,255,0.80)" : "inset 0 1px 0 rgba(255,255,255,0.04)",
                }}
              >
                <span style={{ color: T.text.dim, fontWeight: 900, fontSize: 15 }}>$</span>
                <input
                  data-unstyled="true"
                  inputMode="decimal"
                  value={amount}
                  onChange={(event) => setAmount(clampAmount(event.target.value))}
                  aria-label="Amount to check before spending"
                  style={{
                    color: T.text.primary,
                    fontFamily: T.font.mono,
                    fontWeight: 900,
                    fontSize: 17,
                    width: "100%",
                    minWidth: 0,
                  }}
                  placeholder="Amount"
                />
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 7 }}>
                {spendPresets.map((preset) => (
                  <button
                    type="button"
                    key={preset}
                    onClick={() => {
                      haptic.selection();
                      setAmount(String(preset));
                    }}
                    style={{
                      minWidth: compactLayout ? 0 : 42,
                      height: compactLayout ? 38 : 40,
                      minHeight: compactLayout ? 38 : 40,
                      borderRadius: 15,
                      border: `1px solid ${theme.glassBorder}`,
                      background: theme.chipBg,
                      color: T.text.secondary,
                      fontSize: 11,
                      fontWeight: 900,
                      fontFamily: T.font.mono,
                      cursor: "pointer",
                    }}
                  >
                    ${preset}
                  </button>
                ))}
              </div>
            </div>
            <div
              style={{
                marginTop: 10,
                padding: "10px 11px",
                borderRadius: 17,
                background: `linear-gradient(145deg, ${decisionColor}12, ${theme.decisionBg})`,
                border: `1px solid ${decisionColor}26`,
              }}
            >
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  gap: 10,
                  color: T.text.dim,
                  fontSize: 9,
                  fontFamily: T.font.mono,
                  fontWeight: 850,
                  marginBottom: 5,
                }}
              >
                <span>{overDailyPace > 0 ? `${formatMoney(overDailyPace, privacyMode)} above daily pace` : `${remainingLabel} left after`}</span>
                <span>{dailyAverageLabel}</span>
              </div>
              <div
                aria-hidden="true"
                style={{
                  height: 6,
                  borderRadius: 999,
                  overflow: "hidden",
                  background: isLightMode ? "rgba(108,124,154,0.10)" : "rgba(255,255,255,0.06)",
                }}
              >
                <div
                  style={{
                    width: `${roomUsedPercent}%`,
                    height: "100%",
                    borderRadius: 999,
                    background: `linear-gradient(90deg, ${decisionColor}, ${decision.level === "clear" ? T.status.blue : decisionColor})`,
                  }}
                />
              </div>
            </div>
            <div style={{ marginTop: 10 }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, marginBottom: 4 }}>
                <div style={{ fontSize: 13, fontWeight: 950, color: decisionColor, letterSpacing: "-0.01em" }}>
                  {decision.title}
                </div>
                <div style={{ color: T.text.dim, fontSize: 9, fontFamily: T.font.mono, fontWeight: 900, whiteSpace: "nowrap" }}>
                  {runwayLabel}
                </div>
              </div>
              <div style={{ fontSize: 11, color: T.text.secondary, lineHeight: 1.42 }}>
                {decision.message}
              </div>
            </div>
          </div>

          {!compactLayout && canAskAI && (
            <div
              style={{
                padding: "12px",
                borderRadius: T.radius.lg,
                background: isLightMode ? "linear-gradient(145deg, rgba(255,255,255,0.78), rgba(94,121,201,0.045))" : "linear-gradient(145deg, rgba(155,108,255,0.08), rgba(114,215,255,0.035))",
                border: `1px solid ${theme.glassBorder}`,
                display: "flex",
                flexDirection: "column",
                gap: 10,
                justifyContent: "space-between",
                minWidth: 0,
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 9 }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 10, color: T.text.dim, fontWeight: 900, fontFamily: T.font.mono, letterSpacing: "0.09em", textTransform: "uppercase" }}>
                    Daily AI prompts
                  </div>
                  <div style={{ fontSize: 12, color: T.text.secondary, marginTop: 1 }}>
                    Includes amount, context, bills, pace, and result.
                  </div>
                </div>
              </div>
              <div style={{ display: "flex", gap: 8, overflowX: "auto", paddingBottom: 1, WebkitOverflowScrolling: "touch" }}>
                {(dailyBrief.quickPrompts || []).map((prompt) => (
                  <button
                    type="button"
                    key={prompt}
                    onClick={() => askPrompt(prompt)}
                    disabled={!canAskAI}
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 7,
                      padding: "9px 11px",
                      borderRadius: 999,
                      border: `1px solid ${theme.promptButtonBorder}`,
                      background: theme.promptButtonBg,
                      color: T.text.primary,
                      fontSize: 11,
                      fontWeight: 850,
                      lineHeight: 1.1,
                      cursor: canAskAI ? "pointer" : "default",
                      opacity: canAskAI ? 1 : 0.58,
                      textAlign: "left",
                      whiteSpace: "nowrap",
                      flexShrink: 0,
                    }}
                  >
                    <MessageCircle size={12} color={T.status.purple} strokeWidth={2.4} />
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
