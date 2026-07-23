import type { Card as PortfolioCard } from "../../types/index.js";
import type { TrackedCardIncentive } from "../cardIncentives.js";
import { getShortCardLabel } from "../cards.js";
import { T } from "../constants.js";
import { formatIsoDateMmDdYyyy } from "../dateDisplay.js";
import { PRIVATE_CURRENCY_MASK, PRIVATE_NUMBER_MASK } from "../privacyDisplay.js";
import {
  isRewardOfferExpired,
  isRewardOfferUtilized,
  type RewardOffer,
} from "../rewardOffers.js";
import type { SignupBonusHistoryEntry } from "../rewardsHistory.js";
import type { SignupBonusProgress } from "../signupBonuses.js";

export type HistoryCategory = "bonuses" | "offers" | "incentives";
export type HistoryStatus = "target_reached" | "expired" | "used" | "received" | "cancelled" | "missed" | "archived";

export type HistoryItem =
  | { id: string; category: "bonuses"; status: "target_reached" | "expired" | "received"; sortDate: string; source: "tracked-bonus"; progress: SignupBonusProgress }
  | { id: string; category: "bonuses"; status: "target_reached" | "expired" | "received"; sortDate: string; source: "archived-bonus"; entry: SignupBonusHistoryEntry }
  | { id: string; category: "offers"; status: "expired" | "used"; sortDate: string; source: "offer"; offer: RewardOffer }
  | { id: string; category: "incentives"; status: HistoryStatus; sortDate: string; source: "incentive"; incentive: TrackedCardIncentive };

const TERMINAL_INCENTIVE_STATUSES = new Set<TrackedCardIncentive["status"]>(["received", "missed", "cancelled"]);

export function formatMoney(value: unknown, privacyMode: boolean) {
  if (privacyMode) return PRIVATE_CURRENCY_MASK;
  const amount = Number(value) || 0;
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: amount % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(amount);
}

export function formatRewardAmount(amount: number, currency: string, privacyMode: boolean) {
  if (["CASH", "USD"].includes(String(currency).toUpperCase())) return formatMoney(amount, privacyMode);
  return privacyMode ? `${PRIVATE_NUMBER_MASK} pts` : `${Math.round(amount).toLocaleString("en-US")} pts`;
}

export function formatDate(value: string | null | undefined) {
  if (!value) return "Date not recorded";
  const dateKey = String(value).slice(0, 10);
  return formatIsoDateMmDdYyyy(dateKey, dateKey);
}

export function offerLabel(offer: RewardOffer) {
  return String(offer.merchantName || offer.category || "Activated offer");
}

export function cardLabel(cards: PortfolioCard[], cardId: string, fallback: string) {
  const card = cards.find((candidate) => String(candidate.id) === String(cardId));
  return card ? card.nickname || getShortCardLabel(cards, card) || card.name || fallback : fallback;
}

export function historyStatusLabel(status: HistoryStatus) {
  switch (status) {
    case "target_reached": return "Target Reached";
    case "expired": return "Expired";
    case "used": return "Used";
    case "received": return "Received";
    case "cancelled": return "Cancelled";
    case "missed": return "Missed";
    case "archived": return "Archived";
  }
}

export function historyStatusTone(status: HistoryStatus) {
  if (status === "target_reached" || status === "received" || status === "used") return T.status.green;
  if (status === "expired" || status === "missed" || status === "cancelled") return T.status.red;
  return T.text.secondary;
}

export function historyItemDate(item: HistoryItem) {
  if (item.source === "tracked-bonus") return item.progress.bonus.payoutEvidence?.postedAt || item.progress.bonus.endDate || "";
  if (item.source === "archived-bonus") return item.entry.payoutEvidence?.postedAt || item.entry.completedAt || item.entry.expiredAt || item.entry.archivedAt;
  if (item.source === "offer") return item.offer.usedAt || item.offer.expiresAt || "";
  return item.incentive.confirmedPayout?.postedAt || item.incentive.archivedAt || item.incentive.updatedAt;
}

export function buildHistoryItems({
  signupBonusProgress,
  signupBonusHistory,
  activeOffers,
  cardIncentives,
  referenceDate,
}: {
  signupBonusProgress: SignupBonusProgress[];
  signupBonusHistory: SignupBonusHistoryEntry[];
  activeOffers: RewardOffer[];
  cardIncentives: TrackedCardIncentive[];
  referenceDate: Date;
}): HistoryItem[] {
  const archivedBonusIds = new Set(signupBonusHistory.map((entry) => entry.bonusId));
  const items: HistoryItem[] = [];
  for (const progress of signupBonusProgress) {
    if (archivedBonusIds.has(progress.bonus.id) || (progress.status !== "target_reached" && progress.status !== "expired")) continue;
    items.push({
      id: `tracked-bonus:${progress.bonus.id}`,
      category: "bonuses",
      status: progress.bonus.payoutEvidence ? "received" : progress.status,
      sortDate: progress.bonus.payoutEvidence?.postedAt || progress.bonus.endDate || "",
      source: "tracked-bonus",
      progress,
    });
  }
  for (const entry of signupBonusHistory) {
    items.push({
      id: `archived-bonus:${entry.id}`,
      category: "bonuses",
      status: entry.payoutEvidence ? "received" : entry.status,
      sortDate: entry.payoutEvidence?.postedAt || entry.completedAt || entry.expiredAt || entry.archivedAt,
      source: "archived-bonus",
      entry,
    });
  }
  for (const offer of activeOffers) {
    const expired = isRewardOfferExpired(offer, referenceDate);
    const used = isRewardOfferUtilized(offer, referenceDate);
    if (!expired && !used) continue;
    items.push({
      id: `offer:${offer.id}`,
      category: "offers",
      status: expired ? "expired" : "used",
      sortDate: offer.usedAt || offer.expiresAt || "",
      source: "offer",
      offer,
    });
  }
  for (const incentive of cardIncentives) {
    if (!incentive.archivedAt && !TERMINAL_INCENTIVE_STATUSES.has(incentive.status)) continue;
    const status: HistoryStatus = TERMINAL_INCENTIVE_STATUSES.has(incentive.status)
      ? incentive.status as Extract<HistoryStatus, "received" | "missed" | "cancelled">
      : "archived";
    items.push({
      id: `incentive:${incentive.id}`,
      category: "incentives",
      status,
      sortDate: incentive.confirmedPayout?.postedAt || incentive.archivedAt || incentive.updatedAt,
      source: "incentive",
      incentive,
    });
  }
  return items.sort((left, right) => right.sortDate.localeCompare(left.sortDate) || left.id.localeCompare(right.id));
}
