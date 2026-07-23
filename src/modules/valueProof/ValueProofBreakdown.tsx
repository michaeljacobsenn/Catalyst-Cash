import type { ReactNode } from "react";

import { T } from "../constants.js";
import { maskCurrencyText } from "../privacyDisplay.js";
import type { ValueProofComponentSummary, ValueProofLineItem } from "./model";

function formatCents(cents: number) {
  const normalized = Math.max(0, Math.round(Number(cents) || 0));
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: normalized % 100 === 0 ? 0 : 2,
    maximumFractionDigits: normalized % 100 === 0 ? 0 : 2,
  }).format(normalized / 100);
}

export function displayMoney(cents: number, privacyMode: boolean) {
  const value = formatCents(cents);
  return privacyMode ? maskCurrencyText(value) : value;
}

export function componentTitle(component: string) {
  switch (component) {
    case "realized_rewards":
      return "Estimated Card Rewards";
    case "signup_bonus":
      return "Bonuses and Incentives";
    case "renewal_savings":
      return "Renewal Savings";
    case "missed_rewards":
      return "Potential Rewards Missed";
    case "move_savings":
      return "Move Savings";
    default:
      return "Value";
  }
}

export function lineAmount(line: ValueProofLineItem, privacyMode: boolean) {
  return displayMoney(line.cents, privacyMode);
}

export function merchantRowLabel(line: ValueProofLineItem) {
  if (line.isRemainder || !line.transactionCount || line.transactionCount <= 1) return line.label;
  return `${line.label} (${line.transactionCount})`;
}

export function lineSupportingText(line: ValueProofLineItem) {
  if (!["realized_rewards", "missed_rewards"].includes(line.component) || !line.transactionCount) {
    return line.detail;
  }
  const purchases = `${line.transactionCount} purchase${line.transactionCount === 1 ? "" : "s"}`;
  const estimate = line.component === "missed_rewards" ? "incremental estimate" : "matched-card estimate";
  const uncertainty = /used card not confirmed/i.test(line.detail)
    ? " · used card not confirmed; conservative baseline"
    : "";
  return `${purchases} · ${estimate}${uncertainty}`;
}

export function formatDetailDate(value?: string) {
  if (!value) return "Date unknown";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return value.slice(0, 10);
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" }).format(date);
}

interface BreakdownRowProps {
  line: ValueProofLineItem;
  privacyMode: boolean;
  expanded: boolean;
  onToggle: () => void;
  details?: ReactNode;
  uncounted?: boolean;
}

export function BreakdownRow({ line, privacyMode, expanded, onToggle, details, uncounted = false }: BreakdownRowProps) {
  const amountColor = uncounted ? T.text.dim : line.kind === "missed" ? T.status.amber : T.text.primary;
  const expandable = !uncounted && (line.transactionDetails?.length ?? 0) > 0;
  return (
    <div style={{ width: "100%", minHeight: 44, justifySelf: "stretch", display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(62px, auto) 76px", columnGap: 12, alignItems: "center" }}>
      <button
        type="button"
        aria-expanded={expandable ? expanded : undefined}
        onClick={expandable ? onToggle : undefined}
        style={{
          width: "100%",
          minWidth: 0,
          padding: 0,
          border: "none",
          background: "transparent",
          textAlign: "left",
          cursor: expandable ? "pointer" : "default",
          display: "grid",
          gap: 2,
          justifyContent: "start",
          alignContent: "center",
          justifyItems: "start",
        }}
      >
        <div style={{ fontSize: 12, color: uncounted ? T.text.secondary : T.text.primary, fontWeight: 750, lineHeight: 1.35, overflowWrap: "anywhere" }}>
          {merchantRowLabel(line)}
        </div>
        <div style={{ fontSize: 10.5, color: T.text.dim, lineHeight: 1.45 }}>{lineSupportingText(line)}</div>
      </button>
      <div
        style={{
          fontSize: 11,
          fontWeight: 850,
          color: amountColor,
          fontFamily: T.font.mono,
          whiteSpace: "nowrap",
          textAlign: "right",
          alignSelf: "center",
          lineHeight: 1,
          fontVariantNumeric: "tabular-nums",
        }}
      >
        {lineAmount(line, privacyMode)}
      </div>
      {expandable ? (
        <button
          type="button"
          aria-label={`${expanded ? "Collapse" : "Expand"} ${line.label}`}
          onClick={onToggle}
          style={{
            border: "none",
            width: 76,
            height: 44,
            minWidth: 76,
            minHeight: 44,
            borderRadius: 0,
            background: "transparent",
            color: T.text.secondary,
            fontSize: 10,
            fontWeight: 850,
            fontFamily: T.font.mono,
            lineHeight: 1,
            padding: "0 10px",
            cursor: "pointer",
            whiteSpace: "nowrap",
          }}
        >
          {expanded ? "Hide" : "Details"}
        </button>
      ) : (
        <div aria-hidden="true" style={{ width: 76, height: 44 }} />
      )}
      {expanded && details ? details : null}
    </div>
  );
}

export function sectionSourceNote(component: ValueProofComponentSummary) {
  const sources = [...new Set(component.lines.map((line) => line.source).filter(Boolean))];
  if (component.component === "realized_rewards" && sources.includes("Stored ledger")) {
    return "Estimated from stored purchases and matched-card reward rates. Not counted until issuer evidence is recorded.";
  }
  if (component.component === "missed_rewards" && sources.includes("Stored ledger")) {
    return "Estimated incremental upside versus the card used. Potential only; not counted.";
  }
  if (sources.length === 1) return `Source: ${sources[0]}`;
  return "";
}

export function renderDashboardHeadline(template: string, amount: string) {
  const copy = (template || "Tracked value identified: {amount}").includes("{amount}")
    ? template.replace("{amount}", amount)
    : `${template} ${amount}`;
  const normalized = copy
    .replace(/\s+/g, " ")
    .replace(/([.!?]){2,}$/g, "$1")
    .trim();
  if (/[0-9]$/.test(amount) && [".", "!", "?"].some((punctuation) => normalized.endsWith(`${amount}${punctuation}`))) {
    return normalized.slice(0, -1);
  }
  return normalized;
}
