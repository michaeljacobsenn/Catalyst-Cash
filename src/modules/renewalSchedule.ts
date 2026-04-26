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

export function getProjectedRenewalNextDue(renewal: Renewal, today: string): string | undefined {
  const rawInterval = Number(renewal.interval);
  if (!renewal.nextDue || renewal.isCancelled || renewal.archivedAt || (Number.isFinite(rawInterval) && rawInterval <= 0)) {
    return renewal.nextDue;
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
