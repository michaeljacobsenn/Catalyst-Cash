import React, { useState, type MouseEvent } from "react";

import type { MoveCompletionSuggestion } from "../../auditMoveDetection.js";
import { T } from "../../constants.js";

interface MoveCompletionSuggestionChipProps {
  suggestion: MoveCompletionSuggestion;
  privacyMode?: boolean;
  onMarkComplete: () => void | Promise<void>;
  onDismiss: () => void | Promise<void>;
}

function formatAmount(amountCents: number, privacyMode: boolean) {
  if (privacyMode) return "$••••••";
  const amount = amountCents / 100;
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: Number.isInteger(amount) ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(amount);
}

function formatDate(value: string) {
  const parsed = Date.parse(`${String(value || "").slice(0, 10)}T12:00:00Z`);
  if (!Number.isFinite(parsed)) return value;
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(new Date(parsed));
}

export default function MoveCompletionSuggestionChip({
  suggestion,
  privacyMode = false,
  onMarkComplete,
  onDismiss,
}: MoveCompletionSuggestionChipProps) {
  const [busyAction, setBusyAction] = useState<"complete" | "dismiss" | null>(null);
  const movementLabel = suggestion.kind === "card-payment" ? "payment" : "transfer";
  const actionStyle: React.CSSProperties = {
    borderRadius: 999,
    padding: "6px 9px",
    fontSize: 10,
    lineHeight: 1.2,
    fontWeight: 850,
    fontFamily: T.font.sans,
    whiteSpace: "nowrap",
    cursor: busyAction ? "wait" : "pointer",
  };

  const runAction = async (
    event: MouseEvent<HTMLButtonElement>,
    action: "complete" | "dismiss",
    callback: () => void | Promise<void>,
  ) => {
    event.preventDefault();
    event.stopPropagation();
    if (busyAction) return;
    setBusyAction(action);
    try {
      await callback();
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div
      data-audit-move-suggestion="true"
      onClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "flex-start",
        gap: 8,
        padding: "9px 10px",
        borderRadius: 12,
        border: `1px solid ${T.status.green}38`,
        background: `${T.status.green}0D`,
      }}
    >
      <div style={{ fontSize: 10.5, lineHeight: 1.45, color: T.text.secondary, fontWeight: 700 }}>
        <span style={{ color: T.status.green, fontWeight: 900 }}>Detected:</span>{" "}
        {formatAmount(suggestion.amountCents, privacyMode)} {movementLabel} to {suggestion.targetLabel}
        {" "}
        <span style={{ whiteSpace: "nowrap" }}>· {formatDate(suggestion.transactionDate)}</span>
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 7, flexWrap: "nowrap" }}>
        <button
          type="button"
          disabled={Boolean(busyAction)}
          onClick={(event) => void runAction(event, "complete", onMarkComplete)}
          onKeyDown={(event) => event.stopPropagation()}
          style={{
            ...actionStyle,
            border: `1px solid ${T.status.green}55`,
            background: `${T.status.green}1A`,
            color: T.status.green,
          }}
        >
          {busyAction === "complete" ? "Saving…" : "Mark complete"}
        </button>
        <button
          type="button"
          disabled={Boolean(busyAction)}
          onClick={(event) => void runAction(event, "dismiss", onDismiss)}
          onKeyDown={(event) => event.stopPropagation()}
          style={{
            ...actionStyle,
            border: `1px solid ${T.border.subtle}`,
            background: "transparent",
            color: T.text.dim,
          }}
        >
          {busyAction === "dismiss" ? "Saving…" : "Dismiss"}
        </button>
      </div>
    </div>
  );
}
