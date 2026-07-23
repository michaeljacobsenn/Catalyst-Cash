import { useState } from "react";

import type { Card as PortfolioCard, CustomValuations } from "../../types/index.js";
import { haptic } from "../haptics.js";
import { buildSignupBonusPayoutEvidence } from "../signupBonusPayoutEvidence.js";
import { getSignupBonusRewardValueEvidence } from "../signupBonusRewardValue.js";
import {
  buildSignupBonusHistoryEntry,
  restoreExpiredSignupBonus,
  type SignupBonusHistoryEntry,
} from "../rewardsHistory.js";
import type { SignupBonus, SignupBonusProgress } from "../signupBonuses.js";
import { useToast } from "../Toast.js";
import type { SignupBonusPayoutFormValue } from "./SignupBonusPayoutSheet.js";
import { cardLabel, type HistoryItem } from "./rewardsHistoryModel.js";

interface UseRewardsHistoryBonusActionsInput {
  activeCreditCards: PortfolioCard[];
  signupBonuses: SignupBonus[];
  signupBonusHistory: SignupBonusHistoryEntry[];
  customValuations?: CustomValuations | undefined;
  onSignupBonusesChange: (bonuses: SignupBonus[]) => boolean | Promise<boolean>;
  persistHistory: (entries: SignupBonusHistoryEntry[]) => Promise<SignupBonusHistoryEntry[]>;
}

