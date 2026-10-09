import { vi } from "vitest";
import {
  ACTIVE_CATALOG_SIGNING_KEY_ID,
} from "../../../shared/catalogSigningKeys.js";
import {
  CatalogControlD1,
  TEST_COMPLETED_MS,
} from "./catalogControlD1TestSupport.js";
export { CatalogControlD1 };
import {
  catalogControlInternals,
  handleCatalogControlRoute,
} from "./catalogControlRoutes.js";
import {
  CONTRACT_VERSION,
  PRODUCER,
  REQUIRED_SOURCE_SURFACE_IDS,
  SCHEMA_VERSION,
  SOURCE_ELIGIBILITY_DEBT_KEYS,
  adapterStatusFromCounts,
  withComputedCurrentnessHash,
} from "./catalogControlSchema.js";

export const AUTH_VALUE = "t".repeat(48);
export const STATUS_AUTH_VALUE = "s".repeat(48);
export const TEST_DISCORD_WEBHOOK_URL = [
  "https://discord.com/api",
  "webhooks",
  "123456789012345678",
  "not-a-real-token",
].join("/");
export const CONTRACT_HASH = "2".repeat(64);
export const CENSUS_HASH = "4".repeat(64);
export const APP_SNAPSHOT_COMMIT = "a".repeat(40);
export const RELEASE_ID = "catalog-release-test-0001";
const testCompletedMs = TEST_COMPLETED_MS;
export const TEST_COMPLETED_AT = new Date(testCompletedMs).toISOString();
export const TEST_STARTED_AT = new Date(testCompletedMs - 10 * 60 * 1000).toISOString();
export const TEST_EPOCH = TEST_STARTED_AT.slice(0, 10);
export const DEFAULT_ATTEMPT_ID = "watcher-test-default-attempt";
export const PUBLIC_CATALOG_CANONICAL_HASH = "7".repeat(64);
export function makeRecordControlFixture() {
  return Object.freeze({
    releaseId: "catalog-record-release-test-0001",
    bundleCanonicalHash: "8".repeat(64),
    manifestBytesHash: "9".repeat(64),
    planCanonicalHash: "a".repeat(64),
    controlContractHash: "b".repeat(64),
    enforcementBundleHash: "c".repeat(64),
  });
}
export const RUNTIME_VERSION = Object.freeze({
  id: "11111111-1111-4111-8111-111111111111",
  tag: "catalog-test-v1",
  timestamp: TEST_COMPLETED_AT,
});
export const FAKE_NOW = new Date(testCompletedMs + 60_000);
export const EXPECTED = {
  appSnapshotCommit: APP_SNAPSHOT_COMMIT,
  releaseId: RELEASE_ID,
  verifiedAt: TEST_COMPLETED_AT,
  artifactCount: 86,
  promotionManifestCanonicalHash: "f".repeat(64),
  promotedManifestBytesHash: "5".repeat(64),
  contractCanonicalHash: "1".repeat(64),
  contractBytesHash: CONTRACT_HASH,
  censusCanonicalHash: "3".repeat(64),
  censusBytesHash: CENSUS_HASH,
  compactCensusProjectionCanonicalHash: "0".repeat(64),
  compactCensusProjectionBytesHash: "1".repeat(64),
  compactCensusReceiptCanonicalHash: "6".repeat(64),
  compactCensusReceiptBytesHash: "7".repeat(64),
  coverageExportCanonicalHash: "8".repeat(64),
  coverageExportBytesHash: "9".repeat(64),
  ledgerResolutionCanonicalHash: "a".repeat(64),
  ledgerResolutionBytesHash: "b".repeat(64),
  adapterResolutionCanonicalHash: "c".repeat(64),
  adapterResolutionBytesHash: "d".repeat(64),
  bundleManifestCanonicalHash: "e".repeat(64),
  bundleManifestBytesHash: "f".repeat(64),
  artifactIndexCanonicalHash: "2".repeat(64),
  releaseBindingReceiptCanonicalHash: "3".repeat(64),
  surfaceCount: 7,
  componentCount: 343,
  adapterStatusCounts: {
    BLOCKED: 0,
    FULL_PASS: 7,
    MIGRATION_REQUIRED: 0,
    REVIEW_READY: 0,
  },
  adapterStatus: "FULL_PASS",
  adapterCurrent: true,
};
export const BINDING_ENV = {
  CATALOG_PUBLIC_SOURCE_CANONICAL_HASH: PUBLIC_CATALOG_CANONICAL_HASH,
  CATALOG_RECORD_CONTROL_RELEASE_ID: makeRecordControlFixture().releaseId,
  CATALOG_RECORD_CONTROL_BUNDLE_CANONICAL_HASH:
    makeRecordControlFixture().bundleCanonicalHash,
  CATALOG_RECORD_CONTROL_MANIFEST_BYTES_HASH: makeRecordControlFixture().manifestBytesHash,
  CATALOG_RECORD_CONTROL_PLAN_CANONICAL_HASH: makeRecordControlFixture().planCanonicalHash,
  CATALOG_RECORD_CONTROL_CONTRACT_HASH: makeRecordControlFixture().controlContractHash,
  CATALOG_RECORD_CONTROL_ENFORCEMENT_BUNDLE_HASH:
    makeRecordControlFixture().enforcementBundleHash,
  CATALOG_SIGNING_KEY_ID: ACTIVE_CATALOG_SIGNING_KEY_ID,
  CATALOG_SIGNING_P256_PRIVATE_KEY_PKCS8_B64URL: "A".repeat(120),
  CF_VERSION_METADATA: RUNTIME_VERSION,
  CATALOG_CONTROL_APP_SNAPSHOT_COMMIT: EXPECTED.appSnapshotCommit,
  CATALOG_CONTROL_RELEASE_ID: EXPECTED.releaseId,
  CATALOG_CONTROL_RELEASE_VERIFIED_AT: EXPECTED.verifiedAt,
  CATALOG_CONTROL_ARTIFACT_COUNT: String(EXPECTED.artifactCount),
  CATALOG_CONTROL_PROMOTION_MANIFEST_CANONICAL_HASH:
    EXPECTED.promotionManifestCanonicalHash,
  CATALOG_CONTROL_PROMOTED_MANIFEST_BYTES_HASH: EXPECTED.promotedManifestBytesHash,
  CATALOG_CONTROL_CONTRACT_CANONICAL_HASH: EXPECTED.contractCanonicalHash,
  CATALOG_CONTROL_CONTRACT_BYTES_HASH: EXPECTED.contractBytesHash,
  CATALOG_CONTROL_CENSUS_CANONICAL_HASH: EXPECTED.censusCanonicalHash,
  CATALOG_CONTROL_CENSUS_BYTES_HASH: EXPECTED.censusBytesHash,
  CATALOG_CONTROL_COMPACT_CENSUS_PROJECTION_CANONICAL_HASH:
    EXPECTED.compactCensusProjectionCanonicalHash,
  CATALOG_CONTROL_COMPACT_CENSUS_PROJECTION_BYTES_HASH:
    EXPECTED.compactCensusProjectionBytesHash,
  CATALOG_CONTROL_COMPACT_CENSUS_RECEIPT_CANONICAL_HASH:
    EXPECTED.compactCensusReceiptCanonicalHash,
  CATALOG_CONTROL_COMPACT_CENSUS_RECEIPT_BYTES_HASH:
    EXPECTED.compactCensusReceiptBytesHash,
  CATALOG_CONTROL_COVERAGE_EXPORT_CANONICAL_HASH: EXPECTED.coverageExportCanonicalHash,
  CATALOG_CONTROL_COVERAGE_EXPORT_BYTES_HASH: EXPECTED.coverageExportBytesHash,
  CATALOG_CONTROL_LEDGER_RESOLUTION_CANONICAL_HASH: EXPECTED.ledgerResolutionCanonicalHash,
  CATALOG_CONTROL_LEDGER_RESOLUTION_BYTES_HASH: EXPECTED.ledgerResolutionBytesHash,
  CATALOG_CONTROL_ADAPTER_RESOLUTION_CANONICAL_HASH:
    EXPECTED.adapterResolutionCanonicalHash,
  CATALOG_CONTROL_ADAPTER_RESOLUTION_BYTES_HASH:
    EXPECTED.adapterResolutionBytesHash,
  CATALOG_CONTROL_BUNDLE_MANIFEST_CANONICAL_HASH:
    EXPECTED.bundleManifestCanonicalHash,
  CATALOG_CONTROL_BUNDLE_MANIFEST_BYTES_HASH:
    EXPECTED.bundleManifestBytesHash,
  CATALOG_CONTROL_ARTIFACT_INDEX_CANONICAL_HASH:
    EXPECTED.artifactIndexCanonicalHash,
  CATALOG_CONTROL_RELEASE_BINDING_RECEIPT_CANONICAL_HASH:
    EXPECTED.releaseBindingReceiptCanonicalHash,
  CATALOG_CONTROL_SURFACE_COUNT: String(EXPECTED.surfaceCount),
  CATALOG_CONTROL_COMPONENT_COUNT: String(EXPECTED.componentCount),
  CATALOG_CONTROL_ADAPTER_BLOCKED_COUNT: String(EXPECTED.adapterStatusCounts.BLOCKED),
  CATALOG_CONTROL_ADAPTER_FULL_PASS_COUNT: String(EXPECTED.adapterStatusCounts.FULL_PASS),
  CATALOG_CONTROL_ADAPTER_MIGRATION_REQUIRED_COUNT:
    String(EXPECTED.adapterStatusCounts.MIGRATION_REQUIRED),
  CATALOG_CONTROL_ADAPTER_REVIEW_READY_COUNT:
    String(EXPECTED.adapterStatusCounts.REVIEW_READY),
  CATALOG_CONTROL_ADAPTER_STATUS: EXPECTED.adapterStatus,
  CATALOG_CONTROL_ADAPTER_CURRENT: String(EXPECTED.adapterCurrent),
};

