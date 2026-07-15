import type { CatalystCashConfig } from "../types/index.js";

type DemoFinancialConfigSnapshot = Partial<CatalystCashConfig> & Record<string, unknown>;
type ReplaceFinancialConfigAction = { type: "REPLACE"; payload: CatalystCashConfig };
type DemoRecord = { id?: string | null } | null | undefined;
type DemoAuditRecord = { isTest?: boolean; isDemoHistory?: boolean } | null | undefined;

const DEMO_GUARDED_DB_KEYS = new Set([
  "audit-history",
  "bank-accounts",
  "budget-lines-v2",
  "card-portfolio",
  "challenge-stats",
  "cw-active-offers",
  "cw-card-incentives",
  "cw-signup-bonuses",
  "cw-used-caps",
  "current-audit",
  "current-debts",
  "financial-config",
  "move-states",
  "loyalty-programs",
  "plaid-transactions",
  "renewals",
  "trend-context",
  "unlocked-badges",
  "weekly-challenge",
]);

let demoPersistenceGuardActive = false;
let demoPersistenceBypassDepth = 0;

export interface DemoFinancialConfigState extends Partial<CatalystCashConfig> {
  isDemoConfig?: boolean;
  _demoStage?: string;
  _demoPlanBaseline?: unknown;
  _preDemoSnapshot?: DemoFinancialConfigSnapshot;
  _preDemoPortfolioSnapshot?: unknown;
}

const DEMO_ONLY_FINANCIAL_CONFIG_KEYS = [
  "isDemoConfig",
  "_demoStage",
  "_demoPlanBaseline",
  "_preDemoSnapshot",
  "_preDemoPortfolioSnapshot",
] as const;

export function buildPreDemoFinancialConfigRestoreAction(
  financialConfig: DemoFinancialConfigState,
): ReplaceFinancialConfigAction | null {
  if (!financialConfig.isDemoConfig || !financialConfig._preDemoSnapshot) return null;
  const restored = { ...financialConfig._preDemoSnapshot };
  for (const key of DEMO_ONLY_FINANCIAL_CONFIG_KEYS) {
    delete restored[key];
  }
  return { type: "REPLACE", payload: restored as CatalystCashConfig };
}

export function isDemoFinancialConfig(financialConfig: unknown): boolean {
  return Boolean((financialConfig as DemoFinancialConfigState | null | undefined)?.isDemoConfig);
}

export function isDemoAuditRecord(audit: DemoAuditRecord): boolean {
  return Boolean(audit?.isTest || audit?.isDemoHistory);
}

export function isDemoRecord(record: DemoRecord): boolean {
  return String(record?.id || "").startsWith("demo-");
}

export function hasDemoRecords(records: unknown): boolean {
  return Array.isArray(records) && records.some((record) => isDemoRecord(record as DemoRecord));
}

export function stripDemoRecords<T extends DemoRecord>(records: T[] | null | undefined): T[] {
  return Array.isArray(records) ? records.filter((record) => !isDemoRecord(record)) : [];
}

export function setDemoPersistenceGuardActive(active: boolean): void {
  demoPersistenceGuardActive = active;
}

export async function withDemoPersistenceBypass<T>(action: () => T | Promise<T>): Promise<T> {
  demoPersistenceBypassDepth += 1;
  try {
    return await action();
  } finally {
    demoPersistenceBypassDepth = Math.max(0, demoPersistenceBypassDepth - 1);
  }
}

export function shouldBlockDemoDbSet(key: string, value: unknown): boolean {
  if (demoPersistenceBypassDepth > 0) return false;
  if (!DEMO_GUARDED_DB_KEYS.has(key)) return false;
  if (demoPersistenceGuardActive) return true;
  if (key === "financial-config") return isDemoFinancialConfig(value);
  if (key === "current-audit") return isDemoAuditRecord(value as DemoAuditRecord);
  if (key === "audit-history") {
    return Array.isArray(value) && value.some((audit) => isDemoAuditRecord(audit as DemoAuditRecord));
  }
  if (key === "card-portfolio" || key === "bank-accounts" || key === "renewals") {
    return hasDemoRecords(value);
  }
  if (key === "plaid-transactions") {
    const transactions = (value as { transactions?: unknown } | null | undefined)?.transactions ?? value;
    return hasDemoRecords(transactions);
  }
  return false;
}
