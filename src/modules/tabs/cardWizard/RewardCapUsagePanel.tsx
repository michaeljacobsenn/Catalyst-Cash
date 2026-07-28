import type { ChangeEvent } from "react";

import { T } from "../../constants.js";
import { Info } from "../../icons";
import { InlineTooltip } from "../../ui.js";
import { formatCapPeriodLong } from "./capPresentation.js";

export function RewardCapUsagePanel({
  cap,
  capPeriod,
  cardName,
  isCappedOut,
  manualValue,
  onChange,
  trackedUsed,
}: {
  cap: number | null;
  capPeriod: string | null | undefined;
  cardName: string;
  isCappedOut: boolean;
  manualValue: number | string | null | undefined;
  onChange: (event: ChangeEvent<HTMLInputElement>) => void;
  trackedUsed: number;
}) {
  if (cap == null || isCappedOut) return null;

  const inputValue =
    manualValue === "" || manualValue == null
      ? trackedUsed || ""
      : manualValue;

  return (
    <div
      className="fade-in"
      data-reward-cap-usage="true"
      style={{
        padding: "11px 0",
        borderRadius: 0,
        background: "transparent",
        borderTop: `1px solid ${T.status.blue}28`,
        borderBottom: `1px solid ${T.status.blue}28`,
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 10,
        flexWrap: "wrap",
        animationDelay: "0.4s",
      }}
    >
      <div style={{ display: "flex", alignItems: "flex-start", gap: 9, minWidth: 0, flex: "1 1 180px" }}>
        <Info size={16} color={T.status.blue} style={{ marginTop: 2, flexShrink: 0 }} />
        <p style={{ margin: 0, fontSize: 12, fontWeight: 600, color: T.status.blue }}>
          Spending Cap: High multiplier limited to{" "}
          <InlineTooltip term="Spending Cap">${cap.toLocaleString()}</InlineTooltip>{" "}
          per {formatCapPeriodLong(capPeriod)}.
        </p>
      </div>
      <div style={{ minHeight: 30, display: "flex", alignItems: "center", gap: 6, padding: "3px 8px", borderRadius: 999, border: `1px solid ${T.status.blue}2E`, background: T.bg.surface }}>
        <span style={{ fontSize: 10, color: T.text.dim, fontWeight: 850, textTransform: "uppercase", letterSpacing: "0.04em" }}>Used</span>
        <span style={{ fontSize: 11, color: T.status.blue, fontWeight: 850 }}>$</span>
        <input
          aria-label={`Tracked cap usage for ${cardName}`}
          type="text"
          inputMode="decimal"
          pattern="[0-9]*[.]?[0-9]*"
          placeholder="0"
          value={inputValue}
          onChange={onChange}
          style={{
            background: "transparent",
            border: "none",
            borderBottom: `1px solid ${T.status.blue}30`,
            borderRadius: 0,
            padding: 0,
            width: 58,
            minHeight: 22,
            fontSize: 12,
            color: T.text.primary,
            fontWeight: 850,
            boxShadow: "none",
          }}
        />
        <span style={{ fontSize: 10.5, color: T.text.dim, fontWeight: 750 }}>/ ${cap.toLocaleString()}</span>
      </div>
    </div>
  );
}
