import { useEffect, useRef, useState } from "react";
import { Button } from "../../components/Button.js";
import { T } from "../../constants.js";
import { CheckSquare, CreditCard, MoreHorizontal, RefreshCw } from "../../icons";

interface BillsCardOptionsProps {
  showBestCardChip: boolean;
  onToggleBestCards: () => void;
  onEditAllCards?: () => void;
  onEditSelectedCards?: () => void;
  onRefresh?: () => void;
  refreshDisabled?: boolean;
  refreshLabel?: string;
}

export default function BillsCardOptions({
  showBestCardChip,
  onToggleBestCards,
  onEditAllCards,
  onEditSelectedCards,
  onRefresh,
  refreshDisabled = false,
  refreshLabel = "Refresh detected bills",
}: BillsCardOptionsProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const toggleLabel = showBestCardChip ? "Hide Best Cards" : "Show Best Cards";

  // Dismiss on outside click / Escape so the menu behaves like a real popover.
  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (target && rootRef.current?.contains(target)) return;
      setOpen(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  return (
    <div
      ref={rootRef}
      data-bills-card-options="true"
      // When open, lift the anchor above sibling rows: rows create their own
      // stacking contexts, so the menu's z-index alone cannot escape this one.
      style={{ display: "inline-flex", justifyContent: "flex-end", position: "relative", minWidth: 0, zIndex: open ? T.zIndex.dropdown : undefined }}
    >
      <button
        type="button"
        aria-expanded={open}
        aria-label={open ? "Close card options" : "Open card options"}
        onClick={() => setOpen((value) => !value)}
        style={{
          minHeight: 28,
          borderRadius: 0,
          border: "none",
          borderLeft: `1px solid ${T.border.subtle}`,
          background: "transparent",
          color: T.accent.emerald,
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
        Card Options
      </button>
      {open ? (
        <div
          role="menu"
          aria-label="Card options"
          style={{
            position: "absolute",
            top: "calc(100% + 8px)",
            right: 0,
            zIndex: T.zIndex.dropdown,
            width: "max-content",
            minWidth: 220,
            maxWidth: "min(264px, calc(100vw - 32px))",
            borderRadius: T.radius.md,
            border: `1px solid ${T.border.default}`,
            background: T.bg.elevated,
            boxShadow: T.shadow.elevated,
            padding: T.spacing.xs,
            display: "grid",
            gap: T.spacing.xs,
          }}
        >
          {onEditAllCards ? (
            <Button
              variant="secondary"
              size="small"
              icon={<CreditCard size={14} aria-hidden="true" />}
              onClick={() => {
                onEditAllCards();
                setOpen(false);
              }}
              style={{ width: "100%", justifyContent: "flex-start" }}
            >
              Edit All Associated Cards
            </Button>
          ) : null}
          {onEditSelectedCards ? (
            <Button
              variant="secondary"
              size="small"
              icon={<CheckSquare size={14} aria-hidden="true" />}
              onClick={() => {
                onEditSelectedCards();
                setOpen(false);
              }}
              style={{ width: "100%", justifyContent: "flex-start" }}
            >
              Edit Selected Cards
            </Button>
          ) : null}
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