const STRUCTURAL_COUNT_KEYS = new Set([
  "sourcesTotal",
  "sourcesProcessed",
  "surfacesDiscovered",
  "componentsDiscovered",
  "unchanged",
]);

export function makeCounts(overrides = {}) {
  return {
    ...Object.fromEntries(catalogControlInternals.COUNT_KEYS.map((key) => [key, 0])),
    sourcesTotal: 316,
    sourcesProcessed: 316,
    surfacesDiscovered: EXPECTED.surfaceCount,
    componentsDiscovered: EXPECTED.componentCount,
    ...overrides,
  };
}

export function makeSourceEligibilityDebtCounts(overrides = {}) {
  return {
    ...Object.fromEntries(SOURCE_ELIGIBILITY_DEBT_KEYS.map((key) => [key, 0])),
    activeSources: 316,
    ...overrides,
  };
}

export function makeAdapterResolution(overrides = {}) {
  const statusCounts = {
    BLOCKED: 0,
    FULL_PASS: EXPECTED.surfaceCount,
    MIGRATION_REQUIRED: 0,
    REVIEW_READY: 0,
    ...(overrides.statusCounts || {}),
  };
  const status = overrides.status || adapterStatusFromCounts(statusCounts);
  const current = overrides.current ?? statusCounts.FULL_PASS === EXPECTED.surfaceCount;
  const currentnessBlockerCount = overrides.currentnessBlockerCount ??
    EXPECTED.surfaceCount - statusCounts.FULL_PASS;
  return {
    surfaceCount: EXPECTED.surfaceCount,
    status,
    current,
    currentnessBlockerCount,
    ...overrides,
    statusCounts,
  };
}

