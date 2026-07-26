export const TOP_LEVEL_KEYS = [
  "schemaVersion",
  "policy",
  "signalIds",
  "scannerExemptions",
  "pageInventory",
  "claimShards",
  "appStoreClaims",
  "exemptions",
  "blockers",
  "coverageUnits",
];
export const POLICY_KEYS = ["coverage", "lifecycle", "ownership", "parity"];
export const PAGE_KEYS = ["canonicalPath", "mirrorPaths", "sha256"];
export const CLAIM_SHARD_REF_KEYS = ["canonicalPath", "path", "sha256"];
export const CLAIM_SHARD_KEYS = ["schemaVersion", "canonicalPath", "productClaims", "competitorClaims"];
export const LOCATOR_KEYS = ["tag", "textHash", "occurrence"];
export const CANDIDATE_FACT_KEYS = ["candidateClass", "value", "valueHash", "occurrence"];
export const CANONICAL_LOCATOR_KEYS = ["kind", "selector", "occurrence", "contextHash"];
export const CANONICAL_EXTRACTOR_KEYS = ["kind", "argument"];
export const DELIVERY_PROOF_KEYS = [
  "mode", "pageSha256", "liveProofPath", "liveUrl", "liveContentSha256",
];
export const WATCHER_BINDING_KEYS = [
  "registryId", "sourceId", "factId", "observationId", "observedAt", "expiresAt", "status",
];
export const COVERAGE_UNIT_RECORD_KEYS = [
  "coverageUnitCount", "coverageUnitHash", "coverageUnitIds",
];
export const SOURCE_REF_KEYS = ["kind", "ref", "role"];
export const PRODUCT_CLAIM_KEYS = [
  "claimId",
  "surfaceId",
  "canonicalTruthSurfaceId",
  "deliveryTarget",
  "sourcePath",
  "canonicalLocator",
  "canonicalExtractor",
  "comparisonTransformId",
  "renderedPath",
  "mirrorPaths",
  "locator",
  "candidateFact",
  "claimType",
  "claimValue",
  "canonicalValueHash",
  "renderedValueHash",
  "deliveryProof",
  "primarySourceRefs",
  "verifiedAt",
  "effectiveFrom",
  "expiresAt",
  "status",
];
export const COMPETITOR_CLAIM_KEYS = [
  "claimId",
  "surfaceId",
  "deliveryTarget",
  "renderedPath",
  "mirrorPaths",
  "locator",
  "candidateFact",
  "claimType",
  "claimValue",
  "claimValueHash",
  "deliveryProof",
  "officialSourceUrl",
  "officialSourceLocator",
  "watcherBinding",
  "primarySourceRefs",
  "observedAt",
  "effectiveFrom",
  "expiresAt",
  "status",
];
export const APP_STORE_CLAIM_KEYS = [
  "claimId",
  "surfaceId",
  "canonicalTruthSurfaceId",
  "deliveryTarget",
  "sourcePath",
  "canonicalLocator",
  "canonicalExtractor",
  "comparisonTransformId",
  "claimType",
  "claimValue",
  "canonicalValueHash",
  "storefrontProofPath",
  "primarySourceRefs",
  "verifiedAt",
  "effectiveFrom",
  "expiresAt",
  "status",
];
export const EXEMPTION_KEYS = [
  "exemptionId",
  "surfaceId",
  "renderedPath",
  "mirrorPaths",
  "locator",
  "candidateFact",
  "reasonCode",
  "rationale",
  "owner",
  "approvedAt",
  "expiresAt",
  "deliveryProof",
];
export const BLOCKER_KEYS = [
  "blockerId",
  "surfaceId",
  "deliveryTarget",
  "claimIds",
  "reasonCode",
  "owner",
  "detectedAt",
  "expiresAt",
  "status",
  "proofPath",
];
export const EXEMPTION_REASON_CODES = new Set([
  "EDITORIAL_COMPARISON_OPINION",
  "NAVIGATION_LABEL",
  "SOURCE_RECEIPT_METADATA",
]);
export const BLOCKER_REASON_CODES = new Set([
  "MISSING_AUTHENTICATED_STOREFRONT_RECEIPT",
  "STALE_AUTHENTICATED_STOREFRONT_RECEIPT",
  "DELIVERY_PARITY_MISSING",
  "DELIVERY_PARITY_STALE",
  "MISSING_WATCHER_REGISTRATION",
]);
export const COMPARISON_TRANSFORM_IDS = new Set([
  "case-insensitive-text",
  "exact-normalized-text",
  "numeric-token-equality",
]);
export const HIGH_RISK_CLASSES = new Set([
  "app-store",
  "categorical-product-claim",
  "currency",
  "duration",
  "legal-financial-policy",
  "numeric",
  "percent",
  "privacy-security",
  "product-limit",
  "product-policy",
  "provider",
  "retention",
]);
