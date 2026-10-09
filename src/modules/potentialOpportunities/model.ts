import {
  bucketCount,
  buildIdleCashItem,
  buildMissedRewardsItem,
  buildRenewalItems,
  buildWelcomeBonusItems,
  cleanLabel,
  dateKey,
  localCalendarDateKey,
} from "./candidateBuilders.js";
import { localIsoDate } from "../dateHelpers.js";
import type { DecisionRankFactors } from "./candidateBuilderUtils.js";

export type PotentialOpportunitySourceType =
  | "missed_rewards"
  | "welcome_bonus"
  | "idle_cash"
  | "renewal_savings";

export type CardSpendSuitability = "safe" | "unsafe" | "unknown";

export type PotentialOpportunityAction =
  | "review_best_card"
  | "review_bonus_plan"
  | "confirm_bonus_payout"
  | "review_idle_cash"
  | "review_renewal_savings"
  | "unlock_detection";

export type PotentialOpportunityEvidenceLinkLabel =
  | "Official Rate Source"
  | "Official Account Terms"
  | "FDIC Coverage Source"
  | "Offer Terms Source"
  | "Reward Value Source";

export interface PotentialOpportunityItem {
  id: string;
  sourceKey: string;
  sourceType: PotentialOpportunitySourceType;
  title: string;
  detail: string;
  actionLabel: string;
  action: PotentialOpportunityAction;
  amountCents?: number | null;
  amountLabel?: string;
  amountSuffix?: string;
  observedAt: string;
  expiresAt?: string;
  targetId?: string;
  targetIds?: string[];
  merchantKeys?: string[];
  transactionIds?: string[];
  sourceUrl?: string;
  evidenceLinks?: Array<{
    label: PotentialOpportunityEvidenceLinkLabel;
    url: string;
  }>;
  restricted?: boolean;
  rankScore: number;
  rankFactors?: DecisionRankFactors;
  snoozedUntil?: string;
}

export interface PotentialOpportunitiesResult {
  items: PotentialOpportunityItem[];
  dismissedItems: PotentialOpportunityItem[];
  notRelevantItems: PotentialOpportunityItem[];
  excludedDemo: boolean;
  sourceTypes: PotentialOpportunitySourceType[];
  sourceCountBucket: "0" | "1" | "2-3" | "4+";
  // Current evidence instances hidden by a time-bounded display preference.
  dismissedCount: number;
  notRelevantCount: number;
}

export interface MissedRewardsPotentialInput {
  totalMissedValue?: number | string | null;
  missedTransactionCount?: number | string | null;
  lookbackDays?: number | string | null;
  reviewMerchantCount?: number | string | null;
  sourceStale?: boolean | null;
  sourceFetchedAt?: string | null;
  latestEvidenceAt?: string | null;
  ruleEvidenceVerified?: boolean | null;
  homeEligibleTransactionCount?: number | string | null;
  // Sorted descending by missed value and deduplicated upstream.
  topReviewMerchants?: Array<{
    merchantKey?: string | null;
    merchantName?: string | null;
    totalDelta?: number | string | null;
    txnCount?: number | string | null;
      latestTransactionDate?: string | null;
      transactionIds?: unknown[] | null;
  }> | null;
}

