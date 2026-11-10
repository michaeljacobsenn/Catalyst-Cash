// Release binding contract for the Controller-owned production Worker.
//
// This records the September 15 historical production observations without
// treating them as sufficient release provenance. A later authorized preflight
// must compare authenticated exact inventories before it can reserve a release.

import crypto from "node:crypto";

import { inspectWorker207Preparation, WORKER_207_BASELINE, WORKER_207_SUCCESSOR, WORKER_207_SOURCE_COMPARISON } from "./worker-release-baseline-207.mjs";

export const WORKER_RELEASE_CONFIG_PATH = "worker/wrangler.release.toml";
export const WORKER_RELEASE_CONFIG_NAME = "wrangler.toml";
export const WORKER_KEEP_VARS_FLAG = "--keep-vars";

const SHA256 = /^[a-f0-9]{64}$/;

function sha256(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function sortedNames(names) {
  return [...names].sort();
}

function exactSortedNames(names) {
  return Array.isArray(names) && names.every((name, index) =>
    typeof name === "string" && name.length > 0 && (index === 0 || names[index - 1] < name)
  );
}

export function bindingInventoryFingerprint(bindings) {
  const inventory = {
    plainTextNames: sortedNames(bindings?.plainTextNames || []),
    secretNames: sortedNames(bindings?.secretNames || []),
    versionMetadataNames: sortedNames(bindings?.versionMetadataNames || []),
    d1: bindings?.d1 || null,
    durableObject: bindings?.durableObject || null,
  };
  return sha256(JSON.stringify(inventory));
}

const OBSERVED_WORKER_BINDINGS = Object.freeze({
  plainTextNames: Object.freeze([
    "ALLOWED_ORIGIN", "AUDIT_LOG_RETENTION_DAYS", "CATALOG_CONTROL_ADAPTER_BLOCKED_COUNT",
    "CATALOG_CONTROL_ADAPTER_CURRENT", "CATALOG_CONTROL_ADAPTER_FULL_PASS_COUNT",
    "CATALOG_CONTROL_ADAPTER_MIGRATION_REQUIRED_COUNT", "CATALOG_CONTROL_ADAPTER_RESOLUTION_BYTES_HASH",
    "CATALOG_CONTROL_ADAPTER_RESOLUTION_CANONICAL_HASH", "CATALOG_CONTROL_ADAPTER_REVIEW_READY_COUNT",
    "CATALOG_CONTROL_ADAPTER_STATUS", "CATALOG_CONTROL_ALERT_REPEAT_HOURS",
    "CATALOG_CONTROL_APP_SNAPSHOT_COMMIT", "CATALOG_CONTROL_ARTIFACT_COUNT",
    "CATALOG_CONTROL_ARTIFACT_INDEX_CANONICAL_HASH", "CATALOG_CONTROL_BUNDLE_MANIFEST_BYTES_HASH",
    "CATALOG_CONTROL_BUNDLE_MANIFEST_CANONICAL_HASH", "CATALOG_CONTROL_CENSUS_BYTES_HASH",
    "CATALOG_CONTROL_CENSUS_CANONICAL_HASH", "CATALOG_CONTROL_COMPACT_CENSUS_PROJECTION_BYTES_HASH",
    "CATALOG_CONTROL_COMPACT_CENSUS_PROJECTION_CANONICAL_HASH",
    "CATALOG_CONTROL_COMPACT_CENSUS_RECEIPT_BYTES_HASH",
    "CATALOG_CONTROL_COMPACT_CENSUS_RECEIPT_CANONICAL_HASH", "CATALOG_CONTROL_COMPONENT_COUNT",
    "CATALOG_CONTROL_CONTRACT_BYTES_HASH", "CATALOG_CONTROL_CONTRACT_CANONICAL_HASH",
    "CATALOG_CONTROL_COVERAGE_EXPORT_BYTES_HASH", "CATALOG_CONTROL_COVERAGE_EXPORT_CANONICAL_HASH",
    "CATALOG_CONTROL_LEDGER_RESOLUTION_BYTES_HASH", "CATALOG_CONTROL_LEDGER_RESOLUTION_CANONICAL_HASH",
    "CATALOG_CONTROL_MAX_ATTEMPTS_PER_EPOCH", "CATALOG_CONTROL_PROMOTED_MANIFEST_BYTES_HASH",
    "CATALOG_CONTROL_PROMOTION_MANIFEST_CANONICAL_HASH",
    "CATALOG_CONTROL_RELEASE_BINDING_RECEIPT_CANONICAL_HASH", "CATALOG_CONTROL_RELEASE_ID",
    "CATALOG_CONTROL_RELEASE_VERIFIED_AT", "CATALOG_CONTROL_STALE_HOURS", "CATALOG_CONTROL_SURFACE_COUNT",
    "CATALOG_PUBLIC_SOURCE_CANONICAL_HASH", "CATALOG_RECORD_CONTROL_BUNDLE_CANONICAL_HASH",
    "CATALOG_RECORD_CONTROL_CONTRACT_HASH", "CATALOG_RECORD_CONTROL_ENFORCEMENT_BUNDLE_HASH",
    "CATALOG_RECORD_CONTROL_MANIFEST_BYTES_HASH", "CATALOG_RECORD_CONTROL_PLAN_CANONICAL_HASH",
    "CATALOG_RECORD_CONTROL_RELEASE_ID", "CATALOG_SIGNING_KEY_ID", "GATING_MODE",
    "PUBLIC_CATALOG_SOURCE_URL", "REQUIRE_AUDIT_IDENTITY", "REQUIRE_HOUSEHOLD_IDENTITY",
    "REQUIRE_PLAID_IDENTITY", "REQUIRE_REFERRAL_IDENTITY",
  ]),
  secretNames: Object.freeze([
    "ADMIN_TOKEN", "AI_ROUTING_JSON", "AMPLITUDE_API_KEY", "APP_CONFIG_JSON",
    "CATALOG_CONTROL_HEARTBEAT_TOKEN", "CATALOG_CONTROL_STATUS_TOKEN",
    "CATALOG_SIGNING_P256_PRIVATE_KEY_PKCS8_B64URL", "CATALOG_SIGNING_SECRET",
    "DISCORD_APPLICATION_ID", "DISCORD_BOT_TOKEN", "DISCORD_CATALOG_CONTROL_WEBHOOK_URL",
    "DISCORD_GUILD_ID", "DISCORD_PUBLIC_KEY", "DISCORD_SUBSCRIPTION_WEBHOOK_URL", "GOOGLE_API_KEY",
    "IDENTITY_SESSION_SECRET", "LOGO_DEV_TOKEN", "OPENAI_API_KEY", "PLAID_CLIENT_ID", "PLAID_SECRET",
    "PLAID_UNLIMITED_EXCHANGE_ACTOR_IDS", "RC_API_KEY", "REVENUECAT_SECRET_KEY",
    "REVENUECAT_WEBHOOK_AUTH_TOKEN", "UNLIMITED_ACTOR_IDS",
  ]),
  versionMetadataNames: Object.freeze(["CF_VERSION_METADATA"]),
  d1: Object.freeze({ binding: "DB", type: "d1", databaseName: "catalyst-cash-db", databaseId: "624abdaa-25bd-432a-a12b-39e2dbd7530e" }),
  durableObject: Object.freeze({ binding: "RATE_LIMITER", type: "durable_object_namespace", className: "RateLimiter" }),
});

const OBSERVED_BINDING_INVENTORY_FINGERPRINT = bindingInventoryFingerprint(OBSERVED_WORKER_BINDINGS);

export const PRODUCTION_WORKER_BASELINE = Object.freeze({
  schemaVersion: 2,
  capturedAt: "2026-09-15T23:24:07.000Z",
  provenance: "authenticated-read-only-production-preflight",
  worker: Object.freeze({
    name: "catalystcash-api",
    deploymentId: "873fcf49-3ce5-467c-a9ac-ec83c6858759",
    versionId: "5734ee19-7784-4b29-b3ea-2450aca55561",
    etag: "3f096acd81b3d9627bba57bad47b5e2d40085eb9914bbd8197a3b5f3b42a5cd6",
    activeEntrypointSha256: "9dde7869461db2939547306157c8ce5ad91b702eec44d59a2b436e43a58e35e3",
    activeConfigSha256: "602328e6ebae40b0014dea2918a254b2b10c161d3e787225cb1c09544c0c00fd",
  }),
  bindings: Object.freeze({
    ...OBSERVED_WORKER_BINDINGS,
    plainTextNameCount: 51,
    secretNameCount: 25,
    versionMetadataNameCount: 1,
    exactNameTypeFingerprint: OBSERVED_BINDING_INVENTORY_FINGERPRINT,
    observation: Object.freeze({
      provenance: "authenticated-read-only-wrangler-versions-view",
      activeDeploymentId: "873fcf49-3ce5-467c-a9ac-ec83c6858759",
      activeVersionId: "5734ee19-7784-4b29-b3ea-2450aca55561",
      activeVersionEtag: "3f096acd81b3d9627bba57bad47b5e2d40085eb9914bbd8197a3b5f3b42a5cd6",
      beforeAndAfterReads: 2,
      versionCoveragePercent: 100,
      limitation: "binding-name-and-type attribution only; not cryptographic active-source proof",
    }),
    forbiddenPrefix: "CATALOG_A6_",
    forbiddenNameCount: 0,
  }),
  routing: Object.freeze({
    customDomain: "api.catalystcash.app",
    workersDev: true,
    previewUrls: true,
    crons: Object.freeze(["0 4 * * *", "17 * * * *"]),
  }),
  sourceSectionComparison: Object.freeze({
    active: 97,
    retained: 97,
    byteIdentical: 72,
    changed: 25,
    added: 12,
    removed: 0,
  }),
  unresolvedEvidence: Object.freeze({
    activeVersionSource: "UNRESOLVED",
    exactBindingNameInventory: "RESOLVED",
    exactModuleIdentityInventory: "UNRESOLVED",
  }),
});

export const RELEASE_COMPATIBILITY_SURFACES = Object.freeze({
  retained: Object.freeze([
    "health", "cors", "identity", "household", "system", "market", "telemetry", "trial",
    "referral", "discord", "revenuecat-webhook", "catalog-control-route", "catalog-control-heartbeat",
    "catalog-control-status", "catalog-control-readiness", "catalog-control-scheduled", "catalog-route",
    "plaid", "audit", "quota", "runtime-config", "observability", "provider-clients", "ai-quota",
    "rate-limiter",
  ]),
  added: Object.freeze([
    "a6-authority", "a6-authority-control", "a6-authority-readiness", "a6-authority-status",
    "a6-revocation-floor", "a6-policy", "a6-role-signatures", "a6-p256-signing", "a6-d1-storage",
    "a6-limiter", "a6-request-schema", "a6-current-release-gate",
  ]),
});

function problem(list, value) {
  list.push(value);
}

function validateHistoricalBaseline(baseline, problems) {
  if (baseline !== PRODUCTION_WORKER_BASELINE) {
    problem(problems, "BASELINE_NOT_AUTHENTICATED_PRODUCTION_RECORD");
    return;
  }
  const unresolved = baseline.unresolvedEvidence;
  if (unresolved?.activeVersionSource !== "RESOLVED") {
    problem(problems, "BASELINE_ACTIVE_SOURCE_PROVENANCE_UNRESOLVED");
  }
  if (unresolved?.exactBindingNameInventory !== "RESOLVED") {
    problem(problems, "BASELINE_EXACT_BINDING_INVENTORY_UNRESOLVED");
  }
  if (unresolved?.exactModuleIdentityInventory !== "RESOLVED") {
    problem(problems, "BASELINE_EXACT_MODULE_INVENTORY_UNRESOLVED");
  }
}

function validateBindingInventory(bindings, problems) {
  const names = [
    ...(bindings?.plainTextNames || []),
    ...(bindings?.secretNames || []),
    ...(bindings?.versionMetadataNames || []),
    bindings?.d1?.binding,
    bindings?.durableObject?.binding,
  ].filter(Boolean);
  const exact = exactSortedNames(bindings?.plainTextNames)
    && exactSortedNames(bindings?.secretNames)
    && exactSortedNames(bindings?.versionMetadataNames)
    && bindings?.plainTextNameCount === bindings?.plainTextNames?.length
    && bindings?.secretNameCount === bindings?.secretNames?.length
    && bindings?.versionMetadataNameCount === bindings?.versionMetadataNames?.length
    && bindings?.d1?.type === "d1"
    && bindings?.durableObject?.type === "durable_object_namespace"
    && bindings?.forbiddenNameCount === 0
    && !names.some((name) => name.startsWith(bindings?.forbiddenPrefix || "CATALOG_A6_"))
    && bindingInventoryFingerprint(bindings) === bindings?.exactNameTypeFingerprint;
  if (!exact) problem(problems, "BASELINE_BINDING_INVENTORY_DRIFT");
}

export function releaseBindingFingerprint(baseline = PRODUCTION_WORKER_BASELINE) {
  return sha256(JSON.stringify(baseline));
}

export function validateWorkerReleaseBinding({ configToml, argv, baseline = PRODUCTION_WORKER_BASELINE } = {}) {
  const problems = [];
  const config = String(configToml || "");
  const command = Array.isArray(argv) ? argv : [];
  if (/^\s*\[vars\]\s*$/m.test(config)) problem(problems, "DEPLOYMENT_CONFIG_DECLARES_VARS");
  if (command.filter((argument) => argument === WORKER_KEEP_VARS_FLAG).length !== 1) problem(problems, "KEEP_VARS_REQUIRED_EXACTLY_ONCE");
  const configIndex = command.indexOf("--config");
  if (configIndex < 0 || command[configIndex + 1] !== WORKER_RELEASE_CONFIG_NAME) {
    problem(problems, "STAGED_DEPLOYMENT_CONFIG_NOT_CONSUMED");
  }
  for (const expected of [
    'name = "catalystcash-api"', 'workers_dev = true', 'preview_urls = true',
    'pattern = "api.catalystcash.app"', 'custom_domain = true', 'binding = "DB"',
    'database_name = "catalyst-cash-db"', 'database_id = "624abdaa-25bd-432a-a12b-39e2dbd7530e"',
    'name = "RATE_LIMITER"', 'class_name = "RateLimiter"', '"0 4 * * *"', '"17 * * * *"',
  ]) {
    if (!config.includes(expected)) problem(problems, `CONFIG_MISSING:${expected}`);
  }
  if (!SHA256.test(baseline.worker?.activeEntrypointSha256) || !SHA256.test(baseline.worker?.activeConfigSha256)) {
    problem(problems, "BASELINE_PROVENANCE_HASH_INVALID");
  }
  validateBindingInventory(baseline.bindings, problems);
  const sections = baseline.sourceSectionComparison;
  if (sections?.active !== 97 || sections?.retained !== 97 || sections?.byteIdentical !== 72
    || sections?.changed !== RELEASE_COMPATIBILITY_SURFACES.retained.length
    || sections?.added !== RELEASE_COMPATIBILITY_SURFACES.added.length || sections?.removed !== 0) {
    problem(problems, "BASELINE_SECTION_COMPARISON_DRIFT");
  }
  validateHistoricalBaseline(baseline, problems);
  return { ok: problems.length === 0, problems, baselineFingerprint: releaseBindingFingerprint(baseline) };
}

/** Exact 207 artifact compatibility only. CLI reservation/attestation remain held. */
export function validateWorker207ReleaseBinding({ root, configToml, argv, sourceSha256, bundleSha256 } = {}) {
  const preparation = inspectWorker207Preparation(root);
  const problems = [...preparation.problems];
  if (sourceSha256 !== WORKER_207_SUCCESSOR.sourceSha256) problems.push("WORKER_207_ARTIFACT_SOURCE_DRIFT");
  if (bundleSha256 !== WORKER_207_SUCCESSOR.bundleSha256) problems.push("WORKER_207_ARTIFACT_BUNDLE_DRIFT");
  if (sha256(String(configToml || "")) !== WORKER_207_SUCCESSOR.stagedConfigSha256) {
    problems.push("WORKER_207_STAGED_CONFIG_DRIFT");
  }
  const expectedArgv = ["deploy", "--no-bundle", "--config", WORKER_RELEASE_CONFIG_NAME, WORKER_KEEP_VARS_FLAG];
  if (JSON.stringify(argv) !== JSON.stringify(expectedArgv)) problems.push("WORKER_207_PUBLISH_ARGV_DRIFT");
  const baselineFingerprint = sha256(JSON.stringify({
    baseline: WORKER_207_BASELINE, successor: WORKER_207_SUCCESSOR, sourceComparison: WORKER_207_SOURCE_COMPARISON,
  }));
  return { ok: problems.length === 0, problems, baselineFingerprint,
    scope: "WORKER_207_EXACT_ARTIFACT_COMPATIBILITY_ONLY", publicationAllowed: false };
}
