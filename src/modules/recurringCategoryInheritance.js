import { detectRecurringCharges } from "../../shared/recurringDetection/index.js";

function categoryValue(transaction) {
  return String(transaction?.category || "").trim();
}

function dateValue(transaction) {
  return String(transaction?.date || "");
}

function chooseSeriesCategory(transactions) {
  const explicit = transactions
    .filter(transaction => transaction?._categoryUserSet && categoryValue(transaction))
    .sort((left, right) => dateValue(right).localeCompare(dateValue(left)));
  if (explicit.length > 0) return categoryValue(explicit[0]);

  const counts = new Map();
  for (const transaction of transactions) {
    const category = categoryValue(transaction);
    if (!category) continue;
    const current = counts.get(category.toLowerCase()) || { category, count: 0, latest: "" };
    current.count += 1;
    if (dateValue(transaction) >= current.latest) {
      current.category = category;
      current.latest = dateValue(transaction);
    }
    counts.set(category.toLowerCase(), current);
  }

  return [...counts.values()]
    .sort((left, right) => right.count - left.count || right.latest.localeCompare(left.latest))[0]?.category || "";
}

export function applyRecurringSeriesCategories(transactions = []) {
  if (!Array.isArray(transactions) || transactions.length < 2) return Array.isArray(transactions) ? transactions : [];
  const byId = new Map(
    transactions
      .map(transaction => [String(transaction?.id || transaction?.transaction_id || ""), transaction])
      .filter(([id]) => Boolean(id))
  );
  const inheritedById = new Map();

  for (const candidate of detectRecurringCharges(transactions)) {
    const members = (candidate.transactionIds || []).map(id => byId.get(String(id))).filter(Boolean);
    const seriesCategory = chooseSeriesCategory(members);
    if (!seriesCategory) continue;
    for (const member of members) {
      const id = String(member.id || member.transaction_id || "");
      if (id && !member._categoryUserSet) inheritedById.set(id, seriesCategory);
    }
  }

  if (inheritedById.size === 0) return transactions;
  return transactions.map(transaction => {
    const id = String(transaction?.id || transaction?.transaction_id || "");
    const category = inheritedById.get(id);
    if (!category || (categoryValue(transaction) === category && transaction._categorySource === "recurring_series")) {
      return transaction;
    }
    return {
      ...transaction,
      category,
      _categorySource: "recurring_series",
    };
  });
}
