const RECONCILIATION_ARTIFACT_MARKERS = Object.freeze([
  "predecessorEnvelope",
  "predecessorReference",
  "reconciliationPolicy",
  "retainedCatalogDebt",
  "retainedCatalogDebtHash",
  "retainedHistoryHash",
  "policyDebt",
  "policyDebtHash",
  "accounting",
  "dispositions",
]);

/**
 * Classifies reconciliation state by the existing artifact fields, not by the
 * presence of any one field. A legacy root has none of these markers.
 */
export function classifyRewardsEvidenceArtifact(artifact) {
  const markers = artifact && typeof artifact === "object"
    ? RECONCILIATION_ARTIFACT_MARKERS.filter((key) => Object.hasOwn(artifact, key))
    : [];
  return {
    kind: markers.length === 0 ? "LEGACY_ROOT" : "RECONCILED",
    markers,
  };
}
