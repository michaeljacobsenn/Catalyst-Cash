import { PROJECTED_MATCH_LABEL } from "../../cardIncentiveRecommendation.js";
import { T } from "../../constants.js";
import BrandMark from "../../components/BrandMark.js";
import FinancialRow from "../../components/FinancialRow.js";
import { BadgePercent, Edit3, Trash2 } from "../../icons";
import { maskCurrencyText, usePrivacyMode } from "../../privacyDisplay.js";
import {
  formatMoney,
  formatTransactionTime,
  getCategoryLabel,
  getCategoryMeta,
  getPeerTransferDisplayName,
  isPeerTransferLikeTransaction,
  shouldHighlightProjectedIncentiveOpportunity,
  shouldHighlightRewardMiss,
} from "./helpers";
import type { IconComponent, TransactionRecord, TransactionRewardComparison } from "./types";

function getMatchBadgeTone(confidence: TransactionRewardComparison["usedCardMatchConfidence"]) {
  if (confidence === "bank") {
    return {
      color: T.accent.copper,
      background: T.accent.copperDim,
      borderColor: T.accent.copper,
    };
  }

  if (confidence === "high") {
    return {
      color: T.status.green,
      background: T.status.greenDim,
      borderColor: T.status.green,
    };
  }

  if (confidence === "medium") {
    return {
      color: T.status.amber,
      background: T.status.amberDim,
      borderColor: T.status.amber,
    };
  }

  return {
    color: T.status.red,
    background: T.status.redDim,
    borderColor: T.status.red,
  };
}

function getRewardCalloutLabel(confidence: TransactionRewardComparison["usedCardMatchConfidence"]) {
  if (confidence === "bank") return "Use card";
  if (confidence === "none" || confidence === "low") return "Check payment";
  return "Better card";
}

export interface TransactionRowProps {
  txn: TransactionRecord;
  animationDelay: string;
  categoryIconMap: Record<string, IconComponent>;
  isReviewing: boolean;
  onToggleReview: () => void;
  onRemove?: ((txn: TransactionRecord) => void) | undefined;
}

