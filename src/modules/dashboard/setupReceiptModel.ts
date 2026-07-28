import type { Card, CatalystCashConfig, Renewal, UserIntentId } from "../../types/index.js";
import { getDecisionEligibleAnnualFee } from "../cardAnnualFeeProvenance.js";
import { getIntentDefinitions, INTENTS } from "../onboarding/intents.js";
import { assessPlanPreviewQuality, buildPreviewItems } from "./yourPlanModel.js";
import type { PlanPreviewItem, PlanPreviewQuality, YourPlanInputs } from "./yourPlanModel.js";

export interface SetupReceiptGoal {
  id: UserIntentId;
  label: string;
  glyph: string;
}

export interface SetupReceipt {
  goals: SetupReceiptGoal[];
  includedDetails: string[];
  startingPriority: PlanPreviewItem | null;
  selectedFocusId: UserIntentId | null;
  quality: PlanPreviewQuality;
}

function hasPositiveAmount(value: unknown): boolean {
  const numeric = Number(value);
  return Number.isFinite(numeric) && numeric > 0;
}

function countPositiveEntries(value: unknown, fields: string[]): number {
  if (!Array.isArray(value)) return 0;
  return value.filter((entry) => {
    if (!entry || typeof entry !== "object") return false;
    return fields.some((field) => hasPositiveAmount((entry as Record<string, unknown>)[field]));
  }).length;
}

function positiveNumber(value: unknown): number | null {
  const numeric = Number(value);
  return Number.isFinite(numeric) && numeric > 0 ? numeric : null;
}

function formatMoney(value: number, currencyCode?: string | null): string {
  const currency = String(currencyCode || "USD").trim().toUpperCase() || "USD";
  try {
    return new Intl.NumberFormat(undefined, {
      style: "currency",
      currency,
      minimumFractionDigits: 0,
      maximumFractionDigits: 0,
    }).format(Math.round(value));
  } catch {
    return new Intl.NumberFormat(undefined, {
      style: "currency",
      currency: "USD",
      minimumFractionDigits: 0,
      maximumFractionDigits: 0,
    }).format(Math.round(value));
  }
}

function formatApr(value: number): string {
  return `${new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(value)}% APR`;
}

function cardBalance(card: Card): number {
  const hasManagedBalance = !card._plaidManualFallback && card._plaidBalance !== null && card._plaidBalance !== undefined;
  return Math.max(0, Number(hasManagedBalance ? card._plaidBalance : card.balance) || 0);
}

function debtDisplayName(debt: Record<string, unknown> | null | undefined): string {
  const enteredName = String(debt?.name || "").trim();
  if (enteredName) return enteredName;

  const type = String(debt?.type || "").trim().toLowerCase();
  const typeLabels: Record<string, string> = {
    auto: "Auto Loan",
    car: "Auto Loan",
    collections: "Collections",
    medical: "Medical Debt",
    mortgage: "Mortgage",
    personal: "Personal Loan",
    "personal loan": "Personal Loan",
    student: "Student Loan",
    "student loan": "Student Loan",
  };
  return typeLabels[type] || "Debt";
}

function cashGuardrail(financialConfig?: Partial<CatalystCashConfig> | null): { amount: number; label: string } | null {
  const floor = positiveNumber(financialConfig?.emergencyFloor);
  if (floor) return { amount: floor, label: "cash floor" };
  const buffer = positiveNumber(financialConfig?.checkingBuffer);
  return buffer ? { amount: buffer, label: "cash floor" } : null;
}

