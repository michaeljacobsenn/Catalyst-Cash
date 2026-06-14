import { ChevronDown } from "../../icons";
import { T } from "../../constants.js";
import { maskCurrencyText, usePrivacyMode } from "../../privacyDisplay.js";
import { SECTION_TONES, sectionOpenStyle } from "../../sectionFrame.js";
import { getCategoryLabel } from "./helpers";
import type { CategoryBreakdownItem } from "./types";

function formatCurrency(value: number, privacyMode: boolean) {
  const formatted = value.toLocaleString("en-US", { style: "currency", currency: "USD" });
  return privacyMode ? maskCurrencyText(formatted) : formatted;
}

interface CategoryBreakdownSheetProps {
  breakdown: CategoryBreakdownItem[];
  expanded: boolean;
  onToggle: () => void;
}

export function CategoryBreakdownSheet({ breakdown, expanded, onToggle }: CategoryBreakdownSheetProps) {
  const privacyMode = usePrivacyMode();

  return (
    <div style={{ borderTop: sectionOpenStyle(SECTION_TONES.neutral).borderTop, borderBottom: `1px solid ${T.border.subtle}`, background: T.bg.base }}>
      <button type="button" onClick={onToggle} style={{ width: "100%", display: "flex", alignItems: "center", justifyContent: "space-between", minHeight: 44, padding: "10px 16px", background: "none", border: "none", cursor: "pointer", color: T.text.dim, fontSize: 11, fontWeight: 700, letterSpacing: "0.04em", fontFamily: T.font.mono }}>
        <span>SPENDING BREAKDOWN</span>
        <ChevronDown size={14} style={{ transform: expanded ? "rotate(180deg)" : "rotate(0deg)", transition: "transform 0.2s ease" }} />
      </button>
      {expanded && (
        <div style={{ padding: "0 16px 12px", display: "flex", flexDirection: "column", gap: 8, animation: "txnSlideDown 0.2s ease-out" }}>
          {breakdown.map(({ category, amount, pct, meta }) => (
            <div key={category} style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <div style={{ width: 28, height: 28, borderRadius: 8, background: meta.bg, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                {meta.icon && <meta.icon size={14} color={meta.color} strokeWidth={2} />}
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 3 }}>
                  <span style={{ fontSize: 11, fontWeight: 700, color: T.text.primary, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                    {getCategoryLabel(category)}
                  </span>
                  <span style={{ fontSize: 11, fontWeight: 700, color: T.text.dim, fontVariantNumeric: "tabular-nums", flexShrink: 0, marginLeft: 8 }}>
                    {formatCurrency(amount, privacyMode)}
                    <span style={{ opacity: 0.5, marginLeft: 4 }}>{pct.toFixed(0)}%</span>
                  </span>
                </div>
                <div style={{ height: 4, borderRadius: 2, background: T.bg.surface, overflow: "hidden" }}>
                  <div style={{ width: `${pct}%`, height: "100%", borderRadius: 2, background: meta.color, transition: "width 0.5s ease-out" }} />
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
