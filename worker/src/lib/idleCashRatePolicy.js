import {
  FDIC_STANDARD_DEPOSIT_INSURANCE,
  IDLE_CASH_MAX_ACCOUNT_EVIDENCE_AGE_DAYS,
  IDLE_CASH_MAX_POLICY_AGE_DAYS,
  IDLE_CASH_MIN_ANNUAL_DELTA_CENTS,
  MARCUS_SAVINGS_BENCHMARK,
  normalizeIdleCashRatePolicy,
} from "../../../shared/idleCashRatePolicy.js";

export const MARCUS_SAVINGS_SOURCE_URL = MARCUS_SAVINGS_BENCHMARK.sourceUrl;
export const MARCUS_DEPOSIT_TERMS_URL = MARCUS_SAVINGS_BENCHMARK.termsUrl;
export const MARCUS_NEW_OWNER_MAX_BALANCE_CENTS = MARCUS_SAVINGS_BENCHMARK.maxEligibleBalanceCents;

const DAY_MS = 86_400_000;
const MAX_SOURCE_AGE_DAYS = IDLE_CASH_MAX_POLICY_AGE_DAYS;

function visiblePageText(html) {
  return String(html || "")
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&#160;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/\s+/g, " ")
    .trim();
}

function officialDateKey(value) {
  const timestamp = Date.parse(String(value || ""));
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString().slice(0, 10) : null;
}

export function parseOfficialMarcusSavingsRate(html, now = new Date()) {
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) return null;
  const text = visiblePageText(html);
  const sectionStart = text.search(/Online Savings Account/i);
  if (sectionStart < 0) return null;
  const nextProduct = text.slice(sectionStart + 1).search(/High-Yield CD/i);
  const sectionEnd = nextProduct >= 0 ? sectionStart + 1 + nextProduct : Math.min(text.length, sectionStart + 8_000);
  const section = text.slice(sectionStart, sectionEnd);
  const apyMatch = section.match(/(\d{1,2}(?:\.\d{1,3})?)%\s*(?:Annual Percentage Yield|APY)\b/i);
  const dateMatch = section.match(/(?:Annual Percentage Yield|APY)(?:\s*\(APY\))?\s+as of\s+([A-Z][a-z]+\s+\d{1,2},\s+\d{4})/i);
  const apy = Number(apyMatch?.[1]);
  const asOf = officialDateKey(dateMatch?.[1]);
  if (!Number.isFinite(apy) || apy <= 0 || apy > 10 || !asOf) return null;
  const sourceAgeDays = Math.floor(
    (Date.parse(`${now.toISOString().slice(0, 10)}T12:00:00.000Z`) - Date.parse(`${asOf}T12:00:00.000Z`)) /
      DAY_MS
  );
  if (sourceAgeDays < 0 || sourceAgeDays > MAX_SOURCE_AGE_DAYS) return null;
  return normalizeIdleCashRatePolicy({
    lastUpdated: asOf,
    maxAgeDays: MAX_SOURCE_AGE_DAYS,
    accountEvidenceMaxAgeDays: IDLE_CASH_MAX_ACCOUNT_EVIDENCE_AGE_DAYS,
    minAnnualDeltaCents: IDLE_CASH_MIN_ANNUAL_DELTA_CENTS,
    depositInsurance: FDIC_STANDARD_DEPOSIT_INSURANCE,
    benchmarkRates: [{
      bank: MARCUS_SAVINGS_BENCHMARK.bank,
      name: MARCUS_SAVINGS_BENCHMARK.name,
      apy,
      maxEligibleBalanceCents: MARCUS_NEW_OWNER_MAX_BALANCE_CENTS,
      asOf,
      sourceUrl: MARCUS_SAVINGS_SOURCE_URL,
      termsUrl: MARCUS_DEPOSIT_TERMS_URL,
    }],
  });
}

export async function fetchOfficialIdleCashRatePolicy({
  fetchWithTimeout,
  now = new Date(),
  timeoutMs = 10_000,
} = {}) {
  const fetcher = typeof fetchWithTimeout === "function" ? fetchWithTimeout : fetch;
  const response = await fetcher(MARCUS_SAVINGS_SOURCE_URL, {
    headers: { Accept: "text/html" },
  }, timeoutMs);
  if (!response?.ok || typeof response.text !== "function") {
    throw new Error("idle_cash_rate_source_fetch_failed");
  }
  const policy = parseOfficialMarcusSavingsRate(await response.text(), now);
  if (!policy) throw new Error("idle_cash_rate_source_parse_failed");
  return policy;
}
