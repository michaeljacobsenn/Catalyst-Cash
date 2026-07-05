import type { CSSProperties } from "react";
import type { MoneyFeeling, UserIntentId } from "../../types/index.js";
import { T } from "../constants.js";
import UiGlyph from "../UiGlyph.js";
import { FULL_SETUP_INTENTS } from "./fullSetup.js";
import { INTENT_ORDER, INTENTS, MONEY_FEELING_LABELS } from "./intents.js";

interface IntentSelectorProps {
  intents: UserIntentId[];
  moneyFeeling: MoneyFeeling | null;
  onIntentsChange: (intents: UserIntentId[]) => void;
  onMoneyFeelingChange: (feeling: MoneyFeeling) => void;
  compact?: boolean;
  showFullSetupAction?: boolean;
}

const tileBase: CSSProperties = {
  width: "100%",
  minHeight: 68,
  padding: "10px 12px",
  borderRadius: 10,
  background: "transparent",
  textAlign: "left",
  display: "grid",
  gridTemplateColumns: "34px minmax(0, 1fr)",
  alignItems: "center",
  justifyContent: "stretch",
  gap: 12,
  cursor: "pointer",
  fontFamily: T.font.sans,
  boxSizing: "border-box",
  transition: "border-color 0.18s ease, background 0.18s ease, opacity 0.18s ease, color 0.18s ease",
};

const iconBase: CSSProperties = {
  width: 34,
  height: 34,
  borderRadius: 10,
  display: "grid",
  placeItems: "center",
  flexShrink: 0,
};

function sameIntentSet(left: UserIntentId[], right: UserIntentId[]) {
  if (left.length !== right.length) return false;
  const rightSet = new Set(right);
  return left.every((intent) => rightSet.has(intent));
}

export function updateIntentSelection(current: UserIntentId[], intent: UserIntentId): UserIntentId[] {
  if (intent === "explore") return current[0] === "explore" ? [] : ["explore"];
  const withoutExplore = current.filter((item) => item !== "explore");
  if (withoutExplore.includes(intent)) {
    if (withoutExplore[0] === intent) return withoutExplore.filter((item) => item !== intent);
    return [intent, ...withoutExplore.filter((item) => item !== intent)];
  }
  if (withoutExplore.length >= 4) return withoutExplore;
  return [...withoutExplore, intent];
}

export function IntentSelector({
  intents,
  moneyFeeling,
  onIntentsChange,
  onMoneyFeelingChange,
  compact = false,
  showFullSetupAction = true,
}: IntentSelectorProps) {
  const selected = new Set(intents);
  const feelingOrder: MoneyFeeling[] = ["stressed", "treading_water", "stable", "optimizing"];
  const atLimit = intents.filter((intent) => intent !== "explore").length >= 4;
  const fullSetupSelected = sameIntentSet(intents.filter((intent) => intent !== "explore"), FULL_SETUP_INTENTS);
  const tileMinHeight = compact ? 62 : 68;

  return (
    <div style={{ display: "grid", gap: compact ? 10 : 12 }}>
      {showFullSetupAction ? (
        <button
          type="button"
          aria-pressed={fullSetupSelected}
          onClick={() => onIntentsChange(FULL_SETUP_INTENTS)}
          style={{
            ...tileBase,
            minHeight: compact ? 58 : 64,
            border: `1px solid ${fullSetupSelected ? T.accent.emerald : T.border.subtle}`,
            background: fullSetupSelected ? T.accent.emeraldDim : T.bg.card,
          }}
        >
          <span
            aria-hidden="true"
            style={{
              ...iconBase,
              color: fullSetupSelected ? T.accent.emerald : T.text.secondary,
              background: fullSetupSelected ? T.bg.card : T.bg.surface,
              border: `1px solid ${fullSetupSelected ? T.accent.emerald : T.border.subtle}`,
            }}
          >
            <UiGlyph glyph="✓" size={16} color={fullSetupSelected ? T.accent.emerald : T.text.secondary} />
          </span>
          <span style={{ minWidth: 0, display: "grid", gap: 3 }}>
            <span style={{ fontSize: 13, fontWeight: 850, color: T.text.primary, lineHeight: 1.2 }}>Complete setup</span>
            <span style={{ fontSize: 11, color: T.text.secondary, lineHeight: 1.35 }}>Covers debts, bills, cards, safety, and wealth in one path.</span>
          </span>
        </button>
      ) : null}

      <div style={{ display: "grid", gridTemplateColumns: compact ? "1fr" : "repeat(auto-fit, minmax(240px, 1fr))", gap: 8 }}>
        {INTENT_ORDER.map((intent) => {
          const definition = INTENTS[intent];
          const isSelected = selected.has(intent);
          const primary = intents[0] === intent;
          const lockedByLimit = atLimit && !isSelected && intent !== "explore";
          return (
            <button
              type="button"
              key={intent}
              aria-pressed={isSelected}
              disabled={lockedByLimit}
              onClick={() => onIntentsChange(updateIntentSelection(intents, intent))}
              style={{
                ...tileBase,
                border: `1px solid ${isSelected ? T.accent.primary : T.border.subtle}`,
                background: isSelected ? T.accent.primaryDim : "transparent",
                minHeight: tileMinHeight,
                opacity: lockedByLimit ? 0.48 : 1,
                cursor: lockedByLimit ? "not-allowed" : "pointer",
              }}
            >
              <span
                aria-hidden="true"
                style={{
                  ...iconBase,
                  color: isSelected ? T.accent.primary : T.text.secondary,
                  background: isSelected ? T.bg.card : T.bg.surface,
                  border: `1px solid ${isSelected ? T.accent.primary : T.border.subtle}`,
                }}
              >
                <UiGlyph glyph={definition.glyph} size={16} color={isSelected ? T.accent.primary : T.text.secondary} />
              </span>
              <span style={{ minWidth: 0, display: "grid", gap: 3 }}>
                <span style={{ display: "flex", alignItems: "center", gap: 7, flexWrap: "wrap" }}>
                  <span style={{ fontSize: 13, fontWeight: 850, color: T.text.primary, lineHeight: 1.2 }}>{definition.label}</span>
                  {primary ? (
                    <span style={{ padding: "2px 7px", borderRadius: 999, background: T.accent.emeraldDim, color: T.accent.emerald, fontSize: 9, fontWeight: 900, fontFamily: T.font.mono }}>
                      PRIMARY
                    </span>
                  ) : null}
                </span>
                <span style={{ fontSize: 11, color: T.text.secondary, lineHeight: 1.35 }}>{definition.sub}</span>
              </span>
            </button>
          );
        })}
      </div>

      <div style={{ display: "grid", gap: 7 }}>
        <div style={{ fontSize: 11, fontWeight: 850, color: T.text.dim, textTransform: "uppercase", letterSpacing: "0.06em", fontFamily: T.font.mono }}>
          Money tone optional
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 7 }}>
          {feelingOrder.map((feeling) => {
            const active = moneyFeeling === feeling;
            return (
              <button
                type="button"
                key={feeling}
                aria-pressed={active}
                onClick={() => onMoneyFeelingChange(feeling)}
                style={{
                  minHeight: 34,
                  padding: "7px 10px",
                  borderRadius: 999,
                  border: `1px solid ${active ? T.accent.emerald : T.border.subtle}`,
                  background: active ? T.accent.emeraldDim : "transparent",
                  color: active ? T.accent.emerald : T.text.secondary,
                  fontSize: 11,
                  fontWeight: 800,
                  cursor: "pointer",
                  fontFamily: T.font.sans,
                }}
              >
                {MONEY_FEELING_LABELS[feeling]}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
