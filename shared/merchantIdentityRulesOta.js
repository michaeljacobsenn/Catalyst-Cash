import { parseMerchantIdentityRulesPayload } from "./otaDataSections.js";
import { replaceValidatedMerchantIdentityRules } from "./merchantIdentityRules.js";

export function injectMerchantIdentityRulesPayload(payload) {
  const result = parseMerchantIdentityRulesPayload(payload);
  if (!result.ok) return false;
  replaceValidatedMerchantIdentityRules(result.value);
  return true;
}
