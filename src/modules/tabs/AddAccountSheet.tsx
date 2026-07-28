// ADD ACCOUNT SHEET — Unified bottom sheet for adding accounts
// Extracted from CardPortfolioTab.jsx for maintainability.
import { useRef, useState } from "react";
import type { Card, IssuerCardCatalog } from "../../types/index.js";
import { createPortal } from "react-dom";
import SearchableSelect from "../SearchableSelect.js";
import { getBankNames, getBankProducts } from "../bankCatalog.js";
import { getCardProductDisplayName } from "../cards.js";
import {
  bindCurrentCatalogAnnualFee,
  normalizeCardAnnualFeeProvenance,
  setUserConfirmedAnnualFee,
} from "../cardAnnualFeeProvenance.js";
import { T } from "../constants.js";
import DatePickerField from "../DatePickerField.js";
import { COLLECTION_STATUS_OPTIONS, DEBT_TYPE_OPTIONS, isCollectionsDebtType } from "../debtTypes.js";
import { haptic } from "../haptics.js";
import { ArrowLeft } from "../icons";
import { getIssuerCards, getPinnedForIssuer } from "../issuerCards.js";
import {
  MANUAL_BANK_APY_ERROR,
  MANUAL_BANK_BALANCE_ERROR,
  parseManualBankApy,
  parseManualBankBalance,
} from "../manualFinancialInput.js";
import { withManualCardBalanceEvidence } from "../manualCardBalanceEvidence.js";
import RewardCategoryPreferenceEditor from "../rewards/RewardCategoryPreferenceEditor.js";
import { getTickerOptions } from "../tickerCatalog.js";
import UiGlyph from "../UiGlyph.js";
import {
  ManualEntryRow as FormRow,
  ManualEntrySection as FormGroup,
  ManualEntrySurface,
} from "../portfolio/manualEntry.js";
import { AddAccountMenu } from "./addAccount/AddAccountMenu.js";
import { INSTITUTIONS, SHEET_DISMISS_ANIMATION_MS, SHEET_DISMISS_THRESHOLD_PX } from "./addAccount/constants.js";
import {
  ChoiceControl,
  DollarInput,
  NavButtons,
  PrimaryActionButton,
  SegmentedControl,
  formInputStyle,
  formValueRailStyle,
} from "./addAccount/controls.js";
import {
  buildBankPayload,
  canSubmitBankForm,
  createInitialAssetForm,
  createInitialBankForm,
  createInitialCardForm,
  createInitialDebtForm,
  createInitialGoalForm,
  optionalInteger,
  optionalNumber,
} from "./addAccount/helpers.js";

/**
 * @param {Object} props
 * @param {boolean} props.show - Whether to show the sheet
 * @param {string|null} props.step - Current form step (null = menu, 'card', 'bank', 'invest', 'goal', 'debt', 'asset')
 * @param {Function} props.onClose - Close the sheet
 * @param {Function} props.onSetStep - Set the current step
 * @param {Function} props.onAddCard - Add a credit card
 * @param {Function} props.onAddBank - Add a bank account
 * @param {Function} props.onAddInvestment - Add an investment holding
 * @param {Function} props.onAddGoal - Add a savings goal
 * @param {Function} props.onAddDebt - Add a debt
 * @param {Function} props.onAddAsset - Add an other asset
 * @param {Function} props.onPlaidConnect - Start Plaid connection
 * @param {boolean} props.plaidLoading - Whether Plaid is connecting
 * @param {string|null} props.plaidResult - Plaid result ('success', 'error', null)
 * @param {string|null} props.plaidError - Plaid error message
 * @param {{ importedCount: number, ambiguousDuplicateCount: number }|null} props.plaidImportNotice - Import review summary
 * @param {Object} props.cardCatalog - Card catalog for issuer card lookup
 * @param {string} props.currencyCode - Currency used for user-confirmed monetary inputs
 */