function buildDebtPriority(inputs: YourPlanInputs): PlanPreviewItem | null {
  const financialConfig = inputs.financialConfig;
  const currencyCode = financialConfig?.currencyCode;
  const nonCardDebts = Array.isArray(financialConfig?.nonCardDebts) ? financialConfig.nonCardDebts : [];
  const debts = [
    ...nonCardDebts.map((debt) => ({
      name: debtDisplayName(debt as unknown as Record<string, unknown>),
      balance: Math.max(0, Number(debt?.balance) || 0),
      apr: positiveNumber(debt?.apr ?? debt?._plaidLiability?.apr),
      minimum: positiveNumber(debt?.minPayment ?? debt?.minimum ?? debt?._plaidLiability?.minimumPayment),
    })),
    ...(inputs.cards || []).map((card) => ({
      name: String(card?.nickname || card?.name || "Card").trim() || "Card",
      balance: cardBalance(card),
      apr: positiveNumber(card?.apr),
      minimum: positiveNumber(card?.minPayment),
    })),
  ].filter((debt) => debt.balance > 0);
  if (debts.length === 0) return null;

  const totalBalance = debts.reduce((sum, debt) => sum + debt.balance, 0);
  const enteredMinimums = debts.reduce((sum, debt) => sum + (debt.minimum || 0), 0);
  const guardrail = cashGuardrail(financialConfig);
  const highestAprDebt = debts
    .filter((debt) => debt.apr !== null)
    .sort((a, b) => (b.apr || 0) - (a.apr || 0))[0];
  const footnote = "Starting priority based only on the details you entered. No audit has run.";

  if (highestAprDebt?.apr) {
    const protections = [
      enteredMinimums > 0 ? `Keep ${formatMoney(enteredMinimums, currencyCode)} in entered monthly minimums current` : "Keep every required minimum current",
      guardrail ? `protect your ${formatMoney(guardrail.amount, currencyCode)} ${guardrail.label}` : null,
    ].filter(Boolean);
    return {
      id: "escape_debt",
      title: `Review ${highestAprDebt.name} First`,
      metric: formatApr(highestAprDebt.apr),
      body: `${highestAprDebt.name} has the highest rate you entered across ${debts.length} balance${debts.length === 1 ? "" : "s"}. ${protections.join(" and ")} before extra payments.`,
      footnote,
      numeric: true,
    };
  }

  if (guardrail) {
    return {
      id: "escape_debt",
      title: `Protect Your ${guardrail.label === "cash floor" ? "Cash Floor" : "Checking Buffer"} First`,
      metric: `${formatMoney(guardrail.amount, currencyCode)} ${guardrail.label === "cash floor" ? "Floor" : "Buffer"}`,
      body: `You tracked ${formatMoney(totalBalance, currencyCode)} across ${debts.length} balance${debts.length === 1 ? "" : "s"}. Keep this guardrail intact and every minimum current before extra payments. Add APRs later to rank extra payoff.`,
      footnote,
      numeric: true,
    };
  }

  if (enteredMinimums > 0) {
    return {
      id: "escape_debt",
      title: "Cover Entered Minimums First",
      metric: `${formatMoney(enteredMinimums, currencyCode)}/mo`,
      body: `You tracked ${formatMoney(totalBalance, currencyCode)} across ${debts.length} balance${debts.length === 1 ? "" : "s"}. Keep these required payments current, then compare APRs before directing extra cash.`,
      footnote,
      numeric: true,
    };
  }

  return {
    id: "escape_debt",
    title: "Compare APRs Before Extra Payoff",
    metric: `${formatMoney(totalBalance, currencyCode)} Tracked`,
    body: "Keep every required minimum current. Balance alone does not identify the best first payoff target.",
    footnote,
    numeric: true,
  };
}

function buildRunwayPriority(inputs: YourPlanInputs): PlanPreviewItem | null {
  const financialConfig = inputs.financialConfig;
  const currencyCode = financialConfig?.currencyCode;
  const guardrail = cashGuardrail(financialConfig);
  const weeklyCap = positiveNumber(financialConfig?.weeklySpendAllowance);
  if (guardrail) {
    return {
      id: "stop_paycheck_cycle",
      title: `Keep Your ${guardrail.label === "cash floor" ? "Cash Floor" : "Checking Buffer"} Untouched`,
      metric: `${formatMoney(guardrail.amount, currencyCode)} ${guardrail.label === "cash floor" ? "Floor" : "Buffer"}`,
      body: weeklyCap
        ? `Treat your ${formatMoney(weeklyCap, currencyCode)}/week spending cap separately so ordinary spending does not consume this guardrail.`
        : "Keep this amount available for required bills and timing pressure before adding optional spending.",
      footnote: "Starting guardrail based only on the amounts you entered. No audit has run.",
      numeric: true,
    };
  }
  if (!weeklyCap) return null;
  return {
    id: "stop_paycheck_cycle",
    title: "Hold Your Weekly Spending Cap",
    metric: `${formatMoney(weeklyCap, currencyCode)}/week`,
    body: "Use this as your variable spending guardrail. Keep rent, debt minimums, and subscriptions outside this amount.",
    footnote: "Starting guardrail based only on the amount you entered. No audit has run.",
    numeric: true,
  };
}

function monthlyRenewalAmount(renewal: Renewal): number {
  const amount = Math.max(0, Number(renewal.amount) || 0);
  const interval = Math.max(1, Number(renewal.interval) || 1);
  const unit = String(renewal.intervalUnit || "months").toLowerCase();
  if (unit.startsWith("year")) return amount / (interval * 12);
  if (unit.startsWith("week")) return (amount * 4.348125) / interval;
  if (unit.startsWith("day")) return (amount * 30.436875) / interval;
  if (unit === "one-time") return 0;
  return amount / interval;
}

