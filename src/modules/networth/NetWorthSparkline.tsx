import { T } from "../constants.js";
import { maskCurrencyText } from "../privacyDisplay.js";
import { fmt } from "../utils.js";
import type { NetWorthSnapshot } from "./networthSnapshots.js";

interface NetWorthSparklineProps {
  snapshots?: NetWorthSnapshot[] | null;
  privacyMode: boolean;
  color?: string;
}

function isTrendPoint(snapshot: NetWorthSnapshot | null | undefined): snapshot is NetWorthSnapshot {
  return Boolean(
    snapshot &&
    typeof snapshot.netWorth === "number" &&
    Number.isFinite(snapshot.netWorth)
  );
}

function displayMoney(value: number, privacyMode: boolean) {
  const formatted = fmt(value);
  return privacyMode ? maskCurrencyText(formatted) : formatted;
}

export default function NetWorthSparkline({ snapshots = [], privacyMode, color = T.status.green }: NetWorthSparklineProps) {
  const points = (snapshots || []).filter(isTrendPoint).slice(-12);
  if (points.length < 2) {
    return (
      <div
        data-net-worth-sparkline="empty"
        style={{
          marginTop: 10,
          fontSize: 10,
          lineHeight: 1.35,
          fontWeight: 800,
          color: T.text.dim,
          fontFamily: T.font.mono,
        }}
      >
        Run more audits to see your trend
      </div>
    );
  }

  const width = 178;
  const height = 42;
  const padX = 5;
  const padY = 6;
  const values = points.map((point) => point.netWorth);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const spread = Math.max(1, max - min);
  const step = (width - padX * 2) / Math.max(1, points.length - 1);
  const line = points.map((point, index) => {
    const x = padX + index * step;
    const y = height - padY - ((point.netWorth - min) / spread) * (height - padY * 2);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const first = points[0] as NetWorthSnapshot;
  const latest = points[points.length - 1] as NetWorthSnapshot;
  const delta = latest.netWorth - first.netWorth;
  const trendColor = privacyMode ? T.text.dim : delta >= 0 ? color : T.status.red;

  return (
    <div data-net-worth-sparkline="ready" style={{ marginTop: 12, display: "grid", gap: 6, maxWidth: 260 }}>
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 10, minWidth: 0 }}>
        <span style={{ fontSize: 10, fontWeight: 850, color: T.text.dim, fontFamily: T.font.mono, textTransform: "uppercase", letterSpacing: 0 }}>
          Net worth trend
        </span>
        <span style={{ fontSize: 11, fontWeight: 900, color: trendColor, fontFamily: T.font.mono, whiteSpace: "nowrap" }}>
          {displayMoney(latest.netWorth, privacyMode)}
        </span>
      </div>
      <svg role="img" aria-label="Net worth trend" viewBox={`0 0 ${width} ${height}`} style={{ display: "block", width: "100%", height: 42, overflow: "visible" }}>
        <polyline points={line.join(" ")} fill="none" stroke={trendColor} strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx={line[line.length - 1]?.split(",")[0]} cy={line[line.length - 1]?.split(",")[1]} r="3.4" fill={T.bg.card} stroke={trendColor} strokeWidth="2" />
      </svg>
      <div style={{ fontSize: 10, fontWeight: 800, color: T.text.dim, fontFamily: T.font.mono }}>
        {displayMoney(delta, privacyMode)} since first snapshot
      </div>
    </div>
  );
}
