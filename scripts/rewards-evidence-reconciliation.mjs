import crypto from "node:crypto";

import {
  currentRewardsParserExecution,
  hasCurrentRewardsParserExecution,
} from "./rewards-evidence-execution.mjs";

import { isRewardsPromotionAuthority } from "./rewards-evidence-accounted-acquisition.mjs";
import {
  REWARDS_EVIDENCE_ALGORITHM_VERSION,
  REWARDS_EVIDENCE_V5_ALGORITHM_VERSION,
  REWARDS_EVIDENCE_V6_ALGORITHM_VERSION,
} from "./catalog-rewards-evidence-security.mjs";

// The Costco derivative profile maps exactly the historical v5 record to the v6 successor.
const V5 = REWARDS_EVIDENCE_V5_ALGORITHM_VERSION;
const V6 = REWARDS_EVIDENCE_V6_ALGORITHM_VERSION;
// An unchanged record carries forward as CURRENT only under the identity the evaluator emits.
const CURRENT_IDENTITY = REWARDS_EVIDENCE_ALGORITHM_VERSION;
const COSTCO_CLAIM_HASHES = {
  historical: "d71a62dfa98696d60ebab286ee4d4a4e7ba1e38e8614dcfd7f50e621ecf909d6",
  current: "ba8c650c86e7c5a4d36642012f7be5eb18f88b0dc88305b6b4d675e17d0795fb",
};
const GOVERNED_COSTCO = new Set([
  "Costco Anywhere Visa Business Card by Citi",
  "Costco Anywhere Visa Card by Citi",
]);
const COSTCO_DERIVATIVE_PROFILE = "COSTCO_V5_TO_V6_EXACT_DERIVATIVE";
const COSTCO_DERIVATIVE_STATUS = "DERIVATIVE_PARSER_BINDING_ONLY";

function compareCodePoints(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

function sortForCanonicalJson(value) {
  if (Array.isArray(value)) return value.map(sortForCanonicalJson);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value)
      .sort(([left], [right]) => compareCodePoints(left, right))
      .map(([key, nested]) => [key, sortForCanonicalJson(nested)]));
  }
  return value;
}

export function canonicalRewardsEvidenceHistoryHash(value) {
  return crypto.createHash("sha256").update(JSON.stringify(sortForCanonicalJson(value))).digest("hex");
}

function observationIdentity(observation) {
  return {
    algorithmVersion: observation?.algorithmVersion,
    cardName: observation?.cardName,
    claimSetHash: observation?.claimSetHash,
    rowFactHash: observation?.rowFactHash,
    sourcePolicyHash: observation?.sourcePolicyHash,
    sourceUrl: observation?.sourceUrl,
  };
}

function identitiesEqual(left, right) {
  return canonicalRewardsEvidenceHistoryHash(left) === canonicalRewardsEvidenceHistoryHash(right);
}

function exactCostcoBinding(historical, current) {
  return GOVERNED_COSTCO.has(historical.cardName)
    && historical.cardName === current.cardName
    && historical.algorithmVersion === V5 && current.algorithmVersion === V6
    && historical.claimSetHash === COSTCO_CLAIM_HASHES.historical
    && current.claimSetHash === COSTCO_CLAIM_HASHES.current
    && historical.rowFactHash === current.rowFactHash
    && historical.sourcePolicyHash === current.sourcePolicyHash
    && historical.sourceUrl === current.sourceUrl;
}

function validParserExecution(value) {
  return hasCurrentRewardsParserExecution(value);
}

/**
 * Source identity records what ran. A named semantic profile—not source bytes—
 * classifies the exact Costco v5-to-v6 derivative map as inactive; it does not
 * authorize a source/fact adoption, receipt, runtime, or active successor.
 */
export function resolveGovernedRewardsEvidencePolicy({ parentObservations, targets, parserExecution }) {
  if (!validParserExecution(parserExecution) || !Array.isArray(parentObservations) || !Array.isArray(targets)) return null;
  const targetByName = new Map(targets.map((target) => [target?.cardName, target]));
  const mappings = parentObservations.flatMap((historical) => {
    const current = targetByName.get(historical?.cardName);
    return exactCostcoBinding(observationIdentity(historical), observationIdentity(current)) ? [{
      cardName: historical.cardName, disposition: "EXACT_DERIVATIVE",
      historical: observationIdentity(historical), current: observationIdentity(current),
    }] : [];
  });
  return {
    schemaVersion: 5,
    parserSourceIdentity: structuredClone(parserExecution),
    semanticProfiles: mappings.length === 0 ? [] : [{
      profileId: COSTCO_DERIVATIVE_PROFILE,
      status: COSTCO_DERIVATIVE_STATUS,
      mappings,
    }],
  };
}

