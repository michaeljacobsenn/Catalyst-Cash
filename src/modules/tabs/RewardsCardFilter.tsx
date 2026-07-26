import { useMemo, type CSSProperties } from "react";

import type { Card as PortfolioCard } from "../../types/index.js";
import { getShortCardLabel } from "../cards.js";
import { T } from "../constants.js";
import { haptic } from "../haptics.js";
import { CreditCard } from "../icons";
import { rewardsHorizontalRailStyle } from "./rewardsResponsiveStyles.js";

interface RewardsCardFilterProps {
  cards: PortfolioCard[];
  selectedCardId: string;
  onChange: (cardId: string) => void;
  accent: string;
  ariaLabel: string;
}

export default function RewardsCardFilter({
  cards,
  selectedCardId,
  onChange,
  accent,
  ariaLabel,
}: RewardsCardFilterProps) {
  const options = useMemo(() => {
    const seen = new Set<string>();
    return cards.flatMap((card) => {
      const id = String(card.id || "").trim();
      if (!id || seen.has(id)) return [];
      seen.add(id);
      return [{
        id,
        label: getShortCardLabel(cards, card) || card.nickname || card.name || "Card",
      }];
    });
  }, [cards]);

  if (options.length === 0) return null;

  return (
    <div data-rewards-card-filter="true" style={{ minWidth: 0, display: "grid", gap: 5 }}>
      <div style={filterLabelStyle}>
        <CreditCard size={12} aria-hidden="true" />
        Filter by card
      </div>
      <div role="tablist" aria-label={ariaLabel} style={filterRailStyle}>
        {[{ id: "all", label: "All cards" }, ...options].map((option) => {
          const active = selectedCardId === option.id;
          return (
            <button
              key={option.id}
              type="button"
              role="tab"
              aria-selected={active}
              data-rewards-card-filter-option={option.id}
              onClick={() => {
                onChange(option.id);
                haptic.selection();
              }}
              style={filterButtonStyle(accent, active)}
            >
              {option.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

const filterLabelStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 5,
  color: T.text.dim,
  fontFamily: T.font.mono,
  fontSize: 9,
  fontWeight: 900,
  letterSpacing: "0.07em",
  textTransform: "uppercase",
};

const filterRailStyle: CSSProperties = {
  ...rewardsHorizontalRailStyle,
  display: "flex",
  alignItems: "center",
  gap: 6,
  paddingBottom: 2,
};

function filterButtonStyle(accent: string, active: boolean): CSSProperties {
  return {
    flex: "0 0 auto",
    minHeight: 30,
    maxWidth: 190,
    padding: "0 10px",
    borderRadius: 999,
    border: `1px solid ${active ? `${accent}42` : T.border.subtle}`,
    background: active ? `${accent}12` : "transparent",
    color: active ? accent : T.text.secondary,
    fontSize: 11,
    fontWeight: 900,
    cursor: "pointer",
    justifyContent: "flex-start",
    textAlign: "left",
    whiteSpace: "nowrap",
    overflow: "hidden",
    textOverflow: "ellipsis",
  };
}
