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

export interface StatusPanelAction extends Pick<ButtonProps, "variant" | "onClick" | "disabled" | "icon" | "size" | "style"> {
  label: ReactNode;
  ariaLabel?: string;
  iconOnly?: boolean;
  key?: string;
  title?: string;
  node?: ReactNode;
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
  compactStats?: boolean;
  nextDue?: StatusPanelNextDue | null;
}

export interface StatusPanelProps {
  status?: ReactNode;
  fallbackStatus?: ReactNode;
  summary?: StatusPanelSummary;
  signals?: SignalCardProps[];
  actions?: StatusPanelAction[];
  actionAlignment?: "start" | "center";
  signalLayout?: "auto" | "compact-grid";
  presentation?: "default" | "flat";
  summaryAfterStats?: ReactNode;
  style?: CSSProperties;
}

function getStatusStatTone(tone: StatusPanelStat["tone"]) {
  if (tone === "primary") return T.accent.primary;
  if (tone === "success") return T.status.green;
  return T.text.primary;
}

function FlatStatusMetricCell({
  stat,
  isCompactMobile,
  privacyMode,
}: {
  stat: StatusPanelStat;
  isCompactMobile: boolean;
  privacyMode: boolean;
}) {
  const tone = getStatusStatTone(stat.tone);

  return (
    <div
      data-status-flat-stat-cell="true"
      style={{
        minWidth: 0,
        padding: isCompactMobile ? `${T.spacing.sm}px 0` : `${T.spacing.md}px 0`,
        borderTop: `1px solid ${tone}32`,
        borderBottom: `1px solid ${T.border.subtle}`,
        display: "grid",
        gap: 6,
      }}
    >
      <div style={{ color: T.text.dim, fontSize: T.type.xs.fontSize, lineHeight: T.type.xs.lineHeight, fontWeight: 900, textTransform: "uppercase", letterSpacing: "0.08em", fontFamily: T.font.mono }}>
        {stat.label}
      </div>
      <div style={{ color: tone, fontSize: T.type.base.fontSize, lineHeight: T.type.base.lineHeight, fontWeight: 950, fontFamily: T.font.mono, fontVariantNumeric: "tabular-nums", fontFeatureSettings: '"tnum" 1' }}>
        {maskCurrencyNode(stat.value, privacyMode)}
      </div>
      {stat.descriptor != null ? (
        <div style={{ color: T.text.secondary, fontSize: T.type.sm.fontSize, lineHeight: T.type.sm.lineHeight }}>
          {maskCurrencyNode(stat.descriptor, privacyMode)}
        </div>
      ) : null}
    </div>
  );
}

function FlatStatusCompactMetricCell({
  stat,
  privacyMode,
}: {
  stat: StatusPanelStat;
  privacyMode: boolean;
}) {
  const tone = getStatusStatTone(stat.tone);
  const renderedValue = maskCurrencyNode(stat.value, privacyMode);
  const renderedDescriptor = stat.descriptor != null ? maskCurrencyNode(stat.descriptor, privacyMode) : null;

  return (
    <div
      data-status-flat-compact-stat-cell="true"
      style={{
        minWidth: 0,
        padding: "8px 0",
        display: "grid",
        gap: 3,
        justifyItems: "center",
        textAlign: "center",
      }}
    >
      <div style={{ color: T.text.dim, fontSize: 10, lineHeight: 1, fontWeight: 900, textTransform: "uppercase", letterSpacing: "0.08em", fontFamily: T.font.mono }}>
        {stat.label}
      </div>
      <DynamicFitText
        steps={[
          { fontSize: 15, lineHeight: 1.08 },
          { fontSize: 14, lineHeight: 1.08 },
          { fontSize: 13, lineHeight: 1.08 },
          { fontSize: 12, lineHeight: 1.08 },
          { fontSize: 11, lineHeight: 1.08 },
        ]}
        style={{
          color: tone,
          fontWeight: 950,
          fontFamily: T.font.mono,
          fontVariantNumeric: "tabular-nums",
          fontFeatureSettings: '"tnum" 1',
          textAlign: "center",
        }}
      >
        <span>{renderedValue}</span>
        {renderedDescriptor != null ? (
          <span style={{ color: tone, fontWeight: 800, marginLeft: 4 }}>
            {renderedDescriptor}
          </span>
        ) : null}
      </DynamicFitText>
    </div>
  );
}

