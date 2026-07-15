import { useState, type CSSProperties, type ReactNode } from "react";
import { Mono as UIMono } from "../../components.js";
import { T } from "../../constants.js";
import { Landmark, Plus, Trash2, Vault } from "../../icons";
import { vaultColorAlpha } from "../../portfolio/vaultHeaderStyles.js";
import { maskCurrencyText, usePrivacyMode } from "../../privacyDisplay.js";
import { sectionIconTileStyle, sectionListRowStyle, sectionOpenStyle } from "../../sectionFrame.js";
import { fmt } from "../../utils.js";
import { useResponsiveLayout } from "../../hooks/useResponsiveLayout.js";
import { InlineOverrideMoneyInput } from "./InlineOverrideMoneyInput";
import { SectionAddControl } from "./SectionAddControl";
import { getEffectiveCashAccountTotal, type CashAccountMeta } from "./model.js";
import { sanitizeDollar, type MoneyInput } from "./utils.js";

interface MonoProps {
  children?: ReactNode;
  color?: string;
  size?: number;
  weight?: number;
  style?: CSSProperties;
}

interface CashAccountSectionProps {
  meta: CashAccountMeta;
  toneColor: string;
  title: string;
  accountOverrides: Record<string, MoneyInput | undefined>;
  onOverrideAccount: (id: string, value: MoneyInput) => void;
  onResetAccount: (id: string) => void;
  inputLabel: string;
  hiddenAccounts: CashAccountMeta["accounts"];
  onRemoveAccount: (id: string) => void;
  onRestoreAccount: (id: string) => void;
  onAddAccount?: () => void;
}

const Mono = UIMono as unknown as (props: MonoProps) => ReactNode;
const ACCOUNT_ROW_GRID = "minmax(0, 1fr) minmax(112px, 168px) 34px";
const AUDIT_SECTION_GAP = T.spacing.md;
const CASH_SECTION_HEADER_MIN_HEIGHT = 64;
const CASH_SECTION_HEADER_PADDING = `${T.spacing.md}px ${AUDIT_SECTION_GAP}px ${T.spacing.sm}px`;
const AUDIT_ACTION_HEIGHT = 24;
const AUDIT_ACTION_WIDTH = 96;

