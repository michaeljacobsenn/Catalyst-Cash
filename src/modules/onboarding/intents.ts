import type { CatalystCashConfig, MoneyFeeling, OnboardingProfile, Renewal, UserIntentId } from "../../types/index.js";
import type { PlanPreviewInputs, PlanPreviewItem } from "../dashboard/yourPlanModel.js";
import type { ProUnlockGroup } from "../tabs/proPaywall/copy.js";
import {
  INTENT_LABELS as SHARED_INTENT_LABELS,
  MONEY_FEELING_LABELS as SHARED_MONEY_FEELING_LABELS,
} from "../../../shared/onboardingIntentLabels.js";
import { projectDebtPayoff } from "../engine.js";

export type WizardModuleId = "debts" | "subscriptions" | "cards" | "safety" | "wealth";

export type { PlanPreviewInputs, PlanPreviewItem } from "../dashboard/yourPlanModel.js";

export interface IntentChecklistStep {
  id: string;
  title: string;
  desc: string;
  doneWhen: "debts" | "renewals" | "cards" | "safety" | "income" | "wealth" | "savingsGoal";
  settingsHighlight?: string;
}

export interface IntentDefinition {
  id: UserIntentId;
  label: string;
  sub: string;
  glyph: string;
  modules: WizardModuleId[];
  promptLine: string;
  planPreview: (inputs: PlanPreviewInputs) => PlanPreviewItem | null;
  checklistSteps: IntentChecklistStep[];
  notificationCopy: {
    title: string;
    body: string;
    winback: { title: string; body: string };
    payday: { title: string; body: string };
  };
  dashboardPriority: string[];
  personalRuleSeed: string;
  paywallGroupOrder?: ProUnlockGroup[];
  paywallHighlight?: string;
}

export const INTENT_LABELS: Record<UserIntentId, string> = SHARED_INTENT_LABELS;

export const MONEY_FEELING_LABELS: Record<MoneyFeeling, string> = SHARED_MONEY_FEELING_LABELS;

export const MONEY_FEELING_RULE_SEEDS: Record<MoneyFeeling, string> = {
  stressed: "Use a calm tone and prioritize safety, minimum viable actions, and small wins before optimization.",
  treading_water: "Prioritize cash-flow stability, bill timing, and changes that prevent backsliding.",
  stable: "Balance safety with steady progress toward the stated goals.",
  optimizing: "Assume the user wants tradeoffs, ranking, and efficient next moves after safety checks pass.",
};

function sumRenewalsMonthly(renewals: Renewal[] = []) {
  return renewals.reduce((sum, renewal) => {
    if (!renewal || renewal.isCancelled || renewal.archivedAt || renewal.isExpired) return sum;
    const amount = Number(renewal.amount) || 0;
    const interval = Math.max(1, Number(renewal.interval) || 1);
    const unit = String(renewal.intervalUnit || "months").toLowerCase();
    if (unit.startsWith("year")) return sum + amount / (interval * 12);
    if (unit.startsWith("week")) return sum + (amount * 4.348125) / interval;
    if (unit.startsWith("day")) return sum + (amount * 30.436875) / interval;
    if (unit === "one-time") return sum;
    return sum + amount / interval;
  }, 0);
}

function firstPositive(values: unknown[]) {
  for (const value of values) {
    const numeric = Number(value);
    if (Number.isFinite(numeric) && numeric > 0) return numeric;
  }
  return 0;
}

function estimateWeeklySurplus(financialConfig?: Partial<CatalystCashConfig> | null) {
  const cycleNet = firstPositive([
    financialConfig?.paycheckStandard,
    financialConfig?.averagePaycheck,
    financialConfig?.commissionBasePaycheck,
  ]);
  const payFrequency = financialConfig?.payFrequency || "bi-weekly";
  const weeklyIncome =
    payFrequency === "weekly" ? cycleNet
    : payFrequency === "semi-monthly" ? (cycleNet * 24) / 52
    : payFrequency === "monthly" ? (cycleNet * 12) / 52
    : cycleNet / 2;
  const allowance = Number(financialConfig?.weeklySpendAllowance) || 0;
  return Math.max(0, weeklyIncome - allowance);
}

