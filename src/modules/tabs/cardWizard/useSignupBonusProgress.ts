import { useCallback, useEffect, useRef, useState } from "react";

import type { Card as PortfolioCard, CustomValuations } from "../../../types/index.js";
import { isHomeRewardSourceFresh } from "../../homeRewardOpportunityEvidence.js";
import {
  SIGNUP_BONUS_PROGRESS_CACHE_KEY,
  normalizeSignupBonusProgressCache,
} from "../../signupBonuses.js";
import type {
  SignupBonus,
  SignupBonusProgress,
  SignupBonusProgressCache,
} from "../../signupBonuses.js";
import { REWARDS_RUNTIME_UPDATED_EVENT } from "../../rewardsRuntime.js";
import { reconcileSignupBonusProgressCache } from "../../signupBonusProgressCache.js";
import { resolveSignupBonusTransactionScopeCompleteness } from "../../signupBonusTransactionScope.js";
import { STORED_TRANSACTIONS_UPDATED_EVENT } from "../../storedTransactions.js";
import { db } from "../../utils.js";
import { estimateRewardCapUsage } from "../transactionFeed/helpers.js";
import type { StatementCycleSpendMap } from "../transactionFeed/helpers.js";
import {
  getRewardTransactionsForMode,
  isDemoRewardsFinancialConfig,
} from "./demoRewards.js";
import type { RewardTransactionSource } from "./demoRewards.js";

export type SignupBonusTransactionScopeResolver = (
  card: PortfolioCard | null,
  bonus: SignupBonus
) => boolean | null;

const EMPTY_REWARD_TRANSACTION_SOURCE: RewardTransactionSource = {
  source: "stored",
  data: [],
  fetchedAt: "",
  stale: true,
  transactionSnapshot: null,
  scopeCompleteOverride: false,
};

const PROGRESS_CACHE_RETRY_BASE_MS = 1_000;
const PROGRESS_CACHE_RETRY_MAX_MS = 30_000;

export function isSignupBonusTransactionSourceFresh(
  source: Pick<RewardTransactionSource, "source" | "stale" | "fetchedAt">,
  wallClockTime: Date = new Date()
) {
  return source.source === "demo" || isHomeRewardSourceFresh({
    sourceStale: source.stale,
    sourceFetchedAt: source.fetchedAt,
    referenceTime: wallClockTime,
  });
}

function progressCacheRetryDelay(attempt: number) {
  return Math.min(
    PROGRESS_CACHE_RETRY_BASE_MS * (2 ** Math.min(Math.max(0, attempt), 5)),
    PROGRESS_CACHE_RETRY_MAX_MS
  );
}

async function persistSignupBonusProgressCache(cache: SignupBonusProgressCache) {
  try {
    return (await db.set(SIGNUP_BONUS_PROGRESS_CACHE_KEY, cache)) === true;
  } catch {
    return false;
  }
}

