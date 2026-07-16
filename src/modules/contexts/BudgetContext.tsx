import type { ReactNode } from "react";
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { PayFrequency, Renewal } from "../../types/index.js";
import { useSettings } from "./SettingsContext.js";
import { usePortfolio } from "./PortfolioContext.js";
import { computeBudgetStatus, computeCycleIncome, suggestLinesFromAudit, suggestLinesFromRenewals } from "../budgetEngine.js";
import { normalizeBudgetLines } from "../budgetBuckets.js";
import { log } from "../logger.js";
import { db } from "../utils.js";
import { hydrateStorageWithRetry } from "./storageHydration.js";

type BudgetBucket = "bills" | "needs" | "wants" | "savings";

export interface BudgetLine {
  id: string;
  name: string;
  amount: number;
  bucket: BudgetBucket;
  icon: string;
  isAuto?: boolean;
  needsReview?: boolean;
}

interface BudgetContextValue {
  lines: BudgetLine[];
  cycleIncome: number;
  addLine: (line: Omit<BudgetLine, "id">) => Promise<void>;
  updateLine: (id: string, patch: Partial<BudgetLine>) => Promise<void>;
  deleteLine: (id: string) => Promise<void>;
  suggestFromAudit: (auditCategories: Record<string, { total?: number }> | null, options?: { renewals?: Renewal[] }) => Promise<void>;
  syncFromCurrentExpenses: (auditCategories: Record<string, { total?: number }> | null, options?: { renewals?: Renewal[] }) => Promise<void>;
  clearBudget: () => Promise<void>;
  totalBills: number;
  totalNeeds: number;
  totalWants: number;
  totalSavings: number;
  totalAssigned: number;
  readyToAssign: number;
  isBudgetReady: boolean;
  setDemoBudgetInputs: (inputs: DemoBudgetInputs | null) => void;
}

type AuditCategories = Record<string, { total?: number }>;

interface DemoBudgetInputs {
  currentAuditCategories?: AuditCategories | null;
  isDemoBudget?: boolean;
}

interface BudgetProviderProps extends DemoBudgetInputs { children?: ReactNode; }

const BudgetContext = createContext<BudgetContextValue | null>(null);
const DB_KEY = "budget-lines-v2";

function normalizeLineNameKey(value: string) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function buildCurrentExpenseSuggestions(
  auditCategories: Record<string, { total?: number }> | null,
  renewals: Renewal[] | undefined,
  payFrequency: PayFrequency | undefined
) {
  const normalizedPayFrequency = payFrequency || "monthly";
  const suggestions = [
    ...(suggestLinesFromRenewals(renewals || [], normalizedPayFrequency) as BudgetLine[]),
    ...(suggestLinesFromAudit(auditCategories || {}, normalizedPayFrequency) as BudgetLine[]),
  ];
  const seen = new Set<string>();
  return suggestions.filter((line) => {
    const nameKey = normalizeLineNameKey(line.name);
    if (!nameKey || seen.has(nameKey)) return false;
    seen.add(nameKey);
    return true;
  });
}

function monthsUntil(targetDate?: string) {
  const parsed = targetDate ? new Date(`${targetDate}T12:00:00`) : null;
  if (!parsed || !Number.isFinite(parsed.getTime())) return 12;
  const days = (parsed.getTime() - Date.now()) / 86400000;
  return Math.max(1, days / 30.436875);
}

function buildSavingsGoalLine(savingsGoals: unknown, payFrequency: PayFrequency | undefined): BudgetLine[] {
  if (!Array.isArray(savingsGoals) || savingsGoals.length === 0) return [];
  const monthlyTarget = savingsGoals.reduce((sum, goal) => {
    if (!goal || typeof goal !== "object") return sum;
    const targetAmount = Number((goal as { targetAmount?: number; target?: number }).targetAmount ?? (goal as { target?: number }).target) || 0;
    const currentAmount = Number((goal as { currentAmount?: number; saved?: number }).currentAmount ?? (goal as { saved?: number }).saved) || 0;
    const remaining = Math.max(0, targetAmount - currentAmount);
    if (remaining <= 0) return sum;
    return sum + remaining / monthsUntil((goal as { targetDate?: string }).targetDate);
  }, 0);
  if (monthlyTarget <= 0) return [];
  const perCycle = Math.round((monthlyTarget / (payFrequency === "weekly" ? 52 / 12 : payFrequency === "bi-weekly" ? 26 / 12 : payFrequency === "semi-monthly" ? 2 : 1)) * 100) / 100; // exact cycles, matches budgetEngine
  if (perCycle <= 0) return [];
  return [{
    id: "demo-savings-goals",
    name: "Savings goals",
    amount: perCycle,
    bucket: "savings",
    icon: "🎯",
    isAuto: true,
  }];
}

export function deriveDemoBudgetLines({
  auditCategories,
  renewals,
  savingsGoals,
  payFrequency,
}: {
  auditCategories?: AuditCategories | null;
  renewals?: Renewal[];
  savingsGoals?: unknown;
  payFrequency?: PayFrequency;
}): BudgetLine[] {
  return [
    ...buildCurrentExpenseSuggestions(auditCategories || {}, renewals || [], payFrequency),
    ...buildSavingsGoalLine(savingsGoals, payFrequency),
  ];
}

