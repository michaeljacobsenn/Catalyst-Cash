function toFiniteMoney(value) {
  if (value == null || value === "") return null;
  const num = typeof value === "number" ? value : parseFloat(String(value));
  return Number.isFinite(num) ? num : null;
}

export function normalizePlaidBalanceSnapshot(balance = null, fallback = null, options = {}) {
  const deriveLimit = options.deriveLimit === true;
  const current = toFiniteMoney(balance?.current ?? fallback?.current);
  const available = toFiniteMoney(balance?.available ?? fallback?.available);
  const explicitLimit = toFiniteMoney(balance?.limit ?? (deriveLimit ? fallback?.limit : null));
  const derivedLimit =
    explicitLimit != null
      ? explicitLimit
      : deriveLimit && current != null && available != null
        ? Math.max(0, current + available)
        : null;

  return {
    available,
    current,
    limit: derivedLimit,
    currency: balance?.iso_currency_code || fallback?.currency || "USD",
  };
}

