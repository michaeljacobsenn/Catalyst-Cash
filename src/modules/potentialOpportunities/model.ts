import type { Renewal } from "../../types/index.js";
import { resolveRenewalPaymentState } from "../renewalPaymentSources.js";
import { buildNewRenewal } from "../tabs/renewals/helpers";

export type PotentialOpportunitySourceType =
  | "missed_rewards"
  | "welcome_bonus"
  | "detected_subscription"
  | "renewal_savings";

export type PotentialOpportunityAction =
  | "review_best_card"
  | "review_bonus_plan"
  | "track_subscription"
  | "review_renewal_savings"
  | "unlock_detection";

export interface PotentialOpportunityItem {
  id: string;
  sourceType: PotentialOpportunitySourceType;
  title: string;
  detail: string;
  actionLabel: string;
  action: PotentialOpportunityAction;
  amountCents?: number | null;
  restricted?: boolean;
  suggestionId?: string;
}

export interface PotentialOpportunitiesResult {
  items: PotentialOpportunityItem[];
  excludedDemo: boolean;
  sourceTypes: PotentialOpportunitySourceType[];
  sourceCountBucket: "0" | "1" | "2-3" | "4+";
}

export interface MissedRewardsPotentialInput {
  totalMissedValue?: number | string | null;
  missedTransactionCount?: number | string | null;
  lookbackDays?: number | string | null;
}

export interface WelcomeBonusPotentialInput {
  rewardValue?: number | string | null;
  remainingSpend?: number | string | null;
  daysLeft?: number | string | null;
  status?: string | null;
  bonus?: {
    cardName?: string | null;
    rewardAmount?: number | string | null;
    rewardCurrency?: string | null;
  } | null;
  card?: {
    name?: string | null;
  } | null;
}

export interface DetectedSubscriptionPotentialInput {
  id?: string | null;
  name?: string | null;
  displayName?: string | null;
  amount?: number | string | null;
  amountCents?: number | string | null;
  cycleAmountCents?: number | string | null;
  monthlyAmountCents?: number | string | null;
  annualAmountCents?: number | string | null;
  amountBucketLabel?: string | null;
  interval?: number | string | null;
  intervalUnit?: string | null;
  cadence?: string | null;
  source?: string | null;
  chargedTo?: string | null;
  chargedToId?: string | null;
  chargedToType?: string | null;
  category?: string | null;
  broadCategory?: string | null;
  evidenceLevel?: string | null;
  confidence?: string | number | null;
  nextDue?: string | null;
}

export interface RenewalSavingsPotentialInput {
  id?: string | null;
  kind?: string | null;
  name?: string | null;
  cadence?: string | null;
  annualDeltaCents?: number | string | null;
}

export interface BuildPotentialOpportunitiesInput {
  missedRewards?: MissedRewardsPotentialInput | null;
  signupBonusProgress?: WelcomeBonusPotentialInput[] | null;
  detectedSubscriptions?: DetectedSubscriptionPotentialInput[] | null;
  renewalSavingsOpportunities?: RenewalSavingsPotentialInput[] | null;
  isPro?: boolean;
  excludeDemo?: boolean;
  maxItems?: number;
}

function toCentsFromDollars(value: unknown) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.round(number * 100) : 0;
}

function cleanCents(value: unknown) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.round(number) : 0;
}

function cleanCount(value: unknown) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : 0;
}

function bucketCount(count: number): PotentialOpportunitiesResult["sourceCountBucket"] {
  if (count <= 0) return "0";
  if (count === 1) return "1";
  if (count <= 3) return "2-3";
  return "4+";
}

function cleanLabel(value: unknown, fallback: string) {
  const text = String(value || "").trim();
  return text || fallback;
}

function detectedAmountCents(suggestion: DetectedSubscriptionPotentialInput) {
  return cleanCents(suggestion.cycleAmountCents) || cleanCents(suggestion.amountCents) || toCentsFromDollars(suggestion.amount);
}

function detectedMonthlyCents(suggestion: DetectedSubscriptionPotentialInput) {
  return cleanCents(suggestion.monthlyAmountCents) || detectedAmountCents(suggestion);
}

