import type { CSSProperties } from "react";
import { T } from "../../constants.js";
import { AlertTriangle, CheckCircle, Plus, Trash2 } from "../../icons";
import { vaultColorAlpha } from "../../portfolio/vaultHeaderStyles.js";
import { maskCurrencyText, usePrivacyMode } from "../../privacyDisplay.js";
import { SECTION_TONES, sectionIconTileStyle, sectionOpenStyle } from "../../sectionFrame.js";
import { useResponsiveLayout } from "../../hooks/useResponsiveLayout.js";
import { InlineOverrideMoneyInput } from "./InlineOverrideMoneyInput";
import { sanitizeDollar, toNumber, type MoneyInput } from "./utils.js";
import type { PendingCharge } from "./model.js";

interface SelectOption {
  value: string;
  label: string;
}

interface SelectGroup {
  label: string;
  options: SelectOption[];
}

interface PendingChargesSectionProps {
  pendingCharges: PendingCharge[];
  cardOptions: SelectGroup[];
  onAddCharge: () => void;
  onSelectCard: (index: number, cardId: string) => void;
  onChangeAmount: (index: number, value: MoneyInput) => void;
  onRemoveCharge: (index: number) => void;
  onChangeDescription: (index: number, value: string) => void;
  onToggleConfirmed: (index: number) => void;
}

const AUDIT_SECTION_HEADER_PADDING = `${T.spacing.sm}px ${T.spacing.md}px`;
const AUDIT_ACTION_HEIGHT = 24;