function money(value: number) {
  if (!Number.isFinite(value)) return "$0";
  return `$${Math.round(value).toLocaleString()}`;
}

function countDebts(financialConfig?: Partial<CatalystCashConfig> | null) {
  return Array.isArray(financialConfig?.nonCardDebts) ? financialConfig.nonCardDebts.filter((debt) => Number(debt?.balance) > 0).length : 0;
}

function monthYear(isoDate?: string | null) {
  if (!isoDate) return null;
  const date = new Date(`${isoDate}T12:00:00Z`);
  if (!Number.isFinite(date.getTime())) return null;
  return date.toLocaleDateString(undefined, { month: "short", year: "numeric", timeZone: "UTC" });
}

export const INTENTS: Record<UserIntentId, IntentDefinition> = {
  escape_debt: {
    id: "escape_debt",
    label: INTENT_LABELS.escape_debt,
    sub: "Build a payoff plan that protects cash first.",
    glyph: "📉",
    modules: ["debts"],
    promptLine: "User's stated top goal includes getting out of debt.",
    planPreview: ({ financialConfig, cards = [], today }) => {
      const nonCardDebts = Array.isArray(financialConfig?.nonCardDebts) ? financialConfig.nonCardDebts : [];
      const payoffDebts = [
        ...nonCardDebts.map((debt) => ({
          name: debt?.name || "Debt",
          balance: Number(debt?.balance) || 0,
          apr: Number(debt?.apr) || Number(financialConfig?.defaultAPR) || 0,
          minPayment: Number(debt?.minPayment ?? debt?.minimum) || 0,
        })),
        ...cards.map((card) => ({
          name: card?.name || "Card",
          balance: Number(card?._plaidBalance ?? card?.balance) || 0,
          apr: Number(card?.apr) || Number(financialConfig?.defaultAPR) || 0,
          minPayment: Number(card?.minPayment) || 0,
          hasPromoApr: Boolean(card?.hasPromoApr),
          promoAprExp: card?.promoAprExp,
        })),
      ].filter((debt) => debt.balance > 0);
      const total = payoffDebts.reduce((sum, debt) => sum + Math.max(0, Number(debt?.balance) || 0), 0);
      if (total <= 0) {
        return { id: "escape_debt", title: "Debt plan", body: "Add balances when you are ready and Catalyst will rank payoff moves by cash safety and APR." };
      }
      const extraMonthly = estimateWeeklySurplus(financialConfig) * 4.348125;
      const projection = projectDebtPayoff(payoffDebts, extraMonthly, today, Number(financialConfig?.defaultAPR) || 0);
      const payoffMonth = monthYear(projection.debtFreeDate);
      if (payoffMonth) {
        return {
          id: "escape_debt",
          title: "Debt-free estimate",
          metric: payoffMonth,
          body: `${money(total)} across ${payoffDebts.length} balance${payoffDebts.length === 1 ? "" : "s"} at the current setup pace.`,
          footnote: "Estimate - refined by your first audit.",
          numeric: true,
        };
      }
      return {
        id: "escape_debt",
        title: "Debt plan",
        metric: money(total),
        body: `${countDebts(financialConfig)} debt${countDebts(financialConfig) === 1 ? "" : "s"} ready for payoff planning. Your first audit refines the order and surplus.`,
        footnote: "Estimate - refined by your first audit.",
        numeric: true,
      };
    },
    checklistSteps: [{ id: "intent-debts", title: "Add your debts", desc: "Balances, APRs, and minimums unlock payoff timing.", doneWhen: "debts" }],
    notificationCopy: {
      title: "Keep the payoff plan warm",
      body: "Catalyst can nudge you before minimums and surplus windows pass.",
      winback: { title: "Return to your payoff plan", body: "Your debt plan is ready for another focused check-in." },
      payday: { title: "Payday payoff check-in", body: "Open Catalyst to review the safest next move for your debt goal." },
    },
    dashboardPriority: ["yourPlan", "freedomScore", "safety", "setupChecklist", "insights"],
    personalRuleSeed: "Prioritize debt payoff after protecting minimum cash and required bills.",
    paywallGroupOrder: ["audit", "negotiation", "privacy", "rewards", "other"],
    paywallHighlight: "Best if you want Pro to keep debt moves ordered by cash safety first.",
  },
  stop_paycheck_cycle: {
    id: "stop_paycheck_cycle",
    label: INTENT_LABELS.stop_paycheck_cycle,
    sub: "See runway, bills, and buffer before payday pressure hits.",
    glyph: "⏳",
    modules: ["debts", "safety"],
    promptLine: "User wants to stop living paycheck to paycheck.",
    planPreview: ({ financialConfig }) => {
      const floor = Number(financialConfig?.emergencyFloor) || 0;
      const allowance = Number(financialConfig?.weeklySpendAllowance) || 0;
      if (floor <= 0 && allowance <= 0) return { id: "stop_paycheck_cycle", title: "Runway plan", body: "Set a weekly spending limit and cash floor so Catalyst can spot pressure before payday." };
      const protectedCash = floor + allowance;
      return { id: "stop_paycheck_cycle", title: "Runway plan", metric: money(protectedCash), body: "Protected cash target set for the weeks between paydays.", footnote: "Estimate - refined by your first audit.", numeric: true };
    },
    checklistSteps: [{ id: "intent-safety", title: "Set a cash buffer", desc: "A floor and buffer make paycheck timing less brittle.", doneWhen: "safety", settingsHighlight: "finance-liquid-cash-floor" }],
    notificationCopy: {
      title: "Catch cash pressure early",
      body: "Catalyst can remind you before bills and payday timing squeeze your buffer.",
      winback: { title: "Check your cash runway", body: "Your runway plan is ready for a quick timing check." },
      payday: { title: "Payday runway check-in", body: "Open Catalyst to protect your buffer before the next bill cycle." },
    },
    dashboardPriority: ["yourPlan", "safety", "dailyBrief", "setupChecklist", "overview"],
    personalRuleSeed: "Prioritize paycheck runway, bill timing, and preserving the cash floor before optimization.",
    paywallGroupOrder: ["audit", "negotiation", "privacy", "rewards", "other"],
    paywallHighlight: "Best if paycheck timing and bill pressure are what you need Pro to watch.",
  },
  cut_subscriptions: {
    id: "cut_subscriptions",
    label: INTENT_LABELS.cut_subscriptions,
    sub: "Track recurring costs and flag leaks in the first audit.",
    glyph: "🔁",
    modules: ["subscriptions"],
    promptLine: "User wants to cut subscriptions and recurring bills.",
    planPreview: ({ renewals }) => {
      const monthly = sumRenewalsMonthly(renewals);
      if (monthly <= 0) return { id: "cut_subscriptions", title: "Recurring-cost plan", body: "Add a few subscriptions so Catalyst can flag price hikes, duplicates, and easy cancels." };
      return { id: "cut_subscriptions", title: "Recurring-cost plan", metric: `${money(monthly)}/mo`, body: `You are tracking about ${money(monthly * 12)}/year of recurring costs.`, footnote: "Estimate - refined by your first audit.", numeric: true };
    },
    checklistSteps: [{ id: "intent-renewals", title: "Add your subscriptions", desc: "Streaming, apps, insurance, and bills reveal recurring-cost leaks.", doneWhen: "renewals" }],
    notificationCopy: {
      title: "Do not let bills drift",
      body: "Catalyst can remind you before renewal dates and price changes sneak by.",
      winback: { title: "Review recurring costs", body: "Your recurring-cost plan is ready for another quick review." },
      payday: { title: "Payday bill check-in", body: "Open Catalyst to review recurring costs while cash timing is fresh." },
    },
    dashboardPriority: ["yourPlan", "valueProof", "opportunities", "dailyBrief", "setupChecklist"],
    personalRuleSeed: "Actively look for recurring-cost leaks, duplicate services, and negotiable bills.",
    paywallGroupOrder: ["negotiation", "audit", "rewards", "privacy", "other"],
    paywallHighlight: "Best if recurring costs are the leak you want Pro to keep attacking.",
  },
  maximize_rewards: {
    id: "maximize_rewards",
    label: INTENT_LABELS.maximize_rewards,
    sub: "Track cards so audits can rank missed rewards and annual-fee risk.",
    glyph: "💳",
    modules: ["cards"],
    promptLine: "User wants to get more from credit cards and rewards.",
    planPreview: ({ cards }) => {
      const count = Array.isArray(cards) ? cards.length : 0;
      if (count <= 0) return { id: "maximize_rewards", title: "Rewards plan", body: "Add your main cards or link Plaid so Catalyst can rank reward gaps." };
      return { id: "maximize_rewards", title: "Rewards plan", metric: `${count} card${count === 1 ? "" : "s"}`, body: "Your first audit ranks reward gaps, card fit, and annual-fee risk.", numeric: true };
    },
    checklistSteps: [{ id: "intent-cards", title: "Add your cards", desc: "Cards unlock rewards guidance and annual-fee tracking.", doneWhen: "cards" }],
    notificationCopy: {
      title: "Catch reward gaps",
      body: "Catalyst can remind you when a better card or expiring bonus needs attention.",
      winback: { title: "Review your rewards plan", body: "Your card strategy is ready for another quick check." },
      payday: { title: "Payday rewards check-in", body: "Open Catalyst to review card fit after cash safety checks." },
    },
    dashboardPriority: ["yourPlan", "opportunities", "valueProof", "setupChecklist", "insights"],
    personalRuleSeed: "Consider rewards only after cash safety and debt risk are accounted for.",
    paywallGroupOrder: ["rewards", "audit", "negotiation", "privacy", "other"],
    paywallHighlight: "Best if card fit and missed rewards are what you want Pro to keep ranking.",
  },
  build_savings: {
    id: "build_savings",
    label: INTENT_LABELS.build_savings,
    sub: "Aim at an emergency fund or a named goal.",
    glyph: "🎯",
    modules: ["safety"],
    promptLine: "User wants to build savings or an emergency fund.",
    planPreview: ({ financialConfig }) => {
      const weeklySurplus = estimateWeeklySurplus(financialConfig);
      const target = Number(financialConfig?.savingsGoals?.[0]?.targetAmount ?? financialConfig?.savingsGoals?.[0]?.target ?? financialConfig?.emergencyReserveTarget) || 0;
      if (weeklySurplus <= 0 || target <= 0) return { id: "build_savings", title: "Savings plan", body: "Add a goal and weekly surplus so Catalyst can estimate the path." };
      const weeks = Math.ceil(target / weeklySurplus);
      return { id: "build_savings", title: "Savings plan", metric: `${weeks} week${weeks === 1 ? "" : "s"}`, body: `At the current setup pace, ${money(target)} is the first target.`, footnote: "Estimate - refined by your first audit.", numeric: true };
    },
    checklistSteps: [{ id: "intent-savings-goal", title: "Add a savings goal", desc: "A target turns surplus into a visible plan.", doneWhen: "savingsGoal", settingsHighlight: "finance-liquid-cash-floor" }],
    notificationCopy: {
      title: "Keep the savings streak alive",
      body: "Catalyst can nudge you when surplus is available for your goal.",
      winback: { title: "Return to your savings plan", body: "Your savings path is ready for a quick progress check." },
      payday: { title: "Payday savings check-in", body: "Open Catalyst to review safe progress toward your savings goal." },
    },
    dashboardPriority: ["yourPlan", "safety", "overview", "dailyBrief", "setupChecklist"],
    personalRuleSeed: "Protect emergency savings and named savings goals before lower-priority spending.",
    paywallGroupOrder: ["audit", "privacy", "negotiation", "rewards", "other"],
    paywallHighlight: "Best if you want Pro to keep savings goals visible before money drifts.",
  },
  grow_wealth: {
    id: "grow_wealth",
    label: INTENT_LABELS.grow_wealth,
    sub: "Track retirement, side income, and big future purchases.",
    glyph: "📈",
    modules: ["wealth"],
    promptLine: "User wants to grow long-term wealth or pursue financial independence.",
    planPreview: ({ financialConfig }) => {
      const tracked = [financialConfig?.track401k, financialConfig?.trackRothContributions, financialConfig?.trackHSA, financialConfig?.trackCrypto].filter(Boolean).length;
      if (tracked <= 0) return { id: "grow_wealth", title: "Wealth plan", body: "Add retirement or investing targets so Catalyst can balance growth against safety." };
      return { id: "grow_wealth", title: "Wealth plan", metric: `${tracked} track${tracked === 1 ? "" : "s"}`, body: "Contribution targets are ready for tax-aware and long-term planning.", numeric: true };
    },
    checklistSteps: [{ id: "intent-wealth", title: "Add wealth targets", desc: "Retirement and income sources improve long-term tradeoffs.", doneWhen: "wealth" }],
    notificationCopy: {
      title: "Do not miss compounding windows",
      body: "Catalyst can remind you when investing capacity appears after safety checks pass.",
      winback: { title: "Review your wealth plan", body: "Your long-term plan is ready for another focused check-in." },
      payday: { title: "Payday wealth check-in", body: "Open Catalyst to review investing capacity after safety checks." },
    },
    dashboardPriority: ["yourPlan", "overview", "freedomScore", "dailyBrief", "insights"],
    personalRuleSeed: "After safety and debt checks, rank investing moves by tax advantage and compounding value.",
    paywallGroupOrder: ["audit", "privacy", "rewards", "negotiation", "other"],
    paywallHighlight: "Best if you want Pro to weigh growth moves against safety before you act.",
  },
  explore: {
    id: "explore",
    label: INTENT_LABELS.explore,
    sub: "Keep setup light and learn from the first audit.",
    glyph: "🧭",
    modules: [],
    promptLine: "User is exploring and may need lightweight, low-pressure guidance.",
    planPreview: () => ({ id: "explore", title: "Starter plan", body: "Run a first audit, then Catalyst will show which setup detail is worth adding next." }),
    checklistSteps: [],
    notificationCopy: {
      title: "Try one helpful check-in",
      body: "Catalyst can send lightweight reminders while you decide how deep to go.",
      winback: { title: "Pick up where you left off", body: "Your saved setup is ready whenever you want another look." },
      payday: { title: "Payday check-in", body: "Open Catalyst to refresh your Money Snapshot when you are ready." },
    },
    dashboardPriority: ["setupChecklist", "dailyBrief", "overview"],
    personalRuleSeed: "Keep guidance lightweight, explain tradeoffs plainly, and suggest the smallest useful next step.",
  },
};

