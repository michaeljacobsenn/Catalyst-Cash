import type {
  SignupBonus,
  SignupBonusPayoutEvidence,
  SignupBonusProgress,
} from "./signupBonuses.js";
import { SIGNUP_BONUS_ARCHIVE_KEY } from "./signupBonuses.js";
import {
  normalizeSignupBonusEvidenceDate,
  normalizeSignupBonusSourceUrl,
} from "./signupBonusEvidence.js";
import { normalizeSignupBonusPayoutEvidence } from "./signupBonusPayoutEvidence.js";
import { isSignupBonusRewardValueEvidenceVerified } from "./signupBonusRewardValue.js";
import type { SignupBonusRewardValueSource } from "./signupBonusRewardValue.js";
import { db } from "./utils.js";

export const REWARDS_HISTORY_UPDATED_EVENT = "rewards-history-updated";
export const MAX_SIGNUP_BONUS_HISTORY = 50;

export interface SignupBonusHistoryEntry {
  id: string;
  bonusId: string;
  cardId: string;
  cardName: string;
  rewardAmount: number;
  rewardCurrency: string;
  rewardValue: number;
  rewardValueEvidenceVerified: boolean;
  rewardValueSource: SignupBonusRewardValueSource;
  rewardValueSourceUrl: string | null;
  rewardValueReviewedAt: string | null;
  spendRequired: number;
  totalSpend: number;
  remainingSpend: number;
  progressPct: number;
  status: "target_reached" | "expired";
  startDate?: string | null;
  deadline: string | null;
  archivedAt: string;
  completedAt: string | null;
  expiredAt: string | null;
  payoutEvidence?: SignupBonusPayoutEvidence | null;
  note: string | null;
}

interface RewardsHistoryStorage {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<unknown>;
}

function finiteNumber(value: unknown) {
  const amount = Number(value);
  return Number.isFinite(amount) ? amount : 0;
}

function dateKey(value: unknown) {
  const text = String(value || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  return Number.isFinite(new Date(`${text}T00:00:00.000Z`).getTime()) ? text : null;
}

function timestamp(value: unknown) {
  const parsed = new Date(String(value || ""));
  return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : null;
}

function dateTimestamp(value: unknown) {
  const normalized = dateKey(value);
  return normalized ? `${normalized}T00:00:00.000Z` : null;
}

export function normalizeSignupBonusHistory(value: unknown): SignupBonusHistoryEntry[] {
  if (!Array.isArray(value)) return [];
  const seenBonusIds = new Set<string>();
  return value.flatMap((entry, index) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return [];
    const raw = entry as Record<string, unknown>;
    const rawStatus = String(raw.status || "").toLowerCase();
    const status = rawStatus === "completed" ? "target_reached" : rawStatus;
    const bonusId = String(raw.bonusId || "").trim();
    const archivedAt = timestamp(raw.archivedAt);
    if (!bonusId || seenBonusIds.has(bonusId) || !archivedAt || (status !== "target_reached" && status !== "expired")) return [];
    seenBonusIds.add(bonusId);
    const rewardAmount = Math.max(0, finiteNumber(raw.rewardAmount));
    const spendRequired = Math.max(0, finiteNumber(raw.spendRequired));
    const totalSpend = Math.max(0, finiteNumber(raw.totalSpend));
    const remainingSpend = Math.max(0, finiteNumber(raw.remainingSpend));
    const cardId = String(raw.cardId || "").trim();
    const rewardCurrency = String(raw.rewardCurrency || "CASH").trim().toUpperCase() || "CASH";
    const cashReward = rewardCurrency === "CASH" || rewardCurrency === "USD";
    const rawRewardValueSourceText = String(raw.rewardValueSource || "").trim();
    const rawRewardValueSource = rawRewardValueSourceText as SignupBonusRewardValueSource;
    const rewardValueSourceUrl = normalizeSignupBonusSourceUrl(raw.rewardValueSourceUrl);
    const rewardValueReviewedAt = normalizeSignupBonusEvidenceDate(raw.rewardValueReviewedAt);
    const rawRewardValue = Math.max(0, finiteNumber(raw.rewardValue));
    const customManualEstimate = !cashReward && rawRewardValueSource === "custom" && rawRewardValue > 0;
    const rewardValueEvidenceVerified = isSignupBonusRewardValueEvidenceVerified({
      rewardAmount,
      rewardCurrency,
      rewardValue: rawRewardValue,
      rewardValueEvidenceVerified: raw.rewardValueEvidenceVerified,
      rewardValueSource: rawRewardValueSourceText,
      rewardValueSourceUrl,
      rewardValueReviewedAt,
    }, new Date(archivedAt));
    const rewardValueSource: SignupBonusRewardValueSource = rewardValueEvidenceVerified
      ? cashReward ? "cash" : "catalog"
      : customManualEstimate ? "custom" : "unverified";
    const startDate = dateKey(raw.startDate);
    const payoutEvidence = normalizeSignupBonusPayoutEvidence(raw.payoutEvidence, {
      bonusId,
      cardId,
      rewardCurrency,
      startDate,
    });
    return [{
      id: String(raw.id || `${bonusId}-${status}-${index + 1}`),
      bonusId,
      cardId,
      cardName: String(raw.cardName || "Card bonus").trim() || "Card bonus",
      rewardAmount,
      rewardCurrency,
      rewardValue: rewardValueEvidenceVerified || customManualEstimate ? rawRewardValue : 0,
      rewardValueEvidenceVerified,
      rewardValueSource,
      rewardValueSourceUrl: rewardValueSource === "catalog" ? rewardValueSourceUrl : null,
      rewardValueReviewedAt: rewardValueSource === "catalog" ? rewardValueReviewedAt : null,
      spendRequired,
      totalSpend,
      remainingSpend,
      progressPct: Math.min(100, Math.max(0, finiteNumber(raw.progressPct))),
      status,
      startDate,
      deadline: dateKey(raw.deadline),
      archivedAt,
      completedAt: timestamp(raw.completedAt),
      expiredAt: timestamp(raw.expiredAt),
      ...(payoutEvidence ? { payoutEvidence } : {}),
      note: String(raw.note || "").trim() || null,
    }];
  });
}