export function PendingChargesSection({
  pendingCharges,
  cardOptions,
  onAddCharge,
  onSelectCard,
  onChangeAmount,
  onRemoveCharge,
  onChangeDescription,
  onToggleConfirmed,
}: PendingChargesSectionProps) {
  const { isNarrowPhone, isTablet } = useResponsiveLayout();
  const privacyMode = usePrivacyMode();
  const stackHeaderActions = isNarrowPhone || isTablet;
  const pendingChargeTotal = pendingCharges.reduce((sum, charge) => sum + toNumber(charge.amount), 0);
  const pendingChargeTotalLabel = `$${pendingChargeTotal.toFixed(2)}`;
  const displayPendingChargeTotal = privacyMode ? maskCurrencyText(pendingChargeTotalLabel) : pendingChargeTotalLabel;
  const chargeRowGrid = isNarrowPhone
    ? "minmax(0, 1fr) 28px"
    : isTablet
      ? "minmax(0, 1fr) minmax(120px, 156px) 28px"
      : "minmax(0, 1fr) minmax(108px, 136px) 28px";
  const hasPendingCharges = pendingCharges.length > 0;
  const childRowPadding = isNarrowPhone ? "12px 0 12px 36px" : "12px 0 12px 46px";
  const actionClusterStyle = {
    display: "inline-flex",
    alignItems: "center",
    gap: 10,
    flexWrap: "wrap",
    flexShrink: 0,
    gridColumn: stackHeaderActions ? "2 / -1" : undefined,
    justifyContent: stackHeaderActions ? "flex-start" : "flex-end",
    whiteSpace: "nowrap",
  } satisfies CSSProperties;
  const auditBadgeStyle = {
    height: AUDIT_ACTION_HEIGHT,
    padding: 0,
    border: "none",
    borderRadius: 0,
    background: "transparent",
    color: T._mode === "light" ? T.text.dim : SECTION_TONES.watch,
    fontSize: 9,
    fontWeight: 850,
    fontFamily: T.font.mono,
    letterSpacing: "0.05em",
    textTransform: "uppercase",
    display: "inline-flex",
    alignItems: "center",
    whiteSpace: "nowrap",
    flexShrink: 0,
  } satisfies CSSProperties;
  const flatActionButton = {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    gap: T.spacing.xs,
    width: "auto",
    height: AUDIT_ACTION_HEIGHT,
    minHeight: AUDIT_ACTION_HEIGHT,
    padding: 0,
    paddingLeft: 10,
    border: "none",
    borderLeft: `1px solid ${vaultColorAlpha(SECTION_TONES.watch, "34")}`,
    borderRadius: 0,
    background: "transparent",
    color: T._mode === "light" ? T.text.primary : SECTION_TONES.watch,
    fontSize: 11,
    fontWeight: 850,
    whiteSpace: "nowrap",
    boxShadow: "none",
    flexShrink: 0,
  } satisfies CSSProperties;

  return (
    <div
      style={{
        marginBottom: 0,
        position: "relative",
        overflow: "hidden",
        ...sectionOpenStyle(SECTION_TONES.watch, { gap: 0, padding: "0" }),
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
          background: `linear-gradient(90deg, ${vaultColorAlpha(SECTION_TONES.watch, "10")} 0%, ${vaultColorAlpha(SECTION_TONES.watch, "05")} 42%, transparent 86%)`,
          borderBottom: hasPendingCharges ? `1px solid ${T.border.subtle}` : "none",
          boxShadow: `inset 2px 0 0 ${vaultColorAlpha(SECTION_TONES.watch, "34")}`,
        }}
      >
        <div style={sectionIconTileStyle(SECTION_TONES.watch)}>
          <AlertTriangle size={14} color={SECTION_TONES.watch} />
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
            }}
          >
            Pending Charges
          </h2>
          <div
            style={{
              color: T.text.secondary,
              fontSize: 11.5,
              lineHeight: 1.45,
            }}
          >
            {hasPendingCharges
              ? `${displayPendingChargeTotal} in unposted charges will be included.`
              : "Optional: add charges that have not posted yet so this week’s audit reflects real spending pressure."}
          </div>
        </div>
        <div style={actionClusterStyle}>
          <span style={auditBadgeStyle}>
            {pendingCharges.length} in audit
          </span>
          <button type="button"
            onClick={onAddCharge}
            aria-label="Add pending charge to audit"
            style={flatActionButton}
          >
            <Plus size={13} />
            Add
          </button>
        </div>
      </div>
      {pendingCharges.length > 0 && (
        <div style={{ display: "grid" }}>
      {pendingCharges.map((charge, index) => (
        <div
          key={index}
          className="slide-up"
          style={{
            background: charge.confirmed ? vaultColorAlpha(T.status.green, "07") : "transparent",
            borderRadius: 0,
            padding: childRowPadding,
            border: "none",
            borderBottom: index < pendingCharges.length - 1 ? `1px solid ${T.border.subtle}` : "none",
            transition: "border-color .2s",
            animationDelay: `${index * 0.06}s`,
          }}
        >
          <div
            style={{
              display: "grid",
              gridTemplateColumns: chargeRowGrid,
              gap: 10,
              alignItems: isNarrowPhone ? "start" : "center",
              marginBottom: 6,
            }}
          >
            <div style={{ minWidth: 0, gridColumn: isNarrowPhone ? "1 / 2" : undefined }}>
              <select
                data-unstyled="true"
                value={charge.cardId || ""}
                onChange={(event) => onSelectCard(index, event.target.value)}
                aria-label={`Pending charge card ${index + 1}`}
                style={{
                  width: "100%",
                  minHeight: 42,
                  padding: "0 28px 0 0",
                  border: "none",
                  borderRadius: 0,
                  borderBottom: `1.5px solid ${vaultColorAlpha(SECTION_TONES.watch, charge.cardId ? "55" : "30")}`,
                  background: "transparent",
                  color: charge.cardId ? T.text.primary : T.text.muted,
                  fontSize: 13,
                  fontWeight: 850,
                  outline: "none",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
              >
                <option value="">Choose card</option>
                {cardOptions.map((group) => (
                  <optgroup key={group.label} label={group.label}>
                    {group.options.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </div>
            <div
              style={{
                minWidth: 0,
                gridColumn: isNarrowPhone ? "1 / -1" : undefined,
                gridRow: isNarrowPhone ? "2 / 3" : undefined,
              }}
            >
              <InlineOverrideMoneyInput
                label={`Pending charge amount ${index + 1}`}
                value={charge.amount}
                onChange={(event) => onChangeAmount(index, sanitizeDollar(event.target.value))}
                placeholder="0.00"
                resetVisible={false}
                accentColor={SECTION_TONES.watch}
                autoFocus={charge.amount === ""}
              />
            </div>
            <button type="button"
              onClick={() => onRemoveCharge(index)}
              style={{
                width: 28,
                minWidth: 28,
                height: 28,
                minHeight: 28,
                borderRadius: 0,
                border: "none",
                background: "transparent",
                color: T.status.red,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                flexShrink: 0,
                gridColumn: isNarrowPhone ? "2 / 3" : undefined,
                gridRow: isNarrowPhone ? "1 / 2" : undefined,
                justifySelf: "end",
              }}
            >
              <Trash2 size={12} />
            </button>
          </div>
          <div
            style={{
              display: "flex",
              gap: 6,
              alignItems: isNarrowPhone ? "stretch" : "center",
              flexDirection: isNarrowPhone ? "column" : "row",
            }}
          >
            <input
              type="text"
              aria-label={`Pending charge description ${index + 1}`}
              value={charge.description || ""}
              onChange={(event) => onChangeDescription(index, event.target.value)}
              placeholder="Description…"
              style={{
                flex: 1,
                width: "100%",
                boxSizing: "border-box",
                padding: "8px 0",
                borderRadius: 0,
                border: "none",
                borderBottom: `1.5px solid ${vaultColorAlpha(SECTION_TONES.watch, "35")}`,
                background: "transparent",
                color: T.text.primary,
                fontSize: 11,
                outline: "none",
              }}
            />
            <button type="button"
              onClick={() => onToggleConfirmed(index)}
              style={{
                padding: 0,
                paddingLeft: isNarrowPhone ? 0 : 10,
                minHeight: AUDIT_ACTION_HEIGHT,
                borderRadius: 0,
                fontSize: 10,
                fontWeight: 800,
                fontFamily: T.font.mono,
                display: "flex",
                alignItems: "center",
                gap: 4,
                flexShrink: 0,
                justifyContent: "center",
                width: isNarrowPhone ? "100%" : undefined,
                whiteSpace: "nowrap",
                border: "none",
                borderLeft: isNarrowPhone ? "none" : `1px solid ${vaultColorAlpha(charge.confirmed ? T.status.green : SECTION_TONES.watch, "34")}`,
                background: "transparent",
                color: charge.confirmed ? T.status.green : T.status.amber,
              }}
            >
              {charge.confirmed ? (
                <>
                  <CheckCircle size={11} />
                  Saved
                </>
              ) : (
                <>
                  <AlertTriangle size={11} />
                  CONFIRM
                </>
              )}
            </button>
          </div>
        </div>
      ))}
        </div>
      )}
    </div>
  );
}
