import type { BudgetLine } from "../../contexts/BudgetContext.js";

import { BUDGET_BUCKET_ORDER, DEFAULT_BUDGET_ICONS } from "../../budgetBuckets.js";
import { T } from "../../constants.js";
import { fmt } from "../../utils.js";

export type Bucket = BudgetLine["bucket"];
export const BUCKET_ORDER = BUDGET_BUCKET_ORDER as readonly Bucket[];
export const DEFAULT_ICONS = DEFAULT_BUDGET_ICONS as Record<Bucket, string>;
export type BudgetCommandCenterView = "all" | "top";
export type BudgetDetailView = "drivers" | "categories";

export function formatBudgetMoney(value: number) {
  return fmt(Number(value) || 0);
}

export function formatBudgetCompact(value: number) {
  const amount = Number(value) || 0;
  if (Math.abs(amount) >= 1000) return `$${(amount / 1000).toFixed(1)}k`;
  return `$${amount.toFixed(0)}`;
}

export function formatBudgetLineTitle(value: string) {
  const smallWords = new Set(["and", "or", "of", "the", "to", "in", "for", "with"]);
  return String(value || "")
    .trim()
    .split(/\s+/)
    .map((word, index) => {
      if (/^[A-Z0-9&.-]{2,}$/.test(word)) return word;
      const lower = word.toLowerCase();
      if (index > 0 && smallWords.has(lower)) return lower;
      return lower
        .split(/([-'])/)
        .map((part) => (/[-']/.test(part) ? part : part.charAt(0).toUpperCase() + part.slice(1)))
        .join("");
    })
    .join(" ");
}

export function normalizeBudgetLabelKey(value: string) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export type BudgetPerformanceStatus = "over" | "watch" | "on-track" | "planned";

interface BudgetPerformanceEntry {
  line: BudgetLine;
  actual: number;
  remaining: number;
  progress: number;
  status: BudgetPerformanceStatus;
  varianceMagnitude: number;
}

interface BudgetPresentationInput {
  lines: BudgetLine[];
  actualSpendByLine: Record<string, number>;
  hasAudit: boolean;
  totalAssigned: number;
  readyToAssign: number;
  cycleIncome: number;
  cycleLabel?: string;
  now?: Date;
}

export function getBudgetPerformanceStatus(line: Pick<BudgetLine, "amount" | "needsReview">, actualSpend: number, hasAudit: boolean): BudgetPerformanceStatus {
  if (!hasAudit) return "planned";
  const planned = Math.max(0, Number(line.amount) || 0);
  const actual = Math.max(0, Number(actualSpend) || 0);
  if (planned > 0 && actual > planned) return "over";
  if (line.needsReview || (planned > 0 && actual / planned >= 0.8)) return "watch";
  return "on-track";
}

export function buildBudgetPresentationModel(input: BudgetPresentationInput) {
  const now = input.now ?? new Date();
  const cycleLabel = input.cycleLabel ?? "cycle";
  const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const monthProgressPct = Math.max(0, Math.min(100, Math.round((now.getDate() / Math.max(daysInMonth, 1)) * 100)));
  const entries: BudgetPerformanceEntry[] = input.lines
    .map((line) => {
      const actual = Math.max(0, Number(input.actualSpendByLine[line.id] || 0));
      const planned = Math.max(0, Number(line.amount) || 0);
      const remaining = planned - actual;
      const progress = planned > 0 ? Math.min(actual / planned, 1) : 0;
      const status = getBudgetPerformanceStatus(line, actual, input.hasAudit);
      return {
        line,
        actual,
        remaining,
        progress,
        status,
        varianceMagnitude: Math.abs(remaining),
      };
    })
    .sort((left, right) => right.varianceMagnitude - left.varianceMagnitude);

  const groups = {
    over: entries.filter((entry) => entry.status === "over"),
    watch: entries.filter((entry) => entry.status === "watch"),
    "on-track": entries.filter((entry) => entry.status === "on-track"),
    planned: entries.filter((entry) => entry.status === "planned"),
  };
  const totalSpent = entries.reduce((sum, entry) => sum + entry.actual, 0);
  const remainingVsActual = input.totalAssigned - totalSpent;
  const topDriver = entries
    .filter((entry) => entry.actual > 0)
    .sort((left, right) => {
      const leftUrgency = left.status === "over" ? 3 : left.status === "watch" ? 2 : 1;
      const rightUrgency = right.status === "over" ? 3 : right.status === "watch" ? 2 : 1;
      if (leftUrgency !== rightUrgency) return rightUrgency - leftUrgency;
      const leftScore = left.status === "over" || left.status === "watch" ? Math.abs(left.remaining) : left.actual;
      const rightScore = right.status === "over" || right.status === "watch" ? Math.abs(right.remaining) : right.actual;
      return rightScore - leftScore;
    })[0] || null;
  const status =
    input.lines.length === 0
      ? "needs-setup"
      : groups.over.length > 0
        ? "over"
        : groups.watch.length > 0
          ? "watch"
          : input.hasAudit
            ? "on-track"
            : input.readyToAssign < 0
              ? "over-assigned"
              : "planned";
  const statusTone =
    status === "over" || status === "over-assigned"
      ? T.status.red
      : status === "watch"
        ? T.status.amber
        : status === "needs-setup"
          ? T.text.secondary
          : T.status.green;
  const statusTitle =
    status === "needs-setup"
      ? "Budget needs setup"
      : status === "over"
        ? "Over budget"
        : status === "watch"
          ? "Watchlist active"
          : status === "over-assigned"
            ? "Over-assigned"
            : status === "planned"
              ? "Plan ready"
              : "On track";
  const statusDetail =
    status === "needs-setup"
      ? "Add a few planned lines or build from bills to start seeing budget guidance."
      : status === "over"
        ? `${groups.over.length} ${groups.over.length === 1 ? "category is" : "categories are"} above plan. Start with ${groups.over[0]?.line.name || "the largest miss"}.`
        : status === "watch"
          ? `${groups.watch.length} ${groups.watch.length === 1 ? "category is" : "categories are"} close to plan. Check them before the next purchase.`
          : status === "over-assigned"
            ? `${formatBudgetMoney(Math.abs(input.readyToAssign))} more is assigned than this ${cycleLabel} cycle can cover.`
            : input.hasAudit
              ? "Current audit actuals are inside the plan. Keep watching the categories with the highest burn."
              : "Run an audit to compare this plan with actual category spending.";

  return {
    entries,
    groups,
    totalSpent,
    remainingVsActual,
    monthProgressPct,
    topDriver,
    status,
    statusTone,
    statusTitle,
    statusDetail,
    isEmpty: input.lines.length === 0,
    fundedPct: input.cycleIncome > 0 ? Math.min(140, Math.round((input.totalAssigned / input.cycleIncome) * 100)) : 0,
  };
}

