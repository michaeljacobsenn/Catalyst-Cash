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
// What a rollback restores to is the last *committed* release, and the ledger
// holding it moves only at the commit point. Writing it during application made
// a rejected candidate the baseline: when restoring the accepted payload threw,
// the failure was reported but the candidate stayed in the ledger, and the next
// attempt restored to the release this client had already refused.
//
// A restore that fails leaves the section in neither state. That is tracked as
// unresolved rather than smoothed over: a later attempt tries to resolve it,
// and no rollback reports itself complete while any section is still unknown.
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

// The payloads of the last release this client fully accepted, per section.
// Written only at the commit point, so nothing a refused candidate applied can
// become the baseline a later rollback restores to.
const committedPayloads = new Map();

// Sections whose live state could not be put back, and why. Neither the
// committed payload nor the candidate's — unknown.
const unresolvedSections = new Map();

export function __resetSectionLedgerForTests() {
  committedPayloads.clear();
  unresolvedSections.clear();
}

/** Sections whose live value is currently unknown, worst case for the caller. */
export function unresolvedSectionKeys() {
  return [...unresolvedSections.keys()].sort();
}

/**
 * Record that something other than a rollback has returned these sections to
 * bundled. Decision-state revocation does exactly that, and until it said so the
 * committed ledger went on claiming a payload the runtime no longer held — and a
 * section the reset had already made knowable stayed marked unresolved.
 */
export function forgetSectionsResetToBundled(payloadKeys) {
  for (const payloadKey of payloadKeys) {
    committedPayloads.delete(payloadKey);
    unresolvedSections.delete(payloadKey);
  }
}

/**
 * Put every section still in an unknown state back to what was committed.
 *
 * Bounded on purpose: it touches only sections already known to be broken, and
 * it is safe to call on any acceptance — including one that changes nothing, so
 * a stranded section is not held hostage by a digest that never moves.
 */
export async function recoverUnresolvedSections({ actions } = {}) {
  const available = { ...sectionActions(), ...(actions || {}) };
  const recovered = [];
  const failures = [];
  for (const payloadKey of [...unresolvedSections.keys()]) {
    const action = available[payloadKey];
    if (!action) continue;
    try {
      if (committedPayloads.has(payloadKey)) {
        const restored = await action.inject(committedPayloads.get(payloadKey));
        if (restored === false) throw new Error("committed payload no longer applies");
      } else {
        await action.reset();
      }
      unresolvedSections.delete(payloadKey);
      recovered.push(payloadKey);
    } catch (error) {
      // Still unknown. Left marked, so the next attempt tries again.
      failures.push({ payloadKey, reason: error?.message || String(error) });
    }
  }
  if (recovered.length > 0) {
    log.info("ota", `Recovered ${recovered.join(", ")} from an earlier failed restoration.`);
  }
  return { recovered: recovered.sort(), failures, remaining: unresolvedSectionKeys() };
}

/**
 * Begin one application attempt.
 *
 * `applySection` runs a section's injector and stages it; `cacheCandidate`
 * writes the durable candidate; `rollback` puts back everything this attempt
 * touched, including that write; `commit` promotes the staged payloads.
 */
export function beginSectionAttempt({ actions, storage = globalThis.localStorage } = {}) {
  actions = { ...sectionActions(), ...(actions || {}) };
  // Attempt-local. Nothing here reaches the committed ledger until commit().
  const staged = new Map();
  // Every section whose injector was entered, in application order — not only
  // the ones that finished.
  const touched = [];
  let cacheSnapshot = null;

  function restoreCache() {
    if (!cacheSnapshot) return null;
    const { key, previous } = cacheSnapshot;
    cacheSnapshot = null;
    try {
      if (previous == null) storage.removeItem(key);
      else storage.setItem(key, previous);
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
        staged.set(payloadKey, payload);
        // Live state is known again, whatever an earlier attempt left behind.
        unresolvedSections.delete(payloadKey);
      }
      return ok;
    },

    /** Write the candidate to the durable cache, remembering what it replaced. */
    cacheCandidate(key, value) {
      if (!cacheSnapshot) cacheSnapshot = { key, previous: storage.getItem(key) };
      storage.setItem(key, value);
      if (storage.getItem(key) !== value) throw new Error("candidate cache write was not observed");
    },

    async rollback() {
      const restored = [];
      const failures = [];
      // Reverse order, so a section that was applied later is undone first.
      // Sections a previous attempt could not restore are retried as well: their
      // live state is unknown, and this is the next chance to make it known.
      const pending = [...touched].reverse();
      for (const payloadKey of unresolvedSections.keys()) {
        if (!pending.includes(payloadKey)) pending.push(payloadKey);
      }
      for (const payloadKey of pending) {
        const action = actions[payloadKey];
        try {
          if (!action) throw new Error("no rollback action is registered");
          if (committedPayloads.has(payloadKey)) {
            // The payload this runtime last accepted. Re-injecting it is not a
            // new trust decision.
            const restoredOk = await action.inject(committedPayloads.get(payloadKey));
            if (restoredOk === false) throw new Error("committed payload no longer applies");
          } else {
            // Nothing was committed here, so bundled is the valid state.
            await action.reset();
          }
          unresolvedSections.delete(payloadKey);
          restored.push(payloadKey);
        } catch (error) {
          const reason = error?.message || String(error);
          // Not the committed payload and not reliably the candidate's either.
          unresolvedSections.set(payloadKey, reason);
          failures.push({ payloadKey, reason });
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
        unresolved: [...unresolvedSections.keys()].sort(),
        // Never true while a section is still in an unknown state, including one
        // stranded by an earlier attempt.
        complete: failures.length === 0 && unresolvedSections.size === 0,
      };
    },
    /** The commit point: staged payloads become the baseline a rollback uses. */
    commit() {
      for (const [payloadKey, payload] of staged) committedPayloads.set(payloadKey, payload);
      cacheSnapshot = null;
      const unresolved = [...unresolvedSections.keys()].sort();
      if (unresolved.length > 0) {
        // Accepting is still right — refusing every future release over one
        // stranded section would be worse — but it is not a clean acceptance.
        log.warn("ota", `Accepted a release while ${unresolved.join(", ")} remain in an unknown state.`);
      }
      return { committed: [...staged.keys()], unresolved };
    },
  };
}
