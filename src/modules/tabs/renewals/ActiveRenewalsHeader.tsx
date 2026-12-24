import { T } from "../../constants.js";
import { getNextRenewalSortMode, getRenewalSortLabel } from "./display";
import type { SortMode } from "./model";

interface ActiveRenewalsHeaderProps {
  sortBy: SortMode;
  onSortChange: (next: SortMode) => void;
}

export default function ActiveRenewalsHeader({ sortBy, onSortChange }: ActiveRenewalsHeaderProps) {
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: T.spacing.md,
        marginBottom: T.spacing.xs,
        flexWrap: "wrap",
      }}
    >
      <div style={{ color: T.text.primary, fontSize: T.type.base.fontSize, fontWeight: 900 }}>
        Active Renewals
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: T.spacing.sm, flexWrap: "wrap" }}>
        <button
          type="button"
          onClick={() => onSortChange(getNextRenewalSortMode(sortBy))}
          aria-label={`Sort order: ${getRenewalSortLabel(sortBy)}`}
          title="Change renewal sort order"
          style={{
            height: 30,
            minHeight: 30,
            minWidth: 96,
            padding: "0 12px",
            borderRadius: 12,
            border: `1px solid ${T.accent.primary}40`,
            background: T.bg.elevated,
            color: T.text.primary,
            fontSize: 11.5,
            fontWeight: 850,
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            lineHeight: 1,
            boxShadow: "none",
            cursor: "pointer",
            whiteSpace: "nowrap",
          }}
        >
          {getRenewalSortLabel(sortBy)}
        </button>
      </div>
    </div>
  );
}
