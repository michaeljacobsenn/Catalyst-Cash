import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { getFlag, getPaywallConfig, getValueProofConfig } from "../appConfig.js";
import { CARD_INCENTIVES_UPDATED_EVENT, loadCardIncentives } from "../cardIncentives.js";
import { useAudit } from "../contexts/AuditContext.js";
import { usePortfolio } from "../contexts/PortfolioContext.js";
import { useSettings } from "../contexts/SettingsContext.js";
import { isDemoFinancialConfig } from "../demoReset.js";
import { trackValueProofViewed } from "../funnelAnalytics.js";
import {
  MERCHANT_CATEGORY_RULES_UPDATED_EVENT,
  buildMerchantPotentialExclusionRule,
  loadMerchantCategoryRules,
  saveMerchantCategoryRule,
} from "../tabs/transactionFeed/merchantCategoryRules";
import { ACTIVE_OFFERS_KEY, SIGNUP_BONUSES_KEY } from "../rewardsDecisionContext.js";
import { REWARDS_HISTORY_UPDATED_EVENT } from "../rewardsHistory.js";
import { SIGNUP_BONUSES_UPDATED_EVENT, SIGNUP_BONUS_ARCHIVE_KEY } from "../signupBonuses.js";
import { db } from "../utils.js";
import { trackFirstQualifyingProof } from "./proofMilestone.js";
import { qualifiesFoundMoneyProof } from "./qualification.js";
import type { ValueProofPeriod, ValueProofResult } from "./model";

interface ValueProofState {
  ytd: ValueProofResult;
  allTime: ValueProofResult;
  loading: boolean;
}

export function hasUserAttestedUncountedLine(result: ValueProofResult) {
  return result.components.some((component) =>
    (component.uncountedLines || []).some((line) => line.valueStatus === "user_attested")
  );
}

export function hasAwaitingValueProof(result: ValueProofResult) {
  return (result.totalProjectedCents || 0) + (result.totalAttestedCents || 0) > 0 ||
    hasUserAttestedUncountedLine(result);
}

export function settleValueProofLoadFailure(previous: ValueProofState, hasLoaded: boolean) {
  if (hasLoaded) return { ...previous, loading: false };
  return {
    ytd: getEmptyValueProof("ytd"),
    allTime: getEmptyValueProof("all_time"),
    loading: false,
  };
}

const VALUE_PROOF_COMPONENTS: ValueProofResult["components"][number]["component"][] = [
  "realized_rewards",
  "signup_bonus",
  "renewal_savings",
  "move_savings",
  "missed_rewards",
];

function getEmptyValueProof(period: ValueProofPeriod = "ytd", excludedDemo = false): ValueProofResult {
  return {
    period,
    totalFoundCents: 0,
    totalMissedCents: 0,
    totalProjectedCents: 0,
    totalAttestedCents: 0,
    components: VALUE_PROOF_COMPONENTS.map((component) => ({ component, foundCents: 0, missedCents: 0, projectedCents: 0, attestedCents: 0, lines: [] })),
    foundLines: [],
    missedLines: [],
    excludedDemo,
  };
}

export function chooseDisplayResult(ytd: ValueProofResult, allTime: ValueProofResult, minDisplayCents: number) {
  if (ytd.excludedDemo) return ytd;
  if (ytd.totalFoundCents >= minDisplayCents) return ytd;
  if (allTime.totalFoundCents >= minDisplayCents) return allTime;
  if (hasAwaitingValueProof(ytd)) return ytd;
  if (hasAwaitingValueProof(allTime)) return allTime;
  return ytd;
}

