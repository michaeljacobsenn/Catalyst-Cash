import type { Card as PortfolioCard, CustomValuations } from "../types/index.js";

import { VALUATIONS } from "./rewardsCatalog.js";

export interface SignupBonus {
  id: string;
  cardId: string;
  cardName?: string | null;
  rewardAmount: number;
  rewardCurrency: string;
  spendRequired: number;
  startDate?: string | null;
  endDate?: string | null;
  manualSpent?: number;
  notes?: string | null;
}

export interface SignupBonusProgress {
  bonus: SignupBonus;
  card: PortfolioCard | null;
  trackedSpend: number;
  manualSpent: number;
  totalSpend: number;
  remainingSpend: number;
  progressPct: number;
  effectiveStartDate: string | null;
  daysLeft: number | null;
  requiredDailySpend: number;
  rewardValue: number;
  bonusYield: number;
  status: "not-started" | "on-track" | "behind" | "completed" | "expired";
}

interface BonusTransaction {
  amount?: number | string | null;
  date?: string | null;
  isCredit?: boolean;
  category?: string | null;
  description?: string | null;
  linkedCardId?: string | null;
}

function toNumber(value: unknown) {
  const number = typeof value === "string" ? Number(value.replace(/[^0-9.-]/g, "")) : Number(value);
  return Number.isFinite(number) ? number : 0;
}

