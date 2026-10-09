import { canonicalJson, evaluateNormalizedRewardsCapture, stableHash } from "./catalog-rewards-evidence-audit.mjs";
import { REWARDS_EVIDENCE_V6_ALGORITHM_VERSION } from "./catalog-rewards-evidence-security.mjs";

const SHARD_MAX_BYTES = 24 * 1024;
const ROW_EXCEPTION_MAX_BYTES = 32 * 1024;
const ALLOWED_ADDITIONS = Object.freeze([
  ["AAA Daily Advantage Visa Signature Credit Card", "cap:groceries", 1, ["calendar year"]], ["AAA Travel Advantage Visa Signature Credit Card", "cap:gas", 1, ["calendar year"]],
  ["Amazon Business Card", "bonus:0:merchantBrand:0:amazon", 0, ["amazon fresh", "amazon.com"]], ["Amazon Business Card", "bonus:0:merchantBrand:1:aws", 0, ["amazon web services"]],
  ["Amazon Business Prime Card", "bonus:0:merchantBrand:0:amazon", 0, ["amazon fresh", "amazon.com"]], ["Amazon Business Prime Card", "bonus:0:merchantBrand:1:aws", 0, ["amazon web services"]],
  ["Amazon Store Card", "bonus:0:merchantBrand:0:amazon", 0, ["amazon fresh", "amazon.com"]], ["Amazon Visa", "bonus:0:merchantBrand:0:amazon", 0, ["amazon fresh", "amazon.com"]],
  ["American Express Blue Business Cash Card", "cap:catch-all", 1, ["calendar year"]], ["American Express Blue Business Plus Card", "cap:catch-all", 1, ["calendar year"]],
  ["American Express Blue Cash Everyday Card", "cap:gas", 1, ["calendar year"]], ["American Express Blue Cash Everyday Card", "cap:groceries", 1, ["calendar year"]], ["American Express Blue Cash Everyday Card", "cap:online_shopping", 1, ["calendar year"]],
  ["American Express Blue Cash Preferred Card", "cap:groceries", 1, ["calendar year"]], ["American Express Gold Credit Card", "cap:dining", 1, ["calendar year"]], ["American Express Gold Credit Card", "cap:groceries", 1, ["calendar year"]],
  ["Amex EveryDay Credit Card", "cap:groceries", 1, ["calendar year"]], ["Amex EveryDay Preferred Credit Card", "cap:groceries", 1, ["calendar year"]], ["Bilt Obsidian Card", "cap:chosen_category", 1, ["calendar year"]],
  ["Business Advantage Customized Cash Rewards Mastercard", "cap:choice", 1, ["calendar year"]], ["Costco Anywhere Visa Business Card by Citi", "cap:gas", 1, ["calendar year"]], ["Costco Anywhere Visa Card by Citi", "cap:gas", 1, ["calendar year"]],
  ["Marriott Bonvoy Bevy American Express Card", "cap:bevy-dining-grocery", 1, ["calendar year"]], ["Prime Business Card", "bonus:0:merchantBrand:0:amazon", 0, ["amazon fresh", "amazon.com"]], ["Prime Business Card", "bonus:0:merchantBrand:1:aws", 0, ["amazon web services"]],
  ["Prime Visa", "bonus:0:merchantBrand:0:amazon", 0, ["amazon fresh", "amazon.com"]], ["Sam's Club Business Mastercard", "cap:gas", 1, ["calendar year"]], ["Sam's Club Mastercard", "cap:gas", 1, ["calendar year"]],
  ["U.S. Bank Amazon Business Card", "bonus:0:merchantBrand:0:amazon", 0, ["amazon fresh", "amazon.com"]], ["U.S. Bank Amazon Business Card", "bonus:0:merchantBrand:1:aws", 0, ["amazon web services"]],
]);
const fail = (code) => { const error = new Error(code); error.code = code; throw error; };
const allowed = (name, id, group) => ALLOWED_ADDITIONS.find(([n, claim, index]) => n === name && claim === id && index === group)?.[3] || [];


