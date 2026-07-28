import { RETIREMENT_AND_PUBLIC_BENEFIT_POLICY } from "./retirementPublicBenefitPolicy.js";
import { isDecisionSectionRuntimeAuthorized } from "./recordCurrentnessRuntime.js";

// Versioned, jurisdiction-aware policy facts used by Audit and AskAI.
// These values are informational guardrails, not tax-filing instructions.

const US_STATE_CODES = new Set([
  "AL", "AK", "AZ", "AR", "CA", "CO", "CT", "DE", "DC", "FL", "GA", "HI", "ID", "IL", "IN", "IA", "KS", "KY", "LA",
  "ME", "MD", "MA", "MI", "MN", "MS", "MO", "MT", "NE", "NV", "NH", "NJ", "NM", "NY", "NC", "ND", "OH", "OK", "OR",
  "PA", "RI", "SC", "SD", "TN", "TX", "UT", "VT", "VA", "WA", "WV", "WI", "WY",
]);

export const FINANCIAL_POLICY_CATALOG = Object.freeze({
  US: Object.freeze({
    2026: Object.freeze({
      jurisdiction: "US",
      taxYear: 2026,
      verifiedAt: "2026-07-25",
      hsa: Object.freeze({
        selfOnlyLimit: 4400,
        familyLimit: 8750,
        catchUpAge: 55,
        catchUpAmount: 1000,
        sourceUrl: "https://www.irs.gov/irb/2025-21_IRB",
      }),
      retirement: Object.freeze({
        employee401kLimit: 24500,
        employee401kCatchUpAge50: 8000,
        employee401kCatchUpAge60To63: 11250,
        iraLimit: 7500,
        iraCatchUpAge50: 1100,
        sourceUrl: "https://www.irs.gov/newsroom/401k-limit-increases-to-24500-for-2026-ira-limit-increases-to-7500",
      }),
      estimatedTax: Object.freeze({
        guidance: "Use the taxpayer's current federal and state payment schedule; verify exact due dates because weekends, holidays, and jurisdiction can shift them.",
        sourceUrl: "https://www.irs.gov/businesses/small-businesses-self-employed/estimated-taxes",
      }),
      publicBenefits: RETIREMENT_AND_PUBLIC_BENEFIT_POLICY.US,
    }),
  }),
});