export function CashAccountSection({
  meta,
  toneColor,
  title,
  accountOverrides,
  onOverrideAccount,
  onResetAccount,
  inputLabel,
  hiddenAccounts,
  onRemoveAccount,
  onRestoreAccount,
  onAddAccount,
}: CashAccountSectionProps) {
  const [editingAccount, setEditingAccount] = useState<{ id: string; draft: MoneyInput } | null>(null);
  const { isNarrowPhone, isTablet } = useResponsiveLayout();
  const privacyMode = usePrivacyMode();
  const hasAccounts = meta.accounts.length > 0;
  const hasLinkedAccounts = hasAccounts || hiddenAccounts.length > 0;
  const visibleCount = meta.accounts.length;
  const effectiveTotal = getEffectiveCashAccountTotal(meta, accountOverrides);
  const rowActionSize = isTablet ? 36 : 34;
  const stackHeaderActions = isTablet || isNarrowPhone;
  const accountRowGrid = isNarrowPhone
    ? `minmax(0, 1fr) minmax(96px, 168px) ${rowActionSize}px`
    : isTablet
      ? "minmax(0, 1fr) minmax(136px, 188px) 36px"
      : ACCOUNT_ROW_GRID;
  const addableOptions = hiddenAccounts.map((account) => ({
    id: account.id,
    label: account.displayLabel,
  }));
  const summaryPillHeight = isTablet ? 34 : 30;
  const summaryPillPadding = isNarrowPhone ? "0 10px" : "0 12px";
  const summaryMonoSize = isNarrowPhone ? 11.5 : 12.5;
  const childRowPadding = `${T.spacing.md}px`;
  const isCheckingSection = title.toLowerCase().includes("checking");
  const HeaderIcon = isCheckingSection ? Landmark : Vault;
  const displayTitle = isNarrowPhone ? (isCheckingSection ? "Checking" : "Savings") : title;
  const emptySubtitle = `Add a saved ${inputLabel.toLowerCase().replace(" balance", "")} account so this audit uses the same balances as Vault.`;
  const displayMoney = (value: number) => {
    const formatted = fmt(value);
    return privacyMode ? maskCurrencyText(formatted) : formatted;
  };
  const sectionSubtitle = hasAccounts
    ? `${visibleCount} ${visibleCount === 1 ? "account is" : "accounts are"} included in this audit.`
    : hasLinkedAccounts
      ? "No accounts are currently included. Add back only the balances you want this briefing to consider."
      : emptySubtitle;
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
    width: "auto",
    padding: 0,
    borderRadius: 0,
    border: "none",
    background: "transparent",
    color: T._mode === "light" ? T.text.dim : toneColor,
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
    border: "none",
    borderLeft: `1px solid ${vaultColorAlpha(toneColor, "34")}`,
    borderRadius: 0,
    background: "transparent",
    color: T._mode === "light" ? T.text.primary : toneColor,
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
  const beginAccountEdit = (id: string, value: MoneyInput) => {
    setEditingAccount({ id, draft: String(value) });
  };
  const changeAccountDraft = (id: string, value: MoneyInput) => {
    setEditingAccount((current) => current?.id === id ? { ...current, draft: value } : current);
  };
  const cancelAccountEdit = (id: string) => {
    setEditingAccount((current) => current?.id === id ? null : current);
  };
  const commitAccountEdit = (id: string) => {
    const draft = editingAccount?.id === id ? String(editingAccount.draft).trim() : "";
    setEditingAccount(null);
    if (draft) onOverrideAccount(id, draft);
  };

  return (
    <div
      style={{
        marginBottom: 0,
        position: "relative",
        overflow: "hidden",
        ...sectionOpenStyle(toneColor, { gap: 0, padding: "0" }),
        borderBottom: `1px solid ${T.border.subtle}`,
      }}
    >
      <div
        style={{
          minHeight: CASH_SECTION_HEADER_MIN_HEIGHT,
          padding: CASH_SECTION_HEADER_PADDING,
          display: "grid",
          gridTemplateColumns: stackHeaderActions ? "34px minmax(0, 1fr)" : "34px minmax(0, 1fr) auto",
          alignItems: stackHeaderActions ? "start" : "center",
          gap: T.spacing.sm,
          background: `linear-gradient(90deg, ${vaultColorAlpha(toneColor, "10")} 0%, ${vaultColorAlpha(toneColor, "05")} 42%, transparent 86%)`,
          borderBottom: hasAccounts || hasLinkedAccounts || effectiveTotal !== null ? `1px solid ${T.border.subtle}` : "none",
          boxShadow: `inset 2px 0 0 ${vaultColorAlpha(toneColor, "34")}`,
        }}
      >
        <div style={sectionIconTileStyle(toneColor)}>
          <HeaderIcon size={14} color={toneColor} />
        </div>
        <div
          style={{ minWidth: 0, display: "grid", gap: T.spacing.xs }}
        >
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
            {displayTitle}
          </h2>
          <div style={{ fontSize: 11, color: T.text.muted, lineHeight: 1.45 }}>{sectionSubtitle}</div>
        </div>
        <div style={actionClusterStyle}>
          <span style={auditBadgeStyle}>{visibleCount} in audit</span>
          {effectiveTotal !== null && (
            <div
              style={{
                minHeight: summaryPillHeight,
                padding: summaryPillPadding,
                width: "auto",
                paddingLeft: 10,
                borderRadius: 0,
                border: "none",
                borderLeft: `1px solid ${vaultColorAlpha(toneColor, "34")}`,
                background: "transparent",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                flexShrink: 0,
                whiteSpace: "nowrap",
              }}
            >
              <Mono size={summaryMonoSize} weight={800} color={T._mode === "light" ? T.text.primary : toneColor}>
                {displayMoney(effectiveTotal)}
              </Mono>
            </div>
          )}
          {addableOptions.length > 0 ? (
            <SectionAddControl
              accent={toneColor}
              buttonAriaLabel={`Add ${title.toLowerCase()} to audit`}
              options={addableOptions}
              pickerLabel="Choose account to add"
              placeholder="Select account…"
              onSelect={onRestoreAccount}
              iconOnly={false}
              controlHeight={AUDIT_ACTION_HEIGHT}
              controlWidth={AUDIT_ACTION_WIDTH}
            />
          ) : onAddAccount ? (
            <button
              type="button"
              aria-label={`Open new account sheet for ${title.toLowerCase()}`}
              className="hover-btn"
              onClick={onAddAccount}
              style={addButtonStyle}
            >
              <Plus size={13} strokeWidth={2.8} />
              Add
            </button>
          ) : null}
        </div>
      </div>

      {hasAccounts ? (
        <div style={{ display: "grid" }}>
          {meta.accounts.map((account, index) => {
            const overrideValue = accountOverrides[account.id];
            const isOverridden = overrideValue !== undefined;
            const isEditing = editingAccount?.id === account.id;
            const committedValue = isOverridden && String(overrideValue ?? "").trim()
              ? overrideValue
              : account.amount;
            const inputValue = isEditing ? editingAccount.draft : (overrideValue ?? "");
            const resetAccountEdit = () => {
              setEditingAccount((current) => current?.id === account.id ? null : current);
              if (isOverridden) onResetAccount(account.id);
            };
            const accountOverrideInput = (
              <InlineOverrideMoneyInput
                label={`${account.displayLabel} override`}
                value={inputValue}
                onChange={(event) => changeAccountDraft(account.id, sanitizeDollar(event.target.value))}
                placeholder={fmt(account.amount)}
                onReset={resetAccountEdit}
                resetVisible={isOverridden || isEditing}
                accentColor={toneColor}
                autoFocus={isEditing}
                onEdit={() => beginAccountEdit(account.id, committedValue)}
                onCommit={() => commitAccountEdit(account.id)}
                onCancel={() => cancelAccountEdit(account.id)}
              />
            );

            return (
              <div
                key={account.id}
                className="slide-up"
                style={{
                  ...sectionListRowStyle(),
                  display: "grid",
                  gridTemplateColumns: accountRowGrid,
                  alignItems: "center",
                  gap: T.spacing.md,
                  padding: childRowPadding,
                  borderRadius: 0,
                  background: isOverridden ? vaultColorAlpha(toneColor, "08") : "transparent",
                  boxShadow: "none",
                  transition: "transform 0.2s ease, opacity 0.2s ease, background-color 0.2s ease, border-color 0.2s ease, color 0.2s ease, box-shadow 0.2s ease",
                  animationDelay: `${index * 0.05}s`,
                }}
              >
                <div style={{ minWidth: 0, gridColumn: isNarrowPhone ? "1 / 2" : undefined }}>
                  <div style={{ display: "flex", alignItems: "flex-start", gap: 7, minWidth: 0 }}>
                    <div
                      style={{
                        width: 6,
                        height: 6,
                        borderRadius: 3,
                        background: toneColor,
                        flexShrink: 0,
                        marginTop: 4,
                      }}
                    />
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
                        {account.displayLabel}
                      </div>
                      <div style={{ fontSize: 10, color: T.text.dim, marginTop: 2 }}>
                        {isOverridden ? "Manual override" : "Linked balance"}
                      </div>
                    </div>
                  </div>
                </div>

                {isNarrowPhone && !isOverridden && !isEditing ? (
                  <>
                    <button
                      type="button"
                      aria-label={`Edit ${account.displayLabel} override`}
                      onClick={() => beginAccountEdit(account.id, committedValue)}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "flex-end",
                        width: "fit-content",
                        minHeight: rowActionSize,
                        background: "transparent",
                        border: "none",
                        borderRadius: 0,
                        padding: "0 4px",
                        whiteSpace: "nowrap",
                        flexShrink: 0,
                        justifySelf: "end",
                        alignSelf: "center",
                        transition: "transform 0.2s ease, opacity 0.2s ease, background-color 0.2s ease, border-color 0.2s ease, color 0.2s ease, box-shadow 0.2s ease",
                      }}
                    >
                      <Mono size={12.5} weight={800} color={T.text.secondary}>
                        {displayMoney(account.amount)}
                      </Mono>
                    </button>
                    <button type="button"
                      aria-label={`Remove ${account.displayLabel} from this audit`}
                      onClick={() => onRemoveAccount(account.id)}
                      style={{
                        width: rowActionSize,
                        height: rowActionSize,
                        borderRadius: 0,
                        border: "none",
                        background: "transparent",
                        color: toneColor,
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        flexShrink: 0,
                      }}
                    >
                      <Trash2 size={11} />
                    </button>
                  </>
                ) : isNarrowPhone ? (
                  <>
                    <div style={{ minWidth: 0, width: "100%", maxWidth: 168, justifySelf: "end" }}>
                      {accountOverrideInput}
                    </div>
                    <button type="button"
                      aria-label={`Remove ${account.displayLabel} from this audit`}
                      onClick={() => onRemoveAccount(account.id)}
                      style={{
                        width: rowActionSize,
                        height: rowActionSize,
                        borderRadius: 0,
                        border: "none",
                        background: "transparent",
                        color: toneColor,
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
                    {isOverridden || isEditing ? (
                      <div
                        style={{
                          minWidth: 0,
                        }}
                      >
                        {accountOverrideInput}
                      </div>
                    ) : (
                      <button type="button"
                        aria-label={`Edit ${account.displayLabel} override`}
                        onClick={() => beginAccountEdit(account.id, committedValue)}
                        style={{
                          display: "flex",
                          alignItems: "center",
                        justifyContent: "flex-end",
                        width: "100%",
                        minHeight: rowActionSize + 2,
                          background: "transparent",
                          border: "none",
                          borderRadius: 0,
                          padding: "0 4px",
                          flexShrink: 0,
                          transition: "transform 0.2s ease, opacity 0.2s ease, background-color 0.2s ease, border-color 0.2s ease, color 0.2s ease, box-shadow 0.2s ease",
                        }}
                      >
                        <Mono size={12.5} weight={800} color={T.text.secondary}>
                          {displayMoney(account.amount)}
                        </Mono>
                      </button>
                    )}
                    <button type="button"
                      aria-label={`Remove ${account.displayLabel} from this audit`}
                      onClick={() => onRemoveAccount(account.id)}
                      style={{
                        width: rowActionSize,
                        height: rowActionSize,
                        borderRadius: 0,
                        border: "none",
                        background: "transparent",
                        color: toneColor,
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        flexShrink: 0,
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
      ) : hasLinkedAccounts ? (
        <div style={{ display: "grid" }}>
          <div
            style={{
              padding: "12px 14px",
              paddingLeft: isNarrowPhone ? 36 : 46,
              borderRadius: 0,
              background: "transparent",
              border: "none",
              color: T.text.secondary,
              fontSize: 12,
              lineHeight: 1.5,
            }}
          >
            No accounts are currently included. Add back only the balances you want this briefing to consider.
                </div>
              </div>
      ) : null}
    </div>
  );
}
