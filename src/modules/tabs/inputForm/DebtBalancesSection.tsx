import { useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { CustomSelect as UICustomSelect, Mono as UIMono } from "../../components.js";
import { T } from "../../constants.js";
import { CreditCard, Plus, Trash2 } from "../../icons";
import { vaultColorAlpha } from "../../portfolio/vaultHeaderStyles.js";
import { maskCurrencyText, usePrivacyMode } from "../../privacyDisplay.js";
import { sectionIconTileStyle, sectionListRowStyle, sectionOpenStyle } from "../../sectionFrame.js";
import { fmt } from "../../utils.js";
import { useResponsiveLayout } from "../../hooks/useResponsiveLayout.js";
import { InlineOverrideMoneyInput } from "./InlineOverrideMoneyInput";
import { SectionAddControl } from "./SectionAddControl";
import type { InputDebt } from "./model.js";
import { sanitizeDollar, type MoneyInput } from "./utils.js";

interface SelectOption {
  value: string;
  label: string;
}

interface SelectGroup {
  label: string;
  options: SelectOption[];
}

interface MonoProps {
  children?: ReactNode;
  color?: string;
  size?: number;
  weight?: number;
  style?: CSSProperties;
}

interface CustomSelectProps {
  value: string;
  onChange: (value: string) => void;
  options: SelectGroup[];
  placeholder?: string;
  ariaLabel?: string;
  icon?: ReactNode;
}

interface DebtBalancesSectionProps {
  debts: InputDebt[];
  hasAvailableCards: boolean;
  addableDebtCards: Array<{ cardId: string; name: string; detail?: string }>;
  cardOptions: SelectGroup[];
  liveDebtBalanceByCardId: Map<string, number>;
  debtOverrides: Record<string, boolean | undefined>;
  totalBalance: number;
  onAddDebtCard: (cardId: string) => void;
  onRemoveDebtRow: (index: number) => void;
  onSelectDebtCard: (index: number, value: string) => void;
  onEnableDebtOverride: (cardId: string) => void;
  onResetDebtOverride: (index: number, cardId: string, liveBalance: number) => void;
  onChangeDebtBalance: (index: number, value: MoneyInput) => void;
  onAddCardAccount?: () => void;
  cardDisplayNames?: Record<string, string>;
}

const Mono = UIMono as unknown as (props: MonoProps) => ReactNode;
const CustomSelect = UICustomSelect as unknown as (props: CustomSelectProps) => ReactNode;
const DEBT_ROW_GRID = "minmax(0, 1fr) minmax(76px, 112px) 34px";
const AUDIT_SECTION_HEADER_PADDING = `${T.spacing.sm}px ${T.spacing.md}px`;
const AUDIT_ACTION_HEIGHT = 24;
const AUDIT_ADD_BUTTON_WIDTH = 96;

export function DebtBalancesSection({
  debts,
  hasAvailableCards,
  addableDebtCards,
  cardOptions,
  liveDebtBalanceByCardId,
  debtOverrides,
  totalBalance,
  onAddDebtCard,
  onRemoveDebtRow,
  onSelectDebtCard,
  onEnableDebtOverride,
  onResetDebtOverride,
  onChangeDebtBalance,
  onAddCardAccount,
  cardDisplayNames = {},
}: DebtBalancesSectionProps) {
  const [editingDebt, setEditingDebt] = useState<{ index: number; cardId: string; draft: MoneyInput } | null>(null);
  const { isNarrowPhone, isTablet } = useResponsiveLayout();
  const privacyMode = usePrivacyMode();
  const rowActionSize = isTablet ? 36 : 34;
  const stackHeaderActions = isTablet || isNarrowPhone;
  const debtRowGrid = isNarrowPhone
    ? `minmax(0, 1fr) minmax(72px, 104px) ${rowActionSize}px`
    : isTablet
      ? "minmax(0, 1fr) minmax(104px, 136px) 36px"
      : DEBT_ROW_GRID;
  const addableOptions = useMemo(
    () =>
      addableDebtCards.map((card) => ({
        id: card.cardId,
        label: card.name,
      })),
    [addableDebtCards]
  );

  const handleAddCard = (cardId: string) => {
    onAddDebtCard(cardId);
  };
  const beginDebtEdit = (index: number, cardId: string, value: MoneyInput) => {
    setEditingDebt({ index, cardId, draft: String(value) });
  };
  const changeDebtDraft = (index: number, value: MoneyInput) => {
    setEditingDebt((current) => current?.index === index ? { ...current, draft: value } : current);
  };
  const cancelDebtEdit = (index: number) => {
    setEditingDebt((current) => current?.index === index ? null : current);
  };
  const commitDebtEdit = (index: number, cardId: string) => {
    const draft = editingDebt?.index === index ? String(editingDebt.draft).trim() : "";
    setEditingDebt(null);
    if (!draft) return;
    onChangeDebtBalance(index, draft);
    onEnableDebtOverride(cardId);
  };
  const summaryPillHeight = isTablet ? 34 : 30;
  const summaryPillPadding = isNarrowPhone ? "0 10px" : "0 12px";
  const summaryMonoSize = isNarrowPhone ? 11.5 : 12.5;
  const childRowPadding = `${T.spacing.md}px`;
  const sectionTitle = isNarrowPhone ? "Credit Cards" : "Credit Card Balances";
  const sectionAccent = T.accent.portfolioDebt || T.status.amber;
  const displayMoney = (value: number) => {
    const formatted = fmt(value);
    return privacyMode ? maskCurrencyText(formatted) : formatted;
  };
  const sectionSubtitle = debts.length > 0
    ? `${debts.length} ${debts.length === 1 ? "card balance is" : "card balances are"} included in this audit.`
    : hasAvailableCards
      ? "Add only the debt balances you want considered in this briefing."
      : "Add a saved credit card so this audit uses the same balances as Vault.";
  const actionClusterStyle: CSSProperties = {
    display: "inline-flex",
    alignItems: "center",
    gap: 10,
    flexWrap: "wrap",
    flexShrink: 0,
    whiteSpace: "nowrap",
    justifyContent: stackHeaderActions ? "flex-start" : "flex-end",
    gridColumn: stackHeaderActions ? "2 / -1" : undefined,
  };
  const auditBadgeStyle: CSSProperties = {
    height: AUDIT_ACTION_HEIGHT,
    padding: 0,
    borderRadius: 0,
    border: "none",
    background: "transparent",
    color: T._mode === "light" ? T.text.dim : sectionAccent,
    fontSize: 9,
    fontWeight: 850,
    fontFamily: T.font.mono,
    letterSpacing: "0.05em",
    textTransform: "uppercase",
    display: "inline-flex",
    alignItems: "center",
    whiteSpace: "nowrap",
    flexShrink: 0,
  };
  const addButtonStyle: CSSProperties = {
    width: "auto",
    height: AUDIT_ACTION_HEIGHT,
    minHeight: AUDIT_ACTION_HEIGHT,
    maxHeight: AUDIT_ACTION_HEIGHT,
    padding: 0,
    borderRadius: 0,
    border: "none",
    borderLeft: `1px solid ${vaultColorAlpha(sectionAccent, "34")}`,
    background: "transparent",
    color: T._mode === "light" ? T.text.primary : sectionAccent,
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    gap: T.spacing.xs,
    fontSize: 11,
    fontWeight: 850,
    cursor: "pointer",
    boxShadow: "none",
    whiteSpace: "nowrap",
    flexShrink: 0,
  };

  return (
    <div
      style={{
        marginBottom: 0,
        position: "relative",
        overflow: "hidden",
        ...sectionOpenStyle(sectionAccent, { gap: 0, padding: "0" }),
        borderBottom: `1px solid ${T.border.subtle}`,
      }}
    >
      <div
        style={{
          minHeight: 70,
          padding: AUDIT_SECTION_HEADER_PADDING,
          display: "grid",
          gridTemplateColumns: stackHeaderActions ? "34px minmax(0, 1fr)" : "34px minmax(0, 1fr) auto",
          alignItems: stackHeaderActions ? "start" : "center",
          gap: T.spacing.sm,
          background: `linear-gradient(90deg, ${vaultColorAlpha(sectionAccent, "10")} 0%, ${vaultColorAlpha(sectionAccent, "05")} 42%, transparent 86%)`,
          borderBottom: `1px solid ${T.border.subtle}`,
          boxShadow: `inset 2px 0 0 ${vaultColorAlpha(sectionAccent, "34")}`,
        }}
      >
        <div style={sectionIconTileStyle(sectionAccent)}>
          <CreditCard size={14} color={sectionAccent} />
        </div>
        <div style={{ minWidth: 0, display: "grid", gap: T.spacing.xs }}>
          <h2
            style={{
              margin: 0,
              fontSize: 16.5,
              fontWeight: 850,
              color: T.text.prominent || T.text.primary,
              letterSpacing: 0,
              lineHeight: 1.12,
              minWidth: 0,
              overflow: "visible",
              textOverflow: "clip",
              whiteSpace: "normal",
            }}
          >
            {sectionTitle}
          </h2>
          <div style={{ fontSize: 11, color: T.text.muted, lineHeight: 1.45 }}>{sectionSubtitle}</div>
        </div>
        <div style={actionClusterStyle}>
          <span style={auditBadgeStyle}>{debts.length} in audit</span>
          {debts.length > 0 && (
            <div
              style={{
                minHeight: summaryPillHeight,
                padding: summaryPillPadding,
                paddingLeft: 10,
                borderRadius: 0,
                border: "none",
                borderLeft: `1px solid ${vaultColorAlpha(sectionAccent, "34")}`,
                background: "transparent",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                flexShrink: 0,
                whiteSpace: "nowrap",
              }}
            >
              <Mono size={summaryMonoSize} weight={800} color={T._mode === "light" ? T.text.primary : sectionAccent}>
                {displayMoney(totalBalance)}
              </Mono>
            </div>
          )}
          {addableOptions.length > 0 ? (
            <SectionAddControl
              accent={sectionAccent}
              buttonAriaLabel="Add card balance to audit"
              options={addableOptions}
              pickerLabel="Choose card to add"
              placeholder="Select card…"
              onSelect={handleAddCard}
              iconOnly={false}
              controlHeight={AUDIT_ACTION_HEIGHT}
              controlWidth={AUDIT_ADD_BUTTON_WIDTH}
            />
          ) : onAddCardAccount ? (
            <button
              type="button"
              aria-label="Add credit card account"
              className="hover-btn"
              onClick={onAddCardAccount}
              style={addButtonStyle}
            >
              <Plus size={13} strokeWidth={2.8} />
              Add
            </button>
          ) : null}
        </div>
      </div>
      {debts.length > 0 && (
        <div style={{ display: "grid" }}>
          {debts.map((debt, index) => {
            const liveBalance = debt.cardId ? liveDebtBalanceByCardId.get(debt.cardId) : undefined;
            const hasLiveBalance = liveBalance !== undefined;
            const isOverridden = Boolean(debt.cardId && debtOverrides[debt.cardId]);
            const fullName = debt.name || (debt.cardId ? debt.cardId : `Card ${index + 1}`);
            const displayName = debt.cardId ? cardDisplayNames[debt.cardId] || fullName : fullName;
            const isCardSelected = Boolean(debt.cardId);
            const isEditingLiveBalance = Boolean(
              hasLiveBalance && debt.cardId && editingDebt?.index === index && editingDebt.cardId === debt.cardId
            );
            const liveEditValue = isEditingLiveBalance ? editingDebt?.draft ?? "" : debt.balance;
            const beginLiveBalanceEdit = () => {
              if (!debt.cardId || liveBalance === undefined) return;
              const committedValue = isOverridden && String(debt.balance).trim() ? debt.balance : liveBalance;
              beginDebtEdit(index, debt.cardId, committedValue);
            };
            const resetLiveBalanceEdit = () => {
              setEditingDebt((current) => current?.index === index ? null : current);
              if (isOverridden && debt.cardId && liveBalance !== undefined) {
                onResetDebtOverride(index, debt.cardId, liveBalance);
              }
            };
            const liveBalanceEditor = debt.cardId && liveBalance !== undefined ? (
              <InlineOverrideMoneyInput
                label={`Debt balance ${index + 1}`}
                value={liveEditValue}
                onChange={(event) => changeDebtDraft(index, sanitizeDollar(event.target.value))}
                placeholder={`${fmt(liveBalance)}`}
                tone="danger"
                onReset={resetLiveBalanceEdit}
                accentColor={sectionAccent}
                autoFocus={isEditingLiveBalance}
                onEdit={beginLiveBalanceEdit}
                onCommit={() => commitDebtEdit(index, debt.cardId as string)}
                onCancel={() => cancelDebtEdit(index)}
              />
            ) : null;

            return (
              <div
                key={index}
                className="slide-up"
                style={{
                  ...sectionListRowStyle(),
                  display: "grid",
                  gridTemplateColumns: debtRowGrid,
                  alignItems: "center",
                  gap: 10,
                  padding: childRowPadding,
                  borderRadius: 0,
                  background: isOverridden ? vaultColorAlpha(sectionAccent, "08") : "transparent",
                  boxShadow: "none",
                  transition: "transform 0.2s ease, opacity 0.2s ease, background-color 0.2s ease, border-color 0.2s ease, color 0.2s ease, box-shadow 0.2s ease",
                  animationDelay: `${index * 0.06}s`,
                }}
              >
                <div
                  style={
                    isCardSelected
                      ? {
                          minWidth: 0,
                          gridColumn: isNarrowPhone ? "1 / 2" : undefined,
                        }
                      : {
                          minWidth: 0,
                          gridColumn: isNarrowPhone ? "1 / 2" : "1 / 3",
                        }
                  }
                >
                  {debt.cardId ? (
                    <div style={{ display: "flex", alignItems: "flex-start", gap: 7, minWidth: 0 }}>
                      <div style={{ width: 6, height: 6, borderRadius: 3, background: sectionAccent, flexShrink: 0, marginTop: 4 }} />
                      <div style={{ minWidth: 0 }}>
                        <div
                          style={{
                            fontSize: 12,
                            fontWeight: 700,
                            color: T.text.primary,
                            lineHeight: 1.3,
                            display: "-webkit-box",
                            WebkitLineClamp: 2,
                            WebkitBoxOrient: "vertical",
                            overflow: "hidden",
                          }}
                        >
                          {displayName}
                        </div>
                        <div style={{ fontSize: 10, color: T.text.dim, marginTop: 2 }}>
                          {isOverridden ? "Manual override" : hasLiveBalance ? "Live balance" : "Manual entry"}
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div style={{ display: "grid", gap: 6 }}>
                      <div
                        style={{
                          fontSize: 10,
                          fontWeight: 800,
                          color: T.text.dim,
                          fontFamily: T.font.mono,
                          letterSpacing: "0.05em",
                          textTransform: "uppercase",
                        }}
                      >
                        Choose card
                      </div>
                      <CustomSelect
                        ariaLabel={`Debt card ${index + 1}`}
                        value={debt.cardId || debt.name || ""}
                        onChange={(value) => onSelectDebtCard(index, value)}
                        placeholder="Select card…"
                        options={cardOptions}
                      />
                    </div>
                  )}
                </div>

                {isNarrowPhone && isCardSelected && hasLiveBalance && !isOverridden && !isEditingLiveBalance ? (
                  <>
                    <button
                      type="button"
                      aria-label={`Edit debt balance ${index + 1}`}
                      onClick={beginLiveBalanceEdit}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        width: "fit-content",
                        minHeight: rowActionSize + 2,
                        background: "transparent",
                        border: "none",
                        borderRadius: 0,
                        padding: "0 4px",
                        whiteSpace: "nowrap",
                        transition:
                          "transform 0.2s ease, opacity 0.2s ease, background-color 0.2s ease, border-color 0.2s ease, color 0.2s ease, box-shadow 0.2s ease",
                        justifySelf: "end",
                        alignSelf: "center",
                        flexShrink: 0,
                      }}
                    >
                      <Mono size={12.5} weight={800} color={sectionAccent}>
                        {displayMoney(liveBalance)}
                      </Mono>
                    </button>
                    <button
                      type="button"
                      aria-label={`Remove ${fullName} from this audit`}
                      onClick={() => onRemoveDebtRow(index)}
                      style={{
                        width: rowActionSize,
                        height: rowActionSize,
                        borderRadius: 0,
                        border: "none",
                        background: "transparent",
                        color: sectionAccent,
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        flexShrink: 0,
                      }}
                    >
                      <Trash2 size={11} />
                    </button>
                  </>
                ) : isNarrowPhone && isCardSelected ? (
                  <>
                    {(isOverridden || isEditingLiveBalance) && hasLiveBalance && debt.cardId ? (
                      <div style={{ minWidth: 0, width: "100%", maxWidth: 168, justifySelf: "end" }}>
                        {liveBalanceEditor}
                      </div>
                    ) : (
                      <div style={{ minWidth: 0, width: "100%", maxWidth: 168, justifySelf: "end" }}>
                        <InlineOverrideMoneyInput
                          label={`Debt balance ${index + 1}`}
                          value={debt.balance}
                          onChange={(event) => onChangeDebtBalance(index, sanitizeDollar(event.target.value))}
                          placeholder={hasLiveBalance ? `${fmt(liveBalance)}` : "0.00"}
                          resetVisible={false}
                          accentColor={sectionAccent}
                          autoFocus={debt.balance === ""}
                        />
                      </div>
                    )}
                    <button
                      type="button"
                      aria-label={`Remove ${fullName} from this audit`}
                      onClick={() => onRemoveDebtRow(index)}
                      style={{
                        width: rowActionSize,
                        height: rowActionSize,
                        borderRadius: 0,
                        border: "none",
                        background: "transparent",
                        color: sectionAccent,
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        flexShrink: 0,
                        justifySelf: "end",
                        alignSelf: "center",
                      }}
                    >
                      <Trash2 size={11} />
                    </button>
                  </>
                ) : (
                  <>
                    <div
                      style={
                        isCardSelected
                          ? {
                              minWidth: 0,
                              maxWidth: isNarrowPhone ? 210 : undefined,
                              gridColumn: isNarrowPhone ? "1 / 2" : undefined,
                              gridRow: isNarrowPhone ? "2 / 3" : undefined,
                              alignSelf: "center",
                            }
                          : {
                              minWidth: 0,
                              gridColumn: isNarrowPhone ? "1 / -1" : "1 / 3",
                              gridRow: isNarrowPhone ? "2 / 3" : undefined,
                            }
                      }
                    >
                      {hasLiveBalance && !isOverridden && !isEditingLiveBalance ? (
                        <button
                          type="button"
                          aria-label={`Edit debt balance ${index + 1}`}
                          onClick={beginLiveBalanceEdit}
                          style={{
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                            width: isNarrowPhone ? "fit-content" : "100%",
                            minWidth: isNarrowPhone ? 132 : undefined,
                            maxWidth: isNarrowPhone ? "100%" : undefined,
                            minHeight: rowActionSize + 2,
                            background: "transparent",
                            border: "none",
                            borderRadius: 0,
                            padding: "0 4px",
                            transition:
                              "transform 0.2s ease, opacity 0.2s ease, background-color 0.2s ease, border-color 0.2s ease, color 0.2s ease, box-shadow 0.2s ease",
                            justifySelf: isNarrowPhone ? "start" : undefined,
                          }}
                        >
                          <Mono size={12.5} weight={800} color={sectionAccent}>
                            {displayMoney(liveBalance)}
                          </Mono>
                        </button>
                      ) : (isOverridden || isEditingLiveBalance) && hasLiveBalance && debt.cardId ? (
                        liveBalanceEditor
                      ) : (
                        <InlineOverrideMoneyInput
                          label={`Debt balance ${index + 1}`}
                          value={debt.balance}
                          onChange={(event) => onChangeDebtBalance(index, sanitizeDollar(event.target.value))}
                          placeholder={hasLiveBalance ? `${fmt(liveBalance)}` : "0.00"}
                          resetVisible={false}
                          accentColor={sectionAccent}
                          autoFocus={debt.balance === ""}
                        />
                      )}
                    </div>

                    <button
                      type="button"
                    aria-label={`Remove ${fullName} from this audit`}
                      onClick={() => onRemoveDebtRow(index)}
                      style={{
                        width: rowActionSize,
                        height: rowActionSize,
                        borderRadius: 0,
                        border: "none",
                        background: "transparent",
                        color: sectionAccent,
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        flexShrink: 0,
                        justifySelf: isNarrowPhone ? "end" : "stretch",
                        gridColumn: isNarrowPhone ? "2 / 3" : undefined,
                        gridRow: isNarrowPhone ? (isCardSelected ? "2 / 3" : "1 / 2") : undefined,
                        alignSelf: "center",
                      }}
                    >
                      <Trash2 size={11} />
                    </button>
                  </>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
