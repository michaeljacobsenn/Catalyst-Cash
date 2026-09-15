import {
  A6_AUTHORITY_PATH,
  validateA6IssuancePolicy,
  validateUnsignedA6Authority,
} from "../../../shared/a6BoundedPilotAuthority.js";
import {
  ACTIVE_CATALOG_SIGNING_KEY_ID,
} from "../../../shared/catalogSigningKeys.js";
import { signCatalogEnvelope } from "../../../shared/catalogEnvelopeSignature.js";
import { validateConfiguredCatalogSigningKeyPair } from "../lib/catalogSigningReadiness.js";
import { loadMonitorStatus } from "./catalogControlAlerts.js";
import {
  evaluateControlStatus,
  getCatalogControlReadiness,
} from "./catalogControlReadiness.js";
import {
  areCatalogControlTokensSeparated,
  expectedCatalogControlBindingFromEnv,
  isAuthorized,
  jsonResponse,
  parseBoundedHours,
  readRequestPayload,
} from "./catalogControlSchema.js";

function loadPolicy(env) {
  const encoded = String(env?.CATALOG_A6_ISSUANCE_POLICY_JSON || "").trim();
  if (!encoded || new TextEncoder().encode(encoded).length > 64 * 1024) {
    throw new TypeError("a6_authority_policy_not_configured");
  }
  return validateA6IssuancePolicy(JSON.parse(encoded));
}

function hasCurrentReleaseBinding(env, policy) {
  return String(env?.CATALOG_CONTROL_APP_SNAPSHOT_COMMIT || "").trim() === policy.appSnapshotCommit
    && String(env?.CATALOG_CONTROL_RELEASE_BINDING_RECEIPT_CANONICAL_HASH || "").trim()
      === policy.releaseBindingReceiptCanonicalHash
    && String(env?.CATALOG_CONTROL_ADAPTER_CURRENT || "").trim() === "true"
    && String(env?.CATALOG_CONTROL_ADAPTER_STATUS || "").trim() === "FULL_PASS"
    && String(env?.CATALOG_SIGNING_KEY_ID || "").trim() === ACTIVE_CATALOG_SIGNING_KEY_ID;
}

function areAuthorityTokensSeparated(env, authorityToken) {
  return [
    env?.ADMIN_TOKEN,
    env?.CATALYST_TESTING_BYPASS_SECRET,
    env?.CATALOG_ADMIN_TOKEN,
    env?.CATALOG_CONTROL_HEARTBEAT_TOKEN,
    env?.CATALOG_CONTROL_STATUS_TOKEN,
    env?.DISCORD_BOT_TOKEN,
    env?.IDENTITY_SESSION_SECRET,
    env?.INTERNAL_PROMPT_BYPASS_SECRET,
    env?.LOGO_DEV_TOKEN,
    env?.RC_API_KEY,
    env?.REVENUECAT_SECRET_KEY,
    env?.REVENUECAT_WEBHOOK_AUTH_TOKEN,
    env?.VITE_LOGO_DEV_TOKEN,
  ]
    .every((token) => {
      const normalized = String(token || "").trim();
      return !normalized || areCatalogControlTokensSeparated(authorityToken, normalized);
    });
}

async function enforceAuthorityRateLimit(env, nowMs = Date.now()) {
  if (!env?.RATE_LIMITER) return { allowed: false, unavailable: true };
  const windowMs = 5 * 60_000;
  const window = Math.floor(nowMs / windowMs);
  const limit = 5;
  const id = env.RATE_LIMITER.idFromName("catalog-a6-authority");
  const stub = env.RATE_LIMITER.get(id);
  const response = await stub.fetch(
    `http://internal/?periodKey=a6-authority:${window}&reserve=true&limit=${limit}`,
  );
  if (!response.ok) return { allowed: false, unavailable: true };
  const result = await response.json();
  if (typeof result?.allowed !== "boolean") return { allowed: false, unavailable: true };
  return { allowed: result.allowed, unavailable: false };
}

