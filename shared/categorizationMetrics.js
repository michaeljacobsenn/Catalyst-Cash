export const CATEGORIZATION_METRICS_VERSION = 1;

function categoryValue(transaction) {
  return String(transaction?.category || "").trim().toLowerCase();
}

function transactionKey(transaction, index) {
  return String(transaction?.id || transaction?.transaction_id || `index:${index}`);
}

export function buildCategorizationAggregate(baseTransactions = [], categorizedTransactions = baseTransactions) {
  const base = Array.isArray(baseTransactions) ? baseTransactions : [];
  const categorized = Array.isArray(categorizedTransactions) ? categorizedTransactions : [];
  const categorizedById = new Map(
    categorized.map((transaction, index) => [transactionKey(transaction, index), transaction])
  );
  const counts = { kept: 0, corrected: 0, unassigned: 0 };

  base.forEach((transaction, index) => {
    const initialCategory = categoryValue(transaction);
    const finalTransaction = categorizedById.get(transactionKey(transaction, index)) || categorized[index] || transaction;
    const finalCategory = categoryValue(finalTransaction);
    const manuallyCorrected = Boolean(
      transaction?._categoryUserSet ||
      (finalTransaction?._categoryUserSet && finalCategory && finalCategory !== initialCategory)
    );

    if (!initialCategory) counts.unassigned += 1;
    else if (manuallyCorrected) counts.corrected += 1;
    else counts.kept += 1;
  });

  const total = counts.kept + counts.corrected + counts.unassigned;
  return {
    version: CATEGORIZATION_METRICS_VERSION,
    counts,
    total,
    hitRate: total > 0 ? counts.kept / total : null,
  };
}

export function normalizeCategorizationAggregate(value) {
  const counts = value?.counts || {};
  const kept = Math.max(0, Math.floor(Number(counts.kept) || 0));
  const corrected = Math.max(0, Math.floor(Number(counts.corrected) || 0));
  const unassigned = Math.max(0, Math.floor(Number(counts.unassigned) || 0));
  const total = kept + corrected + unassigned;
  return {
    version: CATEGORIZATION_METRICS_VERSION,
    counts: { kept, corrected, unassigned },
    total,
    hitRate: total > 0 ? kept / total : null,
    ...(typeof value?.recordedAt === "string" ? { recordedAt: value.recordedAt } : {}),
  };
}
