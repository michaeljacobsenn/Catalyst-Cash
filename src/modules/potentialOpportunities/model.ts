import type { Renewal } from "../../types/index.js";
import { buildIdleCashYieldOpportunity } from "../idleCashOpportunity.js";
import { buildDetectedSubscriptionDraft } from "../tabs/renewals/detectedSubscriptionDraft";
import { buildNewRenewal } from "../tabs/renewals/helpers";

const buildIdleCashYieldOpportunityForModel = buildIdleCashYieldOpportunity as (input?: {
  accounts?: unknown[];
  referenceDate?: string;
}) => {
  id: string;
  annualDeltaCents: number;
  benchmarkApy: number;
  benchmarkBank: string;
  asOf: string;
} | null;

export type PotentialOpportunitySourceType =
  | "missed_rewards"
  | "welcome_bonus"
  | "detected_subscription"
  | "bnpl_installment"
  | "idle_cash"
  | "renewal_savings";

export type PotentialOpportunityAction =
  | "review_best_card"
  | "review_bonus_plan"
  | "track_subscription"
  | "review_idle_cash"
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
  dismissedItems: PotentialOpportunityItem[];
  excludedDemo: boolean;
  sourceTypes: PotentialOpportunitySourceType[];
  sourceCountBucket: "0" | "1" | "2-3" | "4+";
  /** Items hidden by the user's display preference — restorable, never "acted on". */
  dismissedCount: number;
}

export interface MissedRewardsPotentialInput {
  totalMissedValue?: number | string | null;
  missedTransactionCount?: number | string | null;
  lookbackDays?: number | string | null;
  /** Distinct merchants with a better card pick in the lookback window. */
  reviewMerchantCount?: number | string | null;
  /** Sorted descending by missed value; already capped upstream. */
  topReviewMerchants?: Array<{ merchantName?: string | null; totalDelta?: number | null; txnCount?: number | null }> | null;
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
  expectedEndDate?: string | null;
  totalInstallmentCount?: number | string | null;
  completedInstallmentCount?: number | string | null;
  remainingInstallmentCount?: number | string | null;
  remainingAmountCents?: number | string | null;
}

export interface RenewalSavingsPotentialInput {
  id?: string | null;
  kind?: string | null;
  name?: string | null;
  cadence?: string | null;
  annualDeltaCents?: number | string | null;
}

export interface IdleCashPotentialInput {
  accounts?: unknown[] | null;
  referenceDate?: string | null;
}

export interface BuildPotentialOpportunitiesInput {
  missedRewards?: MissedRewardsPotentialInput | null;
  signupBonusProgress?: WelcomeBonusPotentialInput[] | null;
  detectedSubscriptions?: DetectedSubscriptionPotentialInput[] | null;
  renewalSavingsOpportunities?: RenewalSavingsPotentialInput[] | null;
  idleCash?: IdleCashPotentialInput | null;
  isPro?: boolean;
  excludeDemo?: boolean;
  maxItems?: number;
  /** Display preference only: hides matching item ids without acting on them. */
  dismissedIds?: Iterable<string> | null;
  /** Display preference only: permanently suppresses exact matching item ids. */
  suppressedIds?: Iterable<string> | null;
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
  if (["bnpl", "installment", "installments"].includes(value)) return "installment";
  if (["subs", "subscriptions", "services"].includes(value)) return "subscriptions";
  if (["housing", "telecom", "utilities", "bills"].includes(value)) return "bills";
  if (["transport", "transportation"].includes(value)) return "transportation";
  if (["medical", "health"].includes(value)) return "health";
  return value;
}

function annualAmountBucketLabel(cents: number) {
  if (cents < 2500) return "under $25/yr";
  if (cents < 5000) return "$25-$50/yr";
  if (cents < 10000) return "$50-$100/yr";
  if (cents < 25000) return "$100-$250/yr";
  if (cents < 50000) return "$250-$500/yr";
  return "$500+/yr";
}

