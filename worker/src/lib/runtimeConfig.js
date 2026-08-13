import { ACTIVE_CATALOG_SIGNING_KEY_ID } from "../../../shared/catalogSigningKeys.js";

// Liveness covers only dependencies needed to serve the app's core request surface.
function getCoreLivenessWorkerSecretNames() {
  return [
    "IDENTITY_SESSION_SECRET",
    "OPENAI_API_KEY",
    "REVENUECAT_SECRET_KEY",
    "RC_API_KEY",
    "REVENUECAT_WEBHOOK_AUTH_TOKEN",
    "PLAID_CLIENT_ID",
    "PLAID_SECRET",
  ];
}

// Catalog readiness remains fail-closed. Catalog release bindings are validated by
// catalog-control readiness alongside these protected credentials.
function getCatalogReadinessWorkerBindingNames() {
  return [
    "CATALOG_CONTROL_HEARTBEAT_TOKEN",
    "CATALOG_SIGNING_P256_PRIVATE_KEY_PKCS8_B64URL",
    "CATALOG_PUBLIC_SOURCE_CANONICAL_HASH",
    "CATALOG_SIGNING_KEY_ID",
    "CATALOG_CONTROL_STATUS_TOKEN",
    "DISCORD_CATALOG_CONTROL_WEBHOOK_URL",
  ];
}

const REQUIRED_WORKER_SECRETS = Object.freeze([
  ...getCoreLivenessWorkerSecretNames(),
  ...getCatalogReadinessWorkerBindingNames(),
]);

const FALSE_LIKE_VALUES = new Set(["false", "0", "off", "disabled", "no"]);
const validatedEnvironments = new WeakSet();

function isRequiredBindingConfigured(env, name) {
  const value = String(env?.[name] || "").trim();
  if (!value) return false;
  if (name === "CATALOG_PUBLIC_SOURCE_CANONICAL_HASH") {
    return /^[a-f0-9]{64}$/.test(value.toLowerCase());
  }
  if (name === "CATALOG_SIGNING_KEY_ID") {
    return value === ACTIVE_CATALOG_SIGNING_KEY_ID;
  }
  return true;
}

function getMissingBindings(env, bindings) {
  return bindings.filter((name) => !isRequiredBindingConfigured(env, name));
}

export function getMissingCoreLivenessWorkerSecrets(env = {}) {
  return getMissingBindings(env, getCoreLivenessWorkerSecretNames());
}

export function getMissingCatalogReadinessWorkerBindings(env = {}) {
  return getMissingBindings(env, getCatalogReadinessWorkerBindingNames());
}

export function getMissingRequiredWorkerSecrets(env = {}) {
  return getMissingBindings(env, REQUIRED_WORKER_SECRETS);
}

export function validateRequiredWorkerSecrets(env = {}, workerLog) {
  const missing = getMissingRequiredWorkerSecrets(env);
  const trackable = env !== null && (typeof env === "object" || typeof env === "function");
  const alreadyValidated = trackable && validatedEnvironments.has(env);

  if (trackable && !alreadyValidated) {
    validatedEnvironments.add(env);
  }

  if (missing.length > 0 && !alreadyValidated && typeof workerLog === "function") {
    workerLog(
      env,
      "error",
      "worker-config",
      `Missing or invalid required Worker bindings: ${missing.join(", ")}. One or more core Worker flows are unavailable.`,
      { missingBindings: missing }
    );
  }

  return {
    configured: missing.length === 0,
    missing,
  };
}

function isIdentityGateRequired(env, bindingName) {
  const value = String(env?.[bindingName] || "").trim().toLowerCase();
  return !FALSE_LIKE_VALUES.has(value);
}

export function isAuditIdentityRequired(env = {}) {
  return isIdentityGateRequired(env, "REQUIRE_AUDIT_IDENTITY");
}

export function isPlaidIdentityRequired(env = {}) {
  return isIdentityGateRequired(env, "REQUIRE_PLAID_IDENTITY");
}

export function isHouseholdIdentityRequired(env = {}) {
  return isIdentityGateRequired(env, "REQUIRE_HOUSEHOLD_IDENTITY");
}

export function isReferralIdentityRequired(env = {}) {
  return isIdentityGateRequired(env, "REQUIRE_REFERRAL_IDENTITY");
}