export function TransactionRow({
  txn,
  animationDelay,
  categoryIconMap,
  isReviewing,
  onToggleReview,
  onRemove,
}: TransactionRowProps) {
  const privacyMode = usePrivacyMode();
  const meta = getCategoryMeta(txn.category, categoryIconMap, txn.description);
  const categoryLabel = getCategoryLabel(txn.category, txn.description);
  const matchTone = getMatchBadgeTone(txn.rewardComparison?.usedCardMatchConfidence);
  const fallbackTitle = txn.description || txn.name || "Transaction";
  const isPeerTransfer = isPeerTransferLikeTransaction(txn);
  const title = isPeerTransfer ? getPeerTransferDisplayName(txn, fallbackTitle) : fallbackTitle;
  const brandIdentifier = txn.merchantBrand || (isPeerTransfer ? "" : title);
  const brandDomain = !isPeerTransfer || txn.merchantBrand ? txn.merchantWebsite : null;
  const shouldShowRewardCallout = !txn.isCredit && Boolean(txn.optimalCard) && shouldHighlightRewardMiss(txn.rewardComparison);
  const deltaRewardText = shouldShowRewardCallout
    ? Number(txn.rewardComparison?.incrementalRewardValue || 0).toLocaleString("en-US", { style: "currency", currency: "USD" })
    : null;
  const displayDeltaRewardText = deltaRewardText && privacyMode ? maskCurrencyText(deltaRewardText) : deltaRewardText;
  const shouldShowProjectedMatch = !txn.isCredit && shouldHighlightProjectedIncentiveOpportunity(txn.rewardComparison);
  const projectedMatchText = Number(txn.rewardComparison?.projectedOptimalMatchValue || 0).toLocaleString("en-US", { style: "currency", currency: "USD" });
  const earnedNowText = Number(txn.rewardComparison?.optimalRewardValue || 0).toLocaleString("en-US", { style: "currency", currency: "USD" });
  const displayProjectedMatchText = privacyMode ? maskCurrencyText(projectedMatchText) : projectedMatchText;
  const displayEarnedNowText = privacyMode ? maskCurrencyText(earnedNowText) : earnedNowText;

  const visual = (
    <BrandMark
      identifier={brandIdentifier}
      kind="merchant"
      size="md"
      fallback={title}
      domain={brandDomain}
      allowBrandGlyphs={!isPeerTransfer || Boolean(txn.merchantBrand)}
      genericFallbackMode="bill"
      style={{ width: 34, height: 34, minWidth: 34, minHeight: 34, borderRadius: 999, marginTop: 0, background: meta.bg, color: meta.color }}
    />
  );

  const titleNode = (
    <div style={{ display: "flex", flexDirection: "column", justifyContent: "center", gap: 3, minWidth: 0 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
        <span
          style={{
            fontSize: 12.5,
            fontWeight: 760,
            color: T.text.primary,
            whiteSpace: "nowrap",
            overflow: "hidden",
            textOverflow: "ellipsis",
          }}
        >
          {title}
        </span>
        {txn.pending && (
          <span
            className="txn-pending-badge"
            style={{
              fontSize: 9,
              fontWeight: 800,
              color: T.status.amber,
              background: T.status.amberDim,
              padding: "2px 6px",
              borderRadius: 6,
              letterSpacing: "0.04em",
              textTransform: "uppercase",
              flexShrink: 0,
            }}
          >
            PENDING
          </span>
        )}
      </div>
      <div
        style={{
          fontSize: 10.5,
          color: T.text.dim,
          display: "flex",
          alignItems: "center",
          gap: 4,
          minWidth: 0,
          lineHeight: 1.15,
        }}
      >
        <span style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
          {txn.accountName || txn.institution}
        </span>
        {txn.category && (
          <>
            <span style={{ opacity: 0.4 }}>·</span>
            <span
              style={{
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
              }}
            >
              {categoryLabel}
            </span>
            <button
              type="button"
              onClick={onToggleReview}
              aria-label={`Edit category for ${title}`}
              title="Edit category rule"
              style={{
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                width: 18,
                height: 18,
                minWidth: 18,
                minHeight: 18,
                border: "none",
                borderRadius: 999,
                background: isReviewing ? T.accent.primaryDim : "transparent",
                color: isReviewing ? T.accent.primary : T.text.dim,
                cursor: "pointer",
                padding: 0,
                flexShrink: 0,
              }}
            >
              <Edit3 size={11} />
            </button>
          </>
        )}
        {txn.linkedRenewalName ? (
          <>
            <span style={{ opacity: 0.4 }}>·</span>
            <span aria-label={`Linked recurring expense ${txn.linkedRenewalName}`} style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", color: T.accent.primary }}>
              {txn.linkedRenewalName}
            </span>
          </>
        ) : null}
      </div>
    </div>
  );

  const value = (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 2, flexShrink: 0, minWidth: 72, marginTop: 0 }}>
      <span
        style={{
          fontSize: 13,
          fontWeight: 820,
          fontVariantNumeric: "tabular-nums",
          color: txn.isCredit ? T.status.green : T.text.primary,
        }}
      >
        {privacyMode ? maskCurrencyText(formatMoney(txn.amount, !!txn.isCredit)) : formatMoney(txn.amount, !!txn.isCredit)}
      </span>
      {formatTransactionTime(txn.date) && (
        <span style={{ fontSize: 10, color: T.text.dim, fontFamily: T.font.mono }}>
          {formatTransactionTime(txn.date)}
        </span>
      )}
      {onRemove && (
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            onRemove(txn);
          }}
          aria-label={`Remove transaction ${title}`}
          title="Remove from ledger"
          style={{
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "flex-end",
            gap: 4,
            minHeight: 18,
            padding: "0",
            border: "none",
            borderRadius: 0,
            background: "transparent",
            color: T.status.red,
            cursor: "pointer",
            fontSize: 9,
            fontWeight: 850,
            letterSpacing: "0.04em",
            textTransform: "uppercase",
            opacity: 0.78,
            lineHeight: 1,
          }}
        >
          <Trash2 size={10} strokeWidth={2.3} />
          Remove
        </button>
      )}
    </div>
  );

  return (
    <FinancialRow
      className="txn-row"
      visual={visual}
      title={titleNode}
      value={value}
      gridStyle={{ gridTemplateColumns: "34px minmax(0, 1fr) auto", columnGap: 10, rowGap: 2, alignItems: "center" }}
      visualStyle={{ alignSelf: "center" }}
      titleStyle={{ gridRow: "1 / 3", alignSelf: "center" }}
      valueStyle={{ gridRow: "1 / 3", alignSelf: "center" }}
      style={{
        padding: "10px 16px",
        border: 0,
        borderRadius: 0,
        borderBottom: `1px solid ${T.border.subtle}`,
        background: "transparent",
        boxShadow: "none",
        transform: "none",
        animationDelay,
      }}
    >
        {shouldShowProjectedMatch && txn.optimalCard && txn.rewardComparison ? (
          <div style={{ marginTop: 5, padding: "7px", borderTop: `1px solid ${T.accent.purple}30`, borderBottom: `1px solid ${T.accent.purple}22`, display: "grid", gap: 3 }}>
            <div style={{ color: T.accent.purple, fontSize: 10, fontWeight: 900, lineHeight: 1.35 }}>
              {PROJECTED_MATCH_LABEL}: +{displayProjectedMatchText}
            </div>
            <div style={{ color: T.text.secondary, fontSize: 9.5, lineHeight: 1.4 }}>
              Earned now: {displayEarnedNowText}. Issuer-reported later; not realized until Confirmed received.
            </div>
          </div>
        ) : null}
        {shouldShowRewardCallout && txn.optimalCard && txn.rewardComparison && (
          <div style={{ marginTop: 5, display: "flex", flexDirection: "column", alignItems: "stretch", gap: 5 }}>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "minmax(0, 1fr) auto",
                  alignItems: "center",
                  gap: 6,
                  padding: "5px 7px",
                  borderRadius: 9,
                  border: `1px solid ${T.accent.primary}22`,
                  background: `${T.accent.primary}0D`,
                }}
              >
                <span
                  style={{
                    fontSize: 10,
                    fontWeight: 850,
                    color: T.accent.primary,
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 4,
                    minWidth: 0,
                    lineHeight: 1.2,
                  }}
                >
                  <BadgePercent size={10} style={{ flexShrink: 0 }} />
                  <span style={{ minWidth: 0, whiteSpace: "normal", overflowWrap: "break-word" }}>
                    {txn.optimalCard.name || "Best Card"} +{displayDeltaRewardText}
                  </span>
                </span>
                <div style={{ display: "inline-flex", alignItems: "center", gap: 6, justifySelf: "end", flexShrink: 0 }}>
                  <span
                    style={{
                      fontSize: 8.5,
                      fontWeight: 850,
                      color: matchTone.color,
                      background: matchTone.background,
                      border: `1px solid ${matchTone.borderColor}26`,
                      padding: "2px 6px",
                      borderRadius: 999,
                      textTransform: "uppercase",
                      letterSpacing: "0.035em",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {getRewardCalloutLabel(txn.rewardComparison.usedCardMatchConfidence)}
                  </span>
                  <button type="button"
                    onClick={onToggleReview}
                    aria-expanded={isReviewing}
                    title="Fix the card or bank account Catalyst matched to this transaction"
                    style={{
                      padding: "4px 8px",
                      minHeight: 24,
                      borderRadius: 999,
                      border: `1px solid ${isReviewing ? T.accent.primary : T.border.default}`,
                      background: isReviewing ? T.accent.primaryDim : T.bg.surface,
                      color: isReviewing ? T.accent.primary : T.text.secondary,
                      fontSize: 9.5,
                      fontWeight: 850,
                      cursor: "pointer",
                      lineHeight: 1,
                      whiteSpace: "nowrap",
                    }}
                  >
                    {isReviewing ? "Close" : "Set card"}
                  </button>
                </div>
              </div>
          </div>
        )}
    </FinancialRow>
  );
}
