import { isPlainObject } from "./catalog-maintenance-adapter-contracts.mjs";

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

export function resolveRewardsCatalogRules(catalog, cardKey, visited = new Set()) {
  const value = requirePlainObject(catalog, "REWARDS_CATALOG");
  const key = String(cardKey);
  if (visited.has(key)) {
    throw new TypeError("REWARDS_CATALOG variant cycle at " + key);
  }
  const rules = requirePlainObject(value[key], "REWARDS_CATALOG." + key);
  if (rules.variantOf == null) return { ...rules };
  if (typeof rules.variantOf !== "string"
    || rules.variantOf.trim() !== rules.variantOf
    || !Object.hasOwn(value, rules.variantOf)) {
    throw new TypeError("REWARDS_CATALOG." + key + ".variantOf must name an exact catalog key");
  }
  const nextVisited = new Set(visited);
  nextVisited.add(key);
  return {
    ...resolveRewardsCatalogRules(value, rules.variantOf, nextVisited),
    ...rules,
  };
}

export function canonicalRewardsRecordParts(catalog, cardKey) {
  const value = requirePlainObject(catalog, "REWARDS_CATALOG");
  const sourceRules = requirePlainObject(value[cardKey], "REWARDS_CATALOG." + cardKey);
  if (sourceRules.abstract === true) {
    throw new TypeError("abstract rewards templates are not independent catalog records");
  }
  const resolved = resolveRewardsCatalogRules(value, cardKey);
  const {
    abstract: _inheritedTemplateMarker,
    rotatingCalendar = null,
    ...cardRules
  } = resolved;
  return {
    recordValue: { cardKey, ...cardRules },
    rotatingCalendar,
  };
}
