import { isActivatedSupersessionOrder } from "./catalog-record-material-refresh-authorization.mjs";
// Exact, reviewed candidate policy. Activation adoption follows independent review of the combined chain.
import crypto from "node:crypto";
import { sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";

export const V19_3_ID = "catalog-record-supersession-v19.3";
export const V19_4_ID = "catalog-record-activation-v19.4";
export const ADOPTED_RECORD_ACTIVATIONS = Object.freeze([V19_4_ID]);
export const V19_3_AUTHORIZED_HASH = "e93c50b8db59f8fee257813a06e41a88933a92b6ec47ebf4d9a0b1ad9bf96a70";
export const V19_4_AUTHORIZED_HASH = "1172e500bc9b3459483e7f736f4dac6e9b6dd70e1e4f148e2c6caddaa4779b07";
export const COMPLETE_PREDECESSOR_SELECTOR = Object.freeze({
  path: "scripts/test-fixtures/catalog-record-v19.2-complete-selector.json",
  rawSha256: "1c4ee2a2f0daac1b4eeba25fc60dbd5d280df9e05e6fa136d08205210814deab",
  sourceCommit: "46bf0f78472f621fc86e01442db9c40a64593e36",
});
export const ACTIVATION_POLICY = Object.freeze({
  artifactPath: "catalog/record-activation-v19.4.json",
  predecessorId: V19_3_ID,
  predecessorArtifactPath: "catalog/record-supersession-v19.3.json",
});
const rawHash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const selfHash = ({ artifactCanonicalHash: _ignored, ...base }) => sha256Canonical(base);
const same = (a, b) => sha256Canonical(a) === sha256Canonical(b);
const ids = records => (records || []).map(row => row.recordId).sort();

export function readCompletePredecessorSelector(readFile) {
  const bytes = readFile(COMPLETE_PREDECESSOR_SELECTOR.path);
  if (rawHash(bytes) !== COMPLETE_PREDECESSOR_SELECTOR.rawSha256) throw new Error("COMPLETE_PREDECESSOR_SELECTOR_HASH_MISMATCH");
  const fixture = JSON.parse(bytes.toString("utf8"));
  if (fixture.sourceCommit !== COMPLETE_PREDECESSOR_SELECTOR.sourceCommit) throw new Error("COMPLETE_PREDECESSOR_SELECTOR_COMMIT_MISMATCH");
  return fixture;
}
export function validateRefreshSupersessionAuthorization(artifact) {
  return artifact?.supersessionId === V19_3_ID
    && artifact.artifactCanonicalHash === V19_3_AUTHORIZED_HASH
    && selfHash(artifact) === V19_3_AUTHORIZED_HASH
    ? [] : ["RECORD_REFRESH_EXACT_AUTHORIZATION_MISMATCH"];
}

export function auditAdoptedRecordActivations({ registry, selectorResults, adoptedSupersessions,
  readFile, adopted = ADOPTED_RECORD_ACTIVATIONS } = {}) {
  const errors = [];
  if (!same(adopted, []) && !same(adopted, [V19_4_ID])) errors.push("RECORD_ACTIVATION_ADOPTION_UNKNOWN");
  if (adopted.length === 0) return { errors, activatedRecordCount: 0, artifacts: [], adopted: [] };
  try {
    const artifact = JSON.parse(readFile(ACTIVATION_POLICY.artifactPath).toString("utf8"));
    const previousBytes = readFile(ACTIVATION_POLICY.predecessorArtifactPath);
    const previous = JSON.parse(previousBytes.toString("utf8"));
    const source = readCompletePredecessorSelector(readFile);
    const actual = selectorResults?.[artifact.selectorId];
    const declared = registry?.recordSelectors?.[artifact.selectorId];
    if (artifact.activationId !== V19_4_ID || artifact.type !== "catalog-record-activation"
      || artifact.schemaVersion !== 1 || artifact.artifactCanonicalHash !== V19_4_AUTHORIZED_HASH
      || selfHash(artifact) !== V19_4_AUTHORIZED_HASH) errors.push("RECORD_ACTIVATION_EXACT_AUTHORIZATION_MISMATCH");
    if (!isActivatedSupersessionOrder(adoptedSupersessions)
      || previous.artifactCanonicalHash !== V19_3_AUTHORIZED_HASH || selfHash(previous) !== V19_3_AUTHORIZED_HASH
      || rawHash(previousBytes) !== artifact.predecessorAttestation.rawSha256
      || artifact.predecessorAttestation.artifactPath !== ACTIVATION_POLICY.predecessorArtifactPath
      || artifact.predecessorAttestation.canonicalHash !== previous.artifactCanonicalHash
      || artifact.predecessorAttestation.targetExternalRecordCount !== previous.reconciliation.targetExternalRecordCount) {
      errors.push("RECORD_ACTIVATION_PREDECESSOR_INVALID");
    }
    if (!actual || !declared) throw new Error("RECORD_ACTIVATION_SELECTOR_MISSING");
    const priorIds = ids(source.rotatingSelectorResult.records);
    const activatedIds = [...artifact.activatedRecordIds].sort();
    const priorExcluded = source.rotatingSelectorResult.exclusions[artifact.previouslyExcludedCohort] || [];
    if (!same(priorIds.concat(activatedIds).sort(), ids(actual.records))
      || activatedIds.some(id => !priorExcluded.includes(id))
      || artifact.predecessorPins.expectedCount !== priorIds.length
      || artifact.predecessorPins.expectedIdHash !== sha256Canonical(priorIds)
      || artifact.successorPins.expectedCount !== actual.records.length
      || artifact.successorPins.expectedIdHash !== sha256Canonical(ids(actual.records))
      || declared.expectedCount !== artifact.successorPins.expectedCount
      || declared.expectedIdHash !== artifact.successorPins.expectedIdHash) errors.push("RECORD_ACTIVATION_EXACT_IDENTITY_SET_MISMATCH");
    const preservedValues = Object.fromEntries(source.rotatingSelectorResult.records
      .map(row => [row.recordId, sha256Canonical(row.value)]));
    const currentPreservedValues = Object.fromEntries(actual.records.filter(row => priorIds.includes(row.recordId))
      .map(row => [row.recordId, sha256Canonical(row.value)]));
    if (!same(preservedValues, currentPreservedValues)) errors.push("RECORD_ACTIVATION_PRESERVED_FACT_VALUE_MISMATCH");
    const actualValues = Object.fromEntries(actual.records.filter(row => activatedIds.includes(row.recordId))
      .map(row => [row.recordId, sha256Canonical(row.value)]));
    if (!same(actualValues, artifact.activatedRecordValueHashes)) errors.push("RECORD_ACTIVATION_FACT_VALUE_MISMATCH");
    if (!same(declared.exclusions, artifact.exclusions)
      || !same(actual.exclusions, Object.fromEntries(artifact.exclusions.map(cohort => [cohort.cohortId, cohort.recordIds])))) {
      errors.push("RECORD_ACTIVATION_EXCLUSION_MISMATCH");
    }
    const reconciliation = artifact.reconciliation;
    if (reconciliation.sourceExternalRecordCount !== previous.reconciliation.targetExternalRecordCount
      || reconciliation.activatedRecordCount !== activatedIds.length || reconciliation.removedRecordCount !== 0
      || reconciliation.targetExternalRecordCount !== reconciliation.sourceExternalRecordCount + activatedIds.length) {
      errors.push("RECORD_ACTIVATION_NO_LOSS_RECONCILIATION_INVALID");
    }
    return { errors: [...new Set(errors)].sort(), activatedRecordCount: errors.length ? 0 : activatedIds.length,
      artifacts: errors.length ? [] : [{ activationId: V19_4_ID, artifactCanonicalHash: artifact.artifactCanonicalHash }], adopted: [...adopted] };
  } catch (error) {
    return { errors: [...new Set([...errors, String(error.message)])].sort(), activatedRecordCount: 0, artifacts: [], adopted: [...adopted] };
  }
}
