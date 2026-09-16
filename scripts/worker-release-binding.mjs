// Release binding contract for the Controller-owned production Worker.
//
// This records the September 15 historical production observations without
// treating them as sufficient release provenance. A later authorized preflight
// must compare authenticated exact inventories before it can reserve a release.

import crypto from "node:crypto";

export const WORKER_RELEASE_CONFIG_PATH = "worker/wrangler.release.toml";
export const WORKER_RELEASE_CONFIG_NAME = "wrangler.toml";
export const WORKER_KEEP_VARS_FLAG = "--keep-vars";

export const PRODUCTION_WORKER_BASELINE = Object.freeze({
  schemaVersion: 1,
  capturedAt: "2026-09-15T23:24:07.000Z",
  provenance: "authenticated-read-only-production-preflight",
  worker: Object.freeze({
    name: "catalystcash-api",
    versionId: "5734ee19-7784-4b29-b3ea-2450aca55561",
    etag: "3f096acd81b3d9627bba57bad47b5e2d40085eb9914bbd8197a3b5f3b42a5cd6",
    activeEntrypointSha256: "9dde7869461db2939547306157c8ce5ad91b702eec44d59a2b436e43a58e35e3",
    activeConfigSha256: "602328e6ebae40b0014dea2918a254b2b10c161d3e787225cb1c09544c0c00fd",
  }),
  bindings: Object.freeze({
    plainTextNameCount: 51,
    secretNameCount: 25,
    versionMetadataNameCount: 1,
    d1: Object.freeze({ binding: "DB", databaseName: "catalyst-cash-db", databaseId: "624abdaa-25bd-432a-a12b-39e2dbd7530e" }),
    durableObject: Object.freeze({ binding: "RATE_LIMITER", className: "RateLimiter" }),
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
    exactBindingNameInventory: "UNRESOLVED",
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

const SHA256 = /^[a-f0-9]{64}$/;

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

export function releaseBindingFingerprint(baseline = PRODUCTION_WORKER_BASELINE) {
  return crypto.createHash("sha256").update(JSON.stringify(baseline)).digest("hex");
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
  if (baseline.bindings?.plainTextNameCount !== 51 || baseline.bindings?.secretNameCount !== 25
    || baseline.bindings?.forbiddenNameCount !== 0) problem(problems, "BASELINE_BINDING_INVENTORY_DRIFT");
  const sections = baseline.sourceSectionComparison;
  if (sections?.active !== 97 || sections?.retained !== 97 || sections?.byteIdentical !== 72
    || sections?.changed !== RELEASE_COMPATIBILITY_SURFACES.retained.length
    || sections?.added !== RELEASE_COMPATIBILITY_SURFACES.added.length || sections?.removed !== 0) {
    problem(problems, "BASELINE_SECTION_COMPARISON_DRIFT");
  }
  validateHistoricalBaseline(baseline, problems);
  return { ok: problems.length === 0, problems, baselineFingerprint: releaseBindingFingerprint(baseline) };
}