export const INTENT_ORDER = Object.keys(INTENTS) as UserIntentId[];

export function getPrimaryIntent(profile?: { intents?: UserIntentId[] | null } | null): UserIntentId | null {
  const primary = profile?.intents?.[0];
  return primary && INTENTS[primary] ? primary : null;
}

export function getIntentDefinitions(profile?: { intents?: UserIntentId[] | null } | null): IntentDefinition[] {
  const seen = new Set<UserIntentId>();
  const result: IntentDefinition[] = [];
  for (const intent of profile?.intents || []) {
    if (!INTENTS[intent] || seen.has(intent)) continue;
    seen.add(intent);
    result.push(INTENTS[intent]);
  }
  return result;
}

export function getOnboardingPromptLines(profile?: OnboardingProfile | null): string[] {
  const definitions = getIntentDefinitions(profile);
  const lines = definitions.length > 0
    ? [
        `Stated Goals (ranked): ${definitions.map((definition, index) => `${index + 1}. ${definition.label}`).join("; ")}`,
        ...definitions.map((definition) => `Goal Context: ${definition.promptLine}`),
      ]
    : [];
  const moneyFeeling = profile?.moneyFeeling;
  if (moneyFeeling && MONEY_FEELING_LABELS[moneyFeeling]) {
    lines.push(`Money Feeling: ${MONEY_FEELING_LABELS[moneyFeeling]}`);
  }
  return lines;
}
