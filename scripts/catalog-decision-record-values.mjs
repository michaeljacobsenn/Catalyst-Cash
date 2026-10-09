import { isPlainObject } from "./catalog-maintenance-adapter-contracts.mjs";
import {
  canonicalRewardsRecordParts as sharedCanonicalRewardsRecordParts,
  resolveRewardsCatalogRules as sharedResolveRewardsCatalogRules,
} from "../shared/rewardsRecordIdentity.js";

const IDLE_CASH_DECISION_CONTROL_KEYS = Object.freeze([
  "accountEvidenceMaxAgeDays",
  "lastUpdated",
  "maxAgeDays",
  "minAnnualDeltaCents",
]);

function requirePlainObject(value, field) {
  if (!isPlainObject(value)) throw new TypeError(field + " must be a plain object");
  return value;
}

export function canonicalIdleCashDecisionControls(policy) {
  const value = requirePlainObject(policy, "IDLE_CASH_RATE_POLICY");
  for (const key of IDLE_CASH_DECISION_CONTROL_KEYS) {
    if (!Object.hasOwn(value, key)) {
      throw new TypeError("IDLE_CASH_RATE_POLICY." + key + " is required");
    }
  }
  return {
    accountEvidenceMaxAgeDays: value.accountEvidenceMaxAgeDays,
    lastUpdated: value.lastUpdated,
    maxAgeDays: value.maxAgeDays,
    minAnnualDeltaCents: value.minAnnualDeltaCents,
  };
}

export function canonicalIdleCashBenchmarkValue(policy, benchmark) {
  return {
    ...requirePlainObject(benchmark, "IDLE_CASH_RATE_POLICY benchmark"),
    decisionControls: canonicalIdleCashDecisionControls(policy),
  };
}

export const resolveRewardsCatalogRules = sharedResolveRewardsCatalogRules;

export const canonicalRewardsRecordParts = sharedCanonicalRewardsRecordParts;
