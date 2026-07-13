import type { ReactNode } from "react";

import { T } from "../../constants.js";

export function FlatBudgetMetricCell({
  label,
  value,
  descriptor,
  icon,
  tone,
  isNarrowPhone,
  narrowColumn = 0,
  narrowRow = 0,
}: {
  label: string;
  value: string;
  descriptor: string;
  icon: ReactNode;
  tone: string;
  isNarrowPhone: boolean;
  narrowColumn?: 0 | 1;
  narrowRow?: 0 | 1;
}) {
  return (
    <div
      data-budget-flat-metric-cell={label}
      style={{
        minWidth: 0,
        minHeight: isNarrowPhone ? 104 : undefined,
        padding: isNarrowPhone ? "12px 10px" : "14px 0",
        borderTop: isNarrowPhone
          ? narrowRow === 1
            ? `1px solid ${T.border.subtle}`
            : "none"
          : `1px solid ${tone}32`,
        borderBottom: isNarrowPhone ? "none" : `1px solid ${T.border.subtle}`,
        borderLeft: isNarrowPhone && narrowColumn === 1 ? `1px solid ${T.border.subtle}` : "none",
        display: "grid",
        gap: 7,
        alignContent: "center",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 7, color: T.text.dim, fontSize: 10, fontWeight: 900, textTransform: "uppercase", letterSpacing: 0, fontFamily: T.font.mono }}>
        <span style={{ color: tone, display: "inline-flex", alignItems: "center", justifyContent: "center" }}>{icon}</span>
        <span>{label}</span>
      </div>
      <div style={{ color: tone, fontSize: 15, fontWeight: 950, fontFamily: T.font.mono, fontVariantNumeric: "tabular-nums", fontFeatureSettings: '"tnum" 1' }}>
        {value}
      </div>
      <div style={{ color: T.text.secondary, fontSize: 12, lineHeight: 1.45 }}>
        {descriptor}
      </div>
    </div>
  );
}

export function FlatBudgetAllocationCell({
  label,
  value,
  descriptor,
  tone,
  isNarrowPhone,
  narrowColumn = 0,
  narrowRow = 0,
}: {
  label: string;
  value: string;
  descriptor: string;
  tone: string;
  isNarrowPhone: boolean;
  narrowColumn?: 0 | 1;
  narrowRow?: 0 | 1;
}) {
  return (
    <div
      data-budget-allocation-cell={label}
      style={{
        minWidth: 0,
        minHeight: isNarrowPhone ? 104 : undefined,
        padding: isNarrowPhone ? "12px 10px" : "14px 0",
        borderTop: isNarrowPhone
          ? narrowRow === 1
            ? `1px solid ${T.border.subtle}`
            : "none"
          : `1px solid ${tone}32`,
        borderBottom: isNarrowPhone ? "none" : `1px solid ${T.border.subtle}`,
        borderLeft: isNarrowPhone && narrowColumn === 1 ? `1px solid ${T.border.subtle}` : "none",
        display: "grid",
        gap: 7,
        alignContent: "center",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 7, minWidth: 0 }}>
        <span style={{ width: 7, height: 7, borderRadius: 999, background: tone, flexShrink: 0 }} />
        <span style={{ minWidth: 0, color: tone, fontSize: 10, fontWeight: 900, textTransform: "uppercase", fontFamily: T.font.mono, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {label}
        </span>
      </div>
      <div style={{ color: T.text.primary, fontSize: 15, fontWeight: 950, fontFamily: T.font.mono, fontVariantNumeric: "tabular-nums", fontFeatureSettings: '"tnum" 1' }}>
        {value}
      </div>
      <div style={{ color: T.text.secondary, fontSize: 12, fontWeight: 800, lineHeight: 1.45 }}>
        {descriptor}
      </div>
    </div>
  );
}
