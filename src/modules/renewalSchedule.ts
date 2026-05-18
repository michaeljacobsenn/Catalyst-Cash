import type { Renewal } from "../types/index.js";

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

function normalizeIsoDate(value?: string): string | undefined {
  const normalized = String(value || "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(normalized)) return undefined;
  return Number.isFinite(Date.parse(`${normalized}T12:00:00Z`)) ? normalized : undefined;
}

function addInterval(date: string, interval?: number, unit?: string): string | undefined {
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

export function isRenewalSkipped(renewal: Renewal, today?: string): boolean {
  if (renewal?.status !== "skipped") return false;
  const nextActive = normalizeIsoDate(renewal.nextActiveRenewalDate);
  const todayKey = normalizeIsoDate(today);
  return !(nextActive && todayKey && nextActive <= todayKey);
}

export function buildSkippedRenewal(renewal: Renewal, skipDate: string): Renewal {
  const skipKey = normalizeIsoDate(skipDate) || new Date().toISOString().slice(0, 10);
  const originalRenewalDate = normalizeIsoDate(renewal.nextDue) || skipKey;
  const nextActiveRenewalDate = addInterval(originalRenewalDate, renewal.interval, renewal.intervalUnit) || originalRenewalDate;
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

export function reactivateSkippedRenewal(renewal: Renewal): Renewal {
  if (renewal.status !== "skipped") return renewal;
  const next = { ...renewal, status: "active" as const };
  delete next.skipDate;
  delete next.skippedAt;
  delete next.originalRenewalDate;
  delete next.nextActiveRenewalDate;
  return next;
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

  const intervalUnit = normalizeRenewalIntervalUnit(renewal.intervalUnit);
  if (intervalUnit === "one-time") return renewal.nextDue;

  const intervalAmount = normalizeRenewalIntervalAmount(renewal.interval, renewal.intervalUnit);
  const rawUnit = String(renewal.intervalUnit || "").toLowerCase().trim();
  const advanceUnit = rawUnit === "semi-monthly" || rawUnit === "semimonthly" ? "days" : intervalUnit;
  return advanceExpiredDate(renewal.nextDue, intervalAmount, advanceUnit, today) || renewal.nextDue;
}

export function rolloverRenewalForToday(renewal: Renewal, today: string): { renewal: Renewal; changed: boolean } {
  if (!renewal.nextDue || renewal.isCancelled || renewal.archivedAt) {
    return { renewal, changed: false };
  }

  if (renewal.status === "skipped") {
    const nextActive = normalizeIsoDate(renewal.nextActiveRenewalDate);
    if (nextActive && nextActive <= today) {
      return {
        renewal: reactivateSkippedRenewal({ ...renewal, nextDue: nextActive }),
        changed: true,
      };
    }
    return { renewal, changed: false };
  }

  const intervalUnit = normalizeRenewalIntervalUnit(renewal.intervalUnit);
  if (intervalUnit === "one-time") {
    if (renewal.nextDue < today) {
      return {
        renewal: { ...renewal, archivedAt: today, isExpired: true },
        changed: true,
      };
    }
    return { renewal, changed: false };
  }

  const projectedNextDue = getProjectedRenewalNextDue(renewal, today);
  if (projectedNextDue && projectedNextDue !== renewal.nextDue) {
    return {
      renewal: { ...renewal, nextDue: projectedNextDue },
      changed: true,
    };
  }

  return { renewal, changed: false };
}