export function buildSignupBonusHistoryEntry({
  progress,
  cardName,
  archivedAt = new Date().toISOString(),
}: {
  progress: SignupBonusProgress;
  cardName: string;
  archivedAt?: string;
}): SignupBonusHistoryEntry | null {
  if (progress.status !== "target_reached" && progress.status !== "expired") return null;
  const normalizedArchivedAt = timestamp(archivedAt);
  if (!normalizedArchivedAt) return null;
  const status = progress.status;
  const progressRewardValue = Math.max(0, finiteNumber(progress.rewardValue));
  const rewardCurrency = String(progress.bonus.rewardCurrency || "CASH").trim().toUpperCase() || "CASH";
  const customManualEstimate = rewardCurrency !== "CASH" &&
    rewardCurrency !== "USD" &&
    progress.rewardValueSource === "custom" &&
    progressRewardValue > 0;
  const rewardValueEvidenceVerified = isSignupBonusRewardValueEvidenceVerified({
    rewardAmount: progress.bonus.rewardAmount,
    rewardCurrency,
    rewardValue: progressRewardValue,
    rewardValueEvidenceVerified: progress.rewardValueEvidenceVerified,
    rewardValueSource: progress.rewardValueSource,
    rewardValueSourceUrl: progress.rewardValueSourceUrl,
    rewardValueReviewedAt: progress.rewardValueReviewedAt,
  }, new Date(normalizedArchivedAt));
  const payoutEvidence = normalizeSignupBonusPayoutEvidence(progress.bonus.payoutEvidence, {
    bonusId: progress.bonus.id,
    cardId: progress.bonus.cardId,
    rewardCurrency: progress.bonus.rewardCurrency,
    startDate: progress.bonus.startDate,
    referenceTime: normalizedArchivedAt,
  });
  return {
    id: `${progress.bonus.id}-${status}-${normalizedArchivedAt}`,
    bonusId: progress.bonus.id,
    cardId: progress.bonus.cardId,
    cardName: String(cardName || progress.bonus.cardName || "Card bonus").trim() || "Card bonus",
    rewardAmount: Math.max(0, finiteNumber(progress.bonus.rewardAmount)),
    rewardCurrency,
    rewardValue: rewardValueEvidenceVerified || customManualEstimate ? progressRewardValue : 0,
    rewardValueEvidenceVerified,
    rewardValueSource: rewardValueEvidenceVerified
      ? rewardCurrency === "CASH" || rewardCurrency === "USD" ? "cash" : "catalog"
      : customManualEstimate ? "custom" : "unverified",
    rewardValueSourceUrl: rewardValueEvidenceVerified ? progress.rewardValueSourceUrl : null,
    rewardValueReviewedAt: rewardValueEvidenceVerified ? progress.rewardValueReviewedAt : null,
    spendRequired: Math.max(0, finiteNumber(progress.bonus.spendRequired)),
    totalSpend: Math.max(0, finiteNumber(progress.totalSpend)),
    remainingSpend: Math.max(0, finiteNumber(progress.remainingSpend)),
    progressPct: Math.min(100, Math.max(0, finiteNumber(progress.progressPct))),
    status,
    startDate: dateKey(progress.bonus.startDate),
    deadline: dateKey(progress.bonus.endDate),
    archivedAt: normalizedArchivedAt,
    // Reaching the spend target and archiving the tracker are different
    // events. Until transaction aggregation exposes the exact crossing date,
    // leave completion unknown rather than manufacturing it from archivedAt.
    completedAt: null,
    expiredAt: status === "expired" ? dateTimestamp(progress.bonus.endDate) : null,
    ...(payoutEvidence ? { payoutEvidence } : {}),
    note: String(progress.bonus.notes || "").trim() || null,
  };
}

export function restoreExpiredSignupBonus(entry: SignupBonusHistoryEntry): SignupBonus | null {
  if (entry.status !== "expired" || !entry.cardId || !entry.bonusId || entry.spendRequired <= 0) return null;
  return {
    id: entry.bonusId,
    cardId: entry.cardId,
    cardName: entry.cardName,
    rewardAmount: entry.rewardAmount,
    rewardCurrency: entry.rewardCurrency,
    spendRequired: entry.spendRequired,
    startDate: entry.startDate || null,
    endDate: null,
    manualSpent: Math.min(entry.totalSpend, entry.spendRequired),
    notes: entry.note,
  };
}

export async function loadSignupBonusHistory(
  storage: RewardsHistoryStorage = db
): Promise<SignupBonusHistoryEntry[]> {
  return normalizeSignupBonusHistory(await storage.get(SIGNUP_BONUS_ARCHIVE_KEY));
}

export async function saveSignupBonusHistory(
  entries: unknown,
  storage: RewardsHistoryStorage = db
): Promise<SignupBonusHistoryEntry[]> {
  const normalized = normalizeSignupBonusHistory(entries).slice(0, MAX_SIGNUP_BONUS_HISTORY);
  const saved = await storage.set(SIGNUP_BONUS_ARCHIVE_KEY, normalized);
  if (saved !== true) throw new Error("signup_bonus_history_write_failed");
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(REWARDS_HISTORY_UPDATED_EVENT, { detail: normalized }));
  }
  return normalized;
}
