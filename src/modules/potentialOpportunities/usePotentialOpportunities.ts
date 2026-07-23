import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { Renewal } from "../../types/index.js";
import { useAudit } from "../contexts/AuditContext.js";
import { usePortfolio } from "../contexts/PortfolioContext.js";
import { useSettings } from "../contexts/SettingsContext.js";
import { isDemoFinancialConfig } from "../demoReset.js";
import { SIGNUP_BONUSES_UPDATED_EVENT } from "../signupBonuses.js";
import { REWARDS_RUNTIME_UPDATED_EVENT } from "../rewardsRuntime.js";
import {
  isHomeRewardSourceFresh,
  loadRewardDecisionContext,
} from "../rewardsDecisionContext.js";
import { STORED_TRANSACTIONS_UPDATED_EVENT } from "../storedTransactions.js";
import {
  loadSubscriptionSavingsOutcomes,
  SUBSCRIPTION_SAVINGS_OUTCOMES_UPDATED_EVENT,
} from "../subscriptionSavingsOutcomes.js";
import { MERCHANT_CATEGORY_RULES_UPDATED_EVENT } from "../tabs/transactionFeed/merchantCategoryRules";
import { getAuditSavingsSection } from "../tabs/renewals/display.js";
import { detectRenewalSavingsOpportunities } from "../tabs/renewals/savingsModel.js";
import {
  dismissPotentialOpportunity,
  loadPotentialOpportunityDispositions,
  loadPotentialOpportunitySnoozes,
  markPotentialOpportunityNotRelevant,
  POTENTIAL_OPPORTUNITY_SNOOZES_UPDATED_EVENT,
  resetPotentialOpportunityPreferences,
  restoreDismissedPotentialOpportunity,
  restoreDismissedPotentialOpportunities,
  restoreNotRelevantPotentialOpportunity,
  restoreNotRelevantPotentialOpportunities,
  type PotentialOpportunityDisposition,
  type PotentialOpportunitySnooze,
} from "./dismissals.js";
import { buildPotentialOpportunities, type PotentialOpportunityItem } from "./model.js";
import { deriveCardSpendSuitability } from "./financialSuitability.js";
import { filterUnresolvedSavingsOpportunities } from "./outcomeSuppression.js";
import {
  emptyPotentialOpportunityResult,
  independentSignupBonusProgress,
  isPotentialOpportunityCardActive,
  potentialOpportunityReferenceClock,
  signupBonusFollowUpProgress,
} from "./usePotentialOpportunitiesHelpers.js";
import { usePotentialOpportunityTransientState } from "./usePotentialOpportunityTransientState.js";
import { usePotentialOpportunityClock } from "./usePotentialOpportunityClock.js";

