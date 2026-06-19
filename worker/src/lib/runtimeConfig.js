const REQUIRED_WORKER_SECRETS = Object.freeze([
  "IDENTITY_SESSION_SECRET",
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
      `Missing required Worker secrets: ${missing.join(", ")}. Identity sessions and trusted Recovery Vault continuity will fail.`,
      { missingBindings: missing }
    );
  }

  return {
    configured: missing.length === 0,
    missing,
  };
}

export function isAuditIdentityRequired(env = {}) {
  const value = String(env?.REQUIRE_AUDIT_IDENTITY || "").trim().toLowerCase();
  return !FALSE_LIKE_VALUES.has(value);
}
