import { isVerifiedCatalogEnvelope } from "../../../shared/catalogEnvelopeSignature.js";
import { servedWindows } from "../../../shared/catalogRowFreshness.js";
import { setDecisionRowWindows } from "../../../shared/recordCurrentnessRuntime.js";
import { log } from "../logger.js";
import { catalogAuthorizationEnd, revokeDecisionSensitiveCatalogState, scheduleDecisionStateRevocation, suspendDecisionStateAuthorization } from "./decisionStateRevocation.js";
import { beginSectionAttempt, recoverUnresolvedSections } from "./sectionRollback.js";
import { ADMISSION, admitCatalogEnvelope, applyAdmissionSideEffects, commitAcceptedRelease } from "./releaseAdmission.js";
import { prepareRewardsRecordAdmission, suspendRewardsRecords, restoreRewardsRecords,
  commitRewardsRecords, hasRewardsRecordSnapshot } from "./rewardsRecordAdmission.js";
const attempts = new WeakMap();
let previousEnvelope = null;
let appliedReleaseDigest = null;
export function resetAppliedCatalogDigest() { appliedReleaseDigest = null; }

async function abandonApplication(attempt, failedSection, error = null, stage = "SECTION") {
  const rollback = await attempt.rollback();
  const previous = attempts.get(attempt);
  if (rollback.complete) suspendDecisionStateAuthorization();
  if (!(rollback.complete && previous?.restore())) {
    await revokeDecisionSensitiveCatalogState();
  }
  // Deliberately null rather than the previous digest: a restored runtime is
  // worth re-applying the next time that release is offered, and claiming a
  // digest the rollback may only partly have reached would be worse.
  appliedReleaseDigest = null;
  log.error("ota", `Catalog application abandoned at ${stage}`
    + `${failedSection ? ` (${failedSection})` : ""}${error ? `: ${error.message || error}` : ""};`
    + ` restored ${rollback.restored.length}, unrestored: ${rollback.complete ? "none" : rollback.unrestored.join(", ")}.`);
  return {
    accepted: false,
    hotApplied: false,
    catalogVersion: null,
    failedSection,
    failedStage: stage,
    partialApplication: true,
    rollback,
  };
}