function normalizeDate(value: unknown) {
  const text = String(value || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  const date = new Date(`${text}T00:00:00`);
  return Number.isFinite(date.getTime()) ? text : null;
}

function dayDiff(startDate: Date, endDate: Date) {
  const ms = 24 * 60 * 60 * 1000;
  const start = new Date(startDate);
  const end = new Date(endDate);
  start.setHours(0, 0, 0, 0);
  end.setHours(0, 0, 0, 0);
  return Math.ceil((end.getTime() - start.getTime()) / ms);
}

function normalizeText(value: unknown) {
  return String(value || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function isBonusSpendTransaction(transaction: BonusTransaction) {
  if (!transaction || transaction.isCredit || !(toNumber(transaction.amount) > 0)) return false;
  const category = normalizeText(transaction.category || transaction.description);
  return !["payment", "payments", "transfer", "income", "interest"].includes(category);
}

function getEarliestLinkedSpendDate(transactions: BonusTransaction[], cardId: string, endDate: string | null) {
  return (transactions || []).reduce<string | null>((earliest, transaction) => {
    if (!isBonusSpendTransaction(transaction)) return earliest;
    if (String(transaction.linkedCardId || "").trim() !== cardId) return earliest;
    const date = normalizeDate(transaction.date);
    if (!date) return earliest;
    if (endDate && date > endDate) return earliest;
    return !earliest || date < earliest ? date : earliest;
  }, null);
}

export function normalizeSignupBonuses(value: unknown): SignupBonus[] {
  if (!Array.isArray(value)) return [];
  return value
    .flatMap((bonus, index) => {
      if (!bonus || typeof bonus !== "object") return [];
      const raw = bonus as Record<string, unknown>;
      return [{
        id: String(raw.id || `signup-bonus-${index + 1}`).trim(),
        cardId: String(raw.cardId || "").trim(),
        cardName: raw.cardName == null ? null : String(raw.cardName),
        rewardAmount: Math.max(0, toNumber(raw.rewardAmount)),
        rewardCurrency: String(raw.rewardCurrency || "CASH").trim().toUpperCase(),
        spendRequired: Math.max(0, toNumber(raw.spendRequired)),
        startDate: normalizeDate(raw.startDate),
        endDate: normalizeDate(raw.endDate),
        manualSpent: Math.max(0, toNumber(raw.manualSpent)),
        notes: raw.notes == null ? null : String(raw.notes),
      }];
    })
    .filter((bonus) => bonus.id && bonus.cardId && bonus.rewardAmount > 0 && bonus.spendRequired > 0);
}

export function getSignupBonusRewardValue(bonus: SignupBonus, customValuations: CustomValuations = {}) {
  const amount = Math.max(0, toNumber(bonus?.rewardAmount));
  const currency = String(bonus?.rewardCurrency || "CASH").toUpperCase();
  if (currency === "CASH") return amount;
  const centsPerPoint = toNumber(customValuations[currency]) || toNumber(VALUATIONS[currency]) || 1;
  return Math.round(((amount * centsPerPoint) / 100) * 100) / 100;
}

export function calculateSignupBonusProgress({
  bonus,
  card,
  transactions = [],
  customValuations = {},
  referenceDate = new Date(),
}: {
  bonus: SignupBonus;
  card?: PortfolioCard | null;
  transactions?: BonusTransaction[];
  customValuations?: CustomValuations;
  referenceDate?: Date;
}): SignupBonusProgress {
  const normalized = normalizeSignupBonuses([bonus])[0] || bonus;
  const startDate = normalized.startDate || null;
  const endDate = normalized.endDate || null;
  const effectiveStartDate = startDate || getEarliestLinkedSpendDate(transactions || [], normalized.cardId, endDate);
  const trackedSpend = (transactions || []).reduce((sum, transaction) => {
    if (!isBonusSpendTransaction(transaction)) return sum;
    if (String(transaction.linkedCardId || "").trim() !== normalized.cardId) return sum;
    const date = normalizeDate(transaction.date);
    if (!date) return sum;
    if (startDate && date < startDate) return sum;
    if (endDate && date > endDate) return sum;
    return sum + toNumber(transaction.amount);
  }, 0);
  const manualSpent = Math.max(0, toNumber(normalized.manualSpent));
  const totalSpend = Math.min(normalized.spendRequired, Math.round((trackedSpend + manualSpent) * 100) / 100);
  const remainingSpend = Math.max(0, Math.round((normalized.spendRequired - totalSpend) * 100) / 100);
  const progressPct = normalized.spendRequired > 0 ? Math.min(100, (totalSpend / normalized.spendRequired) * 100) : 0;
  const rewardValue = getSignupBonusRewardValue(normalized, customValuations);
  const bonusYield = normalized.spendRequired > 0 ? Math.round((rewardValue / normalized.spendRequired) * 10000) / 100 : 0;
  const today = new Date(referenceDate);
  today.setHours(0, 0, 0, 0);
  const parsedEnd = endDate ? new Date(`${endDate}T00:00:00`) : null;
  const parsedStart = effectiveStartDate ? new Date(`${effectiveStartDate}T00:00:00`) : null;
  const daysLeft = parsedEnd ? Math.max(0, dayDiff(today, parsedEnd) + 1) : null;
  const requiredDailySpend = daysLeft && daysLeft > 0 ? Math.round((remainingSpend / daysLeft) * 100) / 100 : remainingSpend;
  const totalWindowDays = parsedStart && parsedEnd ? Math.max(1, dayDiff(parsedStart, parsedEnd) + 1) : null;
  const elapsedDays = parsedStart ? Math.max(0, dayDiff(parsedStart, today) + 1) : 0;
  const expectedPct = totalWindowDays ? Math.min(1, elapsedDays / totalWindowDays) : 0;

  let status: SignupBonusProgress["status"] = "on-track";
  if (parsedStart && today < parsedStart) status = "not-started";
  else if (remainingSpend <= 0.01) status = "completed";
  else if (parsedEnd && today > parsedEnd) status = "expired";
  else if (expectedPct > 0 && progressPct / 100 + 0.05 < expectedPct) status = "behind";

  return {
    bonus: normalized,
    card: card || null,
    trackedSpend: Math.round(trackedSpend * 100) / 100,
    manualSpent,
    totalSpend,
    remainingSpend,
    progressPct: Math.round(progressPct * 10) / 10,
    effectiveStartDate,
    daysLeft,
    requiredDailySpend,
    rewardValue,
    bonusYield,
    status,
  };
}

export function buildSignupBonusProgressList({
  bonuses = [],
  cards = [],
  transactions = [],
  customValuations = {},
  referenceDate = new Date(),
}: {
  bonuses?: SignupBonus[];
  cards?: PortfolioCard[];
  transactions?: BonusTransaction[];
  customValuations?: CustomValuations;
  referenceDate?: Date;
}) {
  const cardMap = new Map(cards.map((card) => [String(card.id), card]));
  return normalizeSignupBonuses(bonuses)
    .map((bonus) => calculateSignupBonusProgress({
      bonus,
      card: cardMap.get(String(bonus.cardId)) || null,
      transactions,
      customValuations,
      referenceDate,
    }))
    .sort((left, right) => {
      const leftActive = left.status !== "completed" && left.status !== "expired";
      const rightActive = right.status !== "completed" && right.status !== "expired";
      if (leftActive !== rightActive) return leftActive ? -1 : 1;
      if ((left.daysLeft ?? 9999) !== (right.daysLeft ?? 9999)) return (left.daysLeft ?? 9999) - (right.daysLeft ?? 9999);
      return right.bonusYield - left.bonusYield;
    });
}
