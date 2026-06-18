import { useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, MouseEvent, ReactNode } from "react";
import { ChevronDown, MoreHorizontal } from "../icons.js";
import { T } from "../constants.js";
import { normalizeMerchantName } from "../../../shared/merchantIdentity.js";
import BrandMark from "./BrandMark";
import { DynamicFitText } from "./DynamicFitText.js";
import FinancialRow from "./FinancialRow.js";
import type { FinancialRowDensity, FinancialRowDivider } from "./FinancialRow.js";
import PaymentMethodMeta from "./PaymentMethodMeta.js";
import { SignalCard, type SignalCardProps } from "./SignalCard";
import { maskCurrencyText, usePrivacyMode } from "../privacyDisplay.js";

export type SubscriptionRowVariant = "default" | "expanded" | "edit-mode" | "child" | "flat" | "flat-child";
export type SubscriptionRowInset = "default" | "flush";
type SubscriptionRowOverflowKey = "skip" | "manage" | "addToStack" | "editCard" | "changeStack" | "cancel" | "delete";
export type SubscriptionRowOverflowLabels = Partial<Record<SubscriptionRowOverflowKey, string>>;

export interface SubscriptionRowOverflowActions {
  onSkip?: () => void;
  onManage?: () => void;
  onAddToStack?: () => void;
  onEditCard?: () => void;
  onChangeStack?: () => void;
  onCancel?: () => void;
  onDelete?: () => void;
}

export interface SubscriptionRowProps extends SubscriptionRowOverflowActions {
  merchantName: string;
  amount: number | string;
  cadence: string;
  nextRenewalDate: string;
  paymentMethod?: string | null;
  stackName?: string | null;
  signal?: Pick<SignalCardProps, "severity" | "title" | "description"> & { kind?: string };
  recommendationReasoning?: ReactNode;
  recommendationTone?: "success" | "neutral";
  bestCardCallout?: ReactNode;
  variant?: SubscriptionRowVariant;
  density?: FinancialRowDensity;
  divider?: FinancialRowDivider;
  inset?: SubscriptionRowInset;
  collapsible?: boolean;
  expanded?: boolean;
  onToggleExpanded?: () => void;
  toggleLabel?: string;
  scheduleText?: ReactNode;
  overflowLabels?: SubscriptionRowOverflowLabels;
  onEdit: () => void;
  showEditAction?: boolean;
  onSwitchCard?: () => void;
  switchCardLabel?: string;
  children?: ReactNode;
  style?: CSSProperties;
}

function toDisplayMerchantName(rawName: string) {
  const raw = String(rawName || "").trim();
  const descriptorLike =
    /[*_]/.test(raw) ||
    /\.com\b/i.test(raw) ||
    /^[A-Z0-9\s+.-]+$/.test(raw) ||
    /\b(inc|llc|corp|corporation|co|company|usa|us)\b/i.test(raw);
  if (raw && !descriptorLike && /[\s+]/.test(raw)) return raw;

  const normalized = normalizeMerchantName(raw, { merchantName: raw }) || raw;
  return normalized
    .split(/\s+/)
    .filter(Boolean)
    .map((token) => token.charAt(0).toUpperCase() + token.slice(1))
    .join(" ");
}

function formatAmount(amount: number | string) {
  if (typeof amount === "number" && Number.isFinite(amount)) {
    return amount.toLocaleString("en-US", { style: "currency", currency: "USD" });
  }
  return String(amount || "");
}

function formatRenewalDate(value: string) {
  const raw = String(value || "").trim();
  const dashMatch = raw.match(/^(\d{1,2})-(\d{1,2})-(\d{4})$/);
  const isoMatch = raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  const slashMatch = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!dashMatch && !isoMatch && !slashMatch) return raw || "No date";
  const date = dashMatch
    ? new Date(Number(dashMatch[3]), Number(dashMatch[1]) - 1, Number(dashMatch[2]))
    : slashMatch
      ? new Date(Number(slashMatch[3]), Number(slashMatch[1]) - 1, Number(slashMatch[2]))
      : isoMatch
        ? new Date(Number(isoMatch[1]), Number(isoMatch[2]) - 1, Number(isoMatch[3]))
        : null;
  if (!date) return raw || "No date";
  if (Number.isNaN(date.getTime())) return raw || "No date";
  return date.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
}

