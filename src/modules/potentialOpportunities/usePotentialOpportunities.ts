import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { BankAccount, Card, Renewal } from "../../types/index.js";
import { detectRecurringCharges } from "../../../shared/recurringDetection/index.js";
import { normalizeMerchantName } from "../../../shared/merchantIdentity.js";
import { useAudit } from "../contexts/AuditContext.js";
import { usePortfolio } from "../contexts/PortfolioContext.js";
import { useSettings } from "../contexts/SettingsContext.js";
import { isDemoFinancialConfig } from "../demoReset.js";
import { getDeletedRenewalKeys } from "../renewalTombstones.js";
import { loadRewardDecisionContext } from "../rewardsDecisionContext.js";
import { getHydratedStoredTransactions } from "../storedTransactions.js";
import { MERCHANT_CATEGORY_RULES_UPDATED_EVENT } from "../tabs/transactionFeed/merchantCategoryRules";
import { buildDetectedSubscriptionDraft } from "../tabs/renewals/detectedSubscriptionDraft";
import { getAuditSavingsSection } from "../tabs/renewals/display.js";
import { detectRenewalSavingsOpportunities } from "../tabs/renewals/savingsModel.js";
import { buildDetectedSubscriptionCandidates } from "../useSubscriptions.js";
import { db } from "../utils.js";
import {
  dismissPotentialOpportunity,
  loadDismissedPotentialOpportunityIds,
  loadSuppressedPotentialOpportunityIds,
  permanentlySuppressPotentialOpportunity,
  restoreDismissedPotentialOpportunity,
  restoreDismissedPotentialOpportunities,
} from "./dismissals.js";
import {
  buildPotentialOpportunities,
  type DetectedSubscriptionPotentialInput,
} from "./model.js";

function appCategoryFor(category?: string | null) {
  switch (category) {
    case "insurance":
      return "insurance";
    case "housing":
    case "telecom":
      return "housing";
    case "transportation":
      return "transport";
    case "medical":
    case "fitness":
      return "medical";
    default:
      return "subs";
  }
}

function intervalForCadence(cadence?: string | null) {
  switch (cadence) {
    case "weekly":
      return { interval: 1, intervalUnit: "weeks" };
    case "biweekly":
      return { interval: 2, intervalUnit: "weeks" };
    case "quarterly":
      return { interval: 3, intervalUnit: "months" };
    case "annual":
      return { interval: 1, intervalUnit: "years" };
    default:
      return { interval: 1, intervalUnit: "months" };
  }
}

function buildPossibleAnnualInputs(transactions: unknown[], existingRenewals: Renewal[]): DetectedSubscriptionPotentialInput[] {
  const existingMerchantKeys = new Set(
    (Array.isArray(existingRenewals) ? existingRenewals : [])
      .map((renewal) => normalizeMerchantName(renewal?.name || ""))
      .filter(Boolean)
  );

  return detectRecurringCharges(transactions, { includePossibleAnnual: true })
    .filter((candidate) => candidate.evidenceLevel === "possible_annual")
    .filter((candidate) => !existingMerchantKeys.has(candidate.merchantKey))
    .map((candidate) => {
      const interval = intervalForCadence(candidate.cadence);
      return {
        id: candidate.id,
        name: candidate.displayName,
        displayName: candidate.displayName,
        amount: candidate.cycleAmountCents / 100,
        cycleAmountCents: candidate.cycleAmountCents,
        monthlyAmountCents: candidate.monthlyAmountCents,
        annualAmountCents: candidate.annualAmountCents,
        amountBucketLabel: candidate.amountBucketLabel,
        interval: interval.interval,
        intervalUnit: interval.intervalUnit,
        cadence: candidate.cadence,
        source: "Low-confidence possible annual recurring charge",
        category: appCategoryFor(candidate.category),
        broadCategory: candidate.broadCategory,
        evidenceLevel: candidate.evidenceLevel,
        confidence: candidate.confidence,
        nextDue: candidate.nextDue,
      };
    });
}

