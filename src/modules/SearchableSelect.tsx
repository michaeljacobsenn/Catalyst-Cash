import type { CSSProperties } from "react";
import { useEffect, useMemo, useState } from "react";

import { T } from "./constants.js";

interface SearchableOption {
  value: string;
  label: string;
  group?: string;
}

interface SearchableSelectProps {
  options?: SearchableOption[];
  value?: string | null;
  onChange: (value: string) => void;
  placeholder?: string;
  searchPlaceholder?: string;
  style?: CSSProperties;
  maxHeight?: number;
  displayValue?: string;
  disabled?: boolean;
  allowCustom?: boolean;
  customOptionLabel?: (value: string) => string;
  forceSheet?: boolean;
  buttonStyle?: CSSProperties;
  triggerClassName?: string;
  "aria-label"?: string;
  "aria-labelledby"?: string;
  "aria-describedby"?: string;
}

interface NativeOptionGroup {
  label: string | null;
  options: SearchableOption[];
}

const CUSTOM_OPTION_VALUE = "__catalyst_native_custom__";

function groupNativeOptions(options: SearchableOption[]): NativeOptionGroup[] {
  const groups: NativeOptionGroup[] = [];
  const groupIndexes = new Map<string, number>();

  options.forEach((option) => {
    const label = String(option.group || "").trim() || null;
    const key = label || "__ungrouped__";
    const existingIndex = groupIndexes.get(key);
    if (existingIndex != null) {
      groups[existingIndex]?.options.push(option);
      return;
    }
    groupIndexes.set(key, groups.length);
    groups.push({ label, options: [option] });
  });

  return groups;
}

export default function SearchableSelect({
  options = [],
  value,
  onChange,
  placeholder = "Select",
  style = {},
  displayValue,
  disabled = false,
  allowCustom = false,
  buttonStyle,
  triggerClassName,
  "aria-label": ariaLabel,
  "aria-labelledby": ariaLabelledBy,
  "aria-describedby": ariaDescribedBy,
}: SearchableSelectProps) {
  const normalizedValue = String(value ?? "");
  const selectedOption = options.find((option) => option.value === normalizedValue);
  const externalCustomValue = allowCustom && Boolean(normalizedValue) && !selectedOption;
  const [customMode, setCustomMode] = useState(externalCustomValue);

  useEffect(() => {
    if (!allowCustom || selectedOption) {
      setCustomMode(false);
      return;
    }
    if (normalizedValue) setCustomMode(true);
  }, [allowCustom, normalizedValue, selectedOption]);

  const visibleOptions = useMemo(
    () => options.map((option) => (
      displayValue && option.value === normalizedValue
        ? { ...option, label: displayValue }
        : option
    )),
    [displayValue, normalizedValue, options]
  );
  const nativeGroups = useMemo(() => groupNativeOptions(visibleOptions), [visibleOptions]);
  const hasGroups = nativeGroups.some((group) => Boolean(group.label));
  const hasEmptyOption = options.some((option) => option.value === "");
  const showCustomInput = allowCustom && (customMode || externalCustomValue);
  const selectValue = showCustomInput
    ? CUSTOM_OPTION_VALUE
    : selectedOption
      ? normalizedValue
      : "";

  return (
    <div
      data-native-select-shell="true"
      style={{ position: "relative", width: "100%", minWidth: 0, maxWidth: "100%", display: "grid", gap: 8, ...style }}
    >
      <select
        className={["searchable-select-trigger", triggerClassName].filter(Boolean).join(" ")}
        value={selectValue}
        onChange={(event) => {
          const nextValue = event.currentTarget.value;
          if (nextValue === CUSTOM_OPTION_VALUE) {
            setCustomMode(true);
            onChange("");
            return;
          }
          setCustomMode(false);
          onChange(nextValue);
        }}
        aria-label={ariaLabel || (ariaLabelledBy ? undefined : placeholder)}
        aria-labelledby={ariaLabelledBy}
        aria-describedby={ariaDescribedBy}
        disabled={disabled}
        data-native-select="true"
        data-align="left"
        style={{
          width: "100%",
          minWidth: 0,
          maxWidth: "100%",
          minHeight: 44,
          padding: "10px 36px 10px 11px",
          borderRadius: 14,
          border: `1px solid ${T.border.default}`,
          background: `linear-gradient(180deg, ${T.bg.elevated}, ${T.bg.card})`,
          color: selectedOption || showCustomInput ? T.text.primary : T.text.muted,
          fontSize: 13,
          fontFamily: "inherit",
          fontWeight: selectedOption || showCustomInput ? 650 : 500,
          lineHeight: 1.2,
          boxSizing: "border-box",
          opacity: disabled ? 0.55 : 1,
          cursor: disabled ? "not-allowed" : "pointer",
          boxShadow: "inset 0 1px 0 rgba(255,255,255,0.04)",
          ...buttonStyle,
          appearance: "auto",
          WebkitAppearance: "menulist",
        }}
      >
        {!hasEmptyOption ? <option value="" disabled>{placeholder}</option> : null}
        {hasGroups
          ? nativeGroups.map((group, groupIndex) => (
              <optgroup key={`${group.label || "Other"}-${groupIndex}`} label={group.label || "Other"}>
                {group.options.map((option, optionIndex) => (
                  <option key={`${option.value || "empty"}-${optionIndex}`} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </optgroup>
            ))
          : visibleOptions.map((option, optionIndex) => (
              <option key={`${option.value || "empty"}-${optionIndex}`} value={option.value}>
                {option.label}
              </option>
            ))}
        {allowCustom ? <option value={CUSTOM_OPTION_VALUE}>Other…</option> : null}
      </select>

      {showCustomInput ? (
        <input
          type="text"
          value={externalCustomValue ? normalizedValue : ""}
          onChange={(event) => onChange(event.currentTarget.value)}
          aria-label={ariaLabel ? `${ariaLabel} custom value` : `${placeholder} custom value`}
          aria-describedby={ariaDescribedBy}
          placeholder="Enter custom value"
          disabled={disabled}
          data-native-select-custom-input="true"
          style={{
            width: "100%",
            minWidth: 0,
            minHeight: 44,
            padding: "10px 11px",
            borderRadius: 14,
            border: `1px solid ${T.border.default}`,
            background: T.bg.card,
            color: T.text.primary,
            fontSize: 16,
            fontFamily: "inherit",
            boxSizing: "border-box",
          }}
        />
      ) : null}
    </div>
  );
}
