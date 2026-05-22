import type { ChangeEvent, ReactNode } from "react";
import { CustomSelect as UICustomSelect, DI as UIDI } from "../../components.js";
import { T } from "../../constants.js";
import { AlertTriangle, CheckCircle, Plus, Trash2 } from "../../icons";
import { SECTION_TONES, sectionIconTileStyle, sectionOpenStyle } from "../../sectionFrame.js";
import { useResponsiveLayout } from "../../hooks/useResponsiveLayout.js";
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

interface DollarInputProps {
  value: MoneyInput | "";
  onChange: (event: ChangeEvent<HTMLInputElement>) => void;
  placeholder?: string;
  label?: string;
}

interface CustomSelectProps {
  value: string;
  onChange: (value: string) => void;
  options: SelectGroup[];
  placeholder?: string;
  ariaLabel?: string;
  icon?: ReactNode;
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

const DI = UIDI as unknown as (props: DollarInputProps) => ReactNode;
const CustomSelect = UICustomSelect as unknown as (props: CustomSelectProps) => ReactNode;
const AUDIT_SECTION_HEADER_PADDING = `${T.spacing.sm}px ${T.spacing.md}px`;
const AUDIT_ACTION_HEIGHT = 24;
const AUDIT_ADD_BUTTON_WIDTH = 78;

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
  const confirmedChargeCount = pendingCharges.filter((charge) => toNumber(charge.amount) > 0).length;
  const pendingChargeTotal = pendingCharges.reduce((sum, charge) => sum + toNumber(charge.amount), 0);
  const chargeRowGrid = isNarrowPhone
    ? "minmax(0, 1fr) 36px"
    : isTablet
      ? "minmax(0, 1fr) minmax(132px, 176px) 36px"
      : "minmax(0, 1fr) minmax(112px, 148px) 36px";
  const hasPendingCharges = pendingCharges.length > 0;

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
          gridTemplateColumns: "34px minmax(0, 1fr) auto",
          alignItems: "center",
          gap: T.spacing.sm,
          background: "transparent",
          borderBottom: hasPendingCharges ? `1px solid ${T.border.subtle}` : "none",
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
              ? `$${pendingChargeTotal.toFixed(2)} in unposted charges will be included.`
              : "Optional: add charges that have not posted yet so this week’s audit reflects real spending pressure."}
          </div>
        </div>
        <div style={{ display: "inline-flex", alignItems: "center", gap: T.spacing.sm, flexShrink: 0 }}>
          <span
            style={{
              height: AUDIT_ACTION_HEIGHT,
              padding: `0 ${T.spacing.sm}px`,
              borderRadius: 999,
              border: `1px solid ${T._mode === "light" ? T.border.subtle : `${SECTION_TONES.watch}35`}`,
              background: T._mode === "light" ? T.bg.surface : `${SECTION_TONES.watch}10`,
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
            }}
          >
            {pendingCharges.length} in audit
          </span>
          <button type="button"
            onClick={onAddCharge}
            aria-label="Add pending charge to audit"
            style={{
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              gap: T.spacing.xs,
              width: AUDIT_ADD_BUTTON_WIDTH,
              height: AUDIT_ACTION_HEIGHT,
              minHeight: AUDIT_ACTION_HEIGHT,
              padding: 0,
              borderRadius: 999,
              border: `1px solid ${T._mode === "light" ? T.border.default : `${SECTION_TONES.watch}38`}`,
              background: T._mode === "light" ? T.bg.surface : `${SECTION_TONES.watch}12`,
              color: T._mode === "light" ? T.text.primary : SECTION_TONES.watch,
              fontSize: 11,
              fontWeight: 850,
              whiteSpace: "nowrap",
              boxShadow: "none",
            }}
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
              background: charge.confirmed ? `${T.status.green}08` : "transparent",
            borderRadius: 0,
            padding: isNarrowPhone ? "9px 10px" : "10px 12px",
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
              gap: 8,
              alignItems: isNarrowPhone ? "start" : "center",
              marginBottom: 6,
            }}
          >
            <div style={{ minWidth: 0, gridColumn: isNarrowPhone ? "1 / 2" : undefined }}>
              <CustomSelect
                ariaLabel={`Pending charge card ${index + 1}`}
                value={charge.cardId || ""}
                onChange={(value) => onSelectCard(index, value)}
                placeholder="Card…"
                options={cardOptions}
              />
            </div>
            <div
              style={{
                minWidth: 0,
                gridColumn: isNarrowPhone ? "1 / -1" : undefined,
                gridRow: isNarrowPhone ? "2 / 3" : undefined,
              }}
            >
              <DI
                value={charge.amount}
                onChange={(event) => onChangeAmount(index, sanitizeDollar(event.target.value))}
              />
            </div>
            <button type="button"
              onClick={() => onRemoveCharge(index)}
              style={{
                width: 36,
                height: 36,
                borderRadius: T.radius.sm,
                border: "none",
                background: T.status.redDim,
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
                padding: "7px 10px",
                borderRadius: T.radius.md,
                border: `1px solid ${T.border.default}`,
                background: T.bg.card,
                color: T.text.primary,
                fontSize: 11,
              }}
            />
            <button type="button"
              onClick={() => onToggleConfirmed(index)}
              style={{
                padding: "7px 12px",
                borderRadius: T.radius.md,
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
                border: charge.confirmed ? `1px solid ${T.status.green}30` : `1px solid ${T.status.amber}40`,
                background: charge.confirmed ? T.status.greenDim : T.status.amberDim,
                color: charge.confirmed ? T.status.green : T.status.amber,
              }}
            >
              {charge.confirmed ? (
                <>
                  <CheckCircle size={11} />
                  OK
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
      {confirmedChargeCount > 1 && (
        <div
          style={{ fontSize: 10, fontFamily: T.font.mono, color: T.text.secondary, textAlign: "right", marginTop: 2 }}
        >
          {confirmedChargeCount} active pending items
        </div>
      )}
    </div>
  );
}
