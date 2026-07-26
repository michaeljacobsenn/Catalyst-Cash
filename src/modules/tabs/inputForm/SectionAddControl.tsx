import { T } from "../../constants.js";
import { haptic } from "../../haptics.js";
import { Plus } from "../../icons";
import { vaultColorAlpha } from "../../portfolio/vaultHeaderStyles.js";

export interface SectionAddOption {
  id: string;
  label: string;
  detail?: string;
}

interface SectionAddControlProps {
  accent: string;
  buttonAriaLabel: string;
  options: SectionAddOption[];
  pickerLabel: string;
  placeholder: string;
  onSelect: (id: string) => void;
  iconOnly?: boolean;
  controlHeight?: number;
  controlWidth?: number;
}

export function SectionAddControl({
  accent,
  buttonAriaLabel,
  options,
  pickerLabel,
  placeholder,
  onSelect,
  iconOnly = false,
  controlHeight = 30,
  controlWidth,
}: SectionAddControlProps) {
  if (!options.length) return null;
  const resolvedControlHeight = Math.max(44, controlHeight);

  if (options.length === 1) {
    return (
      <button
        type="button"
        aria-label={buttonAriaLabel}
        className="hover-btn"
        onClick={() => onSelect(options[0]?.id || "")}
        style={addControlStyle(accent, iconOnly, resolvedControlHeight, controlWidth)}
      >
        <Plus size={13} strokeWidth={2.8} />
        {iconOnly ? null : "Add"}
      </button>
    );
  }

  if (iconOnly) {
    return (
      <div style={{ position: "relative", flexShrink: 0, width: controlWidth ?? resolvedControlHeight, height: resolvedControlHeight }}>
        <span
          aria-hidden="true"
          style={{
            ...addControlStyle(accent, true, resolvedControlHeight, controlWidth),
            position: "absolute",
            inset: 0,
            pointerEvents: "none",
          }}
        >
          <Plus size={13} strokeWidth={2.8} />
        </span>
        <select
          value=""
          onChange={(event) => {
            const nextValue = event.currentTarget.value;
            if (!nextValue) return;
            haptic.selection();
            onSelect(nextValue);
          }}
          aria-label={buttonAriaLabel}
          title={pickerLabel}
          data-native-select="true"
          data-native-section-add-select="true"
          style={{
            position: "absolute",
            inset: 0,
            width: "100%",
            height: "100%",
            opacity: 0,
            cursor: "pointer",
            fontSize: 16,
            appearance: "auto",
            WebkitAppearance: "menulist",
          }}
        >
          <option value="" disabled>{placeholder}</option>
          {options.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
        </select>
      </div>
    );
  }

  return (
    <div style={{ position: "relative", flexShrink: 0, minWidth: 0 }}>
      <Plus
        size={13}
        strokeWidth={2.8}
        aria-hidden="true"
        style={{
          position: "absolute",
          left: 10,
          top: "50%",
          transform: "translateY(-50%)",
          zIndex: 1,
          color: accent,
          pointerEvents: "none",
        }}
      />
      <select
        value=""
        onChange={(event) => {
          const nextValue = event.currentTarget.value;
          if (!nextValue) return;
          haptic.selection();
          onSelect(nextValue);
        }}
        aria-label={buttonAriaLabel}
        title={pickerLabel}
        data-native-select="true"
        data-native-section-add-select="true"
        data-align="left"
        style={{
          height: resolvedControlHeight,
          minHeight: resolvedControlHeight,
          minWidth: controlWidth,
          maxWidth: controlWidth,
          padding: "0 24px 0 29px",
          borderRadius: 0,
          border: "none",
          borderLeft: `1px solid ${vaultColorAlpha(accent, "34")}`,
          background: "transparent",
          color: accent,
          fontSize: 11,
          fontWeight: 850,
          fontFamily: T.font.sans,
          letterSpacing: 0,
          boxShadow: "none",
          cursor: "pointer",
          boxSizing: "border-box",
          appearance: "auto",
          WebkitAppearance: "menulist",
        }}
      >
        <option value="" disabled>Add</option>
        {options.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
      </select>
    </div>
  );
}

function addControlStyle(
  accent: string,
  iconOnly: boolean,
  controlHeight: number,
  controlWidth?: number
) {
  return {
    display: "flex",
    alignItems: "center",
    gap: iconOnly ? 0 : 5,
    minWidth: iconOnly ? (controlWidth ?? controlHeight) : undefined,
    height: controlHeight,
    minHeight: controlHeight,
    width: iconOnly ? (controlWidth ?? controlHeight) : undefined,
    padding: iconOnly ? 0 : "0 0 0 10px",
    borderRadius: 0,
    border: "none",
    borderLeft: iconOnly ? "none" : `1px solid ${vaultColorAlpha(accent, "34")}`,
    background: "transparent",
    color: accent,
    fontSize: 11,
    fontWeight: 850,
    fontFamily: T.font.sans,
    letterSpacing: 0,
    justifyContent: "center",
    whiteSpace: "nowrap",
    boxShadow: "none",
    cursor: "pointer",
    flexShrink: 0,
  } as const;
}
