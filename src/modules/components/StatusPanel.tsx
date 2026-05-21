import { useEffect, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { T } from "../constants.js";
import { Badge } from "../ui.js";
import { Button, type ButtonProps } from "./Button";
import { DynamicFitText } from "./DynamicFitText.js";
import { HeroMetric } from "./HeroMetric";
import { SignalCard, type SignalCardProps } from "./SignalCard";
import { StatCard } from "./StatCard";
import { maskCurrencyNode, usePrivacyMode } from "../privacyDisplay.js";

export interface StatusPanelAction extends Pick<ButtonProps, "variant" | "onClick" | "disabled" | "loading"> {
  label: string;
}

export interface StatusPanelPill {
  label: ReactNode;
  variant?: "gray" | "green" | "amber" | "red" | "blue" | "purple" | "teal" | "gold" | "outline" | "success";
}

export interface StatusPanelStat {
  label: ReactNode;
  value: ReactNode;
  descriptor?: ReactNode;
  tone?: "primary" | "neutral" | "success";
}

export interface StatusPanelNextDue {
  merchantName: ReactNode;
  date: ReactNode;
  amount: ReactNode;
  onClick?: () => void;
}

export interface StatusPanelSummary {
  label?: ReactNode;
  primaryMetric: ReactNode;
  supportingText?: ReactNode;
  pills?: StatusPanelPill[];
  progressPct?: number;
  progressLabel?: ReactNode;
  stats?: StatusPanelStat[];
  nextDue?: StatusPanelNextDue | null;
}

export interface StatusPanelProps {
  status?: ReactNode;
  fallbackStatus?: ReactNode;
  summary?: StatusPanelSummary;
  signals?: SignalCardProps[];
  actions?: StatusPanelAction[];
  actionAlignment?: "start" | "center";
  style?: CSSProperties;
}

export function StatusPanel({
  status,
  fallbackStatus = "Status unavailable",
  summary,
  signals = [],
  actions = [],
  actionAlignment = "start",
  style,
}: StatusPanelProps) {
  const privacyMode = usePrivacyMode();
  const visibleActions = actions.slice(0, 3);
  const [viewportWidth, setViewportWidth] = useState(() => (typeof window === "undefined" ? 1024 : window.innerWidth));
  const isNarrow = viewportWidth < 768;
  const isCompactMobile = viewportWidth < 480;
  const useHorizontalRail = isNarrow && signals.length > 2;

  useEffect(() => {
    if (typeof window === "undefined") return;
    const update = () => setViewportWidth(window.innerWidth);
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);

  const statColumns = isCompactMobile ? "1fr" : "repeat(3, minmax(0, 1fr))";
  const renderedStatus = maskCurrencyNode(status, privacyMode);
  const renderedFallbackStatus = maskCurrencyNode(fallbackStatus, privacyMode);

  return (
    <section
      style={{
        display: "grid",
        gap: T.spacing.md,
        padding: isCompactMobile ? T.spacing.md : T.spacing.lg,
        borderRadius: T.radius.xl,
        border: `1px solid ${T.border.default}`,
        background: T.bg.card,
        boxShadow: T.shadow.elevated,
        minWidth: 0,
        ...style,
      }}
    >
      {summary ? (
        <div style={{ display: "grid", gap: T.spacing.sm, minWidth: 0 }}>
          <HeroMetric
            label={summary.label || "Recurring spend"}
            value={summary.primaryMetric as string}
            support={summary.supportingText}
            pill={summary.pills?.length ? (
              <span style={{ display: "inline-flex", alignItems: "center", gap: T.spacing.xs, flexWrap: "wrap" }}>
                {summary.pills.map((pill, index) => (
                  <Badge key={`${String(pill.label)}-${index}`} variant={pill.variant || "outline"} size="sm">
                    {pill.label}
                  </Badge>
                ))}
              </span>
            ) : null}
            {...(summary.progressPct != null ? { progressPct: summary.progressPct } : {})}
            {...(summary.progressLabel != null ? { progressLabel: summary.progressLabel } : {})}
            pillVariant={null}
            size="sm"
            emphasis="high"
          />

          {summary.stats?.length ? (
            <div data-status-stat-grid={isCompactMobile ? "mobile-stack" : "three-column"} style={{ display: "grid", gridTemplateColumns: statColumns, gap: T.spacing.sm }}>
              {summary.stats.map((stat, index) => (
                <StatCard
                  key={`${String(stat.label)}-${index}`}
                  label={stat.label}
                  value={stat.value}
                  {...(stat.descriptor != null ? { descriptor: stat.descriptor } : {})}
                  {...(stat.tone != null ? { tone: stat.tone } : {})}
                  variant="compact"
                />
              ))}
            </div>
          ) : null}

          {summary.nextDue ? (
            <button
              type="button"
              onClick={summary.nextDue.onClick}
              disabled={!summary.nextDue.onClick}
              data-next-due-card="true"
              style={{
                display: "grid",
                gridTemplateColumns: "auto minmax(0,1fr) minmax(72px, auto)",
                gap: isCompactMobile ? T.spacing.xs : T.spacing.sm,
                alignItems: "center",
                width: "100%",
                minHeight: isCompactMobile ? 56 : 60,
                padding: `${T.spacing.xs + 2}px ${T.spacing.md}px`,
                borderRadius: T.radius.lg,
                border: `1px solid ${T.accent.primarySoft}`,
                background: T.bg.elevated,
                color: T.text.primary,
                textAlign: "left",
                cursor: summary.nextDue.onClick ? "pointer" : "default",
              }}
            >
              <span style={{ color: T.accent.primary, fontSize: T.type.xs.fontSize, lineHeight: T.type.xs.lineHeight, fontWeight: 900, textTransform: "uppercase", letterSpacing: "0.08em", fontFamily: T.font.mono, whiteSpace: "nowrap" }}>
                Next due
              </span>
              <span style={{ minWidth: 0, color: T.text.primary, fontSize: T.type.base.fontSize, lineHeight: T.type.base.lineHeight, fontWeight: 900, overflowWrap: "anywhere" }}>
                {summary.nextDue.merchantName} <span aria-hidden="true" style={{ color: T.text.dim }}>·</span>{" "}
                <span style={{ color: T.text.secondary, fontSize: T.type.sm.fontSize, lineHeight: T.type.sm.lineHeight, fontWeight: 800 }}>
                  {summary.nextDue.date}
                </span>
              </span>
              <DynamicFitText
                dataRole="next-due-amount"
                steps={[T.type.lg, T.type.base]}
                style={{
                  justifySelf: "end",
                  color: T.status.green,
                  fontFamily: T.font.mono,
                  fontWeight: 950,
                  fontVariantNumeric: "tabular-nums",
                  fontFeatureSettings: '"tnum" 1',
                  textAlign: "right",
                }}
              >
                {maskCurrencyNode(summary.nextDue.amount, privacyMode)}
              </DynamicFitText>
            </button>
          ) : null}
        </div>
      ) : (
        <div
          style={{
            color: renderedStatus ? T.text.primary : T.text.secondary,
            fontFamily: T.font.sans,
            fontSize: T.type.lg.fontSize,
            fontWeight: 900,
            lineHeight: T.type.lg.lineHeight,
            overflowWrap: "anywhere",
            whiteSpace: "normal",
            minWidth: 0,
          }}
          title={typeof renderedStatus === "string" ? renderedStatus : typeof renderedFallbackStatus === "string" ? renderedFallbackStatus : undefined}
        >
          {renderedStatus || renderedFallbackStatus}
        </div>
      )}
      {signals.length > 0 ? (
        <div
          data-signal-layout={useHorizontalRail ? "rail" : "stack"}
          style={
            useHorizontalRail
              ? {
                  display: "flex",
                  gap: T.spacing.md,
                  overflowX: "auto",
                  overscrollBehaviorX: "contain",
                  scrollSnapType: "x proximity",
                  paddingBottom: T.spacing.xs,
                  marginRight: -T.spacing.lg,
                  paddingRight: T.spacing.lg,
                }
              : { display: "grid", gap: T.spacing.md }
          }
        >
          {signals.map((signal, index) => (
            <div
              key={`${String(signal.title)}-${index}`}
              style={useHorizontalRail ? { flex: "0 0 min(82vw, 320px)", scrollSnapAlign: "start" } : undefined}
            >
              <SignalCard {...signal} />
            </div>
          ))}
        </div>
      ) : null}
      {visibleActions.length > 0 ? (
        <div style={{ display: "flex", alignItems: "center", justifyContent: actionAlignment === "center" ? "center" : "flex-start", gap: T.spacing.md, flexWrap: "wrap" }}>
          {visibleActions.map((action) => {
            const buttonProps: ButtonProps = {
              variant: action.variant || "secondary",
              onClick: action.onClick,
              disabled: Boolean(action.disabled),
              loading: Boolean(action.loading),
            };
            return (
              <Button key={action.label} {...buttonProps}>
                {action.label}
              </Button>
            );
          })}
        </div>
      ) : null}
    </section>
  );
}

export default StatusPanel;
