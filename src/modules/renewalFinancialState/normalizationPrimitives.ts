export const MAX_RENEWAL_FINANCIAL_FUTURE_SKEW_MS = 5 * 60 * 1000;
export const MAX_RENEWAL_FINANCIAL_CENTS = 100_000_000_000;

export function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

export function cleanInteger(value: unknown, minimum = 0, maximum = Number.MAX_SAFE_INTEGER) {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < minimum || number > maximum) return null;
  return number;
}

export function cleanCents(value: unknown) {
  return cleanInteger(Math.round(Number(value)), 0, MAX_RENEWAL_FINANCIAL_CENTS);
}

export function cleanSignedCents(value: unknown) {
  const number = Math.round(Number(value));
  return Number.isSafeInteger(number) && Math.abs(number) <= MAX_RENEWAL_FINANCIAL_CENTS ? number : null;
}

export function cleanLabel(value: unknown, maximum = 160) {
  return String(value || "").replace(/\s+/g, " ").trim().slice(0, maximum);
}

export function cleanOpaqueId(value: unknown, maximum = 200) {
  const text = String(value || "").trim().slice(0, maximum);
  return /^[A-Za-z0-9][A-Za-z0-9:._-]*$/.test(text) ? text : "";
}

export function cleanIsoTimestamp(value: unknown) {
  const text = String(value || "").trim();
  const timestamp = Date.parse(text);
  return text && Number.isFinite(timestamp) && timestamp <= Date.now() + MAX_RENEWAL_FINANCIAL_FUTURE_SKEW_MS
    ? new Date(timestamp).toISOString()
    : "";
}

export function cleanIsoDate(value: unknown) {
  const text = String(value || "").trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return "";
  const parsed = new Date(`${text}T12:00:00Z`);
  return parsed.toISOString().slice(0, 10) === text ? text : "";
}
