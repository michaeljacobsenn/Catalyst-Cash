import { T } from "../../constants.js";
import { X } from "../../icons";
import { formatRewardCategoryLabel } from "./format.js";
import type { MerchantOption } from "./persistence.js";

interface RecentMerchantChipsProps {
  merchants: MerchantOption[];
  onSelect: (merchant: MerchantOption) => void;
  onRemove: (merchant: MerchantOption) => void;
  onClear: () => void;
}

export default function RecentMerchantChips({
  merchants,
  onSelect,
  onRemove,
  onClear,
}: RecentMerchantChipsProps) {
  if (merchants.length === 0) return null;

  return (
    <div
      className="fade-in"
      data-best-card-recent-row="true"
      style={{
        display: "grid",
        gap: 6,
        marginTop: -3,
        width: "100%",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, minWidth: 0 }}>
        <span
          style={{
            fontSize: 10,
            fontWeight: 850,
            color: T.text.dim,
            textTransform: "uppercase",
            letterSpacing: "0.08em",
            fontFamily: T.font.mono,
          }}
        >
          Recent
        </span>
        <button
          type="button"
          onClick={onClear}
          data-best-card-clear-recents="true"
          style={{
            minHeight: 24,
            border: "none",
            background: "transparent",
            color: T.accent.primary,
            padding: 0,
            fontSize: 11,
            fontWeight: 850,
            cursor: "pointer",
          }}
        >
          Clear
        </button>
      </div>
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
          gap: 6,
          minWidth: 0,
        }}
      >
        {merchants.map((merchant) => (
          <div
            key={`${merchant.name}-${merchant.category}`}
            data-best-card-recent-chip="true"
            title={`${merchant.name} · ${formatRewardCategoryLabel(merchant.category)}`}
            style={{
              width: "100%",
              maxWidth: "100%",
              minHeight: 34,
              borderRadius: 14,
              border: `1px solid ${T.border.subtle}`,
              background: T.bg.surface,
              color: T.text.secondary,
              display: "inline-flex",
              alignItems: "stretch",
              gap: 6,
              minWidth: 0,
              overflow: "visible",
            }}
          >
            <button
              type="button"
              onClick={() => onSelect(merchant)}
              style={{
                width: "100%",
                flex: "1 1 auto",
                minHeight: 34,
                minWidth: 0,
                border: "none",
                background: "transparent",
                color: T.text.secondary,
                padding: "6px 0 6px 9px",
                display: "grid",
                alignContent: "center",
                justifyItems: "start",
                gap: 1,
                cursor: "pointer",
                font: "inherit",
                textAlign: "left",
              }}
            >
              <span
                data-best-card-recent-name="true"
                style={{
                  minWidth: 0,
                  maxWidth: "100%",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                  fontSize: 10,
                  fontWeight: 750,
                  lineHeight: 1.15,
                }}
              >
                {merchant.name}
              </span>
              <span style={{ maxWidth: "100%", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: T.text.dim, fontSize: 8, fontFamily: T.font.mono, textTransform: "uppercase" }}>
                {formatRewardCategoryLabel(merchant.category)}
              </span>
            </button>
            <button
              type="button"
              aria-label={`Remove ${merchant.name} from recent searches`}
              onClick={() => onRemove(merchant)}
              style={{
                width: 22,
                minWidth: 22,
                height: 34,
                minHeight: 34,
                marginRight: 3,
                border: "none",
                borderRadius: 999,
                background: "transparent",
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                color: T.text.dim,
                flexShrink: 0,
                cursor: "pointer",
              }}
            >
              <X size={12} aria-hidden="true" />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