export function makeCurrentness(overrides = {}) {
  const debtOverrides = overrides.sourceEligibilityDebtCounts || {};
  const {
    sourceEligibilityDebtCounts: ignoredDebtCounts,
    ...currentnessOverrides
  } = overrides;
  void ignoredDebtCounts;
  return {
    fullyCurrent: true,
    reasons: [],
    unresolvedSourceCount: 0,
    sourceEligibilityDebtCounts: makeSourceEligibilityDebtCounts(debtOverrides),
    requiredSourceSurfaceCount: REQUIRED_SOURCE_SURFACE_IDS.length,
    zeroFactRequiredSourceSurfaceCount: 0,
    zeroFactRequiredSourceSurfaceIds: [],
    unresolvedSurfaceCount: 0,
    migrationRequiredCount: 0,
    overdueCount: 0,
    oldestPendingAt: null,
    expectedSurfaceCount: EXPECTED.surfaceCount,
    observedSurfaceCount: EXPECTED.surfaceCount,
    expectedComponentCount: EXPECTED.componentCount,
    observedComponentCount: EXPECTED.componentCount,
    currentnessHash: "d".repeat(64),
    ...currentnessOverrides,
  };
}

function defaultCurrentness(counts, status, adapterResolution) {
  const hasActionableCount = Object.entries(counts).some(
    ([key, value]) => !STRUCTURAL_COUNT_KEYS.has(key) && Number(value) > 0
  );
  const surfaceCountMismatch = counts.surfacesDiscovered !== EXPECTED.surfaceCount;
  const componentCountMismatch = counts.componentsDiscovered !== EXPECTED.componentCount;
  if (
    status === "completed" &&
    adapterResolution.current &&
    !hasActionableCount &&
    !surfaceCountMismatch &&
    !componentCountMismatch
  ) {
    return makeCurrentness({
      sourceEligibilityDebtCounts: { activeSources: counts.sourcesTotal },
      observedSurfaceCount: counts.surfacesDiscovered,
      observedComponentCount: counts.componentsDiscovered,
    });
  }

  const boundedSourceCount = (value) =>
    Math.min(counts.sourcesTotal, Math.max(0, Number(value) || 0));
  const nonCurrentStatusSources = boundedSourceCount(Math.max(
    counts.changed,
    counts.agentFetchNeeded,
    counts.flaky,
    counts.brokenSource,
    counts.recipeThin
  ));
  const baselineSources = boundedSourceCount(counts.newBaseline);
  const blockingEventSources = boundedSourceCount(Math.max(
    nonCurrentStatusSources,
    baselineSources,
    counts.bindingMiss
  ));
  const ineligibleSources = Math.max(
    nonCurrentStatusSources,
    baselineSources,
    blockingEventSources
  );
  const sourceEligibilityDebtCounts = makeSourceEligibilityDebtCounts({
    activeSources: counts.sourcesTotal,
    ineligibleSources,
    baselineSources,
    nonCurrentStatusSources,
    blockingEventSources,
  });
  const adapterBlockers = adapterResolution.currentnessBlockerCount;
  const adapterMigrations = adapterResolution.statusCounts.MIGRATION_REQUIRED;
  const structuralDebt = counts.unownedSurfaces + counts.unownedComponents;
  const unresolvedSurfaceCount = Math.max(adapterBlockers, structuralDebt);
  const migrationRequiredCount = Math.max(adapterMigrations, structuralDebt);
  const reasons = [];
  if (status !== "completed") reasons.push("RUN_IN_PROGRESS");
  if (counts.pendingEvents > 0) reasons.push("OPEN_WORK_EVENTS");
  if (surfaceCountMismatch) reasons.push("SURFACE_COVERAGE_INCOMPLETE");
  if (componentCountMismatch) reasons.push("COMPONENT_CENSUS_UNRESOLVED");
  if (adapterBlockers > 0) reasons.push("ADAPTER_RESOLUTION_UNRESOLVED");
  if (adapterMigrations > 0) reasons.push("ADAPTER_MIGRATION_REQUIRED");
  if (unresolvedSurfaceCount > 0) reasons.push("SURFACE_CHECKS_UNRESOLVED");
  if (migrationRequiredCount > 0) reasons.push("SURFACE_CLASSIFICATION_INCOMPLETE");
  if (ineligibleSources > 0) reasons.push("SOURCE_MACHINE_ELIGIBILITY_UNRESOLVED");
  if (baselineSources > 0) reasons.push("SOURCE_BASELINES_UNRESOLVED");
  if (nonCurrentStatusSources > 0) reasons.push("SOURCE_STATUS_UNRESOLVED");
  if (blockingEventSources > 0) reasons.push("SOURCE_BLOCKING_EVENTS");
  return makeCurrentness({
    fullyCurrent: false,
    reasons: [...new Set(reasons)].sort(),
    unresolvedSourceCount: ineligibleSources,
    sourceEligibilityDebtCounts,
    unresolvedSurfaceCount,
    migrationRequiredCount,
    oldestPendingAt: counts.pendingEvents > 0 ? TEST_STARTED_AT : null,
    observedSurfaceCount: counts.surfacesDiscovered,
    observedComponentCount: counts.componentsDiscovered,
  });
}

