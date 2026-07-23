import { useCallback, useEffect, useMemo, useState } from "react";

import type { Card as PortfolioCard, CustomValuations } from "../../../types/index.js";
import { haptic } from "../../haptics.js";
import { isConfirmedRewardReviewUsedCardMatch } from "../../rewardReviewEligibility.js";
import type { RewardOffer } from "../../rewardOffers.js";
import { analyzeTransactionRewards, buildRewardReviewTransactions } from "./derived";
import type { MerchantCategoryRule } from "./merchantCategoryRules";
import {
  buildLedgerReviewModeState,
  normalizeLedgerReviewFilter,
  normalizeLedgerReviewMerchantKey,
  type LedgerReviewFilter,
} from "./model";
import type { TransactionRecord } from "./types";

export function filterLedgerRewardReviewTransactions(
  transactions: TransactionRecord[],
  filter: LedgerReviewFilter | null
) {
  if (!filter) return transactions;
  const merchantKeys = new Set(filter.merchantKeys);
  const transactionIds = new Set(filter.transactionIds);
  return transactions.filter((transaction) => {
    if (
      filter.confirmedOnly
      && !isConfirmedRewardReviewUsedCardMatch(transaction.rewardComparison)
    ) {
      return false;
    }
    if (filter.homeEvidenceOnly && transaction.rewardComparison?.homeEvidenceQualified !== true) {
      return false;
    }
    if (transactionIds.size > 0) return transactionIds.has(String(transaction.id || "").trim());
    if (merchantKeys.size === 0) return filter.merchantScope === "all";
    const merchantKey = normalizeLedgerReviewMerchantKey(
      transaction.merchantName || transaction.description || transaction.name || ""
    );
    return Boolean(merchantKey && merchantKeys.has(merchantKey));
  });
}

export function useLedgerRewardReviewMode({
  ledgerFilter,
  categorizedTransactions,
  cards,
  customValuations,
  activeOffers,
  merchantCategoryRules,
  cardIncentives,
  proEnabled,
  isDemoLedger,
  scopeActive = true,
  onExit,
}: {
  ledgerFilter?: unknown;
  categorizedTransactions: TransactionRecord[];
  cards: PortfolioCard[];
  customValuations?: CustomValuations;
  activeOffers: RewardOffer[];
  merchantCategoryRules?: MerchantCategoryRule[];
  cardIncentives?: unknown;
  proEnabled: boolean;
  isDemoLedger: boolean;
  scopeActive?: boolean;
  onExit?: () => void;
}) {
  const [activeLedgerFilter, setActiveLedgerFilter] = useState<LedgerReviewFilter | null>(() =>
    scopeActive ? normalizeLedgerReviewFilter(ledgerFilter) : null
  );

  useEffect(() => {
    if (!scopeActive) {
      setActiveLedgerFilter(null);
      return;
    }
    // A non-null navigation request owns the Ledger mode. Clear this mode
    // when another typed destination (for example an expense link) arrives,
    // but ignore the later nav-state cleanup after the request is consumed.
    if (ledgerFilter === null || ledgerFilter === undefined) return;
    setActiveLedgerFilter(normalizeLedgerReviewFilter(ledgerFilter));
  }, [ledgerFilter, scopeActive]);

  const reviewTransactions = useMemo(() => {
    if (!activeLedgerFilter || (!proEnabled && !isDemoLedger)) return [];
    const reviewRewardAnalysis = analyzeTransactionRewards(
      categorizedTransactions,
      cards,
      customValuations,
      activeOffers,
      {
        lookbackDays: 90,
        ...(merchantCategoryRules ? { merchantCategoryRules } : {}),
        cardIncentives,
      }
    );
    return filterLedgerRewardReviewTransactions(
      buildRewardReviewTransactions(reviewRewardAnalysis.transactions),
      activeLedgerFilter
    );
  }, [
    activeLedgerFilter,
    activeOffers,
    cardIncentives,
    cards,
    categorizedTransactions,
    customValuations,
    isDemoLedger,
    merchantCategoryRules,
    proEnabled,
  ]);
  const ledgerReviewMode = useMemo(
    () => buildLedgerReviewModeState({
      filter: activeLedgerFilter,
      proEnabled,
      isDemoLedger,
      reviewCount: reviewTransactions.length,
    }),
    [activeLedgerFilter, isDemoLedger, proEnabled, reviewTransactions.length]
  );
  const exitReviewMode = useCallback(() => {
    haptic.light();
    setActiveLedgerFilter(null);
    onExit?.();
  }, [onExit]);

  return {
    reviewTransactions,
    ledgerReviewMode,
    reviewModeActive: ledgerReviewMode.active,
    reviewModeGated: ledgerReviewMode.gated,
    exitReviewMode,
  };
}
