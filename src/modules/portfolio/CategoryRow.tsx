import type { ReactNode } from "react";
import { ChevronDown } from "../icons.js";
import { T } from "../constants.js";
import { sectionRowRhythmStyle } from "../sectionFrame.js";
import { VAULT_ROW_GAP, VAULT_ROW_ICON_SIZE, VAULT_ROW_LEFT, vaultColorAlpha, vaultHeaderSurfaceBackground } from "./vaultHeaderStyles.js";

type CategoryRowVariant = "default" | "flat";

interface CategoryRowProps {
  title: ReactNode;
  icon?: ReactNode;
  color: string;
  count?: ReactNode;
  balance?: ReactNode;
  expanded: boolean;
  onToggle: () => void;
  balanceTone?: string;
  countTone?: string;
  variant?: CategoryRowVariant;
  action?: ReactNode;
}

export function CategoryRow({
  title,
  icon,
  color,
  count,
  balance,
  expanded,
  onToggle,
  balanceTone = color,
  countTone: countToneProp,
  variant = "default",
  action,
}: CategoryRowProps) {
  const lightMode = T._mode === "light";
  const countTone = countToneProp || (lightMode ? T.text.dim : color);
  const valueTone = lightMode ? T.text.secondary : balanceTone;

  if (variant === "flat") {
    return (
      <button
        type="button"
        aria-expanded={expanded}
        data-portfolio-category-row="true"
        data-expanded={expanded ? "true" : "false"}
        data-variant={variant}
        onClick={onToggle}
        className="hover-card"
        style={{
          ...sectionRowRhythmStyle({ minHeight: 56, paddingBlock: 10, paddingInline: VAULT_ROW_LEFT }),
          width: "100%",
          gridTemplateColumns: icon
            ? `${VAULT_ROW_ICON_SIZE}px minmax(0, 1fr) auto 16px`
            : `minmax(0, 1fr) auto 16px`,
          alignItems: "center",
          columnGap: VAULT_ROW_GAP,
          cursor: "pointer",
          userSelect: "none",
          border: "none",
          borderBottom: expanded ? `1px solid ${T.border.subtle}` : "none",
          background: expanded ? vaultHeaderSurfaceBackground(color) : "transparent",
          textAlign: "left",
          font: "inherit",
        }}
      >
        {icon ? (
          <span style={{ color, display: "inline-flex", alignItems: "center", justifyContent: "center" }}>
            {icon}
          </span>
        ) : null}
        <div style={{ minWidth: 0 }}>
          <h2 style={{ margin: 0, fontSize: 16.5, fontWeight: 850, color: T.text.prominent || T.text.primary, letterSpacing: 0, lineHeight: 1.12 }}>
            {title}
          </h2>
          {count || action ? (
            <div style={{ marginTop: 5, display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", fontSize: 10, color: T.text.dim, fontFamily: T.font.mono, fontWeight: 800 }}>
              {count ? <span>{count}</span> : null}
              {action}
            </div>
          ) : null}
        </div>
        {balance ? (
          <span style={{ color: balanceTone, fontFamily: T.font.mono, fontSize: 12.5, fontWeight: 850, fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
            {balance}
          </span>
        ) : null}
        <ChevronDown size={16} color={color || T.text.secondary} className="chevron-animated" data-open={String(expanded)} />
      </button>
    );
  }

  return (
    <div
      role="button"
      tabIndex={0}
      aria-expanded={expanded}
      data-portfolio-category-row="true"
      data-expanded={expanded ? "true" : "false"}
      data-variant={variant}
      onClick={onToggle}
      onKeyDown={(event) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        onToggle();
      }}
      className="hover-card"
      style={{
        ...sectionRowRhythmStyle({ minHeight: 56, paddingBlock: 10, paddingInline: VAULT_ROW_LEFT }),
        gridTemplateColumns: `${VAULT_ROW_ICON_SIZE}px minmax(0, 1fr) 96px 16px`,
        alignItems: "center",
        columnGap: VAULT_ROW_GAP,
        cursor: "pointer",
        userSelect: "none",
        background: vaultHeaderSurfaceBackground(color),
        borderBottom: expanded ? `1px solid ${T.border.subtle}` : "none",
      }}
    >
      <div
        style={{
          width: VAULT_ROW_ICON_SIZE,
          height: VAULT_ROW_ICON_SIZE,
          borderRadius: 9,
          background: vaultColorAlpha(color, "10"),
          border: `1px solid ${vaultColorAlpha(color, "0E")}`,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          boxShadow: "none",
        }}
      >
        {icon}
      </div>
      <div style={{ minWidth: 0, display: "grid", gap: 4 }}>
        <h2
          style={{
            margin: 0,
            fontSize: 15.5,
            fontWeight: 850,
            color: T.text.prominent || T.text.primary,
            letterSpacing: 0,
            lineHeight: 1.12,
            overflow: "visible",
            textOverflow: "clip",
            whiteSpace: "normal",
            overflowWrap: "break-word",
          }}
        >
          {title}
        </h2>
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", minWidth: 0 }}>
          <span
            style={{
              justifySelf: "start",
              height: 20,
              minWidth: 0,
              maxWidth: 136,
              padding: "0 7px",
              borderRadius: 999,
              border: `1px solid ${lightMode ? T.border.subtle : vaultColorAlpha(countTone, "30")}`,
              background: lightMode ? T.bg.surface : vaultColorAlpha(countTone, "12"),
              color: countTone,
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 5,
              fontFamily: T.font.mono,
              fontSize: 9,
              fontWeight: 800,
              lineHeight: 1,
              whiteSpace: "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis",
            }}
          >
            {count}
          </span>
          {action}
        </div>
      </div>
      <span
        data-category-balance-pill="true"
        style={{
          height: 24,
          width: 96,
          maxWidth: 96,
          padding: "0 8px",
          borderRadius: 999,
          border: `1px solid ${lightMode ? T.border.subtle : vaultColorAlpha(balanceTone, "34")}`,
          background: lightMode ? T.bg.surface : vaultColorAlpha(balanceTone, "0E"),
          color: valueTone,
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          justifySelf: "end",
          fontFamily: T.font.mono,
          fontSize: 9.5,
          fontWeight: 850,
          fontVariantNumeric: "tabular-nums",
          lineHeight: 1,
          whiteSpace: "nowrap",
          overflow: "visible",
        }}
      >
        {balance}
      </span>
      <ChevronDown
        size={16}
        color={color || T.text.secondary}
        className="chevron-animated"
        data-open={String(expanded)}
        style={{ justifySelf: "center" }}
      />
    </div>
  );
}

export default CategoryRow;