export default function AddAccountSheet({
  show,
  step,
  onClose,
  onSetStep,
  onAddCard,
  onAddBank,
  onAddInvestment,
  onAddGoal,
  onAddDebt,
  onAddAsset,
  onPlaidConnect,
  plaidLoading = false,
  plaidResult = null as string | null,
  plaidError = null as string | null,
  plaidImportNotice = null as { importedCount: number; ambiguousDuplicateCount: number } | null,
  cardCatalog = null as IssuerCardCatalog | null,
  currencyCode = "USD",
  allowedSteps = undefined as string[] | undefined,
}) {
  // ── Card form state ──
  const [addForm, setAddForm] = useState(createInitialCardForm);
  const [addCardStep, setAddCardStep] = useState(0);
  const [annualFeeTouched, setAnnualFeeTouched] = useState(false);
  const [catalogAnnualFeeCard, setCatalogAnnualFeeCard] = useState<Card | null>(null);
  const annualFeeCurrencyCode = String(currencyCode || "USD").trim().toUpperCase() || "USD";
  // ── Bank form state ──
  const [addBankForm, setAddBankForm] = useState(createInitialBankForm);
  const [addBankStep, setAddBankStep] = useState(0);
  // ── Investment form state ──
  const [investKey, setInvestKey] = useState("brokerage");
  const [investSym, setInvestSym] = useState("");
  const [investShares, setInvestShares] = useState("");
  const [investValue, setInvestValue] = useState("");
  // ── Goal form state ──
  const [goalForm, setGoalForm] = useState(createInitialGoalForm);
  // ── Debt form state ──
  const [debtForm, setDebtForm] = useState(createInitialDebtForm);
  const [addDebtStep, setAddDebtStep] = useState(0);
  // ── Asset form state ──
  const [assetForm, setAssetForm] = useState(createInitialAssetForm);
  const [sheetDragY, setSheetDragY] = useState(0);
  const [sheetDismissing, setSheetDismissing] = useState(false);
  const sheetDragStartYRef = useRef<number | null>(null);

  if (!show) return null;

  const isCollectionDebtForm = isCollectionsDebtType(debtForm.type);
  const headerBackLabel =
    step === "card" && addCardStep > 0
      ? "Back to previous card step"
      : step === "bank" && addBankStep > 0
        ? "Back to previous bank step"
        : step === "debt" && addDebtStep > 0
          ? "Back to previous debt step"
          : "Back to add account choices";

  const handleHeaderBack = () => {
    haptic.selection();
    if (step === "card" && addCardStep > 0) {
      setAddCardStep((currentStep) => Math.max(0, currentStep - 1));
      return;
    }
    if (step === "bank" && addBankStep > 0) {
      setAddBankStep((currentStep) => Math.max(0, currentStep - 1));
      return;
    }
    if (step === "debt" && addDebtStep > 0) {
      setAddDebtStep((currentStep) => Math.max(0, currentStep - 1));
      return;
    }
    onSetStep(null);
  };

  const dismissSheet = () => {
    if (sheetDismissing) return;
    setSheetDismissing(true);
    setSheetDragY(0);
    window.setTimeout(onClose, SHEET_DISMISS_ANIMATION_MS);
  };

  const stopSheetGesture = (event) => {
    event.stopPropagation();
  };

  const handleSheetHandleTouchStart = (event) => {
    event.stopPropagation();
    const touch = event.touches?.[0];
    sheetDragStartYRef.current = touch ? touch.clientY : null;
    setSheetDragY(0);
  };

  const handleSheetHandleTouchMove = (event) => {
    event.stopPropagation();
    const startY = sheetDragStartYRef.current;
    const touch = event.touches?.[0];
    if (startY === null || !touch) return;

    const deltaY = touch.clientY - startY;
    if (deltaY <= 0) {
      setSheetDragY(0);
      return;
    }

    setSheetDragY(Math.min(deltaY, 180));
  };

  const handleSheetHandleTouchEnd = (event) => {
    event.stopPropagation();
    const shouldDismiss = sheetDragY >= SHEET_DISMISS_THRESHOLD_PX;
    sheetDragStartYRef.current = null;
    setSheetDragY(0);
    if (shouldDismiss) dismissSheet();
  };

  return createPortal(
    <>
      {/* Backdrop */}
      <div
        onClick={dismissSheet}
        onTouchStart={stopSheetGesture}
        onTouchMove={stopSheetGesture}
        onTouchEnd={stopSheetGesture}
        style={{
          position: "fixed",
          inset: 0,
          background: "linear-gradient(180deg, rgba(0,0,0,0.32), rgba(0,0,0,0.62))",
          backdropFilter: "blur(10px)",
          WebkitBackdropFilter: "blur(10px)",
          zIndex: 500,
          animation: sheetDismissing ? "none" : "sheetFadeIn .2s ease both",
          opacity: sheetDismissing ? 0 : 1,
          transition: "opacity .26s ease",
        }}
      />
      {/* Sheet */}
      <div
        data-swipe-nav-blocker="true"
        style={{
          position: "fixed",
          bottom: 0,
          left: 0,
          right: 0,
          background: `linear-gradient(180deg, ${T.bg.elevated}, ${T.bg.card})`,
          borderRadius: `${T.radius.lg}px ${T.radius.lg}px 0 0`,
          borderTop: `1px solid ${T.border.subtle}`,
          zIndex: 501,
          animation: sheetDragY > 0 || sheetDismissing ? "none" : "sheetSlideUp var(--motion-presentation) var(--motion-drawer) both",
          transform: sheetDismissing ? "translateY(104%)" : sheetDragY > 0 ? `translateY(${sheetDragY}px)` : undefined,
          transition: sheetDragY > 0 ? "none" : "transform var(--motion-presentation) var(--motion-drawer), opacity var(--motion-state) var(--motion-ease-out)",
          opacity: sheetDismissing ? 0.98 : 1,
          maxHeight: "88vh",
          overflowY: "auto",
          overscrollBehavior: "contain",
          WebkitOverflowScrolling: "touch",
          touchAction: "pan-y",
          paddingBottom: "max(20px, env(safe-area-inset-bottom))",
          boxShadow: "0 -22px 56px rgba(0,0,0,0.32), inset 0 1px 0 rgba(255,255,255,0.05)",
        }}
      >
        {/* Drag handle */}
        <div
          onTouchStart={handleSheetHandleTouchStart}
          onTouchMove={handleSheetHandleTouchMove}
          onTouchEnd={handleSheetHandleTouchEnd}
          onTouchCancel={handleSheetHandleTouchEnd}
          style={{ padding: "12px 0 8px", touchAction: "none" }}
        >
          <div style={{ width: 42, height: 5, borderRadius: 999, background: T.border.default, margin: "0 auto", boxShadow: "inset 0 1px 0 rgba(255,255,255,0.05)" }} />
        </div>

        {/* Header */}
        <div style={{ display: "flex", alignItems: "center", padding: "14px 20px 12px", gap: 8, background: "linear-gradient(180deg, rgba(255,255,255,0.02), transparent)" }}>
          {step && (
            <button
              type="button"
              aria-label={headerBackLabel}
              onClick={handleHeaderBack}
              style={{
                width: 32,
                minWidth: 32,
                height: 32,
                minHeight: 32,
                borderRadius: 10,
                border: "none",
                background: T.bg.card,
                color: T.text.secondary,
                cursor: "pointer",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <ArrowLeft size={16} />
            </button>
          )}
          <span style={{ flex: 1, fontSize: 17, fontWeight: 800, color: T.text.primary, letterSpacing: "-0.01em" }}>
            {!step && "Add to Portfolio"}
            {step === "card" && "Add Credit Card"}
            {step === "bank" && "Add Bank Account"}
            {step === "invest" && "Add Investment"}
            {step === "goal" && "Add Goal"}
            {step === "asset" && "Add Asset"}
            {step === "debt" && "Add Debt / Loan"}
          </span>
        </div>

        <div style={{ padding: "0 16px 16px" }}>
          {/* ── MENU STEP ── */}
          {!step && (
            <AddAccountMenu
              allowedSteps={allowedSteps}
              plaidLoading={plaidLoading}
              plaidResult={plaidResult}
              plaidError={plaidError}
              plaidImportNotice={plaidImportNotice}
              onPlaidConnect={onPlaidConnect}
              onSetStep={onSetStep}
            />
          )}

          {/* ── CARD FORM ── */}
          {step === "card" &&
            (() => {
              const cardProductLabel = (name: string) => getCardProductDisplayName(name, addForm.institution);
              const cardList = (() => {
                const list = getIssuerCards(addForm.institution, cardCatalog);
                const pinned = getPinnedForIssuer(addForm.institution, cardCatalog);
                const pinnedSet = new Set(pinned.map(p => p.toLowerCase()));
                return [
                  ...list
                    .filter(c => pinnedSet.has(c.name.toLowerCase()) && c.status !== "discontinued")
                    .map(c => ({ value: c.name, label: cardProductLabel(c.name), group: "Popular" })),
                  ...list
                    .filter(c => !pinnedSet.has(c.name.toLowerCase()) && c.status !== "discontinued")
                    .sort((a, b) => a.name.localeCompare(b.name))
                    .map(c => ({ value: c.name, label: cardProductLabel(c.name), group: "All" })),
                  { value: "__other__", label: "Other / Custom…" },
                ];
              })();
              const canAdd = !!(
                addForm.institution &&
                (addForm.cardChoice && addForm.cardChoice !== "__other__" ? true : addForm.customName?.trim())
              );
              const selectedCardName = (addForm.cardChoice === "__other__" ? addForm.customName : addForm.cardChoice).trim();
              return (
                <ManualEntrySurface
                  compact
                  title="Set up a card you can actually use"
                  description="Add what you know now. You can refine rates and billing details anytime."
                  accent={T.accent.primary}
                >
                  <SegmentedControl
                    steps={[
                      { label: "Card", filled: !!(addForm.institution || addForm.cardChoice) },
                      { label: "Details", filled: !!(addForm.balance || addForm.limit || addForm.annualFee || addForm.ownedSince || addForm.nickname) },
                      { label: "Rates", filled: !!(addForm.apr || addForm.statementCloseDay || addForm.paymentDueDay) },
                    ]}
                    currentStep={addCardStep}
                    onStepChange={setAddCardStep}
                    color={T.accent.primary}
                  />

                  {addCardStep === 0 && (
                    <FormGroup label="Issuer & Card">
                      <FormRow label="Issuer">
                        <div style={{ width: "100%", maxWidth: 180 }}>
                          <SearchableSelect
                            value={addForm.institution}
                            onChange={v => {
                              setAnnualFeeTouched(false);
                              setCatalogAnnualFeeCard(null);
                              setAddForm(p => ({
                                ...p,
                                institution: v,
                                cardChoice: "",
                                customName: "",
                                annualFee: "",
                                selectedBonusCategories: [],
                                activeRotatingCategories: [],
                                activeHighestSpendCategories: [],
                              }));
                            }}
                            placeholder="Select Issuer…"
                            options={INSTITUTIONS.map(i => ({ value: i, label: i }))}
                            allowCustom
                            customOptionLabel={(v) => `Use issuer "${v}"`}
                          />
                        </div>
                      </FormRow>
                      {addForm.institution && (
                        <FormRow label="Card" isLast={addForm.cardChoice !== "__other__"}>
                          <div style={{ width: "100%", maxWidth: 220 }}>
                            <SearchableSelect
                              value={addForm.cardChoice}
                              onChange={v => {
                                const boundCard = v && v !== "__other__" && annualFeeCurrencyCode === "USD"
                                  ? bindCurrentCatalogAnnualFee({
                                      id: "pending-card",
                                      institution: addForm.institution,
                                      name: v,
                                      annualFee: null,
                                    })
                                  : null;
                                setAnnualFeeTouched(false);
                                setCatalogAnnualFeeCard(boundCard);
                                setAddForm(p => ({
                                  ...p,
                                  cardChoice: v,
                                  annualFee: boundCard?.annualFee?.toString() || "",
                                  selectedBonusCategories: [],
                                  activeRotatingCategories: [],
                                  activeHighestSpendCategories: [],
                                }));
                              }}
                              placeholder="Select Card…"
                              displayValue={addForm.cardChoice && addForm.cardChoice !== "__other__" ? cardProductLabel(addForm.cardChoice) : ""}
                              options={cardList}
                              allowCustom
                              customOptionLabel={(v) => `Use card "${v}"`}
                            />
                          </div>
                        </FormRow>
                      )}
                      {addForm.cardChoice === "__other__" && (
                        <FormRow label="Custom Name" isLast>
                          <input
                            value={addForm.customName}
                            onChange={e => setAddForm(p => ({ ...p, customName: e.target.value }))}
                            placeholder="e.g. My Custom Card"
                            data-align="right"
                            style={formInputStyle}
                          />
                        </FormRow>
                      )}
                    </FormGroup>
                  )}

                  {addCardStep === 0 && selectedCardName && (
                    <RewardCategoryPreferenceEditor
                      cardName={selectedCardName}
                      value={{
                        selectedBonusCategories: addForm.selectedBonusCategories,
                        activeRotatingCategories: addForm.activeRotatingCategories,
                        activeHighestSpendCategories: addForm.activeHighestSpendCategories,
                      }}
                      onChange={(next) => setAddForm(p => ({
                        ...p,
                        selectedBonusCategories: next.selectedBonusCategories || [],
                        activeRotatingCategories: next.activeRotatingCategories || [],
                        activeHighestSpendCategories: next.activeHighestSpendCategories || [],
                      }))}
                    />
                  )}

                  {addCardStep === 1 && (
                    <FormGroup label="Details">
                      <FormRow label="Balance">
                        <DollarInput
                          type="text"
                          inputMode="decimal"
                          step="0.01"
                          value={addForm.balance}
                          onChange={e => setAddForm(p => ({ ...p, balance: e.target.value }))}
                          placeholder="0.00"
                        />
                      </FormRow>
                      <FormRow label="Credit Limit">
                        <DollarInput
                          type="text"
                          inputMode="decimal"
                          value={addForm.limit}
                          onChange={e => setAddForm(p => ({ ...p, limit: e.target.value }))}
                          placeholder="0.00"
                        />
                      </FormRow>
                      <FormRow label="Annual Fee">
                        <DollarInput
                          type="text"
                          inputMode="decimal"
                          value={addForm.annualFee}
                          onChange={e => {
                            setAnnualFeeTouched(true);
                            setCatalogAnnualFeeCard(null);
                            setAddForm(p => ({ ...p, annualFee: e.target.value }));
                          }}
                          placeholder="0.00"
                        />
                      </FormRow>
                      <FormRow label="Owned Since">
                        <DatePickerField
                          value={addForm.ownedSince}
                          onChange={(ownedSince) => setAddForm(p => ({ ...p, ownedSince }))}
                          placeholder="Optional"
                          ariaLabel="Card owned since date"
                          title="Select card owned since date"
                          data-align="right" style={{ ...formInputStyle, fontFamily: T.font.sans, color: addForm.ownedSince ? T.text.primary : T.text.muted }}
                        />
                      </FormRow>
                      <FormRow label="Nickname" isLast>
                        <input
                          value={addForm.nickname}
                          onChange={e => setAddForm(p => ({ ...p, nickname: e.target.value }))}
                          placeholder="Optional"
                          data-align="right"
                          style={formInputStyle}
                        />
                      </FormRow>
                    </FormGroup>
                  )}

                  {addCardStep === 2 && (
                    <FormGroup label="Rates & Billing">
                      <FormRow label="APR">
                        <div data-form-value-rail="percentage" style={{ ...formValueRailStyle, gap: 2 }}>
                          <input
                            type="text"
                            inputMode="decimal"
                            step="0.01"
                            value={addForm.apr}
                            onChange={e => setAddForm(p => ({ ...p, apr: e.target.value }))}
                            placeholder="0.00"
                            data-align="right" style={{ ...formInputStyle, flex: "0 1 82px", width: 82, textAlign: "right" }}
                          />
                          <span style={{ color: T.text.muted, fontSize: 14, fontWeight: 600, flexShrink: 0, userSelect: "none" }}>%</span>
                        </div>
                      </FormRow>
                      <FormRow label="Promo APR">
                        <div data-form-value-rail="toggle" style={formValueRailStyle}>
                          <button
                            type="button"
                            onClick={() => setAddForm(p => ({ ...p, hasPromoApr: !p.hasPromoApr }))}
                            style={{
                              width: 64,
                              minWidth: 64,
                              minHeight: 44,
                              padding: "0 12px",
                              borderRadius: T.radius.sm,
                              border: `1px solid ${addForm.hasPromoApr ? T.accent.primary : T.border.default}`,
                              background: addForm.hasPromoApr ? `${T.accent.primary}14` : T.bg.card,
                              color: addForm.hasPromoApr ? T.accent.primary : T.text.muted,
                              fontSize: 12,
                              fontWeight: 700,
                              cursor: "pointer",
                            }}
                          >
                            {addForm.hasPromoApr ? "On" : "Off"}
                          </button>
                        </div>
                      </FormRow>
                      {addForm.hasPromoApr && (
                        <>
                          <FormRow label="Promo Rate">
                            <div data-form-value-rail="percentage" style={{ ...formValueRailStyle, gap: 2 }}>
                              <input
                                type="text"
                                inputMode="decimal"
                                step="0.01"
                                value={addForm.promoAprAmount}
                                onChange={e => setAddForm(p => ({ ...p, promoAprAmount: e.target.value }))}
                                placeholder="0.00"
                                data-align="right" style={{ ...formInputStyle, flex: "0 1 82px", width: 82, textAlign: "right" }}
                              />
                              <span style={{ color: T.text.muted, fontSize: 14, fontWeight: 600, flexShrink: 0, userSelect: "none" }}>%</span>
                            </div>
                          </FormRow>
                          <FormRow label="Promo Expires">
                            <DatePickerField
                              value={addForm.promoAprExp}
                              onChange={(promoAprExp) => setAddForm(p => ({ ...p, promoAprExp }))}
                              placeholder="Select date"
                              ariaLabel="Promo APR expiration"
                              title="Select promo APR expiration date"
                              data-align="right" style={{ ...formInputStyle, justifyContent: "flex-end", gap: 10, fontFamily: T.font.sans, color: addForm.promoAprExp ? T.text.primary : T.text.muted }}
                            />
                          </FormRow>
                        </>
                      )}
                      <FormRow label="First Year Waived">
                        <div data-form-value-rail="toggle" style={formValueRailStyle}>
                          <button
                            type="button"
                            onClick={() => setAddForm(p => ({ ...p, annualFeeWaived: !p.annualFeeWaived }))}
                            style={{
                              width: 64,
                              minWidth: 64,
                              minHeight: 44,
                              padding: "0 12px",
                              borderRadius: T.radius.sm,
                              border: `1px solid ${addForm.annualFeeWaived ? T.accent.emerald : T.border.default}`,
                              background: addForm.annualFeeWaived ? `${T.accent.emerald}14` : T.bg.card,
                              color: addForm.annualFeeWaived ? T.accent.emerald : T.text.muted,
                              fontSize: 12,
                              fontWeight: 700,
                              cursor: "pointer",
                            }}
                          >
                            {addForm.annualFeeWaived ? "Yes" : "No"}
                          </button>
                        </div>
                      </FormRow>
                      <FormRow label="Fee Due Date">
                        <DatePickerField
                          value={addForm.annualFeeDue}
                          onChange={(annualFeeDue) => setAddForm(p => ({ ...p, annualFeeDue }))}
                          placeholder="Select date"
                          ariaLabel="Annual fee due date"
                          title="Select annual fee due date"
                          data-align="right" style={{ ...formInputStyle, justifyContent: "flex-end", gap: 10, fontFamily: T.font.sans, color: addForm.annualFeeDue ? T.text.primary : T.text.muted }}
                        />
                      </FormRow>
                      <FormRow label="Statement Closes">
                        <input
                          type="text"
                          inputMode="numeric"
                          pattern="[0-9]*"
                          enterKeyHint="done"
                          min="1"
                          max="31"
                          value={addForm.statementCloseDay}
                          onChange={e => setAddForm(p => ({ ...p, statementCloseDay: e.target.value }))}
                          placeholder="Day (1–31)"
                          data-align="right"
                          style={formInputStyle}
                        />
                      </FormRow>
                      <FormRow label="Payment Due">
                        <input
                          type="text"
                          inputMode="numeric"
                          pattern="[0-9]*"
                          enterKeyHint="done"
                          min="1"
                          max="31"
                          value={addForm.paymentDueDay}
                          onChange={e => setAddForm(p => ({ ...p, paymentDueDay: e.target.value }))}
                          placeholder="Day (1–31)"
                          data-align="right"
                          style={formInputStyle}
                        />
                      </FormRow>
                      <FormRow label="Min. Payment">
                        <DollarInput
                          type="text"
                          inputMode="decimal"
                          value={addForm.minPayment}
                          onChange={e => setAddForm(p => ({ ...p, minPayment: e.target.value }))}
                          placeholder="0.00"
                        />
                      </FormRow>
                      <FormRow label="Notes" isLast>
                        <input
                          value={addForm.notes}
                          onChange={e => setAddForm(p => ({ ...p, notes: e.target.value }))}
                          placeholder="Optional"
                          data-align="right"
                          style={formInputStyle}
                        />
                      </FormRow>
                    </FormGroup>
                  )}

                  <NavButtons
                    step={addCardStep}
                    maxStep={2}
                    onPrev={() => {
                      haptic.selection();
                      setAddCardStep(s => s - 1);
                    }}
                    onNext={() => {
                      haptic.selection();
                      setAddCardStep(s => s + 1);
                    }}
                    onSubmit={() => {
                      if (!canAdd) return;
                      const cardName = (addForm.cardChoice === "__other__" ? addForm.customName : addForm.cardChoice).trim();
                      const baseCard = {
                        institution: addForm.institution,
                        name: cardName,
                        nickname: addForm.nickname || "",
                        ...withManualCardBalanceEvidence(
                          {},
                          addForm.balance === "" ? null : optionalNumber(addForm.balance),
                          new Date()
                        ),
                        limit: optionalNumber(addForm.limit),
                        annualFee: optionalNumber(addForm.annualFee),
                        ownedSince: addForm.ownedSince || "",
                        apr: optionalNumber(addForm.apr),
                        hasPromoApr: addForm.hasPromoApr,
                        promoAprAmount: optionalNumber(addForm.promoAprAmount),
                        promoAprExp: addForm.promoAprExp || "",
                        annualFeeDue: addForm.annualFeeDue || "",
                        annualFeeWaived: addForm.annualFeeWaived,
                        statementCloseDay: optionalInteger(addForm.statementCloseDay),
                        paymentDueDay: optionalInteger(addForm.paymentDueDay),
                        minPayment: optionalNumber(addForm.minPayment),
                        notes: addForm.notes || "",
                        selectedBonusCategories: addForm.selectedBonusCategories,
                        activeRotatingCategories: addForm.activeRotatingCategories,
                        activeHighestSpendCategories: addForm.activeHighestSpendCategories,
                      } as Card;
                      const feeAwareCard = annualFeeTouched
                        ? setUserConfirmedAnnualFee(baseCard, addForm.annualFee, annualFeeCurrencyCode)
                        : catalogAnnualFeeCard?.name === cardName
                          ? normalizeCardAnnualFeeProvenance({
                              ...baseCard,
                              annualFee: catalogAnnualFeeCard.annualFee ?? null,
                              annualFeeSource: catalogAnnualFeeCard.annualFeeSource ?? "legacy_unknown",
                              annualFeeCurrencyCode: catalogAnnualFeeCard.annualFeeCurrencyCode ?? null,
                              annualFeeRecordBinding: catalogAnnualFeeCard.annualFeeRecordBinding ?? null,
                            })
                          : normalizeCardAnnualFeeProvenance(baseCard);
                      onAddCard(feeAwareCard);
                      setAddForm(createInitialCardForm());
                      setAnnualFeeTouched(false);
                      setCatalogAnnualFeeCard(null);
                      setAddCardStep(0);
                      onClose();
                    }}
                    submitLabel="Add Card"
                    canSubmit={canAdd}
                    color={T.accent.primary}
                  />
                </ManualEntrySurface>
              );
            })()}

          {/* ── BANK FORM ── */}
          {step === "bank" &&
            (() => {
              const bProds = getBankProducts(addBankForm.bank);
              const bList = addBankForm.accountType === "checking" ? bProds.checking : bProds.savings;
              const balanceInput = parseManualBankBalance(addBankForm.balance);
              const apyInput = parseManualBankApy(addBankForm.apy);
              const balanceErrorId = "add-bank-balance-error";
              const apyErrorId = "add-bank-apy-error";
              const canAdd = canSubmitBankForm(addBankForm);
              return (
                <ManualEntrySurface
                  compact
                  title="Bring this account into focus"
                  description="A name and current balance are enough to start tracking it."
                  accent={T.status.blue}
                >
                  <SegmentedControl
                    steps={[
                      { label: "Account", filled: !!(addBankForm.bank || addBankForm.productName) },
                      { label: "Details", filled: !!(addBankForm.balance || addBankForm.apy) },
                    ]}
                    currentStep={addBankStep}
                    onStepChange={setAddBankStep}
                    color={T.status.blue}
                  />

                  {addBankStep === 0 && (
                    <FormGroup label="Institution & Type">
                      <FormRow label="Bank">
                        <div style={{ width: "100%", maxWidth: 180 }}>
                          <SearchableSelect
                            value={addBankForm.bank}
                            onChange={v => setAddBankForm(p => ({ ...p, bank: v, productName: "", customName: "" }))}
                            placeholder="Select Bank…"
                            options={getBankNames().map(n => ({ value: n, label: n }))}
                            allowCustom
                            customOptionLabel={(v) => `Use bank "${v}"`}
                          />
                        </div>
                      </FormRow>
                      <div style={{ padding: "10px 24px", borderBottom: `1px solid ${T.border.subtle}` }}>
                        <ChoiceControl
                          ariaLabel="Account type"
                          value={addBankForm.accountType}
                          options={[
                            { value: "checking", label: "Checking" },
                            { value: "savings", label: "Savings" },
                          ]}
                          color={T.status.blue}
                          onChange={(accountType) => setAddBankForm(p => ({ ...p, accountType, productName: "", customName: "" }))}
                        />
                      </div>
                      {addBankForm.bank && bList.length > 0 && (
                        <FormRow label="Account" isLast={addBankForm.productName !== "__other__"}>
                          <div style={{ width: "100%", maxWidth: 180 }}>
                            <SearchableSelect
                              value={addBankForm.productName}
                              onChange={v => setAddBankForm(p => ({ ...p, productName: v }))}
                              placeholder="Select Product…"
                              options={[
                                ...bList.map(n => ({ value: n, label: n })),
                                { value: "__other__", label: "Other…" },
                              ]}
                            />
                          </div>
                        </FormRow>
                      )}
                      {(!addBankForm.bank || bList.length === 0 || addBankForm.productName === "__other__") && (
                        <FormRow label="Account Name" isLast>
                          <input
                            value={addBankForm.customName}
                            onChange={e => setAddBankForm(p => ({ ...p, customName: e.target.value }))}
                            placeholder="e.g. My Checking"
                            data-align="right"
                            style={formInputStyle}
                          />
                        </FormRow>
                      )}
                    </FormGroup>
                  )}

                  {addBankStep === 1 && (
                    <FormGroup label="Details">
                      <FormRow
                        label="Balance"
                        hint={!balanceInput.valid ? <span id={balanceErrorId} role="alert">{MANUAL_BANK_BALANCE_ERROR}</span> : undefined}
                      >
                        <DollarInput
                          type="text"
                          inputMode="decimal"
                          step="0.01"
                          value={addBankForm.balance}
                          onChange={e => setAddBankForm(p => ({ ...p, balance: e.target.value }))}
                          placeholder="0.00"
                          aria-label="Current account balance"
                          aria-invalid={!balanceInput.valid}
                          aria-describedby={!balanceInput.valid ? balanceErrorId : undefined}
                        />
                      </FormRow>
                      <FormRow
                        label="APY"
                        hint={!apyInput.valid ? <span id={apyErrorId} role="alert">{MANUAL_BANK_APY_ERROR}</span> : undefined}
                        isLast
                      >
                        <input
                          type="text"
                          inputMode="decimal"
                          step="0.01"
                          value={addBankForm.apy}
                          onChange={e => setAddBankForm(p => ({ ...p, apy: e.target.value }))}
                          placeholder="0.00"
                          aria-label="APY percentage"
                          aria-invalid={!apyInput.valid}
                          aria-describedby={!apyInput.valid ? apyErrorId : undefined}
                          data-align="right"
                          style={formInputStyle}
                        />
                      </FormRow>
                    </FormGroup>
                  )}

                  <NavButtons
                    step={addBankStep}
                    maxStep={1}
                    onPrev={() => {
                      haptic.selection();
                      setAddBankStep(s => s - 1);
                    }}
                    onNext={() => {
                      haptic.selection();
                      setAddBankStep(s => s + 1);
                    }}
                    onSubmit={() => {
                      if (!canAdd) return;
                      onAddBank(buildBankPayload(addBankForm));
                      setAddBankForm(createInitialBankForm());
                      setAddBankStep(0);
                      onClose();
                    }}
                    submitLabel="Add Account"
                    canSubmit={canAdd}
                    color={T.status.blue}
                  />
                </ManualEntrySurface>
              );
            })()}

          {/* ── INVESTMENT FORM ── */}
          {step === "invest" && (
            <ManualEntrySurface
              compact
              title="Add a holding to your bigger picture"
              description="Use shares for market-priced assets, or enter a value when you prefer to track it yourself."
              accent={T.accent.emerald}
            >
              <ChoiceControl
                ariaLabel="Investment account type"
                value={investKey}
                options={[
                  { value: "roth", label: "Roth IRA" },
                  { value: "k401", label: "401(k)" },
                  { value: "brokerage", label: "Brokerage" },
                  { value: "hsa", label: "HSA" },
                  { value: "crypto", label: "Crypto" },
                ]}
                columns={3}
                color={T.accent.emerald}
                onChange={setInvestKey}
              />

              <FormGroup label="Holding Details">
                <FormRow label="Asset / Ticker">
                  {investSym === "__custom__" ? (
                    <input
                      placeholder="Ticker symbol"
                      onChange={e => setInvestSym(e.target.value.toUpperCase())}
                      data-align="right"
                      style={formInputStyle}
                    />
                  ) : (
                    <div style={{ width: "100%", maxWidth: 200 }}>
                      <SearchableSelect
                        value={investSym}
                        onChange={setInvestSym}
                        placeholder={investKey === "crypto" ? "Search crypto…" : "Search ticker…"}
                        options={[
                          ...getTickerOptions(investKey).map(c => ({
                            value: c.symbol,
                            label: `${c.symbol.replace("-USD", "")} - ${c.name}`,
                          })),
                          { value: "__custom__", label: "Custom ticker…" },
                        ]}
                      />
                    </div>
                  )}
                </FormRow>
                <FormRow label={investKey === "crypto" ? "Amount" : "Shares"}>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={investShares}
                    onChange={e => setInvestShares(e.target.value)}
                    placeholder="0.00"
                    data-align="right"
                    style={formInputStyle}
                  />
                </FormRow>
                <FormRow label="Value" isLast>
                  <DollarInput
                    type="text"
                    inputMode="decimal"
                    step="0.01"
                    value={investValue}
                    onChange={e => setInvestValue(e.target.value)}
                    placeholder="0.00 (optional)"
                  />
                </FormRow>
              </FormGroup>

              <PrimaryActionButton
                onClick={() => {
                  const hasTypedValue = investValue !== "" && Number(investValue) >= 0;
                  const canAdd = !!(investSym?.trim() && (Number(investShares) > 0 || hasTypedValue));
                  if (!canAdd) return;
                  haptic.success();
                  const finalSym = investSym.toUpperCase().replace("-USD", "") + (investKey === "crypto" ? "-USD" : "");
                  onAddInvestment(
                    investKey,
                    finalSym,
                    parseFloat(investShares) || 0,
                    investValue === "" ? null : parseFloat(investValue) || 0
                  );
                  setInvestKey("brokerage");
                  setInvestSym("");
                  setInvestShares("");
                  setInvestValue("");
                  onClose();
                }}
                disabled={!(investSym?.trim() && (Number(investShares) > 0 || (investValue !== "" && Number(investValue) >= 0)))}
                color={T.accent.emerald}
              >
                Add Holding
              </PrimaryActionButton>
            </ManualEntrySurface>
          )}

          {/* ── SAVINGS GOAL FORM ── */}
          {step === "goal" && (
            <ManualEntrySurface
              compact
              title="Give this goal a finish line"
              description="Start with a name and target. Progress can be updated whenever life changes."
              accent={T.accent.primary}
            >
              <FormGroup label="Goal Details">
                <FormRow label="Name">
                  <input
                    value={goalForm.name}
                    onChange={e => setGoalForm(p => ({ ...p, name: e.target.value }))}
                    placeholder="Emergency Fund"
                    data-align="right"
                    style={formInputStyle}
                  />
                </FormRow>
                <FormRow label="Target">
                  <DollarInput
                    type="text"
                    inputMode="decimal"
                    value={goalForm.targetAmount}
                    onChange={e => setGoalForm(p => ({ ...p, targetAmount: e.target.value }))}
                    placeholder="0.00"
                  />
                </FormRow>
                <FormRow label="Saved So Far">
                  <DollarInput
                    type="text"
                    inputMode="decimal"
                    value={goalForm.currentAmount}
                    onChange={e => setGoalForm(p => ({ ...p, currentAmount: e.target.value }))}
                    placeholder="0.00"
                  />
                </FormRow>
                <FormRow label="Target Date" isLast>
                  <DatePickerField
                    value={goalForm.targetDate}
                    onChange={(targetDate) => setGoalForm(p => ({ ...p, targetDate }))}
                    placeholder="Select target"
                    ariaLabel="Goal target date"
                    title="Select goal target date"
                    data-align="right" style={{ ...formInputStyle, fontFamily: T.font.sans, color: goalForm.targetDate ? T.text.primary : T.text.muted }}
                  />
                </FormRow>
              </FormGroup>

              <PrimaryActionButton
                onClick={() => {
                  if (!goalForm.name.trim()) return;
                  haptic.success();
                  onAddGoal({
                    name: goalForm.name.trim(),
                    targetAmount: parseFloat(goalForm.targetAmount) || 0,
                    currentAmount: parseFloat(goalForm.currentAmount) || 0,
                    targetDate: goalForm.targetDate,
                  });
                  setGoalForm(createInitialGoalForm());
                  onClose();
                }}
                disabled={!goalForm.name.trim()}
                color={T.accent.primary}
              >
                Add Goal
              </PrimaryActionButton>
            </ManualEntrySurface>
          )}

          {/* ── DEBT FORM ── */}
          {step === "debt" && (
            <ManualEntrySurface
              compact
              title="Turn a balance into a plan"
              description="Enter the terms you know. Clear details make payoff guidance more useful."
              accent={T.status.amber}
            >
              <SegmentedControl
                steps={[
                  { label: "Debt", filled: !!(debtForm.name || debtForm.type) },
                  { label: "Terms", filled: !!(debtForm.balance || debtForm.apr || debtForm.minPayment) },
                ]}
                currentStep={addDebtStep}
                onStepChange={setAddDebtStep}
                color={T.status.amber}
              />

              {addDebtStep === 0 && (
                <FormGroup label="Name & Type">
                  <FormRow label="Name">
                    <input
                      value={debtForm.name}
                      onChange={e => setDebtForm(p => ({ ...p, name: e.target.value }))}
                      placeholder="e.g. Auto Loan"
                      data-align="right"
                      style={formInputStyle}
                    />
                  </FormRow>
                  <div style={{ padding: "10px 24px" }}>
                    <ChoiceControl
                      ariaLabel="Debt type"
                      value={debtForm.type}
                      options={DEBT_TYPE_OPTIONS.map((option) => ({ value: option.key, label: option.label }))}
                      columns={3}
                      color={T.status.amber}
                      onChange={(type) => setDebtForm(p => ({ ...p, type }))}
                    />
                  </div>
                  {isCollectionDebtForm && (
                    <>
                      <FormRow label="Original Creditor">
                        <input
                          value={debtForm.originalCreditor}
                          onChange={e => setDebtForm(p => ({ ...p, originalCreditor: e.target.value }))}
                          placeholder="e.g. Synchrony"
                          data-align="right"
                          style={formInputStyle}
                        />
                      </FormRow>
                      <FormRow label="Collection Agency">
                        <input
                          value={debtForm.collectionAgency}
                          onChange={e => setDebtForm(p => ({ ...p, collectionAgency: e.target.value }))}
                          placeholder="e.g. Portfolio Recovery"
                          data-align="right"
                          style={formInputStyle}
                        />
                      </FormRow>
                      <FormRow label="Status" isLast>
                        <select
                          value={debtForm.collectionStatus}
                          onChange={e => setDebtForm(p => ({ ...p, collectionStatus: e.target.value }))}
                          aria-label="Collection status"
                          data-align="right"
                          style={formInputStyle}
                        >
                          {COLLECTION_STATUS_OPTIONS.map((option) => (
                            <option key={option.key} value={option.key}>{option.label}</option>
                          ))}
                        </select>
                      </FormRow>
                    </>
                  )}
                </FormGroup>
              )}

              {addDebtStep === 1 && (
                <FormGroup label="Balance & Rates">
                  <FormRow label="Balance">
                    <DollarInput
                      type="text"
                      inputMode="decimal"
                      value={debtForm.balance}
                      onChange={e => setDebtForm(p => ({ ...p, balance: e.target.value }))}
                      placeholder="0.00"
                    />
                  </FormRow>
                  <FormRow label="APR">
                    <input
                      type="text"
                      inputMode="decimal"
                      value={debtForm.apr}
                      onChange={e => setDebtForm(p => ({ ...p, apr: e.target.value }))}
                      placeholder="0.0 %"
                      data-align="right"
                      style={formInputStyle}
                    />
                  </FormRow>
                  <FormRow label="Min. Payment" isLast>
                    <DollarInput
                      type="text"
                      inputMode="decimal"
                      value={debtForm.minPayment}
                      onChange={e => setDebtForm(p => ({ ...p, minPayment: e.target.value }))}
                      placeholder="0.00"
                    />
                  </FormRow>
                </FormGroup>
              )}

              <NavButtons
                step={addDebtStep}
                maxStep={1}
                onPrev={() => {
                  haptic.selection();
                  setAddDebtStep(s => s - 1);
                }}
                onNext={() => {
                  haptic.selection();
                  setAddDebtStep(s => s + 1);
                }}
                onSubmit={() => {
                  if (!debtForm.name.trim()) return;
                  haptic.success();
                  onAddDebt({
                    name: debtForm.name.trim(),
                    type: debtForm.type,
                    balance: parseFloat(debtForm.balance) || 0,
                    apr: parseFloat(debtForm.apr) || 0,
                    minPayment: parseFloat(debtForm.minPayment) || 0,
                    ...(isCollectionDebtForm ? {
                      originalCreditor: debtForm.originalCreditor.trim(),
                      collectionAgency: debtForm.collectionAgency.trim(),
                      collectionStatus: debtForm.collectionStatus,
                    } : {}),
                  });
                  setDebtForm(createInitialDebtForm());
                  setAddDebtStep(0);
                  onClose();
                }}
                submitLabel="Add Debt"
                canSubmit={!!debtForm.name.trim()}
                color={T.status.amber}
              />
            </ManualEntrySurface>
          )}

          {/* ── OTHER ASSET FORM ── */}
          {step === "asset" && (
            <ManualEntrySurface
              compact
              title="Count the value beyond your accounts"
              description="Add property or valuables you want included in your net-worth picture."
              accent={T.accent.copper}
            >
              <FormGroup label="Asset Details">
                <FormRow label="Name">
                  <input
                    value={assetForm.name}
                    onChange={e => setAssetForm(p => ({ ...p, name: e.target.value }))}
                    placeholder="e.g. Vehicle, Property"
                    data-align="right"
                    style={formInputStyle}
                  />
                </FormRow>
                <FormRow label="Est. Value">
                  <DollarInput
                    type="text"
                    inputMode="decimal"
                    value={assetForm.value}
                    onChange={e => setAssetForm(p => ({ ...p, value: e.target.value }))}
                    placeholder="0.00"
                  />
                </FormRow>
                <FormRow label="Liquidity" isLast>
                  <ChoiceControl
                    ariaLabel="Asset liquidity"
                    value={assetForm.liquid ? "liquid" : "illiquid"}
                    options={[
                      { value: "liquid", label: "Liquid", icon: <UiGlyph glyph="💧" size={12} color={T.accent.emerald} /> },
                      { value: "illiquid", label: "Illiquid", icon: <UiGlyph glyph="🔒" size={12} color={T.text.secondary} /> },
                    ]}
                    color={T.accent.emerald}
                    onChange={(value) => {
                      setAssetForm(p => ({ ...p, liquid: value === "liquid" }));
                    }}
                  />
                </FormRow>
              </FormGroup>

              <PrimaryActionButton
                onClick={() => {
                  if (!assetForm.name.trim()) return;
                  haptic.success();
                  onAddAsset({
                    name: assetForm.name.trim(),
                    value: parseFloat(assetForm.value) || 0,
                    liquid: assetForm.liquid,
                  });
                  setAssetForm(createInitialAssetForm());
                  onClose();
                }}
                disabled={!assetForm.name.trim()}
                color={T.accent.copper}
              >
                Add Asset
              </PrimaryActionButton>
            </ManualEntrySurface>
          )}
        </div>
      </div>
    </>,
    document.body
  );
}
