import { useEffect, useRef } from "react";
import type { CSSProperties, PointerEvent as ReactPointerEvent, ReactNode } from "react";
import { createPortal } from "react-dom";
import { Mono } from "../components.js";
import { T } from "../constants.js";
import type { DebtPayoffResult, PayoffStrategy } from "../debtPayoff.js";
import UiGlyph from "../UiGlyph.js";

interface PayoffPathProps {
  projection: DebtPayoffResult;
  strategy: PayoffStrategy;
}

export const PAYOFF_STRATEGIES = [
  { id: "avalanche", label: "Avalanche", sub: "Highest APR first" },
  { id: "snowball", label: "Snowball", sub: "Lowest balance first" },
] as const;

export const FLAT_CARD_STYLE: CSSProperties = {
  background: "transparent",
  border: "none",
  borderRadius: 0,
  boxShadow: "none",
  marginBottom: 0,
};

export function formatCurrency(value: number) {
  return Math.max(0, Number(value) || 0).toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  });
}

export function formatDuration(months: number | null) {
  if (months === null) return "50y+";
  if (months === 0) return "Paid off";
  if (months < 12) return months + " mo";
  const years = Math.floor(months / 12);
  const remainder = months % 12;
  return remainder > 0 ? years + "y " + remainder + "mo" : years + "y";
}

