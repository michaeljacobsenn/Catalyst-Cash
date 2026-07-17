import type { BankAccount, Card as PortfolioCard } from "../../../types/index.js";

import { resolveRenewalPaymentState } from "../../renewalPaymentSources.js";
import type { DetectedRenewalSuggestion } from "../../renewalLedgerLinks/types.js";

import type { RenewalDraftState } from "./model";

function cleanText(value: unknown) {
  return String(value || "").trim();
}

function cleanCents(value: unknown) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.round(number) : 0;
}

type DraftSuggestionFields = Partial<DetectedRenewalSuggestion> & {
  displayName?: unknown;
  amountCents?: unknown;
};

function amountFromSuggestion(suggestion: DraftSuggestionFields) {
  const cents = cleanCents(suggestion.cycleAmountCents) || cleanCents(suggestion.amountCents);
  if (cents > 0) return String(cents / 100);
  const amount = Number(suggestion.amount);
  return Number.isFinite(amount) && amount > 0 ? String(amount) : "";
}

function intervalFromSuggestion(suggestion: DraftSuggestionFields) {
  const explicitInterval = Number(suggestion.interval);
  const explicitUnit = cleanText(suggestion.intervalUnit);
  if (Number.isFinite(explicitInterval) && explicitInterval > 0 && explicitUnit) {
    return { interval: explicitInterval, intervalUnit: explicitUnit };
  }
  const cadence = cleanText(suggestion.cadence).toLowerCase();
  if (cadence.includes("annual") || cadence.includes("year")) return { interval: 1, intervalUnit: "years" };
  if (cadence.includes("quarter")) return { interval: 3, intervalUnit: "months" };
  if (cadence.includes("bi")) return { interval: 2, intervalUnit: "weeks" };
  if (cadence.includes("week")) return { interval: 1, intervalUnit: "weeks" };
  return { interval: 1, intervalUnit: "months" };
}

export function buildDetectedSubscriptionDraft(
  suggestion: DetectedRenewalSuggestion | object,
  cards: PortfolioCard[] = [],
  bankAccounts: BankAccount[] = []
): RenewalDraftState | null {
  const candidate = suggestion as DraftSuggestionFields;
  const name = cleanText(candidate.name || candidate.displayName);
  if (!name) return null;
  const paymentState = resolveRenewalPaymentState(candidate, cards, bankAccounts);
  const interval = intervalFromSuggestion(candidate);
  return {
    name,
    amount: amountFromSuggestion(candidate),
    interval: interval.interval,
    intervalUnit: interval.intervalUnit,
    source: cleanText(candidate.source) || "Detected recurring charge",
    chargedTo: paymentState.chargedTo || cleanText(candidate.chargedTo),
    chargedToId: paymentState.chargedToId || cleanText(candidate.chargedToId),
    chargedToType: paymentState.chargedToType || cleanText(candidate.chargedToType),
    category: cleanText(candidate.category) || "subs",
    nextDue: cleanText(candidate.nextDue),
    startedAt: "",
    introPrice: "",
    introEndsAt: "",
    introCycles: "",
    freeTrial: false,
  };
}
