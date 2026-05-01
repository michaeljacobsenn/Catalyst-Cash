import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";

import { T } from "../constants.js";
import { haptic } from "../haptics.js";
import {
  Activity,
  ArrowUpRight,
  Bot,
  CalendarClock,
  CheckCircle2,
  MessageCircle,
  ShieldCheck,
  Target,
  Zap,
} from "../icons";
import { Card as UICard } from "../ui.js";
import { db } from "../utils/platform.js";
import { DAILY_CHECK_IN_OPTIONS, buildSpendCheckPresets, evaluateBeforeSpend, normalizeDailySignal } from "./dailyBrief.js";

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

const Card = UICard as unknown as (props: {
  children?: ReactNode;
  animate?: boolean;
  className?: string;
  style?: CSSProperties;
}) => ReactNode;

const formatMoney = (value: number, privacyMode: boolean) => {
  if (privacyMode) return "$------";
  return Number(value || 0).toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: Math.abs(value) >= 100 ? 0 : 2,
  });
};

const clampAmount = (value: string) => value.replace(/[^\d.]/g, "").replace(/^(\d*\.\d{0,2}).*$/, "$1");

export default function DailyBriefCard({
  visible,
  dailyBrief,
  safetyColor,
  isSmallPhone,
  isCompactWidth,
  privacyMode,
  onAskAI,
}: DailyBriefCardProps) {
  const [amount, setAmount] = useState("");
  const [dailySignal, setDailySignal] = useState("");
  const checkInRailRef = useRef<HTMLDivElement | null>(null);
  const checkInKey = `daily-brief-checkin:${dailyBrief.todayStr || "today"}`;
  const decision = useMemo(() => evaluateBeforeSpend(amount, { ...dailyBrief, dailySignal }), [amount, dailyBrief, dailySignal]);

  useEffect(() => {
    let active = true;
    setDailySignal("");
    db.get(checkInKey)
      .then((value) => {
        if (!active) return;
        const normalized = normalizeDailySignal(value);
        setDailySignal(normalized);
        if (value && !normalized) void db.del(checkInKey);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [checkInKey]);

  useEffect(() => {
    if (checkInRailRef.current) {
      checkInRailRef.current.scrollLeft = 0;
    }
  }, [dailySignal]);

  if (!visible) return null;
  const isLightMode = T._mode === "light";
  const viewportWidth = typeof window !== "undefined" ? Math.min(window.innerWidth, window.visualViewport?.width || window.innerWidth) : 0;
  const compactLayout = isSmallPhone || isCompactWidth || viewportWidth <= 1024;
  const todayRoom = Math.max(0, Number(dailyBrief.todayRoom || 0));
  const safeToSpend = Math.max(0, Number(dailyBrief.safeToSpend || 0));
  const roomRatio = safeToSpend > 0 ? Math.max(12, Math.min(100, Math.round((todayRoom / safeToSpend) * 100))) : 12;
  const daysToPayday = Math.max(1, Number(dailyBrief.daysToPayday || 7));
  const theme = {
    cardBackground: isLightMode
      ? "linear-gradient(145deg, #FCFFFD 0%, #F3FBF7 52%, #EEF5FC 100%)"
      : `linear-gradient(145deg, #08111B 0%, #0B1320 58%, #0F1727 100%)`,
    cardBorder: isLightMode ? "rgba(41,149,106,0.26)" : `${safetyColor}2f`,
    cardShadow: isLightMode
      ? "0 20px 48px rgba(35, 62, 92, 0.16), inset 0 1px 0 rgba(255,255,255,0.98)"
      : "0 22px 56px rgba(0,0,0,0.34), inset 0 1px 0 rgba(255,255,255,0.055)",
    gridOverlay: isLightMode
      ? "linear-gradient(rgba(41,149,106,0.026) 1px, transparent 1px), linear-gradient(90deg, rgba(41,149,106,0.020) 1px, transparent 1px)"
      : "linear-gradient(rgba(114,215,255,0.018) 1px, transparent 1px), linear-gradient(90deg, rgba(114,215,255,0.014) 1px, transparent 1px)",
    orbBorder: isLightMode ? "rgba(41,149,106,0.10)" : `${safetyColor}12`,
    orbFill: isLightMode ? "rgba(255,255,255,0.24)" : "rgba(114,215,255,0.018)",
    iconBg: isLightMode ? "linear-gradient(145deg, rgba(41,149,106,0.15), rgba(255,255,255,0.82))" : `linear-gradient(145deg, ${safetyColor}20, rgba(114,215,255,0.04))`,
    iconBorder: isLightMode ? "rgba(41,149,106,0.28)" : `${safetyColor}32`,
    statusPillBg: isLightMode ? "rgba(255,255,255,0.80)" : "rgba(255,255,255,0.045)",
    heroPanelBg: isLightMode
      ? "linear-gradient(155deg, rgba(41,149,106,0.11), rgba(255,255,255,0.84) 62%)"
      : `linear-gradient(155deg, ${safetyColor}13, rgba(114,215,255,0.035) 62%)`,
    heroPanelBorder: isLightMode ? "rgba(41,149,106,0.25)" : `${safetyColor}2a`,
    glassPanelBg: isLightMode ? "rgba(255,255,255,0.72)" : "rgba(6,12,22,0.50)",
    glassPanelStrong: isLightMode ? "rgba(255,255,255,0.84)" : "rgba(9,16,29,0.70)",
    glassBorder: isLightMode ? "rgba(108,124,154,0.15)" : "rgba(166,184,216,0.12)",
    inputBg: isLightMode ? "rgba(255,255,255,0.88)" : "rgba(114,215,255,0.055)",
    chipBg: isLightMode ? "rgba(255,255,255,0.78)" : "rgba(255,255,255,0.035)",
    promptButtonBg: isLightMode ? "rgba(255,255,255,0.88)" : "rgba(8,13,24,0.55)",
    promptButtonBorder: isLightMode ? "rgba(94,121,201,0.17)" : "rgba(155,108,255,0.20)",
    decisionBg: isLightMode ? "rgba(255,255,255,0.72)" : "rgba(255,255,255,0.035)",
  };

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
  const dailySignalLabel = DAILY_CHECK_IN_OPTIONS.find((option) => option.id === dailySignal)?.label;
  const todayMoveTone =
    dailyBrief.todayMove?.tone === "blocked"
      ? T.status.red
      : dailyBrief.todayMove?.tone === "caution"
        ? T.status.amber
        : dailyBrief.todayMove?.tone === "watch"
          ? T.status.blue
          : safetyColor;
  const runwayLabel = dailyBrief.runwayWeeks == null ? "Learning" : `${Number(dailyBrief.runwayWeeks).toFixed(Number(dailyBrief.runwayWeeks) >= 10 ? 0 : 1)} wk`;
  const remainingAfterSpend = Number(decision.remaining);
  const remainingLabel = Number.isFinite(remainingAfterSpend) ? formatMoney(Math.max(0, remainingAfterSpend), privacyMode) : "Learning";
  const overRoom = Math.max(0, Number(amount || 0) - todayRoom);
  const roomUsedPercent = todayRoom > 0 ? Math.max(4, Math.min(100, Math.round((Number(amount || 0) / todayRoom) * 100))) : 100;
  const checkInText = dailySignalLabel ? `${dailySignalLabel} applied` : "Normal plan";
  const selectedSignalImpact =
    DAILY_CHECK_IN_OPTIONS.find((option) => option.id === dailySignal)?.impact ||
    "Pick what changed today; only unusual spending increases caution.";
  const checkInOptions = dailySignal
    ? [
        ...DAILY_CHECK_IN_OPTIONS.filter((option) => option.id === dailySignal),
        ...DAILY_CHECK_IN_OPTIONS.filter((option) => option.id !== dailySignal),
      ]
    : DAILY_CHECK_IN_OPTIONS;
  const spendPresets = buildSpendCheckPresets(todayRoom);
  const dailyAnswer =
    String(dailyBrief.level || "").toLowerCase() === "urgent"
      ? "Hold optional spending today."
      : todayRoom > 0
        ? `You can spend about ${formatMoney(todayRoom, privacyMode)} today.`
        : "Keep spending tight today.";
  const protectedLabel = safeToSpend > 0 ? `${formatMoney(safeToSpend, privacyMode)} protected` : "Protected cash";
  const spendPaceLabel =
    pacePercent == null
      ? "Learning from activity"
      : dailyBrief.spendPace?.level === "hot"
        ? "Running high"
        : dailyBrief.spendPace?.level === "watch"
          ? "Getting close"
          : "On track";
  const hasPurchaseAmount = Number(amount || 0) > 0;

  const saveDailySignal = (signal: string) => {
    const normalizedSignal = normalizeDailySignal(signal);
    if (!normalizedSignal) return;
    haptic.selection();
    const nextSignal = dailySignal === normalizedSignal ? "" : normalizedSignal;
    setDailySignal(nextSignal);
    if (nextSignal) {
      void db.set(checkInKey, nextSignal);
    } else {
      void db.del(checkInKey);
    }
  };

  const askPrompt = (prompt: string) => {
    if (!onAskAI) return;
    haptic.light();
    const nextBillContext = dailyBrief.nextBill
      ? `${dailyBrief.nextBill.name || "Bill"} ${formatMoney(dailyBrief.nextBill.amount || 0, false)} due in ${dailyBrief.nextBill.daysUntilDue ?? "?"} days`
      : "No bill due in the next 30 days";
    const signalContext = dailySignalLabel ? ` Today's context selected: ${dailySignalLabel}.` : "";
    const decisionContext =
      amount && Number(amount) > 0
        ? ` Current purchase check for ${formatMoney(Number(amount || 0), false)}: ${decision.title}; ${decision.message}`
        : "";
    const reasonContext = Array.isArray(decision.reasons) && decision.reasons.length ? ` Reasons: ${decision.reasons.slice(0, 3).join(" ")}` : "";
    onAskAI(
      `${prompt}\n\nDashboard context: today's spending amount ${formatMoney(dailyBrief.todayRoom || 0, false)}, protected cash ${formatMoney(dailyBrief.safeToSpend || 0, false)}, ${dayLabel}, next bill: ${nextBillContext}, weekly pace: ${dailyBrief.spendPace?.label || "unknown"}.${signalContext}${decisionContext}${reasonContext} Give me a direct yes/caution/no answer with one practical tradeoff.`
    );
  };

  const spendCheckPrompt = () => {
    askPrompt(`Before I spend ${formatMoney(Number(amount || 0), false)} today, should I do it?`);
  };

  return (
    <Card
      animate
      className="daily-brief-card"
      style={{
        position: "relative",
        overflow: "hidden",
        padding: compactLayout ? "18px 16px 16px" : "20px 18px 18px",
        marginBottom: 12,
        background: theme.cardBackground,
        border: `1px solid ${theme.cardBorder}`,
        boxShadow: theme.cardShadow,
      }}
    >
      <div
        aria-hidden="true"
        style={{
          position: "absolute",
          inset: 0,
          backgroundImage: theme.gridOverlay,
          backgroundSize: "34px 34px",
          opacity: isLightMode ? 0.08 : 0.05,
          maskImage: "linear-gradient(160deg, black 0%, transparent 62%)",
          pointerEvents: "none",
        }}
      />
      <div
        aria-hidden="true"
        style={{
          position: "absolute",
          right: -48,
          top: -58,
          width: 170,
          height: 170,
          borderRadius: "50%",
          border: `1px solid ${theme.orbBorder}`,
          background: theme.orbFill,
          boxShadow: isLightMode ? "inset 0 0 42px rgba(94,121,201,0.045)" : `inset 0 0 46px ${safetyColor}08`,
          opacity: 0.45,
          pointerEvents: "none",
        }}
      />
      <div
        aria-hidden="true"
        style={{
          position: "absolute",
          left: -28,
          bottom: 118,
          width: 76,
          height: 76,
          borderRadius: "50%",
          background: isLightMode ? "rgba(41,149,106,0.04)" : `${safetyColor}08`,
          filter: "blur(4px)",
          opacity: 0.35,
          pointerEvents: "none",
        }}
      />

      <div style={{ position: "relative", display: "flex", flexDirection: "column", gap: compactLayout ? 10 : 12 }}>
        <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12 }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 9, marginBottom: 8 }}>
              <div
                style={{
                  width: 34,
                  height: 34,
                  borderRadius: 14,
                  background: theme.iconBg,
                  border: `1px solid ${theme.iconBorder}`,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  boxShadow: isLightMode ? "0 10px 22px rgba(41,149,106,0.12)" : `0 12px 30px ${safetyColor}10`,
                  flexShrink: 0,
                }}
              >
                <Zap size={16} color={safetyColor} strokeWidth={2.6} />
              </div>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 10, fontWeight: 900, color: safetyColor, fontFamily: T.font.mono, letterSpacing: "0.12em", textTransform: "uppercase" }}>
                  Today’s answer
                </div>
                <div style={{ marginTop: 2, color: T.text.dim, fontSize: 10, fontWeight: 800, fontFamily: T.font.mono, letterSpacing: "0.04em" }}>
                  {daysToPayday} day plan
                </div>
              </div>
            </div>
            <h2 style={{ margin: 0, fontFamily: T.font.display, color: T.text.primary, fontSize: compactLayout ? 24 : 26, lineHeight: 1.02, letterSpacing: 0, fontWeight: 950 }}>
              {dailyAnswer}
            </h2>
          </div>
          <div
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 7,
              padding: "7px 11px",
              borderRadius: 999,
              background: theme.statusPillBg,
              border: `1px solid ${theme.glassBorder}`,
              color: T.text.secondary,
              fontFamily: T.font.mono,
              fontSize: 11,
              fontWeight: 850,
              whiteSpace: "nowrap",
              boxShadow: isLightMode ? "0 10px 24px rgba(35,62,92,0.10)" : "0 12px 26px rgba(0,0,0,0.18)",
              flexShrink: 0,
            }}
          >
            <Activity size={13} color={safetyColor} strokeWidth={2.6} />
            Today
          </div>
        </div>

        <div
          style={{
            display: "grid",
            gridTemplateColumns: isSmallPhone ? "1fr" : "minmax(0, 1.18fr) minmax(0, 0.82fr)",
            gap: 10,
          }}
        >
          <div
            style={{
              position: "relative",
              overflow: "hidden",
              padding: compactLayout ? "13px 13px 12px" : "15px 14px 13px",
              borderRadius: T.radius.lg,
              background: theme.heroPanelBg,
              border: `1px solid ${theme.heroPanelBorder}`,
              boxShadow: isLightMode ? "inset 0 1px 0 rgba(255,255,255,0.86)" : "inset 0 1px 0 rgba(255,255,255,0.05)",
              minWidth: 0,
            }}
          >
            <div
              aria-hidden="true"
              style={{
                position: "absolute",
                right: -26,
                top: -18,
                width: 92,
                height: 92,
                borderRadius: "50%",
                background: isLightMode ? "rgba(255,255,255,0.24)" : "rgba(255,255,255,0.018)",
              }}
            />
            <div style={{ position: "relative" }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, marginBottom: 7 }}>
                <div style={{ fontSize: 10, color: T.text.dim, fontWeight: 900, fontFamily: T.font.mono, letterSpacing: "0.10em", textTransform: "uppercase" }}>
                  Spend today
                </div>
                <div style={{ display: "inline-flex", alignItems: "center", gap: 4, color: safetyColor, fontSize: 10, fontWeight: 900, fontFamily: T.font.mono }}>
                  <ShieldCheck size={11} strokeWidth={2.5} />
                  {protectedLabel}
                </div>
              </div>
              <div style={{ fontFamily: T.font.display, fontSize: compactLayout ? 36 : 42, lineHeight: 0.95, fontWeight: 950, letterSpacing: 0, color: privacyMode ? T.text.dim : safetyColor, fontVariantNumeric: "tabular-nums" }}>
                {formatMoney(todayRoom, privacyMode)}
              </div>
              <p style={{ margin: compactLayout ? "8px 0 10px" : "9px 0 12px", color: T.text.secondary, fontSize: 12, lineHeight: 1.38 }}>
                {dailyBrief.action || "Use this as the daily spending guardrail before your next paycheck."}
              </p>
              <div style={{ height: 7, borderRadius: 999, overflow: "hidden", background: isLightMode ? "rgba(41,149,106,0.10)" : "rgba(255,255,255,0.06)", border: `1px solid ${isLightMode ? "rgba(41,149,106,0.08)" : "rgba(255,255,255,0.05)"}` }}>
                <div
                  style={{
                    width: `${roomRatio}%`,
                    height: "100%",
                    borderRadius: 999,
                    background: `linear-gradient(90deg, ${safetyColor}, ${T.status.blue})`,
                    boxShadow: `0 0 10px ${safetyColor}30`,
                  }}
                />
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 8, marginTop: 6, color: T.text.dim, fontSize: 9, fontFamily: T.font.mono, fontWeight: 850 }}>
                <span>Now</span>
                <span>{dayLabel}</span>
              </div>
            </div>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: isSmallPhone ? "repeat(2, minmax(0, 1fr))" : "1fr", gap: 8 }}>
            <BriefMetric
              icon={<CalendarClock size={13} color={T.status.blue} strokeWidth={2.5} />}
              label="Next bill"
              value={nextBillName}
              detail={`${nextBillLabel}${dailyBrief.nextBill ? ` · ${formatMoney(dailyBrief.nextBill.amount || 0, privacyMode)}` : ""}`}
            />
            <BriefMetric
              icon={<Target size={13} color={paceColor} strokeWidth={2.5} />}
              label="Spend pace"
              value={pacePercent == null ? "Learning" : `${pacePercent}%`}
              detail={spendPaceLabel}
            />
          </div>
        </div>

        <div
          style={{
            padding: compactLayout ? "10px" : "12px",
            borderRadius: T.radius.lg,
            background: theme.glassPanelBg,
            border: `1px solid ${theme.glassBorder}`,
            boxShadow: isLightMode ? "inset 0 1px 0 rgba(255,255,255,0.74)" : "inset 0 1px 0 rgba(255,255,255,0.045)",
            minWidth: 0,
          }}
        >
          <div style={{ display: "flex", alignItems: "flex-start", gap: 10 }}>
            <div
              style={{
                width: 26,
                height: 26,
                borderRadius: 999,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                background: `${todayMoveTone}13`,
                border: `1px solid ${todayMoveTone}2e`,
                flexShrink: 0,
              }}
            >
              <CheckCircle2 size={14} color={todayMoveTone} strokeWidth={2.5} />
            </div>
            <div style={{ minWidth: 0, flex: 1 }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginBottom: 4 }}>
                <div style={{ fontSize: 10, color: T.text.dim, fontFamily: T.font.mono, fontWeight: 900, letterSpacing: "0.09em", textTransform: "uppercase" }}>
                  Why this amount?
                </div>
                <div style={{ color: dailySignalLabel ? safetyColor : T.text.dim, fontSize: 10, fontFamily: T.font.mono, fontWeight: 850, whiteSpace: "nowrap" }}>
                  {checkInText}
                </div>
              </div>
              <div style={{ color: T.text.primary, fontSize: 14, lineHeight: 1.18, fontWeight: 950, letterSpacing: "-0.02em", marginBottom: 3 }}>
                {dailyBrief.todayMove?.title || "Today’s number is the limit"}
              </div>
              <div style={{ color: T.text.secondary, fontSize: 11, lineHeight: 1.38 }}>
                {dailyBrief.todayMove?.detail || "Tap what changed today so the purchase check can adjust caution."}
              </div>
              {dailySignalLabel && (
                <div
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    marginTop: 7,
                    padding: "4px 7px",
                    borderRadius: 999,
                    background: `${safetyColor}12`,
                    border: `1px solid ${safetyColor}26`,
                    color: safetyColor,
                    fontSize: 9,
                    fontFamily: T.font.mono,
                    fontWeight: 850,
                    lineHeight: 1.2,
                  }}
                >
                  {selectedSignalImpact}
                </div>
              )}
            </div>
          </div>
          <div ref={checkInRailRef} style={{ display: "flex", gap: 7, marginTop: compactLayout ? 8 : 10, overflowX: "auto", paddingBottom: 1, WebkitOverflowScrolling: "touch" }}>
            {checkInOptions.map((option) => {
              const selected = dailySignal === option.id;
              const chipLabel = compactLayout && option.shortLabel ? option.shortLabel : option.label;
              return (
                <button
                  key={option.id}
                  type="button"
                  onClick={() => saveDailySignal(option.id)}
                  aria-pressed={selected}
                  aria-label={option.label}
                  style={{
                    padding: "7px 9px",
                    borderRadius: 999,
                    border: `1px solid ${selected ? safetyColor : theme.glassBorder}`,
                    background: selected ? `linear-gradient(145deg, ${safetyColor}24, ${safetyColor}10)` : theme.chipBg,
                    color: selected ? safetyColor : T.text.secondary,
                    fontSize: 10,
                    fontWeight: 900,
                    fontFamily: T.font.mono,
                    whiteSpace: "nowrap",
                    cursor: "pointer",
                    boxShadow: selected ? `0 10px 22px ${safetyColor}16` : "none",
                    flexShrink: 0,
                  }}
                >
                  {chipLabel}
                </button>
              );
            })}
          </div>
        </div>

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
              padding: compactLayout ? "10px" : "12px",
              borderRadius: T.radius.lg,
              background: theme.glassPanelStrong,
              border: `1px solid ${theme.glassBorder}`,
              boxShadow: isLightMode ? "inset 0 1px 0 rgba(255,255,255,0.78)" : "inset 0 1px 0 rgba(255,255,255,0.05)",
              minWidth: 0,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginBottom: 10 }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 10, color: T.text.dim, fontWeight: 900, fontFamily: T.font.mono, letterSpacing: "0.09em", textTransform: "uppercase" }}>
                  Check a purchase
                </div>
                <div style={{ fontSize: 12, color: T.text.secondary, marginTop: 2 }}>
                  Type an amount before you buy. Catalyst will tell you if it fits today.
                </div>
              </div>
              <button
                type="button"
                onClick={spendCheckPrompt}
                disabled={!onAskAI || !hasPurchaseAmount}
                style={{
                  width: 40,
                  height: 40,
                  borderRadius: 16,
                  border: `1px solid ${decisionColor}30`,
                  background: `linear-gradient(145deg, ${decisionColor}20, ${decisionColor}0d)`,
                  color: decisionColor,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  cursor: onAskAI && hasPurchaseAmount ? "pointer" : "default",
                  opacity: onAskAI && hasPurchaseAmount ? 1 : 0.55,
                  boxShadow: `0 12px 26px ${decisionColor}14`,
                  flexShrink: 0,
                }}
                aria-label="Ask AI if this purchase is safe today"
              >
                <ArrowUpRight size={17} strokeWidth={2.6} />
              </button>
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
            <div style={{ marginTop: 10 }}>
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
                <span>{overRoom > 0 ? `${formatMoney(overRoom, privacyMode)} over today’s amount` : `${remainingLabel} left after`}</span>
                <span>{formatMoney(todayRoom, privacyMode)} today</span>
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
            {compactLayout && (dailyBrief.quickPrompts || []).length > 0 && (
              <button
                type="button"
                onClick={() => askPrompt((dailyBrief.quickPrompts || [])[0] || "Can I spend this today?")}
                disabled={!onAskAI}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 7,
                  width: "100%",
                  marginTop: 9,
                  padding: "8px 10px",
                  borderRadius: 999,
                  border: `1px solid ${theme.promptButtonBorder}`,
                  background: theme.promptButtonBg,
                  color: T.text.primary,
                  fontSize: 10,
                  fontWeight: 850,
                  lineHeight: 1.1,
                  cursor: onAskAI ? "pointer" : "default",
                  opacity: onAskAI ? 1 : 0.58,
                  whiteSpace: "nowrap",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                }}
              >
                <Bot size={12} color={T.status.purple} strokeWidth={2.4} />
                Ask AI with this result
              </button>
            )}
            <div
              style={{
                marginTop: 10,
                padding: "10px 11px",
                borderRadius: 17,
                background: `linear-gradient(145deg, ${decisionColor}12, ${theme.decisionBg})`,
                border: `1px solid ${decisionColor}26`,
              }}
            >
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

          {!compactLayout && (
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
                <div
                  style={{
                    width: 28,
                    height: 28,
                    borderRadius: 12,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    background: T.status.purpleDim,
                    border: `1px solid ${T.status.purple}24`,
                    flexShrink: 0,
                  }}
                >
                  <Bot size={15} color={T.status.purple} strokeWidth={2.5} />
                </div>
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
                    disabled={!onAskAI}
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
                      cursor: onAskAI ? "pointer" : "default",
                      opacity: onAskAI ? 1 : 0.58,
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
    </Card>
  );
}

