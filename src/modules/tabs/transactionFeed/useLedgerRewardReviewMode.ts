import { useCallback, useEffect, useMemo, useState } from "react";

import type { Card as PortfolioCard, CustomValuations } from "../../../types/index.js";
import { haptic } from "../../haptics.js";
import type { RewardOffer } from "../../rewardOffers.js";
import { analyzeTransactionRewards, buildRewardReviewTransactions } from "./derived";
import type { MerchantCategoryRule } from "./merchantCategoryRules";
import { buildLedgerReviewModeState, normalizeLedgerReviewFilter, type LedgerReviewFilter } from "./model";
import type { TransactionRecord } from "./types";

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
  onExit?: () => void;
}) {
  const [activeLedgerFilter, setActiveLedgerFilter] = useState<LedgerReviewFilter | null>(() => normalizeLedgerReviewFilter(ledgerFilter));

  useEffect(() => {
    const normalizedFilter = normalizeLedgerReviewFilter(ledgerFilter);
    if (normalizedFilter) setActiveLedgerFilter(normalizedFilter);
  }, [ledgerFilter]);

  const reviewRewardAnalysis = useMemo(
    () => analyzeTransactionRewards(categorizedTransactions, cards, customValuations, activeOffers, {
      lookbackDays: 90,
      ...(merchantCategoryRules ? { merchantCategoryRules } : {}),
      cardIncentives,
    }),
    [categorizedTransactions, cards, customValuations, activeOffers, merchantCategoryRules, cardIncentives]
  );
  const reviewTransactions = useMemo(
    () => buildRewardReviewTransactions(reviewRewardAnalysis.transactions),
    [reviewRewardAnalysis.transactions]
  );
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
