import type { CSSProperties } from "react";
import type { Card } from "../types/index.js";
import BrandMark from "./components/BrandMark.js";
import { T } from "./constants.js";
import RewardCardVisual from "./RewardCardVisual.js";

interface CardBrandVisualProps {
  card: Pick<Card, "institution" | "issuer" | "last4" | "mask" | "name">;
  style?: CSSProperties;
}

function getLastFour(card: Pick<Card, "last4" | "mask">) {
  const explicitLast4 = String(card.last4 || "").replace(/\D/g, "").slice(-4);
  if (explicitLast4.length === 4) return explicitLast4;
  const maskLast4 = String(card.mask || "").replace(/\D/g, "").slice(-4);
  return maskLast4.length === 4 ? maskLast4 : null;
}

const CARD_BRAND_VISUAL_SIZE = 40;

export function CardBrandVisual({ card, style }: CardBrandVisualProps) {
  const issuer = card.issuer || card.institution || card.name || "Credit card";
  const last4 = getLastFour(card);
  const gradientFallback = (
    <span
      data-card-brand-fallback="reward-card"
      style={{
        position: "absolute",
        inset: 0,
        display: "block",
      }}
    >
      <RewardCardVisual
        card={{ institution: card.institution || issuer, name: card.name || issuer, last4: card.last4 || "", mask: card.mask || "" }}
        size="mini"
        style={{
          width: "100%",
          height: "100%",
          minWidth: "100%",
          borderRadius: "inherit",
          boxShadow: "none",
          aspectRatio: "auto",
        }}
      />
    </span>
  );

  return (
    <span
      data-card-brand-visual="true"
      aria-label={last4 ? `${issuer} card ending in ${last4}` : `${issuer} card`}
      title={last4 ? `${issuer} •• ${last4}` : issuer}
      style={{
        width: CARD_BRAND_VISUAL_SIZE,
        height: CARD_BRAND_VISUAL_SIZE,
        minWidth: CARD_BRAND_VISUAL_SIZE,
        minHeight: CARD_BRAND_VISUAL_SIZE,
        borderRadius: 10,
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        overflow: "hidden",
        position: "relative",
        background: T.bg.elevated,
        border: `1px solid ${T.border.subtle}`,
        boxShadow: "inset 0 1px 0 rgba(255,255,255,0.10), 0 8px 18px rgba(15,23,42,0.10)",
        flexShrink: 0,
        boxSizing: "border-box",
        ...style,
      }}
    >
      <BrandMark
        identifier={issuer}
        kind="issuer"
        size="md"
        fallback={issuer}
        pendingFallback={gradientFallback}
        terminalFallback={gradientFallback}
        imageFit="contain"
        imageLoading="eager"
        imagePadding={0}
        timeoutMs={1200}
        style={{
          position: "absolute",
          inset: 0,
          width: "100%",
          height: "100%",
          minWidth: "100%",
          minHeight: "100%",
          borderRadius: "inherit",
          border: "none",
          boxShadow: "none",
        }}
      />
    </span>
  );
}

export default CardBrandVisual;
