// Reads single values out of a served app config, falling back when one is missing or malformed.

const MAX_STRING_LENGTH = 220;

export function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function cleanString(value, fallback = "", maxLength = MAX_STRING_LENGTH) {
  const text = Array.from(String(value ?? ""))
    .map((char) => {
      const code = char.charCodeAt(0);
      return code < 32 || code === 127 ? " " : char;
    })
    .join("")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return fallback;
  return text.slice(0, maxLength);
}

export function cleanBoolean(value, fallback = false) {
  return typeof value === "boolean" ? value : fallback;
}

export function cleanInteger(value, fallback, { min = 0, max = 999999 } = {}) {
  const number = Number(value);
  if (!Number.isInteger(number) || number < min || number > max) return fallback;
  return number;
}

export function cleanClampedInteger(value, fallback, { min = 0, max = 100 } = {}) {
  const number = Number(value);
  if (!Number.isInteger(number)) return fallback;
  return Math.max(min, Math.min(max, number));
}

export function cleanHexColor(value, fallback) {
  const text = String(value || "").trim();
  return /^#[0-9A-Fa-f]{6}$/.test(text) ? text : fallback;
}