export function makeHeartbeat(overrides = {}) {
  const hashes = Object.fromEntries(
    catalogControlInternals.HASH_KEYS.map((key) => [key, "e".repeat(64)])
  );
  const status = overrides.status || "completed";
  const counts = overrides.counts || makeCounts();
  const adapterResolution = overrides.adapterResolution || makeAdapterResolution();
  const currentness = {
    ...defaultCurrentness(counts, status, adapterResolution),
    ...(overrides.currentness || {}),
  };
  const {
    currentness: ignoredCurrentness,
    counts: ignoredCounts,
    adapterResolution: ignoredAdapterResolution,
    ...rootOverrides
  } = overrides;
  void ignoredCurrentness;
  void ignoredCounts;
  void ignoredAdapterResolution;
  return {
    schemaVersion: SCHEMA_VERSION,
    contractVersion: CONTRACT_VERSION,
    producer: PRODUCER,
    attemptId: DEFAULT_ATTEMPT_ID,
    epoch: TEST_EPOCH,
    fullRun: true,
    scoped: false,
    status,
    startedAt: TEST_STARTED_AT,
    completedAt: TEST_COMPLETED_AT,
    release: {
      appSnapshotCommit: EXPECTED.appSnapshotCommit,
      releaseId: EXPECTED.releaseId,
      verifiedAt: EXPECTED.verifiedAt,
      artifactCount: EXPECTED.artifactCount,
    },
    hashes: {
      ...hashes,
      promotionManifestCanonicalHash: EXPECTED.promotionManifestCanonicalHash,
      promotedManifestBytesHash: EXPECTED.promotedManifestBytesHash,
      contractCanonicalHash: EXPECTED.contractCanonicalHash,
      contractBytesHash: EXPECTED.contractBytesHash,
      censusCanonicalHash: EXPECTED.censusCanonicalHash,
      censusBytesHash: EXPECTED.censusBytesHash,
      compactCensusProjectionCanonicalHash: EXPECTED.compactCensusProjectionCanonicalHash,
      compactCensusProjectionBytesHash: EXPECTED.compactCensusProjectionBytesHash,
      compactCensusReceiptCanonicalHash: EXPECTED.compactCensusReceiptCanonicalHash,
      compactCensusReceiptBytesHash: EXPECTED.compactCensusReceiptBytesHash,
      coverageExportCanonicalHash: EXPECTED.coverageExportCanonicalHash,
      coverageExportBytesHash: EXPECTED.coverageExportBytesHash,
      ledgerResolutionCanonicalHash: EXPECTED.ledgerResolutionCanonicalHash,
      ledgerResolutionBytesHash: EXPECTED.ledgerResolutionBytesHash,
      adapterResolutionCanonicalHash: EXPECTED.adapterResolutionCanonicalHash,
      adapterResolutionBytesHash: EXPECTED.adapterResolutionBytesHash,
      bundleManifestCanonicalHash: EXPECTED.bundleManifestCanonicalHash,
      bundleManifestBytesHash: EXPECTED.bundleManifestBytesHash,
      artifactIndexCanonicalHash: EXPECTED.artifactIndexCanonicalHash,
      releaseBindingReceiptCanonicalHash: EXPECTED.releaseBindingReceiptCanonicalHash,
    },
    counts,
    adapterResolution,
    currentness,
    ...rootOverrides,
  };
}

