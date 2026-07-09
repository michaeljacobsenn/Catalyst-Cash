import { buildCategorizationAggregate } from "../shared/categorizationMetrics.js";
import { buildDemoTransactions } from "../src/modules/demoScenario.js";

export function buildSeededDemoCategorizationBaseline(referenceDate = new Date("2026-07-09T12:00:00.000Z")) {
  const transactions = buildDemoTransactions(referenceDate);
  return {
    source: "seeded-demo-ledger",
    ...buildCategorizationAggregate(transactions, transactions),
  };
}
