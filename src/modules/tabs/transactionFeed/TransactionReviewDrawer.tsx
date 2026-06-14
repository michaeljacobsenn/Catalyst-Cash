import type React from "react";

import type { Card } from "../../../types/index.js";
import { getShortCardLabel } from "../../cards.js";
import BrandMark from "../../components/BrandMark.js";
import { BadgePercent, Check, Search, X } from "../../icons";
import RewardCardVisual from "../../RewardCardVisual.js";
import { formatRewardRate } from "./helpers";
import type { DrawerGestureHandlers } from "./FilterPickerDrawer";
import type { TransactionRecord } from "./types";

interface TransactionReviewDrawerProps {
  drawerRef: React.RefObject<HTMLElement | null>;
  transaction: TransactionRecord;
  cardGroups: Array<{ label: string; cards: Card[] }>;
  activeCreditCards: Card[];
  paymentCardSearch: string;
  setPaymentCardSearch: (value: string) => void;
  onClose: () => void;
  onOverrideTransactionLink: (transaction: TransactionRecord, override: { linkedCardId?: string | null; linkedBankAccountId?: string | null }) => void | Promise<void>;
  gestureHandlers: DrawerGestureHandlers;
}

export function TransactionReviewDrawer({
  drawerRef,
  transaction,
  cardGroups,
  activeCreditCards,
  paymentCardSearch,
  setPaymentCardSearch,
  onClose,
  onOverrideTransactionLink,
  gestureHandlers,
}: TransactionReviewDrawerProps) {
  const rewardComparison = transaction.rewardComparison;
  if (!rewardComparison) return null;

  return (
    <div className="txn-payment-drawer-backdrop" onMouseDown={event => event.stopPropagation()} onTouchStart={event => event.stopPropagation()} onTouchMove={event => event.stopPropagation()} onTouchEnd={event => event.stopPropagation()}>
      <section
        ref={drawerRef}
        className="txn-payment-drawer"
        aria-label="Select payment card"
        onMouseDown={event => event.stopPropagation()}
        onTouchStart={gestureHandlers.stopTouchPropagation}
        onTouchMove={gestureHandlers.stopTouchPropagation}
        onTouchEnd={gestureHandlers.stopTouchPropagation}
      >
        <div className="txn-payment-drawer-swipe-surface" aria-label="Swipe down from the drawer header to close" onTouchStart={gestureHandlers.onTouchStart} onTouchMove={gestureHandlers.onTouchMove} onTouchEnd={event => gestureHandlers.onDragEnd(event, onClose)}>
          <div className="txn-payment-drawer-drag-zone"><div className="txn-payment-drawer-grabber" /></div>
          <div className="txn-payment-drawer-header">
            <div>
              <span className="txn-filter-kicker">Payment Method</span>
              <h3>Select Payment Card</h3>
              <p>Set what paid for {transaction.description || transaction.name || "this transaction"} so rewards and account labels stay accurate.</p>
            </div>
            <button type="button" className="txn-payment-drawer-close" aria-label="Close payment card selector" onClick={onClose}>
              <X size={18} />
            </button>
          </div>
        </div>

        <div className="txn-payment-drawer-summary">
          <span>{transaction.accountName || transaction.institution || "Current source"}</span>
          <strong>Best available: {transaction.optimalCard?.name || "No card match"} · {formatRewardRate(rewardComparison.optimalYield)}</strong>
        </div>

        <div className="txn-payment-search">
          <Search size={17} />
          <input type="text" value={paymentCardSearch} onChange={event => setPaymentCardSearch(event.target.value)} placeholder="Search cards" autoComplete="off" />
          {paymentCardSearch && <button type="button" aria-label="Clear card search" onClick={() => setPaymentCardSearch("")}><X size={14} /></button>}
        </div>

        <div className="txn-payment-primary-actions">
          <button
            type="button"
            className="txn-payment-option"
            data-active={String(Boolean(transaction.linkedBankAccountId && !transaction.linkedCardId))}
            onClick={() => void onOverrideTransactionLink(transaction, { linkedCardId: null, linkedBankAccountId: transaction.linkedBankAccountId || "manual-bank" })}
          >
            <BrandMark identifier={transaction.institution || transaction.accountName || "Bank Account"} kind="institution" size="sm" fallback={transaction.accountName || "Bank Account"} />
            <span><strong>Use Bank Account</strong><small>{transaction.accountName || "Debit or cash transaction"}</small></span>
            {transaction.linkedBankAccountId && !transaction.linkedCardId && <Check size={17} />}
          </button>
          <button
            type="button"
            className="txn-payment-option"
            data-active={String(!transaction.linkedCardId && !transaction.linkedBankAccountId)}
            onClick={() => void onOverrideTransactionLink(transaction, { linkedCardId: null, linkedBankAccountId: null })}
          >
            <BadgePercent size={18} />
            <span><strong>Auto Match</strong><small>Let Catalyst use the linked account</small></span>
            {!transaction.linkedCardId && !transaction.linkedBankAccountId && <Check size={17} />}
          </button>
        </div>

        <div className="txn-payment-card-list">
          {cardGroups.length ? (
            cardGroups.map(group => (
              <div className="txn-payment-card-group" key={group.label}>
                <div className="txn-payment-card-group-label">{group.label}</div>
                {group.cards.map(cardOption => {
                  const cardId = String(cardOption.id);
                  const isActive = transaction.linkedCardId === cardId;
                  const cardMask = cardOption.last4 || cardOption.mask;
                  return (
                    <button type="button" className="txn-payment-card-choice" data-active={String(isActive)} key={cardId} onClick={() => void onOverrideTransactionLink(transaction, { linkedCardId: cardId, linkedBankAccountId: null })}>
                      <RewardCardVisual card={cardOption} size="mini" subtitle={cardMask ? `•••• ${cardMask}` : "Tracked"} style={{ width: 48, height: 30, borderRadius: 7, boxShadow: "none", flexShrink: 0 }} />
                      <span><strong>{getShortCardLabel(activeCreditCards, cardOption) || cardOption.nickname || cardOption.name}</strong><small>{cardMask ? `•••• ${cardMask}` : "Tracked card"}</small></span>
                      {isActive && <Check size={17} />}
                    </button>
                  );
                })}
              </div>
            ))
          ) : (
            <div className="txn-payment-empty">No cards match that search.</div>
          )}
        </div>
      </section>
    </div>
  );
}
