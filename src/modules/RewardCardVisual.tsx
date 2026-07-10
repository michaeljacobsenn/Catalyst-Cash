import React, { useCallback, useEffect, useState } from "react";
import type { Card } from "../types/index.js";
import { getCardArt } from "./cardArt/index.js";
import CardArtImage from "./components/CardArtImage.js";
import { resolveIssuerPalette, T } from "./constants.js";
import { getIssuerCardProductTheme } from "./issuerCards.js";

export { resolveIssuerPalette } from "./constants.js";

type RewardCardVisualSize = "mini" | "compact" | "hero";

interface RewardCardVisualProps {
  card: Pick<Card, "institution" | "name" | "last4" | "mask">;
  size?: RewardCardVisualSize;
  subtitle?: string | null;
  highlight?: string | null;
  style?: React.CSSProperties;
}

interface CardTheme {
  gradient: string;
  border: string;
  text: string;
  secondaryText: string;
  badgeBg: string;
  badgeText: string;
  accent: string;
  shadow: string;
}

export function hexToRgba(hex: string, alpha: number) {
  const raw = String(hex || "").trim();
  if (!raw) return `rgba(109, 142, 217, ${alpha})`;
  if (raw.startsWith("rgba(")) {
    return raw.replace(/rgba\(([^)]+),[^)]+\)/, (_match, rgb) => `rgba(${rgb}, ${alpha})`);
  }
  if (raw.startsWith("rgb(")) {
    return raw.replace("rgb(", "rgba(").replace(")", `, ${alpha})`);
  }
  const normalized = raw.replace("#", "");
  if (normalized.length !== 6) return `rgba(109, 142, 217, ${alpha})`;
  const value = Number.parseInt(normalized, 16);
  const r = (value >> 16) & 255;
  const g = (value >> 8) & 255;
  const b = value & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function getRewardCardSurfaceTheme(card: Pick<Card, "institution" | "name">): CardTheme {
  const issuerName = String(card.institution || "").toLowerCase();
  const productName = String(card.name || "").toLowerCase();
  const issuerPalette = resolveIssuerPalette(card.institution || "");
  const hasIssuer = (pattern: RegExp) => pattern.test(issuerName);
  const productTheme = getIssuerCardProductTheme(card.institution || "", card.name || "");

  if (productTheme) return productTheme;

  if (hasIssuer(/\bapple\b/) || (!issuerPalette && productName.includes("apple"))) {
    return {
      gradient: "linear-gradient(135deg, #F7FAFD 0%, #DCE5EE 52%, #B5C1CD 100%)",
      border: "rgba(255,255,255,0.72)",
      text: "#162130",
      secondaryText: "rgba(22, 33, 48, 0.72)",
      badgeBg: "rgba(255,255,255,0.52)",
      badgeText: "#2A3647",
      accent: "#2F435C",
      shadow: "0 18px 38px rgba(7,11,18,0.18)",
    };
  }

  if (hasIssuer(/\b(american express|amex)\b/) && /\bgold\b/.test(productName)) {
    return {
      gradient: "linear-gradient(135deg, #5B3C10 0%, #B17A22 46%, #F2D071 100%)",
      border: "rgba(255, 223, 143, 0.5)",
      text: "#FFF7DE",
      secondaryText: "rgba(255, 247, 222, 0.76)",
      badgeBg: "rgba(255,255,255,0.14)",
      badgeText: "#FFF1C4",
      accent: "#F2D071",
      shadow: "0 18px 38px rgba(145, 103, 24, 0.28)",
    };
  }

  if (hasIssuer(/\b(american express|amex)\b/) && /\bplatinum\b/.test(productName)) {
    return {
      gradient: "linear-gradient(135deg, #50606D 0%, #8B9BAA 54%, #D8E3EC 100%)",
      border: "rgba(224, 233, 241, 0.48)",
      text: "#F6FBFF",
      secondaryText: "rgba(246, 251, 255, 0.76)",
      badgeBg: "rgba(255,255,255,0.14)",
      badgeText: "#F4FAFF",
      accent: "#D8E3EC",
      shadow: "0 18px 38px rgba(93, 112, 129, 0.28)",
    };
  }

  if (hasIssuer(/\bchase\b/) && (productName.includes("reserve") || productName.includes("sapphire"))) {
    return {
      gradient: "linear-gradient(135deg, #111827 0%, #1E3A6A 50%, #6D8ED9 100%)",
      border: "rgba(132, 164, 236, 0.4)",
      text: "#F5F8FF",
      secondaryText: "rgba(230, 238, 255, 0.74)",
      badgeBg: "rgba(255,255,255,0.12)",
      badgeText: "#DDE7FF",
      accent: "#8CB0FF",
      shadow: "0 18px 38px rgba(38, 66, 122, 0.32)",
    };
  }

  if (hasIssuer(/\bcapital one\b/) && (productName.includes("venture") || productName.includes("savor") || productName.includes("quicksilver"))) {
    return {
      gradient: "linear-gradient(135deg, #111827 0%, #23344C 52%, #8C2334 100%)",
      border: "rgba(232, 114, 132, 0.3)",
      text: "#F7F9FD",
      secondaryText: "rgba(227, 234, 244, 0.72)",
      badgeBg: "rgba(255,255,255,0.11)",
      badgeText: "#E7EDF7",
      accent: "#E87284",
      shadow: "0 18px 38px rgba(86, 26, 39, 0.28)",
    };
  }

  if (hasIssuer(/\bdiscover\b/) || (!issuerPalette && productName.includes("discover"))) {
    return {
      gradient: "linear-gradient(135deg, #65290B 0%, #E56A17 48%, #F8B44A 100%)",
      border: "rgba(255, 182, 97, 0.38)",
      text: "#FFF7EF",
      secondaryText: "rgba(255, 247, 239, 0.76)",
      badgeBg: "rgba(255,255,255,0.11)",
      badgeText: "#FFF0E0",
      accent: "#FFC47A",
      shadow: "0 18px 38px rgba(140, 66, 18, 0.28)",
    };
  }

  const accent = issuerPalette?.accent || T.accent.primary;

  return {
    gradient: `radial-gradient(circle at top right, ${hexToRgba(accent, 0.4)} 0%, transparent 34%), linear-gradient(135deg, ${T.bg.surface} 0%, ${T.bg.card} 56%, ${hexToRgba(accent, 0.62)} 120%)`,
    border: hexToRgba(accent, 0.38),
    text: T.text.primary,
    secondaryText: T.text.secondary,
    badgeBg: hexToRgba(accent, 0.16),
    badgeText: issuerPalette?.text || T.text.primary,
    accent,
    shadow: `0 18px 38px ${hexToRgba(accent, 0.2)}`,
  };
}

