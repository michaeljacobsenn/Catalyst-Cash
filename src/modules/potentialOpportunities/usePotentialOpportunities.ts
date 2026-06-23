import { useCallback, useEffect, useMemo, useState } from "react";

import type { BankAccount, Card, Renewal } from "../../types/index.js";
import { useAudit } from "../contexts/AuditContext.js";
import { usePortfolio } from "../contexts/PortfolioContext.js";
import { useSettings } from "../contexts/SettingsContext.js";
import { isDemoFinancialConfig } from "../demoReset.js";
import { getDeletedRenewalKeys, clearDeletedRenewal } from "../renewalTombstones.js";
import { loadRewardDecisionContext } from "../rewardsDecisionContext.js";
import { getHydratedStoredTransactions } from "../storedTransactions.js";
import { getAuditSavingsSection } from "../tabs/renewals/display.js";
import { detectRenewalSavingsOpportunities } from "../tabs/renewals/savingsModel.js";
import { buildDetectedSubscriptionCandidates } from "../useSubscriptions.js";
import { db } from "../utils.js";
import {
  buildPotentialOpportunities,
  buildRenewalFromDetectedSubscription,
  type DetectedSubscriptionPotentialInput,
} from "./model.js";

export function usePotentialOpportunities({ isPro = false } = {}) {
  const { current } = useAudit();
  const { financialConfig } = useSettings();
  const { cards, bankAccounts, renewals, setRenewals } = usePortfolio();
  const demoExcluded = Boolean(current?.isTest || current?.demoScenarioId || isDemoFinancialConfig(financialConfig));
  const [rewardContext, setRewardContext] = useState<Awaited<ReturnType<typeof loadRewardDecisionContext>> | null>(null);
  const [detectedSubscriptions, setDetectedSubscriptions] = useState<DetectedSubscriptionPotentialInput[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    if (demoExcluded) {
      setRewardContext(null);
      setDetectedSubscriptions([]);
      setLoading(false);
      return () => {
        cancelled = true;
      };
    }

    setLoading(true);
    Promise.all([
      loadRewardDecisionContext({ cards, customValuations: financialConfig?.customValuations || {} }).catch(() => null),
      getHydratedStoredTransactions().catch(() => ({ data: [] })),
      db.get("dismissed-suggestions").catch(() => []),
      getDeletedRenewalKeys().catch(() => new Set<string>()),
    ]).then(([nextRewardContext, storedTransactions, dismissedRaw, deletedRenewalKeys]) => {
      if (cancelled) return;
      const dismissedIds = new Set(Array.isArray(dismissedRaw) ? dismissedRaw.map(String) : []);
      const buildCandidates = buildDetectedSubscriptionCandidates as (input: Record<string, unknown>) => DetectedSubscriptionPotentialInput[];
      const results = buildCandidates({
        txns: Array.isArray(storedTransactions?.data) ? storedTransactions.data : [],
        existingRenewals: renewals,
        cards,
        bankAccounts,
        dismissedIds,
        deletedRenewalKeys,
      });
      setRewardContext(nextRewardContext);
      setDetectedSubscriptions(results);
      setLoading(false);
    }).catch(() => {
      if (!cancelled) {
        setRewardContext(null);
        setDetectedSubscriptions([]);
        setLoading(false);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [bankAccounts, cards, demoExcluded, financialConfig?.customValuations, renewals]);

  const renewalSavingsOpportunities = useMemo(() => {
    if (demoExcluded) return [];
    const section = getAuditSavingsSection(current);
    const signals = section?.signals || {};
    return detectRenewalSavingsOpportunities({
      renewals: (Array.isArray(renewals) ? renewals : []).map((renewal: Renewal, originalIndex: number) => ({ ...renewal, originalIndex })),
      ...(signals.priceHikes ? { priceHikes: signals.priceHikes } : {}),
      ...(signals.bundleOpportunities ? { bundleOpportunities: signals.bundleOpportunities } : {}),
    });
  }, [current, demoExcluded, renewals]);

  const result = useMemo(
    () => buildPotentialOpportunities({
      ...(rewardContext?.missedRewards ? { missedRewards: rewardContext.missedRewards } : {}),
      ...(rewardContext?.signupBonusProgress ? { signupBonusProgress: rewardContext.signupBonusProgress } : {}),
      detectedSubscriptions,
      renewalSavingsOpportunities,
      isPro,
      excludeDemo: demoExcluded,
    }),
    [demoExcluded, detectedSubscriptions, isPro, renewalSavingsOpportunities, rewardContext?.missedRewards, rewardContext?.signupBonusProgress]
  );

  const trackDetectedSubscription = useCallback(
    async (suggestionId?: string | null) => {
      const suggestion = detectedSubscriptions.find((candidate) => candidate.id === suggestionId);
      if (!suggestion) return false;
      const renewal = buildRenewalFromDetectedSubscription(
        suggestion,
        cards as Card[],
        bankAccounts as BankAccount[]
      );
      if (!renewal) return false;
      await clearDeletedRenewal(renewal);
      setRenewals((previous: Renewal[]) => [...previous, renewal]);
      setDetectedSubscriptions((previous) => previous.filter((candidate) => candidate.id !== suggestion.id));
      return true;
    },
    [bankAccounts, cards, detectedSubscriptions, setRenewals]
  );

  return {
    ...result,
    loading,
    trackDetectedSubscription,
  };
}
