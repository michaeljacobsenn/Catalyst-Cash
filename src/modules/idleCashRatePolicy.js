import {
  FDIC_STANDARD_DEPOSIT_INSURANCE,
  IDLE_CASH_MIN_ANNUAL_DELTA_CENTS,
  MARCUS_SAVINGS_BENCHMARK,
  normalizeIdleCashRatePolicy,
} from "../../shared/idleCashRatePolicy.js";
import { isDecisionSectionRuntimeAuthorized } from "../../shared/recordCurrentnessRuntime.js";

export { normalizeIdleCashRatePolicy } from "../../shared/idleCashRatePolicy.js";

export const BUNDLED_IDLE_CASH_RATE_POLICY = Object.freeze({
  lastUpdated: "2026-07-22",
  maxAgeDays: 7,
  accountEvidenceMaxAgeDays: 7,
  minAnnualDeltaCents: IDLE_CASH_MIN_ANNUAL_DELTA_CENTS,
  depositInsurance: FDIC_STANDARD_DEPOSIT_INSURANCE,
  benchmarkRates: Object.freeze([
    Object.freeze({
      bank: MARCUS_SAVINGS_BENCHMARK.bank,
      name: MARCUS_SAVINGS_BENCHMARK.name,
      apy: 3.4,
      maxEligibleBalanceCents: MARCUS_SAVINGS_BENCHMARK.maxEligibleBalanceCents,
      asOf: "2026-07-22",
      sourceUrl: MARCUS_SAVINGS_BENCHMARK.sourceUrl,
      termsUrl: MARCUS_SAVINGS_BENCHMARK.termsUrl,
    }),
  ]),
});

let activePolicy = BUNDLED_IDLE_CASH_RATE_POLICY;
const decisionReadyPolicies = new WeakSet();

export function getIdleCashRatePolicy() {
  return activePolicy;
}

export function isIdleCashRatePolicyDecisionReady(policy = activePolicy) {
  return Boolean(policy) && typeof policy === "object"
    && decisionReadyPolicies.has(policy)
    && isDecisionSectionRuntimeAuthorized("IDLE_CASH_RATE_POLICY");
}

export function injectOTAIdleCashRatePolicy(value, options = {}) {
  const normalized = normalizeIdleCashRatePolicy(value);
  if (!normalized) return false;
  activePolicy = normalized;
  if (options.decisionReady === true) decisionReadyPolicies.add(normalized);
  return true;
}

export function resetIdleCashRatePolicyToBundled() {
  activePolicy = BUNDLED_IDLE_CASH_RATE_POLICY;
}

export function resetIdleCashRatePolicyForTests() {
  resetIdleCashRatePolicyToBundled();
}