function detectedName(suggestion: DetectedSubscriptionPotentialInput) {
  return cleanLabel(suggestion.displayName || suggestion.name, "Recurring charge");
}

function broadDetectedCategory(suggestion: DetectedSubscriptionPotentialInput) {
  const value = cleanLabel(suggestion.broadCategory || suggestion.category, "recurring").toLowerCase();
  if (["subs", "subscriptions", "services"].includes(value)) return "subscriptions";
  if (["housing", "telecom", "utilities", "bills"].includes(value)) return "bills";
  if (["transport", "transportation"].includes(value)) return "transportation";
  if (["medical", "health"].includes(value)) return "health";
  return value;
}

function amountBucketLabel(suggestion: DetectedSubscriptionPotentialInput) {
  const explicit = cleanLabel(suggestion.amountBucketLabel, "");
  if (explicit) return explicit;
  const cents = detectedMonthlyCents(suggestion);
  if (cents < 1000) return "under $10/mo";
  if (cents < 2500) return "$10-$25/mo";
  if (cents < 5000) return "$25-$50/mo";
  if (cents < 10000) return "$50-$100/mo";
  if (cents < 20000) return "$100-$200/mo";
  return "$200+/mo";
}

function detectedInterval(suggestion: DetectedSubscriptionPotentialInput) {
  if (suggestion.interval && suggestion.intervalUnit) {
    return {
      interval: Number(suggestion.interval) || 1,
      intervalUnit: suggestion.intervalUnit || "months",
    };
  }
  const cadence = String(suggestion.cadence || "monthly").toLowerCase();
  if (cadence.includes("annual") || cadence.includes("year")) return { interval: 1, intervalUnit: "years" };
  if (cadence.includes("quarter")) return { interval: 3, intervalUnit: "months" };
  if (cadence.includes("bi")) return { interval: 2, intervalUnit: "weeks" };
  if (cadence.includes("week")) return { interval: 1, intervalUnit: "weeks" };
  return { interval: 1, intervalUnit: "months" };
}

function activeWelcomeBonuses(items?: WelcomeBonusPotentialInput[] | null) {
  return (Array.isArray(items) ? items : [])
    .filter((item) => {
      const status = String(item?.status || "").toLowerCase();
      return status !== "completed" && status !== "expired";
    })
    .sort((left, right) => toCentsFromDollars(right?.rewardValue) - toCentsFromDollars(left?.rewardValue));
}

