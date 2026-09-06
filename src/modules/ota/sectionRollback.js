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
// Deliberately narrow: only sections this attempt actually touched are
// restored, nothing is cleared globally, and no user data is involved.

import { log } from "../logger.js";

/**
 * Lazy per-section apply and reset. These live here rather than in ota.js
 * because restoration needs exactly the same injectors the application uses;
 * keeping one copy is what makes "put it back" mean the same thing as "apply".
 */
function sectionActions() {
  return {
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
 * `recordApplied` is called after each successful section. `rollback` puts back
 * only what this attempt touched; `commit` keeps it.
 */
export function beginSectionAttempt({ actions } = {}) {
  actions = { ...sectionActions(), ...(actions || {}) };
  const restorePoint = new Map(appliedPayloads);
  const touched = [];
  return {
    /** The apply/reset pair for a section, honouring any injected override. */
    actionFor: (payloadKey) => actions[payloadKey] ?? null,
    recordApplied(payloadKey, payload) {
      if (!actions[payloadKey]) return;
      touched.push(payloadKey);
      appliedPayloads.set(payloadKey, payload);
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
            const applied = await action.inject(restorePoint.get(payloadKey));
            if (applied === false) throw new Error("previous payload no longer applies");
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
      if (failures.length > 0) {
        // Reported, never swallowed: a client left mid-restore needs to be
        // visible rather than quietly wrong.
        log.error("ota", `Could not restore ${failures.map((entry) => entry.payloadKey).join(", ")} after a failed application.`);
      }
      return { restored: restored.sort(), failures, complete: failures.length === 0 };
    },
    commit() {
      return { committed: [...touched] };
    },
  };
}
