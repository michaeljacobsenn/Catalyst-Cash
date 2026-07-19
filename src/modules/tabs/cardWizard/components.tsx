import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import type { Card as PortfolioCard } from "../../../types/index.js";
import { getRewardCardSurfaceTheme } from "../../RewardCardVisual.js";
import { getCardArt } from "../../cardArt/index.js";
import BrandMark from "../../components/BrandMark.js";
import CardArtImage from "../../components/CardArtImage.js";
import { DynamicFitText } from "../../components/DynamicFitText.js";
import { T } from "../../constants.js";
import CatalogFreshnessPill from "../../rewards/CatalogFreshnessPill.js";
import type { RewardsEntrySelection } from "../RewardsActionPanel.js";
import type { RewardsOperationalSummaryMetric } from "./operationalSummary.js";

const RewardsActionPanel = lazy(() => import("../RewardsActionPanel.js"));

interface RewardsTrackerHeaderProps {
  cards?: PortfolioCard[];
  embedded?: boolean;
  isNarrowPhone?: boolean;
  rewardsTrackerTitleSize?: number;
  summary: RewardsOperationalSummaryMetric[];
  onAddCard?: () => void;
  onEntryRequest?: (selection: RewardsEntrySelection) => void;
}

export function RewardsTrackerHeader({
  cards = [],
  embedded = false,
  isNarrowPhone = false,
  rewardsTrackerTitleSize = 28,
  summary,
  onAddCard,
  onEntryRequest,
}: RewardsTrackerHeaderProps) {
  const hasSummaryActivity = summary.some((metric) => metric.value !== "0" && metric.value !== "None");
  return (
    <div className="fade-in" data-rewards-tracker-header="true" style={{ marginTop: embedded ? 0 : 8, display: "grid", gap: 8, paddingBottom: 4, borderBottom: `1px solid ${T.border.subtle}` }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
        <h1 style={{ fontSize: Math.min(rewardsTrackerTitleSize, 21), fontWeight: 900, color: T.text.primary, margin: 0, letterSpacing: 0, lineHeight: 1.1 }}>
          Rewards Wallet
        </h1>
        <CatalogFreshnessPill cards={cards} micro />
      </div>
      {onEntryRequest ? (
        <Suspense
          fallback={(
            <div
              data-rewards-action-loading="true"
              aria-hidden="true"
              style={{
                minHeight: 46,
                borderRadius: 11,
                border: `1px solid ${T.accent.primary}20`,
                background: `${T.accent.primary}08`,
              }}
            />
          )}
        >
          <RewardsActionPanel cards={cards} onSelect={onEntryRequest} {...(onAddCard ? { onAddCard } : {})} />
        </Suspense>
      ) : null}
      {hasSummaryActivity && (
        <div
          data-rewards-operational-summary="true"
          style={{
            display: "grid",
            gridTemplateColumns: isNarrowPhone ? "repeat(3, minmax(0, 1fr))" : "repeat(3, minmax(120px, 1fr))",
            gap: 8,
            paddingTop: 2,
          }}
        >
          {summary.map((metric) => (
            <div
              key={metric.label}
              style={{
                minWidth: 0,
                padding: "10px 0",
                borderTop: `1px solid ${T.border.subtle}`,
              }}
            >
              <div style={{ color: T.text.dim, fontSize: 10, fontWeight: 850, textTransform: "uppercase", letterSpacing: 0, fontFamily: T.font.mono, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                {metric.label}
              </div>
              <div style={{ marginTop: 4, color: T.text.primary, fontFamily: T.font.mono, fontSize: 15, fontWeight: 950, lineHeight: 1, fontVariantNumeric: "tabular-nums" }}>
                {metric.value}
              </div>
              <div style={{ marginTop: 4, color: T.text.secondary, fontSize: 10.5, lineHeight: 1.25, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                {metric.detail}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function BestCardFace({ card, label, compact }: { card: PortfolioCard; label: string; compact: boolean }) {
  const winnerLastFour = String(card.last4 || card.mask || "").replace(/\D/g, "").slice(-4);
  const cardIssuer = card.issuer || card.institution || card.name;
  const fallbackTheme = getRewardCardSurfaceTheme({ institution: cardIssuer, name: label || card.name });
  const cardFaceAccent = fallbackTheme.accent;
  const cardArt = getCardArt(card);
  const [failedArtPath, setFailedArtPath] = useState<string | null>(null);
  const handleArtError = useCallback(() => {
    setFailedArtPath(cardArt?.path || null);
  }, [cardArt?.path]);

  useEffect(() => {
    setFailedArtPath(null);
  }, [cardArt?.path]);

  const cardFaceWidth = compact ? "min(100%, 160px)" : 220;
  const cardFaceRadius = compact ? 8 : 13;

  if (cardArt && failedArtPath !== cardArt.path) {
    return (
      <div
        data-best-card-result-card-face="true"
        data-card-display-mode="physical"
        aria-hidden="true"
        style={{
          justifySelf: "center",
          alignSelf: "center",
          width: cardFaceWidth,
          maxWidth: "100%",
          display: "grid",
          gap: 8,
          minWidth: 0,
        }}
      >
        <CardArtImage
          art={cardArt}
          imageLoading="eager"
          onError={handleArtError}
          style={{
            aspectRatio: "3.375 / 2.125",
            borderRadius: cardFaceRadius,
            border: `1px solid ${T.border.default}`,
            background: T.bg.surface,
            boxShadow: "0 16px 34px rgba(0,0,0,0.28), inset 0 1px 0 rgba(255,255,255,0.08)",
          }}
        />
        {winnerLastFour.length === 4 ? (
          <span style={{ justifySelf: "end", color: T.text.secondary, fontFamily: T.font.mono, fontSize: 10, fontWeight: 850, fontVariantNumeric: "tabular-nums", lineHeight: 1 }}>
            •••• {winnerLastFour}
          </span>
        ) : null}
      </div>
    );
  }

  return (
    <div
      aria-hidden="true"
      style={{
        justifySelf: "center",
        alignSelf: "center",
        width: cardFaceWidth,
        maxWidth: "100%",
        // Content-driven height: a fixed card-ratio height clipped the bottom
        // row (last-four digits cut mid-glyph on device, build-71 QA).
        height: "auto",
        minHeight: compact ? 96 : 136,
        borderRadius: cardFaceRadius,
        border: `1px solid ${fallbackTheme.border}`,
        background: fallbackTheme.gradient,
        boxShadow: fallbackTheme.shadow,
        overflow: "hidden",
        position: "relative",
      }}
    >
      <div style={{ position: "absolute", inset: 0, borderTop: `2px solid ${cardFaceAccent}55` }} />
      <div style={{ position: "relative", zIndex: 1, minHeight: compact ? 94 : 134, padding: compact ? "10px 11px" : "14px 16px", display: "grid", alignContent: "space-between", gap: compact ? 7 : 10 }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
          <BrandMark
            identifier={cardIssuer}
            kind="issuer"
            size="sm"
            fallback={cardIssuer}
            imageFit="contain"
            imageLoading="eager"
            imagePadding={0}
            style={{
              width: 24,
              height: 24,
              minWidth: 24,
              minHeight: 24,
              borderRadius: 8,
              border: "none",
              background: "transparent",
              boxShadow: "none",
            }}
          />
          <span style={{ color: fallbackTheme.badgeText, fontSize: 8.5, fontWeight: 900, fontFamily: T.font.mono, textTransform: "uppercase", letterSpacing: 0 }}>
            Card
          </span>
        </div>
        <div style={{ display: "grid", gridTemplateRows: compact ? "25px auto" : "28px auto", gap: 5, minWidth: 0, alignItems: "end" }}>
          <DynamicFitText
            dataRole="best-card-face-name"
            title={label}
            steps={[
              { fontSize: compact ? 10.5 : 13, lineHeight: 1.08 },
              { fontSize: compact ? 9.5 : 11.5, lineHeight: 1.08 },
              { fontSize: compact ? 8.5 : 10.5, lineHeight: 1.08 },
              { fontSize: compact ? 7.5 : 9.5, lineHeight: 1.08 },
            ]}
            style={{
              color: fallbackTheme.text,
              fontWeight: 900,
              letterSpacing: 0,
              overflow: "hidden",
              textOverflow: "clip",
              whiteSpace: "nowrap",
              alignSelf: "center",
              maxHeight: compact ? 25 : 28,
            }}
          >
            {label}
          </DynamicFitText>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
            <span style={{ width: 34, height: 3, borderRadius: 999, background: `${cardFaceAccent}38` }} />
            {winnerLastFour.length === 4 ? (
              <span style={{ color: fallbackTheme.secondaryText, fontFamily: T.font.mono, fontSize: 10, fontWeight: 850, fontVariantNumeric: "tabular-nums" }}>
                •••• {winnerLastFour}
              </span>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
