const ISO_CURRENCY_CODE_PATTERN = /^[A-Z]{3}$/;

export function normalizeAutomaticGuidanceCurrencyCode(value) {
  const normalized = String(value || "").trim().toUpperCase();
  return ISO_CURRENCY_CODE_PATTERN.test(normalized) ? normalized : "USD";
}

export function getAutomaticGuidanceCurrencyPrefix(value) {
  const code = normalizeAutomaticGuidanceCurrencyCode(value);
  return code === "USD" ? "$" : `${code} `;
}

export function formatAutomaticGuidanceCurrency(amount, { code, useGrouping = true } = {}) {
  const numeric = Number(amount);
  if (!Number.isFinite(numeric)) return "—";
  const prefix = getAutomaticGuidanceCurrencyPrefix(code);
  const formatted = Math.abs(numeric).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
    useGrouping,
  });
  return `${numeric < 0 ? "-" : ""}${prefix}${formatted}`;
}

export function createAutomaticGuidanceCurrencyFormatter(code) {
  const normalizedCode = normalizeAutomaticGuidanceCurrencyCode(code);
  return (amount) => formatAutomaticGuidanceCurrency(amount, { code: normalizedCode });
}
