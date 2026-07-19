import { useState, type CSSProperties, type KeyboardEvent } from "react";
import type { MoneyFeeling, UserIntentId } from "../../types/index.js";
import { T } from "../constants.js";
import UiGlyph from "../UiGlyph.js";
import { INTENT_ORDER, INTENTS, MONEY_FEELING_LABELS } from "./intents.js";

interface IntentSelectorProps {
  intents: UserIntentId[];
  moneyFeeling: MoneyFeeling | null;
  onIntentsChange: (intents: UserIntentId[]) => void;
  onMoneyFeelingChange: (feeling: MoneyFeeling) => void;
  /** "Complete Setup" coverage flag: show every data module without changing goals. */
  allModules?: boolean;
  onAllModulesChange?: (value: boolean) => void;
  compact?: boolean;
  showFullSetupAction?: boolean;
}

const tileBase: CSSProperties = {
  width: "100%",
  minHeight: 68,
  paddingTop: 10,
  paddingRight: 12,
  paddingBottom: 10,
  paddingLeft: 12,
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
  const tileMinHeight = compact ? 62 : 68;
  const [showFeelingOptions, setShowFeelingOptions] = useState(Boolean(moneyFeeling));
  const tileKeyToggle = (event: KeyboardEvent, toggle: () => void) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      toggle();
    }
  };

  return (
    <div style={{ display: "grid", gap: compact ? 10 : 12 }}>
      {/* The chip is visually compact; the ::after overlay restores a 44px+ touch target. */}
      <style>{`.intent-set-primary::after { content: ""; position: absolute; inset: -12px -10px; }`}</style>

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
            <span style={{ fontSize: 13, fontWeight: 850, color: T.text.primary, lineHeight: 1.2 }}>Include All Setup Sections</span>
            <span style={{ fontSize: 11, color: T.text.secondary, lineHeight: 1.35 }}>
              Adds every optional setup section without changing your goals.
            </span>
          </span>
        </button>
      ) : null}

      <div style={{ fontSize: 11, color: T.text.secondary, lineHeight: 1.4 }}>
        Select every goal that matters. Your first selection is primary, and you can change it anytime.
      </div>

      <div style={{ display: "grid", gridTemplateColumns: compact ? "1fr" : "repeat(auto-fit, minmax(240px, 1fr))", gap: 8 }}>
        {INTENT_ORDER.map((intent) => {
          const definition = INTENTS[intent];
          const isSelected = selected.has(intent);
          const primary = intents[0] === intent;
          const showSetPrimary = isSelected && !primary && intent !== "explore";
          const toggle = () => {
            onIntentsChange(updateIntentSelection(intents, intent));
          };
          return (
            <div key={intent} style={{ position: "relative" }}>
              <div
                role="checkbox"
                aria-checked={isSelected}
                aria-label={definition.label}
                tabIndex={0}
                className="wiz-tap"
                onClick={toggle}
                onKeyDown={(event) => tileKeyToggle(event, toggle)}
                style={{
                  ...tileBase,
                  border: `1px solid ${isSelected ? T.accent.primary : T.border.subtle}`,
                  background: isSelected ? T.accent.primaryDim : "transparent",
                  minHeight: tileMinHeight,
                  cursor: "pointer",
                  ...(showSetPrimary ? { paddingRight: 104 } : {}),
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
                </span>
                <span style={{ fontSize: 11, color: T.text.secondary, lineHeight: 1.35 }}>{definition.sub}</span>
              </span>
              </div>
              {showSetPrimary ? (
                <button
                  type="button"
                  className="wiz-tap intent-set-primary"
                  aria-label={`Set ${definition.label} as primary goal`}
                  onClick={() => onIntentsChange(promoteIntent(intents, intent))}
                  style={{
                    position: "absolute",
                    top: 10,
                    right: 12,
                    minHeight: 0,
                    minWidth: 0,
                    padding: "4px 9px",
                    lineHeight: 1.2,
                    borderRadius: 6,
                    border: `1px solid ${T.border.subtle}`,
                    background: T.bg.card,
                    color: T.text.secondary,
                    fontSize: 9,
                    fontWeight: 800,
                    letterSpacing: "0.04em",
                    fontFamily: T.font.mono,
                    cursor: "pointer",
                  }}
                >
                  Set Primary
                </button>
              ) : null}
            </div>
          );
        })}
      </div>

      <div
        data-personalize-guidance={showFeelingOptions ? "expanded" : "collapsed"}
        style={{
          display: "grid",
          gap: 10,
          marginTop: 4,
          paddingTop: 16,
          borderTop: `1px solid ${T.border.subtle}`,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
          <span style={{ color: T.accent.primary, fontFamily: T.font.mono, fontSize: 9.5, fontWeight: 850, letterSpacing: "0.08em", textTransform: "uppercase" }}>
            Optional Personalization
          </span>
          <span style={{ color: T.text.dim, fontSize: 10.5, fontWeight: 700 }}>Shapes Tone and Pace</span>
        </div>

        {showFeelingOptions ? (
          <div style={{ display: "grid", gap: 8 }}>
            <div style={{ color: T.text.primary, fontSize: 12.5, fontWeight: 850 }}>How Are You Feeling About Money Right Now?</div>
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
                      minHeight: 44,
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
            <div style={{ color: T.text.dim, fontSize: 10.5, lineHeight: 1.4 }}>This changes how guidance is framed, not your financial calculations.</div>
          </div>
        ) : (
          <button
            type="button"
            aria-expanded="false"
            onClick={() => setShowFeelingOptions(true)}
            style={{
              ...tileBase,
              minHeight: compact ? 64 : 70,
              gridTemplateColumns: "34px minmax(0, 1fr) auto",
              border: `1px solid ${T.accent.primary}55`,
              background: `linear-gradient(135deg, ${T.accent.primaryDim}, ${T.accent.emeraldDim})`,
              boxShadow: `0 8px 24px ${T.accent.primary}0C`,
            }}
          >
            <span aria-hidden="true" style={{ ...iconBase, color: T.accent.primary, background: T.bg.card, border: `1px solid ${T.accent.primary}44` }}>
              <UiGlyph glyph="✨" size={16} color={T.accent.primary} />
            </span>
            <span style={{ minWidth: 0, display: "grid", gap: 3 }}>
              <span style={{ fontSize: 13, fontWeight: 850, color: T.text.primary, lineHeight: 1.2 }}>Personalize Guidance</span>
              <span style={{ fontSize: 11, color: T.text.secondary, lineHeight: 1.35 }}>Share how money feels so your first audit uses a tone and pace that fits.</span>
            </span>
            <span aria-hidden="true" style={{ color: T.accent.primary, fontSize: 20, fontWeight: 700, lineHeight: 1 }}>›</span>
          </button>
        )}
      </div>
    </div>
  );
}