export function usePotentialOpportunities({ isPro = false } = {}) {
  const { current } = useAudit();
  const { financialConfig } = useSettings();
  const { cards, bankAccounts, renewals } = usePortfolio();
  const demoExcluded = Boolean(current?.isTest || current?.demoScenarioId || isDemoFinancialConfig(financialConfig));
  const [rewardContext, setRewardContext] = useState<Awaited<ReturnType<typeof loadRewardDecisionContext>> | null>(null);
  const [detectedSubscriptions, setDetectedSubscriptions] = useState<DetectedSubscriptionPotentialInput[]>([]);
  const [dismissedIds, setDismissedIds] = useState<string[]>([]);
  const [suppressedIds, setSuppressedIds] = useState<string[]>([]);
  const [merchantRulesVersion, setMerchantRulesVersion] = useState(0);
  const [loading, setLoading] = useState(true);
  // Once results exist, later dep changes (e.g. foreground rehydrates swapping
  // array identities) recompute in the background while the previous results
  // stay displayed — flipping back to loading would unmount the dashboard
  // section and make it blink.
  const hasLoadedRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    void Promise.all([
      loadDismissedPotentialOpportunityIds(),
      loadSuppressedPotentialOpportunityIds(),
    ]).then(([nextDismissedIds, nextSuppressedIds]) => {
      if (cancelled) return;
      setDismissedIds(nextDismissedIds);
      setSuppressedIds(nextSuppressedIds);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const refresh = () => setMerchantRulesVersion((version) => version + 1);
    window.addEventListener(MERCHANT_CATEGORY_RULES_UPDATED_EVENT, refresh);
    return () => window.removeEventListener(MERCHANT_CATEGORY_RULES_UPDATED_EVENT, refresh);
  }, []);

  useEffect(() => {
    let cancelled = false;
    if (demoExcluded) {
      hasLoadedRef.current = true;
      setRewardContext(null);
      setDetectedSubscriptions([]);
      setLoading(false);
      return () => {
        cancelled = true;
      };
    }

    if (!hasLoadedRef.current) setLoading(true);
    Promise.all([
      loadRewardDecisionContext({ cards, customValuations: financialConfig?.customValuations || {} }).catch(() => null),
      getHydratedStoredTransactions().catch(() => ({ data: [] })),
      db.get("dismissed-suggestions").catch(() => []),
      getDeletedRenewalKeys().catch(() => new Set<string>()),
    ]).then(([nextRewardContext, storedTransactions, dismissedRaw, deletedRenewalKeys]) => {
      if (cancelled) return;
      const transactions = Array.isArray(storedTransactions?.data) ? storedTransactions.data : [];
      const dismissedIds = new Set(Array.isArray(dismissedRaw) ? dismissedRaw.map(String) : []);
      const buildCandidates = buildDetectedSubscriptionCandidates as (input: Record<string, unknown>) => DetectedSubscriptionPotentialInput[];
      const confirmedResults = buildCandidates({
        txns: transactions,
        existingRenewals: renewals,
        cards,
        bankAccounts,
        dismissedIds,
        deletedRenewalKeys,
      });
      const confirmedKeys = new Set(
        confirmedResults
          .map((candidate) => normalizeMerchantName(candidate.name || candidate.displayName || ""))
          .filter(Boolean)
      );
      const possibleAnnualResults = buildPossibleAnnualInputs(transactions, renewals)
        .filter((candidate) => !confirmedKeys.has(normalizeMerchantName(candidate.name || candidate.displayName || "")))
        .filter((candidate) => !dismissedIds.has(String(candidate.id || "")));
      hasLoadedRef.current = true;
      setRewardContext(nextRewardContext);
      setDetectedSubscriptions([...confirmedResults, ...possibleAnnualResults]);
      setLoading(false);
    }).catch(() => {
      if (!cancelled) {
        hasLoadedRef.current = true;
        setRewardContext(null);
        setDetectedSubscriptions([]);
        setLoading(false);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [bankAccounts, cards, demoExcluded, financialConfig?.customValuations, merchantRulesVersion, renewals]);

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
    () => {
      const idleCashReferenceDate = current?.date || current?.form?.date || "";
      return buildPotentialOpportunities({
        ...(rewardContext?.missedRewards ? { missedRewards: rewardContext.missedRewards } : {}),
        ...(rewardContext?.signupBonusProgress ? { signupBonusProgress: rewardContext.signupBonusProgress } : {}),
        detectedSubscriptions,
        renewalSavingsOpportunities,
        idleCash: {
          accounts: bankAccounts,
          ...(idleCashReferenceDate ? { referenceDate: idleCashReferenceDate } : {}),
        },
        isPro,
        excludeDemo: demoExcluded,
        dismissedIds,
        suppressedIds,
      });
    },
    [bankAccounts, current?.date, current?.form?.date, demoExcluded, detectedSubscriptions, dismissedIds, isPro, renewalSavingsOpportunities, rewardContext?.missedRewards, rewardContext?.signupBonusProgress, suppressedIds]
  );

  const getDetectedSubscriptionDraft = useCallback(
    (suggestionId?: string | null) => {
      const suggestion = detectedSubscriptions.find((candidate) => candidate.id === suggestionId);
      if (!suggestion) return null;
      return buildDetectedSubscriptionDraft(
        suggestion,
        cards as Card[],
        bankAccounts as BankAccount[]
      );
    },
    [bankAccounts, cards, detectedSubscriptions]
  );

  // Dismiss/restore are display preferences only (persisted locally). They
  // intentionally record no outcome, emit no value events, and never touch
  // realized totals or found-money qualification.
  const dismissOpportunity = useCallback(async (id: string) => {
    setDismissedIds(await dismissPotentialOpportunity(id));
  }, []);

  const restoreDismissedOpportunities = useCallback(async () => {
    setDismissedIds(await restoreDismissedPotentialOpportunities());
  }, []);

  const restoreDismissedOpportunity = useCallback(async (id: string) => {
    setDismissedIds(await restoreDismissedPotentialOpportunity(id));
  }, []);

  const deleteDismissedOpportunityForever = useCallback(async (id: string) => {
    const next = await permanentlySuppressPotentialOpportunity(id);
    setDismissedIds(next.dismissedIds);
    setSuppressedIds(next.suppressedIds);
  }, []);

  return {
    ...result,
    loading,
    getDetectedSubscriptionDraft,
    dismissOpportunity,
    restoreDismissedOpportunities,
    restoreDismissedOpportunity,
    deleteDismissedOpportunityForever,
  };
}