export function useRewardsHistoryBonusActions({
  activeCreditCards,
  signupBonuses,
  signupBonusHistory,
  customValuations,
  onSignupBonusesChange,
  persistHistory,
}: UseRewardsHistoryBonusActionsInput) {
  const toast = useToast();
  const [archivedPayoutEntryId, setArchivedPayoutEntryId] = useState<string | null>(null);
  const archivedPayoutEntry = signupBonusHistory.find((entry) => entry.id === archivedPayoutEntryId) || null;
  const archivedPayoutBonus: SignupBonus | null = archivedPayoutEntry
    ? {
        id: archivedPayoutEntry.bonusId,
        cardId: archivedPayoutEntry.cardId,
        cardName: archivedPayoutEntry.cardName,
        rewardAmount: archivedPayoutEntry.rewardAmount,
        rewardCurrency: archivedPayoutEntry.rewardCurrency,
        spendRequired: archivedPayoutEntry.spendRequired,
        startDate: archivedPayoutEntry.startDate || null,
        endDate: archivedPayoutEntry.deadline,
        payoutEvidence: archivedPayoutEntry.payoutEvidence || null,
      }
    : null;

  const archiveTrackedBonus = async (progress: SignupBonusProgress) => {
    const name = cardLabel(activeCreditCards, progress.bonus.cardId, progress.bonus.cardName || "Card bonus");
    const entry = buildSignupBonusHistoryEntry({ progress, cardName: name });
    if (!entry) return;
    const previousHistory = signupBonusHistory;
    try {
      await persistHistory([entry, ...previousHistory.filter((candidate) => candidate.bonusId !== entry.bonusId)]);
    } catch {
      toast.warning("History could not be saved. The active tracker remains.");
      return;
    }

    let activeSaved = false;
    try {
      activeSaved = await onSignupBonusesChange(signupBonuses.filter((bonus) => bonus.id !== progress.bonus.id));
    } catch {
      activeSaved = false;
    }
    if (!activeSaved) {
      let historyRolledBack = false;
      try {
        await persistHistory(previousHistory);
        historyRolledBack = true;
      } catch {
        historyRolledBack = false;
      }
      toast.warning(historyRolledBack
        ? "The active tracker could not be removed, so its History copy was rolled back."
        : "The active tracker remains, and its History copy may also remain. Review both before trying again.");
      return;
    }

    haptic.success();
    toast.success(
      progress.bonus.payoutEvidence
        ? "User-confirmed payout archived; it remains outside verified totals"
        : progress.status === "target_reached"
          ? "Target progress archived and the Home payout reminder stopped; confirm any later payout in Rewards History"
          : "Bonus saved to History"
    );
  };

  const restoreTrackedBonus = async (progress: SignupBonusProgress) => {
    const saved = await onSignupBonusesChange(signupBonuses.map((bonus) =>
      bonus.id === progress.bonus.id ? { ...bonus, endDate: null } : bonus
    ));
    if (!saved) {
      toast.warning("That bonus could not be restored. Its tracker was left unchanged.");
      return;
    }
    haptic.selection();
    toast.success("Bonus restored without a deadline");
  };

  const restoreArchivedBonus = async (entry: SignupBonusHistoryEntry) => {
    const restored = restoreExpiredSignupBonus(entry);
    if (!restored) return;
    const nextBonuses = [restored, ...signupBonuses.filter((bonus) => bonus.id !== restored.id)];
    let activeSaved = false;
    try {
      activeSaved = await onSignupBonusesChange(nextBonuses);
    } catch {
      activeSaved = false;
    }
    if (!activeSaved) {
      toast.warning("That bonus could not be restored. Its History record was left unchanged.");
      return;
    }
    try {
      await persistHistory(signupBonusHistory.filter((candidate) => candidate.id !== entry.id));
      haptic.selection();
      toast.success("Expired bonus restored without a deadline");
    } catch {
      let activeRolledBack = false;
      try {
        activeRolledBack = await onSignupBonusesChange(signupBonuses);
      } catch {
        activeRolledBack = false;
      }
      toast.warning(activeRolledBack
        ? "History could not be updated, so the active restore was rolled back."
        : "The History record remains, and the restored tracker may also remain. Review both before trying again.");
    }
  };

  const deleteBonus = async (item: Extract<HistoryItem, { category: "bonuses" }>) => {
    const label = item.source === "tracked-bonus" ? item.progress.bonus.cardName || "bonus" : item.entry.cardName;
    const payoutEvidence = item.source === "tracked-bonus"
      ? item.progress.bonus.payoutEvidence
      : item.entry.payoutEvidence;
    const payoutWarning = payoutEvidence
      ? " This also removes its user-confirmed Value Proof record."
      : "";
    if (!window.confirm(`Permanently delete ${label}?${payoutWarning} This cannot be undone.`)) return;
    try {
      if (item.source === "tracked-bonus") {
        const saved = await onSignupBonusesChange(signupBonuses.filter((bonus) => bonus.id !== item.progress.bonus.id));
        if (!saved) throw new Error("active_bonus_delete_failed");
      } else {
        await persistHistory(signupBonusHistory.filter((entry) => entry.id !== item.entry.id));
      }
      haptic.warning();
    } catch {
      toast.warning("That bonus could not be deleted. Review its tracker and History record before trying again.");
    }
  };

  const saveArchivedPayoutConfirmation = async (value: SignupBonusPayoutFormValue) => {
    if (!archivedPayoutEntry || !archivedPayoutBonus) return false;
    const now = new Date();
    const confirmedAt = now.toISOString();
    const postedRewardAmount = Number(value.postedRewardAmount);
    const valuationEvidence = getSignupBonusRewardValueEvidence(
      { ...archivedPayoutBonus, rewardAmount: postedRewardAmount },
      customValuations || {},
      now
    );
    const valuation = valuationEvidence.verified && valuationEvidence.source !== "unverified"
      ? {
          valueUsd: valuationEvidence.value,
          centsPerPoint: valuationEvidence.centsPerPoint,
          source: valuationEvidence.source,
          sourceUrl: valuationEvidence.sourceUrl,
          reviewedAt: valuationEvidence.reviewedAt,
          valuedAt: confirmedAt,
        }
      : null;
    const payoutEvidence = buildSignupBonusPayoutEvidence({
      bonusId: archivedPayoutBonus.id,
      cardId: archivedPayoutBonus.cardId,
      rewardCurrency: archivedPayoutBonus.rewardCurrency,
      startDate: archivedPayoutBonus.startDate,
      postedRewardAmount,
      postedAt: value.postedAt,
      confirmedAt,
      referenceTime: confirmedAt,
      valuation,
    });
    if (!payoutEvidence) {
      toast.warning("Review the exact issuer-posted amount and date before saving this payout.");
      return false;
    }
    try {
      const savedHistory = await persistHistory(signupBonusHistory.map((entry) =>
        entry.id === archivedPayoutEntry.id ? { ...entry, payoutEvidence } : entry
      ));
      const retainedPayout = savedHistory.find((entry) => entry.id === archivedPayoutEntry.id)?.payoutEvidence;
      if (retainedPayout?.fingerprint !== payoutEvidence.fingerprint) {
        throw new Error("archived_payout_evidence_not_retained");
      }
      setArchivedPayoutEntryId(null);
      haptic.success();
      toast.success("Archived payout saved as user confirmed; it remains outside verified totals");
      return true;
    } catch {
      toast.warning("The payout could not be verified as saved. Review the History record before trying again.");
      return false;
    }
  };

  const removeArchivedPayoutConfirmation = async () => {
    if (!archivedPayoutEntry?.payoutEvidence) return false;
    if (!window.confirm("Remove this archived payout confirmation? The record will return to Target Reached.")) return false;
    try {
      const savedHistory = await persistHistory(signupBonusHistory.map((entry) => {
        if (entry.id !== archivedPayoutEntry.id) return entry;
        const { payoutEvidence: _removed, ...withoutPayout } = entry;
        return withoutPayout;
      }));
      if (savedHistory.find((entry) => entry.id === archivedPayoutEntry.id)?.payoutEvidence) {
        throw new Error("archived_payout_evidence_still_present");
      }
      setArchivedPayoutEntryId(null);
      haptic.warning();
      toast.success("Archived payout confirmation removed");
      return true;
    } catch {
      toast.warning("The payout removal could not be verified. Review the History record before trying again.");
      return false;
    }
  };

  return {
    archivedPayoutBonus,
    archivedPayoutEntry,
    archiveTrackedBonus,
    closeArchivedPayout: () => setArchivedPayoutEntryId(null),
    deleteBonus,
    openArchivedPayout: (entryId: string) => setArchivedPayoutEntryId(entryId),
    removeArchivedPayoutConfirmation,
    restoreArchivedBonus,
    restoreTrackedBonus,
    saveArchivedPayoutConfirmation,
  };
}