export function buildPotentialOpportunities(input: BuildPotentialOpportunitiesInput = {}): PotentialOpportunitiesResult {
  if (input.excludeDemo) {
    return { items: [], excludedDemo: true, sourceTypes: [], sourceCountBucket: "0" };
  }

  const maxItems = Math.max(1, Math.floor(Number(input.maxItems) || 5));
  const items: PotentialOpportunityItem[] = [];
  const missedCount = cleanCount(input.missedRewards?.missedTransactionCount);
  const missedCents = toCentsFromDollars(input.missedRewards?.totalMissedValue);

  if (missedCount > 0 || missedCents > 0) {
    const lookbackDays = cleanCount(input.missedRewards?.lookbackDays) || 90;
    items.push({
      id: "missed-rewards",
      sourceType: "missed_rewards",
      title: missedCount > 1 ? `${missedCount} rewards decisions to review` : "Reward decision to review",
      detail: `Potential only from the last ${lookbackDays} days; not counted yet.`,
      actionLabel: "Review best card",
      action: "review_best_card",
      amountCents: missedCents || null,
    });
  }

  const welcomeBonus = activeWelcomeBonuses(input.signupBonusProgress)[0];
  if (welcomeBonus) {
    const cardName = cleanLabel(welcomeBonus.card?.name || welcomeBonus.bonus?.cardName, "a tracked card");
    const daysLeft = cleanCount(welcomeBonus.daysLeft);
    const remainingSpend = toCentsFromDollars(welcomeBonus.remainingSpend);
    items.push({
      id: "welcome-bonus",
      sourceType: "welcome_bonus",
      title: "Welcome bonus path to review",
      detail: `${cardName}${daysLeft > 0 ? ` has ${daysLeft} days left` : " has an active deadline"}; potential only, not counted yet.`,
      actionLabel: "Review bonus plan",
      action: "review_bonus_plan",
      amountCents: toCentsFromDollars(welcomeBonus.rewardValue) || remainingSpend || null,
    });
  }

  const detectedSubscriptions = Array.isArray(input.detectedSubscriptions) ? input.detectedSubscriptions : [];
  if (detectedSubscriptions.length > 0) {
    if (input.isPro) {
      for (const suggestion of detectedSubscriptions.slice(0, 2)) {
        const name = detectedName(suggestion);
        const possibleAnnual = String(suggestion.evidenceLevel || "").toLowerCase() === "possible_annual";
        items.push({
          id: `detected-subscription:${suggestion.id || name}`,
          sourceType: "detected_subscription",
          title: possibleAnnual ? `Review possible annual charge: ${name}` : `Track ${name}`,
          detail: possibleAnnual
            ? "Low-confidence annual pattern; review and track before any savings action."
            : "Potential recurring bill; track or review before any savings action.",
          actionLabel: possibleAnnual ? "Review first" : "Track this bill",
          action: "track_subscription",
          amountCents: detectedAmountCents(suggestion) || null,
          ...(suggestion.id ? { suggestionId: suggestion.id } : {}),
        });
      }
    } else {
      const visibleCount = Math.min(2, detectedSubscriptions.length);
      const first = detectedSubscriptions[0] || {};
      items.push({
        id: "detected-subscription:restricted",
        sourceType: "detected_subscription",
        title: `${visibleCount} ${broadDetectedCategory(first)} charge${visibleCount === 1 ? "" : "s"} spotted`,
        detail: `${amountBucketLabel(first)} potential bucket; exact merchant, amount, cadence, and tracking stay gated until Pro.`,
        actionLabel: "Unlock detection",
        action: "unlock_detection",
        restricted: true,
      });
    }
  }

  const renewalSavings = (Array.isArray(input.renewalSavingsOpportunities) ? input.renewalSavingsOpportunities : [])
    .filter((item) => cleanCents(item?.annualDeltaCents) > 0)
    .sort((left, right) => cleanCents(right?.annualDeltaCents) - cleanCents(left?.annualDeltaCents));
  for (const opportunity of renewalSavings.slice(0, 2)) {
    items.push({
      id: `renewal-savings:${opportunity.id || opportunity.name || items.length}`,
      sourceType: "renewal_savings",
      title: "Renewal option to review",
      detail: `${cleanLabel(opportunity.name, "A tracked bill")} has a potential ${cleanLabel(opportunity.cadence, "renewal")} change; not counted yet.`,
      actionLabel: "Review option",
      action: "review_renewal_savings",
      amountCents: cleanCents(opportunity.annualDeltaCents),
    });
  }

  const cappedItems = items.slice(0, maxItems);
  const sourceTypes = Array.from(new Set(cappedItems.map((item) => item.sourceType)));
  return {
    items: cappedItems,
    excludedDemo: false,
    sourceTypes,
    sourceCountBucket: bucketCount(cappedItems.length),
  };
}

export function buildRenewalFromDetectedSubscription(
  suggestion: DetectedSubscriptionPotentialInput,
  cards: unknown[] = [],
  bankAccounts: unknown[] = []
): Renewal | null {
  const name = cleanLabel(suggestion?.name || suggestion?.displayName, "");
  if (!name) return null;
  const paymentState = resolveRenewalPaymentState(suggestion, cards, bankAccounts);
  const interval = detectedInterval(suggestion);
  return buildNewRenewal(
    {
      name,
      amount: String(detectedAmountCents(suggestion) / 100 || 0),
      interval: interval.interval,
      intervalUnit: interval.intervalUnit,
      source: suggestion.source || "Detected recurring charge",
      chargedToId: paymentState.chargedToId || suggestion.chargedToId || "",
      chargedToType: paymentState.chargedToType || suggestion.chargedToType || "",
      category: suggestion.category || "subs",
      nextDue: suggestion.nextDue || "",
    },
    paymentState.chargedTo || suggestion.chargedTo || ""
  );
}