export function formatPayoffMonth(isoDate: string | null) {
  if (!isoDate) return "Not on track";
  const date = new Date(isoDate + "T00:00:00.000Z");
  if (!Number.isFinite(date.getTime())) return "Date unavailable";
  return date.toLocaleDateString("en-US", {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

export function formatMonthDifference(months: number) {
  return months === 1 ? "1 month" : months + " months";
}

export function PayoffPath({ projection, strategy }: PayoffPathProps) {
  if (projection.timeline.length < 2) return null;

  const chartWidth = 320;
  const chartHeight = 72;
  const chartTop = 8;
  const chartBottom = 60;
  const lastPoint = projection.timeline[projection.timeline.length - 1];
  if (!lastPoint) return null;
  const lastMonth = Math.max(1, lastPoint.month);
  const maxDebt = Math.max(1, projection.startingBalance);
  const points = projection.timeline.map(point => {
    const x = (point.month / lastMonth) * chartWidth;
    const ratio = Math.min(1, Math.max(0, point.totalDebt / maxDebt));
    const y = chartTop + (1 - ratio) * (chartBottom - chartTop);
    return { x, y };
  });
  const firstChartPoint = points[0];
  const finalChartPoint = points[points.length - 1];
  if (!firstChartPoint || !finalChartPoint) return null;
  const linePath = points
    .map((point, index) => (index === 0 ? "M " : "L ") + point.x.toFixed(2) + " " + point.y.toFixed(2))
    .join(" ");
  const areaPath =
    linePath +
    " L " +
    finalChartPoint.x.toFixed(2) +
    " " +
    chartBottom +
    " L 0 " +
    chartBottom +
    " Z";
  const gradientId = "debt-payoff-gradient-" + strategy;
  const payoffLabel = projection.isPayoffPossible
    ? formatPayoffMonth(projection.debtFreeDate)
    : "Projection limit";

  return (
    <div
      style={{
        padding: "9px 0 8px",
        borderRadius: 0,
        borderTop: "1px solid " + T.border.subtle,
        borderBottom: "1px solid " + T.border.subtle,
        background: "transparent",
        marginBottom: 0,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, marginBottom: 5 }}>
        <span style={{ color: T.text.secondary, fontSize: 10, fontWeight: 800, letterSpacing: "0.08em", textTransform: "uppercase" }}>
          Payoff path
        </span>
        <span style={{ color: T.text.dim, fontSize: 10 }}>
          {projection.timeline.length - 1} months projected
        </span>
      </div>
      <svg
        role="img"
        aria-label={
          "Projected debt balance declines from " +
          formatCurrency(projection.startingBalance) +
          " to " +
          formatCurrency(lastPoint.totalDebt) +
          "."
        }
        viewBox={"0 0 " + chartWidth + " " + chartHeight}
        preserveAspectRatio="none"
        style={{ display: "block", width: "100%", height: 72, overflow: "visible" }}
      >
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor={T.status.red} stopOpacity="0.22" />
            <stop offset="72%" stopColor={T.status.amber} stopOpacity="0.11" />
            <stop offset="100%" stopColor={T.status.green} stopOpacity="0.05" />
          </linearGradient>
        </defs>
        {[0.25, 0.5, 0.75].map(fraction => (
          <line
            key={fraction}
            x1={chartWidth * fraction}
            y1={chartTop}
            x2={chartWidth * fraction}
            y2={chartBottom}
            stroke={T.border.subtle}
            strokeWidth="1"
            vectorEffect="non-scaling-stroke"
          />
        ))}
        <line
          x1="0"
          y1={chartBottom}
          x2={chartWidth}
          y2={chartBottom}
          stroke={T.border.default}
          strokeWidth="1"
          vectorEffect="non-scaling-stroke"
        />
        <path d={areaPath} fill={"url(#" + gradientId + ")"} />
        <path
          d={linePath}
          fill="none"
          stroke={projection.isPayoffPossible ? T.status.green : T.status.amber}
          strokeWidth="2.25"
          strokeLinecap="round"
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
        <circle
          cx={firstChartPoint.x}
          cy={firstChartPoint.y}
          r="3"
          fill={T.status.red}
          stroke={T.bg.base}
          strokeWidth="2"
          vectorEffect="non-scaling-stroke"
        />
        <circle
          cx={finalChartPoint.x}
          cy={finalChartPoint.y}
          r="3.5"
          fill={projection.isPayoffPossible ? T.status.green : T.status.amber}
          stroke={T.bg.base}
          strokeWidth="2"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 12, marginTop: 1 }}>
        <span style={{ color: T.text.dim, fontFamily: T.font.mono, fontSize: 9, fontWeight: 700 }}>
          Today · {formatCurrency(projection.startingBalance)}
        </span>
        <span style={{ color: projection.isPayoffPossible ? T.status.green : T.status.amber, fontFamily: T.font.mono, fontSize: 9, fontWeight: 700, textAlign: "right" }}>
          {payoffLabel} · {formatCurrency(lastPoint.totalDebt)}
        </span>
      </div>
    </div>
  );
}

export function MetricCell({
  label,
  value,
  detail,
  color = T.text.primary,
}: {
  label: string;
  value: string;
  detail: string;
  color?: string;
}) {
  return (
    <div
      style={{
        minWidth: 0,
        padding: "0",
      }}
    >
      <div style={{ color: T.text.dim, fontSize: 9, fontWeight: 800, letterSpacing: "0.08em", textTransform: "uppercase", marginBottom: 3 }}>
        {label}
      </div>
      <Mono size={20} weight={800} color={color} style={{ display: "block", lineHeight: 1.05 }}>
        {value}
      </Mono>
      <div style={{ color: T.text.muted, fontSize: 9.5, marginTop: 4, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
        {detail}
      </div>
    </div>
  );
}

export function AdviceCallout({
  icon,
  title,
  body,
  tone,
}: {
  icon: string;
  title: string;
  body: ReactNode;
  tone: string;
}) {
  return (
    <div
      style={{
        display: "flex",
        alignItems: "flex-start",
        gap: 9,
        padding: "7px 0 7px 10px",
        borderRadius: 0,
        border: "none",
        borderLeft: "2px solid " + tone,
        background: "transparent",
      }}
    >
      <UiGlyph glyph={icon} size={14} color={tone} />
      <div style={{ minWidth: 0 }}>
        <div style={{ color: T.text.primary, fontSize: 11, fontWeight: 800, marginBottom: 2 }}>{title}</div>
        <div style={{ color: T.text.secondary, fontSize: 10.5, lineHeight: 1.45 }}>{body}</div>
      </div>
    </div>
  );
}

interface DebtSimulatorSheetProps {
  ariaLabel: string;
  children: ReactNode;
  onClose: () => void;
}

export function DebtSimulatorSheet({
  ariaLabel,
  children,
  onClose,
}: DebtSimulatorSheetProps) {
  const backdropPointerId = useRef<number | null>(null);

  const handleBackdropPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    backdropPointerId.current = event.target === event.currentTarget ? event.pointerId : null;
  };

  const handleBackdropPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const shouldClose =
      backdropPointerId.current === event.pointerId &&
      event.target === event.currentTarget;
    backdropPointerId.current = null;
    if (shouldClose) onClose();
  };

  const clearBackdropPointer = () => {
    backdropPointerId.current = null;
  };

  useEffect(() => {
    if (typeof document === "undefined") return undefined;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [onClose]);

  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      className="debt-simulator-overlay"
      data-swipe-nav-blocker="true"
      onPointerDown={handleBackdropPointerDown}
      onPointerUp={handleBackdropPointerUp}
      onPointerCancel={clearBackdropPointer}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label={ariaLabel}
        className="debt-simulator-sheet"
      >
        {children}
      </section>
    </div>,
    document.body
  );
}
