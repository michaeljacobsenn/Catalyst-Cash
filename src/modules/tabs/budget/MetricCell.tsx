import type { ReactNode } from "react";

import { T } from "../../constants.js";

export function FlatBudgetMetricCell({
  label,
  value,
  descriptor,
  icon,
  tone,
  isNarrowPhone,
}: {
  label: string;
  value: string;
  descriptor: string;
  icon: ReactNode;
  tone: string;
  isNarrowPhone: boolean;
}) {
  return (
    <div
      data-budget-flat-metric-cell={label}
      style={{
        minWidth: 0,
        padding: isNarrowPhone ? "12px 0" : "14px 0",
        borderTop: `1px solid ${tone}32`,
        borderBottom: `1px solid ${T.border.subtle}`,
        display: "grid",
        gap: 7,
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

