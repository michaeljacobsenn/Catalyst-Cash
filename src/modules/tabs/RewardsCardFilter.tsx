import { useMemo, type CSSProperties } from "react";

import type { Card as PortfolioCard } from "../../types/index.js";
import { buildCardSelectionGroups, getShortCardLabel } from "../cards.js";
import { T } from "../constants.js";
import { haptic } from "../haptics.js";
import { CreditCard } from "../icons";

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
  const groups = useMemo(() => {
    const seen = new Set<string>();
    const uniqueCards = cards.filter((card) => {
      const id = String(card.id || "").trim();
      if (!id || seen.has(id)) return false;
      seen.add(id);
      return true;
    });
    return buildCardSelectionGroups(uniqueCards, getShortCardLabel) as Array<{
      label: string;
      cards: PortfolioCard[];
    }>;
  }, [cards]);

  const hasCards = groups.some((group) => group.cards.length > 0);
  if (!hasCards) return null;

  const selectedValue = groups.some((group) =>
    group.cards.some((card) => String(card.id) === selectedCardId)
  ) ? selectedCardId : "all";

  return (
    <div data-rewards-card-filter="true" style={{ minWidth: 0, display: "grid", gap: 5 }}>
      <div style={filterLabelStyle}>
        <CreditCard size={12} aria-hidden="true" />
        Filter by card
      </div>
      {/* A real select lets WKWebView present the native iOS popup. */}
      <select
        value={selectedValue}
        onChange={(event) => {
          onChange(event.currentTarget.value || "all");
          haptic.selection();
        }}
        aria-label={ariaLabel}
        data-rewards-card-filter-select="true"
        data-align="left"
        style={filterSelectStyle(accent, selectedValue !== "all")}
      >
        <option value="all">All Cards</option>
        {groups.map((group) => (
          <optgroup key={group.label} label={group.label}>
            {group.cards.map((card) => (
              <option key={String(card.id)} value={String(card.id)}>
                {getShortCardLabel(cards, card) || card.nickname || card.name || "Card"}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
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

function filterSelectStyle(accent: string, filtered: boolean): CSSProperties {
  return {
    maxWidth: 420,
    minHeight: 44,
    padding: "10px 36px 10px 12px",
    borderRadius: 14,
    border: `1px solid ${filtered ? `${accent}55` : T.border.default}`,
    background: filtered
      ? `linear-gradient(180deg, ${accent}14, ${T.bg.card})`
      : `linear-gradient(180deg, ${T.bg.elevated}, ${T.bg.card})`,
    color: T.text.primary,
    fontSize: 12,
    fontWeight: 850,
    lineHeight: 1.2,
    appearance: "auto",
    WebkitAppearance: "menulist",
    boxShadow: "inset 0 1px 0 rgba(255,255,255,0.04)",
  };
}
