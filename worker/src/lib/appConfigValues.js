// Reads single values out of the configured app config, falling back when one is missing or malformed.

export function cleanConfigString(value, fallback = "", maxLength = 220) {
  const text = Array.from(String(value ?? ""))
    .map((char) => {
      const code = char.charCodeAt(0);
      return code < 32 || code === 127 ? " " : char;
    })
    .join("")
    .replace(/\s+/g, " ")
    .trim();
  return (text || fallback).slice(0, maxLength);
}

export function cleanConfigBoolean(value, fallback = false) {
  return typeof value === "boolean" ? value : fallback;
}

export function cleanConfigInteger(value, fallback, { min = 1, max = 999999 } = {}) {
  const number = Number(value);
  return Number.isInteger(number) && number >= min && number <= max ? number : fallback;
}

export function cleanConfigClampedInteger(value, fallback, { min = 0, max = 100 } = {}) {
  const number = Number(value);
  return Number.isInteger(number) ? Math.max(min, Math.min(max, number)) : fallback;
}

export function cleanConfigHexColor(value, fallback) {
  const text = String(value || "").trim();
  return /^#[0-9A-Fa-f]{6}$/.test(text) ? text : fallback;
}