function buildRecurringPriority(inputs: YourPlanInputs): PlanPreviewItem | null {
  const active = (inputs.renewals || [])
    .filter((renewal) => Boolean(renewal) && !renewal.isCancelled && !renewal.archivedAt && !renewal.isExpired)
    .map((renewal) => ({ renewal, monthly: monthlyRenewalAmount(renewal) }))
    .filter(({ monthly }) => monthly > 0)
    .sort((a, b) => b.monthly - a.monthly);
  const largest = active[0];
  if (!largest) return null;
  const name = String(largest.renewal.name || "Largest Recurring Cost").trim() || "Largest Recurring Cost";
  const currencyCode = inputs.financialConfig?.currencyCode;
  return {
    id: "cut_subscriptions",
    title: `Review ${name} First`,
    metric: `${formatMoney(largest.monthly, currencyCode)}/mo`,
    body: `This is your largest entered recurring cost, about ${formatMoney(largest.monthly * 12, currencyCode)}/year. Confirm its value before spending time on smaller costs.`,
    footnote: "Starting priority based only on active recurring costs you entered. No audit has run.",
    numeric: true,
  };
}

function buildRewardsPriority(inputs: YourPlanInputs): PlanPreviewItem | null {
  const cards = inputs.cards || [];
  const currencyCode = inputs.financialConfig?.currencyCode;
  const balanceCard = cards
    .map((card) => ({ card, balance: cardBalance(card) }))
    .filter(({ balance }) => balance > 0)
    .sort((a, b) => b.balance - a.balance)[0];
  if (balanceCard) {
    const name = String(balanceCard.card.nickname || balanceCard.card.name || "Card").trim() || "Card";
    const apr = positiveNumber(balanceCard.card.apr);
    return {
      id: "maximize_rewards",
      title: "Protect Interest Before Rewards",
      metric: `${formatMoney(balanceCard.balance, currencyCode)} Balance`,
      body: apr
        ? `${name} has a ${formatApr(apr)} rate entered. If this balance will carry, interest cost comes before category rewards.`
        : `${name} has the largest balance you entered. If it will carry, interest can erase rewards value.`,
      footnote: "Starting guardrail based only on entered card details. No audit has run.",
      numeric: true,
    };
  }
  const feeCard = cards
    .map((card) => ({
      card,
      fee: positiveNumber(getDecisionEligibleAnnualFee(card, { currencyCode })?.amount),
    }))
    .filter((entry): entry is { card: Card; fee: number } => entry.fee !== null)
    .sort((a, b) => b.fee - a.fee)[0];
  if (!feeCard) return null;
  const name = String(feeCard.card.nickname || feeCard.card.name || "Card").trim() || "Card";
  return {
    id: "maximize_rewards",
    title: `Review ${name}'s Fee Value`,
    metric: `${formatMoney(feeCard.fee, currencyCode)}/year`,
    body: "This is the largest annual fee you entered. Confirm its ongoing value before optimizing smaller reward gaps.",
    footnote: "Starting priority based only on entered card details. No audit has run.",
    numeric: true,
  };
}

function buildSavingsPriority(inputs: YourPlanInputs): PlanPreviewItem | null {
  const financialConfig = inputs.financialConfig;
  const goal = Array.isArray(financialConfig?.savingsGoals) ? financialConfig.savingsGoals[0] : null;
  const target = positiveNumber(goal?.targetAmount ?? goal?.target ?? financialConfig?.emergencyReserveTarget);
  if (!target) return null;
  const saved = Math.max(0, Number(goal?.currentAmount ?? goal?.saved) || 0);
  const remaining = Math.max(0, target - saved);
  const name = String(goal?.name || "Savings Goal").trim() || "Savings Goal";
  const guardrail = cashGuardrail(financialConfig);
  return {
    id: "build_savings",
    title: remaining > 0 ? `Close the ${name} Gap` : `${name} Is Funded`,
    metric: remaining > 0
      ? `${formatMoney(remaining, financialConfig?.currencyCode)} Remaining`
      : `${formatMoney(target, financialConfig?.currencyCode)} Funded`,
    body: remaining > 0
      ? `You entered ${formatMoney(saved, financialConfig?.currencyCode)} saved toward ${formatMoney(target, financialConfig?.currencyCode)}. ${guardrail ? `Keep your ${formatMoney(guardrail.amount, financialConfig?.currencyCode)} ${guardrail.label} intact while funding it.` : "Keep required bills current while funding it."}`
      : "Keep this amount reserved for its goal before directing surplus elsewhere.",
    footnote: "Starting priority based only on the savings amounts you entered. No audit has run.",
    numeric: true,
  };
}