function roundedDollar(cents: number) {
  return Math.max(0, Math.round(cents / 100)).toLocaleString("en-US");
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
    return { items: [], dismissedItems: [], excludedDemo: true, sourceTypes: [], sourceCountBucket: "0", dismissedCount: 0 };
  }

  const maxItems = Math.max(1, Math.floor(Number(input.maxItems) || 5));
  const items: PotentialOpportunityItem[] = [];
  const missedCount = cleanCount(input.missedRewards?.missedTransactionCount);
  const missedCents = toCentsFromDollars(input.missedRewards?.totalMissedValue);

  if (missedCount > 0 || missedCents > 0) {
    const lookbackDays = cleanCount(input.missedRewards?.lookbackDays) || 90;
    // A reviewable decision is a merchant, not a raw transaction: "261
    // decisions" is noise. Dedupe by merchant and cap the headline at the top
    // few by potential value; the Ledger CTA lists the underlying rows.
    const merchantCount = cleanCount(input.missedRewards?.reviewMerchantCount);
    const topMerchants = (Array.isArray(input.missedRewards?.topReviewMerchants) ? input.missedRewards.topReviewMerchants : [])
      .map((merchant) => cleanLabel(merchant?.merchantName, ""))
      .filter(Boolean);
    const displayCap = 5;
    const topNames = topMerchants.slice(0, 3).join(", ");
    let title = "Rewards decisions to review"; // honest no-number fallback
    if (merchantCount === 1) title = "Reward decision to review";
    else if (merchantCount > displayCap) title = `Top ${displayCap} rewards decisions to review`;
    else if (merchantCount > 1) title = `${merchantCount} rewards decisions to review`;
    else if (missedCount === 1) title = "Reward decision to review";
    items.push({
      id: "missed-rewards",
      sourceType: "missed_rewards",
      title,
      detail:
        merchantCount > 0
          ? `${merchantCount} merchant${merchantCount === 1 ? "" : "s"} with a better card pick in the last ${lookbackDays} days${topNames ? `. Top: ${topNames}` : ""}. Potential only; not counted yet.`
          : `Potential only from the last ${lookbackDays} days; not counted yet.`,
      actionLabel: "Review in Ledger",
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
        const probableBnpl = String(suggestion.evidenceLevel || "").toLowerCase() === "probable_bnpl";
        if (probableBnpl) {
          const remainingCount = cleanCount(suggestion.remainingInstallmentCount);
          const totalCount = cleanCount(suggestion.totalInstallmentCount) || 4;
          const completedCount = cleanCount(suggestion.completedInstallmentCount) || Math.max(0, totalCount - remainingCount);
          const remainingCents = cleanCents(suggestion.remainingAmountCents) || detectedAmountCents(suggestion) * remainingCount;
          if (remainingCount > 0 && remainingCents > 0) {
            items.push({
              id: `bnpl-installment:${suggestion.id || name}`,
              sourceType: "bnpl_installment",
              title: `Track BNPL installments: ${name}`,
              detail: `${completedCount} of ${totalCount} installments recorded; ${remainingCount} left, $${roundedDollar(remainingCents)} remaining${suggestion.expectedEndDate ? ` through ${suggestion.expectedEndDate}` : ""}. Potential only; not counted yet.`,
              actionLabel: "Track installments",
              action: "track_subscription",
              amountCents: remainingCents,
              ...(suggestion.id ? { suggestionId: suggestion.id } : {}),
            });
          }
          continue;
        }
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

  const idleCashReferenceDate = input.idleCash?.referenceDate || undefined;
  const idleCashOpportunity = buildIdleCashYieldOpportunityForModel({
    accounts: input.idleCash?.accounts || [],
    ...(idleCashReferenceDate ? { referenceDate: idleCashReferenceDate } : {}),
  });
  if (idleCashOpportunity) {
    if (input.isPro) {
      items.push({
        id: idleCashOpportunity.id,
        sourceType: "idle_cash",
        title: "Idle cash yield to review",
        detail: `Idle cash could earn ~$${roundedDollar(idleCashOpportunity.annualDeltaCents)}/yr at a listed ${idleCashOpportunity.benchmarkApy.toFixed(2)}% APY from ${idleCashOpportunity.benchmarkBank}, as of ${idleCashOpportunity.asOf}; potential only, not counted yet.`,
        actionLabel: "Review cash accounts",
        action: "review_idle_cash",
        amountCents: idleCashOpportunity.annualDeltaCents,
      });
    } else {
      items.push({
        id: "idle-cash-yield:restricted",
        sourceType: "idle_cash",
        title: "Cash yield opportunity spotted",
        detail: `${annualAmountBucketLabel(idleCashOpportunity.annualDeltaCents)} potential bucket; exact account, amount, and listed rate stay gated until Pro.`,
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

  // Permanent suppression and dismissal both stay at the display boundary.
  // Neither path records an outcome or changes realized-value qualification.
  const suppressed = new Set(Array.from(input.suppressedIds || []).map(String));
  const eligibleItems = items.filter((item) => !suppressed.has(item.id));
  const dismissed = new Set(Array.from(input.dismissedIds || []).map(String));
  const dismissedItems = eligibleItems.filter((item) => dismissed.has(item.id));
  const visibleItems = eligibleItems.filter((item) => !dismissed.has(item.id));
  const dismissedCount = dismissedItems.length;

  const cappedItems = visibleItems.slice(0, maxItems);
  const sourceTypes = Array.from(new Set(cappedItems.map((item) => item.sourceType)));
  return {
    items: cappedItems,
    dismissedItems,
    excludedDemo: false,
    sourceTypes,
    sourceCountBucket: bucketCount(cappedItems.length),
    dismissedCount,
  };
}

export function buildRenewalFromDetectedSubscription(
  suggestion: DetectedSubscriptionPotentialInput,
  cards: unknown[] = [],
  bankAccounts: unknown[] = []
): Renewal | null {
  const draft = buildDetectedSubscriptionDraft(suggestion, cards as never[], bankAccounts as never[]);
  return draft ? buildNewRenewal(draft, draft.chargedTo) : null;
}