export function StatusPanel({
  status,
  fallbackStatus = "Status unavailable",
  summary,
  signals = [],
  actions = [],
  actionAlignment = "start",
  signalLayout = "auto",
  presentation = "default",
  summaryAfterStats,
  style,
}: StatusPanelProps) {
  const privacyMode = usePrivacyMode();
  const visibleActions = actions.slice(0, 3);
  const [viewportWidth, setViewportWidth] = useState(() => (typeof window === "undefined" ? 1024 : window.innerWidth));
  const isNarrow = viewportWidth < 768;
  const isCompactMobile = viewportWidth < 480;
  const useCompactSignalGrid = signalLayout === "compact-grid";
  const useHorizontalRail = !useCompactSignalGrid && isNarrow && signals.length > 2;

  useEffect(() => {
    if (typeof window === "undefined") return;
    const update = () => setViewportWidth(window.innerWidth);
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);

  const isFlat = presentation === "flat";
  const useCompactStats = isFlat && summary?.compactStats === true;
  const compactStatColumns = Math.max(1, Math.min(summary?.stats?.length || 1, 3));
  const statColumns = useCompactStats
    ? `repeat(${compactStatColumns}, minmax(0, 1fr))`
    : isCompactMobile ? "1fr" : "repeat(3, minmax(0, 1fr))";
  const renderedStatus = maskCurrencyNode(status, privacyMode);
  const renderedFallbackStatus = maskCurrencyNode(fallbackStatus, privacyMode);

  return (
    <section
      style={{
        display: "grid",
        gap: T.spacing.md,
        padding: isFlat ? (isCompactMobile ? `${T.spacing.md}px 0` : `${T.spacing.lg}px 0`) : (isCompactMobile ? T.spacing.md : T.spacing.lg),
        borderRadius: isFlat ? 0 : T.radius.xl,
        border: isFlat ? "none" : `1px solid ${T.border.default}`,
        borderTop: isFlat ? `1px solid ${T.accent.primary}32` : undefined,
        borderBottom: isFlat ? `1px solid ${T.border.subtle}` : undefined,
        background: isFlat ? "transparent" : T.bg.card,
        boxShadow: isFlat ? "none" : T.shadow.elevated,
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
            <div
              data-status-stat-grid={useCompactStats ? `compact-${compactStatColumns}-column` : isCompactMobile ? "mobile-stack" : "three-column"}
              style={{
                display: "grid",
                gridTemplateColumns: statColumns,
                gap: useCompactStats ? (isCompactMobile ? T.spacing.md : T.spacing.lg) : isFlat ? (isCompactMobile ? 0 : T.spacing.lg) : T.spacing.sm,
                ...(useCompactStats
                  ? {
                      padding: `${T.spacing.xs}px 0`,
                      borderTop: `1px solid ${T.accent.primary}32`,
                      borderBottom: `1px solid ${T.border.subtle}`,
                    }
                  : {}),
              }}
            >
              {summary.stats.map((stat, index) => (
                useCompactStats ? (
                  <FlatStatusCompactMetricCell
                    key={`${String(stat.label)}-${index}`}
                    stat={stat}
                    privacyMode={privacyMode}
                  />
                ) : isFlat ? (
                  <FlatStatusMetricCell
                    key={`${String(stat.label)}-${index}`}
                    stat={stat}
                    isCompactMobile={isCompactMobile}
                    privacyMode={privacyMode}
                  />
                ) : (
                  <StatCard
                    key={`${String(stat.label)}-${index}`}
                    label={stat.label}
                    value={stat.value}
                    {...(stat.descriptor != null ? { descriptor: stat.descriptor } : {})}
                    {...(stat.tone != null ? { tone: stat.tone } : {})}
                    variant="compact"
                  />
                )
              ))}
            </div>
          ) : null}

          {summaryAfterStats}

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
                padding: isFlat ? `${T.spacing.md}px 0 ${T.spacing.md}px ${T.spacing.md}px` : `${T.spacing.xs + 2}px ${T.spacing.md}px`,
                borderRadius: isFlat ? 0 : T.radius.lg,
                border: isFlat ? "none" : `1px solid ${T.accent.primarySoft}`,
                borderTop: isFlat ? `1px solid ${T.accent.primary}32` : undefined,
                borderBottom: isFlat ? `1px solid ${T.border.subtle}` : undefined,
                borderLeft: isFlat ? `2px solid ${T.accent.primary}66` : undefined,
                background: isFlat ? "transparent" : T.bg.elevated,
                color: T.text.primary,
                textAlign: "left",
                cursor: summary.nextDue.onClick ? "pointer" : "default",
              }}
            >
              <span style={{ alignSelf: "center", color: T.accent.primary, display: "inline-flex", alignItems: "center", fontSize: T.type.xs.fontSize, lineHeight: 1, fontWeight: 900, textTransform: "uppercase", letterSpacing: "0.08em", fontFamily: T.font.mono, whiteSpace: "nowrap" }}>
                Next due
              </span>
              <span style={{ alignSelf: "center", minWidth: 0, color: T.text.primary, display: "flex", alignItems: "center", flexWrap: "wrap", columnGap: T.spacing.xs, rowGap: 2, fontSize: T.type.base.fontSize, lineHeight: T.type.base.lineHeight, fontWeight: 900, overflowWrap: "anywhere" }}>
                {summary.nextDue.merchantName} <span aria-hidden="true" style={{ color: T.text.dim }}>·</span>{" "}
                <span style={{ color: T.text.secondary, fontSize: T.type.sm.fontSize, lineHeight: T.type.sm.lineHeight, fontWeight: 800 }}>
                  {summary.nextDue.date}
                </span>
              </span>
              <DynamicFitText
                dataRole="next-due-amount"
                steps={[T.type.lg, T.type.base]}
                style={{
                  alignSelf: "center",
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
          data-signal-layout={useCompactSignalGrid ? "compact-grid" : useHorizontalRail ? "rail" : "stack"}
          style={
            useCompactSignalGrid
              ? {
                  display: "grid",
                  gridTemplateColumns: isNarrow ? "minmax(0, 1fr)" : "repeat(2, minmax(0, 1fr))",
                  gap: T.spacing.sm,
                  alignItems: "stretch",
                }
              : useHorizontalRail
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
              style={useCompactSignalGrid ? { minWidth: 0, height: "100%" } : useHorizontalRail ? { flex: "0 0 min(82vw, 320px)", scrollSnapAlign: "start" } : undefined}
            >
              <SignalCard {...signal} {...(useCompactSignalGrid ? { compact: true, dense: true, flatActions: true, style: { height: "100%", boxSizing: "border-box", ...signal.style } } : {})} />
            </div>
          ))}
        </div>
      ) : null}
      {visibleActions.length > 0 ? (
        <div data-status-action-row="true" style={{ display: "flex", alignItems: "center", justifyContent: actionAlignment === "center" ? "center" : "flex-start", gap: isFlat ? T.spacing.sm : T.spacing.md, flexWrap: "wrap" }}>
          {visibleActions.map((action) => {
            if (action.node) {
              return (
                <div key={action.key || action.ariaLabel || "custom-action"} style={{ display: "inline-flex", alignItems: "center", flex: "0 0 auto" }}>
                  {action.node}
                </div>
              );
            }
            const buttonProps: ButtonProps = {
              variant: action.iconOnly ? "icon" : action.variant || "secondary",
              onClick: action.onClick,
              disabled: Boolean(action.disabled),
              ...(action.icon ? { icon: action.icon } : {}),
              ...(action.size ? { size: action.size } : {}),
              ...(action.ariaLabel ? { "aria-label": action.ariaLabel } : {}),
              ...(action.title ? { title: action.title } : {}),
              ...(action.style ? { style: action.style } : {}),
            };
            return (
              <Button key={action.key || (typeof action.label === "string" ? action.label : action.ariaLabel || "action")} {...buttonProps}>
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
