import type { SignupBonus, SignupBonusProgress } from "./signupBonuses.js";
import { SIGNUP_BONUS_ARCHIVE_KEY } from "./signupBonuses.js";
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
  spendRequired: number;
  totalSpend: number;
  remainingSpend: number;
  progressPct: number;
  status: "completed" | "expired";
  deadline: string | null;
  archivedAt: string;
  completedAt: string | null;
  expiredAt: string | null;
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

export function normalizeSignupBonusHistory(value: unknown): SignupBonusHistoryEntry[] {
  if (!Array.isArray(value)) return [];
  const seenBonusIds = new Set<string>();
  return value.flatMap((entry, index) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return [];
    const raw = entry as Record<string, unknown>;
    const status = String(raw.status || "").toLowerCase();
    const bonusId = String(raw.bonusId || "").trim();
    const archivedAt = timestamp(raw.archivedAt);
    if (!bonusId || seenBonusIds.has(bonusId) || !archivedAt || (status !== "completed" && status !== "expired")) return [];
    seenBonusIds.add(bonusId);
    const rewardAmount = Math.max(0, finiteNumber(raw.rewardAmount));
    const spendRequired = Math.max(0, finiteNumber(raw.spendRequired));
    const totalSpend = Math.max(0, finiteNumber(raw.totalSpend));
    const remainingSpend = Math.max(0, finiteNumber(raw.remainingSpend));
    return [{
      id: String(raw.id || `${bonusId}-${status}-${index + 1}`),
      bonusId,
      cardId: String(raw.cardId || "").trim(),
      cardName: String(raw.cardName || "Card bonus").trim() || "Card bonus",
      rewardAmount,
      rewardCurrency: String(raw.rewardCurrency || "CASH").trim().toUpperCase() || "CASH",
      rewardValue: Math.max(0, finiteNumber(raw.rewardValue)),
      spendRequired,
      totalSpend,
      remainingSpend,
      progressPct: Math.min(100, Math.max(0, finiteNumber(raw.progressPct))),
      status,
      deadline: dateKey(raw.deadline),
      archivedAt,
      completedAt: timestamp(raw.completedAt),
      expiredAt: timestamp(raw.expiredAt),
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
  if (progress.status !== "completed" && progress.status !== "expired") return null;
  const normalizedArchivedAt = timestamp(archivedAt);
  if (!normalizedArchivedAt) return null;
  const status = progress.status;
  return {
    id: `${progress.bonus.id}-${status}-${normalizedArchivedAt}`,
    bonusId: progress.bonus.id,
    cardId: progress.bonus.cardId,
    cardName: String(cardName || progress.bonus.cardName || "Card bonus").trim() || "Card bonus",
    rewardAmount: Math.max(0, finiteNumber(progress.bonus.rewardAmount)),
    rewardCurrency: String(progress.bonus.rewardCurrency || "CASH").trim().toUpperCase() || "CASH",
    rewardValue: Math.max(0, finiteNumber(progress.rewardValue)),
    spendRequired: Math.max(0, finiteNumber(progress.bonus.spendRequired)),
    totalSpend: Math.max(0, finiteNumber(progress.totalSpend)),
    remainingSpend: Math.max(0, finiteNumber(progress.remainingSpend)),
    progressPct: Math.min(100, Math.max(0, finiteNumber(progress.progressPct))),
    status,
    deadline: dateKey(progress.bonus.endDate),
    archivedAt: normalizedArchivedAt,
    completedAt: status === "completed" ? normalizedArchivedAt : null,
    expiredAt: status === "expired" ? normalizedArchivedAt : null,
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
  await storage.set(SIGNUP_BONUS_ARCHIVE_KEY, normalized);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(REWARDS_HISTORY_UPDATED_EVENT, { detail: normalized }));
  }
  return normalized;
}
