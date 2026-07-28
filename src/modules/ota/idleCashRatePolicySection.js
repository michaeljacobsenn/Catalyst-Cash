import {
  injectOTAIdleCashRatePolicy,
  normalizeIdleCashRatePolicy,
} from "../idleCashRatePolicy.js";

export const IDLE_CASH_RATE_POLICY_OTA_HANDLER = Object.freeze({
  payloadKey: "IDLE_CASH_RATE_POLICY",
  cacheKey: "ota_idle_cash_rate_policy",
  label: "Idle Cash Rate Policy",
  inject: (value) => injectOTAIdleCashRatePolicy(value, { decisionReady: true }),
  validate: normalizeIdleCashRatePolicy,
});
