// Fatal health dependencies only: /health returns 503 when any listed binding is
// absent, so confirm production secrets before widening this set.
const REQUIRED_WORKER_SECRETS = Object.freeze([
  "IDENTITY_SESSION_SECRET",
  "OPENAI_API_KEY",
  "REVENUECAT_SECRET_KEY",
  "RC_API_KEY",
  "REVENUECAT_WEBHOOK_AUTH_TOKEN",
  "CATALOG_CONTROL_HEARTBEAT_TOKEN",
  "CATALOG_CONTROL_STATUS_TOKEN",
  "DISCORD_CATALOG_CONTROL_WEBHOOK_URL",
  "PLAID_CLIENT_ID",
  "PLAID_SECRET",
]);

const FALSE_LIKE_VALUES = new Set(["false", "0", "off", "disabled", "no"]);
const validatedEnvironments = new WeakSet();

export function getMissingRequiredWorkerSecrets(env = {}) {
  return REQUIRED_WORKER_SECRETS.filter(
    (name) => !String(env?.[name] || "").trim()
  );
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
      `Missing required Worker secrets: ${missing.join(", ")}. One or more core Worker flows are unavailable.`,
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
