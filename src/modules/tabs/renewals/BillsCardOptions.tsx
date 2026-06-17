import { useState } from "react";
import { Button } from "../../components/Button.js";
import { T } from "../../constants.js";
import { CreditCard, MoreHorizontal, RefreshCw } from "../../icons";

interface BillsCardOptionsProps {
  showBestCardChip: boolean;
  onToggleBestCards: () => void;
  onRefresh?: () => void;
  refreshDisabled?: boolean;
  refreshLabel?: string;
}

export default function BillsCardOptions({
  showBestCardChip,
  onToggleBestCards,
  onRefresh,
  refreshDisabled = false,
  refreshLabel = "Refresh detected bills",
}: BillsCardOptionsProps) {
  const [open, setOpen] = useState(false);
  const toggleLabel = showBestCardChip ? "Hide Best Cards" : "Show Best Cards";

  return (
    <div data-bills-card-options="true" style={{ display: "inline-flex", justifyContent: "flex-end", position: "relative", minWidth: 0 }}>
      <button
        type="button"
        aria-expanded={open}
        aria-label={open ? "Close bill card options" : "Open bill card options"}
        onClick={() => setOpen((value) => !value)}
        style={{
          minHeight: 28,
          borderRadius: 0,
          border: "none",
          borderLeft: `1px solid ${T.border.subtle}`,
          background: "transparent",
          color: T.text.secondary,
          cursor: "pointer",
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          gap: 6,
          padding: "0 0 0 9px",
          fontSize: 10,
          fontWeight: 850,
          fontFamily: T.font.sans,
          letterSpacing: "0.04em",
          textTransform: "uppercase",
        }}
      >
        <MoreHorizontal size={13} aria-hidden="true" />
        Card options
      </button>
      {open ? (
        <div
          role="menu"
          aria-label="Bill card options"
          style={{
            position: "absolute",
            top: "calc(100% + 6px)",
            right: 0,
            zIndex: 8,
            width: 238,
            borderRadius: T.radius.md,
            border: `1px solid ${T.border.subtle}`,
            background: T.bg.card,
            boxShadow: T.shadow.sm,
            padding: T.spacing.xs,
            display: "grid",
            gap: T.spacing.xs,
          }}
        >
          <Button
            variant="secondary"
            size="small"
            icon={<CreditCard size={14} aria-hidden="true" />}
            onClick={() => {
              onToggleBestCards();
              setOpen(false);
            }}
            style={{ width: "100%", justifyContent: "flex-start" }}
          >
            {toggleLabel}
          </Button>
          {onRefresh ? (
            <Button
              variant="secondary"
              size="small"
              icon={<RefreshCw size={14} aria-hidden="true" />}
              disabled={refreshDisabled}
              aria-label={refreshLabel}
              onClick={() => {
                onRefresh();
                setOpen(false);
              }}
              style={{ width: "100%", justifyContent: "flex-start" }}
            >
              Refresh
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