function requestFor(path, options = {}) {
  return new Request("https://example.invalid" + path, options);
}

let statusSigningPromise = null;

async function exportBase64Url(format, key) {
  return Buffer.from(await crypto.subtle.exportKey(format, key))
    .toString("base64url");
}

export async function getCatalogControlStatusTestSigning() {
  if (!statusSigningPromise) {
    statusSigningPromise = (async () => {
      const pair = await crypto.subtle.generateKey(
        { name: "ECDSA", namedCurve: "P-256" },
        true,
        ["sign", "verify"],
      );
      const privateKeyPkcs8 = await exportBase64Url("pkcs8", pair.privateKey);
      const publicKeySpki = await exportBase64Url("spki", pair.publicKey);
      return Object.freeze({
        env: Object.freeze({
          CATALOG_SIGNING_KEY_ID: ACTIVE_CATALOG_SIGNING_KEY_ID,
          CATALOG_SIGNING_P256_PRIVATE_KEY_PKCS8_B64URL: privateKeyPkcs8,
        }),
        pinnedKeys: Object.freeze({
          [ACTIVE_CATALOG_SIGNING_KEY_ID]: publicKeySpki,
        }),
      });
    })();
  }
  return statusSigningPromise;
}

export async function callRoute({
  db = new CatalogControlD1(),
  body,
  method = "POST",
  path = "/api/admin/catalog-control/heartbeat",
  token = path.endsWith("/status") ? STATUS_AUTH_VALUE : AUTH_VALUE,
  env = {},
  signHeartbeat = true,
  statusAttestationOptions = {},
} = {}) {
  const requestBody = signHeartbeat &&
    path.endsWith("/heartbeat") &&
    body?.currentness &&
    body?.hashes
    ? await withComputedCurrentnessHash(body)
    : body;
  const headers = {};
  if (token !== null) headers.Authorization = "Bearer " + token;
  if (requestBody !== undefined) headers["Content-Type"] = "application/json";
  const request = requestFor(path, {
    method,
    headers,
    body: requestBody === undefined ? undefined : JSON.stringify(requestBody),
  });
  const statusSigning = path.endsWith("/status")
    ? await getCatalogControlStatusTestSigning()
    : { env: {}, pinnedKeys: {} };
  const response = await handleCatalogControlRoute({
    request,
    url: new URL(request.url),
    env: {
      DB: db,
      CATALOG_CONTROL_HEARTBEAT_TOKEN: AUTH_VALUE,
      CATALOG_CONTROL_STATUS_TOKEN: STATUS_AUTH_VALUE,
      DISCORD_CATALOG_CONTROL_WEBHOOK_URL: TEST_DISCORD_WEBHOOK_URL,
      ...BINDING_ENV,
      ...statusSigning.env,
      ...env,
    },
    workerLog: vi.fn(),
    statusAttestationOptions: {
      pinnedCatalogPublicKeys: statusSigning.pinnedKeys,
      ...statusAttestationOptions,
    },
  });
  return { response, db };
}
