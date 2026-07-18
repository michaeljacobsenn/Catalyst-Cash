import type { CatalystCashConfig, UserIntentId } from "../../types/index.js";
import { INTENTS, getPrimaryIntent, type IntentChecklistStep } from "../onboarding/intents.js";

interface EmptyDashboardSetupInput {
  cards?: unknown[];
  bankAccounts?: unknown[];
  renewals?: unknown[];
  plaidInvestments?: unknown[];
  financialConfig?: Partial<CatalystCashConfig> | null;
  checklistIntentId?: UserIntentId | null;
}

export interface EmptyDashboardSetupState {
  hasProfile: boolean;
  hasIncome: boolean;
  hasWeeklySpendingLimit: boolean;
  hasEmergencyFloor: boolean;
  hasTrackedCards: boolean;
  hasTrackedAccounts: boolean;
  hasConnectedAccounts: boolean;
  hasRenewals: boolean;
  trackedAccountCount: number;
  connectedAccountCount: number;
  trackedInputCount: number;
  accuracyComplete: boolean;
  completedSteps: number;
  totalSteps: number;
  progressPct: number;
  intentChecklistSteps: EmptyDashboardIntentStep[];
}

export interface EmptyDashboardIntentStep {
  id: string;
  title: string;
  desc: string;
  done: boolean;
  doneWhen: IntentChecklistStep["doneWhen"];
  settingsHighlight?: string;
}

function safeCount(value: unknown): number {
  return Array.isArray(value) ? value.length : 0;
}

function livePlaidAccountCount(value: unknown): number {
  if (!Array.isArray(value)) return 0;
  return value.filter((entry) => {
    if (!entry || typeof entry !== "object") return false;
    const account = entry as Record<string, unknown>;
    return Boolean(String(account._plaidAccountId || "").trim()) && account._plaidManualFallback !== true;
  }).length;
}

function hasPositiveAmount(value: unknown): boolean {
  const numeric = Number(value);
  return Number.isFinite(numeric) && numeric > 0;
}

function hasPositiveEntry(value: unknown, fields: string[]): boolean {
  if (!Array.isArray(value)) return false;
  return value.some((entry) => {
    if (!entry || typeof entry !== "object") return false;
    return fields.some((field) => hasPositiveAmount((entry as Record<string, unknown>)[field]));
  });
}

function hasWealthTargets(financialConfig: Partial<CatalystCashConfig> | null | undefined, plaidInvestments: unknown[]): boolean {
  return Boolean(
    financialConfig?.track401k ||
      financialConfig?.trackRothContributions ||
      financialConfig?.trackHSA ||
      financialConfig?.trackCrypto ||
      safeCount(financialConfig?.incomeSources) > 0 ||
      safeCount(financialConfig?.bigTicketItems) > 0 ||
      safeCount(financialConfig?.holdings?.k401) > 0 ||
      safeCount(financialConfig?.holdings?.roth) > 0 ||
      safeCount(financialConfig?.holdings?.brokerage) > 0 ||
      safeCount(plaidInvestments) > 0
  );
}

function isIntentStepDone({
  step,
  cards,
  renewals,
  plaidInvestments,
  financialConfig,
  hasIncome,
  hasEmergencyFloor,
  hasTrackedCards,
  hasRenewals,
}: {
  step: IntentChecklistStep;
  cards: unknown[];
  renewals: unknown[];
  plaidInvestments: unknown[];
  financialConfig: Partial<CatalystCashConfig> | null | undefined;
  hasIncome: boolean;
  hasEmergencyFloor: boolean;
  hasTrackedCards: boolean;
  hasRenewals: boolean;
}): boolean {
  switch (step.doneWhen) {
    case "debts":
      return hasPositiveEntry(financialConfig?.nonCardDebts, ["balance"]) || hasPositiveEntry(cards, ["balance", "_plaidBalance"]);
    case "renewals":
      return hasRenewals || safeCount(renewals) > 0;
    case "cards":
      return hasTrackedCards;
    case "safety":
      return hasEmergencyFloor || hasPositiveAmount(financialConfig?.checkingBuffer);
    case "income":
      return hasIncome;
    case "wealth":
      return hasWealthTargets(financialConfig, plaidInvestments);
    case "savingsGoal":
      return hasPositiveEntry(financialConfig?.savingsGoals, ["targetAmount", "target", "currentAmount", "saved"]);
    default:
      return false;
  }
}

export function deriveEmptyDashboardSetupState({
  cards = [],
  bankAccounts = [],
  renewals = [],
  plaidInvestments = [],
  financialConfig = null,
  checklistIntentId,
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

  const trackedAccountCount = safeCount(cards) + safeCount(bankAccounts) + safeCount(plaidInvestments);
  const hasTrackedAccounts = trackedAccountCount > 0;
  const connectedAccountCount = livePlaidAccountCount(cards) + livePlaidAccountCount(bankAccounts) + livePlaidAccountCount(plaidInvestments);
  const hasConnectedAccounts = connectedAccountCount > 0;
  const hasRenewals = safeCount(renewals) > 0;
  const baseCompletedSteps = [hasIncome, hasWeeklySpendingLimit, hasEmergencyFloor, hasTrackedCards, hasRenewals].filter(Boolean).length;
  const accuracyComplete = baseCompletedSteps === 5;
  const checklistIntent = checklistIntentId ?? getPrimaryIntent(financialConfig?.onboardingProfile);
  const intentChecklistSteps: EmptyDashboardIntentStep[] = checklistIntent
    ? INTENTS[checklistIntent].checklistSteps.map((step) => ({
        ...step,
        done: isIntentStepDone({
          step,
          cards,
          renewals,
          plaidInvestments,
          financialConfig,
          hasIncome,
          hasEmergencyFloor,
          hasTrackedCards,
          hasRenewals,
        }),
      }))
    : [];
  const completedSteps = baseCompletedSteps + intentChecklistSteps.filter((step) => step.done).length;
  const totalSteps = 5 + intentChecklistSteps.length;

  return {
    hasProfile,
    hasIncome,
    hasWeeklySpendingLimit,
    hasEmergencyFloor,
    hasTrackedCards,
    hasTrackedAccounts,
    hasConnectedAccounts,
    hasRenewals,
    trackedAccountCount,
    connectedAccountCount,
    trackedInputCount: trackedAccountCount + safeCount(renewals),
    accuracyComplete,
    completedSteps,
    totalSteps,
    progressPct: totalSteps > 0 ? (completedSteps / totalSteps) * 100 : 100,
    intentChecklistSteps,
  };
}
