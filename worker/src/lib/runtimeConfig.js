import { ACTIVE_CATALOG_SIGNING_KEY_ID } from "../../../shared/catalogSigningKeys.js";
import { validateA6IssuancePolicy } from "../../../shared/a6BoundedPilotAuthority.js";

// Liveness covers only dependencies needed to serve the app's core request surface.
// Keep this governed leaf table literal so the census can preserve every binding identity.
export const CORE_LIVENESS_WORKER_SECRET_NAMES = Object.freeze([
  "IDENTITY_SESSION_SECRET",
  "OPENAI_API_KEY",
  "REVENUECAT_SECRET_KEY",
  "RC_API_KEY",
  "REVENUECAT_WEBHOOK_AUTH_TOKEN",
  "PLAID_CLIENT_ID",
  "PLAID_SECRET",
]);

// Catalog readiness remains fail-closed. Keep this governed leaf table separate
// from core liveness so catalog degradation cannot take the general health route down.
export const CATALOG_READINESS_WORKER_BINDING_NAMES = Object.freeze([
  "CATALOG_CONTROL_HEARTBEAT_TOKEN",
  "CATALOG_SIGNING_P256_PRIVATE_KEY_PKCS8_B64URL",
  "CATALOG_PUBLIC_SOURCE_CANONICAL_HASH",
  "CATALOG_SIGNING_KEY_ID",
  "CATALOG_CONTROL_STATUS_TOKEN",
  "DISCORD_CATALOG_CONTROL_WEBHOOK_URL",
]);

// A6 issuance is deliberately optional until its separate deployment decision.
// The route itself fails closed when either binding is absent.
export const A6_AUTHORITY_ISSUANCE_BINDING_NAMES = Object.freeze([
  "CATALOG_A6_AUTHORITY_CONTROL_TOKEN",
  "CATALOG_A6_AUTHORITY_TOKEN",
  "CATALOG_A6_ISSUANCE_POLICY_JSON",
]);

export const REQUIRED_WORKER_SECRETS = Object.freeze([
  ...CORE_LIVENESS_WORKER_SECRET_NAMES,
  ...CATALOG_READINESS_WORKER_BINDING_NAMES,
]);

const FALSE_LIKE_VALUES = new Set(["false", "0", "off", "disabled", "no"]);
const validatedEnvironments = new WeakSet();
const SAFE_PRIVATE_KEY_BINDING_PATTERN = /^[A-Za-z0-9_-]{120,512}$/;

function isRequiredBindingConfigured(env, name) {
  const value = String(env?.[name] || "").trim();
  if (!value) return false;
  if (name === "CATALOG_SIGNING_P256_PRIVATE_KEY_PKCS8_B64URL") {
    return SAFE_PRIVATE_KEY_BINDING_PATTERN.test(value);
  }
  if (name === "CATALOG_PUBLIC_SOURCE_CANONICAL_HASH") {
    return /^[a-f0-9]{64}$/.test(value);
  }
  if (name === "CATALOG_SIGNING_KEY_ID") {
    return value === ACTIVE_CATALOG_SIGNING_KEY_ID;
  }
  if (name === "CATALOG_A6_AUTHORITY_TOKEN" || name === "CATALOG_A6_AUTHORITY_CONTROL_TOKEN") {
    return /^[^\s]{43,512}$/.test(value);
  }
  if (name === "CATALOG_A6_ISSUANCE_POLICY_JSON") {
    if (new TextEncoder().encode(value).length > 64 * 1024) return false;
    try {
      validateA6IssuancePolicy(JSON.parse(value));
      return true;
    } catch {
      return false;
    }
  }
  return true;
}

function getMissingBindings(env, bindings) {
  return bindings.filter((name) => !isRequiredBindingConfigured(env, name));
}

export function getMissingCoreLivenessWorkerSecrets(env = {}) {
  return getMissingBindings(env, CORE_LIVENESS_WORKER_SECRET_NAMES);
}

export function getMissingCatalogReadinessWorkerBindings(env = {}) {
  return getMissingBindings(env, CATALOG_READINESS_WORKER_BINDING_NAMES);
}

export function getMissingA6AuthorityIssuanceBindings(env = {}) {
  return getMissingBindings(env, A6_AUTHORITY_ISSUANCE_BINDING_NAMES);
}

// Live parity (764b0b00): the market route's Durable Object rate limiter is a
// fatal health dependency. It is a namespace binding, not a secret, so it is
// checked structurally instead of joining the governed secret tables above.
function hasRateLimiterBinding(env) {
  return Boolean(
    env?.RATE_LIMITER
    && typeof env.RATE_LIMITER.idFromName === "function"
    && typeof env.RATE_LIMITER.get === "function"
  );
}

export function getMissingRequiredWorkerSecrets(env = {}) {
  const missing = getMissingBindings(env, REQUIRED_WORKER_SECRETS);
  return hasRateLimiterBinding(env) ? missing : [...missing, "RATE_LIMITER"];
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
      "One or more required Worker bindings are missing or invalid.",
      { missingBindingCount: missing.length }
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