function actionPillStyle(active = false): CSSProperties {
  return {
    height: 28,
    minHeight: 28,
    borderRadius: 999,
    border: `1px solid ${active ? T.accent.primarySoft : T.border.subtle}`,
    background: active ? T.accent.primaryDim : T.bg.elevated,
    color: active ? T.accent.primary : T.text.secondary,
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    gap: T.spacing.xs,
    padding: `0 ${T.spacing.sm}px`,
    fontFamily: T.font.sans,
    fontSize: T.type.xs.fontSize,
    fontWeight: 850,
    lineHeight: 1,
    whiteSpace: "nowrap",
    cursor: "pointer",
    boxSizing: "border-box",
  };
}

export function SubscriptionRow({
  merchantName,
  amount,
  cadence,
  nextRenewalDate,
  paymentMethod,
  stackName,
  signal,
  recommendationReasoning,
  recommendationTone = "neutral",
  bestCardCallout,
  variant = "default",
  density,
  divider,
  inset = "default",
  collapsible = false,
  expanded = false,
  onToggleExpanded,
  toggleLabel,
  scheduleText,
  overflowLabels,
  onEdit,
  showEditAction = true,
  onSwitchCard,
  switchCardLabel = "Switch card",
  onSkip,
  onManage,
  onAddToStack,
  onEditCard,
  onChangeStack,
  onCancel,
  onDelete,
  children,
  style,
}: SubscriptionRowProps) {
  const privacyMode = usePrivacyMode();
  const [menuOpen, setMenuOpen] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [pressed, setPressed] = useState(false);
  const [focused, setFocused] = useState(false);
  const rowRef = useRef<HTMLDivElement | null>(null);
  const displayName = useMemo(() => toDisplayMerchantName(merchantName), [merchantName]);
  const dueDateLabel = useMemo(() => formatRenewalDate(nextRenewalDate), [nextRenewalDate]);
  const isFlatVariant = variant === "flat" || variant === "flat-child";
  const financialRowVariant = isFlatVariant ? "flat" : variant;
  const financialRowDensity = density || (isFlatVariant ? "default" : undefined);
  const financialRowDivider = divider || (variant === "flat" ? "bottom" : "none");
  const rowStyle = isFlatVariant && inset === "flush"
    ? { padding: `${T.spacing.sm}px 0`, ...style }
    : style;
  const hasRecommendation = Boolean(recommendationReasoning || bestCardCallout);
  const labels: Record<SubscriptionRowOverflowKey, string> = {
    skip: overflowLabels?.skip || "Skip renewal",
    manage: overflowLabels?.manage || "Manage",
    addToStack: overflowLabels?.addToStack || "Add subscription",
    editCard: overflowLabels?.editCard || "Edit associated card",
    changeStack: overflowLabels?.changeStack || "Change stack",
    cancel: overflowLabels?.cancel || "Cancel",
    delete: overflowLabels?.delete || "Delete",
  };
  const overflowActions = [
    ...(showEditAction ? [{ label: "Edit", onClick: onEdit }] : []),
    { label: labels.skip, onClick: onSkip },
    { label: labels.manage, onClick: onManage },
    { label: labels.addToStack, onClick: onAddToStack },
    { label: labels.editCard, onClick: onEditCard },
    { label: labels.changeStack, onClick: onChangeStack },
    { label: labels.cancel, onClick: onCancel, destructive: true },
    { label: labels.delete, onClick: onDelete, destructive: true },
  ].filter((action) => Boolean(action.onClick));

  // Dismiss the overflow menu whenever the row's expanded state changes so a
  // menu opened while collapsed does not silently reappear after toggling.
  useEffect(() => {
    setMenuOpen(false);
  }, [expanded]);

  useEffect(() => {
    if (!menuOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [menuOpen]);

  useEffect(() => {
    if (!menuOpen) return;
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (target && rowRef.current?.contains(target)) return;
      setMenuOpen(false);
    };
    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [menuOpen]);

  const handleRowClick = (event: MouseEvent<HTMLDivElement>) => {
    if (!collapsible || !onToggleExpanded) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest("button,a,input,select,textarea,[role='menu'],[role='menuitem']")) return;
    onToggleExpanded();
  };

  const visual = (
    <BrandMark
      identifier={merchantName}
      kind="merchant"
      size="sm"
      fallback={displayName}
      genericFallbackMode="bill"
      style={{ width: 32, height: 32, minWidth: 32, minHeight: 32, borderRadius: 999, marginTop: 1 }}
    />
  );

  const frequencyLabel = String(cadence || "").trim();
  const title = (
    <div style={{ minWidth: 0, display: "flex", alignItems: "center", gap: T.spacing.xs }}>
      <DynamicFitText
        dataRole="subscription-title"
        steps={[
          { fontSize: T.type.lg.fontSize, lineHeight: T.type.lg.lineHeight },
          { fontSize: T.type.base.fontSize, lineHeight: T.type.base.lineHeight },
          { fontSize: T.type.sm.fontSize, lineHeight: T.type.sm.lineHeight },
        ]}
        style={{
          color: T.text.primary,
          fontFamily: T.font.sans,
          fontWeight: 900,
          minWidth: 0,
          flex: "0 1 auto",
          maxWidth: "100%",
          whiteSpace: "nowrap",
          overflow: "hidden",
          textOverflow: "ellipsis",
          overflowWrap: "normal",
          wordBreak: "normal",
        }}
      >
        {displayName}
      </DynamicFitText>
      {frequencyLabel ? (
        <span
          style={{
            color: T.text.secondary,
            background: T.bg.surface,
            border: `1px solid ${T.border.subtle}`,
            borderRadius: T.radius.sm,
            padding: `${T.spacing.xs / 2}px ${T.spacing.sm}px`,
            fontFamily: T.font.sans,
            fontSize: T.type.xs.fontSize - 1,
            fontWeight: 850,
            lineHeight: 1,
            whiteSpace: "nowrap",
            flex: "0 0 auto",
          }}
        >
          {frequencyLabel}
        </span>
      ) : null}
      {stackName ? (
        <span
          style={{
            color: T.accent.primary,
            background: T.accent.primaryDim,
            border: `1px solid ${T.accent.primarySoft}`,
            borderRadius: T.radius.sm,
            padding: `${T.spacing.xs / 2}px ${T.spacing.sm}px`,
            fontFamily: T.font.sans,
            fontSize: T.type.xs.fontSize - 1,
            fontWeight: 850,
            lineHeight: 1,
            whiteSpace: "nowrap",
            flexShrink: 0,
          }}
        >
          {stackName}
        </span>
      ) : null}
    </div>
  );

  const meta = (
    <div style={{ color: T.text.secondary, fontFamily: T.font.sans, fontSize: T.type.sm.fontSize, lineHeight: T.type.sm.lineHeight, display: "grid", gap: 3, minWidth: 0 }}>
      <PaymentMethodMeta label={paymentMethod} style={{ maxWidth: "100%" }} />
      <span style={{ whiteSpace: "nowrap", color: T.text.muted }}>{scheduleText || dueDateLabel}</span>
    </div>
  );

  const recommendationBlock = hasRecommendation ? (
    <div
      data-subscription-row-recommendation="true"
      data-recommendation-tone={recommendationTone}
      style={{
        display: "flex",
        alignItems: "center",
        gap: T.spacing.sm,
        minWidth: 0,
        minHeight: 28,
        padding: `${T.spacing.xs}px 0`,
        borderTop: `1px solid ${recommendationTone === "success" ? `${T.status.green}40` : T.border.subtle}`,
        borderBottom: `1px solid ${T.border.subtle}`,
        color: recommendationTone === "success" ? T.status.green : T.text.secondary,
        fontFamily: T.font.sans,
        fontSize: T.type.xs.fontSize,
        lineHeight: T.type.xs.lineHeight,
        fontWeight: 850,
      }}
    >
      <span
        style={{
          flex: "0 0 auto",
          color: recommendationTone === "success" ? T.status.green : T.text.dim,
          fontFamily: T.font.mono,
          fontSize: 10,
          fontWeight: 950,
          letterSpacing: "0.08em",
          textTransform: "uppercase",
        }}
      >
        Best
      </span>
      <span style={{ minWidth: 0, flex: "1 1 auto", overflowWrap: "anywhere" }}>
        {recommendationReasoning}
      </span>
      {bestCardCallout ? (
        <span
          style={{
            flexShrink: 0,
            color: T.status.green,
            fontFamily: T.font.mono,
            fontSize: T.type.xs.fontSize,
            fontWeight: 950,
            textTransform: "uppercase",
            whiteSpace: "nowrap",
          }}
        >
          {bestCardCallout}
        </span>
      ) : null}
    </div>
  ) : null;

  const value = (
    <div style={{ color: T.text.primary, fontFamily: T.font.display, fontSize: T.type.lg.fontSize, lineHeight: T.type.lg.lineHeight, fontWeight: 950, fontVariantNumeric: "tabular-nums", fontFeatureSettings: '"tnum" 1', whiteSpace: "nowrap", textAlign: "right", paddingTop: 1 }}>
      {privacyMode ? maskCurrencyText(formatAmount(amount)) : formatAmount(amount)}
    </div>
  );

  const actions = (
    <div style={{ display: "inline-flex", alignItems: "center", gap: T.spacing.xs }}>
      {onSwitchCard ? (
        <button type="button" onClick={onSwitchCard} style={actionPillStyle(true)}>
          {switchCardLabel}
        </button>
      ) : null}
      {overflowActions.length > 0 ? (
        <button type="button" aria-label={`Subscription options for ${displayName}`} onClick={() => setMenuOpen((open) => !open)} aria-expanded={menuOpen} style={{ ...actionPillStyle(false), width: 34, padding: 0 }}>
          <MoreHorizontal size={13} />
        </button>
      ) : null}
      {collapsible ? (
        <button
          type="button"
          aria-label={toggleLabel || `${expanded ? "Collapse" : "Expand"} ${displayName} stack`}
          aria-expanded={expanded}
          onClick={(event) => {
            event.stopPropagation();
            onToggleExpanded?.();
          }}
          style={{ ...actionPillStyle(expanded), width: 34, padding: 0 }}
        >
          <ChevronDown size={14} className="chevron-animated" data-open={String(expanded)} />
        </button>
      ) : null}
    </div>
  );

  return (
    <FinancialRow
      ref={rowRef}
      variant={financialRowVariant}
      dataVariant={variant}
      density={financialRowDensity}
      divider={financialRowDivider}
      indent={variant === "flat-child"}
      visual={visual}
      title={title}
      meta={meta}
      value={value}
      actions={actions}
      interactive={collapsible}
      focused={focused}
      hovered={hovered}
      pressed={pressed}
      menuOpen={menuOpen}
      onClick={handleRowClick}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => {
        setHovered(false);
        setPressed(false);
      }}
      onMouseDown={() => setPressed(true)}
      onMouseUp={() => setPressed(false)}
      onFocus={() => setFocused(true)}
      onBlur={() => {
        setFocused(false);
        setPressed(false);
      }}
      onKeyDown={(event) => {
        if (!collapsible || !onToggleExpanded) return;
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onToggleExpanded();
        }
      }}
      style={rowStyle}
    >
      {recommendationBlock || (signal ? <SignalCard compact {...signal} /> : null)}
      {children}
      {menuOpen && overflowActions.length > 0 ? (
        <div
          role="menu"
          style={{
            position: "absolute",
            right: T.spacing.md,
            bottom: T.spacing.md,
            zIndex: T.zIndex.dropdown,
            display: "grid",
            gap: 1,
            minWidth: 168,
            maxWidth: 232,
            width: "max-content",
            padding: T.spacing.xs,
            borderRadius: T.radius.md,
            border: `1px solid ${T.border.default}`,
            background: T.bg.elevated,
            boxShadow: T.shadow.elevated,
          }}
        >
          {overflowActions.map((action, index) => {
            const firstDestructive =
              action.destructive && !overflowActions.slice(0, index).some((prior) => prior.destructive);
            return (
              <button
                key={action.label}
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  action.onClick?.();
                }}
                style={{
                  border: 0,
                  borderRadius: T.radius.sm,
                  background: "transparent",
                  color: action.destructive ? T.status.red : T.text.primary,
                  cursor: "pointer",
                  fontFamily: T.font.sans,
                  fontSize: T.type.sm.fontSize,
                  lineHeight: T.type.sm.lineHeight,
                  fontWeight: 700,
                  minHeight: 32,
                  padding: `${T.spacing.xs}px ${T.spacing.sm}px`,
                  textAlign: "left",
                  whiteSpace: "nowrap",
                  ...(firstDestructive && index > 0
                    ? {
                        borderTop: `1px solid ${T.border.subtle}`,
                        marginTop: T.spacing.xs,
                        paddingTop: T.spacing.sm,
                      }
                    : {}),
                }}
              >
                {action.label}
              </button>
            );
          })}
        </div>
      ) : null}
    </FinancialRow>
  );
}

export default SubscriptionRow;
