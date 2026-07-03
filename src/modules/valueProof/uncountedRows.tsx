import { T } from "../constants.js";
import type { ValueProofLineItem } from "./model";

const UNCOUNTED_GROUP_DETAILS = {
  noRecurrence: "These never repeated, so nothing was avoided",
  paymentLike: "Payments are not avoided service charges",
};
const UNCOUNTED_REASON_COPY = {
  paymentLike: "Loan, card, or transfer-style payment — not a countable service",
  stillTracked: "Still tracked as an active renewal — nothing avoided yet",
  stillCharging: "Charges are still going through — nothing avoided yet",
  noRecurrence: "No repeat charges found for this item",
};

export type CollapsibleUncountedGroupKey = "paymentLike" | "noRecurrence";
type UncountedClassification = "stillTracked" | "stillCharging" | CollapsibleUncountedGroupKey | "other";
export type UncountedEntry =
  | { kind: "line"; line: ValueProofLineItem }
  | { kind: "group"; key: CollapsibleUncountedGroupKey; label: string; detail: string; lines: ValueProofLineItem[] };

function byAmountThenLabel(left: ValueProofLineItem, right: ValueProofLineItem) {
  return right.cents - left.cents || left.label.localeCompare(right.label, undefined, { sensitivity: "base" });
}

function classifyUncountedLine(line: ValueProofLineItem): UncountedClassification {
  switch (line.detail) {
    case UNCOUNTED_REASON_COPY.stillTracked:
      return "stillTracked";
    case UNCOUNTED_REASON_COPY.stillCharging:
      return "stillCharging";
    case UNCOUNTED_REASON_COPY.paymentLike:
      return "paymentLike";
    case UNCOUNTED_REASON_COPY.noRecurrence:
      return "noRecurrence";
    default:
      return "other";
  }
}

function pluralize(value: number, singular: string, plural = `${singular}s`) {
  return `${value} ${value === 1 ? singular : plural}`;
}

export function buildUncountedEntries(lines: ValueProofLineItem[] = []): UncountedEntry[] {
  const buckets = lines.reduce<Record<UncountedClassification, ValueProofLineItem[]>>((acc, line) => {
    acc[classifyUncountedLine(line)].push(line);
    return acc;
  }, { stillTracked: [], stillCharging: [], paymentLike: [], noRecurrence: [], other: [] });
  const entries: UncountedEntry[] = [
    ...[...buckets.stillTracked, ...buckets.stillCharging].sort(byAmountThenLabel).map((line) => ({ kind: "line" as const, line })),
  ];
  if (buckets.paymentLike.length > 0) {
    const sorted = buckets.paymentLike.slice().sort(byAmountThenLabel);
    entries.push({
      kind: "group",
      key: "paymentLike",
      label: `${pluralize(sorted.length, "loan or card payment")} — payments aren't savings`,
      detail: UNCOUNTED_GROUP_DETAILS.paymentLike,
      lines: sorted,
    });
  }
  if (buckets.noRecurrence.length > 0) {
    const sorted = buckets.noRecurrence.slice().sort(byAmountThenLabel);
    entries.push({
      kind: "group",
      key: "noRecurrence",
      label: pluralize(sorted.length, "one-time purchase"),
      detail: UNCOUNTED_GROUP_DETAILS.noRecurrence,
      lines: sorted,
    });
  }
  return [...entries, ...buckets.other.sort(byAmountThenLabel).map((line) => ({ kind: "line" as const, line }))];
}

export function UncountedSummaryRow({
  entry,
  expanded,
  onToggle,
}: {
  entry: Extract<UncountedEntry, { kind: "group" }>;
  expanded: boolean;
  onToggle: () => void;
}) {
  return (
    <div style={{ width: "100%", display: "grid", gap: 6 }}>
      <button
        type="button"
        aria-expanded={expanded}
        onClick={onToggle}
        style={{
          width: "100%",
          minWidth: 0,
          border: `1px solid ${T.border.subtle}`,
          borderRadius: 6,
          background: T.bg.subtle,
          color: T.text.secondary,
          display: "grid",
          gridTemplateColumns: "minmax(0, 1fr) auto",
          gap: 10,
          alignItems: "start",
          padding: "7px 8px",
          textAlign: "left",
          cursor: "pointer",
        }}
      >
        <span style={{ minWidth: 0, display: "grid", gap: 2 }}>
          <span style={{ fontSize: 11.5, fontWeight: 850, color: T.text.secondary, overflowWrap: "anywhere" }}>{entry.label}</span>
          <span style={{ fontSize: 10.5, color: T.text.dim, lineHeight: 1.45 }}>{entry.detail}</span>
        </span>
        <span style={{ flexShrink: 0, fontSize: 10, fontWeight: 850, color: T.text.dim, fontFamily: T.font.mono, paddingTop: 1 }}>
          {expanded ? "Hide" : "Details"}
        </span>
      </button>
    </div>
  );
}

export function UncountedCompactRow({ label, amount }: { label: string; amount: string }) {
  return (
    <div style={{ width: "100%", justifySelf: "stretch", display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto auto", columnGap: 10, alignItems: "start" }}>
      <div style={{ minWidth: 0, fontSize: 12, color: T.text.secondary, fontWeight: 750, overflowWrap: "anywhere" }}>{label}</div>
      <div style={{ fontSize: 11, fontWeight: 850, color: T.text.dim, fontFamily: T.font.mono, whiteSpace: "nowrap", textAlign: "right", alignSelf: "start", paddingTop: 1 }}>
        {amount}
      </div>
      <div aria-hidden="true" />
    </div>
  );
}
