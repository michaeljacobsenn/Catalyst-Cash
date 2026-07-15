import type { ReactNode } from "react";

import { T } from "../constants.js";

interface RewardsConfirmationToggleProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  ariaLabel: string;
  children: ReactNode;
  accent?: string;
}

export default function RewardsConfirmationToggle({
  checked,
  onChange,
  ariaLabel,
  children,
  accent = T.status.green,
}: RewardsConfirmationToggleProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      data-rewards-confirmation-toggle="true"
      onClick={() => onChange(!checked)}
      style={{
        width: "100%",
        minWidth: 0,
        minHeight: 44,
        display: "grid",
        gridTemplateColumns: "34px minmax(0, 1fr)",
        alignItems: "center",
        gap: 10,
        padding: "5px 0",
        border: 0,
        borderRadius: 0,
        background: "transparent",
        color: T.text.secondary,
        fontSize: 11,
        lineHeight: 1.4,
        textAlign: "left",
        boxShadow: "none",
        cursor: "pointer",
      }}
    >
      <span
        aria-hidden="true"
        data-rewards-switch-track="true"
        style={{
          width: 34,
          height: 20,
          minWidth: 34,
          minHeight: 20,
          padding: 2,
          boxSizing: "border-box",
          display: "flex",
          alignItems: "center",
          justifyContent: checked ? "flex-end" : "flex-start",
          borderRadius: 999,
          border: `1px solid ${checked ? accent : T.border.default}`,
          background: checked ? `${accent}26` : T.bg.surface,
          transition: "background 0.18s ease, border-color 0.18s ease",
        }}
      >
        <span
          style={{
            width: 14,
            height: 14,
            minWidth: 14,
            minHeight: 14,
            borderRadius: "50%",
            background: checked ? accent : T.text.dim,
            boxShadow: T.shadow.sm,
            transition: "background 0.18s ease, transform 0.18s ease",
          }}
        />
      </span>
      <span>{children}</span>
    </button>
  );
}
