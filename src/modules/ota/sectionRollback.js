// Undo the sections a failed application already applied.
//
// Prevalidation refuses every candidate whose sections can be checked in
// advance, which removes the malformed-payload path entirely. It does not make
// application transactional: an injector that throws unexpectedly — a runtime
// error, a storage fault, a shape nothing validated — still leaves the sections
// before it mutated, and the client then holds part of a release it refused.
//
// So each attempt records what it applied and can put it back. Restoration
// re-injects the exact payload that was last in force, which is data this
// runtime already accepted, so it is not a new trust decision. A section with
// no prior payload goes back to its bundled value.
//
// A section is marked *before* its injector runs, not after it succeeds. An
// injector that throws part-way, or that mutates and then reports false, has
// already moved runtime state; a ledger written only on success skips exactly
// those sections, which are the ones most likely to need putting back.
//
// The attempt also owns the durable candidate cache. Writing the candidate is
// reversible and advancing the accepted-release floor is not, so the write
// happens first and an abandoned application puts the previous bytes back.
// Otherwise a rejected candidate sits on disk waiting for the next boot.
//
// Deliberately narrow: only sections this attempt actually touched are
// restored, nothing is cleared globally, and no user data is involved.

import { log } from "../logger.js";

/**
 * Lazy per-section apply and reset. These live here rather than in ota.js
 * because restoration needs exactly the same injectors the application uses;
 * keeping one copy is what makes "put it back" mean the same thing as "apply".
 *
 * Every section applyVerifiedCatalogEnvelope can mutate appears here. A section
 * applied through some other injector would be invisible to the rollback and
 * would survive a refused release, so applySection refuses to run one.
 */
function sectionActions() {
  return {
    REWARDS_CATALOG: {
      // The rewards package applies the catalog, its evidence receipt, the
      // valuations and their metadata in one atomic step and checks the payload
      // against the exact verified envelope, so the envelope is what gets
      // recorded and what a restore re-applies. Restoring the four separately
      // is not possible and would not be atomic if it were.
      inject: async (envelope) => (await import("./rewardsCatalogPackage.js"))
        .applyRemoteRewardsPackage(envelope, envelope).applied,
      reset: async () => (await import("../rewardsCatalog.js")).resetRewardsCatalogToBundled(),
    },
    CANCELLATION_LINKS: {
    inject: async (payload) => (await import("../tabs/renewals/helpers")).injectOTACancellationLinks(payload),
    reset: async () => (await import("../tabs/renewals/helpers")).resetCancellationLinksToBundled(),
    },
    FINANCIAL_POLICY_CATALOG: {
    inject: async (payload) => (await import("../../../shared/financialPolicy.js")).injectVerifiedFinancialPolicyCatalog(payload),
    reset: async () => (await import("../../../shared/financialPolicy.js")).resetFinancialPolicyCatalog(),
    },
    FINANCIAL_SAFETY_SUPPORT_RESOURCES: {
    inject: async (payload) => (await import("../../../shared/financialSafetySupportResources.js")).injectVerifiedFinancialSafetySupportResources(payload),
    reset: async () => (await import("../../../shared/financialSafetySupportResources.js")).resetFinancialSafetySupportResources(),
    },
    NEGOTIATION_TEMPLATES: {
    inject: async (payload) => (await import("../negotiation.js")).injectOTANegotiationTemplates(payload),
    reset: async () => (await import("../negotiation.js")).resetNegotiationTemplatesToBundled(),
    },
    PUBLIC_OFFERS: {
    inject: async (payload) => (await import("../publicOffersCatalog.js")).injectOTAPublicOffers(payload),
    reset: async () => (await import("../publicOffersCatalog.js")).resetPublicOffersToBundled(),
    },
    PUBLIC_WELCOME_BONUSES: {
    inject: async (payload) => (await import("../publicWelcomeBonusCatalog.js")).injectOTAPublicWelcomeBonuses(payload),
    reset: async () => (await import("../publicWelcomeBonusCatalog.js")).resetPublicWelcomeBonusesToBundled(),
    },
    PUBLIC_CARD_INCENTIVES: {
    inject: async (payload) => (await import("../publicCardIncentiveCatalog.js")).injectOTAPublicCardIncentives(payload),
    reset: async () => (await import("../publicCardIncentiveCatalog.js")).resetPublicCardIncentivesToBundled(),
    },
    LOYALTY_PROGRAMS: {
    inject: async (payload) => (await import("../loyaltyProgramCatalog.js")).injectOTALoyaltyProgramCatalog(payload),
    reset: async () => (await import("../loyaltyProgramCatalog.js")).resetLoyaltyProgramCatalogToBundled(),
    },
    CARD_ART: {
    inject: async (payload) => (await import("../cardArt/otaPayload.js")).injectCardArtPayload(payload),
    reset: async () => (await import("../cardArt/index.js")).resetCardArtToBundled(),
    },
    MERCHANT_IDENTITY_RULES: {
    inject: async (payload) => (await import("../../../shared/merchantIdentityRulesOta.js")).injectMerchantIdentityRulesPayload(payload),
    reset: async () => (await import("../../../shared/merchantIdentityRules.js")).resetMerchantIdentityRulesForTests(),
    },
    BRAND_ASSET_REGISTRY: {
    inject: async (payload) => (await import("../brandAssets/brandAssetRegistryOta.js")).injectBrandAssetRegistryPayload(payload),
    reset: async () => (await import("../brandAssets/brandAssetRegistryCatalog.js")).resetBrandAssetRegistryForTests(),
    },
    ISSUER_CARD_PICKER: {
    inject: async (payload) => (await import("../issuerCardPickerOta.js")).injectIssuerCardPickerPayload(payload),
    reset: async () => (await import("../issuerCardPickerCatalog.js")).resetIssuerCardPickerForTests(),
    },
    IDLE_CASH_RATE_POLICY: {
    inject: async (payload) => (await import("../idleCashRatePolicy.js")).injectOTAIdleCashRatePolicy(payload, { decisionReady: true }),
    reset: async () => (await import("../idleCashRatePolicy.js")).resetIdleCashRatePolicyToBundled(),
    },
    MERCHANT_DATABASE: {
      inject: async (payload) => {
        (await import("../merchantDatabase.js")).injectOTAMerchants(payload);
        return true;
      },
      reset: async () => (await import("../merchantDatabase.js")).resetMerchantDatabaseToBundled(),
    },
  };
}

