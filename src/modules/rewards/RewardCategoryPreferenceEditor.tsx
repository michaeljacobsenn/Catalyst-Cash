import { useMemo,useState,type CSSProperties } from "react";
import { T } from "../constants.js";
import { getRewardCategoryPreferenceConfig } from "../rewardsCatalog.js";

export { default as IssuerBoostTierPicker } from "./IssuerBoostTierPicker.js";

type RewardCategoryField =
  | "selectedBonusCategories"
  | "activeRotatingCategories"
  | "activeHighestSpendCategories";

type RewardCategoryPreferences = Partial<Record<RewardCategoryField, string[]>>;

interface RewardCategoryPreferenceEditorProps {
  cardName: string;
  value: RewardCategoryPreferences;
  onChange: (next: RewardCategoryPreferences) => void;
  linkedByPlaid?: boolean;
  compact?: boolean;
}

const CATEGORY_LABELS: Record<string, string> = {
  dining: "Dining",
  groceries: "Groceries",
  gas: "Gas",
  travel: "Travel",
  transit: "Transit",
  online_shopping: "Online",
  streaming: "Streaming",
  wholesale_clubs: "Wholesale",
  drugstores: "Pharmacy",
  home_improvement: "Home",
  utilities: "Utilities",
  shipping: "Shipping",
  office_supply: "Office",
};

function labelForCategory(category: string) {
  return CATEGORY_LABELS[category] || category.replace(/_/g, " ").replace(/\b\w/g, (char) => char.toUpperCase());
}

function normalizeList(value: unknown) {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string" && entry.length > 0) : [];
}

export default function RewardCategoryPreferenceEditor({
  cardName,
  value,
  onChange,
  linkedByPlaid = false,
  compact = false,
}: RewardCategoryPreferenceEditorProps) {
  const config = useMemo(() => getRewardCategoryPreferenceConfig(cardName), [cardName]);
  const [manualRotatingGroups, setManualRotatingGroups] = useState<Set<string>>(() => new Set());
  if (!config) return null;

  const updateGroup = (key: RewardCategoryField, category: string, maxSelections: number | null | undefined) => {
    const current = normalizeList(value[key]);
    const selected = current.includes(category);
    let nextValues = selected
      ? current.filter((entry) => entry !== category)
      : [...current, category];
    if (!selected && maxSelections && nextValues.length > maxSelections) {
      nextValues = [...current.slice(Math.max(0, current.length - maxSelections + 1)), category];
    }
    onChange({ ...value, [key]: nextValues });
  };

  const shellStyle: CSSProperties = {
    borderRadius: compact ? T.radius.md : T.radius.lg,
    border: `1px solid ${T.border.subtle}`,
    background: T.bg.elevated,
    overflow: "hidden",
  };

  const groupStyle: CSSProperties = {
    padding: compact ? 10 : 14,
    borderBottom: `1px solid ${T.border.subtle}`,
  };

  return (
    <div style={shellStyle}>
      <div style={{ padding: compact ? "9px 10px" : "11px 14px", borderBottom: `1px solid ${T.border.subtle}`, background: `${T.accent.primary}0D` }}>
        <div style={{ fontSize: 11, fontWeight: 850, color: T.text.primary, letterSpacing: "0.04em", textTransform: "uppercase" }}>
          Reward categories
        </div>
        <div style={{ marginTop: 4, fontSize: 10.5, lineHeight: 1.45, color: T.text.secondary }}>
          {linkedByPlaid
            ? "Plaid links the account, but these issuer reward choices still need your input."
            : "Set these once so Best Card uses only the categories you actually selected or activated."}
        </div>
      </div>
      {config.groups.map((group, index) => {
        const selected = new Set(normalizeList(value[group.key as RewardCategoryField]));
        const requiresManualEntry = Boolean(group.requiresManualEntry);
        const manualEntryEnabled = manualRotatingGroups.has(group.key);
        const visibleCategories =
          requiresManualEntry && !manualEntryEnabled
            ? []
            : requiresManualEntry && Array.isArray(group.fallbackCategories)
              ? group.fallbackCategories
              : group.categories;
        return (
          <div key={group.key} style={{ ...groupStyle, borderBottom: index === config.groups.length - 1 ? "none" : groupStyle.borderBottom }}>
            <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 8 }}>
              <div style={{ fontSize: 12, fontWeight: 800, color: T.text.primary }}>{group.title}</div>
              {group.maxSelections ? (
                <div style={{ fontSize: 9, color: T.text.muted, fontFamily: T.font.mono }}>
                  {selected.size}/{group.maxSelections}
                </div>
              ) : null}
            </div>
            <div style={{ marginTop: 3, fontSize: 10, lineHeight: 1.4, color: T.text.muted }}>
              {group.description}
            </div>
            {requiresManualEntry && !manualEntryEnabled ? (
              <button
                type="button"
                onClick={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  setManualRotatingGroups((prev) => new Set(prev).add(group.key));
                }}
                style={{
                  minHeight: 32,
                  marginTop: 10,
                  padding: "0 11px",
                  borderRadius: T.radius.sm,
                  border: `1px solid ${T.status.amber}40`,
                  background: `${T.status.amber}14`,
                  color: T.status.amber,
                  fontSize: 10.5,
                  fontWeight: 850,
                  cursor: "pointer",
                }}
              >
                Enter manually
              </button>
            ) : null}
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 10 }}>
              {visibleCategories.map((category: string) => {
                const active = selected.has(category);
                return (
                  <button
                    key={`${group.key}-${category}`}
                    type="button"
                    onClick={(event) => {
                      event.preventDefault();
                      event.stopPropagation();
                      updateGroup(group.key as RewardCategoryField, category, group.maxSelections);
                    }}
                    style={{
                      minHeight: 28,
                      minWidth: 0,
                      padding: "0 9px",
                      borderRadius: 999,
                      border: `1px solid ${active ? `${T.accent.primary}66` : T.border.subtle}`,
                      background: active ? `${T.accent.primary}1A` : T.bg.card,
                      color: active ? T.accent.primary : T.text.secondary,
                      fontSize: 10,
                      fontWeight: 800,
                      cursor: "pointer",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {labelForCategory(category)}
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}
