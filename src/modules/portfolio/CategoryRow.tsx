import type { ReactNode } from "react";
import { ChevronDown } from "../icons.js";
import { T } from "../constants.js";
import { vaultColorAlpha, vaultHeaderSurfaceBackground } from "./vaultHeaderStyles.js";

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
  variant?: CategoryRowVariant;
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
  variant = "default",
}: CategoryRowProps) {
  const lightMode = T._mode === "light";
  const countTone = lightMode ? T.text.dim : color;
  const valueTone = lightMode ? T.text.secondary : balanceTone;

  if (variant === "flat") {
    return (
      <button
        type="button"
        data-portfolio-category-row="true"
        data-expanded={expanded ? "true" : "false"}
        data-variant={variant}
        onClick={onToggle}
        className="hover-card"
        style={{
          width: "100%",
          minHeight: 64,
          padding: "14px 12px",
          display: "grid",
          gridTemplateColumns: icon ? "auto minmax(0, 1fr) auto 16px" : "minmax(0, 1fr) auto 16px",
          alignItems: "center",
          columnGap: 10,
          cursor: "pointer",
          userSelect: "none",
          border: "none",
          borderBottom: expanded ? `1px solid ${T.border.subtle}` : "none",
          background: "transparent",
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
          {count ? (
            <div style={{ marginTop: 5, fontSize: 10, color: T.text.dim, fontFamily: T.font.mono, fontWeight: 800 }}>
              {count}
            </div>
          ) : null}
        </div>
        {balance ? (
          <span style={{ color: balanceTone, fontFamily: T.font.mono, fontSize: 12.5, fontWeight: 850, fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
            {balance}
          </span>
        ) : null}
        <ChevronDown size={16} color={T.text.muted} className="chevron-animated" data-open={String(expanded)} />
      </button>
    );
  }

  return (
    <div
      data-portfolio-category-row="true"
      data-expanded={expanded ? "true" : "false"}
      data-variant={variant}
      onClick={onToggle}
      className="hover-card"
      style={{
        minHeight: 76,
        padding: "14px 12px",
        display: "grid",
        gridTemplateColumns: "34px minmax(0, 1fr) 104px 16px",
        alignItems: "center",
        columnGap: 8,
        cursor: "pointer",
        userSelect: "none",
        background: vaultHeaderSurfaceBackground(color),
        borderBottom: expanded ? `1px solid ${T.border.subtle}` : "none",
      }}
    >
      <div
        style={{
          width: 34,
          height: 34,
          borderRadius: 11,
          background: vaultColorAlpha(color, "18"),
          border: `1px solid ${vaultColorAlpha(color, "10")}`,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          boxShadow: `0 0 18px ${vaultColorAlpha(color, "12")}`,
        }}
      >
        {icon}
      </div>
      <div style={{ minWidth: 0, display: "grid", gap: 6 }}>
        <h2
          style={{
            margin: 0,
            fontSize: 16.5,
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
        <span
          style={{
            justifySelf: "start",
            height: 24,
            minWidth: 0,
            maxWidth: 136,
            padding: "0 9px",
            borderRadius: 999,
            border: `1px solid ${lightMode ? T.border.subtle : vaultColorAlpha(color, "30")}`,
            background: lightMode ? T.bg.surface : vaultColorAlpha(color, "12"),
            color: countTone,
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            gap: 5,
            fontFamily: T.font.mono,
            fontSize: 10,
            fontWeight: 800,
            lineHeight: 1,
            whiteSpace: "nowrap",
            overflow: "visible",
          }}
        >
          {count}
        </span>
      </div>
      <span
        data-category-balance-pill="true"
        style={{
          height: 28,
          width: 104,
          maxWidth: 104,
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
          fontSize: 10.5,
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
        color={T.text.muted}
        className="chevron-animated"
        data-open={String(expanded)}
        style={{ justifySelf: "center" }}
      />
    </div>
  );
}

export default CategoryRow;