function validatePolicy(policy) {
  if (!policy || policy.schemaVersion !== 5 || !validParserExecution(policy.parserSourceIdentity)
    || !Array.isArray(policy.semanticProfiles) || policy.semanticProfiles.length > 1) return false;
  if (policy.semanticProfiles.length === 0) return true;
  const profile = policy.semanticProfiles[0];
  if (profile?.profileId !== COSTCO_DERIVATIVE_PROFILE || profile.status !== COSTCO_DERIVATIVE_STATUS
    || !Array.isArray(profile.mappings)) return false;
  const keys = new Set();
  for (const mapping of profile.mappings) {
    const historical = observationIdentity(mapping?.historical);
    const current = observationIdentity(mapping?.current);
    const key = canonicalRewardsEvidenceHistoryHash({ historical, current, disposition: mapping?.disposition });
    if (keys.has(key) || mapping?.disposition !== "EXACT_DERIVATIVE"
      || mapping?.cardName !== historical.cardName || !exactCostcoBinding(historical, current)) return false;
    keys.add(key);
  }
  return profile.mappings.length > 0;
}

export { currentRewardsParserExecution };

/** A reconciliation policy that is well-formed and names the evaluator source running now. */
export function isValidReconciliationPolicy(policy) {
  return validatePolicy(policy);
}

/**
 * The D-C7-1 predicates on the pair itself (no ledger): a v5 parent with no acquisition, a current
 * v6 target, a valid policy, and a replacement fetched fresh (not replayed, not revalidated) that
 * returned exactly 200 and reads VERIFIED under v6. Returns null when they hold, else the reason.
 */
export function rewardsPromotionPairRefusal({ parent, replacement, target, policy }) {
  if (parent?.algorithmVersion !== V5 || Object.hasOwn(parent || {}, "acquisition")) return "PROMOTION_PARENT_NOT_V5";
  if (CURRENT_IDENTITY !== V6 || target?.algorithmVersion !== CURRENT_IDENTITY) return "PROMOTION_TARGET_NOT_CURRENT";
  if (!validatePolicy(policy)) return "PROMOTION_POLICY_INVALID";
  if (replacement?.replayedFromAlgorithmVersion != null || replacement?.replayedFromObservationHash != null) return "PROMOTION_REPLAYED";
  if (replacement?.conditionalRevalidation != null) return "PROMOTION_CONDITIONAL";
  if (replacement?.algorithmVersion !== V6) return "PROMOTION_NOT_V6";
  if (replacement?.fetchStatus !== "OK") return "PROMOTION_FETCH_NOT_OK";
  if (replacement?.httpStatus !== 200) return "PROMOTION_HTTP_NOT_200";
  if (replacement?.semanticStatus !== "VERIFIED") return "PROMOTION_NOT_VERIFIED";
  if (!replacement?.acquisition || typeof replacement.acquisition !== "object") return "PROMOTION_UNACCOUNTED";
  return null;
}

/** Source identity is observational; only a named semantic profile can classify a transition. */
export function reconciliationPolicyDisposition(policy, observation, target) {
  if (!validatePolicy(policy)) return "BLOCKED_POLICY";
  if (target?.algorithmVersion !== V6 || !observation) return "SEMANTIC_SUCCESSOR_REQUIRED";
  const profile = policy.semanticProfiles[0];
  const historical = observationIdentity(observation);
  const current = observationIdentity(target);
  const matches = profile?.mappings?.filter((mapping) => mapping.cardName === observation.cardName
    && identitiesEqual(mapping.historical, historical) && identitiesEqual(mapping.current, current));
  return matches?.length === 1 ? "EXACT_DERIVATIVE" : "SEMANTIC_SUCCESSOR_REQUIRED";
}

