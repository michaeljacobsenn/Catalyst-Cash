import type { CSSProperties } from "react";

import type { Card as PortfolioCard } from "../../../types/index.js";
import { T } from "../../constants.js";

export function modernFrameStyle(options: { accent?: string; padding?: string | number } = {}): CSSProperties {
  return {
    padding: options.padding ?? "16px",
  };
}

export function iconTileStyle(color: string, size = 34): CSSProperties {
  return {
    width: size,
    height: size,
    borderRadius: T.radius.sm - 1,
    background: `${color}12`,
    border: `1px solid ${color}18`,
    color,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  };
}

export function eyebrowStyle(): CSSProperties {
  return {
    fontSize: 10,
    fontWeight: 850,
    color: T.text.dim,
    textTransform: "uppercase",
    letterSpacing: "0.06em",
    fontFamily: T.font.mono,
  };
}

export function getCardAccent(card: Pick<PortfolioCard, "institution" | "name">) {
  const label = `${card.institution || ""} ${card.name || ""}`.toLowerCase();
  if (label.includes("chase") || label.includes("sapphire") || label.includes("freedom")) return "#6D8ED9";
  if (label.includes("capital one") || label.includes("venture") || label.includes("quicksilver") || label.includes("savor")) return "#E87284";
  if (label.includes("american express") || label.includes("amex")) return "#4AC7E8";
  if (label.includes("citi")) return "#4EA8DE";
  if (label.includes("discover")) return "#F2A65A";
  if (label.includes("wells")) return "#D35D5D";
  return T.accent.primary;
}
