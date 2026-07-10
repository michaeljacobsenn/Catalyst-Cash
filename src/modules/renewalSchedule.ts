import type { Renewal } from "../types/index.js";

import { localIsoDate } from "./dateHelpers.js";
import { advanceExpiredDate } from "./utils/formatting.js";

export function normalizeRenewalIntervalUnit(unit?: string): "days" | "weeks" | "months" | "years" | "one-time" {
  const normalized = String(unit || "months").toLowerCase().trim();
  if (normalized === "one-time" || normalized === "once") return "one-time";
  if (normalized === "day" || normalized === "days" || normalized === "daily") return "days";
  if (normalized === "week" || normalized === "weeks" || normalized === "weekly" || normalized === "bi-weekly" || normalized === "biweekly") return "weeks";
  if (normalized === "semi-monthly" || normalized === "semimonthly") return "days";
  if (normalized === "year" || normalized === "years" || normalized === "yearly" || normalized === "annual") return "years";
  return "months";
}

export function normalizeRenewalIntervalAmount(interval?: number, unit?: string): number {
  const amount = Number(interval) || 1;
  const normalized = String(unit || "").toLowerCase().trim();
  if (normalized === "bi-weekly" || normalized === "biweekly") return amount * 2;
  if (normalized === "quarterly") return amount * 3;
  if (normalized === "semi-monthly" || normalized === "semimonthly") return 15;
  return amount;
}

