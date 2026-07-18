import { useEffect, useMemo, useState, type RefObject } from "react";
import { createPortal } from "react-dom";

import type { Card, Renewal } from "../../../types/index.js";
import { getShortCardLabel } from "../../cards.js";
import BrandMark from "../../components/BrandMark.js";
import { BadgePercent, Check, CreditCard, Link2, ListOrdered, Search, X } from "../../icons";
import RewardCardVisual from "../../RewardCardVisual.js";
import { usePrivacyMode } from "../../privacyDisplay.js";
import type { RenewalLedgerTransactionMatch } from "../../renewalLedgerLinks/types.js";
import { isConfirmedSpendEligible } from "../../renewalLedgerLinks/normalize.js";
import ExpenseLinkSection from "./ExpenseLinkSection.js";
import TransactionReviewSection from "./TransactionReviewSection";
import TransactionReviewSummary from "./TransactionReviewSummary";
import { formatRewardRate, getCategoryLabel, getNormalizedCategoryKey } from "./helpers";
import type { DrawerGestureHandlers } from "./FilterPickerDrawer";
import type { MerchantCategoryRuleMatchMode } from "./merchantCategoryRules";
import type { TransactionRecord } from "./types";

interface TransactionReviewDrawerProps {
  drawerRef: RefObject<HTMLElement | null>;
  transaction: TransactionRecord;
  categoryOptions: string[];
  cardGroups: Array<{ label: string; cards: Card[] }>;
  activeCreditCards: Card[];
  renewals?: Renewal[];
  expenseMatch?: RenewalLedgerTransactionMatch | null;
  expenseLinksLoading?: boolean;
  paymentCardSearch: string;
  setPaymentCardSearch: (value: string) => void;
  onClose: () => void;
  onSaveCategoryRule: (transaction: TransactionRecord, category: string, matchMode: MerchantCategoryRuleMatchMode) => void | Promise<void>;
  onOverrideTransactionLink: (transaction: TransactionRecord, override: { linkedCardId?: string | null; linkedBankAccountId?: string | null }) => void | Promise<void>;
  onSaveExpenseLink?: (transaction: TransactionRecord, renewalId: string | null, futureMatchingApproved: boolean) => void | Promise<void>;
  onCreateExpense?: (transaction: TransactionRecord) => void;
  gestureHandlers: DrawerGestureHandlers;
}

