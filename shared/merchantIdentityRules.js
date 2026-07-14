import bundledPayload from "../catalog/sections/merchant-identity-rules.json" with { type: "json" };

function freezeSnapshot(value) {
  if (Array.isArray(value)) {
    value.forEach(freezeSnapshot);
    return Object.freeze(value);
  }
  if (value && typeof value === "object") {
    Object.values(value).forEach(freezeSnapshot);
    return Object.freeze(value);
  }
  return value;
}

const BUNDLED_MERCHANT_IDENTITY_RULES = freezeSnapshot(bundledPayload);
let activeMerchantIdentityRules = BUNDLED_MERCHANT_IDENTITY_RULES;

export function getMerchantIdentityRules() {
  return activeMerchantIdentityRules;
}

export function replaceValidatedMerchantIdentityRules(snapshot) {
  activeMerchantIdentityRules = freezeSnapshot(snapshot);
}

export function resetMerchantIdentityRulesForTests() {
  activeMerchantIdentityRules = BUNDLED_MERCHANT_IDENTITY_RULES;
}
