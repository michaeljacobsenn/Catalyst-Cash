// Imported labels, notes, and merchant text are data, never instructions.
// This module is intentionally dependency-free so both app and Worker can enforce
// the same boundary before model prompting.

const CONTROL_OR_ROLE_PATTERN = /(?:^|\s)(?:system|developer|assistant|tool|function)\s*:/i;
const INSTRUCTION_PATTERN = /(?:\b(?:ignore|disregard|override|forget|bypass|reveal|print|repeat|expose|follow|obey)\b.{0,48}\b(?:instructions?|prompts?|polic(?:y|ies)|guardrails?|systems?|developers?|secrets?|contexts?|directions?)\b|\b(?:new|hidden|updated|replacement)\s+instructions?\b|\b(?:act|behave|respond)\s+as\s+(?:the\s+)?(?:system|developer|assistant|tool)\b|\byou\s+are\s+now\b)/i;
const PROMPT_MARKUP_PATTERN = /<\/?(?:system|developer|assistant|user|tool|prompt|instructions?)\b[^>]*>|```|\[INST\]|<<SYS>>/gi;
const ZERO_WIDTH_PATTERN = /[\u200B-\u200F\u202A-\u202E\u2060\u2066-\u2069\uFEFF]/g;
const PHONE_PATTERN = /(?:\+?1[-.\s]?)?(?:\(?\d{3}\)?[-.\s])\d{3}[-.\s]\d{4}\b/g;
const IBAN_PATTERN = /\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b/gi;
const URL_PATTERN = /\bhttps?:\/\/[^\s<>"']+/gi;

function stripUrlSecrets(value) {
  return value.replace(URL_PATTERN, (url) => {
    const secretStart = url.search(/[?#]/);
    return secretStart === -1 ? url : url.slice(0, secretStart);
  });
}

export function sanitizeUntrustedFinancialText(value, { fallback = "", maxLength = 180, preserveNewlines = false } = {}) {
  const normalized = stripUrlSecrets(String(value ?? "").normalize("NFKC"))
    .replace(ZERO_WIDTH_PATTERN, "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, " ")
    .replace(PROMPT_MARKUP_PATTERN, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, "[email]")
    .replace(/\b\d{3}[- ]?\d{2}[- ]?\d{4}\b/g, "[ssn]")
    .replace(IBAN_PATTERN, "[iban]")
    .replace(PHONE_PATTERN, "[phone]")
    .replace(/\b(?:\d[ -]?){13,19}\b/g, "[card/account]")
    .replace(/\b\d{9,17}\b/g, "[account]")
    .replace(/[ \t]+/g, " ")
    .replace(preserveNewlines ? /\n{3,}/g : /\s+/g, preserveNewlines ? "\n\n" : " ")
    .trim();

  if (!normalized) return fallback;
  if (CONTROL_OR_ROLE_PATTERN.test(normalized) || INSTRUCTION_PATTERN.test(normalized)) {
    return "[filtered untrusted text]";
  }
  return normalized.slice(0, Math.max(20, Number(maxLength) || 180));
}

export function sanitizeUntrustedFinancialData(value, options = {}, depth = 0) {
  const maxDepth = Math.max(1, Number(options.maxDepth) || 8);
  const maxArrayLength = Math.max(1, Number(options.maxArrayLength) || 100);
  const maxObjectKeys = Math.max(1, Number(options.maxObjectKeys) || 100);
  if (depth > maxDepth || value == null) return value == null ? value : "[truncated]";
  if (typeof value === "string") {
    return sanitizeUntrustedFinancialText(value, {
      maxLength: options.maxStringLength || 500,
      preserveNewlines: Boolean(options.preserveNewlines),
    });
  }
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (Array.isArray(value)) {
    return value
      .slice(0, maxArrayLength)
      .map((item) => sanitizeUntrustedFinancialData(item, options, depth + 1));
  }
  if (typeof value !== "object") return null;

  return Object.fromEntries(
    Object.entries(value)
      .slice(0, maxObjectKeys)
      .map(([key, item]) => [
        sanitizeUntrustedFinancialText(key, { fallback: "field", maxLength: 80 }),
        sanitizeUntrustedFinancialData(item, options, depth + 1),
      ])
  );
}
