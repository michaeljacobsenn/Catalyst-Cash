import bundledPayload from "./merchantIdentityRulesBundled.js";
import { isDecisionSectionRuntimeAuthorized } from "./recordCurrentnessRuntime.js";

function freezeSnapshot(value) {
  if (value && typeof value === "object") {
    Object.values(value).forEach(freezeSnapshot);
    Object.freeze(value);
  }
  return value;
}

const BUNDLED_MERCHANT_IDENTITY_RULES = freezeSnapshot(bundledPayload);
let activeMerchantIdentityRules = BUNDLED_MERCHANT_IDENTITY_RULES;

export function isMerchantIdentityRulesDecisionReady(options = {}) {
  return isDecisionSectionRuntimeAuthorized("MERCHANT_IDENTITY_RULES", options);
}

export function getMerchantIdentityRules() {
  return activeMerchantIdentityRules === BUNDLED_MERCHANT_IDENTITY_RULES
    || isMerchantIdentityRulesDecisionReady()
    ? activeMerchantIdentityRules
    : BUNDLED_MERCHANT_IDENTITY_RULES;
}

export function replaceValidatedMerchantIdentityRules(snapshot) {
  activeMerchantIdentityRules = freezeSnapshot(snapshot);
}

export function resetMerchantIdentityRulesToBundled() {
  activeMerchantIdentityRules = BUNDLED_MERCHANT_IDENTITY_RULES;
}

export function resetMerchantIdentityRulesForTests() {
  resetMerchantIdentityRulesToBundled();
}
