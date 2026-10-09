import type { RefObject } from "react";

import type { Card as PortfolioCard } from "../../../types/index.js";
import { EARNED_NOW_LABEL, type CardIncentivePurchaseProjection } from "../../cardIncentiveRecommendationTypes.js";
import type { SignupBonusPurchaseProjection } from "../../signupBonusSpendGuidance.js";
import BrandMark from "../../components/BrandMark.js";
import { HeroMetric } from "../../components/HeroMetric.js";
import { T } from "../../constants.js";
import CatalogFreshnessPill from "../../rewards/CatalogFreshnessPill.js";
import { maskCurrencyText } from "../../privacyDisplay.js";
import { SECTION_TONES, sectionMetricCellStyle, sectionOpenStyle } from "../../sectionFrame.js";
import { Badge, Card } from "../../ui.js";
import { Check, X } from "../../icons";
import { BestCardFace } from "./components.js";
import {
  formatCompactCurrency,
  formatMatchSourceLabel,
  formatRewardCategoryLabel,
  formatRewardNumber,
  formatRewardRate,
  formatTightCardLabel,
} from "./format.js";
import { eyebrowStyle } from "./styles.js";
import { restrictedRewardProgram } from "../../restrictedRewardCurrencies.js";

export type BestCardResultCard = Omit<PortfolioCard, "notes"> & {
  multiplier: number;
  currentMultiplier: number;
  effectiveYield: number;
  rateAttribution?: string | null;
  isFlexible: boolean;
  potentialMax: number | null;
  baseMultiplier: number;
  currency: string;
  cap: number | null;
  capPeriod?: string | null;
  usedCap: number;
  blendedMsg: string | null;
  isCappedOut: boolean;
  cpp: number;
  utilization: number;
  notes?: string;
  rotating: number | null;
  mobileWallet: number | null;
  issuerCategory: string | null;
  effectiveCategory: string;
  signupBonusProjection?: SignupBonusPurchaseProjection | null;
  cardIncentiveProjection?: CardIncentivePurchaseProjection | null;
  guidanceYield?: number;
};

interface BestCardResultSurfaceProps {
  cards: PortfolioCard[];
  displayYtdRewardsLabel: string;
  isNarrowPhone: boolean;
  matchSource: string;
  onDismiss: () => void;
  privacyMode: boolean;
  resolvedCategory: string | null;
  resolvedCategoryLabel: string;
  resolvedMerchantLabel: string;
  runnerUp: BestCardResultCard | undefined;
  runnerUpLabel: string;
  showYtdRewardsContext: boolean;
  spendAmountValue: number;
  spendInputRef: RefObject<HTMLInputElement | null>;
  winner: BestCardResultCard;
  winnerLabel: string;
}

function formatExactCurrency(value: number | null | undefined) {
  return (Number(value) || 0).toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  });
}

