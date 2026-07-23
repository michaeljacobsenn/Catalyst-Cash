import type { Card as PortfolioCard } from "../types/index.js";

import { buildSignupBonusProgressCacheEntry } from "./signupBonuses.js";
import type {
  SignupBonus,
  SignupBonusProgress,
  SignupBonusProgressCache,
  SignupBonusProgressCacheEntry,
} from "./signupBonuses.js";

function entriesMatch(
  left: SignupBonusProgressCacheEntry,
  right: SignupBonusProgressCacheEntry
) {
  return (
    left.bonusId === right.bonusId &&
    left.cardId === right.cardId &&
    left.cardFingerprint === right.cardFingerprint &&
    (left.termsFingerprint || null) === (right.termsFingerprint || null) &&
    left.rewardAmount === right.rewardAmount &&
    left.rewardCurrency === right.rewardCurrency &&
    left.spendRequired === right.spendRequired &&
    left.trackedSpend === right.trackedSpend &&
    left.effectiveStartDate === right.effectiveStartDate &&
    left.matchedTransactionCount === right.matchedTransactionCount
  );
}

export function reconcileSignupBonusProgressCache({
  current,
  progressList,
  getTransactionScopeCompleteness,
}: {
  current: SignupBonusProgressCache;
  progressList: SignupBonusProgress[];
  getTransactionScopeCompleteness: (
    card: PortfolioCard | null,
    bonus: SignupBonus
  ) => boolean | null;
}) {
  const next = { ...current };
  let changed = false;
  for (const progress of progressList) {
    if (
      getTransactionScopeCompleteness(progress.card, progress.bonus) !== true ||
      progress.dataStatus !== "live"
    ) {
      continue;
    }
    const bonusId = String(progress.bonus.id || "").trim();
    if (!bonusId) continue;
    const entry = buildSignupBonusProgressCacheEntry(progress);
    if (!entry) {
      if (next[bonusId]) {
        delete next[bonusId];
        changed = true;
      }
      continue;
    }
    const previous = next[bonusId];
    if (!previous || !entriesMatch(previous, entry)) {
      next[bonusId] = entry;
      changed = true;
    }
  }
  return changed ? next : current;
}
