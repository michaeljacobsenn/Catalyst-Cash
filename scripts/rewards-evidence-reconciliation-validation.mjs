import crypto from "node:crypto";

import {
  rewardsAcquisitionBlockErrors,
  rewardsAcquisitionLineageErrors,
  rewardsAcquisitionStartsSha256,
  verifyRewardsAcquisitionAgainstLedger,
} from "./rewards-evidence-accounted-acquisition.mjs";
import {
  canonicalRewardsEvidenceHistoryHash,
  reconciliationPolicyDisposition,
  retryPredecessorFor,
  rewardsPromotionPairRefusal,
} from "./rewards-evidence-reconciliation.mjs";
import { classifyRewardsEvidenceArtifact } from "./rewards-evidence-reconciliation-classification.mjs";
import { historicalTargetContext } from "./rewards-evidence-target-context.mjs";
import { REWARDS_EVIDENCE_ALGORITHM_VERSION } from "./catalog-rewards-evidence-security.mjs";

function compareCodePoints(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

function recordKey(observation) {
  return String(observation?.cardName || "");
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

function equal(left, right) {
  return canonicalRewardsEvidenceHistoryHash(left) === canonicalRewardsEvidenceHistoryHash(right);
}

function decodedEnvelope(artifact) {
  const envelope = artifact?.predecessorEnvelope;
  if (envelope === undefined || envelope === null) {
    return { parentArtifact: null, parentArtifactHash: null, error: "RECONCILIATION_PREDECESSOR_MISSING" };
  }
  if (typeof envelope !== "object") return { parentArtifact: null, parentArtifactHash: null, error: "RECONCILIATION_PREDECESSOR_ALTERED" };
  if (envelope.schemaVersion !== 1 || !/^[a-f0-9]{64}$/.test(envelope.parentArtifactHash || "")
    || typeof envelope.parentArtifactBytesBase64 !== "string") {
    return { parentArtifact: null, parentArtifactHash: null, error: "RECONCILIATION_PREDECESSOR_ALTERED" };
  }
  try {
    const bytes = Buffer.from(envelope.parentArtifactBytesBase64, "base64");
    if (bytes.toString("base64") !== envelope.parentArtifactBytesBase64
      || crypto.createHash("sha256").update(bytes).digest("hex") !== envelope.parentArtifactHash) {
      throw new Error("hash mismatch");
    }
    return {
      parentArtifact: JSON.parse(bytes.toString("utf8")),
      parentArtifactHash: envelope.parentArtifactHash,
      error: null,
    };
  } catch {
    return { parentArtifact: null, parentArtifactHash: null, error: "RECONCILIATION_PREDECESSOR_ALTERED" };
  }
}

function resolvedPredecessor(artifact, explicitParent, explicitHash) {
  const embedded = decodedEnvelope(artifact);
  if (embedded.error) return embedded;
  if (explicitParent && !equal(explicitParent, embedded.parentArtifact)) {
    return { parentArtifact: null, parentArtifactHash: null, error: "RECONCILIATION_PREDECESSOR_ALTERED" };
  }
  if (explicitHash && explicitHash !== embedded.parentArtifactHash) {
    return { parentArtifact: null, parentArtifactHash: null, error: "RECONCILIATION_PREDECESSOR_ALTERED" };
  }
  return embedded;
}

function historyAssociation(entry) {
  return entry.parentArtifactHash + "\u0000" + entry.parentObservationHash;
}

function policyDebtAssociation(entry) {
  return canonicalRewardsEvidenceHistoryHash({
    targetHash: entry?.targetHash,
    observation: entry?.observation,
  });
}

function expectedDisposition(cardName, disposition, retained, policyDisposition = null) {
  return { cardName, disposition, retained, ...(policyDisposition ? { policyDisposition } : {}) };
}

const MAX_RECONCILIATION_PREDECESSOR_DEPTH = 32;

function predecessorEligibilityErrors({ parentArtifact, targets, depth, acceptTestAcquisition, currentCatalogBytes, catalogBytesBySha256 }) {
  if (classifyRewardsEvidenceArtifact(parentArtifact).kind === "LEGACY_ROOT") return [];
  if (depth >= MAX_RECONCILIATION_PREDECESSOR_DEPTH) {
    return ["RECONCILIATION_PREDECESSOR_CHAIN_TOO_DEEP"];
  }
  const parentValidation = validateReconciledRewardsEvidenceHistory({
    artifact: parentArtifact,
    targets,
    acceptTestAcquisition,
    currentCatalogBytes,
    catalogBytesBySha256,
    _predecessorDepth: depth + 1,
  });
  return parentValidation.errors.map((error) => "RECONCILIATION_PREDECESSOR_INELIGIBLE:" + error);
}

/**
 * The D-C7-1 promotion of `current` over `parent`, as recorded: the parent's retained entry is
 * REPLACED_BY_NEW_OBSERVATION and names exactly this acquisition, and the pair predicates hold
 * again now. The block itself is checked with every other block.
 */
function promotionHolds({ parent, current, target, retained, policy }) {
  return Boolean(retained && retained.disposition === "REPLACED_BY_NEW_OBSERVATION"
    && retained.promotion && typeof retained.promotion === "object"
    && Object.keys(retained.promotion).sort().join(",") === "attemptId,startsSha256"
    && typeof current?.acquisition?.attemptId === "string"
    && retained.promotion.attemptId === current.acquisition.attemptId
    && Array.isArray(current.acquisition.starts)
    && retained.promotion.startsSha256 === rewardsAcquisitionStartsSha256(current.acquisition.starts)
    && rewardsPromotionPairRefusal({ parent, replacement: current, target, policy }) === null);
}

/**
 * Validates an inactive reconciled artifact. It does not authorize a receipt,
 * runtime, or canonical write.
 *
 * Acquisition blocks are checked structurally everywhere. With `acquisitionLedger: { path }` the
 * top-level artifact's blocks are also re-verified against that ledger, read now, and the result
 * reports `acquisitionLedgerVerified` (never read from the artifact). Predecessors are validated
 * structurally only: every block of the lineage is carried into the top-level artifact.
 */
export function validateReconciledRewardsEvidenceHistory({
  artifact,
  parentArtifact = null,
  parentArtifactHash = null,
  targets,
  acquisitionLedger = null,
  acceptTestAcquisition = false,
  currentCatalogBytes = null,
  catalogBytesBySha256 = null,
  _predecessorDepth = 0,
}) {
  const errors = [];
  if (classifyRewardsEvidenceArtifact(artifact).kind !== "RECONCILED") {
    return { valid: false, errors: ["RECONCILIATION_ARTIFACT_MARKERS_MISSING"] };
  }
  if (!artifact || !Array.isArray(artifact.observations) || !Array.isArray(artifact.retainedHistory)
    || !Array.isArray(artifact.policyDebt) || !artifact.accounting || !Array.isArray(targets)) {
    return { valid: false, errors: ["RECONCILIATION_ARTIFACT_SHAPE_INVALID"] };
  }
  // S3g (H1): a generation that records the catalog it was written against is judged against the
  // targets of exactly those bytes (content-addressed, fail closed), never against a later catalog.
  if (artifact.targetContext !== undefined) {
    const context = historicalTargetContext(artifact.targetContext, { algorithmVersion: artifact.algorithmVersion,
      currentCatalogBytes, catalogBytesBySha256 });
    if (!context) return { valid: false, errors: ["RECONCILIATION_TARGET_CONTEXT_UNAVAILABLE"] };
    // The context must be the one the rest of the generation was built from.
    if (artifact.rewardsCatalogHash !== context.rewardsCatalogHash || artifact.sourceRegistryHash !== context.sourceRegistryHash) {
      return { valid: false, errors: ["RECONCILIATION_TARGET_CONTEXT_MISMATCH"] };
    }
    targets = context.targets;
  }
  const predecessor = resolvedPredecessor(artifact, parentArtifact, parentArtifactHash);
  if (predecessor.error) return { valid: false, errors: [predecessor.error] };
  parentArtifact = predecessor.parentArtifact;
  parentArtifactHash = predecessor.parentArtifactHash;
  if (!/^[a-f0-9]{64}$/.test(parentArtifactHash || "")
    || !parentArtifact || !Array.isArray(parentArtifact.observations)) {
    return { valid: false, errors: ["RECONCILIATION_PARENT_OR_TARGETS_INVALID"] };
  }
  errors.push(...predecessorEligibilityErrors({ parentArtifact, targets, depth: _predecessorDepth, acceptTestAcquisition,
    currentCatalogBytes, catalogBytesBySha256 }));
  if (artifact.retainedHistoryHash !== canonicalRewardsEvidenceHistoryHash(artifact.retainedHistory)) {
    errors.push("RETAINED_HISTORY_HASH_MISMATCH");
  }
  if (artifact.policyDebtHash !== canonicalRewardsEvidenceHistoryHash(artifact.policyDebt)) {
    errors.push("POLICY_DEBT_HASH_MISMATCH");
  }
  if (!Array.isArray(artifact.retainedCatalogDebt)
    || !equal(artifact.retainedCatalogDebt, parentArtifact.catalogDebt || [])) {
    errors.push("RETAINED_CATALOG_DEBT_PARENT_MISMATCH");
  }
  if (artifact.retainedCatalogDebtHash !== canonicalRewardsEvidenceHistoryHash(artifact.retainedCatalogDebt || [])) {
    errors.push("RETAINED_CATALOG_DEBT_HASH_MISMATCH");
  }
  const parentByName = new Map();
  for (const observation of parentArtifact.observations) {
    const key = recordKey(observation);
    if (!key || parentByName.has(key)) errors.push("PARENT_OBSERVATION_IDENTITIES_INVALID");
    parentByName.set(key, observation);
  }
  const targetByName = new Map();
  for (const target of targets) {
    const key = recordKey(target);
    if (!key || targetByName.has(key)) errors.push("CURRENT_TARGET_IDENTITIES_INVALID");
    targetByName.set(key, target);
  }
  const parentPolicyDebt = new Map();
  for (const entry of parentArtifact.policyDebt || []) {
    const association = policyDebtAssociation(entry);
    const cardName = recordKey(entry?.observation);
    if (!entry || parentPolicyDebt.has(association) || [...parentPolicyDebt.values()]
      .some((parentEntry) => recordKey(parentEntry.observation) === cardName)) {
      errors.push("PARENT_POLICY_DEBT_INVALID");
      continue;
    }
    parentPolicyDebt.set(association, entry);
  }
  const policyDebtByAssociation = new Map();
  const policyDebtByCardName = new Map();
  for (const entry of artifact.policyDebt) {
    const target = targetByName.get(recordKey(entry?.observation));
    const parent = parentByName.get(recordKey(entry?.observation));
    const expected = reconciliationPolicyDisposition(artifact.reconciliationPolicy, parent || null, target);
    const association = policyDebtAssociation(entry);
    const cardName = recordKey(entry?.observation);
    // A carried entry was judged in its own generation (the predecessor recursion); it is never
    // re-judged against a parent or target that has since moved on (it must stay byte-equal).
    const carried = parentPolicyDebt.has(association) && equal(parentPolicyDebt.get(association), entry);
    if (!entry || entry.schemaVersion !== 1 || typeof entry.disposition !== "string"
      || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(entry.archivedAt || "")
      || !/^[a-f0-9]{64}$/.test(entry.targetHash || "") || !entry.observation
      || (!carried && (!target || !equal(observationIdentity(entry.observation), observationIdentity(target))
        || entry.targetHash !== canonicalRewardsEvidenceHistoryHash(observationIdentity(target))
        || entry.disposition !== expected))
      || policyDebtByAssociation.has(association)
      || policyDebtByCardName.has(cardName)) {
      errors.push("POLICY_DEBT_ASSOCIATION_INVALID");
    }
    policyDebtByAssociation.set(association, entry);
    policyDebtByCardName.set(cardName, entry);
  }
  for (const [association, entry] of parentPolicyDebt) {
    const childEntry = policyDebtByAssociation.get(association);
    if (!childEntry || !equal(childEntry, entry)) {
      errors.push("POLICY_DEBT_PREDECESSOR_MISMATCH");
    }
  }
  const parentRetained = new Map();
  for (const entry of parentArtifact.retainedHistory || []) {
    if (!entry || historyAssociation(entry).includes("undefined")) {
      errors.push("PARENT_RETAINED_HISTORY_INVALID");
      continue;
    }
    parentRetained.set(historyAssociation(entry), entry);
  }
  const historyByAssociation = new Map();
  const historyByImmediateParentHash = new Map();
  for (const entry of artifact.retainedHistory) {
    if (!entry || entry.schemaVersion !== 1 || !/^[a-f0-9]{64}$/.test(entry.parentArtifactHash || "")
      || typeof entry.disposition !== "string" || !entry.observation
      || entry.parentObservationHash !== canonicalRewardsEvidenceHistoryHash(entry.observation)
      || !/^[a-f0-9]{64}$/.test(entry.currentTargetHash || "")) {
      errors.push("RETAINED_HISTORY_ASSOCIATION_INVALID");
      continue;
    }
    const association = historyAssociation(entry);
    if (historyByAssociation.has(association)) {
      errors.push("RETAINED_HISTORY_ASSOCIATION_DUPLICATE");
      continue;
    }
    historyByAssociation.set(association, entry);
    if (entry.parentArtifactHash !== parentArtifactHash) {
      if (!equal(parentRetained.get(association), entry)) errors.push("RETAINED_HISTORY_FOREIGN");
      continue;
    }
    if (historyByImmediateParentHash.has(entry.parentObservationHash)) {
      errors.push("RETAINED_HISTORY_ASSOCIATION_DUPLICATE");
      continue;
    }
    const parent = parentByName.get(recordKey(entry.observation));
    const target = targetByName.get(recordKey(entry.observation));
    if (!parent || !equal(parent, entry.observation)) {
      errors.push("RETAINED_HISTORY_PARENT_MISMATCH");
      continue;
    }
    if (!equal(entry.currentTargetHash, canonicalRewardsEvidenceHistoryHash(target ? observationIdentity(target) : null))) {
      errors.push("RETAINED_HISTORY_TARGET_MISMATCH");
    }
    historyByImmediateParentHash.set(entry.parentObservationHash, entry);
  }
  for (const [association, entry] of parentRetained) {
    if (!equal(historyByAssociation.get(association), entry)) errors.push("RETAINED_HISTORY_PREDECESSOR_MISMATCH");
  }
  // Carried logs (P3): each child keeps its parent's entries byte-equal; only new entries are judged.
  const carriedLog = (field, label) => {
    const entries = artifact[field] === undefined ? [] : artifact[field];
    const parentEntries = parentArtifact[field] === undefined ? [] : parentArtifact[field];
    if (!Array.isArray(entries) || !Array.isArray(parentEntries)) {
      errors.push(label + "_SHAPE_INVALID");
      return { fresh: [], all: [] };
    }
    const hashField = field + "Hash";
    if (entries.length === 0 ? artifact[hashField] !== undefined || artifact[field] !== undefined
      : artifact[hashField] !== canonicalRewardsEvidenceHistoryHash(entries)) {
      errors.push(label + "_HASH_MISMATCH");
    }
    const childHashes = new Set(entries.map((entry) => canonicalRewardsEvidenceHistoryHash(entry)));
    const parentHashes = new Set(parentEntries.map((entry) => canonicalRewardsEvidenceHistoryHash(entry)));
    if ([...parentHashes].some((hash) => !childHashes.has(hash))) errors.push(label + "_PREDECESSOR_MISMATCH");
    return { fresh: entries.filter((entry) => !parentHashes.has(canonicalRewardsEvidenceHistoryHash(entry))), all: entries };
  };
  const resolutions = carriedLog("retainedResolutions", "ACQUISITION_RESOLUTIONS");
  const attempts = carriedLog("acquisitionAttempts", "ACQUISITION_ATTEMPTS");
  const currentsByName = new Map((artifact.observations || []).map((observation) => [recordKey(observation), observation]));
  const consumedHistory = new Set();
  for (const resolution of resolutions.all) {
    const key = historyAssociation(resolution?.history || {});
    if (consumedHistory.has(key)) errors.push("ACQUISITION_RESOLUTION_INVALID");
    consumedHistory.add(key);
  }
  // A new resolution (P3) holds when this card had no current in the parent, and its one unconsumed
  // v5 retained history entry (inherited, as the parent consumed it) is the predecessor of this
  // run's own current, under every pair predicate.
  const resolvedNow = new Map();
  for (const resolution of resolutions.fresh) {
    const cardName = resolution?.cardName;
    const current = currentsByName.get(cardName);
    const target = targetByName.get(cardName);
    const { entry } = retryPredecessorFor({ retainedHistory: parentArtifact.retainedHistory || [],
      retainedResolutions: parentArtifact.retainedResolutions || [], cardName, target });
    const holds = Boolean(resolution && Object.keys(resolution).sort().join(",") === "attemptId,cardName,history,resolvedAt,schemaVersion,startsSha256"
      && resolution.schemaVersion === 1 && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(resolution.resolvedAt || "")
      && resolution.history && Object.keys(resolution.history).sort().join(",") === "parentArtifactHash,parentObservationHash"
      && typeof cardName === "string" && !parentByName.has(cardName) && !resolvedNow.has(cardName)
      && current && target && entry && historyAssociation(entry) === historyAssociation(resolution.history)
      && equal(historyByAssociation.get(historyAssociation(entry)), entry)
      && current.acquisition?.attemptId === resolution.attemptId && Array.isArray(current.acquisition?.starts)
      && resolution.startsSha256 === rewardsAcquisitionStartsSha256(current.acquisition.starts)
      && rewardsPromotionPairRefusal({ parent: entry.observation, replacement: current, target,
        policy: artifact.reconciliationPolicy }) === null);
    if (!holds) {
      errors.push("ACQUISITION_RESOLUTION_INVALID");
      continue;
    }
    resolvedNow.set(cardName, resolution);
  }
  for (const attempt of attempts.fresh) {
    const target = targetByName.get(attempt?.cardName);
    const observation = attempt?.observation;
    if (!attempt || Object.keys(attempt).sort().join(",") !== "archivedAt,cardName,observation,reason,schemaVersion"
      || attempt.schemaVersion !== 1 || typeof attempt.reason !== "string" || attempt.reason.length === 0
      || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(attempt.archivedAt || "")
      || !observation || observation.cardName !== attempt.cardName || !target
      || !equal(observationIdentity(observation), observationIdentity(target))
      // A refusal before admission has no START and no block; it can never be a successful fetch.
      || (!Object.hasOwn(observation, "acquisition") && observation.fetchStatus === "OK")) {
      errors.push("ACQUISITION_ATTEMPT_INVALID");
    }
  }
  const currentByName = new Map();
  for (const observation of artifact.observations) {
    const key = recordKey(observation);
    if (!key || currentByName.has(key)) {
      errors.push("CURRENT_OBSERVATION_IDENTITIES_INVALID");
      continue;
    }
    currentByName.set(key, observation);
    const target = targetByName.get(key);
    if (!target || !equal(observationIdentity(observation), observationIdentity(target))) {
      errors.push("CURRENT_OBSERVATION_TARGET_MISMATCH");
    }
    const parent = parentByName.get(key);
    if (!parent && !resolvedNow.has(key)) {
      errors.push("CURRENT_OBSERVATION_PARENT_REQUIRED");
    }
    // A refresh (P2) keeps the identity and changes the observation; it is accounted by its promotion.
    if (parent && equal(observationIdentity(observation), observationIdentity(parent))
      && !equal(observation, parent) && !promotionHolds({ parent, current: observation, target,
        retained: historyByImmediateParentHash.get(canonicalRewardsEvidenceHistoryHash(parent)), policy: artifact.reconciliationPolicy })) {
      errors.push("CURRENT_OBSERVATION_PARENT_MISMATCH");
    }
  }
  const allowedDispositions = new Set([
    "BLOCKED_POLICY", "CURRENT", "EXACT_DERIVATIVE", "NEW_CURRENT",
    "REPLACED_BY_NEW_OBSERVATION", "SEMANTIC_SUCCESSOR_REQUIRED", "TARGET_REMOVED",
  ]);
  const expectedDispositions = [];
  for (const [cardName, parent] of parentByName) {
    const target = targetByName.get(cardName);
    const current = currentByName.get(cardName);
    const parentHash = canonicalRewardsEvidenceHistoryHash(parent);
    const retained = historyByImmediateParentHash.get(parentHash);
    let expected = null;
    if (!target) expected = expectedDisposition(cardName, "TARGET_REMOVED", true);
    else if (current && !equal(current, parent)) {
      expected = promotionHolds({ parent, current, target, retained, policy: artifact.reconciliationPolicy })
        ? expectedDisposition(cardName, "REPLACED_BY_NEW_OBSERVATION", true)
        : null;
    }
    else if (current && target.algorithmVersion === REWARDS_EVIDENCE_ALGORITHM_VERSION && equal(current, parent)
      && equal(observationIdentity(parent), observationIdentity(target))) {
      expected = expectedDisposition(cardName, "CURRENT", false);
    } else if (!current) {
      expected = expectedDisposition(
        cardName,
        reconciliationPolicyDisposition(artifact.reconciliationPolicy, parent, target),
        true,
      );
    }
    if (!expected || (expected.retained && !retained) || (!expected.retained && retained)
      || (retained && (!allowedDispositions.has(retained.disposition) || retained.disposition !== expected.disposition))) {
      errors.push("PARENT_OBSERVATION_NOT_ACCOUNTED");
      continue;
    }
    expectedDispositions.push({ cardName, ...expected });
  }
  for (const [cardName] of currentByName) {
    if (!parentByName.has(cardName) && !resolvedNow.has(cardName)) errors.push("CURRENT_OBSERVATION_NOT_ELIGIBLE");
  }
  for (const [cardName, debt] of policyDebtByCardName) {
    if (parentByName.has(cardName)) continue;
    expectedDispositions.push(expectedDisposition(cardName, debt.disposition, false));
  }
  for (const [cardName] of resolvedNow) {
    if (policyDebtByCardName.has(cardName)) continue;
    expectedDispositions.push(expectedDisposition(cardName, "RESOLVED_FROM_RETAINED_HISTORY", false));
  }
  expectedDispositions.sort((left, right) => compareCodePoints(left.cardName, right.cardName));
  if (!Array.isArray(artifact.dispositions) || !equal(artifact.dispositions, expectedDispositions)) {
    errors.push("RECONCILIATION_DISPOSITION_ROSTER_MISMATCH");
  }
  const missingCurrentTargetCardNames = [...targetByName.keys()]
    .filter((cardName) => !currentByName.has(cardName))
    .sort(compareCodePoints);
  const expectedAccounting = {
    parentObservationCount: parentArtifact.observations.length,
    currentObservationCount: artifact.observations.length,
    retainedHistoryCount: artifact.retainedHistory.length,
    policyDebtCount: Array.isArray(artifact.policyDebt) ? artifact.policyDebt.length : 0,
    missingCurrentTargetCount: missingCurrentTargetCardNames.length,
    missingCurrentTargetCardNames,
    dispositionCount: expectedDispositions.length,
  };
  for (const [key, value] of Object.entries(expectedAccounting)) {
    if (!equal(artifact.accounting[key], value)) errors.push("RECONCILIATION_ACCOUNTING_MISMATCH:" + key);
  }
  // Present exactly when the lineage has them.
  for (const [key, entries] of [["retainedResolutionCount", resolutions.all], ["acquisitionAttemptCount", attempts.all]]) {
    if (entries.length === 0 ? Object.hasOwn(artifact.accounting, key) : artifact.accounting[key] !== entries.length) {
      errors.push("RECONCILIATION_ACCOUNTING_MISMATCH:" + key);
    }
  }
  // Every acquisition block in the artifact (current, retained, policy debt), and each promotion
  // record exactly once.
  const lineage = [
    ...artifact.observations,
    ...artifact.retainedHistory.map((entry) => entry?.observation),
    ...artifact.policyDebt.map((entry) => entry?.observation),
    ...attempts.all.map((entry) => entry?.observation),
  ].filter(Boolean);
  const blocks = lineage.filter((observation) => Object.hasOwn(observation, "acquisition"));
  for (const observation of blocks) {
    for (const error of rewardsAcquisitionBlockErrors(observation, { acceptTestAcquisition })) {
      errors.push(error + ":" + recordKey(observation));
    }
  }
  errors.push(...rewardsAcquisitionLineageErrors(lineage));
  const promotions = new Set();
  for (const entry of artifact.retainedHistory) {
    const attemptId = entry?.promotion?.attemptId;
    if (attemptId === undefined) continue;
    if (entry.disposition !== "REPLACED_BY_NEW_OBSERVATION" || typeof attemptId !== "string" || promotions.has(attemptId)) {
      errors.push("ACQUISITION_PROMOTION_RECORD_INVALID");
    }
    promotions.add(attemptId);
  }
  // An attempt id has one promotion record or one resolution, never both, never twice.
  for (const resolution of resolutions.all) {
    if (typeof resolution?.attemptId !== "string" || promotions.has(resolution.attemptId)) errors.push("ACQUISITION_RESOLUTION_INVALID");
    promotions.add(resolution?.attemptId);
  }
  let acquisitionLedgerVerified = blocks.length === 0 ? null : false;
  const acquisitionTest = blocks.some((observation) => observation.acquisition?.test === true);
  let acquisitionLedgerChecked = false;
  if (blocks.length > 0 && acquisitionLedger && typeof acquisitionLedger.path === "string") {
    const ledgerErrors = [...new Set(blocks.flatMap((observation) =>
      verifyRewardsAcquisitionAgainstLedger(observation.acquisition, { ledgerPath: acquisitionLedger.path, acceptTestAcquisition })
        .map((error) => error + ":" + recordKey(observation))))];
    errors.push(...ledgerErrors);
    acquisitionLedgerVerified = ledgerErrors.length === 0 && !acquisitionTest;
    acquisitionLedgerChecked = true;
  }
  // Unchanged shape for an artifact with no acquisition block.
  return {
    valid: errors.length === 0,
    errors: [...new Set(errors)].sort(compareCodePoints),
    ...(blocks.length > 0 ? { acquisitionLedgerVerified, acquisitionLedgerChecked, acquisitionTest } : {}),
  };
}
