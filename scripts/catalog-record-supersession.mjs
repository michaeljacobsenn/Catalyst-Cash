import {V19_8_ID,V19_8_CHAIN_POLICY,readV19_7V45CompleteSelector} from "./catalog-full-owned-bonus-authorization.mjs";
import { V19_7_ID, V19_7_CHAIN_POLICY, readV19_6CompleteSelector } from "./catalog-next-bonus-authorization.mjs";
import { V19_5_ID, isActivatedSupersessionOrder, readV19_4CompleteSelector } from "./catalog-record-material-refresh-authorization.mjs";
import { V19_6_ID, V19_6_CHAIN_POLICY, readV19_5CompleteSelector } from "./catalog-consolidated-bonus-authorization.mjs";
import { ADOPTED_RECORD_ACTIVATIONS, ACTIVATION_POLICY, V19_3_ID, readCompletePredecessorSelector } from "./catalog-record-refresh-authorization.mjs";
// Record supersession chain for the external record census.
//
// The v19.1 maintenance reclassification froze a no-loss identity over the
// record denominator (source = target + reclassified). A legitimate offer
// supersession retires one published record id as a retained lifecycle tombstone
// and adds one replacement record id, so the denominator grows by exactly the
// number of replacement identities while every historical identity stays in the
// census. Each adopted supersession artifact chains to its predecessor (v19.1
// first) and derives its counts from exact record identities; the historical
// artifact is never edited and no constant is merely replaced.
//
// Adoption is explicit: an artifact is only consulted when its id is listed in
// ADOPTED_RECORD_SUPERSESSIONS, in chain order, with a committed chain policy.
import { validateRecordSupersessionAuthorization } from "./catalog-supersession-authorization.mjs";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