function formatExactCurrencyWithCents(value: number | null | undefined) {
  return (Number(value) || 0).toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function formatCapPeriod(value: string | null | undefined) {
  if (value === "quarter") return "qtr";
  if (value === "year") return "yr";
  if (value === "month") return "mo";
  return value || "cycle";
}

export function buildHeroSupport(winner: BestCardResultCard, resolvedCategory: string | null) {
  if (winner.rateAttribution) return winner.rateAttribution;
  const restricted = restrictedRewardProgram(winner.currency);
  const earnDetail = restricted
    ? `${restricted.label}: ${restricted.redeemableAt} only, ${Number(winner.cpp) > 0 ? `valued at your ${formatRewardNumber(winner.cpp)}¢ setting` : "counted as no cash value"}`
    : winner.currency === "CASH"
    ? "Cash back, no conversion needed"
    : `${formatRewardRate(winner.currentMultiplier, winner.currency)} at ${formatRewardNumber(winner.cpp)}¢/pt`;
  const issuerCoding = winner.issuerCategory && winner.issuerCategory !== resolvedCategory
    ? `, coded as ${formatRewardCategoryLabel(winner.issuerCategory)} at ${winner.institution}`
    : "";
  return `${earnDetail}${issuerCoding}`;
}

export function buildContextSlot(winner: BestCardResultCard, privacyMode = false, spendAmountValue = 0) {
  const matchProjection = winner.cardIncentiveProjection;
  const bonusProjection = winner.signupBonusProjection;
  if (matchProjection && bonusProjection) {
    const matchAmount = privacyMode
      ? maskCurrencyText(formatExactCurrencyWithCents(matchProjection.projectedMatchValueUsd))
      : formatExactCurrencyWithCents(matchProjection.projectedMatchValueUsd);
    const bonusAmount = privacyMode
      ? maskCurrencyText(formatExactCurrencyWithCents(bonusProjection.projectedBonusValueUsd))
      : formatExactCurrencyWithCents(bonusProjection.projectedBonusValueUsd);
    const combinedYield = matchProjection.projectedMatchYield + bonusProjection.projectedBonusYield;
    return {
      label: "Contingent Guidance",
      value: `+${formatRewardNumber(combinedYield)}% modeled`,
      detail: `Welcome bonus: ${bonusAmount} allocated (+${formatRewardNumber(bonusProjection.projectedBonusYield)}%). First-year match: ${matchAmount} estimate (+${formatRewardNumber(matchProjection.projectedMatchYield)}%). Neither is earned now; issuer requirements and posting still apply.`,
      tone: SECTION_TONES.primary,
    };
  }
  if (bonusProjection) {
    const projectedAmount = privacyMode
      ? maskCurrencyText(formatExactCurrencyWithCents(bonusProjection.projectedBonusValueUsd))
      : formatExactCurrencyWithCents(bonusProjection.projectedBonusValueUsd);
    return {
      label: bonusProjection.label,
      value: `+${formatRewardNumber(bonusProjection.projectedBonusYield)}% modeled`,
      detail: `${projectedAmount} allocated on this purchase. ${bonusProjection.caveat}`,
      tone: SECTION_TONES.primary,
    };
  }
  if (matchProjection) {
    const projected = matchProjection;
    const projectedAmount = privacyMode
      ? maskCurrencyText(formatExactCurrencyWithCents(projected.projectedMatchValueUsd))
      : formatExactCurrencyWithCents(projected.projectedMatchValueUsd);
    return {
      label: projected.projectedLabel,
      value: `+${formatRewardNumber(projected.projectedMatchYield)}%`,
      detail: `${projectedAmount} estimate${spendAmountValue > 0 ? " on this purchase" : " per $100"}. Issuer-reported later; not realized until Confirmed received.`,
      tone: SECTION_TONES.primary,
    };
  }
  if (winner.cap || winner.rotating) {
    const capLabel = winner.cap
      ? `${formatExactCurrency(winner.cap)}/${formatCapPeriod(winner.capPeriod)} ${winner.rotating ? "rotating" : "category"} cap`
      : "Rotating category";
    const usedLabel = winner.usedCap > 0
      ? `Tracked ${privacyMode ? maskCurrencyText(formatExactCurrency(winner.usedCap)) : formatExactCurrency(winner.usedCap)} used.`
      : winner.cap
        ? "No tracked cap use yet."
        : "Confirm activation before checkout.";
    return {
      label: "Cap status",
      value: capLabel,
      detail: usedLabel,
      tone: SECTION_TONES.cash,
    };
  }

  // The earn composition (multiplier + ¢/pt) already lives in the hero
  // support line, so the uncapped case reports the absence of limits
  // instead of restating it.
  return {
    label: "Cap status",
    value: "No caps",
    detail: "This rate has no spending cap.",
    tone: SECTION_TONES.cash,
  };
}

function focusSpendInput(spendInputRef: RefObject<HTMLInputElement | null>) {
  const input = spendInputRef.current;
  if (!input) return;
  input.scrollIntoView({ behavior: "smooth", block: "center" });
  window.setTimeout(() => input.focus(), 120);
}

export function BestCardResultSurface({
  cards,
  displayYtdRewardsLabel,
  isNarrowPhone,
  matchSource,
  onDismiss,
  privacyMode,
  resolvedCategory,
  resolvedCategoryLabel,
  resolvedMerchantLabel,
  runnerUp,
  runnerUpLabel,
  showYtdRewardsContext,
  spendAmountValue,
  spendInputRef,
  winner,
  winnerLabel,
}: BestCardResultSurfaceProps) {
  const displayWinnerLabel = winnerLabel || winner.name;
  const winnerValueLabel = `${formatRewardNumber(winner.effectiveYield)}%`;
  const winnerGuidanceYield = Number(winner.guidanceYield || winner.effectiveYield);
  const runnerGuidanceYield = Number(runnerUp?.guidanceYield || runnerUp?.effectiveYield || 0);
  const winnerEdge = runnerUp ? Math.max(0, winnerGuidanceYield - runnerGuidanceYield) : 0;
  const projectionAffectsGuidance = Boolean(winner.cardIncentiveProjection || winner.signupBonusProjection);
  const winnerReturnValue = spendAmountValue > 0 ? (spendAmountValue * winner.effectiveYield) / 100 : null;
  const rewardGapValue = runnerUp && spendAmountValue > 0
    ? (spendAmountValue * Math.max(0, winnerGuidanceYield - runnerGuidanceYield)) / 100
    : null;
  const perHundredReturn = winner.effectiveYield;
  const contextSlot = buildContextSlot(winner, privacyMode, spendAmountValue);
  const displayRewardGap = rewardGapValue != null
    ? privacyMode ? maskCurrencyText(formatExactCurrencyWithCents(rewardGapValue)) : formatExactCurrencyWithCents(rewardGapValue)
    : null;
  const displayWinnerReturn = winnerReturnValue != null
    ? privacyMode ? maskCurrencyText(formatExactCurrencyWithCents(winnerReturnValue)) : formatExactCurrencyWithCents(winnerReturnValue)
    : formatExactCurrencyWithCents(perHundredReturn);
  const displaySpendAmount = privacyMode ? maskCurrencyText(formatCompactCurrency(spendAmountValue)) : formatCompactCurrency(spendAmountValue);

  return (
    <Card
      style={{
        border: "none",
        borderRadius: 0,
        marginBottom: T.spacing.md,
        ...sectionOpenStyle(SECTION_TONES.primary, { gap: 16, padding: "18px 0 0" }),
      }}
    >
      <div style={{ display: "grid", gap: 16 }}>
        <div style={{ display: "grid", gap: 14, alignItems: "start" }}>
          <div style={{ minWidth: 0, display: "grid", gap: 12 }}>
            <div style={{ display: "grid", gap: 6, minWidth: 0 }}>
              <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto", alignItems: "center", gap: 8 }}>
                <div style={eyebrowStyle()}>
                  Best card for
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "auto 44px", alignItems: "start", justifyContent: "end", gap: 6, flexShrink: 0 }}>
                  <div style={{ display: "grid", justifyItems: "end", gap: 4 }}>
                    <span style={{ minHeight: 22, padding: "0 6px", borderRadius: 999, border: `1px solid ${T.accent.primary}24`, color: T.accent.primary, display: "inline-flex", alignItems: "center", fontSize: 8.5, fontWeight: 900, whiteSpace: "nowrap" }}>
                      {formatMatchSourceLabel(matchSource)}
                    </span>
                    <CatalogFreshnessPill cards={cards} micro />
                  </div>
                  <button
                    type="button"
                    aria-label="Dismiss best card result"
                    onClick={onDismiss}
                    style={{
                      width: 44,
                      minWidth: 44,
                      height: 44,
                      minHeight: 44,
                      borderColor: T.border.subtle,
                      borderStyle: "solid",
                      borderWidth: "1px 0",
                      borderRadius: 0,
                      background: "transparent",
                      color: T.text.secondary,
                      display: "inline-flex",
                      alignItems: "center",
                      justifyContent: "center",
                      cursor: "pointer",
                    }}
                  >
                    <X size={15} />
                  </button>
                </div>
              </div>
              <div style={{ fontSize: isNarrowPhone ? 30 : 36, fontWeight: 950, color: T.text.primary, fontFamily: T.font.display, letterSpacing: "-0.02em", lineHeight: 1 }}>
                {resolvedCategoryLabel || "Selected category"}
              </div>
              {resolvedMerchantLabel && resolvedMerchantLabel !== resolvedCategoryLabel ? (
                <div style={{ fontSize: 11.5, color: T.text.secondary, lineHeight: 1.4 }}>
                  Based on {resolvedMerchantLabel}
                </div>
              ) : null}
              {showYtdRewardsContext ? (
                <div style={{ fontSize: 11, color: T.accent.emerald, lineHeight: 1.4, fontWeight: 750 }}>
                  Catalyst has tracked {displayYtdRewardsLabel} in YTD known-card rewards.
                </div>
              ) : null}
            </div>

            <div style={{ display: "grid", alignItems: "center", gap: 12 }}>
              <div style={{ minWidth: 0, display: "grid", gridTemplateColumns: "auto minmax(0, 1fr)", gap: 11, alignItems: "center" }}>
                <BrandMark
                  identifier={winner.issuer || winner.institution || winner.name}
                  kind="issuer"
                  size="md"
                  fallback={winner.institution || winner.name}
                  imageFit="contain"
                  imageLoading="eager"
                  imagePadding={0}
                  style={{
                    width: isNarrowPhone ? 38 : 40,
                    height: isNarrowPhone ? 38 : 40,
                    minWidth: isNarrowPhone ? 38 : 40,
                    minHeight: isNarrowPhone ? 38 : 40,
                    borderRadius: T.radius.sm,
                    border: "none",
                    background: "transparent",
                    boxShadow: "none",
                  }}
                />
                <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", minWidth: 0 }}>
                  <span style={{ fontSize: 11, fontWeight: 850, color: T.text.dim, fontFamily: T.font.mono, textTransform: "uppercase", letterSpacing: 0, whiteSpace: "nowrap" }}>
                    {winner.institution || "Credit Card"}
                  </span>
                  <span aria-hidden="true" style={{ color: T.text.dim, fontSize: 10 }}>·</span>
                  <span style={{ minWidth: 0, fontSize: 11, fontWeight: 850, color: T.text.primary, fontFamily: T.font.mono, lineHeight: 1.2 }}>
                    {displayWinnerLabel}
                  </span>
                  <span style={{ minHeight: 20, padding: "0 6px", borderRadius: 999, border: `1px solid ${T.accent.teal}24`, color: T.accent.teal, display: "inline-flex", alignItems: "center", fontSize: 8.5, fontWeight: 900, whiteSpace: "nowrap" }}>
                    <Check size={10} style={{ marginRight: 4 }} />
                    Best pick
                  </span>
                </div>
              </div>
            </div>
          </div>

          <div
            style={{
              display: "grid",
              gridTemplateColumns: isNarrowPhone ? "minmax(0, 1fr)" : "220px minmax(0, 210px)",
              alignItems: "center",
              rowGap: isNarrowPhone ? 14 : 0,
              justifyContent: "center",
              justifyItems: "center",
              columnGap: isNarrowPhone ? 18 : 28,
            }}
          >
            <BestCardFace card={winner} label={displayWinnerLabel} compact={isNarrowPhone} />
            <div style={{ minWidth: 0, width: "100%", textAlign: "center" }}>
              <HeroMetric
                label={EARNED_NOW_LABEL}
                value={winnerValueLabel}
                support={buildHeroSupport(winner, resolvedCategory)}
                size={isNarrowPhone ? "md" : "lg"}
                gradient
                emphasis="high"
              />
              {winner.cardIncentiveProjection || winner.signupBonusProjection ? (
                <div style={{ display: "flex", justifyContent: "center", marginTop: 8 }}>
                  <Badge variant="purple" size="sm">
                    {winner.signupBonusProjection ? "Contingent Guidance Modeled" : "Projection Shown Separately"}
                  </Badge>
                </div>
              ) : null}
            </div>
          </div>
        </div>

        <div data-best-card-result-stats="true" style={{ display: "grid", gridTemplateColumns: isNarrowPhone ? "1fr" : "repeat(3, minmax(0, 1fr))", gap: 8 }}>
          <div
            style={{
              ...sectionMetricCellStyle(winnerEdge > 0 ? SECTION_TONES.cash : SECTION_TONES.neutral),
              borderTop: `1px solid ${winnerEdge > 0 ? T.status.green : T.border.subtle}`,
            }}
          >
            <div style={{ color: T.text.dim, fontSize: T.type.xs.fontSize, fontWeight: 850, lineHeight: T.type.xs.lineHeight, textTransform: "uppercase", letterSpacing: 0, fontFamily: T.font.mono }}>
              Lead over backup
            </div>
            <div style={{ marginTop: 6, color: winnerEdge > 0 ? T.status.green : T.text.primary, fontFamily: T.font.mono, fontSize: 15, fontWeight: 950, lineHeight: 1, fontVariantNumeric: "tabular-nums" }}>
              {runnerUp ? `+${winnerEdge.toFixed(1)} pts${projectionAffectsGuidance ? " projected" : ""}` : "Only option"}
            </div>
            <div style={{ marginTop: 5, color: T.text.dim, fontSize: T.type.xs.fontSize, lineHeight: 1.35 }}>
              {runnerUp ? displayRewardGap != null ? projectionAffectsGuidance
                ? `About ${displayRewardGap} more in combined guidance. Conditional projections are modeled separately and are not earned now.`
                : `About ${displayRewardGap} more than ${runnerUpLabel || formatTightCardLabel(runnerUp.name) || runnerUp.name} on this purchase.`
              : `${runnerUpLabel || formatTightCardLabel(runnerUp.name) || runnerUp.name} is next in line.` : "No second card in this wallet."}
            </div>
          </div>
          <button
            type="button"
            data-best-card-estimated-return-cell="true"
            onClick={() => focusSpendInput(spendInputRef)}
            style={{
              ...sectionMetricCellStyle(winnerReturnValue != null ? SECTION_TONES.primary : SECTION_TONES.neutral),
              appearance: "none",
              borderColor: winnerReturnValue != null ? T.accent.primary : T.border.subtle,
              borderStyle: "solid",
              borderWidth: "1px 0 0",
              background: "transparent",
              color: "inherit",
              cursor: "pointer",
              textAlign: "left",
              width: "100%",
              // Global button styles (flex + centering) lay children out in a
              // row; match the stacked, left-aligned flow of the sibling cells.
              display: "grid",
              justifyItems: "start",
              justifyContent: "stretch",
              fontFamily: "inherit",
            }}
          >
            <div style={{ color: T.text.dim, fontSize: T.type.xs.fontSize, fontWeight: 850, lineHeight: T.type.xs.lineHeight, textTransform: "uppercase", letterSpacing: 0, fontFamily: T.font.mono }}>
              {EARNED_NOW_LABEL}
            </div>
            <div style={{ marginTop: 6, color: winnerReturnValue != null ? T.accent.primary : T.text.primary, fontFamily: T.font.mono, fontSize: 15, fontWeight: 950, lineHeight: 1, fontVariantNumeric: "tabular-nums" }}>
              {displayWinnerReturn}
            </div>
            <div style={{ marginTop: 5, color: T.text.dim, fontSize: T.type.xs.fontSize, lineHeight: 1.35 }}>
              {winnerReturnValue != null ? `On a ${displaySpendAmount} purchase.` : "per $100 spent, add an amount below for exact dollars."}
            </div>
          </button>
          <div
            style={{
              ...sectionMetricCellStyle(contextSlot.tone),
              borderTop: `1px solid ${contextSlot.tone}`,
            }}
          >
            <div style={{ color: T.text.dim, fontSize: T.type.xs.fontSize, fontWeight: 850, lineHeight: T.type.xs.lineHeight, textTransform: "uppercase", letterSpacing: 0, fontFamily: T.font.mono }}>
              {contextSlot.label}
            </div>
            <div style={{ marginTop: 6, color: contextSlot.tone === SECTION_TONES.primary ? T.accent.primary : T.status.green, fontFamily: T.font.mono, fontSize: 15, fontWeight: 950, lineHeight: 1.15, fontVariantNumeric: "tabular-nums" }}>
              {contextSlot.value}
            </div>
            <div style={{ marginTop: 5, color: T.text.dim, fontSize: T.type.xs.fontSize, lineHeight: 1.35 }}>
              {contextSlot.detail}
            </div>
          </div>
        </div>
      </div>
    </Card>
  );
}