export function useSignupBonusProgress({
  activeCreditCards,
  customValuations,
  financialConfig,
  proEnabled,
  referenceDate,
  signupBonuses,
}: {
  activeCreditCards: PortfolioCard[];
  customValuations: CustomValuations;
  financialConfig: unknown;
  proEnabled: boolean;
  referenceDate: Date;
  signupBonuses: SignupBonus[];
}) {
  const [progress, setProgress] = useState<SignupBonusProgress[]>([]);
  const [progressCache, setProgressCache] = useState(() => normalizeSignupBonusProgressCache(null));
  const [transactionSource, setTransactionSource] = useState<RewardTransactionSource>(
    EMPTY_REWARD_TRANSACTION_SOURCE
  );
  const [statementCycleSpend, setStatementCycleSpend] = useState<StatementCycleSpendMap | null>(null);
  const [pendingProgressCacheWrite, setPendingProgressCacheWrite] =
    useState<SignupBonusProgressCache | null>(null);
  const [progressCacheWriteAttempt, setProgressCacheWriteAttempt] = useState(0);
  const progressCacheWriteChain = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    let cancelled = false;
    db.get(SIGNUP_BONUS_PROGRESS_CACHE_KEY)
      .then((value) => {
        if (!cancelled) setProgressCache(normalizeSignupBonusProgressCache(value));
      })
      .catch(() => {
        if (!cancelled) setProgressCache(normalizeSignupBonusProgressCache(null));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const isDemoRewardsMode = isDemoRewardsFinancialConfig(financialConfig);
    const syncRewardTransactions = () => {
      void getRewardTransactionsForMode({ financialConfig, referenceDate })
        .then((stored) => {
          if (cancelled) return;
          setTransactionSource(stored);
          setStatementCycleSpend(estimateRewardCapUsage(
            activeCreditCards,
            stored.data as Parameters<typeof estimateRewardCapUsage>[1],
            referenceDate
          ));
        })
        .catch(() => {
          if (cancelled) return;
          setTransactionSource(EMPTY_REWARD_TRANSACTION_SOURCE);
          setStatementCycleSpend(null);
        });
    };
    const startupTimer = typeof window !== "undefined"
      ? window.setTimeout(syncRewardTransactions, 250)
      : null;
    if (startupTimer == null) syncRewardTransactions();
    if (typeof window !== "undefined") {
      window.addEventListener(REWARDS_RUNTIME_UPDATED_EVENT, syncRewardTransactions);
      if (!isDemoRewardsMode) {
        window.addEventListener(STORED_TRANSACTIONS_UPDATED_EVENT, syncRewardTransactions);
      }
    }
    return () => {
      cancelled = true;
      if (startupTimer != null) window.clearTimeout(startupTimer);
      if (typeof window !== "undefined") {
        window.removeEventListener(REWARDS_RUNTIME_UPDATED_EVENT, syncRewardTransactions);
        if (!isDemoRewardsMode) {
          window.removeEventListener(STORED_TRANSACTIONS_UPDATED_EVENT, syncRewardTransactions);
        }
      }
    };
  }, [activeCreditCards, financialConfig, referenceDate]);

  const getTransactionScopeCompleteness = useCallback<SignupBonusTransactionScopeResolver>(
    (card) => resolveSignupBonusTransactionScopeCompleteness({
      card,
      transactions: transactionSource.data,
      snapshot: transactionSource.transactionSnapshot,
      sourceFresh: isSignupBonusTransactionSourceFresh(transactionSource),
      sourceScopeOverride: transactionSource.scopeCompleteOverride,
    }),
    [transactionSource]
  );

  useEffect(() => {
    let cancelled = false;
    if (!proEnabled || signupBonuses.length === 0) {
      setProgress([]);
      return undefined;
    }
    void import("../../signupBonuses.js")
      .then(({ buildSignupBonusProgressList }) => buildSignupBonusProgressList({
        bonuses: signupBonuses,
        cards: activeCreditCards,
        transactions: transactionSource.data as never[],
        customValuations,
        progressCache,
        referenceDate,
        getTransactionScopeCompleteness,
      }))
      .then((nextProgress) => {
        if (!cancelled) setProgress(nextProgress);
      })
      .catch(() => {
        if (!cancelled) setProgress([]);
      });
    return () => {
      cancelled = true;
    };
  }, [
    activeCreditCards,
    customValuations,
    getTransactionScopeCompleteness,
    proEnabled,
    progressCache,
    referenceDate,
    signupBonuses,
    transactionSource.data,
  ]);

  useEffect(() => {
    if (!proEnabled || progress.length === 0) return;
    const next = reconcileSignupBonusProgressCache({
      current: progressCache,
      progressList: progress,
      getTransactionScopeCompleteness,
    });
    if (next === progressCache) return;
    setProgressCache(next);
    setProgressCacheWriteAttempt(0);
    setPendingProgressCacheWrite(next);
  }, [getTransactionScopeCompleteness, proEnabled, progress, progressCache]);

  useEffect(() => {
    if (!pendingProgressCacheWrite) return undefined;
    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    const pendingWrite = pendingProgressCacheWrite;
    const write = progressCacheWriteChain.current.then(() =>
      persistSignupBonusProgressCache(pendingWrite)
    );
    progressCacheWriteChain.current = write.then(() => undefined, () => undefined);
    void write.then((saved) => {
      if (cancelled) return;
      if (saved) {
        setPendingProgressCacheWrite((current) => current === pendingWrite ? null : current);
        setProgressCacheWriteAttempt(0);
        return;
      }
      retryTimer = setTimeout(() => {
        setProgressCacheWriteAttempt((attempt) => attempt + 1);
      }, progressCacheRetryDelay(progressCacheWriteAttempt));
    });
    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [pendingProgressCacheWrite, progressCacheWriteAttempt]);

  return {
    getTransactionScopeCompleteness,
    progressCache,
    rewardTransactions: transactionSource.data,
    signupBonusProgress: progress,
    statementCycleSpend,
  };
}