function validateParentArtifact(parentArtifact, parentArtifactHash, parentArtifactBytes) {
  if (!parentArtifact || !Array.isArray(parentArtifact.observations)
    || !/^[a-f0-9]{64}$/.test(parentArtifactHash || "")
    || !(typeof parentArtifactBytes === "string" || Buffer.isBuffer(parentArtifactBytes))) {
    throw new TypeError("reconciliation parent artifact is invalid");
  }
  const bytes = Buffer.isBuffer(parentArtifactBytes) ? parentArtifactBytes : Buffer.from(parentArtifactBytes);
  if (crypto.createHash("sha256").update(bytes).digest("hex") !== parentArtifactHash) {
    throw new TypeError("reconciliation parent artifact bytes hash is invalid");
  }
  let parsedParent;
  try { parsedParent = JSON.parse(bytes.toString("utf8")); } catch { throw new TypeError("reconciliation parent artifact bytes are invalid JSON"); }
  if (canonicalRewardsEvidenceHistoryHash(parsedParent) !== canonicalRewardsEvidenceHistoryHash(parentArtifact)) {
    throw new TypeError("reconciliation parent artifact bytes do not match input");
  }
  if (parentArtifact.observationsHash && parentArtifact.observationsHash !== canonicalRewardsEvidenceHistoryHash(parentArtifact.observations)) {
    throw new TypeError("reconciliation parent observations hash is invalid");
  }
  uniqueObservations(parentArtifact.observations, "reconciliation parent observations");
}

function validateRetainedHistory(entries) {
  if (!Array.isArray(entries)) throw new TypeError("retained history must be an array");
  const seen = new Set();
  for (const entry of entries) {
    if (!entry || entry.schemaVersion !== 1 || typeof entry.disposition !== "string"
      || !/^[a-f0-9]{64}$/.test(entry.parentArtifactHash || "")
      || !/^[a-f0-9]{64}$/.test(entry.parentObservationHash || "")
      || !/^[a-f0-9]{64}$/.test(entry.currentTargetHash || "")
      || !entry.observation || entry.parentObservationHash !== canonicalRewardsEvidenceHistoryHash(entry.observation)) {
      throw new TypeError("retained history association is invalid");
    }
    const key = entry.parentArtifactHash + "\u0000" + entry.parentObservationHash;
    if (seen.has(key)) throw new TypeError("retained history association is duplicated");
    seen.add(key);
  }
}

function historyEntry({ disposition, observation, parentArtifactHash, target, archivedAt, promotion = null }) {
  return {
    schemaVersion: 1, disposition, archivedAt, parentArtifactHash,
    parentObservationHash: canonicalRewardsEvidenceHistoryHash(observation),
    currentTargetHash: canonicalRewardsEvidenceHistoryHash(target ? observationIdentity(target) : null),
    observation: structuredClone(observation),
    ...(promotion ? { promotion: { attemptId: promotion.attemptId, startsSha256: promotion.startsSha256 } } : {}),
  };
}

function policyDebtEntry({ disposition, observation, target, archivedAt }) {
  return {
    schemaVersion: 1,
    disposition,
    archivedAt,
    targetHash: canonicalRewardsEvidenceHistoryHash(observationIdentity(target)),
    observation: structuredClone(observation),
  };
}

function policyDebtAssociation(entry) {
  return canonicalRewardsEvidenceHistoryHash({
    targetHash: entry?.targetHash,
    observation: entry?.observation,
  });
}

function validatePolicyDebt(entries, label) {
  if (!Array.isArray(entries)) throw new TypeError(label + " must be an array");
  const byAssociation = new Set();
  const byCardName = new Set();
  for (const entry of entries) {
    const cardName = entry?.observation?.cardName;
    if (!entry || entry.schemaVersion !== 1 || typeof entry.disposition !== "string"
      || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(entry.archivedAt || "")
      || !/^[a-f0-9]{64}$/.test(entry.targetHash || "") || typeof cardName !== "string" || !cardName) {
      throw new TypeError(label + " association is invalid");
    }
    const association = policyDebtAssociation(entry);
    if (byAssociation.has(association) || byCardName.has(cardName)) {
      throw new TypeError(label + " association is duplicated");
    }
    byAssociation.add(association);
    byCardName.add(cardName);
  }
}

function uniqueObservations(observations, label) {
  if (!Array.isArray(observations)) throw new TypeError(label + " must be an array");
  const byName = new Map();
  for (const observation of observations) {
    if (!observation || typeof observation.cardName !== "string" || observation.cardName.length === 0 || byName.has(observation.cardName)) {
      throw new TypeError(label + " identities are invalid");
    }
    byName.set(observation.cardName, observation);
  }
  return byName;
}

