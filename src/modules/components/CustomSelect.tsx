import type { ReactNode } from "react";

import { T } from "../constants.js";
import { haptic } from "../haptics.js";

interface SelectOption {
  value: string;
  label: string;
  group?: string;
}

interface SelectGroup {
  label: string;
  options: SelectOption[];
}

type SelectOptionLike = SelectOption | SelectGroup;

interface CustomSelectProps {
  value: string | null | undefined;
  onChange: (value: string) => void;
  options: SelectOptionLike[];
  placeholder?: string;
  ariaLabel?: string;
  icon?: ReactNode;
}

export default function CustomSelect({
  value,
  onChange,
  options,
  placeholder = "Select...",
  ariaLabel,
  icon,
}: CustomSelectProps) {
  const normalizedValue = String(value ?? "");
  const flatOptions = options.flatMap((entry) => ("options" in entry ? entry.options : [entry]));
  const selectedOption = flatOptions.find((option) => option.value === normalizedValue);
  const hasEmptyOption = flatOptions.some((option) => option.value === "");

  return (
    <div
      data-native-custom-select-shell="true"
      style={{ position: "relative", flex: 1, minWidth: 0 }}
    >
      {icon ? (
        <span
          aria-hidden="true"
          style={{
            position: "absolute",
            left: 12,
            top: "50%",
            transform: "translateY(-50%)",
            zIndex: 1,
            color: selectedOption ? T.accent.primary : T.text.dim,
            display: "inline-flex",
            pointerEvents: "none",
          }}
        >
          {icon}
        </span>
      ) : null}
      <select
        value={selectedOption ? normalizedValue : ""}
        onChange={(event) => {
          haptic.selection();
          onChange(event.currentTarget.value);
        }}
        aria-label={ariaLabel || placeholder}
        data-native-select="true"
        data-native-custom-select="true"
        data-align="left"
        style={{
          width: "100%",
          minWidth: 0,
          minHeight: 44,
          padding: icon ? "10px 36px 10px 38px" : "10px 36px 10px 11px",
          background: `linear-gradient(180deg, ${T.bg.elevated}, ${T.bg.card})`,
          color: selectedOption ? T.text.primary : T.text.muted,
          border: `1px solid ${T.border.default}`,
          borderRadius: 14,
          fontFamily: T.font.sans,
          fontSize: 13,
          fontWeight: selectedOption ? 650 : 500,
          lineHeight: 1.2,
          cursor: "pointer",
          boxSizing: "border-box",
          boxShadow: "inset 0 1px 0 rgba(255,255,255,0.04)",
          appearance: "auto",
          WebkitAppearance: "menulist",
        }}
      >
        {!hasEmptyOption ? <option value="" disabled>{placeholder}</option> : null}
        {options.map((entry, index) => (
          "options" in entry ? (
            <optgroup key={`${entry.label}-${index}`} label={entry.label}>
              {entry.options.map((option, optionIndex) => (
                <option key={`${option.value || "empty"}-${optionIndex}`} value={option.value}>
                  {option.label}
                </option>
              ))}
            </optgroup>
          ) : (
            <option key={`${entry.value || "empty"}-${index}`} value={entry.value}>
              {entry.label}
            </option>
          )
        ))}
      </select>
    </div>
  );
}
