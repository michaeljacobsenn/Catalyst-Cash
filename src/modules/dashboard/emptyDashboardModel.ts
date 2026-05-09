import type { CatalystCashConfig } from "../../types/index.js";

interface EmptyDashboardSetupInput {
  cards?: unknown[];
  bankAccounts?: unknown[];
  renewals?: unknown[];
  plaidInvestments?: unknown[];
  financialConfig?: Partial<CatalystCashConfig> | null;
}

export interface EmptyDashboardSetupState {
  hasProfile: boolean;
  hasIncome: boolean;
  hasWeeklySpendingLimit: boolean;
  hasEmergencyFloor: boolean;
  hasTrackedCards: boolean;
  hasConnectedAccounts: boolean;
  hasRenewals: boolean;
  connectedAccountCount: number;
  connectedInputCount: number;
  completedSteps: number;
  progressPct: number;
}

function safeCount(value: unknown): number {
  return Array.isArray(value) ? value.length : 0;
}

export function deriveEmptyDashboardSetupState({
  cards = [],
  bankAccounts = [],
  renewals = [],
  plaidInvestments = [],
  financialConfig = null,
}: EmptyDashboardSetupInput): EmptyDashboardSetupState {
  const hasIncome =
    Boolean(financialConfig?.paycheckStandard) ||
    Boolean(financialConfig?.averagePaycheck) ||
    Boolean(financialConfig?.hourlyRateNet) ||
    safeCount(financialConfig?.incomeSources) > 0;
  const hasWeeklySpendingLimit = Boolean(financialConfig?.weeklySpendAllowance);
  const hasEmergencyFloor = Boolean(financialConfig?.emergencyFloor);
  const hasTrackedCards = safeCount(cards) > 0;
  const hasProfile = hasIncome || hasWeeklySpendingLimit;

  const connectedAccountCount = safeCount(cards) + safeCount(bankAccounts) + safeCount(plaidInvestments);
  const hasConnectedAccounts = connectedAccountCount > 0;
  const hasRenewals = safeCount(renewals) > 0;
  const completedSteps = [hasIncome, hasWeeklySpendingLimit, hasEmergencyFloor, hasTrackedCards, hasRenewals].filter(Boolean).length;

  return {
    hasProfile,
    hasIncome,
    hasWeeklySpendingLimit,
    hasEmergencyFloor,
    hasTrackedCards,
    hasConnectedAccounts,
    hasRenewals,
    connectedAccountCount,
    connectedInputCount: connectedAccountCount + safeCount(renewals),
    completedSteps,
    progressPct: (completedSteps / 5) * 100,
  };
}
