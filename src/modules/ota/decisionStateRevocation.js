import {
  resetFinancialPolicyCatalog,
} from "../../../shared/financialPolicy.js";
import {
  resetFinancialSafetySupportResources,
} from "../../../shared/financialSafetySupportResources.js";
import {
  resetMerchantIdentityRulesToBundled,
} from "../../../shared/merchantIdentityRules.js";
import { catalogFreshUntil } from "../../../shared/catalogRowFreshness.js";
import {
  DECISION_RUNTIME_PAYLOAD_KEYS,
  revokeAllDecisionSectionRuntimeAuthorizations,
} from "../../../shared/recordCurrentnessRuntime.js";
import {
  forgetSectionsResetToBundled,
} from "./sectionRollback.js";
import {
  resetIdleCashRatePolicyToBundled,
} from "../idleCashRatePolicy.js";
import {
  resetLoyaltyProgramCatalogToBundled,
} from "../loyaltyProgramCatalog.js";
import {
  resetMerchantDatabaseToBundled,
} from "../merchantDatabase.js";
import {
  resetNegotiationTemplatesToBundled,
} from "../negotiation.js";
import {
  resetPublicCardIncentivesToBundled,
} from "../publicCardIncentiveCatalog.js";
import {
  resetPublicOffersToBundled,
} from "../publicOffersCatalog.js";
import {
  resetPublicWelcomeBonusesToBundled,
} from "../publicWelcomeBonusCatalog.js";
import {
  resetRewardsCatalogToBundled,
} from "../rewardsCatalog.js";
import { resetRewardsRecords } from "./rewardsRecordAdmission.js";

/** When a catalog stops authorizing anything: its permit, or its last row window for a daily catalog. */
export function catalogAuthorizationEnd(envelope) {
  return envelope?.ROW_FRESHNESS ? catalogFreshUntil(envelope) : envelope?.RECORD_CURRENTNESS?.expiresAt;
}

const MAX_TIMEOUT_MS = 2_147_483_647;
let decisionStateRevocationTimer = null;

function clearDecisionStateRevocationTimer() {
  if (decisionStateRevocationTimer == null) return;
  globalThis.clearTimeout(decisionStateRevocationTimer);
  decisionStateRevocationTimer = null;
}

export function suspendDecisionStateAuthorization() {
  clearDecisionStateRevocationTimer();
  revokeAllDecisionSectionRuntimeAuthorizations();
}

/**
 * Revokes every runtime section that can affect automatic financial or safety
 * guidance. Reference-only bundled data may remain visible, but its decision
 * provenance is cleared or marked unbound by each surface reset.
 */
export async function revokeDecisionSensitiveCatalogState(options = {}) {
  if (options.clearScheduled !== false) clearDecisionStateRevocationTimer();
  revokeAllDecisionSectionRuntimeAuthorizations();
  resetFinancialPolicyCatalog();
  resetFinancialSafetySupportResources();
  resetMerchantIdentityRulesToBundled();
  resetIdleCashRatePolicyToBundled();
  resetLoyaltyProgramCatalogToBundled();
  resetMerchantDatabaseToBundled();
  resetNegotiationTemplatesToBundled();
  resetPublicCardIncentivesToBundled();
  resetPublicOffersToBundled();
  resetPublicWelcomeBonusesToBundled();
  resetRewardsRecords();
  resetRewardsCatalogToBundled();

  const { resetCancellationLinksToBundled } = await import(
    "../tabs/renewals/helpers.ts"
  );
  resetCancellationLinksToBundled();
  // Every decision-sensitive surface above is bundled again, which is a known
  // state. The rollback ledger must stop claiming payloads the runtime no longer
  // holds, and a section this reset made knowable is no longer unresolved.
  forgetSectionsResetToBundled(DECISION_RUNTIME_PAYLOAD_KEYS);
}

/**
 * Schedules revocation at the signed record-currentness expiry. A failed or
 * missing lifecycle never schedules a grace period.
 */
export function scheduleDecisionStateRevocation(envelope, options = {}) {
  clearDecisionStateRevocationTimer();
  const expiresMs = Date.parse(String(catalogAuthorizationEnd(envelope) || ""));
  const nowMs = options.now instanceof Date
    ? options.now.getTime()
    : Number.isFinite(Number(options.now))
      ? Number(options.now)
      : Date.now();
  if (!Number.isFinite(expiresMs) || !Number.isFinite(nowMs) || expiresMs <= nowMs) {
    void revokeDecisionSensitiveCatalogState({ clearScheduled: false });
    return false;
  }

  // A timer cannot wait longer than about 25 days, so a longer wait is taken in steps.
  const remainingMs = expiresMs - nowMs + 1;
  const delayMs = Math.min(MAX_TIMEOUT_MS, remainingMs);
  decisionStateRevocationTimer = globalThis.setTimeout(() => {
    decisionStateRevocationTimer = null;
    if (remainingMs > delayMs) {
      scheduleDecisionStateRevocation(envelope);
      return;
    }
    void revokeDecisionSensitiveCatalogState({ clearScheduled: false });
  }, delayMs);
  return true;
}

export function clearScheduledDecisionStateRevocationForTests() {
  clearDecisionStateRevocationTimer();
}
