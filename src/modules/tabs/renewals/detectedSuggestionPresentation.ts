import type { DetectedRenewalSuggestion } from "../../renewalLedgerLinks/types.js";
import { cleanPaymentMethodLabel } from "../../components/PaymentMethodMeta.js";

export type DetectedSuggestionTone = "green" | "purple" | "amber";

export interface DetectedSuggestionPresentation {
  tierLabel: "Strong match" | "Likely match" | "Possible match";
  tierTone: DetectedSuggestionTone;
  cadenceLabel: string;
  lastSeenLabel: string;
  evidenceLabel: string;
  compactEvidenceLabel: string;
  explanation: string;
  paymentSourceLabel: string;
  isManualReview: boolean;
}

function titleCase(value: string) {
  return value ? `${value.charAt(0).toUpperCase()}${value.slice(1)}` : value;
}

export function formatDetectedSuggestionDate(value: string, includeYear = false) {
  const text = String(value || "").trim();
  if (!text) return "";
  const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
  const date = iso
    ? new Date(Date.UTC(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3])))
    : new Date(text);
  if (Number.isNaN(date.getTime())) return text;
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    ...(includeYear ? { year: "numeric" } : {}),
    timeZone: "UTC",
  }).format(date);
}

export function detectedCadenceLabel(suggestion: DetectedRenewalSuggestion) {
  const raw = String(suggestion.cadence || suggestion.frequency || "")
    .replace(/^variable[_\s-]*/i, "")
    .trim()
    .toLowerCase();
  if (/^(monthly|1\s+months?)$/.test(raw)) return "Monthly";
  if (/^(annual|annually|yearly|1\s+years?)$/.test(raw)) return "Annual";
  if (/^(weekly|1\s+weeks?)$/.test(raw)) return "Weekly";
  if (/^(quarterly|3\s+months?)$/.test(raw)) return "Quarterly";
  if (raw) return titleCase(raw.replaceAll("_", " "));
  const interval = Number(suggestion.interval) || 1;
  const unit = String(suggestion.intervalUnit || "months").replace(/s$/, "");
  return interval === 1 ? titleCase(`${unit}ly`) : `Every ${interval} ${unit}s`;
}

export function getDetectedSuggestionPresentation(
  suggestion: DetectedRenewalSuggestion
): DetectedSuggestionPresentation {
  const occurrenceCount = suggestion.occurrenceCount || suggestion.transactionIds?.length || 0;
  const paymentSourceLabel = cleanPaymentMethodLabel(
    suggestion.paymentSource?.label || suggestion.chargedTo
  );
  const cadenceLabel = detectedCadenceLabel(suggestion);
  const lastSeenLabel = formatDetectedSuggestionDate(suggestion.lastSeenAt || suggestion.txDate);
  const relationshipReview = suggestion.relationshipReview;
  const isManualReview = suggestion.evidenceLevel === "manual_review" || Boolean(relationshipReview);
  const tierLabel = suggestion.matchTier === "strong"
    ? "Strong match"
    : suggestion.matchTier === "possible"
      ? "Possible match"
      : "Likely match";
  const tierTone = suggestion.matchTier === "strong" ? "green" : suggestion.matchTier === "possible" ? "amber" : "purple";
  const evidenceLabel = `${occurrenceCount} posted charge${occurrenceCount === 1 ? "" : "s"}${lastSeenLabel ? ` · last ${lastSeenLabel}` : ""}`;
  const compactEvidenceLabel = `${occurrenceCount} posted${lastSeenLabel ? ` · ${lastSeenLabel}` : ""}`;

  let explanation = "Recurring billing pattern found";
  if (relationshipReview?.reasons.includes("relationship_conflict")) {
    explanation = "Some charges conflict with saved Ledger decisions; review the evidence";
  } else if (relationshipReview) {
    explanation = `Some charges already link to ${relationshipReview.renewalName}; review the remaining evidence`;
  } else if (isManualReview) {
    explanation = "One charge does not establish a schedule";
  } else if (suggestion.matchTier === "strong") {
    explanation = paymentSourceLabel
      ? "Stable cadence on the same payment source"
      : "Stable cadence across at least three posted charges";
  } else if (suggestion.amountStability === "variable") {
    explanation = "Recurring cadence · amount varies";
  } else if (occurrenceCount === 2) {
    explanation = "Two posted charges on the same cadence";
  } else if (suggestion.matchTier === "possible") {
    explanation = "Possible pattern · confirm before linking";
  }

  return {
    tierLabel,
    tierTone,
    cadenceLabel,
    lastSeenLabel,
    evidenceLabel,
    compactEvidenceLabel,
    explanation,
    paymentSourceLabel,
    isManualReview,
  };
}
