import {
  buildCategorizationAggregate,
  normalizeCategorizationAggregate,
} from "../../shared/categorizationMetrics.js";
import { db } from "./utils.js";

export const CATEGORIZATION_METRICS_KEY = "categorization-quality-metrics";

export async function recordCategorizationSnapshot(
  baseTransactions = [],
  categorizedTransactions = baseTransactions,
  store = db,
  recordedAt = new Date().toISOString()
) {
  const aggregate = {
    ...buildCategorizationAggregate(baseTransactions, categorizedTransactions),
    recordedAt,
  };
  await store.set(CATEGORIZATION_METRICS_KEY, aggregate);
  return aggregate;
}

export async function loadCategorizationSnapshot(store = db) {
  try {
    return normalizeCategorizationAggregate(await store.get(CATEGORIZATION_METRICS_KEY));
  } catch {
    return normalizeCategorizationAggregate(null);
  }
}