let activeFinancialPolicyCatalog = null;

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isHttpsUrl(value) {
  try {
    const parsed = new globalThis.URL(String(value || ""));
    return parsed.protocol === "https:" && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

function isDateOnly(value) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && Number.isFinite(Date.parse(value + "T00:00:00.000Z"));
}

function isNonnegativeFinite(value) {
  return Number.isFinite(Number(value)) && Number(value) >= 0;
}

export function validateFinancialPolicyCatalog(catalog) {
  if (!isPlainObject(catalog) || !isPlainObject(catalog.US)) return false;
  const years = Object.entries(catalog.US);
  if (years.length === 0) return false;
  return years.every(([yearKey, policy]) => {
    if (!isPlainObject(policy) || policy.jurisdiction !== "US"
      || policy.taxYear !== Number(yearKey) || !isDateOnly(policy.verifiedAt)) return false;
    const hsa = policy.hsa;
    const retirement = policy.retirement;
    const estimatedTax = policy.estimatedTax;
    if (!isPlainObject(hsa) || !isPlainObject(retirement) || !isPlainObject(estimatedTax)) return false;
    if (![hsa.selfOnlyLimit, hsa.familyLimit, hsa.catchUpAge, hsa.catchUpAmount].every(isNonnegativeFinite)
      || !isHttpsUrl(hsa.sourceUrl)) return false;
    if (![retirement.employee401kLimit, retirement.employee401kCatchUpAge50,
      retirement.employee401kCatchUpAge60To63, retirement.iraLimit,
      retirement.iraCatchUpAge50].every(isNonnegativeFinite)
      || !isHttpsUrl(retirement.sourceUrl)) return false;
    if (typeof estimatedTax.guidance !== "string" || estimatedTax.guidance.trim().length === 0
      || !isHttpsUrl(estimatedTax.sourceUrl) || !isPlainObject(policy.publicBenefits)) return false;
    const benefits = Object.values(policy.publicBenefits);
    return benefits.length > 0 && benefits.every((benefit) =>
      isPlainObject(benefit) && isHttpsUrl(benefit.sourceUrl)
      && isDateOnly(benefit.verifiedAt) && benefit.status === "current"
    );
  });
}

export function injectVerifiedFinancialPolicyCatalog(catalog) {
  if (!validateFinancialPolicyCatalog(catalog)) return false;
  activeFinancialPolicyCatalog = globalThis.structuredClone(catalog);
  return true;
}

export function resetFinancialPolicyCatalog() {
  activeFinancialPolicyCatalog = null;
}

export const CREDIT_UTILIZATION_POLICY = Object.freeze({
  verifiedAt: "2026-07-25",
  guidance: "Lower reported revolving utilization is generally better; 30% is not a universal score cliff, and effects vary by profile.",
  paymentRule: "Never carry interest just to influence utilization; pay statement balances in full when feasible.",
  reportingRule: "Check current versus statement-cycle reported balances before making utilization claims.",
  sources: Object.freeze([
    "https://www.myfico.com/credit-education/blog/credit-utilization-be",
    "https://www.consumerfinance.gov/ask-cfpb/how-do-i-get-and-keep-a-good-credit-score-en-318/",
  ]),
});

export function resolveFinancialPolicy({ currencyCode = "USD", stateCode = "", taxYear = new Date().getFullYear() } = {}) {
  const currency = String(currencyCode || "USD").trim().toUpperCase();
  const state = String(stateCode || "").trim().toUpperCase();
  const normalizedTaxYear = Number(taxYear);
  const explicitUsJurisdiction = US_STATE_CODES.has(state);
  const unsupportedJurisdiction = currency !== "USD" || Boolean(state && !explicitUsJurisdiction);
  if (unsupportedJurisdiction) {
    return {
      status: "unsupported_jurisdiction",
      jurisdiction: state || currency || "unknown",
      jurisdictionConfirmed: false,
      taxYear: Number.isFinite(normalizedTaxYear) ? normalizedTaxYear : null,
      verifiedAt: null,
      policy: null,
    };
  }

  const authorizedCatalog = isDecisionSectionRuntimeAuthorized(
    "FINANCIAL_POLICY_CATALOG",
  ) ? activeFinancialPolicyCatalog : null;
  const policy = authorizedCatalog?.US?.[normalizedTaxYear] || null;
  return {
    status: policy
      ? explicitUsJurisdiction ? "verified" : "assumed_us_from_currency"
      : authorizedCatalog ? "unsupported_tax_year" : "evidence_debt",
    jurisdiction: "US",
    jurisdictionConfirmed: explicitUsJurisdiction,
    taxYear: Number.isFinite(normalizedTaxYear) ? normalizedTaxYear : null,
    verifiedAt: policy?.verifiedAt || null,
    policy,
  };
}

/**
 * @param {{ coverageType?: string | null, configuredLimit?: number | null, currencyCode?: string, stateCode?: string, taxYear?: number }} [input]
 */
export function resolveHsaAnnualLimit({ coverageType, configuredLimit, currencyCode = "USD", stateCode = "", taxYear } = {}) {
  const explicitLimit = configuredLimit == null || (typeof configuredLimit === "string" && configuredLimit.trim() === "")
    ? null
    : Number(configuredLimit);
  if (Number.isFinite(explicitLimit) && explicitLimit > 0) {
    return {
      amount: explicitLimit,
      source: "user_config",
      verifiedAt: null,
      needsCoverageType: false,
      needsJurisdictionConfirmation: false,
    };
  }

  const resolved = resolveFinancialPolicy({ currencyCode, stateCode, taxYear });
  const normalizedCoverage = String(coverageType || "").trim().toLowerCase();
  if (!resolved.policy?.hsa || !["self_only", "family"].includes(normalizedCoverage)) {
    return {
      amount: null,
      source: resolved.status,
      verifiedAt: resolved.verifiedAt,
      needsCoverageType: !["self_only", "family"].includes(normalizedCoverage),
      needsJurisdictionConfirmation: resolved.status === "assumed_us_from_currency",
    };
  }

  return {
    amount: normalizedCoverage === "family" ? resolved.policy.hsa.familyLimit : resolved.policy.hsa.selfOnlyLimit,
    source: resolved.status === "verified" ? "verified_policy" : "assumed_policy",
    verifiedAt: resolved.policy.verifiedAt,
    needsCoverageType: false,
    needsJurisdictionConfirmation: resolved.status !== "verified",
  };
}