function BriefMetric({
  icon,
  label,
  value,
  detail,
}: {
  icon: ReactNode;
  label: string;
  value: string;
  detail: string;
}) {
  const isLightMode = T._mode === "light";
  return (
    <div
      style={{
        minWidth: 0,
        padding: "11px 11px",
        borderRadius: 18,
        background: isLightMode ? "rgba(255,255,255,0.78)" : "rgba(255,255,255,0.045)",
        border: `1px solid ${isLightMode ? "rgba(108,124,154,0.15)" : "rgba(166,184,216,0.12)"}`,
        boxShadow: isLightMode ? "inset 0 1px 0 rgba(255,255,255,0.90), 0 10px 24px rgba(35,62,92,0.07)" : "inset 0 1px 0 rgba(255,255,255,0.045)",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 7 }}>
        {icon}
        <div style={{ fontSize: 9, color: T.text.dim, fontFamily: T.font.mono, fontWeight: 900, letterSpacing: "0.08em", textTransform: "uppercase" }}>
          {label}
        </div>
      </div>
      <div style={{ color: T.text.primary, fontSize: 14, fontWeight: 950, letterSpacing: "-0.02em", lineHeight: 1.14, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
        {value}
      </div>
      <div style={{ color: T.text.secondary, fontSize: 10, lineHeight: 1.35, marginTop: 4 }}>
        {detail}
      </div>
    </div>
  );
}