export interface WelcomeBonusPotentialInput {
  rewardValue?: number | string | null;
  rewardValueEvidenceVerified?: boolean | null;
  rewardValueSource?: "cash" | "custom" | "catalog" | "unverified" | null;
  rewardValueSourceUrl?: string | null;
  rewardValueReviewedAt?: string | null;
  remainingSpend?: number | string | null;
  daysLeft?: number | string | null;
  requiredDailySpend?: number | string | null;
  manualSpent?: number | string | null;
  matchedTransactionCount?: number | string | null;
  latestEligibleTransactionDate?: string | null;
  transactionScopeComplete?: boolean | null;
  plannedSpendCoversRequirement?: boolean | null;
  remainingPlannedEligibleSpend?: number | string | null;
  plannedSpendEvidenceStatus?: string | null;
  plannedSpendRecordedAt?: string | null;
  plannedSpendValidThrough?: string | null;
  dataStatus?: string | null;
  cachedAt?: string | null;
  effectiveStartDate?: string | null;
  status?: string | null;
  bonus?: {
    id?: string | null;
    cardId?: string | null;
    cardName?: string | null;
    endDate?: string | null;
    startDate?: string | null;
    spendRequired?: number | string | null;
    rewardAmount?: number | string | null;
    rewardCurrency?: string | null;
    sourceKind?: "catalog" | "manual" | null;
    offerTermsSource?: "user_approved" | "catalog_reference" | "unknown" | null;
    deadlineSource?: "user_confirmed" | "unknown" | null;
    userConfirmedAt?: string | null;
    approvedTermsFingerprint?: string | null;
    catalogSourceUrl?: string | null;
    catalogVersion?: string | null;
    catalogTermsFingerprint?: string | null;
    verifiedAt?: string | null;
    reviewedAt?: string | null;
    payoutEvidence?: { fingerprint?: string | null } | null;
  } | null;
  card?: {
    id?: string | null;
    name?: string | null;
  } | null;
}

export interface RenewalSavingsPotentialInput {
  id?: string | null;
  kind?: string | null;
  source?: string | null;
  renewalId?: string | null;
  name?: string | null;
  cadence?: string | null;
  annualDeltaCents?: number | string | null;
  beforeCents?: number | string | null;
  afterCents?: number | string | null;
  detectedAt?: string | null;
  confidence?: string | null;
  serviceCount?: number | string | null;
  actionable?: boolean | null;
}

export interface IdleCashPotentialInput {
  accounts?: unknown[] | null;
  referenceDate?: string | null;
}

export interface PotentialOpportunitySnoozeInput {
  id?: string | null;
  sourceKey?: string | null;
  resumeAt?: string | null;
}

export interface PotentialOpportunityDispositionInput {
  id?: string | null;
  sourceKey?: string | null;
  status?: string | null;
  expiresAt?: string | null;
}

export interface BuildPotentialOpportunitiesInput {
  missedRewards?: MissedRewardsPotentialInput | null;
  signupBonusProgress?: WelcomeBonusPotentialInput[] | null;
  renewalSavingsOpportunities?: RenewalSavingsPotentialInput[] | null;
  idleCash?: IdleCashPotentialInput | null;
  isPro?: boolean;
  cardSpendSuitability?: CardSpendSuitability;
  excludeDemo?: boolean;
  maxItems?: number;
  referenceDate?: string;
  // Runtime callers provide an exact clock so same-day snoozes remain hidden
  // until their saved instant. Date-only callers retain calendar semantics.
  referenceTime?: string;
  // Display preference only: stable source families return after the snooze.
  snoozes?: Iterable<PotentialOpportunitySnoozeInput> | null;
  dispositions?: Iterable<PotentialOpportunityDispositionInput> | null;
  // An explicit restore temporarily takes precedence over the three-slot rank
  // cap so the restored row is immediately visible and focusable.
  pinnedSourceKey?: string | null;
}

