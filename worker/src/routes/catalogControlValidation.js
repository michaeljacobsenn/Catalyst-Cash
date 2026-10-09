import { MAX_COUNTER } from "./catalogControlContract.js";

export function isPlainRecord(value) {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

export function hasExactKeys(value, expectedKeys) {
  if (!isPlainRecord(value)) return false;
  const actual = Object.keys(value).sort();
  const expected = [...expectedKeys].sort();
  return actual.length === expected.length && actual.every((key, index) => key === expected[index]);
}

export function isValidIsoTimestamp(value) {
  if (typeof value !== "string" || value.length < 20 || value.length > 30) return false;
  const milliseconds = Date.parse(value);
  return Number.isFinite(milliseconds) && new Date(milliseconds).toISOString() === value;
}

export function isValidCounter(value) {
  return Number.isSafeInteger(value) && value >= 0 && value <= MAX_COUNTER;
}

export function isSortedUniqueStringArray(value, allowedValues = null) {
  return Boolean(
    Array.isArray(value) &&
    value.every((item, index) =>
      typeof item === "string" &&
      (index === 0 || value[index - 1] < item) &&
      (!allowedValues || allowedValues.has(item))
    )
  );
}
