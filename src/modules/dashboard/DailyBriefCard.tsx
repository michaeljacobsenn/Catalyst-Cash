import { useMemo, useState } from "react";

import { DynamicFitText } from "../components/DynamicFitText.js";
import { T } from "../constants.js";
import { titleCaseHeading } from "../textCase.js";
import { haptic } from "../haptics.js";
import {
  ArrowUpRight,
  ChevronDown,
  MessageCircle,
} from "../icons";
import { buildSpendCheckPresets, evaluateBeforeSpend } from "./dailyBrief.js";
import { maskCurrencyText, usePrivacyMode } from "../privacyDisplay.js";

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

const finiteNumber = (value: unknown, fallback = 0) => {
  const numeric = typeof value === "number" ? value : Number(value);
  return Number.isFinite(numeric) ? numeric : fallback;
};

const nonNegativeNumber = (value: unknown) => Math.max(0, finiteNumber(value));

const formatMoney = (value: number, privacyMode: boolean) => {
  const safeValue = finiteNumber(value);
  const formatted = safeValue.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: Math.abs(safeValue) >= 100 ? 0 : 2,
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
  const [purchaseCheckOpen, setPurchaseCheckOpen] = useState(false);
  const decision = useMemo(() => evaluateBeforeSpend(amount, dailyBrief), [amount, dailyBrief]);
  void privacyModeProp;

  if (!visible) return null;
  const isLightMode = T._mode === "light";
  const viewportWidth = typeof window !== "undefined" ? Math.min(window.innerWidth, window.visualViewport?.width || window.innerWidth) : 0;
  const compactLayout = isSmallPhone || isCompactWidth || viewportWidth <= 1024;
  const todayRoom = nonNegativeNumber(dailyBrief.dailyAverageSpend ?? dailyBrief.todayRoom);
  const safeToSpend = nonNegativeNumber(dailyBrief.paycheckSpend ?? dailyBrief.safeToSpend);
  const protectedNeed = nonNegativeNumber(dailyBrief.protectedNeed);
  const daysToPayday = Math.max(1, Math.min(365, Math.ceil(nonNegativeNumber(dailyBrief.daysToPayday) || 7)));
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
  const rawPacePercent = finiteNumber(dailyBrief.spendPace?.percent, Number.NaN);
  const pacePercent = Number.isFinite(rawPacePercent) ? Math.max(0, Math.min(999, rawPacePercent)) : null;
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
  const runwayWeeks = finiteNumber(dailyBrief.runwayWeeks, Number.NaN);
  const runwayLabel = Number.isFinite(runwayWeeks) ? `${Math.max(0, runwayWeeks).toFixed(runwayWeeks >= 10 ? 0 : 1)} wk` : "Learning";
  const remainingAfterSpend = finiteNumber(decision.remaining, Number.NaN);
  const remainingLabel = Number.isFinite(remainingAfterSpend) ? formatMoney(Math.max(0, remainingAfterSpend), privacyMode) : "Learning";
  const purchaseAmount = nonNegativeNumber(amount);
  const overDailyPace = Math.max(0, purchaseAmount - todayRoom);
  const roomUsedPercent = safeToSpend > 0 ? Math.max(4, Math.min(100, Math.round((purchaseAmount / safeToSpend) * 100))) : 100;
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
  const hasPurchaseAmount = purchaseAmount > 0;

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
        display: "block",
        position: "relative",
        overflow: "hidden",
        padding: "0 0 8px",
        marginBottom: 0,
        background: "transparent",
        boxShadow: "none",
      }}
    >
      <div style={{ position: "relative", display: "flex", flexDirection: "column", gap: compactLayout ? 8 : 10 }}>
        <div>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 10, fontWeight: 900, color: safetyColor, fontFamily: T.font.mono, letterSpacing: "0.04em", marginBottom: 5 }}>
              Paycheck Plan <span style={{ color: T.text.dim, letterSpacing: "0.02em" }}>· {daysToPayday} Day Plan</span>
            </div>
            <h2 style={{ margin: 0, fontFamily: T.font.display, color: T.text.primary, fontSize: compactLayout ? 19 : 22, lineHeight: 1.12, letterSpacing: "-0.015em", fontWeight: 900 }}>
              {dailyAnswer}
            </h2>
          </div>
        </div>

        <section aria-label="Paycheck plan summary" style={{ minWidth: 0, display: "grid", gap: 7 }}>
          <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", gap: 12 }}>
              <DynamicFitText
                dataRole="daily-brief-payday"
                steps={[T.type["3xl"], T.type["2xl"]]}
                style={{ fontFamily: T.font.display, fontWeight: 950, letterSpacing: 0, color: privacyMode ? T.text.dim : safetyColor, fontVariantNumeric: "tabular-nums", fontFeatureSettings: '"tnum" 1' }}
              >
                {formatMoney(safeToSpend, privacyMode)}
              </DynamicFitText>
            <div style={{ flexShrink: 0, textAlign: "right", color: T.text.secondary, fontSize: 10.5, lineHeight: 1.35 }}>
              <div>{dailyAverageLabel}</div>
              <div style={{ color: T.text.dim }}>{dayLabel}</div>
            </div>
          </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: "5px 12px", color: T.text.secondary, fontSize: 10.5, lineHeight: 1.35 }}>
                <span><strong style={{ color: safetyColor, fontWeight: 900 }}>{protectedLabel}</strong></span>
                <span>Next bill <strong style={{ color: T.text.primary, fontWeight: 850 }}>{nextBillName}</strong> · {nextBillLabel}{dailyBrief.nextBill ? ` · ${formatMoney(dailyBrief.nextBill.amount || 0, privacyMode)}` : ""}</span>
                <span>Spend Pace <strong style={{ color: paceColor, fontWeight: 850 }}>{pacePercent == null ? "Learning" : `${pacePercent}%`}</strong> · {spendPaceLabel}</span>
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
              padding: compactLayout ? "6px 0 0" : "8px 0 0",
              borderRadius: 0,
              background: theme.glassPanelStrong,
              border: "none",
              borderTop: "1px solid rgba(148,163,184,0.11)",
              boxShadow: "none",
              minWidth: 0,
            }}
          >
            <button
              type="button"
              aria-expanded={purchaseCheckOpen}
              aria-controls="purchase-check-controls"
              onClick={() => {
                haptic.selection();
                setPurchaseCheckOpen((currentValue) => !currentValue);
              }}
              style={{
                width: "100%",
                minHeight: 42,
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 10,
                padding: 0,
                border: "none",
                background: "transparent",
                color: T.text.primary,
                cursor: "pointer",
                textAlign: "left",
              }}
            >
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 11, color: T.text.primary, fontWeight: 850 }}>
                  Check a Purchase
                </div>
                <div style={{ fontSize: 10.5, color: T.text.dim, marginTop: 2 }}>
                  {purchaseCheckOpen ? "Enter an amount or choose a shortcut." : "See if it fits before payday."}
                </div>
              </div>
              <span style={{ display: "inline-flex", alignItems: "center", gap: 5, color: T.text.secondary, fontSize: 10, fontWeight: 850, flexShrink: 0 }}>
                {purchaseCheckOpen ? "Close" : "Check"}
                <ChevronDown
                  size={14}
                  aria-hidden="true"
                  style={{ transform: purchaseCheckOpen ? "rotate(180deg)" : "rotate(0deg)", transition: "transform 160ms ease" }}
                />
              </span>
            </button>
            {purchaseCheckOpen ? (
            <div id="purchase-check-controls" style={{ paddingTop: 7 }}>
            <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto", gap: 8, alignItems: "stretch" }}>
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
              <div style={{ display: "flex", alignItems: "center", gap: 2 }}>
                {spendPresets.map((preset) => (
                  <button
                    type="button"
                    key={preset}
                    onClick={() => {
                      haptic.selection();
                      setAmount(String(preset));
                    }}
                    style={{
                      minWidth: 44,
                      width: 44,
                      height: 44,
                      minHeight: 44,
                      padding: 0,
                      borderRadius: 99,
                      border: "none",
                      background: "transparent",
                      color: T.text.secondary,
                      fontSize: 10,
                      fontWeight: 800,
                      fontFamily: T.font.mono,
                      cursor: "pointer",
                    }}
                  >
                    ${preset}
                  </button>
                ))}
              </div>
            </div>
            {hasPurchaseAmount ? <><div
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
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginBottom: 4 }}>
                <div style={{ fontSize: 13, fontWeight: 950, color: decisionColor, letterSpacing: "-0.01em" }}>
                  {titleCaseHeading(decision.title)}
                </div>
                <div style={{ color: T.text.dim, fontSize: 9, fontFamily: T.font.mono, fontWeight: 900, whiteSpace: "nowrap" }}>
                  {runwayLabel}
                </div>
                {canAskAI ? (
                  <button
                    type="button"
                    onClick={spendCheckPrompt}
                    aria-label="Ask AI if this purchase fits the payday plan"
                    style={{
                      width: 34,
                      minWidth: 34,
                      height: 34,
                      minHeight: 34,
                      borderRadius: 99,
                      border: `1px solid ${decisionColor}30`,
                      background: `${decisionColor}12`,
                      color: decisionColor,
                      display: "grid",
                      placeItems: "center",
                      cursor: "pointer",
                    }}
                  >
                    <ArrowUpRight size={15} strokeWidth={2.6} />
                  </button>
                ) : null}
              </div>
              <div style={{ fontSize: 11, color: T.text.secondary, lineHeight: 1.42 }}>
                {decision.message}
              </div>
            </div></> : (
              <div style={{ marginTop: 9, color: T.text.muted, fontSize: 10.5, lineHeight: 1.4 }}>
                Enter an amount to see what remains after protected bills and your cash floor.
              </div>
            )}
            </div>
            ) : null}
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
                  <div style={{ fontSize: 10, color: T.text.dim, fontWeight: 900, fontFamily: T.font.mono, letterSpacing: "0.035em" }}>
                    Daily AI Prompts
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