export async function handleCatalogControlA6AuthorityRoute({ request, url, env, workerLog }) {
  if (url.pathname !== A6_AUTHORITY_PATH) return null;

  const authorityToken = String(env?.CATALOG_A6_AUTHORITY_TOKEN || "").trim();
  if (authorityToken.length < 43 || authorityToken.length > 512) {
    return jsonResponse({ error: "a6_authority_auth_not_configured" }, 503);
  }
  if (!isAuthorized(request, authorityToken)) {
    return jsonResponse({ error: "unauthorized" }, 401);
  }
  if (request.method !== "POST") {
    return jsonResponse({ error: "method_not_allowed" }, 405);
  }
  if (!areAuthorityTokensSeparated(env, authorityToken)) {
    return jsonResponse({ error: "a6_authority_tokens_not_separated" }, 503);
  }
  try {
    const rateLimit = await enforceAuthorityRateLimit(env);
    if (rateLimit.unavailable) {
      return jsonResponse({ error: "a6_authority_rate_limit_unavailable" }, 503);
    }
    if (!rateLimit.allowed) {
      return jsonResponse({ error: "a6_authority_rate_limited" }, 429);
    }
  } catch (error) {
    workerLog?.(env, "error", "catalog-control", "A6 authority rate limit failed.", { error });
    return jsonResponse({ error: "a6_authority_rate_limit_unavailable" }, 503);
  }

  let policy;
  try {
    policy = loadPolicy(env);
  } catch (error) {
    workerLog?.(env, "error", "catalog-control", "A6 issuance policy is unavailable.", { error });
    return jsonResponse({ error: "a6_authority_policy_not_configured" }, 503);
  }
  if (!hasCurrentReleaseBinding(env, policy)) {
    return jsonResponse({ error: "a6_authority_release_not_current" }, 503);
  }
  if (!env?.DB) {
    return jsonResponse({ error: "a6_authority_release_not_current" }, 503);
  }
  try {
    const [status, readiness] = await Promise.all([
      loadMonitorStatus(env.DB),
      getCatalogControlReadiness(env, { bypassCache: true }),
    ]);
    const evaluation = evaluateControlStatus(
      status,
      new Date(),
      parseBoundedHours(env.CATALOG_CONTROL_STALE_HOURS, 27),
      expectedCatalogControlBindingFromEnv(env),
    );
    if (!readiness.ready || !evaluation.catalogReady || !evaluation.releaseBindingCurrent) {
      return jsonResponse({ error: "a6_authority_release_not_current" }, 503);
    }
  } catch (error) {
    workerLog?.(env, "error", "catalog-control", "A6 release readiness check failed.", { error });
    return jsonResponse({ error: "a6_authority_release_not_current" }, 503);
  }
  if (!await validateConfiguredCatalogSigningKeyPair(env)) {
    return jsonResponse({ error: "a6_authority_signer_not_ready" }, 503);
  }

  const body = await readRequestPayload(request, {
    tooLargeError: "a6_authority_request_too_large",
    invalidJsonError: "a6_authority_request_invalid_json",
  });
  if (!body.ok) return jsonResponse({ error: body.error }, body.status);
  try {
    const authority = await validateUnsignedA6Authority(body.value, policy);
    const signed = await signCatalogEnvelope(authority, {
      keyId: ACTIVE_CATALOG_SIGNING_KEY_ID,
      privateKeyPkcs8: String(env.CATALOG_SIGNING_P256_PRIVATE_KEY_PKCS8_B64URL || "").trim(),
    });
    return jsonResponse({ authority: signed }, 201);
  } catch (error) {
    if (String(error?.message || "").startsWith("a6_authority_")) {
      return jsonResponse({ error: "a6_authority_request_invalid" }, 400);
    }
    workerLog?.(env, "error", "catalog-control", "A6 authority issuance failed.", { error });
    return jsonResponse({ error: "a6_authority_issuance_unavailable" }, 503);
  }
}

export const catalogControlA6AuthorityInternals = Object.freeze({
  areAuthorityTokensSeparated,
  enforceAuthorityRateLimit,
  hasCurrentReleaseBinding,
  loadPolicy,
});