export async function applyCatalogApplication(envelope, options = {}, context) {
  const { validateCatalogEnvelope, validateMerchantsPayload, knownCatalogSectionKeys,
    DECISION_SENSITIVE_PAYLOAD_KEYS, shouldApplySection, grantAppliedDecisionSection,
    asyncSectionKeys, validateCardArtPayload, OTA_DATA_SECTION_HANDLERS,
    OTA_VERIFIED_CATALOG_ENVELOPE_KEY, OTA_CATALOG_FAILED_AT_KEY } = context;
  // Admission runs before anything is revoked. Revoking first and refusing
  // second tore down live monetary authorization on the strength of an envelope
  // that was then discarded.
  const admission = await admitCatalogEnvelope(envelope, {
    isVerified: isVerifiedCatalogEnvelope,
    isValid: validateCatalogEnvelope,
    storage: options.storage,
    subtle: options.subtle,
    // MERCHANT_DATABASE's validator lives here rather than in a section module.
    extraValidators: { MERCHANT_DATABASE: (payload) => validateMerchantsPayload(payload) },
    knownSectionKeys: knownCatalogSectionKeys(),
  });
  if (!admission.admitted) {
    applyAdmissionSideEffects(admission, {
      removeStoredEnvelope: () => localStorage.removeItem(OTA_VERIFIED_CATALOG_ENVELOPE_KEY),
    });
    return { accepted: false, hotApplied: false, catalogVersion: null, admission: admission.outcome };
  }
  let prepared;
  try { prepared = await prepareRewardsRecordAdmission(envelope); }
  catch (error) { return { accepted: false, hotApplied: false, catalogVersion: null, failedStage: "RECORD_ADMISSION", reason: error.message }; }
  if (admission.identity?.contentDigest
    && admission.identity.contentDigest === appliedReleaseDigest) {
    // Nothing to apply, but a stranded section still gets a recovery pass —
    // otherwise it stays unknown for as long as this digest is the newest.
    const { recovered, remaining } = await recoverUnresolvedSections({ actions: options.sectionActions });
    return {
      accepted: true,
      hotApplied: false,
      unchanged: true,
      catalogVersion: envelope.version || envelope.catalogVersion || null,
      admission: admission.outcome,
      recoveredSections: recovered,
      unresolvedSections: remaining,
    };
  }
  const hadRecords = hasRewardsRecordSnapshot();
  const previousRecords = suspendRewardsRecords();
  const previousGrants = context.decisionGrants();
  suspendDecisionStateAuthorization();

  const attempt = beginSectionAttempt({ actions: options.sectionActions, storage: options.storage ?? globalThis.localStorage });
  attempts.set(attempt, { restore() {
    if (!previousEnvelope || !isVerifiedCatalogEnvelope(previousEnvelope)
      || Date.parse(catalogAuthorizationEnd(previousEnvelope)) <= Date.now()) return false;
    restoreRewardsRecords(previousRecords);
    for (const grant of previousGrants) context.restoreDecisionGrant(grant);
    if (previousGrants.length) scheduleDecisionStateRevocation(previousEnvelope);
    return true;
  } });
  let accepted = true;
  let hotApplied = false;
  let failedSection = null;
  // An injector that throws is the case prevalidation cannot cover: a runtime
  // error or a storage fault on a payload that passed its own validator. It is
  // caught here so the sections already applied are put back rather than left.
  try {
    const pendingDecisionGrants = new Set();
    const catalogVersion = envelope.version || envelope.catalogVersion || null;
    const withhold = (payloadKey) => log.warn("ota",
      `Withheld ${payloadKey}: no exact release-bound record currentness authorization.`);
    const authorize = async (payloadKey) => {
      const authorized = await shouldApplySection(envelope, payloadKey, options);
      if (!authorized) withhold(payloadKey);
      return authorized;
    };
    const stageDecisionGrant = (payloadKey) => {
      if (DECISION_SENSITIVE_PAYLOAD_KEYS.has(payloadKey)
        && !(prepared && payloadKey === "REWARDS_CATALOG")) {
        pendingDecisionGrants.add(payloadKey);
      }
    };

    if (envelope.REWARDS_CATALOG != null) {
      const rewardsAuthorized = Boolean(prepared) || await authorize("REWARDS_CATALOG");
      const valuationsAuthorized = envelope.VALUATIONS == null
        || await authorize("VALUATIONS");
      // A daily catalog vouches for each row by itself, so unchecked point values hold back only the
      // comparisons that need them, never the cards.
      if (rewardsAuthorized && (valuationsAuthorized || envelope.ROW_FRESHNESS != null)) {
        // The package applies the catalog, its evidence, the valuations and
        // their metadata atomically, so the whole verified envelope is what the
        // attempt records and what a rollback re-applies.
        const applied = await attempt.applySection("REWARDS_CATALOG", envelope);
        if (!applied) failedSection = failedSection || "REWARDS_CATALOG";
        accepted = accepted && applied;
        hotApplied = hotApplied || applied;
        if (applied) {
          stageDecisionGrant("REWARDS_CATALOG");
          if (envelope.VALUATIONS != null && valuationsAuthorized) stageDecisionGrant("VALUATIONS");
        }
      }
    } else if (envelope.VALUATIONS != null) {
      withhold("VALUATIONS");
      accepted = false;
    }

    for (const payloadKey of asyncSectionKeys()) {
      if (envelope[payloadKey] == null) continue;
      if (!await authorize(payloadKey)) continue;
      const applied = await attempt.applySection(payloadKey, envelope[payloadKey]);
      if (!applied) failedSection = failedSection || payloadKey;
      accepted = accepted && applied;
      hotApplied = hotApplied || applied;
      if (applied) stageDecisionGrant(payloadKey);
    }

    if (envelope.MERCHANT_DATABASE != null && await authorize("MERCHANT_DATABASE")) {
      const applied = validateMerchantsPayload(envelope.MERCHANT_DATABASE)
        && await attempt.applySection("MERCHANT_DATABASE", envelope.MERCHANT_DATABASE);
      if (!applied) failedSection = failedSection || "MERCHANT_DATABASE";
      accepted = accepted && applied;
      hotApplied = hotApplied || applied;
      if (applied) stageDecisionGrant("MERCHANT_DATABASE");
    }

    if (envelope.CARD_ART != null) {
      const applied = validateCardArtPayload(envelope.CARD_ART)
        && await attempt.applySection("CARD_ART", envelope.CARD_ART);
      if (!applied) failedSection = failedSection || "CARD_ART";
      accepted = accepted && applied;
      hotApplied = hotApplied || applied;
    }

    for (const handler of OTA_DATA_SECTION_HANDLERS) {
      const sectionPayload = envelope[handler.payloadKey];
      if (sectionPayload == null) continue;
      if (!await authorize(handler.payloadKey)) continue;
      // Through the attempt, so applying a section and restoring it are the
      // same definition and no handler can apply without a rollback.
      const applied = await attempt.applySection(handler.payloadKey, sectionPayload);
      if (!applied) failedSection = failedSection || handler.payloadKey;
      accepted = accepted && applied;
      hotApplied = hotApplied || applied;
      if (applied) stageDecisionGrant(handler.payloadKey);
    }

    if (!accepted) return abandonApplication(attempt, failedSection);

    for (const payloadKey of pendingDecisionGrants) {
      if (!grantAppliedDecisionSection(envelope, payloadKey, options)) {
        return abandonApplication(attempt, payloadKey, null, "DECISION_GRANT");
      }
    }
    if (pendingDecisionGrants.size > 0
      && !scheduleDecisionStateRevocation(envelope, options)) {
      return abandonApplication(attempt, "RECORD_CURRENTNESS", null, "REVOCATION_SCHEDULE");
    }

    // Before the irreversible commit: whatever an earlier attempt stranded gets
    // one more chance, and what remains is named in the result, not just logged.
    const recovery = await recoverUnresolvedSections({ actions: options.sectionActions });

    if (options.cache === true) {
      // Before the floor, because this write is reversible and the floor is
      // not. Caching after the commit point would leave a failure with nothing
      // to roll back to.
      try {
        attempt.cacheCandidate(options.cacheKey || OTA_VERIFIED_CATALOG_ENVELOPE_KEY,
          options.cacheValue || JSON.stringify(envelope));
      } catch (error) {
        return abandonApplication(attempt, null, error, "CANDIDATE_CACHE");
      }
    }
    // Committed only here, after every section applied and every decision grant
    // succeeded. Committing on a partial application would measure the next
    // candidate against a release this client never finished installing.
    const commit = await commitAcceptedRelease(envelope, {
      identity: admission.identity,
      storage: options.storage,
      subtle: options.subtle,
    });
    if (!commit.recorded) {
      // Without a durable floor the next session cannot order the release after
      // this one, so the update is refused rather than applied on a promise that
      // was never kept.
      const abandoned = await abandonApplication(attempt, null, null, "FLOOR_COMMIT");
      return { ...abandoned, admission: ADMISSION.ADMITTED, floorCommit: commit.reason };
    }
    // The commit point. The floor now names this release, so the previous one
    // can no longer be restored: putting those sections back would leave the
    // runtime below a floor that refuses to return to it. Anything that fails
    // from here is reported against an accepted release, not rolled back.
    appliedReleaseDigest = admission.identity?.contentDigest ?? null;
    setDecisionRowWindows(envelope.ROW_FRESHNESS && servedWindows(envelope.ROW_FRESHNESS));
    // A release can be accepted while a section is still unknown. Reported,
    // never smoothed into a clean acceptance.
    const { unresolved } = attempt.commit();
    if (prepared || hadRecords) commitRewardsRecords(prepared);
    previousEnvelope = envelope;
    const applied = { accepted: true, hotApplied, catalogVersion, unchanged: false, recoveredSections: recovery.recovered, unresolvedSections: unresolved };
    try {
      localStorage.removeItem(OTA_CATALOG_FAILED_AT_KEY);
    } catch (error) {
      log.error("ota", `Accepted ${catalogVersion || "a release"}, but cleanup after the`
        + ` commit failed: ${error?.message || error}. The floor has already advanced.`);
      return { ...applied, postCommitCleanup: "FAILED" };
    }
    return applied;
  } catch (error) {
    return abandonApplication(attempt, failedSection, error, "UNCAUGHT");
  }
}
