export const SCHEMA_VERSION = "catalog-control-heartbeat-v5";
export const CONTRACT_VERSION = "catalog-v19";
export const PRODUCER = "source-watcher-v19";
export const MAX_BODY_BYTES = 32 * 1024;
export const MAX_COUNTER = 10_000_000;
export const DEFAULT_MAX_ATTEMPTS_PER_EPOCH = 8;
export const RUN_RETENTION_DAYS = 400;
export const SENT_ALERT_RETENTION_DAYS = 90;
export const HASH_PATTERN = /^[a-f0-9]{64}$/;
export const COMMIT_PATTERN = /^[a-f0-9]{40}$/;
export const RELEASE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.:@-]{7,127}$/;
export const ATTEMPT_ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9_.:@-]{7,159}$/;
export const EPOCH_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
export const STATUS_VALUES = new Set(["completed", "degraded", "failed"]);
export const ROOT_KEYS = Object.freeze([
  "schemaVersion",
  "contractVersion",
  "producer",
  "attemptId",
  "epoch",
  "fullRun",
  "scoped",
  "status",
  "startedAt",
  "completedAt",
  "release",
  "hashes",
  "counts",
  "adapterResolution",
  "currentness",
]);
export const RELEASE_KEYS = Object.freeze([
  "appSnapshotCommit",
  "releaseId",
  "verifiedAt",
  "artifactCount",
]);
export const HASH_KEYS = Object.freeze([
  "promotionManifestCanonicalHash",
  "promotedManifestBytesHash",
  "contractCanonicalHash",
  "contractBytesHash",
  "censusCanonicalHash",
  "censusBytesHash",
  "compactCensusProjectionCanonicalHash",
  "compactCensusProjectionBytesHash",
  "compactCensusReceiptCanonicalHash",
  "compactCensusReceiptBytesHash",
  "coverageExportCanonicalHash",
  "coverageExportBytesHash",
  "ledgerResolutionCanonicalHash",
  "ledgerResolutionBytesHash",
  "adapterResolutionCanonicalHash",
  "adapterResolutionBytesHash",
  "bundleManifestCanonicalHash",
  "bundleManifestBytesHash",
  "artifactIndexCanonicalHash",
  "releaseBindingReceiptCanonicalHash",
  "registryHash",
  "inventoryHash",
  "stateHash",
  "queueWatermark",
  "attemptManifestHash",
]);
export const ADAPTER_STATUS_COUNT_KEYS = Object.freeze([
  "BLOCKED",
  "FULL_PASS",
  "MIGRATION_REQUIRED",
  "REVIEW_READY",
]);
export const ADAPTER_STATUS_VALUES = new Set(ADAPTER_STATUS_COUNT_KEYS);
export const ADAPTER_RESOLUTION_KEYS = Object.freeze([
  "surfaceCount",
  "status",
  "current",
  "currentnessBlockerCount",
  "statusCounts",
]);
export const COUNT_KEYS = Object.freeze([
  "sourcesTotal",
  "sourcesProcessed",
  "surfacesDiscovered",
  "componentsDiscovered",
  "unchanged",
  "changed",
  "agentFetchNeeded",
  "flaky",
  "bindingMiss",
  "brokenSource",
  "fetchError",
  "recipeThin",
  "securityReview",
  "newBaseline",
  "pendingEvents",
  "unownedSurfaces",
  "unownedComponents",
  "stateCorrupt",
]);
export const SOURCE_ELIGIBILITY_DEBT_KEYS = Object.freeze([
  "activeSources",
  "ineligibleSources",
  "baselineSources",
  "nonCurrentStatusSources",
  "probationSources",
  "sourcePolicySources",
  "officialOwnershipSources",
  "requiredRoleSources",
  "lifecycleSources",
  "assertionScopeSources",
  "blockingEventSources",
  "otherSources",
]);
export const REQUIRED_SOURCE_SURFACE_IDS = Object.freeze([
  "AI_PROVIDER_AND_PRICING_CATALOG",
  "BANK_CATALOG",
  "BRAND_ASSET_REGISTRY",
  "CANCELLATION_LINKS",
  "CARD_ART",
  "COMPETITOR_REFERENCE_CLAIMS",
  "CURRENCY_REFERENCE_DATA",
  "FINANCIAL_SAFETY_SUPPORT_RESOURCES",
  "IDLE_CASH_RATE_POLICY",
  "ISSUER_BOOST_PROGRAMS",
  "LOYALTY_PROGRAMS",
  "LOYALTY_PROGRAM_LOGO_ASSETS",
  "MARKET_QUICK_ADD_UNIVERSE",
  "MERCHANT_DATABASE",
  "NEGOTIATION_TEMPLATES",
  "PLAID_COST_AND_ACCESS_POLICY",
  "PUBLIC_CARD_INCENTIVES",
  "PUBLIC_OFFERS",
  "PUBLIC_WELCOME_BONUSES",
  "RETIREMENT_AND_PUBLIC_BENEFIT_POLICY",
  "REWARDS_CATALOG",
  "ROTATING_CATEGORIES",
  "SUBSCRIPTION_SAVINGS_PROVIDER_CATALOG",
  "TAX_POLICY_TABLES",
  "VALUATIONS",
]);
export const REQUIRED_SOURCE_SURFACE_SET = new Set(REQUIRED_SOURCE_SURFACE_IDS);
export const CURRENTNESS_KEYS = Object.freeze([
  "fullyCurrent",
  "reasons",
  "unresolvedSourceCount",
  "sourceEligibilityDebtCounts",
  "requiredSourceSurfaceCount",
  "zeroFactRequiredSourceSurfaceCount",
  "zeroFactRequiredSourceSurfaceIds",
  "unresolvedSurfaceCount",
  "migrationRequiredCount",
  "overdueCount",
  "oldestPendingAt",
  "expectedSurfaceCount",
  "observedSurfaceCount",
  "expectedComponentCount",
  "observedComponentCount",
  "currentnessHash",
]);
export const CURRENTNESS_REASON_VALUES = Object.freeze([
  "ADAPTER_MIGRATION_REQUIRED",
  "ADAPTER_RESOLUTION_UNRESOLVED",
  "COMPONENT_CENSUS_UNRESOLVED",
  "OPEN_WORK_EVENTS",
  "RUN_IN_PROGRESS",
  "SOURCE_ASSERTION_SCOPE_UNRESOLVED",
  "SOURCE_BASELINES_UNRESOLVED",
  "SOURCE_BLOCKING_EVENTS",
  "SOURCE_LIFECYCLE_UNRESOLVED",
  "SOURCE_MACHINE_ELIGIBILITY_UNRESOLVED",
  "SOURCE_OFFICIAL_OWNERSHIP_UNRESOLVED",
  "SOURCE_POLICY_UNRESOLVED",
  "SOURCE_PROBATION_INCOMPLETE",
  "SOURCE_REQUIRED_ROLE_UNRESOLVED",
  "SOURCE_STATUS_UNRESOLVED",
  "SURFACE_CHECKS_UNRESOLVED",
  "SURFACE_CLASSIFICATION_INCOMPLETE",
  "SURFACE_COVERAGE_INCOMPLETE",
  "SURFACE_SOURCE_FACTS_UNRESOLVED",
]);
export const CURRENTNESS_REASON_SET = new Set(CURRENTNESS_REASON_VALUES);
export const SOURCE_DEBT_REASON_RULES = Object.freeze([
  ["SOURCE_MACHINE_ELIGIBILITY_UNRESOLVED", "ineligibleSources"],
  ["SOURCE_BASELINES_UNRESOLVED", "baselineSources"],
  ["SOURCE_STATUS_UNRESOLVED", "nonCurrentStatusSources"],
  ["SOURCE_PROBATION_INCOMPLETE", "probationSources"],
  ["SOURCE_POLICY_UNRESOLVED", "sourcePolicySources"],
  ["SOURCE_OFFICIAL_OWNERSHIP_UNRESOLVED", "officialOwnershipSources"],
  ["SOURCE_REQUIRED_ROLE_UNRESOLVED", "requiredRoleSources"],
  ["SOURCE_LIFECYCLE_UNRESOLVED", "lifecycleSources"],
  ["SOURCE_ASSERTION_SCOPE_UNRESOLVED", "assertionScopeSources"],
  ["SOURCE_BLOCKING_EVENTS", "blockingEventSources"],
]);
export const ACTIONABLE_COUNT_KEYS = Object.freeze([
  "changed",
  "agentFetchNeeded",
  "flaky",
  "bindingMiss",
  "brokenSource",
  "fetchError",
  "recipeThin",
  "securityReview",
  "newBaseline",
  "pendingEvents",
  "unownedSurfaces",
  "unownedComponents",
  "stateCorrupt",
]);
