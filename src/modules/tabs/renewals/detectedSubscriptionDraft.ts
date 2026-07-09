import type { BankAccount, Card as PortfolioCard } from "../../../types/index.js";

import { resolveRenewalPaymentState } from "../../renewalPaymentSources.js";

import type { RenewalDraftState } from "./model";

interface DetectedSubscriptionDraftInput {
  name?: string | null;
  displayName?: string | null;
  amount?: number | string | null;
  amountCents?: number | string | null;
  cycleAmountCents?: number | string | null;
  interval?: number | string | null;
  intervalUnit?: string | null;
  cadence?: string | null;
  source?: string | null;
  chargedTo?: string | null;
  chargedToId?: string | null;
  chargedToType?: string | null;
  category?: string | null;
  nextDue?: string | null;
}

function cleanText(value: unknown) {
  return String(value || "").trim();
}

function cleanCents(value: unknown) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.round(number) : 0;
}

function amountFromSuggestion(suggestion: DetectedSubscriptionDraftInput) {
  const cents = cleanCents(suggestion.cycleAmountCents) || cleanCents(suggestion.amountCents);
  if (cents > 0) return String(cents / 100);
  const amount = Number(suggestion.amount);
  return Number.isFinite(amount) && amount > 0 ? String(amount) : "";
}

function intervalFromSuggestion(suggestion: DetectedSubscriptionDraftInput) {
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
  suggestion: DetectedSubscriptionDraftInput,
  cards: PortfolioCard[] = [],
  bankAccounts: BankAccount[] = []
): RenewalDraftState | null {
  const name = cleanText(suggestion?.name || suggestion?.displayName);
  if (!name) return null;
  const paymentState = resolveRenewalPaymentState(suggestion, cards, bankAccounts);
  const interval = intervalFromSuggestion(suggestion);
  return {
    name,
    amount: amountFromSuggestion(suggestion),
    interval: interval.interval,
    intervalUnit: interval.intervalUnit,
    source: cleanText(suggestion.source) || "Detected recurring charge",
    chargedTo: paymentState.chargedTo || cleanText(suggestion.chargedTo),
    chargedToId: paymentState.chargedToId || cleanText(suggestion.chargedToId),
    chargedToType: paymentState.chargedToType || cleanText(suggestion.chargedToType),
    category: cleanText(suggestion.category) || "subs",
    nextDue: cleanText(suggestion.nextDue),
    startedAt: "",
    introPrice: "",
    introEndsAt: "",
    introCycles: "",
    freeTrial: false,
  };
}