function getLastFourDigits(card: Pick<Card, "last4" | "mask">) {
  const digits = String(card.last4 || card.mask || "").replace(/\D/g, "").slice(-4);
  return digits;
}

export function getCardFallbackMonogram(card: Pick<Card, "institution" | "name">) {
  const product = String(card.name || "").trim();
  const issuer = String(card.institution || "").trim();
  const source = product || issuer || "Card";
  const meaningfulWords = source
    .replace(/[^a-z0-9]+/gi, " ")
    .trim()
    .split(/\s+/)
    .filter((word) => !/^(the|card|credit|visa|mastercard|american|express)$/i.test(word));
  const words = meaningfulWords.length > 0 ? meaningfulWords : source.split(/\s+/);
  return words.slice(0, 2).map((word) => word[0]?.toUpperCase()).join("") || "CC";
}

export default function RewardCardVisual({
  card,
  size = "compact",
  style,
}: RewardCardVisualProps) {
  const sizeConfig = {
    mini: {
      height: 36,
      padding: 4,
      footerSize: 6.25,
      radius: 8,
    },
    compact: {
      height: 90,
      padding: 12,
      footerSize: 9.5,
      radius: 18,
    },
    hero: {
      height: 122,
      padding: 16,
      footerSize: 10.5,
      radius: 20,
    },
  }[size];
  const art = getCardArt(card);
  const [failedArtPath, setFailedArtPath] = useState<string | null>(null);
  const handleArtError = useCallback(() => {
    setFailedArtPath(art?.path || null);
  }, [art?.path]);

  useEffect(() => {
    setFailedArtPath(null);
  }, [art?.path]);

  if (art && failedArtPath !== art.path) {
    return (
      <CardArtImage
        art={art}
        imageLoading={size === "mini" ? "lazy" : "eager"}
        onError={handleArtError}
        style={{
          height: sizeConfig.height,
          width: "100%",
          aspectRatio: "3.375 / 2.125",
          minWidth: 0,
          borderRadius: sizeConfig.radius,
          border: "none",
          background: "transparent",
          boxShadow: "none",
          ...style,
        }}
      />
    );
  }

  const theme = getRewardCardSurfaceTheme(card);
  const lastFourDigits = getLastFourDigits(card);
  const fallbackName = String(card.name || "Card").trim();
  const fallbackIssuer = String(card.institution || "Card").trim();
  const fallbackMonogram = getCardFallbackMonogram(card);

  return (
    <div
      style={{
        position: "relative",
        height: sizeConfig.height,
        width: "100%",
        aspectRatio: "3.375 / 2.125",
        minWidth: 0,
        padding: sizeConfig.padding,
        borderRadius: sizeConfig.radius,
        border: `1px solid ${theme.border}`,
        background: theme.gradient,
        boxShadow: theme.shadow,
        overflow: "visible",
        ...style,
      }}
      data-card-art-fallback="true"
    >
      <div
        style={{
          position: "absolute",
          inset: 0,
          background: "linear-gradient(125deg, rgba(255,255,255,0.16), transparent 30%, transparent 64%, rgba(255,255,255,0.08))",
          opacity: 0.75,
          pointerEvents: "none",
        }}
      />
      {size === "mini" ? (
        lastFourDigits ? (
          <div style={{ position: "relative", zIndex: 1, height: "100%" }}>
            <div
              style={{
                position: "absolute",
                right: sizeConfig.padding,
                bottom: sizeConfig.padding,
                fontSize: sizeConfig.footerSize,
                color: theme.text,
                fontWeight: 800,
                fontFamily: T.font.mono,
                whiteSpace: "nowrap",
              }}
            >
              {lastFourDigits}
            </div>
          </div>
        ) : null
      ) : (
        <div style={{ position: "relative", zIndex: 1, height: "100%", display: "grid", alignContent: "space-between", gap: 8, minWidth: 0 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, minWidth: 0 }}>
            <span
              style={{
                display: "grid",
                placeItems: "center",
                width: size === "hero" ? 28 : 24,
                height: size === "hero" ? 28 : 24,
                borderRadius: size === "hero" ? 9 : 8,
                background: theme.badgeBg,
                color: theme.badgeText,
                fontFamily: T.font.mono,
                fontSize: size === "hero" ? 10 : 9,
                fontWeight: 900,
                letterSpacing: 0.2,
                flex: "0 0 auto",
              }}
            >
              {fallbackMonogram}
            </span>
            <span style={{ color: theme.secondaryText, fontFamily: T.font.mono, fontSize: size === "hero" ? 8.5 : 7.5, fontWeight: 850, textTransform: "uppercase", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
              {fallbackIssuer}
            </span>
          </div>
          <div style={{ display: "flex", alignItems: "end", justifyContent: "space-between", gap: 8, minWidth: 0 }}>
            <span style={{ color: theme.text, fontSize: size === "hero" ? 11 : 9.5, fontWeight: 900, lineHeight: 1.08, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
              {fallbackName}
            </span>
            {lastFourDigits ? (
              <span style={{ color: theme.secondaryText, fontFamily: T.font.mono, fontSize: sizeConfig.footerSize, fontWeight: 850, whiteSpace: "nowrap", flex: "0 0 auto" }}>
                •••• {lastFourDigits}
              </span>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}