export function sectionAction(payloadKey) {
  return sectionActions()[payloadKey] ?? null;
}

export function rollbackCapableSectionKeys() {
  return Object.keys(sectionActions()).sort();
}

// What is currently applied, per section. Only ever written after an injector
// reported success, so it never claims more than the runtime holds.
const appliedPayloads = new Map();

export function __resetSectionLedgerForTests() {
  appliedPayloads.clear();
}

/**
 * Begin one application attempt.
 *
 * `applySection` runs a section's injector and marks it; `cacheCandidate`
 * writes the durable candidate; `rollback` puts back everything this attempt
 * touched, including that write; `commit` keeps it.
 */
export function beginSectionAttempt({ actions } = {}) {
  actions = { ...sectionActions(), ...(actions || {}) };
  const restorePoint = new Map(appliedPayloads);
  // Every section whose injector was entered, in application order — not only
  // the ones that finished.
  const touched = [];
  const applied = new Set();
  let cacheSnapshot = null;

  function restoreCache() {
    if (!cacheSnapshot) return null;
    const { key, previous } = cacheSnapshot;
    cacheSnapshot = null;
    try {
      if (previous == null) localStorage.removeItem(key);
      else localStorage.setItem(key, previous);
      return null;
    } catch (error) {
      return { payloadKey: "CANDIDATE_CACHE", reason: error?.message || String(error) };
    }
  }

  return {
    /** The apply/reset pair for a section, honouring any injected override. */
    actionFor: (payloadKey) => actions[payloadKey] ?? null,

    /**
     * Apply one section. The mark is taken before the injector runs, so a
     * section that throws or reports false after mutating is still restored.
     */
    async applySection(payloadKey, payload) {
      const action = actions[payloadKey];
      // Loud rather than silent: a section with no registered rollback would
      // otherwise survive a refused release with no way to put it back.
      if (!action) throw new Error(`No rollback action is registered for ${payloadKey}`);
      if (!touched.includes(payloadKey)) touched.push(payloadKey);
      const ok = Boolean(await action.inject(payload));
      if (ok) {
        applied.add(payloadKey);
        appliedPayloads.set(payloadKey, payload);
      }
      return ok;
    },

    /** Write the candidate to the durable cache, remembering what it replaced. */
    cacheCandidate(key, value) {
      if (!cacheSnapshot) cacheSnapshot = { key, previous: localStorage.getItem(key) };
      localStorage.setItem(key, value);
    },

    touchedSections: () => [...touched],

    async rollback() {
      const restored = [];
      const failures = [];
      // Reverse order, so a section that was applied later is undone first.
      for (const payloadKey of [...touched].reverse()) {
        const action = actions[payloadKey];
        try {
          if (restorePoint.has(payloadKey)) {
            // The payload this runtime last accepted. Re-injecting it is not a
            // new trust decision.
            const restoredOk = await action.inject(restorePoint.get(payloadKey));
            if (restoredOk === false) throw new Error("previous payload no longer applies");
            appliedPayloads.set(payloadKey, restorePoint.get(payloadKey));
          } else {
            // Nothing was applied here before, so bundled is the valid state.
            await action.reset();
            appliedPayloads.delete(payloadKey);
          }
          restored.push(payloadKey);
        } catch (error) {
          failures.push({ payloadKey, reason: error?.message || String(error) });
        }
      }
      const cacheFailure = restoreCache();
      if (cacheFailure) failures.push(cacheFailure);
      if (failures.length > 0) {
        // Reported, never swallowed: a client left mid-restore needs to be
        // visible rather than quietly wrong.
        log.error("ota", `Could not restore ${failures.map((entry) => entry.payloadKey).join(", ")} after a failed application.`);
      }
      return {
        restored: restored.sort(),
        failures,
        unrestored: failures.map((entry) => entry.payloadKey).sort(),
        complete: failures.length === 0,
      };
    },
    commit() {
      cacheSnapshot = null;
      return { committed: [...applied] };
    },
  };
}
