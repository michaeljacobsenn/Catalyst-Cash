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
  rewardsPromotionPairRefusal,
} from "./rewards-evidence-reconciliation.mjs";
import { classifyRewardsEvidenceArtifact } from "./rewards-evidence-reconciliation-classification.mjs";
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

function predecessorEligibilityErrors({ parentArtifact, targets, depth, acceptTestAcquisition }) {
  if (classifyRewardsEvidenceArtifact(parentArtifact).kind === "LEGACY_ROOT") return [];
  if (depth >= MAX_RECONCILIATION_PREDECESSOR_DEPTH) {
    return ["RECONCILIATION_PREDECESSOR_CHAIN_TOO_DEEP"];
  }
  const parentValidation = validateReconciledRewardsEvidenceHistory({
    artifact: parentArtifact,
    targets,
    acceptTestAcquisition,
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
  const predecessor = resolvedPredecessor(artifact, parentArtifact, parentArtifactHash);
  if (predecessor.error) return { valid: false, errors: [predecessor.error] };
  parentArtifact = predecessor.parentArtifact;
  parentArtifactHash = predecessor.parentArtifactHash;
  if (!/^[a-f0-9]{64}$/.test(parentArtifactHash || "")
    || !parentArtifact || !Array.isArray(parentArtifact.observations)) {
    return { valid: false, errors: ["RECONCILIATION_PARENT_OR_TARGETS_INVALID"] };
  }
  errors.push(...predecessorEligibilityErrors({ parentArtifact, targets, depth: _predecessorDepth, acceptTestAcquisition }));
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
    if (!entry || entry.schemaVersion !== 1 || typeof entry.disposition !== "string"
      || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(entry.archivedAt || "")
      || !/^[a-f0-9]{64}$/.test(entry.targetHash || "") || !entry.observation
      || !target || !equal(observationIdentity(entry.observation), observationIdentity(target))
      || entry.targetHash !== canonicalRewardsEvidenceHistoryHash(observationIdentity(target))
      || entry.disposition !== expected || policyDebtByAssociation.has(association)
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
    if (!parent) {
      errors.push("CURRENT_OBSERVATION_PARENT_REQUIRED");
    }
    if (parent && equal(observationIdentity(observation), observationIdentity(parent))
      && !equal(observation, parent)) {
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
    if (!parentByName.has(cardName)) errors.push("CURRENT_OBSERVATION_NOT_ELIGIBLE");
  }
  for (const [cardName, debt] of policyDebtByCardName) {
    if (parentByName.has(cardName)) continue;
    expectedDispositions.push(expectedDisposition(cardName, debt.disposition, false));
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
  // Every acquisition block in the artifact (current, retained, policy debt), and each promotion
  // record exactly once.
  const lineage = [
    ...artifact.observations,
    ...artifact.retainedHistory.map((entry) => entry?.observation),
    ...artifact.policyDebt.map((entry) => entry?.observation),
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