export function BudgetProvider({ children, currentAuditCategories, isDemoBudget }: BudgetProviderProps) {
  const { financialConfig } = useSettings();
  const { renewals } = usePortfolio();
  const [persistedLines, setPersistedLines] = useState<BudgetLine[]>([]);
  const [demoBudgetInputs, setDemoBudgetInputs] = useState<DemoBudgetInputs | null>(null);
  const [isBudgetReady, setIsBudgetReady] = useState(false);

  const configIsDemoBudget = Boolean((financialConfig as { isDemoConfig?: boolean } | null | undefined)?.isDemoConfig);
  const effectiveIsDemoBudget = Boolean(isDemoBudget ?? demoBudgetInputs?.isDemoBudget ?? configIsDemoBudget);
  const effectiveAuditCategories = currentAuditCategories ?? demoBudgetInputs?.currentAuditCategories ?? null;
  const demoLines = useMemo(
    () => deriveDemoBudgetLines({
      auditCategories: effectiveAuditCategories,
      renewals,
      savingsGoals: financialConfig?.savingsGoals,
      payFrequency: financialConfig?.payFrequency,
    }),
    [effectiveAuditCategories, financialConfig?.payFrequency, financialConfig?.savingsGoals, renewals]
  );
  const lines = effectiveIsDemoBudget ? demoLines : persistedLines;
  const cycleIncome = computeCycleIncome(financialConfig) as number;
  const status = useMemo(() => computeBudgetStatus(lines, cycleIncome) as {
    totalBills: number; totalNeeds: number; totalWants: number; totalSavings: number;
    totalAssigned: number; readyToAssign: number;
  }, [lines, cycleIncome]);

  useEffect(() => {
    if (effectiveIsDemoBudget) {
      setIsBudgetReady(true);
      return undefined;
    }
    let cancelled = false;
    (async () => {
      try {
        await hydrateStorageWithRetry(async () => {
          const saved = (await db.get(DB_KEY)) as BudgetLine[] | null;
          const normalized = normalizeBudgetLines(saved);
          if (cancelled) return;
          setPersistedLines(normalized.lines as BudgetLine[]);
          if (normalized.changed) {
            await db.set(DB_KEY, normalized.lines);
          }
        });
        if (!cancelled) setIsBudgetReady(true);
      } catch (error) {
        void log.error("budget", "Budget state remained unavailable after hydration retries", error);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [effectiveIsDemoBudget]);

  const persist = useCallback(async (next: BudgetLine[]) => {
    if (effectiveIsDemoBudget) return;
    const normalized = normalizeBudgetLines(next);
    setPersistedLines(normalized.lines as BudgetLine[]);
    await db.set(DB_KEY, normalized.lines);
  }, [effectiveIsDemoBudget]);

  const addLine = useCallback(async (line: Omit<BudgetLine, "id">) => {
    const next = [...lines, { ...line, id: `line-${Date.now()}-${Math.random().toString(36).slice(2)}` }];
    await persist(next);
  }, [lines, persist]);

  const updateLine = useCallback(async (id: string, patch: Partial<BudgetLine>) => {
    const next = lines.map(l => l.id === id ? { ...l, ...patch } : l);
    await persist(next);
  }, [lines, persist]);

  const deleteLine = useCallback(async (id: string) => {
    await persist(lines.filter(l => l.id !== id));
  }, [lines, persist]);

  const suggestFromAudit = useCallback(async (auditCategories: Record<string, { total?: number }> | null, options?: { renewals?: Renewal[] }) => {
    const existingNames = new Set(lines.map(line => normalizeLineNameKey(line.name)));
    const mergedSuggestions = buildCurrentExpenseSuggestions(auditCategories, options?.renewals, financialConfig.payFrequency);
    const nextNames = new Set(existingNames);
    const newLines = mergedSuggestions.filter((line) => {
      const nameKey = normalizeLineNameKey(line.name);
      if (!nameKey || nextNames.has(nameKey)) return false;
      nextNames.add(nameKey);
      return true;
    });
    if (newLines.length > 0) await persist([...lines, ...newLines]);
  }, [lines, persist, financialConfig.payFrequency]);

  const syncFromCurrentExpenses = useCallback(async (auditCategories: Record<string, { total?: number }> | null, options?: { renewals?: Renewal[] }) => {
    await persist(buildCurrentExpenseSuggestions(auditCategories, options?.renewals, financialConfig.payFrequency));
  }, [persist, financialConfig.payFrequency]);

  const clearBudget = useCallback(async () => {
    await persist([]);
  }, [persist]);

  const value = useMemo<BudgetContextValue>(() => ({
    lines,
    cycleIncome,
    addLine, updateLine, deleteLine, suggestFromAudit, syncFromCurrentExpenses, clearBudget,
    ...status,
    isBudgetReady,
    setDemoBudgetInputs,
  }), [lines, cycleIncome, addLine, updateLine, deleteLine, suggestFromAudit, syncFromCurrentExpenses, clearBudget, status, isBudgetReady]);

  return (
    <BudgetContext.Provider value={value}>
      {children}
    </BudgetContext.Provider>
  );
}

export function useBudget(): BudgetContextValue {
  const ctx = useContext(BudgetContext);
  if (!ctx) throw new Error("useBudget must be used within a BudgetProvider");
  return ctx;
}
