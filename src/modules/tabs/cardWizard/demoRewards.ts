import { buildDemoRewardArtifacts, buildDemoTransactions } from "../../demoScenario.js";
import { getHydratedStoredTransactions } from "../../storedTransactions.js";

export function isDemoRewardsFinancialConfig(financialConfig: unknown) {
  return Boolean((financialConfig as { isDemoConfig?: boolean } | null | undefined)?.isDemoConfig);
}

export function buildDemoRewardTransactionsForConfig(financialConfig: unknown, referenceDate = new Date()) {
  if (!isDemoRewardsFinancialConfig(financialConfig)) return null;
  const demoStage = String((financialConfig as { _demoStage?: string } | null | undefined)?._demoStage || "everyday_momentum");
  return buildDemoTransactions(referenceDate, demoStage).filter((transaction) => {
    if (!transaction?.linkedCardId || transaction.isCredit) return false;
    const category = String(transaction.category || "").toLowerCase();
    return !["payments", "payment", "transfer", "income", "interest"].includes(category);
  });
}

export function buildDemoRewardArtifactsForConfig(financialConfig: unknown, referenceDate = new Date()) {
  if (!isDemoRewardsFinancialConfig(financialConfig)) return null;
  const demoStage = String((financialConfig as { _demoStage?: string } | null | undefined)?._demoStage || "everyday_momentum");
  return buildDemoRewardArtifacts(referenceDate, demoStage);
}

export async function getRewardTransactionsForMode({
  financialConfig,
  referenceDate = new Date(),
  loadStoredTransactions = getHydratedStoredTransactions,
}: {
  financialConfig: unknown;
  referenceDate?: Date;
  loadStoredTransactions?: typeof getHydratedStoredTransactions;
}) {
  const demoTransactions = buildDemoRewardTransactionsForConfig(financialConfig, referenceDate);
  if (demoTransactions) {
    return { source: "demo" as const, data: demoTransactions };
  }
  const stored = await loadStoredTransactions();
  return { source: "stored" as const, data: stored.data || [] };
}