export function buildPotentialOpportunities(
  input: BuildPotentialOpportunitiesInput = {}
): PotentialOpportunitiesResult {
  if (input.excludeDemo) {
    return {
      items: [],
      dismissedItems: [],
      notRelevantItems: [],
      excludedDemo: true,
      sourceTypes: [],
      sourceCountBucket: "0",
      dismissedCount: 0,
      notRelevantCount: 0,
    };
  }

  const referenceDate = dateKey(input.referenceDate || input.idleCash?.referenceDate)
    || localIsoDate();
  const maxItems = Math.max(1, Math.min(3, Math.floor(Number(input.maxItems) || 3)));
  const candidates: PotentialOpportunityItem[] = [];

  const missedRewards = buildMissedRewardsItem(
    input.missedRewards,
    referenceDate,
    Boolean(input.isPro),
    input.cardSpendSuitability || "unknown"
  );
  if (missedRewards) candidates.push(missedRewards);
  candidates.push(...buildWelcomeBonusItems(
    input.signupBonusProgress,
    referenceDate,
    input.cardSpendSuitability || "unknown"
  ));

  const idleCash = buildIdleCashItem(input.idleCash, Boolean(input.isPro), referenceDate);
  if (idleCash) candidates.push(idleCash);
  candidates.push(...buildRenewalItems(input.renewalSavingsOpportunities, referenceDate));

  const bestCandidateBySourceKey = new Map<string, PotentialOpportunityItem>();
  for (const candidate of candidates) {
    const existing = bestCandidateBySourceKey.get(candidate.sourceKey);
    if (
      !existing ||
      candidate.rankScore > existing.rankScore ||
      (
        candidate.rankScore === existing.rankScore &&
        (candidate.amountCents || 0) > (existing.amountCents || 0)
      )
    ) {
      bestCandidateBySourceKey.set(candidate.sourceKey, candidate);
    }
  }
  const expectedValue = (item: PotentialOpportunityItem) =>
    Math.max(0, Number(item.rankFactors?.expectedValueCents ?? item.amountCents) || 0);
  const isAdministrative = (item: PotentialOpportunityItem) => item.action === "confirm_bonus_payout";
  const compareDecisionPriority = (left: PotentialOpportunityItem, right: PotentialOpportunityItem) =>
    Number(isAdministrative(left)) - Number(isAdministrative(right))
    || right.rankScore - left.rankScore
    || expectedValue(right) - expectedValue(left)
    || left.id.localeCompare(right.id);
  const ranked = [...bestCandidateBySourceKey.values()].sort(compareDecisionPriority);

  const referenceTimeMs = (() => {
    const parsed = new Date(String(input.referenceTime || "")).getTime();
    return Number.isFinite(parsed) ? parsed : null;
  })();
  const snoozedUntilByKey = new Map<string, string>();
  for (const snooze of input.snoozes || []) {
    const key = cleanLabel(snooze?.sourceKey || snooze?.id, "");
    const resumeAt = String(snooze?.resumeAt || "").trim();
    const resumeAtMs = new Date(resumeAt).getTime();
    const resumeDate = localCalendarDateKey(resumeAt);
    const isActive = referenceTimeMs !== null
      ? Number.isFinite(resumeAtMs) && resumeAtMs > referenceTimeMs
      : Boolean(resumeDate && resumeDate > referenceDate);
    if (key && resumeAt && isActive) snoozedUntilByKey.set(key, resumeAt);
  }
  const snoozedUntilForItem = (item: PotentialOpportunityItem) => {
    const resumeAt = snoozedUntilByKey.get(item.sourceKey) || snoozedUntilByKey.get(item.id);
    if (!resumeAt || !item.expiresAt) return resumeAt;
    const expiryDate = dateKey(item.expiresAt);
    if (!expiryDate) return resumeAt;
    const year = Number(expiryDate.slice(0, 4));
    const month = Number(expiryDate.slice(5, 7));
    const day = Number(expiryDate.slice(8, 10));
    const expiryEndMs = new Date(year, month - 1, day, 23, 59, 59, 999).getTime();
    const resumeAtMs = new Date(resumeAt).getTime();
    return Number.isFinite(resumeAtMs) && Number.isFinite(expiryEndMs) && resumeAtMs >= expiryEndMs
      ? undefined
      : resumeAt;
  };

  const notRelevantIds = new Set(
    [...(input.dispositions || [])]
      .filter((record) => {
        if (record?.status !== "not_relevant") return false;
        const expiresAt = new Date(String(record.expiresAt || "")).getTime();
        if (referenceTimeMs !== null) return Number.isFinite(expiresAt) && expiresAt > referenceTimeMs;
        const expiresDate = localCalendarDateKey(record.expiresAt);
        return Boolean(expiresDate && expiresDate >= referenceDate);
      })
      .map((record) => cleanLabel(record?.id, ""))
      .filter(Boolean)
  );
  const notRelevantItems = ranked.filter((item) => notRelevantIds.has(item.id));
  const relevantRanked = ranked.filter((item) => !notRelevantIds.has(item.id));
  const dismissedItems: PotentialOpportunityItem[] = [];
  for (const item of relevantRanked) {
    const snoozedUntil = snoozedUntilForItem(item);
    if (snoozedUntil) dismissedItems.push({ ...item, snoozedUntil });
  }
  const visibleCandidates = relevantRanked.filter((item) => !snoozedUntilForItem(item));

  const selectCloseScoreDiversity = (items: PotentialOpportunityItem[], limit: number) => {
    const remaining = [...items];
    const selected: PotentialOpportunityItem[] = [];
    const selectedSources = new Set<PotentialOpportunitySourceType>();
    while (remaining.length > 0 && selected.length < limit) {
      const top = remaining[0];
      if (!top) break;
      let selectionIndex = 0;
      if (selectedSources.has(top.sourceType)) {
        const rankTolerance = Math.max(1, Math.abs(top.rankScore) * 0.2);
        const topExpectedValue = expectedValue(top);
        const alternativeIndex = remaining.findIndex((candidate, index) => {
          if (index === 0 || selectedSources.has(candidate.sourceType)) return false;
          const candidateExpectedValue = expectedValue(candidate);
          const valueIsClose = topExpectedValue <= 0
            ? candidateExpectedValue <= 0
            : candidateExpectedValue >= topExpectedValue * 0.8;
          return isAdministrative(candidate) === isAdministrative(top) &&
            top.rankScore - candidate.rankScore <= rankTolerance &&
            valueIsClose;
        });
        if (alternativeIndex > 0) selectionIndex = alternativeIndex;
      }
      const [selectedItem] = remaining.splice(selectionIndex, 1);
      if (!selectedItem) break;
      selected.push(selectedItem);
      selectedSources.add(selectedItem.sourceType);
    }
    return selected;
  };

  // Available actions always outrank promotional previews. Diversity may only
  // break a close score/value tie; it cannot force a materially weaker source
  // into the three-slot panel. At most one locked preview fills spare space.
  const availableCandidates = visibleCandidates.filter((item) => !item.restricted);
  const restrictedCandidates = visibleCandidates.filter((item) => item.restricted);
  const visibleItems = selectCloseScoreDiversity(availableCandidates, maxItems);
  if (visibleItems.length < maxItems && restrictedCandidates[0]) {
    visibleItems.push(restrictedCandidates[0]);
  }
  const pinnedSourceKey = cleanLabel(input.pinnedSourceKey, "");
  const pinnedItem = pinnedSourceKey
    ? visibleCandidates.find((item) => item.sourceKey === pinnedSourceKey || item.id === pinnedSourceKey)
    : undefined;
  if (pinnedItem && !visibleItems.some((item) => item.sourceKey === pinnedItem.sourceKey)) {
    const withoutPinnedSource = visibleItems.filter((item) =>
      item.sourceKey !== pinnedItem.sourceKey && (!pinnedItem.restricted || !item.restricted)
    );
    visibleItems.splice(0, visibleItems.length, pinnedItem, ...withoutPinnedSource.slice(0, maxItems - 1));
  }

  const sourceTypes = Array.from(new Set(visibleItems.map((item) => item.sourceType)));
  return {
    items: visibleItems,
    dismissedItems,
    notRelevantItems,
    excludedDemo: false,
    sourceTypes,
    sourceCountBucket: bucketCount(visibleItems.length),
    dismissedCount: dismissedItems.length,
    notRelevantCount: notRelevantItems.length,
  };
}
