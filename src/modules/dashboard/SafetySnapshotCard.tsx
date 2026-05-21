import type { ReactNode } from "react";

import { T } from "../constants.js";
import { maskCurrencyText, usePrivacyMode } from "../privacyDisplay.js";

interface SafetySnapshotCardProps {
  safetyColor: string;
  safetyLabel: string;
  safetyIcon: ReactNode;
  headline: string;
  summary: string;
  safeToSpend: number;
  protectedNeed: number;
  runwayWeeks?: number | null;
  pendingCharges: number;
  upcomingBills30d: number;
  primaryRiskLabel: string;
  grade: string;
  score: number;
  scoreColor: string;
  isSmallPhone: boolean;
  isCompactWidth: boolean;
  privacyMode: boolean;
  visible: boolean;
}

export default function SafetySnapshotCard({
  safetyColor,
  safetyLabel,
  safetyIcon: _safetyIcon,
  headline: _headline,
  summary: _summary,
  safeToSpend,
  protectedNeed,
  runwayWeeks,
  pendingCharges,
  upcomingBills30d,
  primaryRiskLabel,
  grade,
  score,
  scoreColor: _scoreColor,
  isSmallPhone,
  isCompactWidth,
  privacyMode: privacyModeProp,
  visible,
}: SafetySnapshotCardProps) {
  const privacyMode = usePrivacyMode();
  void privacyModeProp;
  void _scoreColor;
  void _safetyIcon;
  void _headline;
  void _summary;
  if (!visible) return null;
  const knownHolds = Math.max(0, Number(pendingCharges || 0) + Number(upcomingBills30d || 0));
  const formatCurrency = (value: number) => {
    const formatted = value.toLocaleString("en-US", { style: "currency", currency: "USD" });
    return privacyMode ? maskCurrencyText(formatted) : formatted;
  };
  const displayPrimaryRisk = primaryRiskLabel;
  const displayRunway = runwayWeeks != null ? `${runwayWeeks.toFixed(1)}w` : "Set budget";

  return (
    <section
      className="cash-radar-section"
      style={{
        padding: isSmallPhone ? "16px 0" : "18px 0",
        marginBottom: 10,
        borderBottom: `1px solid ${T.border.subtle}`,
      }}
    >
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", flexWrap: "wrap", gap: 10, marginBottom: 10 }}>
        <div>
          <div style={{ fontSize: 10, fontWeight: 850, color: T.text.dim, fontFamily: T.font.mono, letterSpacing: "0.09em", textTransform: "uppercase" }}>
            Cash Radar
          </div>
        </div>
        <div
          style={{
            padding: 0,
            background: "transparent",
            border: "none",
            color: safetyColor,
            fontSize: 10,
            fontWeight: 800,
            fontFamily: T.font.mono,
            letterSpacing: "0.04em",
            flexShrink: 0,
          }}
        >
          {safetyLabel}
        </div>
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <div style={{ display: "grid", gap: 8 }}>
          <MetricTile
            label="After protection"
            value={formatCurrency(safeToSpend)}
            detail={`Protected floor ${formatCurrency(protectedNeed)}`}
            color={privacyMode ? T.text.dim : safetyColor}
            isCompactWidth={isCompactWidth}
          />
          <MetricTile
            label="Runway"
            value={displayRunway}
            color={privacyMode ? T.text.dim : safetyColor}
            isCompactWidth={isCompactWidth}
          />
          <MetricTile
            label="Known holds"
            value={formatCurrency(knownHolds)}
            detail={`Pending ${formatCurrency(pendingCharges)} · Bills ${formatCurrency(upcomingBills30d)}`}
            color={privacyMode ? T.text.dim : safetyColor}
            isCompactWidth={isCompactWidth}
          />
          <MetricTile
            label="Primary risk"
            value={displayPrimaryRisk}
            detail={`${grade} · ${score}/100`}
            color={safetyColor}
            isCompactWidth={isCompactWidth}
          />
        </div>
      </div>
    </section>
  );
}

function MetricTile({
  label,
  value,
  detail,
  color = T.text.primary,
  isCompactWidth,
}: {
  label: string;
  value: string;
  detail?: string;
  color?: string;
  isCompactWidth: boolean;
}) {
  return (
    <div
      style={{
        minWidth: 0,
        display: "flex",
        alignItems: "baseline",
        justifyContent: "space-between",
        gap: 12,
        padding: "7px 0",
        borderBottom: `1px solid ${T.border.subtle}`,
      }}
    >
      <div style={{ fontSize: 10, fontWeight: 800, color: T.text.dim, letterSpacing: "0.05em", fontFamily: T.font.mono, minWidth: 0, textTransform: "uppercase" }}>
        {label}
      </div>
      <div style={{ minWidth: 0, textAlign: "right" }}>
        <div style={{ fontSize: isCompactWidth ? 12 : 13, fontWeight: 850, color, overflowWrap: "anywhere", fontVariantNumeric: "tabular-nums", fontFamily: T.font.mono }}>
          {value}
        </div>
        {detail && (
          <div style={{ marginTop: 3, fontSize: 9, color: T.text.dim, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
            {detail}
          </div>
        )}
      </div>
    </div>
  );
}