export function TransactionReviewDrawer({
  drawerRef,
  transaction,
  categoryOptions,
  cardGroups,
  activeCreditCards,
  renewals = [],
  expenseMatch = null,
  expenseLinksLoading = false,
  paymentCardSearch,
  setPaymentCardSearch,
  onClose,
  onSaveCategoryRule,
  onOverrideTransactionLink,
  onSaveExpenseLink = () => undefined,
  onCreateExpense = () => undefined,
  gestureHandlers,
}: TransactionReviewDrawerProps) {
  const privacyMode = usePrivacyMode();
  const rewardComparison = transaction.rewardComparison;
  const currentCategory = getNormalizedCategoryKey(transaction.category, transaction.description);
  const [selectedCategory, setSelectedCategory] = useState(currentCategory);
  const [matchMode, setMatchMode] = useState<MerchantCategoryRuleMatchMode>("contains");
  const [saveMerchantRule, setSaveMerchantRule] = useState(false);
  const [selectedLink, setSelectedLink] = useState({
    linkedCardId: transaction.linkedCardId || null,
    linkedBankAccountId: transaction.linkedBankAccountId || null,
  });
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const currentExpenseId = expenseMatch?.state === "linked" ? expenseMatch.renewalId : null;
  const [selectedExpenseId, setSelectedExpenseId] = useState<string | null>(currentExpenseId);
  const [futureMatchingApproved, setFutureMatchingApproved] = useState(false);
  const [expandedSection, setExpandedSection] = useState<"recurring" | "category" | "payment" | null>("recurring");
  const availableCategories = useMemo(
    () => Array.from(new Set([currentCategory, ...categoryOptions].filter(Boolean))).sort(),
    [categoryOptions, currentCategory]
  );

  useEffect(() => {
    setSelectedCategory(currentCategory);
    setMatchMode("contains");
    setSaveMerchantRule(false);
    setSelectedLink({
      linkedCardId: transaction.linkedCardId || null,
      linkedBankAccountId: transaction.linkedBankAccountId || null,
    });
    setSaving(false);
    setSaveError(null);
    setSelectedExpenseId(currentExpenseId);
    setFutureMatchingApproved(false);
    setExpandedSection("recurring");
  }, [currentCategory, currentExpenseId, transaction.id, transaction.linkedBankAccountId, transaction.linkedCardId]);

  useEffect(() => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const drawer = drawerRef.current;
    const focusableSelector = "button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])";
    window.requestAnimationFrame(() => drawer?.querySelector<HTMLElement>(focusableSelector)?.focus());
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== "Tab" || !drawer) return;
      const focusable = [...drawer.querySelectorAll<HTMLElement>(focusableSelector)];
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      previousFocus?.focus();
    };
  }, [drawerRef, onClose]);

  const linkChanged =
    (selectedLink.linkedCardId || null) !== (transaction.linkedCardId || null)
    || (selectedLink.linkedBankAccountId || null) !== (transaction.linkedBankAccountId || null);
  const expenseChanged = selectedExpenseId !== currentExpenseId || (Boolean(selectedExpenseId) && futureMatchingApproved);
  const canSave = saveMerchantRule || linkChanged || expenseChanged;
  const selectedExpenseName = selectedExpenseId
    ? renewals.find((renewal) => renewal.id === selectedExpenseId)?.name
    : null;
  const suggestedExpenseName = expenseMatch?.renewalId
    ? renewals.find((renewal) => renewal.id === expenseMatch.renewalId)?.name
    : null;
  const recurringSummary = selectedExpenseName
    ? String(selectedExpenseName)
    : expenseMatch?.state === "suggested" && suggestedExpenseName
      ? `Suggested · ${suggestedExpenseName}`
      : expenseMatch?.state === "estimated" && suggestedExpenseName
        ? `Possible · ${suggestedExpenseName}`
        : expenseMatch?.state === "excluded"
          ? "Excluded"
          : "Not linked";
  const selectedPaymentCard = selectedLink.linkedCardId
    ? activeCreditCards.find((card) => String(card.id) === selectedLink.linkedCardId)
    : null;
  const paymentSummary = selectedPaymentCard
    ? getShortCardLabel(activeCreditCards, selectedPaymentCard) || selectedPaymentCard.nickname || selectedPaymentCard.name || "Selected card"
    : selectedLink.linkedBankAccountId
      ? transaction.accountName || "Bank account"
      : "Automatic matching";
  const toggleSection = (section: "recurring" | "category" | "payment") => {
    setExpandedSection((current) => current === section ? null : section);
  };

  const handleSave = async () => {
    if (!canSave || saving) return;
    setSaving(true);
    setSaveError(null);
    try {
      await Promise.all([
        saveMerchantRule ? onSaveCategoryRule(transaction, selectedCategory, matchMode) : Promise.resolve(),
        linkChanged ? onOverrideTransactionLink(transaction, selectedLink) : Promise.resolve(),
        expenseChanged ? onSaveExpenseLink(transaction, selectedExpenseId, futureMatchingApproved) : Promise.resolve(),
      ]);
      onClose();
    } catch {
      setSaveError("Catalyst could not save these changes.");
      setSaving(false);
    }
  };

  const drawer = (
    <div className="txn-payment-drawer-backdrop txn-transaction-review-backdrop" onMouseDown={event => event.stopPropagation()} onTouchStart={event => event.stopPropagation()} onTouchMove={event => event.stopPropagation()} onTouchEnd={event => event.stopPropagation()}>
      <section
        ref={drawerRef}
        className="txn-payment-drawer txn-transaction-review-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="transaction-review-title"
        aria-describedby="transaction-review-description"
        onMouseDown={event => event.stopPropagation()}
        onTouchStart={gestureHandlers.stopTouchPropagation}
        onTouchMove={gestureHandlers.stopTouchPropagation}
        onTouchEnd={gestureHandlers.stopTouchPropagation}
      >
        <div className="txn-payment-drawer-swipe-surface" aria-label="Swipe down from the drawer header to close" onTouchStart={gestureHandlers.onTouchStart} onTouchMove={gestureHandlers.onTouchMove} onTouchEnd={event => gestureHandlers.onDragEnd(event, onClose)}>
          <div className="txn-payment-drawer-drag-zone"><div className="txn-payment-drawer-grabber" /></div>
          <div className="txn-payment-drawer-header">
            <div>
              <span className="txn-filter-kicker">Ledger details</span>
              <h3 id="transaction-review-title">Review Transaction</h3>
              <p id="transaction-review-description">Set its category, payment method, or recurring expense link.</p>
            </div>
            <button type="button" className="txn-payment-drawer-close" aria-label="Cancel transaction review" onClick={onClose}>
              <X size={18} />
            </button>
          </div>
        </div>

        <div className="txn-transaction-review-body">
          <TransactionReviewSummary transaction={transaction} />

          <TransactionReviewSection
            id="transaction-review-recurring"
            title="Recurring expense"
            summary={recurringSummary}
            icon={<Link2 size={18} />}
            expanded={expandedSection === "recurring"}
            onToggle={() => toggleSection("recurring")}
          >
            <ExpenseLinkSection
              renewals={renewals}
              match={expenseMatch}
              selectedRenewalId={selectedExpenseId}
              futureMatchingApproved={futureMatchingApproved}
              onSelectedRenewalIdChange={setSelectedExpenseId}
              onFutureMatchingApprovedChange={setFutureMatchingApproved}
              onCreateExpense={() => onCreateExpense(transaction)}
              loading={expenseLinksLoading}
              disabledReason={isConfirmedSpendEligible(transaction) ? null : transaction.pending ? "Pending charges can be linked after they post." : "Credits, transfers, payments, and zero-value rows cannot be linked as spending."}
            />
          </TransactionReviewSection>

          <TransactionReviewSection
            id="transaction-review-category"
            title="Category"
            summary={`${getCategoryLabel(selectedCategory)}${saveMerchantRule ? " · Merchant rule on" : ""}`}
            icon={<ListOrdered size={18} />}
            expanded={expandedSection === "category"}
            onToggle={() => toggleSection("category")}
          >
            <div className="txn-review-category-panel">
              <div className="txn-date-range-grid">
                <label className="txn-date-field">
                  <span>Category</span>
                  <select value={selectedCategory} onChange={event => { setSelectedCategory(event.target.value); setSaveMerchantRule(true); }}>
                    {availableCategories.map(category => (
                      <option value={category} key={category}>{getCategoryLabel(category)}</option>
                    ))}
                  </select>
                </label>
                <label className="txn-date-field">
                  <span>Match</span>
                  <select value={matchMode} onChange={event => { setMatchMode(event.target.value === "exact" ? "exact" : "contains"); setSaveMerchantRule(true); }}>
                    <option value="contains">Contains</option>
                    <option value="exact">Exact</option>
                  </select>
                </label>
              </div>
              <button type="button" className="txn-filter-select-button" data-active={String(saveMerchantRule)} aria-pressed={saveMerchantRule} onClick={() => setSaveMerchantRule(current => !current)}>
                <span><strong>Apply Merchant Rule</strong><small>Also updates existing and future matching transactions</small></span>
                {saveMerchantRule && <Check size={16} />}
              </button>
            </div>
          </TransactionReviewSection>

          {rewardComparison && (
            <TransactionReviewSection
              id="transaction-review-payment"
              title="Payment method"
              summary={paymentSummary}
              icon={<CreditCard size={18} />}
              expanded={expandedSection === "payment"}
              onToggle={() => toggleSection("payment")}
            >
              <div className="txn-review-payment-insight">
                <span>Best available</span>
                <strong>{transaction.optimalCard?.name || "No card match"} · {formatRewardRate(rewardComparison.optimalYield)}</strong>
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
                  data-active={String(Boolean(selectedLink.linkedBankAccountId && !selectedLink.linkedCardId))}
                  onClick={() => setSelectedLink({ linkedCardId: null, linkedBankAccountId: transaction.linkedBankAccountId || "manual-bank" })}
                >
                  <BrandMark identifier={transaction.institution || transaction.accountName || "Bank Account"} kind="institution" size="sm" fallback={transaction.accountName || "Bank Account"} />
                  <span><strong>Use Bank Account</strong><small>{transaction.accountName || "Debit or cash transaction"}</small></span>
                  {selectedLink.linkedBankAccountId && !selectedLink.linkedCardId && <Check size={17} />}
                </button>
                <button
                  type="button"
                  className="txn-payment-option"
                  data-active={String(!selectedLink.linkedCardId && !selectedLink.linkedBankAccountId)}
                  onClick={() => setSelectedLink({ linkedCardId: null, linkedBankAccountId: null })}
                >
                  <BadgePercent size={18} />
                  <span><strong>Auto Match</strong><small>Let Catalyst use the linked account</small></span>
                  {!selectedLink.linkedCardId && !selectedLink.linkedBankAccountId && <Check size={17} />}
                </button>
              </div>

              <div className="txn-payment-card-list">
                {cardGroups.length ? (
                  cardGroups.map(group => (
                    <div className="txn-payment-card-group" key={group.label}>
                      <div className="txn-payment-card-group-label">{group.label}</div>
                      {group.cards.map(cardOption => {
                        const cardId = String(cardOption.id);
                        const isActive = selectedLink.linkedCardId === cardId;
                        const cardMask = privacyMode ? null : cardOption.last4 || cardOption.mask;
                        return (
                          <button type="button" className="txn-payment-card-choice" data-active={String(isActive)} key={cardId} onClick={() => setSelectedLink({ linkedCardId: cardId, linkedBankAccountId: null })}>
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
            </TransactionReviewSection>
          )}
        </div>

        <div className="txn-transaction-review-footer">
          {saveError ? (
            <div role="status" aria-live="polite" className="txn-review-save-error">
              <strong>Couldn&apos;t save.</strong>
              <span>Your selections are still here.</span>
            </div>
          ) : null}
          <button type="button" className="txn-transaction-review-cancel" onClick={onClose}>Cancel</button>
          <button type="button" className="txn-transaction-review-save" disabled={!canSave || saving} onClick={() => void handleSave()}>
            {saving ? "Saving…" : saveError ? "Try again" : "Save changes"}
          </button>
        </div>
      </section>
    </div>
  );

  return typeof document === "undefined" ? drawer : createPortal(drawer, document.body);
}