export function useValueProof() {
  const { current } = useAudit();
  const { cards, renewals } = usePortfolio();
  const { financialConfig } = useSettings();
  const config = getValueProofConfig();
  const minDisplayCents = Math.max(0, Number(config?.minDisplayCents) || 0);
  const enabled = config?.enabled !== false && getFlag("valueProof", true);
  const demoExcluded = Boolean(current?.isTest || current?.demoScenarioId || isDemoFinancialConfig(financialConfig));
  const [state, setState] = useState<ValueProofState>(() => ({
    ytd: getEmptyValueProof("ytd", demoExcluded),
    allTime: getEmptyValueProof("all_time", demoExcluded),
    loading: true,
  }));
  const [merchantRulesVersion, setMerchantRulesVersion] = useState(0);
  const [cardIncentivesVersion, setCardIncentivesVersion] = useState(0);
  const [rewardsHistoryVersion, setRewardsHistoryVersion] = useState(0);
  const [signupBonusesVersion, setSignupBonusesVersion] = useState(0);
  // Once a result has been produced, later dep changes (e.g. foreground
  // rehydrates swapping array identities) recompute in the background while
  // the previous result stays displayed — flipping back to loading would
  // unmount the dashboard section and make it blink.
  const hasLoadedRef = useRef(false);

  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const refresh = () => setMerchantRulesVersion((version) => version + 1);
    window.addEventListener(MERCHANT_CATEGORY_RULES_UPDATED_EVENT, refresh);
    return () => window.removeEventListener(MERCHANT_CATEGORY_RULES_UPDATED_EVENT, refresh);
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const refresh = () => setSignupBonusesVersion((version) => version + 1);
    window.addEventListener(SIGNUP_BONUSES_UPDATED_EVENT, refresh);
    return () => window.removeEventListener(SIGNUP_BONUSES_UPDATED_EVENT, refresh);
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const refresh = () => setCardIncentivesVersion((version) => version + 1);
    window.addEventListener(CARD_INCENTIVES_UPDATED_EVENT, refresh);
    return () => window.removeEventListener(CARD_INCENTIVES_UPDATED_EVENT, refresh);
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const refresh = () => setRewardsHistoryVersion((version) => version + 1);
    window.addEventListener(REWARDS_HISTORY_UPDATED_EVENT, refresh);
    return () => window.removeEventListener(REWARDS_HISTORY_UPDATED_EVENT, refresh);
  }, []);

  useEffect(() => {
    let cancelled = false;
    if (!enabled) {
      hasLoadedRef.current = true;
      setState({ ytd: getEmptyValueProof("ytd", demoExcluded), allTime: getEmptyValueProof("all_time", demoExcluded), loading: false });
      return () => {
        cancelled = true;
      };
    }
    if (demoExcluded) {
      hasLoadedRef.current = true;
      setState({ ytd: getEmptyValueProof("ytd", true), allTime: getEmptyValueProof("all_time", true), loading: false });
      return () => {
        cancelled = true;
      };
    }

    if (!hasLoadedRef.current) setState((previous) => ({ ...previous, loading: true }));
    Promise.all([
      import("./model.js"),
      import("../rewardOffers.js"),
      import("../storedTransactions.js").then((mod) => mod.getHydratedStoredTransactions()),
      db.get(ACTIVE_OFFERS_KEY),
      db.get(SIGNUP_BONUS_ARCHIVE_KEY),
      db.get(SIGNUP_BONUSES_KEY),
      import("../renewalTombstones.js").then(async (mod) => ({
        keys: await mod.getDeletedRenewalKeys(),
        intents: await mod.getDeletedRenewalIntents(),
      })),
      import("../subscriptionSavingsOutcomes.js").then((mod) => mod.loadExplicitSavingsOutcomeProvider()),
      loadMerchantCategoryRules(),
      loadCardIncentives(),
    ]).then(([model, rewardOffers, storedTransactions, rawOffers, signupBonusArchive, signupBonuses, deletedRenewalTombstones, explicitSavingsOutcomes, merchantCategoryRules, cardIncentives]) => {
      if (cancelled) return;
      const transactions = Array.isArray(storedTransactions?.data) ? storedTransactions.data : [];
      const activeOffers = rewardOffers.hydrateRewardOffersWithTransactions(rewardOffers.normalizeRewardOffers(rawOffers), transactions as never[]);
      const baseInput = {
        cards,
        transactions: transactions as never[],
        customValuations: financialConfig?.customValuations || {},
        activeOffers,
        merchantCategoryRules,
        signupBonusArchive: Array.isArray(signupBonusArchive) ? signupBonusArchive : [],
        signupBonuses: Array.isArray(signupBonuses) ? signupBonuses : [],
        cardIncentives,
        deletedRenewalKeys: deletedRenewalTombstones.keys,
        deletedRenewalIntents: deletedRenewalTombstones.intents,
        trackedRenewals: renewals,
        explicitSavingsOutcomes,
      };
      hasLoadedRef.current = true;
      setState({
        ytd: model.buildValueProof({ ...baseInput, period: "ytd" }),
        allTime: model.buildValueProof({ ...baseInput, period: "all_time" }),
        loading: false,
      });
    }).catch(() => {
      if (cancelled) return;
      const hadLoaded = hasLoadedRef.current;
      hasLoadedRef.current = true;
      setState((previous) => settleValueProofLoadFailure(previous, hadLoaded));
    });

    return () => {
      cancelled = true;
    };
  }, [cardIncentivesVersion, cards, demoExcluded, enabled, financialConfig?.customValuations, merchantRulesVersion, renewals, rewardsHistoryVersion, signupBonusesVersion]);

  const display = useMemo(
    () => chooseDisplayResult(state.ytd, state.allTime, minDisplayCents),
    [minDisplayCents, state.allTime, state.ytd]
  );
  const shouldDisplay = enabled && (
    display.excludedDemo ||
    display.totalFoundCents >= minDisplayCents ||
    hasAwaitingValueProof(display)
  );

  useEffect(() => {
    if (state.loading || display.excludedDemo) return;
    void import("./notificationSnapshot.js").then((mod) => mod.writeValueProofNotificationSnapshot(display));
  }, [display, state.loading]);

  useEffect(() => {
    if (!shouldDisplay || display.excludedDemo || state.loading) return;
    void trackValueProofViewed({ surface: "dashboard", status: display.period });
  }, [display.excludedDemo, display.period, shouldDisplay, state.loading]);

  useEffect(() => {
    if (state.loading) return;
    const qualifies = qualifiesFoundMoneyProof(
      { loading: state.loading, shouldDisplay, minDisplayCents, display },
      getPaywallConfig().proofThresholds
    );
    if (qualifies) void trackFirstQualifyingProof();
  }, [display, minDisplayCents, shouldDisplay, state.loading]);

  const excludeMerchantFromPotential = useCallback(async ({
    merchantName,
    pattern,
    label,
  }: {
    merchantName?: string | null;
    pattern?: string | null;
    label?: string | null;
  }) => {
    const rule = buildMerchantPotentialExclusionRule({ merchantName, pattern, label });
    if (!rule) return false;
    await saveMerchantCategoryRule(rule);
    setMerchantRulesVersion((version) => version + 1);
    return true;
  }, []);

  return {
    config,
    enabled,
    minDisplayCents,
    ytd: state.ytd,
    allTime: state.allTime,
    display,
    shouldDisplay,
    loading: state.loading,
    excludeMerchantFromPotential,
  };
}