function buildWealthPriority(inputs: YourPlanInputs): PlanPreviewItem | null {
  const guardrail = cashGuardrail(inputs.financialConfig);
  if (!guardrail) return null;
  return {
    id: "grow_wealth",
    title: "Protect Cash Before Investing More",
    metric: `${formatMoney(guardrail.amount, inputs.financialConfig?.currencyCode)} ${guardrail.label === "cash floor" ? "Floor" : "Buffer"}`,
    body: "Keep this entered cash guardrail available before ranking new investment contributions.",
    footnote: "Starting guardrail based only on the amount you entered. No audit has run.",
    numeric: true,
  };
}

function buildStartingPriority(inputs: YourPlanInputs, focusIds: UserIntentId[], selectedFocusId: UserIntentId | null): PlanPreviewItem | null {
  const orderedIds = [
    ...(selectedFocusId ? [selectedFocusId] : []),
    ...focusIds.filter((id) => id !== selectedFocusId),
  ];
  for (const id of orderedIds) {
    const priority = id === "escape_debt"
      ? buildDebtPriority(inputs)
      : id === "stop_paycheck_cycle"
        ? buildRunwayPriority(inputs)
        : id === "cut_subscriptions"
          ? buildRecurringPriority(inputs)
          : id === "maximize_rewards"
            ? buildRewardsPriority(inputs)
            : id === "build_savings"
              ? buildSavingsPriority(inputs)
              : id === "grow_wealth"
                ? buildWealthPriority(inputs)
                : null;
    if (priority) return priority;
  }
  return null;
}

function buildIncludedDetailLabels({
  financialConfig,
  cards = [],
  renewals = [],
}: Pick<YourPlanInputs, "financialConfig" | "cards" | "renewals">): string[] {
  const labels: string[] = [];
  if ([
    financialConfig?.paycheckStandard,
    financialConfig?.averagePaycheck,
    financialConfig?.hourlyRateNet,
    financialConfig?.commissionBasePaycheck,
  ].some(hasPositiveAmount)) {
    labels.push("Paycheck Amount");
  }
  if (hasPositiveAmount(financialConfig?.weeklySpendAllowance)) labels.push("Weekly Spending Limit");

  const nonCardDebtCount = countPositiveEntries(financialConfig?.nonCardDebts, ["balance"]);
  const cardDebtCount = cards.filter((card) => hasPositiveAmount(cardBalance(card))).length;
  const debtCount = nonCardDebtCount + cardDebtCount;
  if (debtCount > 0) labels.push(`${debtCount} Debt Balance${debtCount === 1 ? "" : "s"}`);

  const activeRenewalCount = renewals.filter((renewal) => (
    Boolean(renewal) &&
    !renewal.isCancelled &&
    !renewal.archivedAt &&
    !renewal.isExpired &&
    hasPositiveAmount(renewal.amount)
  )).length;
  if (activeRenewalCount > 0) labels.push(`${activeRenewalCount} Recurring Cost${activeRenewalCount === 1 ? "" : "s"}`);
  if (cards.length > 0) labels.push(`${cards.length} Card${cards.length === 1 ? "" : "s"}`);
  if (hasPositiveAmount(financialConfig?.emergencyFloor) || hasPositiveAmount(financialConfig?.checkingBuffer)) {
    labels.push("Checking Floor");
  }
  if (countPositiveEntries(financialConfig?.savingsGoals, ["targetAmount", "target"]) > 0) {
    labels.push("Savings Goal");
  }
  return labels;
}

export function buildSetupReceipt(inputs: YourPlanInputs): SetupReceipt {
  const items = buildPreviewItems(inputs);
  const definitions = getIntentDefinitions(inputs.profile);
  const selectedGoals = definitions.filter((definition) => definition.id !== "explore");
  const receiptDefinitions = selectedGoals.length > 0
    ? selectedGoals
    : definitions.length > 0
      ? definitions
      : [INTENTS.explore];
  const goals = receiptDefinitions.map(({ id, label, glyph }) => ({ id, label, glyph }));
  const focusIds = selectedGoals.map((definition) => definition.id);
  const selectedFocusId = inputs.selectedActionId && focusIds.includes(inputs.selectedActionId)
    ? inputs.selectedActionId
    : focusIds[0] ?? null;
  const startingPriority = buildStartingPriority(inputs, focusIds, selectedFocusId);
  const previewQuality = assessPlanPreviewQuality(items);

  return {
    goals,
    includedDetails: buildIncludedDetailLabels(inputs),
    startingPriority,
    selectedFocusId,
    quality: startingPriority
      ? {
          ...previewQuality,
          personalValueCount: Math.max(1, previewQuality.personalValueCount),
          personalValueReady: true,
        }
      : previewQuality,
  };
}