import { exactKeys, isHash, isPlainObject, sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";

const RECORD_ID_PATTERN = /^[a-z0-9][a-z0-9:._/+-]{0,199}$/i;
const ROOT_KEYS = Object.freeze([
  "artifactCanonicalHash",
  "predecessorAttestation",
  "reconciliation",
  "schemaVersion",
  "selector",
  "supersessionId",
  "supersessions",
  "type",
]);
const ATTESTATION_KEYS = Object.freeze([
  "artifactPath",
  "canonicalHash",
  "rawSha256",
  "targetExternalRecordCount",
]);
const SELECTOR_KEYS = Object.freeze([
  "predecessorPins",
  "selectorId",
  "successorPins",
  "surfaceId",
  "tombstoneCohortId",
]);
const PIN_KEYS = Object.freeze([
  "expectedCount",
  "expectedIdHash",
  "tombstoneExpectedIdHash",
  "tombstoneRecordIds",
]);
const SUPERSESSION_KEYS = Object.freeze([
  "evidence",
  "replacementRecordId",
  "retiredAs",
  "retiredRecordId",
]);
const EVIDENCE_KEYS = Object.freeze(["kind", "package", "sha256"]);
const RECONCILIATION_KEYS = Object.freeze([
  "removedRecordCount",
  "replacementRecordCount",
  "retiredRecordCount",
  "sourceExternalRecordCount",
  "targetExternalRecordCount",
  "unchangedRecordCount",
]);

// Committed chain policies. A supersession id outside this map fails closed.
export const RECORD_SUPERSESSION_CHAIN = Object.freeze({
  [V19_8_ID]: V19_8_CHAIN_POLICY,
  [V19_7_ID]: V19_7_CHAIN_POLICY,
  [V19_6_ID]: V19_6_CHAIN_POLICY,
  [V19_5_ID]: Object.freeze({
    artifactPath: "catalog/record-supersession-v19.5.json",
    predecessorArtifactPath: "catalog/record-activation-v19.4.json",
    predecessorRawSha256: "2625db577d6d0d53dcab7e2e74397690e08dccd1c0fb458efdf2c24857e2b85d",
    predecessorCanonicalHash: "1172e500bc9b3459483e7f736f4dac6e9b6dd70e1e4f148e2c6caddaa4779b07",
  }),
  "catalog-record-supersession-v19.3": Object.freeze({
    artifactPath: "catalog/record-supersession-v19.3.json",
    predecessorArtifactPath: "catalog/record-supersession-v19.2.json",
    predecessorRawSha256: "f743f1fb5c9b702251c84a9003ca7b7496129dbe3ad3c93c2b7488437033a44e",
    predecessorCanonicalHash: "527f3b1e6bdcfc9641335e555e0f9e62bccd08a887dc42c683d6d715917f185a",
  }),
  "catalog-record-supersession-v19.2": Object.freeze({
    artifactPath: "catalog/record-supersession-v19.2.json",
    predecessorArtifactPath: "catalog/record-maintenance-reclassification-v19.1.json",
    predecessorRawSha256: "b9df2b76ef80b7a1a5e47d92b025b37f042aa6b3bd707f325d262b7d80db05cd",
    predecessorCanonicalHash: "85eea043aae3034af152098e944d9586435ac02e1a2915cfd949ff7b511f4b4c",
  }),
});

// Adopted chain, in order. Empty until an operator adopts a supersession; the
// v19.1 identity then governs the denominator exactly as before.
export const ADOPTED_RECORD_SUPERSESSIONS = Object.freeze(["catalog-record-supersession-v19.2", V19_3_ID, V19_5_ID, V19_6_ID, V19_7_ID, V19_8_ID]);

// The external record denominator the adopted chain implies: the v19.1 target
// plus every adopted supersession's replacement identities. Tests derive their
// expectations from this so that adoption never edits a test literal.
export function adoptedExternalRecordCount({
  root,
  base,
  adopted = ADOPTED_RECORD_SUPERSESSIONS,
  activations = ADOPTED_RECORD_ACTIVATIONS,
  readFile = (relative) => fs.readFileSync(path.join(root, relative)),
} = {}) {
  const count = adopted.reduce((count, supersessionId) => {
    const policy = RECORD_SUPERSESSION_CHAIN[supersessionId];
    if (!policy) throw new Error(`unknown record supersession ${supersessionId}`);
    const artifact = JSON.parse(readFile(policy.artifactPath).toString("utf8"));
    return count + artifact.reconciliation.replacementRecordCount;
  }, base);
  return activations.reduce((total, activationId) => {
    if (activationId !== "catalog-record-activation-v19.4" || !isActivatedSupersessionOrder(adopted)) throw new Error("unknown or disconnected record activation");
    const artifact = JSON.parse(readFile(ACTIVATION_POLICY.artifactPath).toString("utf8"));
    return total + artifact.reconciliation.activatedRecordCount;
  }, count);
}

// Retired and replacement identity totals of the adopted chain, for tests that
// pin snapshot totals which move by exactly these identities (tombstone counts,
// tombstone-driven debt and lifecycle assertions).
export function adoptedSupersessionTotals({
  root,
  adopted = ADOPTED_RECORD_SUPERSESSIONS,
  readFile = (relative) => fs.readFileSync(path.join(root, relative)),
} = {}) {
  return adopted.reduce((totals, supersessionId) => {
    const policy = RECORD_SUPERSESSION_CHAIN[supersessionId];
    if (!policy) throw new Error(`unknown record supersession ${supersessionId}`);
    const { reconciliation } = JSON.parse(readFile(policy.artifactPath).toString("utf8"));
    return {
      retiredRecordCount: totals.retiredRecordCount + reconciliation.retiredRecordCount,
      replacementRecordCount: totals.replacementRecordCount + reconciliation.replacementRecordCount,
    };
  }, { retiredRecordCount: 0, replacementRecordCount: 0 });
}

export function hashRecordIds(ids) {
  return sha256Canonical([...ids].sort());
}

export function recordSupersessionArtifactHash(artifact) {
  const { artifactCanonicalHash: _ignored, ...base } = artifact;
  return sha256Canonical(base);
}

function sortedUniqueIds(values) {
  return Array.isArray(values)
    && values.every((value) => typeof value === "string" && RECORD_ID_PATTERN.test(value))
    && new Set(values).size === values.length
    && [...values].sort().every((value, index) => value === values[index]);
}

function predecessorCanonicalHashOf(predecessorArtifact) {
  return ["catalog-record-supersession", "catalog-record-activation"].includes(predecessorArtifact?.type)
    ? predecessorArtifact.artifactCanonicalHash
    : predecessorArtifact?.mappingCanonicalHash;
}

function predecessorTargetCountOf(predecessorArtifact) {
  return predecessorArtifact?.reconciliation?.targetExternalRecordCount;
}

// Validates one supersession artifact against its committed chain policy, the
// predecessor bytes, the current registry pins and the current selector results.
export function validateRecordSupersessionArtifact({
  artifact,
  supersessionId,
  policy,
  predecessorArtifact,
  predecessorRawBytes,
  registry,
  selectorResult,
}) {
  const errors = [];
  const fail = (code) => { errors.push(code); return { errors, replacementRecordCount: 0 }; };
  if (!isPlainObject(artifact) || !exactKeys(artifact, ROOT_KEYS)) return fail("RECORD_SUPERSESSION_ARTIFACT_INVALID");
  if (artifact.schemaVersion !== 1 || artifact.type !== "catalog-record-supersession"
    || artifact.supersessionId !== supersessionId) {
    errors.push("RECORD_SUPERSESSION_HEADER_INVALID");
  }
  if (!isHash(artifact.artifactCanonicalHash)
    || artifact.artifactCanonicalHash !== recordSupersessionArtifactHash(artifact)) {
    errors.push("RECORD_SUPERSESSION_HASH_INVALID");
  }

  errors.push(...validateRecordSupersessionAuthorization(artifact));
  const committedPolicy = RECORD_SUPERSESSION_CHAIN[supersessionId];
  if (!committedPolicy || JSON.stringify(policy) !== JSON.stringify(committedPolicy)) {
    return fail("RECORD_SUPERSESSION_POLICY_OVERRIDE_FORBIDDEN");
  }
  const attestation = artifact.predecessorAttestation;
  const predecessorRawSha256 = Buffer.isBuffer(predecessorRawBytes)
    ? crypto.createHash("sha256").update(predecessorRawBytes).digest("hex")
    : null;
  if (!isPlainObject(attestation) || !exactKeys(attestation, ATTESTATION_KEYS)
    || attestation.artifactPath !== policy.predecessorArtifactPath
    || attestation.rawSha256 !== policy.predecessorRawSha256
    || attestation.canonicalHash !== policy.predecessorCanonicalHash
    || predecessorRawSha256 !== policy.predecessorRawSha256
    || predecessorCanonicalHashOf(predecessorArtifact) !== policy.predecessorCanonicalHash
    || !Number.isSafeInteger(attestation.targetExternalRecordCount)
    || predecessorTargetCountOf(predecessorArtifact) !== attestation.targetExternalRecordCount) {
    errors.push("RECORD_SUPERSESSION_PREDECESSOR_ATTESTATION_INVALID");
  }

  const selector = artifact.selector;
  if (!isPlainObject(selector) || !exactKeys(selector, SELECTOR_KEYS)
    || !isPlainObject(selector.predecessorPins) || !exactKeys(selector.predecessorPins, PIN_KEYS)
    || !isPlainObject(selector.successorPins) || !exactKeys(selector.successorPins, PIN_KEYS)) {
    return fail("RECORD_SUPERSESSION_SELECTOR_INVALID");
  }
  const registrySelector = registry?.recordSelectors?.[selector.selectorId];
  const registrySurface = (registry?.surfaces || []).find((surface) => surface.surfaceId === selector.surfaceId);
  const registryCohort = (registrySelector?.tombstones || []).find((cohort) => cohort.cohortId === selector.tombstoneCohortId);
  if (!registrySelector || !registrySurface || registrySurface.recordSelectorId !== selector.selectorId
    || registrySurface.maintenanceClass !== "EXTERNAL_RECORD" || !registryCohort) {
    return fail("RECORD_SUPERSESSION_SELECTOR_NOT_REGISTERED");
  }
  if (!Array.isArray(selectorResult?.records) || !isPlainObject(selectorResult?.tombstones)) {
    return fail("RECORD_SUPERSESSION_SELECTOR_RESULT_MISSING");
  }
  const { predecessorPins, successorPins } = selector;
  for (const [label, pins] of [["predecessor", predecessorPins], ["successor", successorPins]]) {
    if (!Number.isSafeInteger(pins.expectedCount) || pins.expectedCount < 0
      || !isHash(pins.expectedIdHash) || !isHash(pins.tombstoneExpectedIdHash)
      || !sortedUniqueIds(pins.tombstoneRecordIds)
      || hashRecordIds(pins.tombstoneRecordIds) !== pins.tombstoneExpectedIdHash) {
      errors.push(`RECORD_SUPERSESSION_${label.toUpperCase()}_PINS_INVALID`);
    }
  }
  if (predecessorArtifact?.type === "catalog-record-supersession"
    && predecessorArtifact.selector?.selectorId === selector.selectorId
    && JSON.stringify(predecessorArtifact.selector.successorPins) !== JSON.stringify(predecessorPins)) {
    errors.push("RECORD_SUPERSESSION_PREDECESSOR_PINS_DISCONTINUOUS");
  }

  const supersessions = Array.isArray(artifact.supersessions) ? artifact.supersessions : [];
  const retiredIds = [];
  const replacementIds = [];
  const recordsById = new Map(selectorResult.records.map((record) => [record.recordId, record]));
  const currentTombstones = [...(selectorResult.tombstones[selector.tombstoneCohortId] || [])].sort();
  if (supersessions.length === 0) errors.push("RECORD_SUPERSESSION_EMPTY");
  for (const [index, entry] of supersessions.entries()) {
    const field = `supersessions[${index}]`;
    if (!isPlainObject(entry) || !exactKeys(entry, SUPERSESSION_KEYS)
      || entry.retiredAs !== "RECORD_TOMBSTONE"
      || typeof entry.retiredRecordId !== "string" || !RECORD_ID_PATTERN.test(entry.retiredRecordId)
      || typeof entry.replacementRecordId !== "string" || !RECORD_ID_PATTERN.test(entry.replacementRecordId)
      || entry.retiredRecordId === entry.replacementRecordId
      || !isPlainObject(entry.evidence) || !exactKeys(entry.evidence, EVIDENCE_KEYS)
      || typeof entry.evidence.kind !== "string" || entry.evidence.kind.length === 0
      || typeof entry.evidence.package !== "string" || entry.evidence.package.length === 0
      || !isHash(entry.evidence.sha256)) {
      errors.push(`${field}:RECORD_SUPERSESSION_ENTRY_INVALID`);
      continue;
    }
    retiredIds.push(entry.retiredRecordId);
    replacementIds.push(entry.replacementRecordId);
    const retired = recordsById.get(entry.retiredRecordId);
    const replacement = recordsById.get(entry.replacementRecordId);
    if (!retired || retired.tombstone !== true || !currentTombstones.includes(entry.retiredRecordId)) {
      errors.push(`${field}:RETIRED_RECORD_NOT_A_RETAINED_TOMBSTONE`);
    }
    if (predecessorPins.tombstoneRecordIds.includes(entry.retiredRecordId)) {
      errors.push(`${field}:RETIRED_RECORD_WAS_NOT_ACTIVE_IN_PREDECESSOR`);
    }
    if (!replacement || replacement.tombstone === true) {
      errors.push(`${field}:REPLACEMENT_RECORD_NOT_ACTIVE`);
    } else if (replacement.value?.supersedesId !== entry.retiredRecordId) {
      errors.push(`${field}:REPLACEMENT_RECORD_DOES_NOT_DECLARE_SUPERSEDES_ID`);
    }
  }
  const allIds = [...retiredIds, ...replacementIds];
  if (new Set(allIds).size !== allIds.length) errors.push("RECORD_SUPERSESSION_DUPLICATE_IDENTITY");

  // Exact-identity derivation: everything currently selected except the
  // replacement identities must be exactly the predecessor's pinned set (the
  // retired identities are still there, now as tombstones), and the current
  // tombstone cohort must be exactly the predecessor cohort plus the retired ids.
  const currentIds = selectorResult.records.map((record) => record.recordId).sort();
  const replacementSet = new Set(replacementIds);
  const predecessorDerivedIds = currentIds.filter((id) => !replacementSet.has(id));
  if (predecessorDerivedIds.length !== predecessorPins.expectedCount
    || hashRecordIds(predecessorDerivedIds) !== predecessorPins.expectedIdHash) {
    errors.push("RECORD_SUPERSESSION_PREDECESSOR_IDENTITY_SET_MISMATCH");
  }
  const expectedTombstones = [...predecessorPins.tombstoneRecordIds, ...retiredIds].sort();
  if (JSON.stringify(expectedTombstones) !== JSON.stringify(currentTombstones)
    || JSON.stringify(successorPins.tombstoneRecordIds) !== JSON.stringify(expectedTombstones)) {
    errors.push("RECORD_SUPERSESSION_TOMBSTONE_COHORT_MISMATCH");
  }
  if (successorPins.expectedCount !== currentIds.length
    || successorPins.expectedIdHash !== hashRecordIds(currentIds)
    || successorPins.expectedCount !== predecessorPins.expectedCount + replacementIds.length) {
    errors.push("RECORD_SUPERSESSION_SUCCESSOR_IDENTITY_SET_MISMATCH");
  }
  if (registrySelector.expectedCount !== successorPins.expectedCount
    || registrySelector.expectedIdHash !== successorPins.expectedIdHash
    || registryCohort.expectedIdHash !== successorPins.tombstoneExpectedIdHash
    || JSON.stringify([...(registryCohort.recordIds || [])].sort()) !== JSON.stringify(successorPins.tombstoneRecordIds)) {
    errors.push("RECORD_SUPERSESSION_REGISTRY_PINS_NOT_ADOPTED");
  }

  const reconciliation = artifact.reconciliation;
  const sourceCount = attestation?.targetExternalRecordCount;
  if (!isPlainObject(reconciliation) || !exactKeys(reconciliation, RECONCILIATION_KEYS)
    || reconciliation.sourceExternalRecordCount !== sourceCount
    || reconciliation.retiredRecordCount !== retiredIds.length
    || reconciliation.replacementRecordCount !== replacementIds.length
    || reconciliation.removedRecordCount !== 0
    || reconciliation.unchangedRecordCount !== sourceCount - retiredIds.length
    || reconciliation.targetExternalRecordCount !== sourceCount + replacementIds.length) {
    errors.push("RECORD_SUPERSESSION_RECONCILIATION_INVALID");
  }
  return {
    errors: [...new Set(errors)].sort(),
    replacementRecordCount: errors.length === 0 ? replacementIds.length : 0,
  };
}

// Validates the adopted chain in order and reports how many replacement
// identities the chain adds to the v19.1 denominator. Any invalid link yields
// zero credit, so the reclassification identity fails closed exactly as it does
// with no adopted supersession.
export function auditAdoptedRecordSupersessions({
  root,
  registry,
  selectorResults,
  adopted = ADOPTED_RECORD_SUPERSESSIONS,
  readFile = (relative) => fs.readFileSync(path.join(root, relative)),
} = {}) {
  const errors = [];
  const artifacts = [];
  let replacementRecordCount = 0;
  for (const [index, supersessionId] of adopted.entries()) {
    const policy = RECORD_SUPERSESSION_CHAIN[supersessionId];
    if (!policy) {
      errors.push(`${supersessionId}:RECORD_SUPERSESSION_CHAIN_POLICY_UNKNOWN`);
      break;
    }
    const expectedPredecessor = index === 0
      ? "catalog/record-maintenance-reclassification-v19.1.json"
      : supersessionId === V19_5_ID && adopted[index - 1] === V19_3_ID
        ? "catalog/record-activation-v19.4.json"
        : RECORD_SUPERSESSION_CHAIN[adopted[index - 1]]?.artifactPath;
    if (policy.predecessorArtifactPath !== expectedPredecessor) {
      errors.push(`${supersessionId}:RECORD_SUPERSESSION_CHAIN_ORDER_INVALID`);
      break;
    }
    let artifact;
    let predecessorArtifact;
    let predecessorRawBytes;
    try {
      artifact = JSON.parse(readFile(policy.artifactPath).toString("utf8"));
      predecessorRawBytes = readFile(policy.predecessorArtifactPath);
      predecessorArtifact = JSON.parse(predecessorRawBytes.toString("utf8"));
    } catch {
      errors.push(`${supersessionId}:RECORD_SUPERSESSION_ARTIFACT_UNREADABLE`);
      break;
    }
    const selectorId = artifact?.selector?.selectorId;
    let validationRegistry = registry;
    let validationSelector = selectorResults?.[selectorId];
    // Later selectors cannot redefine immutable earlier membership. Only the
    // named, hash-pinned complete source view is accepted for this exact chain.
    if (supersessionId === "catalog-record-supersession-v19.2" && adopted[index + 1] === V19_3_ID) {
      try {
        const historical = readCompletePredecessorSelector(readFile);
        validationRegistry = historical.registry;
        validationSelector = historical.selectorResult;
      } catch (error) { errors.push(String(error.message)); break; }
    }
    if (supersessionId === V19_3_ID && adopted[index + 1] === V19_5_ID) {
      try {
        const historical = readV19_4CompleteSelector(readFile);
        validationRegistry = historical.registry;
        validationSelector = historical.selectorResult;
      } catch (error) { errors.push(String(error.message)); break; }
    }
    if (supersessionId === V19_5_ID && adopted[index + 1] === V19_6_ID) {
      try {
        const historical = readV19_5CompleteSelector(readFile);
        validationRegistry = historical.registry;
        validationSelector = historical.selectorResult;
      } catch (error) { errors.push(String(error.message)); break; }
    }
    if (supersessionId === V19_6_ID && adopted[index + 1] === V19_7_ID) {
      try {
        const historical = readV19_6CompleteSelector(readFile);
        validationRegistry = historical.registry;
        validationSelector = historical.selectorResult;
      } catch (error) { errors.push(String(error.message)); break; }
    }
    if(supersessionId===V19_7_ID&&adopted[index+1]===V19_8_ID){
      try{const historical=readV19_7V45CompleteSelector(readFile);validationRegistry=historical.registry;validationSelector=historical.selectorResult;}catch(error){errors.push(String(error.message));break;}
    }
    const result = validateRecordSupersessionArtifact({
      artifact,
      supersessionId,
      policy,
      predecessorArtifact,
      predecessorRawBytes,
      registry: validationRegistry,
      selectorResult: validationSelector,
    });
    errors.push(...result.errors.map((error) => `${supersessionId}:${error}`));
    if (result.errors.length > 0) break;
    replacementRecordCount += result.replacementRecordCount;
    artifacts.push({ supersessionId, artifactCanonicalHash: artifact.artifactCanonicalHash });
  }
  return {
    adopted: [...adopted],
    artifacts,
    replacementRecordCount: errors.length === 0 ? replacementRecordCount : 0,
    errors: [...new Set(errors)].sort(),
  };
}
