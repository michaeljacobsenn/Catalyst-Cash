export const EDUCATION_TIP_KEY_PATTERN = /^[a-zA-Z0-9_.:-]{1,40}$/;
export const EDUCATION_CLAIM_BLOCKLIST = /(?:\$|\bguarantee(?:d|s)?\b|\b\d+(?:\.\d+)?\s*%|\b\d+(?:\.\d{2})?\s*(?:dollars?|bucks?|cents?)\b|\b\d+(?:\.\d{2})?\s*(?:\/|per\s+)(?:mo|month|yr|year)\b)/i;

export const DEFAULT_EDUCATION_CONFIG = Object.freeze({
  applyMode: "next_app_restart",
  methodTitle: "A repeatable loop for finding and keeping value.",
  guideIntro:
    "Catalyst turns the details you choose to add into a private audit, a short list of moves, and a record of what changed.",
  methodSteps: Object.freeze([
    Object.freeze({
      title: "Brief",
      body: "Audit the accounts, cards, recurring costs, and goals you choose to track.",
    }),
    Object.freeze({
      title: "Act",
      body: "Review the highest-value move Catalyst surfaces, then choose what fits your real life.",
    }),
    Object.freeze({
      title: "Repeat",
      body: "Record outcomes and refresh when your money changes so the next audit has better context.",
    }),
  ]),
  tips: Object.freeze({}),
});

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function cleanEducationString(value, fallback = "", maxLength = 220) {
  const text = Array.from(String(value ?? ""))
    .map((char) => {
      const code = char.charCodeAt(0);
      return code < 32 || code === 127 ? " " : char;
    })
    .join("")
    .replace(/\s+/g, " ")
    .trim();
  const cleaned = (text || fallback).slice(0, maxLength);
  return EDUCATION_CLAIM_BLOCKLIST.test(cleaned) ? fallback : cleaned;
}

function sanitizeEducationStep(value, fallback) {
  const source = isPlainObject(value) ? value : {};
  return {
    title: cleanEducationString(source.title, fallback.title, 48),
    body: cleanEducationString(source.body, fallback.body, 180),
  };
}

function sanitizeEducationTips(value, fallback = DEFAULT_EDUCATION_CONFIG.tips) {
  const source = isPlainObject(value) ? value : {};
  const tips = {};
  for (const [rawKey, rawValue] of Object.entries(source)) {
    const key = String(rawKey || "").trim().slice(0, 40);
    if (!EDUCATION_TIP_KEY_PATTERN.test(key)) continue;
    const fallbackValue = typeof fallback[key] === "string" ? fallback[key] : "";
    const tip = cleanEducationString(rawValue, fallbackValue, 160);
    if (!tip) continue;
    tips[key] = tip;
    if (Object.keys(tips).length >= 12) break;
  }
  return tips;
}

export function sanitizeEducationConfig(value, fallback = DEFAULT_EDUCATION_CONFIG) {
  const source = isPlainObject(value) ? value : {};
  const methodSteps = Array.isArray(source.methodSteps) ? source.methodSteps : [];
  return {
    applyMode: "next_app_restart",
    methodTitle: cleanEducationString(source.methodTitle, fallback.methodTitle, 96),
    guideIntro: cleanEducationString(source.guideIntro, fallback.guideIntro, 220),
    methodSteps: fallback.methodSteps.map((stepFallback, index) => sanitizeEducationStep(methodSteps[index], stepFallback)),
    tips: sanitizeEducationTips(source.tips, fallback.tips),
  };
}
