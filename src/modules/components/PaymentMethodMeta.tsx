import type { CSSProperties } from "react";
import { CreditCard, Landmark } from "../icons.js";
import { T } from "../constants.js";

export type PaymentMethodKind = "auto" | "card" | "bank";

export function cleanPaymentMethodLabel(label?: string | null) {
  return String(label || "")
    .replace(/\s*\([^)]*\)\s*/g, " ")
    .replace(/^(Cards|Banks)\s+[·•]\s+/i, "")
    .replace(/^(American Express|Barclays|Capital One|Chase|Citi|Discover)\s+/i, "")
    .replace(/^\s*[·•]\s*/, "")
    .replace(/\s+[·•]\s+(Checking|Savings|Account)$/i, " $1")
    .replace(/\s+[·•]\s+((?:Checking|Savings)\s+Account)$/i, " $1")
    .replace(/\s+/g, " ")
    .trim();
}

function inferPaymentKind(label: string, kind: PaymentMethodKind) {
  if (kind !== "auto") return kind;
  return /\b(checking|savings|bank|account|cash)\b/i.test(label) ? "bank" : "card";
}

export function PaymentMethodMeta({
  label,
  kind = "auto",
  style,
  iconStyle,
}: {
  label?: string | null | undefined;
  kind?: PaymentMethodKind | undefined;
  style?: CSSProperties | undefined;
  iconStyle?: CSSProperties | undefined;
}) {
  const cleanLabel = cleanPaymentMethodLabel(label);
  if (!cleanLabel) return null;

  const resolvedKind = inferPaymentKind(cleanLabel, kind);
  const Icon = resolvedKind === "bank" ? Landmark : CreditCard;

  return (
    <span
      data-payment-method-meta="true"
      data-payment-kind={resolvedKind}
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: T.spacing.xs,
        color: T.text.dim,
        minWidth: 0,
        ...style,
      }}
    >
      <span
        aria-hidden="true"
        style={{
          width: 20,
          height: 13,
          minWidth: 20,
          borderRadius: 4,
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          color: T.text.dim,
          background: T.bg.surface,
          border: `1px solid ${T.border.subtle}`,
          boxSizing: "border-box",
          ...iconStyle,
        }}
      >
        <Icon size={10} strokeWidth={1.8} />
      </span>
      <span style={{ minWidth: 0, whiteSpace: "normal", overflowWrap: "anywhere" }}>{cleanLabel}</span>
    </span>
  );
}

export default PaymentMethodMeta;
