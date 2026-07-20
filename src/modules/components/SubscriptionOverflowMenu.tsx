import { useEffect, useState, type MouseEvent, type ReactNode } from "react";

import { MoreHorizontal } from "../icons.js";
import { T } from "../constants.js";

export type SubscriptionRowOverflowKey =
  | "edit"
  | "changeStack"
  | "linkLedger"
  | "pause"
  | "skip"
  | "manage"
  | "addToStack"
  | "editCard"
  | "restore"
  | "cancel"
  | "delete";

export type SubscriptionRowOverflowLabels = Partial<Record<SubscriptionRowOverflowKey, string>>;

export interface SubscriptionRowOverflowActions {
  onSkip?: (() => void) | undefined;
  onPause?: (() => void) | undefined;
  onManage?: (() => void) | undefined;
  onAddToStack?: (() => void) | undefined;
  onEditCard?: (() => void) | undefined;
  onChangeStack?: (() => void) | undefined;
  onLinkLedger?: (() => void) | undefined;
  onRestore?: (() => void) | undefined;
  onCancel?: (() => void) | undefined;
  onDelete?: (() => void) | undefined;
}

interface OverflowAction {
  key: SubscriptionRowOverflowKey;
  label: string;
  onClick: (() => void) | undefined;
  destructive?: boolean;
}

interface BuildActionsProps extends SubscriptionRowOverflowActions {
  labels?: SubscriptionRowOverflowLabels | undefined;
  onEdit: () => void;
  showEditAction: boolean;
}

export function buildSubscriptionOverflowActions({
  labels: customLabels,
  onEdit,
  showEditAction,
  onChangeStack,
  onLinkLedger,
  onPause,
  onSkip,
  onManage,
  onAddToStack,
  onEditCard,
  onRestore,
  onCancel,
  onDelete,
}: BuildActionsProps): OverflowAction[] {
  const labels: Record<SubscriptionRowOverflowKey, string> = {
    edit: customLabels?.edit || "Edit",
    changeStack: customLabels?.changeStack || "Change Stack",
    linkLedger: customLabels?.linkLedger || "Link to Ledger",
    pause: customLabels?.pause || "Pause",
    skip: customLabels?.skip || "Skip Renewal",
    manage: customLabels?.manage || "Manage",
    addToStack: customLabels?.addToStack || "Add Subscription",
    editCard: customLabels?.editCard || "Edit Associated Card",
    restore: customLabels?.restore || "Restore",
    cancel: customLabels?.cancel || "Cancel",
    delete: customLabels?.delete || "Delete",
  };
  return [
    ...(showEditAction ? [{ key: "edit" as const, label: labels.edit, onClick: onEdit }] : []),
    { key: "changeStack", label: labels.changeStack, onClick: onChangeStack },
    { key: "linkLedger", label: labels.linkLedger, onClick: onLinkLedger },
    { key: "pause", label: labels.pause, onClick: onPause },
    { key: "skip", label: labels.skip, onClick: onSkip },
    { key: "manage", label: labels.manage, onClick: onManage },
    { key: "addToStack", label: labels.addToStack, onClick: onAddToStack },
    { key: "editCard", label: labels.editCard, onClick: onEditCard },
    { key: "restore", label: labels.restore, onClick: onRestore },
    { key: "cancel", label: labels.cancel, onClick: onCancel, destructive: true },
    { key: "delete", label: labels.delete, onClick: onDelete, destructive: true },
  ].filter((action): action is OverflowAction => Boolean(action.onClick));
}

export function IconActionButton({
  active = false,
  ariaLabel,
  ariaExpanded,
  onClick,
  children,
}: {
  active?: boolean;
  ariaLabel: string;
  ariaExpanded?: boolean;
  onClick: (event: MouseEvent<HTMLButtonElement>) => void;
  children: ReactNode;
}) {
  const [hovered, setHovered] = useState(false);
  return (
    <button
      type="button"
      aria-label={ariaLabel}
      aria-expanded={ariaExpanded}
      onClick={onClick}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{
        width: 32,
        minWidth: 32,
        height: 32,
        minHeight: 32,
        padding: 0,
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        border: "none",
        borderRadius: 999,
        cursor: "pointer",
        background: active ? T.accent.primaryDim : hovered ? T.bg.surface : "transparent",
        color: active ? T.accent.primary : hovered ? T.text.primary : T.text.dim,
        transition: "background 140ms ease, color 140ms ease",
        boxSizing: "border-box",
      }}
    >
      {children}
    </button>
  );
}

export default function SubscriptionOverflowMenu({
  actions,
  displayName,
  open,
  onToggle,
  onClose,
}: {
  actions: OverflowAction[];
  displayName: string;
  open: boolean;
  onToggle: () => void;
  onClose: () => void;
}) {
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);

  useEffect(() => {
    if (!open) setHoverIndex(null);
  }, [open]);

  if (actions.length === 0) return null;

  return (
    <div style={{ position: "relative", display: "inline-flex" }}>
      <IconActionButton
        ariaLabel={`Subscription options for ${displayName}`}
        ariaExpanded={open}
        active={open}
        onClick={onToggle}
      >
        <MoreHorizontal size={15} />
      </IconActionButton>
      {open ? (
        <div
          role="menu"
          onMouseLeave={() => setHoverIndex(null)}
          style={{
            position: "absolute",
            top: "calc(100% + 6px)",
            right: 0,
            zIndex: T.zIndex.dropdown,
            display: "grid",
            gap: 2,
            minWidth: 184,
            maxWidth: "min(248px, calc(100vw - 32px))",
            width: "max-content",
            padding: T.spacing.xs,
            borderRadius: T.radius.md,
            border: `1px solid ${T.border.default}`,
            background: T.bg.elevated,
            boxShadow: T.shadow.elevated,
          }}
        >
          {actions.map((action, index) => {
            const isHovered = hoverIndex === index;
            return (
              <button
                key={action.key}
                type="button"
                role="menuitem"
                onMouseEnter={() => setHoverIndex(index)}
                onClick={() => {
                  onClose();
                  action.onClick?.();
                }}
                style={{
                  border: 0,
                  borderRadius: T.radius.sm,
                  background: isHovered
                    ? action.destructive
                      ? T.status.redDim
                      : T.accent.primaryDim
                    : "transparent",
                  color: action.destructive
                    ? T.status.red
                    : isHovered
                      ? T.accent.primary
                      : T.text.primary,
                  cursor: "pointer",
                  fontFamily: T.font.sans,
                  fontSize: T.type.sm.fontSize,
                  lineHeight: T.type.sm.lineHeight,
                  fontWeight: 700,
                  minHeight: 34,
                  padding: `${T.spacing.xs}px ${T.spacing.sm}px`,
                  textAlign: "left",
                  whiteSpace: "nowrap",
                  transition: "background 130ms ease, color 130ms ease",
                }}
              >
                {action.label}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
