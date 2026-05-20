import type { CatalystCashConfig } from "../types/index.js";

type DemoFinancialConfigSnapshot = Partial<CatalystCashConfig> & Record<string, unknown>;
type ReplaceFinancialConfigAction = { type: "REPLACE"; payload: CatalystCashConfig };

export interface DemoFinancialConfigState extends Partial<CatalystCashConfig> {
  isDemoConfig?: boolean;
  _demoStage?: string;
  _preDemoSnapshot?: DemoFinancialConfigSnapshot;
  _preDemoPortfolioSnapshot?: unknown;
}

const DEMO_ONLY_FINANCIAL_CONFIG_KEYS = [
  "isDemoConfig",
  "_demoStage",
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