export function validateRewardsEvidenceReconciliationInput({ parentArtifact, parentArtifactHash, parentArtifactBytes, targets, policy, asOf }) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(asOf || "")) throw new TypeError("reconciliation clock is invalid");
  validateParentArtifact(parentArtifact, parentArtifactHash, parentArtifactBytes);
  if (policy != null && !validatePolicy(policy)) throw new TypeError("reconciliation policy is invalid");
  uniqueObservations(targets, "reconciliation targets");
  validateRetainedHistory(parentArtifact.retainedHistory || []);
  validatePolicyDebt(parentArtifact.policyDebt || [], "reconciliation parent policy debt");
}

function disposition(cardName, currentDisposition, retained, policyDisposition = null) {
  return {
    cardName,
    disposition: currentDisposition,
    retained,
    ...(policyDisposition ? { policyDisposition } : {}),
  };
}

/**
 * Reconciles a byte-identified parent. Policy is evaluated before every new current observation.
 * With a `promotionAuthority` issued to an accounted run (D-C7-1), that run's own fresh VERIFIED v6
 * observation replaces its v5 parent, which is retained as REPLACED_BY_NEW_OBSERVATION; this takes
 * precedence over every other disposition. Anything else keeps the parent and sends the
 * replacement to policy debt, as before.
 */
