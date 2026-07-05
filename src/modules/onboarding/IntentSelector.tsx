import type { CSSProperties, KeyboardEvent } from "react";
import type { MoneyFeeling, UserIntentId } from "../../types/index.js";
import { T } from "../constants.js";
import UiGlyph from "../UiGlyph.js";
import { INTENT_ORDER, INTENTS, MONEY_FEELING_LABELS } from "./intents.js";

interface IntentSelectorProps {
  intents: UserIntentId[];
  moneyFeeling: MoneyFeeling | null;
  onIntentsChange: (intents: UserIntentId[]) => void;
  onMoneyFeelingChange: (feeling: MoneyFeeling) => void;
  /** "Complete setup" coverage flag: show every data module without changing goals. */
  allModules?: boolean;
  onAllModulesChange?: (value: boolean) => void;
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

export function updateIntentSelection(current: UserIntentId[], intent: UserIntentId): UserIntentId[] {
  if (intent === "explore") return current[0] === "explore" ? [] : ["explore"];
  const withoutExplore = current.filter((item) => item !== "explore");
  if (withoutExplore.includes(intent)) {
    return withoutExplore.filter((item) => item !== intent);
  }
  if (withoutExplore.length >= 4) return withoutExplore;
  return [...withoutExplore, intent];
}

export function promoteIntent(current: UserIntentId[], intent: UserIntentId): UserIntentId[] {
  if (!current.includes(intent) || current[0] === intent) return current;
  return [intent, ...current.filter((item) => item !== intent)];
}

export function IntentSelector({
  intents,
  moneyFeeling,
  onIntentsChange,
  onMoneyFeelingChange,
  allModules = false,
  onAllModulesChange,
  compact = false,
  showFullSetupAction = true,
}: IntentSelectorProps) {
  const selected = new Set(intents);
  const feelingOrder: MoneyFeeling[] = ["stressed", "treading_water", "stable", "optimizing"];
  const atLimit = intents.filter((intent) => intent !== "explore").length >= 4;
  const tileMinHeight = compact ? 62 : 68;
  const tileKeyToggle = (event: KeyboardEvent, toggle: () => void) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      toggle();
    }
  };

  return (
    <div style={{ display: "grid", gap: compact ? 10 : 12 }}>
      {showFullSetupAction && onAllModulesChange ? (
        <button
          type="button"
          aria-pressed={allModules}
          onClick={() => onAllModulesChange(!allModules)}
          style={{
            ...tileBase,
            minHeight: compact ? 58 : 64,
            border: `1px solid ${allModules ? T.accent.emerald : T.border.subtle}`,
            background: allModules ? T.accent.emeraldDim : T.bg.card,
          }}
        >
          <span
            aria-hidden="true"
            style={{
              ...iconBase,
              color: allModules ? T.accent.emerald : T.text.secondary,
              background: allModules ? T.bg.card : T.bg.surface,
              border: `1px solid ${allModules ? T.accent.emerald : T.border.subtle}`,
            }}
          >
            <UiGlyph glyph="✓" size={16} color={allModules ? T.accent.emerald : T.text.secondary} />
          </span>
          <span style={{ minWidth: 0, display: "grid", gap: 3 }}>
            <span style={{ fontSize: 13, fontWeight: 850, color: T.text.primary, lineHeight: 1.2 }}>Complete setup</span>
            <span style={{ fontSize: 11, color: T.text.secondary, lineHeight: 1.35 }}>
              Adds the debts, bills, cards, safety, and wealth steps without changing your goals.
            </span>
          </span>
        </button>
      ) : null}

      <div style={{ display: "grid", gridTemplateColumns: compact ? "1fr" : "repeat(auto-fit, minmax(240px, 1fr))", gap: 8 }}>
        {INTENT_ORDER.map((intent) => {
          const definition = INTENTS[intent];
          const isSelected = selected.has(intent);
          const primary = intents[0] === intent;
          const lockedByLimit = atLimit && !isSelected && intent !== "explore";
          const toggle = () => {
            if (lockedByLimit) return;
            onIntentsChange(updateIntentSelection(intents, intent));
          };
          return (
            <div
              key={intent}
              role="checkbox"
              aria-checked={isSelected}
              aria-disabled={lockedByLimit || undefined}
              aria-label={definition.label}
              tabIndex={lockedByLimit ? -1 : 0}
              className="wiz-tap"
              onClick={toggle}
              onKeyDown={(event) => tileKeyToggle(event, toggle)}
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
                    <span
                      style={{
                        marginLeft: "auto",
                        padding: "3px 8px",
                        borderRadius: 6,
                        background: T.accent.emeraldDim,
                        color: T.accent.emerald,
                        fontSize: 9,
                        fontWeight: 800,
                        letterSpacing: "0.04em",
                        fontFamily: T.font.mono,
                      }}
                    >
                      PRIMARY
                    </span>
                  ) : null}
                  {isSelected && !primary && intent !== "explore" ? (
                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        onIntentsChange(promoteIntent(intents, intent));
                      }}
                      style={{
                        marginLeft: "auto",
                        minHeight: 26,
                        height: 26,
                        padding: "0 9px",
                        lineHeight: 1,
                        borderRadius: 6,
                        border: `1px solid ${T.border.subtle}`,
                        background: "transparent",
                        color: T.text.dim,
                        fontSize: 9,
                        fontWeight: 800,
                        letterSpacing: "0.04em",
                        fontFamily: T.font.mono,
                        cursor: "pointer",
                      }}
                    >
                      SET PRIMARY
                    </button>
                  ) : null}
                </span>
                <span style={{ fontSize: 11, color: T.text.secondary, lineHeight: 1.35 }}>{definition.sub}</span>
              </span>
            </div>
          );
        })}
      </div>

      <div style={{ display: "grid", gap: 8 }}>
        <div style={{ display: "flex", alignItems: "baseline", gap: 8, flexWrap: "wrap" }}>
          <span style={{ fontSize: 12, fontWeight: 850, color: T.text.secondary }}>How are you feeling about money right now?</span>
          <span style={{ fontSize: 10, fontWeight: 800, color: T.text.dim, textTransform: "uppercase", letterSpacing: "0.06em", fontFamily: T.font.mono }}>
            Optional
          </span>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(130px, 1fr))", gap: 8 }}>
          {feelingOrder.map((feeling) => {
            const active = moneyFeeling === feeling;
            return (
              <button
                type="button"
                key={feeling}
                aria-pressed={active}
                onClick={() => onMoneyFeelingChange(feeling)}
                style={{
                  minHeight: 38,
                  padding: "8px 10px",
                  borderRadius: 10,
                  border: `1px solid ${active ? T.accent.emerald : T.border.subtle}`,
                  background: active ? T.accent.emeraldDim : "transparent",
                  color: active ? T.accent.emerald : T.text.secondary,
                  fontSize: 11,
                  fontWeight: 800,
                  cursor: "pointer",
                  fontFamily: T.font.sans,
                  textAlign: "center",
                  whiteSpace: "nowrap",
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
