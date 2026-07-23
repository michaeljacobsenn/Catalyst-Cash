export function isYieldEligibleSavingsAccount(account: unknown) {
  const value = account && typeof account === "object"
    ? account as { accountType?: unknown; subtype?: unknown; type?: unknown }
    : {};
  const type = String(value.accountType || value.subtype || value.type || "")
    .toLowerCase()
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return type === "savings" || type === "money market";
}

export function normalizeSavingsAccountFocusIds(values: unknown, limit = 8) {
  if (!Array.isArray(values)) return [];
  return [...new Set(
    values
      .filter((value): value is string => typeof value === "string")
      .map((value) => value.trim())
      .filter(Boolean)
  )].slice(0, limit);
}