export function compareClaimSets(cardName, oldClaims, newClaims) {
  if (!Array.isArray(oldClaims) || !Array.isArray(newClaims) || oldClaims.length !== newClaims.length) return { ok: false, reason: "CLAIM_ROSTER_CHANGED", diff: [] };
  const diff = [];
  for (let index = 0; index < oldClaims.length; index += 1) {
    const oldClaim = oldClaims[index]; const newClaim = newClaims[index];
    if (oldClaim.id !== newClaim?.id) return { ok: false, reason: "CLAIM_ID_CHANGED", diff };
    const { anchorGroups: oldGroups, ...oldShape } = oldClaim; const { anchorGroups: newGroups, ...newShape } = newClaim;
    if (!Array.isArray(oldGroups) || !Array.isArray(newGroups) || oldGroups.length !== newGroups.length || canonicalJson(oldShape) !== canonicalJson(newShape)) return { ok: false, reason: "CLAIM_SHAPE_CHANGED", diff };
    for (let group = 0; group < oldGroups.length; group += 1) {
      const added = newGroups[group].filter((entry) => !oldGroups[group].includes(entry)).sort();
      const removed = oldGroups[group].filter((entry) => !newGroups[group].includes(entry)).sort();
      if (removed.length || canonicalJson(added) !== canonicalJson(allowed(cardName, oldClaim.id, group))) return { ok: false, reason: "UNAPPROVED_CLAIM_ANCHOR_DIFF", diff };
      if (added.length) diff.push({ claimId: oldClaim.id, anchorGroup: group, added });
    }
  }
  return { ok: true, reason: null, diff };
}

