import type { Card as PortfolioCard } from "../../../types/index.js";
import type { CSSProperties } from "react";

import { buildCardSelectionGroups, getShortCardLabel } from "../../cards.js";
import { T } from "../../constants.js";
import { Check, CreditCard, Sparkles, Wallet } from "../../icons";
import {
  formatMoney,
  formatRewardRate,
  formatTransactionTime,
  getCategoryLabel,
  getCategoryMeta,
  shouldHighlightRewardMiss,
} from "./helpers";
import type { IconComponent, TransactionRecord, TransactionRewardComparison } from "./types";

function getMatchBadgeTone(confidence: TransactionRewardComparison["usedCardMatchConfidence"]) {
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

function truncateCardName(name?: string | null) {
  const safeName = name || "Best Card";
  return safeName.length > 18 ? `${safeName.substring(0, 15)}...` : safeName;
}

function getMatchLabel(confidence: TransactionRewardComparison["usedCardMatchConfidence"]) {
  if (confidence === "high") return "Card matched";
  if (confidence === "medium") return "Check card";
  if (confidence === "low") return "Low confidence";
  return "Card unknown";
}

export interface TransactionRowProps {
  txn: TransactionRecord;
  animationDelay: string;
  categoryIconMap: Record<string, IconComponent>;
  activeCreditCards: PortfolioCard[];
  isReviewing: boolean;
  onToggleReview: () => void;
  onOverrideLink: (
    txn: TransactionRecord,
    override: { linkedCardId?: string | null; linkedBankAccountId?: string | null }
  ) => void | Promise<void>;
}

export function TransactionRow({
  txn,
  animationDelay,
  categoryIconMap,
  activeCreditCards,
  isReviewing,
  onToggleReview,
  onOverrideLink,
}: TransactionRowProps) {
  const meta = getCategoryMeta(txn.category, categoryIconMap, txn.description);
  const categoryLabel = getCategoryLabel(txn.category, txn.description);
  const matchTone = getMatchBadgeTone(txn.rewardComparison?.usedCardMatchConfidence);
  const title = txn.description || txn.name || "Transaction";
  const shouldShowRewardCallout = !txn.isCredit && shouldHighlightRewardMiss(txn.rewardComparison);
  const usedRewardText = txn.rewardComparison?.actualRewardValue.toLocaleString("en-US", { style: "currency", currency: "USD" });
  const bestRewardText = txn.rewardComparison?.optimalRewardValue.toLocaleString("en-US", { style: "currency", currency: "USD" });
  const deltaRewardText = txn.rewardComparison?.incrementalRewardValue.toLocaleString("en-US", { style: "currency", currency: "USD" });
  const cardGroups = buildCardSelectionGroups(activeCreditCards, getShortCardLabel) as Array<{ label: string; cards: PortfolioCard[] }>;

  return (
    <div
      className="txn-row"
      style={{
        display: "flex",
        alignItems: "flex-start",
        gap: 12,
        padding: "14px 16px",
        borderBottom: `1px solid ${T.border.subtle}`,
        animationDelay,
      }}
    >
      <div
        style={{
          width: 36,
          height: 36,
          borderRadius: 11,
          background: meta.bg,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          flexShrink: 0,
          marginTop: 3,
        }}
      >
        {meta.icon && <meta.icon size={18} color={meta.color} strokeWidth={2} />}
      </div>

      <div style={{ flex: 1, minWidth: 0 }}>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 6,
          }}
        >
          <span
            style={{
              fontSize: 13,
              fontWeight: 700,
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
            fontSize: 11,
            color: T.text.dim,
            marginTop: 2,
            display: "flex",
            alignItems: "center",
            gap: 4,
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
            </>
          )}
        </div>
        {txn.optimalCard && txn.rewardComparison && !txn.isCredit && (
          <div style={{ marginTop: shouldShowRewardCallout ? 6 : 2, display: "flex", flexDirection: "column", alignItems: "stretch", gap: 7 }}>
            {shouldShowRewardCallout ? (
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 6,
                  flexWrap: "wrap",
                  padding: "6px 7px",
                  borderRadius: 11,
                  border: `1px solid ${T.accent.primary}22`,
                  background: `${T.accent.primary}0D`,
                }}
              >
                <span
                  style={{
                    fontSize: 10.5,
                    fontWeight: 850,
                    color: T.accent.primary,
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 4,
                    minWidth: 0,
                    lineHeight: 1.2,
                    flex: "1 1 145px",
                  }}
                >
                  <Sparkles size={10} />
                  <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {truncateCardName(txn.optimalCard.name)} +{deltaRewardText}
                  </span>
                </span>
                <span
                  style={{
                    fontSize: 8.5,
                    fontWeight: 850,
                    color: matchTone.color,
                    background: matchTone.background,
                    border: `1px solid ${matchTone.borderColor}26`,
                    padding: "3px 6px",
                    borderRadius: 999,
                    textTransform: "uppercase",
                    letterSpacing: "0.035em",
                    whiteSpace: "nowrap",
                  }}
                >
                  {getMatchLabel(txn.rewardComparison.usedCardMatchConfidence)}
                </span>
                <button type="button"
                  onClick={onToggleReview}
                  aria-expanded={isReviewing}
                  title="Fix the card or bank account Catalyst matched to this transaction"
                  style={{
                    padding: "3px 7px",
                    minHeight: 22,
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
            ) : null}
            {isReviewing && (
              <div
                style={{
                  marginTop: 1,
                  width: "100%",
                  padding: 12,
                  borderRadius: 14,
                  border: `1px solid ${T.border.default}`,
                  background: T.bg.surface,
                  display: "flex",
                  flexDirection: "column",
                  gap: 8,
                  boxShadow: "0 14px 28px rgba(0,0,0,0.18)",
                }}
              >
                <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 10 }}>
                  <div style={{ minWidth: 0 }}>
                    <span
                      style={{
                        display: "block",
                        fontSize: 10,
                        color: T.text.dim,
                        fontWeight: 800,
                        letterSpacing: "0.06em",
                        textTransform: "uppercase",
                      }}
                    >
                      Select payment card
                    </span>
                    <span style={{ display: "block", marginTop: 3, color: T.text.secondary, fontSize: 11, lineHeight: 1.35 }}>
                      Tell Catalyst what paid for this transaction.
                    </span>
                  </div>
                  <button type="button"
                    onClick={onToggleReview}
                    style={{
                      border: `1px solid ${T.border.default}`,
                      background: T.bg.card,
                      color: T.text.dim,
                      borderRadius: 10,
                      padding: "5px 9px",
                      fontSize: 10,
                      fontWeight: 800,
                      cursor: "pointer",
                      flexShrink: 0,
                    }}
                  >
                    Done
                  </button>
                </div>
                <div style={{ fontSize: 10, color: T.text.dim, lineHeight: 1.35 }}>
                  {txn.rewardComparison.usedCardMatched
                    ? `Estimated ${usedRewardText} with ${txn.rewardComparison.usedDisplayName}; best was ${bestRewardText} at ${formatRewardRate(txn.rewardComparison.optimalYield)}.`
                    : `Estimated ${usedRewardText} with ${txn.rewardComparison.usedDisplayName}; best was ${bestRewardText} at ${formatRewardRate(txn.rewardComparison.optimalYield)}.`}
                  {txn.rewardComparison.bestCardNotes ? ` ${txn.rewardComparison.bestCardNotes}` : ""}
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "1fr", gap: 6 }}>
                  <button type="button"
                    onClick={() => void onOverrideLink(txn, { linkedCardId: null, linkedBankAccountId: "manual-bank" })}
                    style={matchChoiceStyle(false)}
                  >
                    <Wallet size={12} />
                    Debit or bank
                  </button>
                  <button type="button"
                    onClick={() => void onOverrideLink(txn, { linkedCardId: null, linkedBankAccountId: null })}
                    style={matchChoiceStyle(!txn.linkedCardId && !txn.linkedBankAccountId)}
                  >
                    <Sparkles size={12} />
                    Auto match
                  </button>
                </div>
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "1fr",
                    gap: 6,
                    maxHeight: 230,
                    overflowY: "auto",
                    paddingRight: 2,
                  }}
                >
                  {cardGroups.map((group) => (
                    <div key={group.label} style={{ display: "grid", gap: 5 }}>
                      <div style={{ padding: "4px 2px 0", color: T.text.dim, fontSize: 9, fontWeight: 900, letterSpacing: "0.08em", textTransform: "uppercase" }}>
                        {group.label}
                      </div>
                      {group.cards.map((cardOption) => {
                        const cardId = String(cardOption.id);
                        const isActive = txn.linkedCardId === cardId;
                        return (
                          <button type="button"
                            key={cardId}
                            onClick={() => void onOverrideLink(txn, { linkedCardId: cardId, linkedBankAccountId: null })}
                            style={matchChoiceStyle(isActive)}
                          >
                            {isActive ? <Check size={12} /> : <CreditCard size={12} />}
                            <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis" }}>
                              {getShortCardLabel(activeCreditCards, cardOption) || cardOption.nickname || cardOption.name}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 4, flexShrink: 0, minWidth: 74, marginTop: 4 }}>
        <span
          style={{
            fontSize: 13.5,
            fontWeight: 800,
            fontVariantNumeric: "tabular-nums",
            color: txn.isCredit ? T.status.green : T.text.primary,
          }}
        >
          {formatMoney(txn.amount, !!txn.isCredit)}
        </span>
        {formatTransactionTime(txn.date) && (
          <span style={{ fontSize: 10, color: T.text.dim, fontFamily: T.font.mono }}>
            {formatTransactionTime(txn.date)}
          </span>
        )}
      </div>
    </div>
  );
}

function matchChoiceStyle(active: boolean): CSSProperties {
  return {
    minWidth: 0,
    minHeight: 36,
    padding: "7px 10px",
    borderRadius: 10,
    border: `1px solid ${active ? `${T.accent.primary}66` : T.border.default}`,
    background: active ? T.accent.primaryDim : T.bg.card,
    color: active ? T.accent.primary : T.text.secondary,
    fontSize: 10,
    fontWeight: 800,
    cursor: "pointer",
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "flex-start",
    gap: 5,
    lineHeight: 1.15,
    textAlign: "left",
  };
}