export function usePotentialOpportunities({ isPro = false } = {}) {
  const { current } = useAudit();
  const { financialConfig } = useSettings();
  const { cards, bankAccounts, renewals } = usePortfolio();
  const potentialOpportunityCards = useMemo(
    () => (Array.isArray(cards) ? cards : []).filter(isPotentialOpportunityCardActive),
    [cards]
  );
  const demoExcluded = Boolean(
    current?.isTest ||
    current?.isDemoHistory ||
    current?.demoScenarioId ||
    isDemoFinancialConfig(financialConfig)
  );
  const [rewardContext, setRewardContext] = useState<Awaited<ReturnType<typeof loadRewardDecisionContext>> | null>(null);
  const [subscriptionSavingsOutcomes, setSubscriptionSavingsOutcomes] = useState<
    Awaited<ReturnType<typeof loadSubscriptionSavingsOutcomes>>
  >([]);
  const [hasTrustedSavingsOutcomes, setHasTrustedSavingsOutcomes] = useState(false);
  const [snoozes, setSnoozes] = useState<PotentialOpportunitySnooze[]>([]);
  const [dispositions, setDispositions] = useState<PotentialOpportunityDisposition[]>([]);
  const [sourceRevision, setSourceRevision] = useState(0);
  const [preferenceRevision, setPreferenceRevision] = useState(0);
  const [{ referenceDate, referenceTime }, setReferenceClock] = useState(potentialOpportunityReferenceClock);
  const [sourceReady, setSourceReady] = useState(false);
  const [preferencesReady, setPreferencesReady] = useState(false);
  const [preferencesUnavailable, setPreferencesUnavailable] = useState(false);
  const [preferenceError, setPreferenceError] = useState<string | null>(null);
  const [sourceError, setSourceError] = useState<string | null>(null);
  const {
    recentlySnoozedItem,
    recentlyNotRelevantItem,
    pinnedSourceKey,
    setRecentlySnoozedItem,
    setRecentlyNotRelevantItem,
    setPinnedSourceKey,
    consumeRestoredOpportunityPin,
  } = usePotentialOpportunityTransientState(preferenceError);
  // Later refreshes keep the last trustworthy result mounted instead of
  // replacing the panel with a loading blink.
  const hasLoadedSourcesRef = useRef(false);
  const hasLoadedPreferencesRef = useRef(false);
  const hasLoadedRewardContextRef = useRef(false);
  const hasTrustedRewardContextRef = useRef(false);
  const hasTrustedSavingsOutcomesRef = useRef(false);

  const refreshReferenceClock = useCallback(() => setReferenceClock(potentialOpportunityReferenceClock()), []);
  const refreshSources = useCallback(() => setSourceRevision((revision) => revision + 1), []);

  useEffect(() => {
    let cancelled = false;
    let requestSequence = 0;
    const load = () => {
      const requestId = ++requestSequence;
      void Promise.all([
        loadPotentialOpportunitySnoozes(),
        loadPotentialOpportunityDispositions(),
      ])
        .then(([nextSnoozes, nextDispositions]) => {
          if (cancelled || requestId !== requestSequence) return;
          setSnoozes(nextSnoozes);
          setDispositions(nextDispositions);
          hasLoadedPreferencesRef.current = true;
          setPreferencesUnavailable(false);
          setPreferenceError(null);
          setPreferencesReady(true);
        })
        .catch(() => {
          if (cancelled || requestId !== requestSequence) return;
          if (hasLoadedPreferencesRef.current) {
            setPreferenceError("Opportunity preferences could not be refreshed. Your current opportunities are unchanged.");
          } else {
            // Fail closed on the first read so a hidden item cannot be
            // resurrected when preference storage is unavailable.
            setPreferencesUnavailable(true);
          }
          setPreferencesReady(true);
        });
    };
    load();
    if (typeof window === "undefined") {
      return () => {
        cancelled = true;
      };
    }
    window.addEventListener(POTENTIAL_OPPORTUNITY_SNOOZES_UPDATED_EVENT, load);
    return () => {
      cancelled = true;
      window.removeEventListener(POTENTIAL_OPPORTUNITY_SNOOZES_UPDATED_EVENT, load);
    };
  }, [preferenceRevision, referenceDate]);

  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const refreshForDashboard = (event: Event) => {
      const detail = (event as CustomEvent<unknown>).detail;
      if (detail === "dashboard" || detail === "home") refreshSources();
    };
    const refreshAfterForeground = () => {
      if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
      refreshReferenceClock();
      refreshSources();
    };
    window.addEventListener(MERCHANT_CATEGORY_RULES_UPDATED_EVENT, refreshSources);
    window.addEventListener(STORED_TRANSACTIONS_UPDATED_EVENT, refreshSources);
    window.addEventListener(SIGNUP_BONUSES_UPDATED_EVENT, refreshSources);
    window.addEventListener(REWARDS_RUNTIME_UPDATED_EVENT, refreshSources);
    window.addEventListener(SUBSCRIPTION_SAVINGS_OUTCOMES_UPDATED_EVENT, refreshSources);
    window.addEventListener("app-scroll-to-tab", refreshForDashboard);
    document.addEventListener("visibilitychange", refreshAfterForeground);
    return () => {
      window.removeEventListener(MERCHANT_CATEGORY_RULES_UPDATED_EVENT, refreshSources);
      window.removeEventListener(STORED_TRANSACTIONS_UPDATED_EVENT, refreshSources);
      window.removeEventListener(SIGNUP_BONUSES_UPDATED_EVENT, refreshSources);
      window.removeEventListener(REWARDS_RUNTIME_UPDATED_EVENT, refreshSources);
      window.removeEventListener(SUBSCRIPTION_SAVINGS_OUTCOMES_UPDATED_EVENT, refreshSources);
      window.removeEventListener("app-scroll-to-tab", refreshForDashboard);
      document.removeEventListener("visibilitychange", refreshAfterForeground);
    };
  }, [refreshReferenceClock, refreshSources]);

  usePotentialOpportunityClock({
    snoozes,
    dispositions,
    referenceTime,
    refreshReferenceClock,
    refreshSources,
  });

  useEffect(() => {
    let cancelled = false;
    if (demoExcluded) {
      hasLoadedSourcesRef.current = false;
      hasLoadedRewardContextRef.current = false;
      hasTrustedRewardContextRef.current = false;
      hasTrustedSavingsOutcomesRef.current = false;
      setRewardContext(null);
      setSubscriptionSavingsOutcomes([]);
      setHasTrustedSavingsOutcomes(false);
      setSourceError(null);
      setSourceReady(true);
      return () => {
        cancelled = true;
      };
    }

    if (!hasLoadedSourcesRef.current) setSourceReady(false);
    void Promise.all([
      loadRewardDecisionContext({
        cards: potentialOpportunityCards,
        customValuations: financialConfig?.customValuations || {},
        includeLinkedSignupBonusProgress: isPro,
      })
        .then((context) => {
          const sourceFresh = isHomeRewardSourceFresh({
            sourceStale: context?.missedRewards?.sourceStale,
            sourceFetchedAt: context?.missedRewards?.sourceFetchedAt,
          });
          return {
            context,
            loaded: true as const,
            sourceFresh,
            sourceUnavailable:
              !context?.missedRewards ||
              context.missedRewards.sourceStatus === "unavailable",
          };
        })
        .catch(() => ({
          context: null,
          loaded: false as const,
          sourceFresh: false,
          sourceUnavailable: false,
        })),
      loadSubscriptionSavingsOutcomes()
        .then((outcomes) => ({ outcomes, trusted: true as const }))
        .catch(() => ({ outcomes: [] as Awaited<ReturnType<typeof loadSubscriptionSavingsOutcomes>>, trusted: false as const })),
    ]).then(([nextRewardResult, nextSavingsOutcomeResult]) => {
      if (cancelled) return;
      hasLoadedSourcesRef.current = true;
      if (nextRewardResult.loaded && nextRewardResult.context) {
        hasLoadedRewardContextRef.current = true;
        if (nextRewardResult.sourceFresh || nextRewardResult.sourceUnavailable) {
          setRewardContext(nextRewardResult.context);
          hasTrustedRewardContextRef.current = nextRewardResult.sourceFresh;
        } else if (hasTrustedRewardContextRef.current) {
          setRewardContext((currentContext) =>
            currentContext
              ? {
                  ...currentContext,
                  signupBonusProgress: independentSignupBonusProgress(nextRewardResult.context),
                  signupBonusFollowUpProgress: signupBonusFollowUpProgress(nextRewardResult.context),
                }
              : nextRewardResult.context
          );
        } else {
          setRewardContext(nextRewardResult.context);
        }
      } else if (!hasLoadedRewardContextRef.current) {
        setRewardContext(null);
      }
      if (nextSavingsOutcomeResult.trusted) {
        setSubscriptionSavingsOutcomes(nextSavingsOutcomeResult.outcomes);
        setHasTrustedSavingsOutcomes(true);
        hasTrustedSavingsOutcomesRef.current = true;
      } else if (!hasTrustedSavingsOutcomesRef.current) {
        setHasTrustedSavingsOutcomes(false);
      }
      const rewardSourceNeedsAttention =
        !nextRewardResult.loaded ||
        (!nextRewardResult.sourceFresh && !nextRewardResult.sourceUnavailable);
      setSourceError(
        !rewardSourceNeedsAttention && nextSavingsOutcomeResult.trusted
          ? null
          : "Some opportunity sources could not be refreshed. Last verified results remain visible where available."
      );
      setSourceReady(true);
    });

    return () => {
      cancelled = true;
    };
  }, [demoExcluded, financialConfig?.customValuations, isPro, potentialOpportunityCards, sourceRevision]);

  const renewalSavingsOpportunities = useMemo(() => {
    if (demoExcluded) return [];
    if (!hasTrustedSavingsOutcomes) return [];
    const section = getAuditSavingsSection(current);
    const signals = section?.signals || {};
    const detected = detectRenewalSavingsOpportunities({
      renewals: (Array.isArray(renewals) ? renewals : []).map(
        (renewal: Renewal, originalIndex: number) => ({ ...renewal, originalIndex })
      ),
      ...(signals.priceHikes ? { priceHikes: signals.priceHikes } : {}),
      ...(signals.bundleOpportunities ? { bundleOpportunities: signals.bundleOpportunities } : {}),
    });
    return filterUnresolvedSavingsOpportunities(
      detected,
      subscriptionSavingsOutcomes
    );
  }, [current, demoExcluded, hasTrustedSavingsOutcomes, renewals, subscriptionSavingsOutcomes]);

  const rewardSourceFresh = isHomeRewardSourceFresh({
    sourceStale: rewardContext?.missedRewards?.sourceStale,
    sourceFetchedAt: rewardContext?.missedRewards?.sourceFetchedAt,
    referenceTime,
  });
  const signupBonusProgress = rewardSourceFresh
    ? rewardContext?.signupBonusProgress || []
    : independentSignupBonusProgress(rewardContext);
  const payoutFollowUpProgress = signupBonusFollowUpProgress(rewardContext);
  const potentialSignupBonusProgress = useMemo(() => {
    const byBonusId = new Map<string, (typeof signupBonusProgress)[number]>();
    for (const progress of [...signupBonusProgress, ...payoutFollowUpProgress]) {
      const bonusId = String(progress?.bonus?.id || "").trim();
      if (bonusId) byBonusId.set(bonusId, progress);
    }
    return [...byBonusId.values()];
  }, [payoutFollowUpProgress, signupBonusProgress]);
  const cardSpendSuitability = useMemo(
    () => deriveCardSpendSuitability({ cards: potentialOpportunityCards, currentAudit: current, referenceTime }),
    [current, potentialOpportunityCards, referenceTime]
  );

  const result = useMemo(
    () => buildPotentialOpportunities({
      ...(rewardSourceFresh && rewardContext?.missedRewards
        ? { missedRewards: rewardContext.missedRewards }
        : {}),
      ...(potentialSignupBonusProgress.length > 0
        ? { signupBonusProgress: potentialSignupBonusProgress }
        : {}),
      renewalSavingsOpportunities,
      idleCash: {
        accounts: bankAccounts,
        referenceDate,
      },
      referenceDate,
      referenceTime,
      isPro,
      cardSpendSuitability,
      excludeDemo: demoExcluded,
      snoozes,
      dispositions,
      pinnedSourceKey,
    }),
    [
      bankAccounts,
      cardSpendSuitability,
      demoExcluded,
      isPro,
      referenceDate,
      referenceTime,
      renewalSavingsOpportunities,
      rewardContext?.missedRewards,
      rewardSourceFresh,
      potentialSignupBonusProgress,
      snoozes,
      dispositions,
      pinnedSourceKey,
    ]
  );

  // Snoozing and restoring remain display preferences only. Neither operation
  // records an outcome or changes realized-value qualification.
  const dismissOpportunity = useCallback(async (item: PotentialOpportunityItem) => {
    try {
      const next = await dismissPotentialOpportunity(item);
      setSnoozes(next);
      const savedSnooze = next.find((record) => record.sourceKey === item.sourceKey || record.id === item.id);
      setRecentlySnoozedItem({
        ...item,
        ...(savedSnooze?.resumeAt ? { snoozedUntil: savedSnooze.resumeAt } : {}),
      });
      setRecentlyNotRelevantItem(null);
      setPinnedSourceKey((currentKey) => currentKey === item.sourceKey ? null : currentKey);
      setPreferenceError(null);
      return true;
    } catch {
      // Keep the last trustworthy result mounted so the failed item remains
      // actionable and the user can retry.
      setPreferenceError("Could not snooze this opportunity. Use Remind Me Later to try again.");
      return false;
    }
  }, []);

  const restoreDismissedOpportunities = useCallback(async () => {
    try {
      setSnoozes(await restoreDismissedPotentialOpportunities());
      setRecentlySnoozedItem(null);
      setPinnedSourceKey(result.dismissedItems[0]?.sourceKey || null);
      setPreferenceError(null);
      return true;
    } catch {
      setPreferenceError("Snoozed opportunities could not be restored. Please try again.");
      return false;
    }
  }, [result.dismissedItems]);

  const restoreDismissedOpportunity = useCallback(async (
    item: Pick<PotentialOpportunityItem, "id" | "sourceKey">
  ) => {
    try {
      setSnoozes(await restoreDismissedPotentialOpportunity(item));
      setRecentlySnoozedItem((currentItem) =>
        currentItem?.sourceKey === item.sourceKey || currentItem?.id === item.id ? null : currentItem
      );
      setPinnedSourceKey(item.sourceKey || item.id);
      setPreferenceError(null);
      return true;
    } catch {
      setPreferenceError("Could not restore this opportunity. Use Undo to try again.");
      return false;
    }
  }, []);

  const markNotRelevantOpportunity = useCallback(async (item: PotentialOpportunityItem) => {
    try {
      setDispositions(await markPotentialOpportunityNotRelevant(item));
      setRecentlySnoozedItem(null);
      setRecentlyNotRelevantItem(item);
      setPinnedSourceKey((currentKey) => currentKey === item.sourceKey ? null : currentKey);
      setPreferenceError(null);
      return true;
    } catch {
      setPreferenceError("Could not mark this opportunity Not Relevant. The opportunity remains visible so you can retry.");
      return false;
    }
  }, []);

  const restoreNotRelevantOpportunity = useCallback(async (
    item: Pick<PotentialOpportunityItem, "id" | "sourceKey">
  ) => {
    try {
      setDispositions(await restoreNotRelevantPotentialOpportunity(item));
      setRecentlyNotRelevantItem((currentItem) =>
        currentItem?.sourceKey === item.sourceKey || currentItem?.id === item.id ? null : currentItem
      );
      setPinnedSourceKey(item.sourceKey || item.id);
      setPreferenceError(null);
      return true;
    } catch {
      setPreferenceError("Could not restore this Not Relevant opportunity. Please try again.");
      return false;
    }
  }, []);

  const restoreNotRelevantOpportunities = useCallback(async () => {
    try {
      setDispositions(await restoreNotRelevantPotentialOpportunities());
      setRecentlyNotRelevantItem(null);
      setPinnedSourceKey(result.notRelevantItems[0]?.sourceKey || null);
      setPreferenceError(null);
      return true;
    } catch {
      setPreferenceError("Not Relevant opportunities could not be restored. Please try again.");
      return false;
    }
  }, [result.notRelevantItems]);

  const retryPreferences = useCallback(() => {
    if (!hasLoadedPreferencesRef.current) setPreferencesReady(false);
    setPreferenceRevision((revision) => revision + 1);
  }, []);

  const resetPreferences = useCallback(async () => {
    try {
      await resetPotentialOpportunityPreferences();
      setSnoozes([]);
      setDispositions([]);
      hasLoadedPreferencesRef.current = true;
      setPreferencesUnavailable(false);
      setPreferencesReady(true);
      setPreferenceError(null);
      setRecentlySnoozedItem(null);
      setRecentlyNotRelevantItem(null);
      setPinnedSourceKey(null);
      return true;
    } catch {
      setPreferencesUnavailable(true);
      setPreferenceError("Opportunity preferences could not be reset. No financial data was changed.");
      return false;
    }
  }, []);

  const retrySources = useCallback(() => {
    if (!hasLoadedSourcesRef.current) setSourceReady(false);
    setSourceRevision((revision) => revision + 1);
  }, []);

  return {
    ...(preferencesUnavailable ? emptyPotentialOpportunityResult() : result),
    loading: !sourceReady || !preferencesReady,
    unavailable: preferencesUnavailable,
    preferenceError,
    sourceError,
    recentlySnoozedItem,
    recentlyNotRelevantItem,
    dismissOpportunity,
    restoreDismissedOpportunities,
    restoreDismissedOpportunity,
    markNotRelevantOpportunity,
    restoreNotRelevantOpportunity,
    restoreNotRelevantOpportunities,
    consumeRestoredOpportunityPin,
    retryPreferences,
    resetPreferences,
    retrySources,
  };
}
