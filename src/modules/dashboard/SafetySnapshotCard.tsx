import type { ReactNode } from "react";

import { T } from "../constants.js";
import { maskCurrencyText, usePrivacyMode } from "../privacyDisplay.js";
import { SECTION_TONES, sectionOpenStyle } from "../sectionFrame.js";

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
  const displayCoverage = runwayWeeks != null ? `${runwayWeeks.toFixed(1)} weeks` : "Set budget";

  return (
    <section
      className="cash-radar-section"
      style={{
        ...sectionOpenStyle(SECTION_TONES.cash, { gap: 0, padding: isSmallPhone ? "16px 0 18px" : "18px 0 20px" }),
        padding: isSmallPhone ? "16px 0 18px" : "18px 0 20px",
        marginBottom: 12,
        borderBottom: "1px solid rgba(148,163,184,0.24)",
      }}
    >
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", flexWrap: "wrap", gap: 10, marginBottom: 10 }}>
        <div>
          <div style={{ fontSize: 10, fontWeight: 850, color: T.text.dim, fontFamily: T.font.mono, letterSpacing: "0.09em", textTransform: "uppercase" }}>
            Cash Check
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

      <div style={{ display: "flex", flexDirection: "column" }}>
        <div style={{ display: "grid" }}>
          <MetricTile
            label="Available after bills"
            value={formatCurrency(safeToSpend)}
            detail={`Kept safe for bills and floor ${formatCurrency(protectedNeed)}`}
            color={privacyMode ? T.text.dim : safetyColor}
            isCompactWidth={isCompactWidth}
          />
          <MetricTile
            label="Spending coverage"
            value={displayCoverage}
            color={privacyMode ? T.text.dim : safetyColor}
            isCompactWidth={isCompactWidth}
          />
          <MetricTile
            label="Already planned"
            value={formatCurrency(knownHolds)}
            detail={`Pending ${formatCurrency(pendingCharges)} · Bills ${formatCurrency(upcomingBills30d)}`}
            color={privacyMode ? T.text.dim : safetyColor}
            isCompactWidth={isCompactWidth}
          />
          <MetricTile
            label="Watch item"
            value={displayPrimaryRisk}
            detail={`${grade} · ${score}/100`}
            color={safetyColor}
            isCompactWidth={isCompactWidth}
            isLast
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
  isLast = false,
}: {
  label: string;
  value: string;
  detail?: string;
  color?: string;
  isCompactWidth: boolean;
  isLast?: boolean;
}) {
  return (
    <div
      style={{
        minWidth: 0,
        display: "grid",
        gridTemplateColumns: "minmax(112px, 0.85fr) minmax(0, 1.15fr)",
        alignItems: "center",
        gap: 12,
        minHeight: detail ? 62 : 54,
        padding: "10px 0",
        boxShadow: isLast ? "none" : "inset 0 -1px 0 rgba(148,163,184,0.11)",
      }}
    >
      <div style={{ fontSize: 10, fontWeight: 800, color: T.text.dim, letterSpacing: "0.05em", fontFamily: T.font.mono, minWidth: 0, lineHeight: 1.25, textTransform: "uppercase" }}>
        {label}
      </div>
      <div style={{ minWidth: 0, textAlign: "right", display: "grid", justifyItems: "end", alignContent: "center" }}>
        <div style={{ fontSize: isCompactWidth ? 12 : 13, lineHeight: 1.25, fontWeight: 850, color, overflowWrap: "anywhere", fontVariantNumeric: "tabular-nums", fontFamily: T.font.mono }}>
          {value}
        </div>
        {detail && (
          <div style={{ marginTop: 4, fontSize: 9, lineHeight: 1.25, color: T.text.dim, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", maxWidth: "100%" }}>
            {detail}
          </div>
        )}
      </div>
    </div>
  );
}