export function reconcileRewardsEvidenceHistory({ parentArtifact, parentArtifactHash, parentArtifactBytes, targets, policy, asOf,
  newObservations = [], promotionAuthority = null }) {
  validateRewardsEvidenceReconciliationInput({ parentArtifact, parentArtifactHash, parentArtifactBytes, targets, policy, asOf });
  const targetsByName = uniqueObservations(targets, "reconciliation targets");
  const newByName = uniqueObservations(newObservations, "reconciliation new observations");
  const retained = structuredClone(parentArtifact.retainedHistory || []);
  const policyDebt = structuredClone(parentArtifact.policyDebt || []);
  validateRetainedHistory(retained);
  validatePolicyDebt(policyDebt, "reconciliation parent policy debt");
  const retainedKeys = new Set(retained.map((entry) => entry.parentArtifactHash + "\u0000" + entry.parentObservationHash));
  const policyDebtAssociations = new Set(policyDebt.map(policyDebtAssociation));
  const policyDebtCards = new Set(policyDebt.map((entry) => entry.observation.cardName));
  const current = [];
  const parentCardNames = new Set(parentArtifact.observations.map((observation) => observation.cardName));
  const dispositions = policyDebt
    .filter((entry) => !parentCardNames.has(entry.observation.cardName))
    .map((entry) => disposition(entry.observation.cardName, entry.disposition, false));
  const dispositionByCardName = new Map(dispositions.map((entry) => [entry.cardName, entry]));
  const retainDisposition = (entry) => {
    const existing = dispositionByCardName.get(entry.cardName);
    if (existing && !identitiesEqual(existing, entry)) {
      throw new TypeError("reconciliation disposition conflicts with inherited policy debt");
    }
    if (!existing) {
      dispositions.push(entry);
      dispositionByCardName.set(entry.cardName, entry);
    }
  };
  const retain = (currentDisposition, observation, target, policyDisposition = null, promotion = null) => {
    const entry = historyEntry({ disposition: currentDisposition, observation, parentArtifactHash, target, archivedAt: asOf, promotion });
    const key = entry.parentArtifactHash + "\u0000" + entry.parentObservationHash;
    if (!retainedKeys.has(key)) { retained.push(entry); retainedKeys.add(key); }
    retainDisposition(disposition(observation.cardName, currentDisposition, true, policyDisposition));
  };
  const retainPolicyDebt = (currentDisposition, observation, target) => {
    const entry = policyDebtEntry({ disposition: currentDisposition, observation, target, archivedAt: asOf });
    const association = policyDebtAssociation(entry);
    if (policyDebtAssociations.has(association)) return;
    if (policyDebtCards.has(observation.cardName)) {
      throw new TypeError("reconciliation policy debt association already exists for card");
    }
    policyDebt.push(entry);
    policyDebtAssociations.add(association);
    policyDebtCards.add(observation.cardName);
  };

  const promotionDecisions = [];
  // Decided on the caller's own replacement object, before any clone: the authority associates by identity.
  const promotionFor = (parent, replacement, target) => {
    if (promotionAuthority === null) return null;
    const refusal = !isRewardsPromotionAuthority(promotionAuthority) ? "PROMOTION_AUTHORITY_UNRECOGNIZED"
      : rewardsPromotionPairRefusal({ parent, replacement, target, policy });
    const decision = refusal ? { promote: false, reason: refusal } : promotionAuthority.decide(replacement);
    promotionDecisions.push(decision.promote
      ? { cardName: parent.cardName, decision: "PROMOTED", attemptId: decision.promotion.attemptId }
      : { cardName: parent.cardName, decision: "REFUSED", reason: decision.reason });
    return decision.promote ? decision.promotion : null;
  };

  for (const parent of parentArtifact.observations) {
    const target = targetsByName.get(parent.cardName);
    const replacement = newByName.get(parent.cardName);
    if (!target) retain("TARGET_REMOVED", parent, null);
    else if (!replacement) {
      if (target.algorithmVersion === CURRENT_IDENTITY && identitiesEqual(observationIdentity(parent), observationIdentity(target))) {
        current.push(structuredClone(parent));
        retainDisposition(disposition(parent.cardName, "CURRENT", false));
      } else retain(reconciliationPolicyDisposition(policy, parent, target), parent, target);
    } else if (!identitiesEqual(observationIdentity(replacement), observationIdentity(target))) {
      throw new TypeError("reconciliation replacement does not match its current target");
    } else if (identitiesEqual(replacement, parent)) {
      current.push(structuredClone(parent));
      retainDisposition(disposition(parent.cardName, "CURRENT", false));
    } else {
      const promotion = promotionFor(parent, replacement, target);
      if (promotion) {
        current.push(structuredClone(replacement));
        retain("REPLACED_BY_NEW_OBSERVATION", parent, target, null, promotion);
      } else {
        const policyDisposition = reconciliationPolicyDisposition(policy, parent, target);
        retain(policyDisposition, parent, target);
        retainPolicyDebt(policyDisposition, replacement, target);
      }
    }
  }

  for (const [cardName, observation] of newByName) {
    if (!targetsByName.has(cardName) || parentArtifact.observations.some((parent) => parent.cardName === cardName)) continue;
    const target = targetsByName.get(cardName);
    if (!identitiesEqual(observationIdentity(observation), observationIdentity(target))) throw new TypeError("reconciliation new observation does not match its current target");
    const policyDisposition = reconciliationPolicyDisposition(policy, null, target);
    retainDisposition(disposition(cardName, policyDisposition, false));
    retainPolicyDebt(policyDisposition, observation, target);
  }

  current.sort((left, right) => compareCodePoints(left.cardName, right.cardName));
  retained.sort((left, right) => compareCodePoints(left.observation.cardName, right.observation.cardName) || compareCodePoints(left.parentObservationHash, right.parentObservationHash));
  policyDebt.sort((left, right) => compareCodePoints(left.observation.cardName, right.observation.cardName) || compareCodePoints(left.archivedAt, right.archivedAt));
  validatePolicyDebt(policyDebt, "reconciliation policy debt");
  dispositions.sort((left, right) => compareCodePoints(left.cardName, right.cardName));
  const missingCurrentTargetCardNames = [...targetsByName.keys()].filter((cardName) => !current.some((observation) => observation.cardName === cardName)).sort(compareCodePoints);
  const retainedCatalogDebt = structuredClone(parentArtifact.catalogDebt || []);
  const accounting = {
    parentObservationCount: parentArtifact.observations.length,
    currentObservationCount: current.length,
    retainedHistoryCount: retained.length,
    policyDebtCount: policyDebt.length,
    missingCurrentTargetCount: missingCurrentTargetCardNames.length,
    missingCurrentTargetCardNames,
    dispositionCount: dispositions.length,
  };
  return {
    reconciliationPolicy: policy == null ? null : structuredClone(policy),
    predecessorEnvelope: { schemaVersion: 1, parentArtifactHash, parentArtifactBytesBase64: Buffer.from(parentArtifactBytes).toString("base64") },
    observations: current,
    retainedCatalogDebt,
    retainedCatalogDebtHash: canonicalRewardsEvidenceHistoryHash(retainedCatalogDebt),
    retainedHistory: retained,
    retainedHistoryHash: canonicalRewardsEvidenceHistoryHash(retained),
    policyDebt,
    policyDebtHash: canonicalRewardsEvidenceHistoryHash(policyDebt),
    accounting,
    dispositions,
    promotionDecisions,
  };
}