function targetContract(target) {
  const keys = ["cardName", "cohort", "sourceOrigin", "sourceUrl", "catalogLastReviewed", "inheritanceChain", "requiredSourceRoles", "sourceRequirementPolicy", "rowFactHash", "allowedHosts", "sourcePolicyHash", "urlPolicyStatus", "urlPolicyReason", "claimSetHash", "claims"];
  return Object.fromEntries(keys.map((key) => [key, target[key]]));
}
function recordedEvaluation(observation) {
  const keys = ["semanticStatus", "semanticReason", "contentHash", "normalizedTextLength", "normalizedBlockCount", "identityProof", "claimResults"];
  return observation && Object.fromEntries(keys.map((key) => [key, observation[key]]));
}
function normalizedExcerpt(value) { return typeof value === "string" ? value.trim().replace(/\s+/g, " ").toLowerCase() : null; }
function identityAssociation(identityProof) {
  const exact = identityProof?.exactPhraseProof;
  return { status: identityProof?.status || "MISSING", expectedTerms: identityProof?.expectedTerms || [], matchedTerms: identityProof?.matchedTerms || [], minimumTerms: identityProof?.minimumTerms ?? null, requiresExactPhrase: identityProof?.requiresExactPhrase ?? false, exactPhraseStatus: exact?.status || "MISSING", exactPhrase: exact?.phrase || null, matchedPhrase: exact?.matchedPhrase || (exact?.status === "PROVED" ? exact?.phrase || null : null), aliasUsed: exact?.aliasUsed ?? false };
}
function claimAssociation(claim) { return { claimId: claim.claimId, status: claim.status, reason: claim.reason || null, matchedAnchor: claim.matchedAnchor || null, matchedValueToken: claim.matchedValueToken || null, evidenceBlockHash: claim.evidenceBlockHash || null, excerptNormalized: normalizedExcerpt(claim.excerpt) }; }
function semanticProjection(evaluation) {
  return evaluation && { semanticStatus: evaluation.semanticStatus, semanticReason: evaluation.semanticReason, identityAssociation: identityAssociation(evaluation.identityProof), claimResults: (evaluation.claimResults || []).map(claimAssociation) };
}
function parentRef(artifact, observation) {
  if (!observation) return null;
  const keys = ["cardName", "cohort", "sourceOrigin", "sourceUrl", "claimSetHash", "rowFactHash", "sourcePolicyHash", "algorithmVersion", "observedAt", "fetchStatus", "httpStatus", "finalUrl", "finalHost", "redirectCount", "redirectHosts", "contentType", "contentBytes", "etag", "lastModified", "semanticStatus", "semanticReason", "contentHash", "normalizedTextLength", "normalizedBlockCount", "identityProof", "claimResults"];
  const evidence = Object.fromEntries(keys.map((key) => [key, observation[key]])); evidence.evidenceCaptureHash = observation.evidenceCapture?.captureHash || null; evidence.replayedFromAlgorithmVersion = observation.replayedFromAlgorithmVersion || null;
  return { artifactObservationsHash: artifact.observationsHash, observationHash: stableHash(observation), evidence };
}
function claimMap(evaluation) { return new Map((semanticProjection(evaluation)?.claimResults || []).map((claim) => [claim.claimId, claim])); }
function claimDeltas(historical, successor, claimComparison) {
  const before = claimMap(historical); const after = claimMap(successor); const allowedAnchors = new Map(claimComparison.diff.filter((entry) => entry.anchorGroup === 0).map((entry) => [entry.claimId, new Set(entry.added)]));
  return [...new Set([...before.keys(), ...after.keys()])].sort().map((claimId) => { const oldClaim = before.get(claimId) || null; const newClaim = after.get(claimId) || null; const statusChanged = oldClaim?.status !== newClaim?.status; const associationChanged = canonicalJson(oldClaim) !== canonicalJson(newClaim); const newlyProved = oldClaim?.status !== "PROVED" && newClaim?.status === "PROVED"; const exactAllowedAnchor = allowedAnchors.get(claimId)?.has(newClaim?.matchedAnchor) || false; const individuallyJustified = newlyProved && exactAllowedAnchor && typeof newClaim?.evidenceBlockHash === "string" && typeof newClaim?.excerptNormalized === "string"; return { claimId, statusChanged, associationChanged, newlyProved, exactAllowedAnchor, individuallyJustified }; }).filter((delta) => delta.statusChanged || delta.associationChanged);
}
export function assessMigrationEligibility({ observation, reproducedHistorical, rawSuccessor, claimComparison }) {
  if (!observation) return { semanticMigrationEligible: false, reason: "UNMATCHED_RETAINED_DEBT", allowedSemanticDelta: null };
  if (!observation.evidenceCapture) return { semanticMigrationEligible: false, reason: "RETAINED_CAPTURE_MISSING", allowedSemanticDelta: null };
  if (!claimComparison.ok) return { semanticMigrationEligible: false, reason: claimComparison.reason, allowedSemanticDelta: null };
  const retainedRecorded = semanticProjection(observation); const historical = semanticProjection(reproducedHistorical); const successor = semanticProjection(rawSuccessor);
  if (canonicalJson(retainedRecorded) !== canonicalJson(historical)) return { semanticMigrationEligible: false, reason: "LEGACY_RECORDED_HISTORICAL_DISCREPANCY", allowedSemanticDelta: { retainedRecorded, reproducedHistorical: historical } };
  const deltas = claimDeltas(reproducedHistorical, rawSuccessor, claimComparison); const identityAssociationChanged = canonicalJson(historical.identityAssociation) !== canonicalJson(successor.identityAssociation); const statusOutcomeChanged = historical.semanticStatus !== successor.semanticStatus; const allowedSemanticDelta = { claimDeltas: deltas, identityAssociationChanged, statusOutcomeChanged };
  if (identityAssociationChanged) return { semanticMigrationEligible: false, reason: "IDENTITY_ASSOCIATION_CHANGED", allowedSemanticDelta };
  if (deltas.some((delta) => !delta.individuallyJustified)) return { semanticMigrationEligible: false, reason: "CLAIM_DELTA_NOT_INDIVIDUALLY_JUSTIFIED", allowedSemanticDelta };
  if (statusOutcomeChanged && deltas.length === 0) return { semanticMigrationEligible: false, reason: "UNEXPLAINED_SEMANTIC_STATUS_DELTA", allowedSemanticDelta };
  return { semanticMigrationEligible: deltas.length > 0, reason: deltas.length ? "ALL_CLAIM_DELTAS_INDIVIDUALLY_JUSTIFIED" : "NO_SEMANTIC_OUTCOME_CHANGE", allowedSemanticDelta };
}
function recordFor({ artifact, target, observation, historical, capture }) {
  const oldClaims = historical.targets.get(target.cardName)?.claims; if (!oldClaims) fail("V6_PARENT_HISTORICAL_TARGET_MISSING: " + target.cardName);
  const claimComparison = { oldClaims, newClaims: target.claims, ...compareClaimSets(target.cardName, oldClaims, target.claims) }; const base = { parent: parentRef(artifact, observation), target: targetContract(target), claimComparison };
  if (!observation) return { ...base, disposition: { kind: "UNMATCHED_TARGET", reason: "UNMATCHED_RETAINED_DEBT", freshness: "NOT_FRESHENED" } };
  if (!observation.evidenceCapture) return { ...base, disposition: { kind: "PARENT_DEBT", reason: "RETAINED_CAPTURE_MISSING", freshness: "NOT_FRESHENED" } };
  const reproducedHistorical = historical.evaluations.get(target.cardName); if (!reproducedHistorical) fail("V6_PARENT_HISTORICAL_EVALUATION_MISSING: " + target.cardName);
  const rawSuccessor = evaluateNormalizedRewardsCapture(target.cardName, target.claims, capture);
  return { ...base, disposition: { kind: "REEVALUATED_CAPTURE", freshness: "NOT_FRESHENED", rawEvaluationBindings: { retainedRecorded: recordedEvaluation(observation), reproducedHistorical, rawSuccessor }, migrationEligibility: assessMigrationEligibility({ observation, reproducedHistorical, rawSuccessor, claimComparison }), parentClaimSetHash: stableHash(oldClaims), successorClaimSetHash: stableHash(target.claims) } };
}
function recordsFor(inputs) {
  const targets = new Map(inputs.targets.map((target) => [target.cardName, target]));
  if (targets.size !== inputs.targets.length || inputs.observations.size !== inputs.artifact.observations.length || [...inputs.observations.keys()].some((name) => !targets.has(name))) fail("V6_PARTITION_ROSTER_INVALID");
  return inputs.targets.map((target) => recordFor({ artifact: inputs.artifact, target, observation: inputs.observations.get(target.cardName) || null, historical: inputs.historical, capture: inputs.captures.get(target.cardName) || null })).sort((left, right) => left.target.cardName.localeCompare(right.target.cardName));
}
function driftInventory(records) { return { targetCount: records.length, anchorGroupCount: records.reduce((sum, row) => sum + row.claimComparison.diff.length, 0), cardNames: records.map((row) => row.target.cardName) }; }
function inventory(records, captures) {
  const changed = records.filter((row) => row.claimComparison.diff.length); const observed = changed.filter((row) => row.parent); const captured = observed.filter((row) => row.parent.evidence.evidenceCaptureHash); const reevaluated = records.filter((row) => row.disposition.kind === "REEVALUATED_CAPTURE"); const eligible = reevaluated.filter((row) => row.disposition.migrationEligibility.semanticMigrationEligible);
  return { currentTargetCount: records.length, parentObservationCount: records.filter((row) => row.parent).length, retainedCaptureCount: captures.size, currentTargetClaimDriftCount: changed.length, currentChangedClaimAnchorGroupCount: changed.reduce((sum, row) => sum + row.claimComparison.diff.length, 0), observedTargetClaimDriftCount: observed.length, observedChangedClaimAnchorGroupCount: observed.reduce((sum, row) => sum + row.claimComparison.diff.length, 0), captureBearingTargetClaimDriftCount: captured.length, captureBearingChangedClaimAnchorGroupCount: captured.reduce((sum, row) => sum + row.claimComparison.diff.length, 0), claimDriftInventories: { currentTargets: driftInventory(changed), retainedObservations: driftInventory(observed), captureBearingTargets: driftInventory(captured) }, reevaluatedCaptureCount: reevaluated.length, rawEvaluationDeltaCount: reevaluated.filter((row) => canonicalJson(row.disposition.rawEvaluationBindings.reproducedHistorical) !== canonicalJson(row.disposition.rawEvaluationBindings.rawSuccessor)).length, effectiveSemanticDeltaCount: reevaluated.filter((row) => canonicalJson(semanticProjection(row.disposition.rawEvaluationBindings.reproducedHistorical)) !== canonicalJson(semanticProjection(row.disposition.rawEvaluationBindings.rawSuccessor))).length, eligibleSemanticMigrationCount: eligible.length };
}
function reproductionEvidence(records) { return { recordedHistoricalDiscrepancies: records.filter((row) => row.disposition.kind === "REEVALUATED_CAPTURE" && row.disposition.migrationEligibility.reason === "LEGACY_RECORDED_HISTORICAL_DISCREPANCY").map((row) => ({ cardName: row.target.cardName, rawEvaluationBindings: row.disposition.rawEvaluationBindings, migrationEligibility: row.disposition.migrationEligibility })) }; }
function shardBody(shardIndex, rows, rowCompleteException = false) { return { schemaVersion: 1, type: "rewards-semantic-evidence-v6-shard", operationalAuthorization: false, shardIndex, ...(rowCompleteException ? { rowCompleteException: true } : {}), rows }; }
function serializeShard(shardIndex, rows, exception = false) { return JSON.stringify(shardBody(shardIndex, rows, exception)) + "\n"; }
function shardsFor(rows) {
  const groups = []; let group = [];
  for (const row of rows) {
    const candidate = [...group, row];
    if (Buffer.byteLength(serializeShard(groups.length, candidate)) > SHARD_MAX_BYTES && group.length) { groups.push(group); group = [row]; } else group = candidate;
    if (Buffer.byteLength(serializeShard(groups.length, group)) > SHARD_MAX_BYTES) { if (group.length !== 1 || Buffer.byteLength(serializeShard(groups.length, group)) > ROW_EXCEPTION_MAX_BYTES) fail("V6_ROW_EXCEEDS_COMPACT_SHARD_BOUND"); groups.push({ rows: group, exception: true }); group = []; }
  }
  if (group.length) groups.push({ rows: group, exception: false });
  return groups.map((entry, shardIndex) => { const rowsInShard = Array.isArray(entry) ? entry : entry.rows; const exception = entry.exception || false; const content = serializeShard(shardIndex, rowsInShard, exception); return { relative: "shards/" + String(shardIndex).padStart(4, "0") + ".json", content, hash: stableHash(shardBody(shardIndex, rowsInShard, exception)), cardNames: rowsInShard.map((row) => row.target.cardName), rowCompleteException: exception }; });
}
export function buildV6CandidatePartition(inputs) {
  const records = recordsFor(inputs); const rows = records.map((record) => ({ schemaVersion: 1, type: "rewards-semantic-evidence-v6-row", operationalAuthorization: false, ...record })); const files = shardsFor(rows);
  const rowHashIndex = Object.fromEntries(files.flatMap((file) => JSON.parse(file.content).rows.map((row) => [row.target.cardName, { relative: file.relative, rowHash: stableHash(row) }])));
  const base = { schemaVersion: 1, type: "rewards-semantic-evidence-v6-partition", operationalAuthorization: false, successorAlgorithmVersion: REWARDS_EVIDENCE_V6_ALGORITHM_VERSION, executionClosure: inputs.executionClosure, parent: { algorithmVersion: inputs.artifact.algorithmVersion, artifactHash: stableHash(inputs.artifact), observationsHash: inputs.artifact.observationsHash, parentProfile: inputs.historical.profile }, inventory: inventory(records, inputs.captures), preservation: inputs.stage1Preservation, reproductionEvidence: reproductionEvidence(records), files: files.map(({ relative, hash, cardNames, rowCompleteException }) => ({ relative, hash, cardNames, ...(rowCompleteException ? { rowCompleteException: true } : {}) })), rowHashIndex };
  return { manifest: { ...base, manifestHash: stableHash(base) }, files };
}
function manifestWithoutHash(manifest) { const { manifestHash, ...base } = manifest; return base; }
export function validateV6CandidatePartition({ manifest, documents, inputs }) {
  if (manifest?.schemaVersion !== 1 || manifest?.type !== "rewards-semantic-evidence-v6-partition" || manifest?.operationalAuthorization !== false || manifest?.successorAlgorithmVersion !== REWARDS_EVIDENCE_V6_ALGORITHM_VERSION || manifest?.manifestHash !== stableHash(manifestWithoutHash(manifest))) fail("V6_PARTITION_MANIFEST_INVALID");
  const expected = buildV6CandidatePartition(inputs);
  if (canonicalJson(manifest) !== canonicalJson(expected.manifest)) fail("V6_PARTITION_MANIFEST_BINDING_INVALID");
  if (!(documents instanceof Map) || documents.size !== expected.files.length) fail("V6_PARTITION_DOCUMENT_COUNT_INVALID");
  for (const file of expected.files) { const document = documents.get(file.relative); if (!document || document.schemaVersion !== 1 || document.type !== "rewards-semantic-evidence-v6-shard" || document.operationalAuthorization !== false || document.rowCompleteException !== (file.rowCompleteException || undefined) || canonicalJson(document) !== canonicalJson(JSON.parse(file.content)) || stableHash(document) !== file.hash) fail("V6_PARTITION_DOCUMENT_INVALID: " + file.relative); }
  return { rowCount: Object.keys(expected.manifest.rowHashIndex).length, shardCount: expected.files.length, manifestHash: manifest.manifestHash };
}