export function normalizeIsoDate(value?: string): string | undefined {
  const normalized = String(value || "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(normalized)) return undefined;
  return Number.isFinite(Date.parse(`${normalized}T12:00:00Z`)) ? normalized : undefined;
}

export function addRenewalInterval(date: string, interval?: number, unit?: string): string | undefined {
  const normalizedDate = normalizeIsoDate(date);
  if (!normalizedDate) return undefined;
  const normalizedUnit = normalizeRenewalIntervalUnit(unit);
  if (normalizedUnit === "one-time") return normalizedDate;
  const intervalAmount = normalizeRenewalIntervalAmount(interval, unit);
  const rawUnit = String(unit || "").toLowerCase().trim();
  const dateValue = new Date(`${normalizedDate}T12:00:00Z`);
  if (Number.isNaN(dateValue.getTime())) return normalizedDate;
  if (normalizedUnit === "days" || rawUnit === "semi-monthly" || rawUnit === "semimonthly") {
    dateValue.setUTCDate(dateValue.getUTCDate() + intervalAmount);
  } else if (normalizedUnit === "weeks") {
    dateValue.setUTCDate(dateValue.getUTCDate() + intervalAmount * 7);
  } else if (normalizedUnit === "years") {
    dateValue.setUTCFullYear(dateValue.getUTCFullYear() + intervalAmount);
  } else {
    const originalDay = dateValue.getUTCDate();
    dateValue.setUTCMonth(dateValue.getUTCMonth() + intervalAmount);
    if (dateValue.getUTCDate() < originalDay) dateValue.setUTCDate(0);
  }
  return dateValue.toISOString().slice(0, 10);
}

function todayIsoDate() {
  return localIsoDate();
}

export function isRenewalSkipped(renewal: Renewal, today?: string): boolean {
  if (renewal?.status !== "skipped") return false;
  const nextActive = normalizeIsoDate(renewal.nextActiveRenewalDate);
  const todayKey = normalizeIsoDate(today);
  return !(nextActive && todayKey && nextActive <= todayKey);
}

export function isRenewalPaused(renewal: Renewal, today?: string): boolean {
  if (renewal?.status !== "paused") return false;
  const resumeDate = normalizeIsoDate(renewal.pausedUntil || renewal.nextActiveRenewalDate);
  const todayKey = normalizeIsoDate(today);
  return !(resumeDate && todayKey && resumeDate <= todayKey);
}

export function buildSkippedRenewal(renewal: Renewal, skipDate: string): Renewal {
  const skipKey = normalizeIsoDate(skipDate) || todayIsoDate();
  const originalRenewalDate = normalizeIsoDate(renewal.nextDue) || skipKey;
  const nextActiveRenewalDate = addRenewalInterval(originalRenewalDate, renewal.interval, renewal.intervalUnit) || originalRenewalDate;
  return {
    ...renewal,
    status: "skipped",
    skipDate: skipKey,
    skippedAt: skipKey,
    originalRenewalDate,
    nextActiveRenewalDate,
    nextDue: nextActiveRenewalDate,
  };
}

export function buildSkippedRenewalFromVisibleDue(renewal: Renewal, visibleNextDue: string | undefined, skipDate: string): Renewal {
  const normalizedVisibleDue = normalizeIsoDate(visibleNextDue);
  return buildSkippedRenewal(normalizedVisibleDue ? { ...renewal, nextDue: normalizedVisibleDue } : renewal, skipDate);
}

function clearInactiveState(renewal: Renewal): Renewal {
  const next = { ...renewal, status: "active" as const, isCancelled: false };
  delete next.skipDate;
  delete next.skippedAt;
  delete next.pausedAt;
  delete next.pausedUntil;
  delete next.cancelledAt;
  delete next.archivedAt;
  delete next.isExpired;
  delete next.originalRenewalDate;
  delete next.nextActiveRenewalDate;
  return next;
}

export function reactivateSkippedRenewal(renewal: Renewal): Renewal {
  if (renewal.status !== "skipped") return renewal;
  return clearInactiveState(renewal);
}

export function reanchorRenewal(renewal: Renewal, restartDate: string): Renewal {
  const restartKey = normalizeIsoDate(restartDate) || todayIsoDate();
  return {
    ...clearInactiveState(renewal),
    nextDue: restartKey,
  };
}

export function buildPausedRenewal(renewal: Renewal, pausedUntil: string, pausedAt?: string): Renewal {
  const pauseStartKey = normalizeIsoDate(pausedAt) || todayIsoDate();
  const resumeKey = normalizeIsoDate(pausedUntil) || addRenewalInterval(normalizeIsoDate(renewal.nextDue) || pauseStartKey, renewal.interval, renewal.intervalUnit) || pauseStartKey;
  const originalRenewalDate = normalizeIsoDate(renewal.nextDue) || pauseStartKey;
  return {
    ...renewal,
    status: "paused",
    pausedAt: pauseStartKey,
    pausedUntil: resumeKey,
    originalRenewalDate,
    nextActiveRenewalDate: resumeKey,
  };
}

export function reactivatePausedRenewal(renewal: Renewal): Renewal {
  if (renewal.status !== "paused") return renewal;
  return reanchorRenewal(renewal, renewal.pausedUntil || renewal.nextActiveRenewalDate || renewal.nextDue || todayIsoDate());
}

export function getRenewalIntroEndDate(renewal: Renewal): string | undefined {
  const explicitEnd = normalizeIsoDate(renewal.introEndsAt);
  if (explicitEnd) return explicitEnd;
  const introCycles = Math.max(0, Math.floor(Number(renewal.introCycles) || 0));
  if (introCycles <= 0) return undefined;
  let cursor = normalizeIsoDate(renewal.startedAt || renewal.nextDue);
  if (!cursor) return undefined;
  for (let index = 0; index < introCycles; index += 1) {
    const next = addRenewalInterval(cursor, renewal.interval, renewal.intervalUnit);
    if (!next || next === cursor) return undefined;
    cursor = next;
  }
  return cursor;
}

export function isRenewalIntroActive(renewal: Renewal, date: string): boolean {
  const endDate = getRenewalIntroEndDate(renewal);
  if (!endDate) return false;
  const dateKey = normalizeIsoDate(date);
  return Boolean(dateKey && dateKey < endDate);
}

export function getRenewalEffectiveAmount(renewal: Renewal, date: string): number {
  if (isRenewalIntroActive(renewal, date)) {
    if (renewal.freeTrial) return 0;
    const introPrice = Number(renewal.introPrice);
    if (Number.isFinite(introPrice) && introPrice >= 0) return introPrice;
  }
  return Math.max(0, Number(renewal.amount) || 0);
}

function normalizePriceHistory(renewal: Renewal): NonNullable<Renewal["priceHistory"]> {
  return (Array.isArray(renewal.priceHistory) ? renewal.priceHistory : [])
    .map((point) => ({
      amount: Math.max(0, Number(point?.amount) || 0),
      effectiveAt: normalizeIsoDate(point?.effectiveAt) || "",
      ...(point?.source ? { source: point.source } : {}),
    }))
    .filter((point) => point.effectiveAt && point.amount >= 0);
}

function hasPriceHistoryPoint(renewal: Renewal, amount: number, effectiveAt: string, source?: string) {
  return normalizePriceHistory(renewal).some((point) =>
    point.amount === amount &&
    point.effectiveAt === effectiveAt &&
    (!source || point.source === source)
  );
}

export function appendRenewalPriceHistoryOnEdit(previous: Renewal, next: Renewal, editedAt: string): Renewal {
  const previousAmount = Math.max(0, Number(previous.amount) || 0);
  const nextAmount = Math.max(0, Number(next.amount) || 0);
  if (previousAmount === nextAmount) return next;

  const effectiveAt = normalizeIsoDate(editedAt) || todayIsoDate();
  const history = normalizePriceHistory(previous);
  const seededHistory = history.length > 0
    ? history
    : [{ amount: previousAmount, effectiveAt: normalizeIsoDate(previous.startedAt || previous.nextDue) || effectiveAt, source: "manual" as const }];
  return {
    ...next,
    priceHistory: [
      ...seededHistory,
      { amount: nextAmount, effectiveAt, source: "manual" as const },
    ],
  };
}

export function applyRenewalStepUpForToday(renewal: Renewal, today: string): { renewal: Renewal; changed: boolean } {
  const todayKey = normalizeIsoDate(today) || todayIsoDate();
  const endDate = getRenewalIntroEndDate(renewal);
  if (!endDate || endDate > todayKey) return { renewal, changed: false };
  const introAmount = renewal.freeTrial ? 0 : Math.max(0, Number(renewal.introPrice) || 0);
  const regularAmount = Math.max(0, Number(renewal.amount) || 0);
  if (hasPriceHistoryPoint(renewal, regularAmount, endDate, "intro_step_up")) {
    return { renewal, changed: false };
  }
  const history = normalizePriceHistory(renewal);
  const seededHistory = history.length > 0
    ? history
    : [{ amount: introAmount, effectiveAt: normalizeIsoDate(renewal.startedAt || renewal.nextDue) || endDate, source: "manual" as const }];
  return {
    renewal: {
      ...renewal,
      priceHistory: [
        ...seededHistory,
        { amount: regularAmount, effectiveAt: endDate, source: "intro_step_up" as const },
      ],
    },
    changed: true,
  };
}

export function getProjectedRenewalNextDue(renewal: Renewal, today: string): string | undefined {
  const rawInterval = Number(renewal.interval);
  if (!renewal.nextDue || renewal.isCancelled || renewal.archivedAt || (Number.isFinite(rawInterval) && rawInterval <= 0)) {
    return renewal.nextDue;
  }
  if (renewal.status === "skipped") {
    const nextActive = normalizeIsoDate(renewal.nextActiveRenewalDate);
    if (nextActive && nextActive > today) return nextActive;
  }
  if (renewal.status === "paused") {
    const resumeDate = normalizeIsoDate(renewal.pausedUntil || renewal.nextActiveRenewalDate);
    if (resumeDate && resumeDate > today) return resumeDate;
  }

  const intervalUnit = normalizeRenewalIntervalUnit(renewal.intervalUnit);
  if (intervalUnit === "one-time") return renewal.nextDue;

  const intervalAmount = normalizeRenewalIntervalAmount(renewal.interval, renewal.intervalUnit);
  const rawUnit = String(renewal.intervalUnit || "").toLowerCase().trim();
  const advanceUnit = rawUnit === "semi-monthly" || rawUnit === "semimonthly" ? "days" : intervalUnit;
  return advanceExpiredDate(renewal.nextDue, intervalAmount, advanceUnit, today) || renewal.nextDue;
}

export function rolloverRenewalForToday(renewal: Renewal, today: string): { renewal: Renewal; changed: boolean } {
  if (renewal.isCancelled || renewal.archivedAt) {
    return { renewal, changed: false };
  }

  let current = renewal;
  const stepUp = applyRenewalStepUpForToday(current, today);
  if (stepUp.changed) current = stepUp.renewal;
  if (!current.nextDue) return { renewal: current, changed: stepUp.changed };

  if (renewal.status === "skipped") {
    const nextActive = normalizeIsoDate(renewal.nextActiveRenewalDate);
    if (nextActive && nextActive <= today) {
      return {
        renewal: reactivateSkippedRenewal({ ...current, nextDue: nextActive }),
        changed: true,
      };
    }
    return { renewal: current, changed: stepUp.changed };
  }

  if (renewal.status === "paused") {
    const resumeDate = normalizeIsoDate(renewal.pausedUntil || renewal.nextActiveRenewalDate);
    if (resumeDate && resumeDate <= today) {
      return {
        renewal: reactivatePausedRenewal({ ...current, nextDue: resumeDate }),
        changed: true,
      };
    }
    return { renewal: current, changed: stepUp.changed };
  }

  const intervalUnit = normalizeRenewalIntervalUnit(current.intervalUnit);
  if (intervalUnit === "one-time") {
    if (current.nextDue && current.nextDue < today) {
      return {
        renewal: { ...current, archivedAt: today, isExpired: true },
        changed: true,
      };
    }
    return { renewal: current, changed: stepUp.changed };
  }

  const projectedNextDue = getProjectedRenewalNextDue(current, today);
  if (projectedNextDue && projectedNextDue !== current.nextDue) {
    return {
      renewal: { ...current, nextDue: projectedNextDue },
      changed: true,
    };
  }

  return { renewal: current, changed: stepUp.changed };
}
