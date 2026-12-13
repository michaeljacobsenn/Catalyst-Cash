import {
  A6_AUTHORITY_PATH,
  validateA6IssuancePolicy,
  validateUnsignedA6Authority,
} from "../../../shared/a6BoundedPilotAuthority.js";
import {
  ACTIVE_CATALOG_SIGNING_KEY_ID,
} from "../../../shared/catalogSigningKeys.js";
import { a6UnsignedAuthorityHash, verifySignedA6Authority } from "../../../shared/a6AuthorityRevocation.js";
import { signCatalogEnvelope } from "../../../shared/catalogEnvelopeSignature.js";
import { c341A6Signer, c341A6Trust, c341IsolatedCaptureReady, c341IsolatedWorkerContext,
  validateC341A6Signer } from "./catalogControlC341PilotContext.js";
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
import { A6_SCOPED_CAPTURE_RELEASE_BINDING, a6ScopedCaptureReleasePin,
  scopedCaptureLivenessAllowed } from "../../../shared/a6ScopedCaptureLiveness.js";
import { scopedCaptureLivenessReady } from "./catalogControlCaptureLiveness.js";

import { c341CheckEffect, c341FirstDailyGenesisGuard, c341GenesisAssignmentMatchesPolicy, c341WorkerPurpose, c341WriteGuard,
  readC341AuthorityState } from "./catalogControlK1PilotPurpose.js";
import { isC341FinitePilotWindow } from "../../../shared/a6FreshnessCapacity.js";
import { catalogControlScopedOccurrenceInternals } from "./catalogControlScopedOccurrence.js";

function loadPolicy(env) {
  const encoded = String(env?.CATALOG_A6_ISSUANCE_POLICY_JSON || "").trim();
  if (!encoded || new TextEncoder().encode(encoded).length > 64 * 1024) {
    throw new TypeError("a6_authority_policy_not_configured");
  }
  return validateA6IssuancePolicy(JSON.parse(encoded));
}

// For the approved two-card scope only, verified scoped capture liveness may stand in for the
// heartbeat-derived terms (captureReady, releaseBindingCurrent). Every other check — configuration
// readiness, the capture release binding, the signer, the role and standing authorizations — is
// unchanged, and full-controller readiness is never consulted or altered by it.
export async function captureLivenessAlternative(env, policy, now = new Date()) {
  if (!scopedCaptureLivenessAllowed(policy)) return false;
  return (await scopedCaptureLivenessReady(env, policy, now)).ready === true;
}

function hasFullCaptureReleaseBinding(env, policy) {
  return String(env?.CATALOG_CONTROL_APP_SNAPSHOT_COMMIT || "").trim() === policy.appSnapshotCommit
    && String(env?.CATALOG_CONTROL_RELEASE_BINDING_RECEIPT_CANONICAL_HASH || "").trim()
      === policy.releaseBindingReceiptCanonicalHash
    && String(env?.CATALOG_SIGNING_KEY_ID || "").trim() === ACTIVE_CATALOG_SIGNING_KEY_ID;
}

function usesScopedCaptureReleaseBinding(env) {
  return Object.hasOwn(env, A6_SCOPED_CAPTURE_RELEASE_BINDING);
}

function hasCaptureReleaseBinding(env, policy) {
  if (!usesScopedCaptureReleaseBinding(env)) return hasFullCaptureReleaseBinding(env, policy);
  const expected = a6ScopedCaptureReleasePin(policy);
  return expected !== null && env[A6_SCOPED_CAPTURE_RELEASE_BINDING] === expected
    && (c341IsolatedWorkerContext(env)
      ? c341A6Signer(env).privateKeyPkcs8.length > 0
      : String(env.CATALOG_SIGNING_KEY_ID || "").trim() === ACTIVE_CATALOG_SIGNING_KEY_ID);
}

function hasCurrentReleaseBinding(env, policy) {
  return hasFullCaptureReleaseBinding(env, policy)
    && String(env?.CATALOG_CONTROL_ADAPTER_CURRENT || "").trim() === "true"
    && String(env?.CATALOG_CONTROL_ADAPTER_STATUS || "").trim() === "FULL_PASS";
}

export function areAuthorityTokensSeparated(env, authorityToken, ownBinding = "CATALOG_A6_AUTHORITY_TOKEN") {
  return Object.entries({
    ADMIN_TOKEN: env?.ADMIN_TOKEN,
    CATALYST_TESTING_BYPASS_SECRET: env?.CATALYST_TESTING_BYPASS_SECRET,
    CATALOG_ADMIN_TOKEN: env?.CATALOG_ADMIN_TOKEN,
    CATALOG_A6_AUTHORITY_CONTROL_TOKEN: env?.CATALOG_A6_AUTHORITY_CONTROL_TOKEN,
    CATALOG_A6_AUTHORITY_TOKEN: env?.CATALOG_A6_AUTHORITY_TOKEN,
    CATALOG_CONTROL_CAPTURE_LIVENESS_TOKEN: env?.CATALOG_CONTROL_CAPTURE_LIVENESS_TOKEN,
    CATALOG_CONTROL_HEARTBEAT_TOKEN: env?.CATALOG_CONTROL_HEARTBEAT_TOKEN,
    CATALOG_CONTROL_STATUS_TOKEN: env?.CATALOG_CONTROL_STATUS_TOKEN,
    DISCORD_BOT_TOKEN: env?.DISCORD_BOT_TOKEN,
    IDENTITY_SESSION_SECRET: env?.IDENTITY_SESSION_SECRET,
    INTERNAL_PROMPT_BYPASS_SECRET: env?.INTERNAL_PROMPT_BYPASS_SECRET,
    LOGO_DEV_TOKEN: env?.LOGO_DEV_TOKEN,
    RC_API_KEY: env?.RC_API_KEY,
    REVENUECAT_SECRET_KEY: env?.REVENUECAT_SECRET_KEY,
    REVENUECAT_WEBHOOK_AUTH_TOKEN: env?.REVENUECAT_WEBHOOK_AUTH_TOKEN,
    VITE_LOGO_DEV_TOKEN: env?.VITE_LOGO_DEV_TOKEN,
  })
    .filter(([name]) => name !== ownBinding)
    .map(([, token]) => token)
    .every((token) => {
      const normalized = String(token || "").trim();
      return !normalized || areCatalogControlTokensSeparated(authorityToken, normalized);
    });
}

function prepareAuthorityInsert(db, authority, unsignedHash, guard) {
  const supersedes = authority.supersedes;
  return db.prepare(
    "INSERT OR IGNORE INTO a6_authority_issuances (" +
      "lifecycle_id, authority_epoch, authority_id, supersedes_authority_id, " +
      "supersedes_unsigned_authority_hash, unsigned_authority_hash, signed_authority_json" +
    ") SELECT ?, ?, ?, ?, ?, ?, ? WHERE (" +
      "(? = 1 AND NOT EXISTS (SELECT 1 FROM a6_authority_issuances WHERE lifecycle_id = ?)) OR " +
      "(? > 1 AND EXISTS (SELECT 1 FROM a6_authority_issuances WHERE lifecycle_id = ? AND authority_epoch = ? " +
        "AND authority_id = ? AND unsigned_authority_hash = ?) " +
      "AND EXISTS (SELECT 1 FROM a6_authority_controls WHERE lifecycle_id = ? AND action = 'SUPERSEDE' " +
        "AND authority_id = ? AND authority_epoch = ? AND unsigned_authority_hash = ? " +
        "AND successor_authority_id = ? AND successor_authority_epoch = ? AND successor_unsigned_authority_hash = ?)))"
      + (guard ? " AND (" + guard.predicate + ")" : "")
  ).bind(
    authority.lifecycleId,
    authority.authorityEpoch,
    authority.authorityId,
    supersedes?.authorityId || null,
    supersedes?.unsignedAuthorityHash || null,
    unsignedHash,
    JSON.stringify(authority),
    authority.authorityEpoch,
    authority.lifecycleId,
    authority.authorityEpoch,
    authority.lifecycleId,
    authority.authorityEpoch - 1,
    supersedes?.authorityId || null,
    supersedes?.unsignedAuthorityHash || null,
    authority.lifecycleId,
    supersedes?.authorityId || null,
    supersedes?.authorityEpoch || null,
    supersedes?.unsignedAuthorityHash || null,
    authority.authorityId,
    authority.authorityEpoch,
    unsignedHash,
    ...(guard?.args ?? []),
  );
}

async function persistAuthority(db, authority, unsignedHash, guard) {
  const result = await prepareAuthorityInsert(db, authority, unsignedHash, guard).run();
  if (Number(result?.meta?.changes || 0) === 1) return authority;
  const existing = await db.prepare(
    "SELECT unsigned_authority_hash, signed_authority_json FROM a6_authority_issuances " +
      "WHERE lifecycle_id = ? AND authority_epoch = ?"
  ).bind(authority.lifecycleId, authority.authorityEpoch).first();
  if (existing?.unsigned_authority_hash !== unsignedHash) {
    const error = new Error("a6_authority_lifecycle_conflict");
    error.code = "A6_AUTHORITY_CONFLICT";
    throw error;
  }
  return JSON.parse(existing.signed_authority_json);
}

async function findStoredAuthority(db, authority, unsignedHash) {
  const existing = await db.prepare(
    "SELECT unsigned_authority_hash, signed_authority_json FROM a6_authority_issuances " +
      "WHERE lifecycle_id = ? AND authority_epoch = ?"
  ).bind(authority.lifecycleId, authority.authorityEpoch).first();
  if (!existing) return null;
  if (existing.unsigned_authority_hash !== unsignedHash) {
    const error = new Error("a6_authority_lifecycle_conflict");
    error.code = "A6_AUTHORITY_CONFLICT";
    throw error;
  }
  return JSON.parse(existing.signed_authority_json);
}

export async function enforceAuthorityRateLimit(env, nowMs = Date.now(), bucket = "catalog-a6-authority") {
  if (!env?.RATE_LIMITER) return { allowed: false, unavailable: true };
  const windowMs = 5 * 60_000;
  const window = Math.floor(nowMs / windowMs);
  const limit = 5;
  const id = env.RATE_LIMITER.idFromName(bucket);
  const stub = env.RATE_LIMITER.get(id);
  const response = await stub.fetch(
    `http://internal/?periodKey=${bucket}:${window}&reserve=true&limit=${limit}`,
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
  if (!env?.DB) {
    return jsonResponse({ error: "a6_authority_release_not_current" }, 503);
  }
  const body = await readRequestPayload(request, {
    tooLargeError: "a6_authority_request_too_large",
    invalidJsonError: "a6_authority_request_invalid_json",
  });
  if (!body.ok) return jsonResponse({ error: body.error }, body.status);
  const purpose = c341WorkerPurpose(env);
  const finiteGenesis = isC341FinitePilotWindow(policy.allocation?.acquisitionWindow);
  if (purpose === false || (finiteGenesis && !purpose))
    return jsonResponse({ error: "c341_authority_issuance_held" }, 409);
  let standing = null;
  let authority;
  let unsignedHash;
  try {
    if (finiteGenesis) {
      standing = catalogControlScopedOccurrenceInternals.configured(env)?.config;
      if (!hasCaptureReleaseBinding(env, policy) || !await c341GenesisAssignmentMatchesPolicy(standing, purpose, policy))
        return jsonResponse({ error: "c341_authority_issuance_held" }, 409);
    }
    const restoreTime = new Date(Math.max(
      Date.parse(body.value?.validFrom),
      Date.parse(body.value?.validUntil) - 1,
    ));
    authority = await validateUnsignedA6Authority(body.value, policy, { now: restoreTime });
    if (authority.authorityEpoch !== 1) {
      return jsonResponse({ error: "a6_authority_successor_requires_atomic_control" }, 409);
    }
    unsignedHash = await a6UnsignedAuthorityHash(authority);
    const stored = await findStoredAuthority(env.DB, authority, unsignedHash);
    if (stored) {
      if (finiteGenesis) {
        await verifySignedA6Authority(stored, policy, { ...c341A6Trust(env), restoreOnly: true });
        const readback = await readC341AuthorityState(env, purpose, standing);
        if (!readback || readback.historical.get(1)?.authorityHash !== unsignedHash
          || await a6UnsignedAuthorityHash(stored) !== unsignedHash)
          return jsonResponse({ error: "c341_authority_readback_held" }, 409);
      }
      return jsonResponse({ authority: stored }, 201);
    }
  } catch (error) {
    if (error?.code === "A6_AUTHORITY_CONFLICT") {
      return jsonResponse({ error: "a6_authority_lifecycle_conflict" }, 409);
    }
    if (String(error?.message || "").startsWith("a6_authority_")) {
      return jsonResponse({ error: "a6_authority_request_invalid" }, 400);
    }
    workerLog?.(env, "error", "catalog-control", "A6 authority lookup failed.", { error });
    return jsonResponse({ error: "a6_authority_issuance_unavailable" }, 503);
  }
  if (!hasCaptureReleaseBinding(env, policy)) {
    return jsonResponse({ error: "a6_authority_release_not_current" }, 503);
  }
  let windowZeroLiveness = null;
  try {
    const isolated = c341IsolatedWorkerContext(env);
    const [status, readiness, exactLiveness] = await Promise.all([
      isolated ? null : loadMonitorStatus(env.DB),
      isolated ? { ready: c341IsolatedCaptureReady(env) } : getCatalogControlReadiness(env, { bypassCache: true, capture: true }),
      finiteGenesis ? scopedCaptureLivenessReady(env, policy, new Date(), { exactRow: true }) : null,
    ]);
    windowZeroLiveness = exactLiveness;
    const evaluation = isolated ? null : evaluateControlStatus(
      status,
      new Date(),
      parseBoundedHours(env.CATALOG_CONTROL_STALE_HOURS, 27),
      expectedCatalogControlBindingFromEnv(env),
    );
    if (!readiness.ready || !(finiteGenesis ? windowZeroLiveness?.ready
      : (!usesScopedCaptureReleaseBinding(env) && evaluation?.captureReady) || await captureLivenessAlternative(env, policy))) {
      return jsonResponse({ error: "a6_authority_release_not_current" }, 503);
    }
  } catch (error) {
    workerLog?.(env, "error", "catalog-control", "A6 release readiness check failed.", { error });
    return jsonResponse({ error: "a6_authority_release_not_current" }, 503);
  }
  const subject = { lifecycleId: authority.lifecycleId, authorityId: authority.authorityId, epoch: authority.authorityEpoch };
  const currentGuard = () => finiteGenesis ? c341FirstDailyGenesisGuard(purpose, policy, authority, windowZeroLiveness)
    : c341WriteGuard(purpose, "bootstrap", subject);
  try {
    if (!await c341CheckEffect(env.DB, currentGuard())) {
      return jsonResponse({ error: "c341_authority_issuance_held" }, 409);
    }
    if (!await validateC341A6Signer(env)) {
      return jsonResponse({ error: "a6_authority_signer_not_ready" }, 503);
    }
    await validateUnsignedA6Authority(authority, policy);
    const guard = currentGuard();
    if (!await c341CheckEffect(env.DB, guard)) return jsonResponse({ error: "c341_authority_issuance_held" }, 409);
    const signed = await signCatalogEnvelope(authority, c341A6Signer(env));
    const persisted = await persistAuthority(env.DB, signed, unsignedHash, guard);
    if (finiteGenesis) {
      await verifySignedA6Authority(persisted, policy, { ...c341A6Trust(env), restoreOnly: true });
      if (await a6UnsignedAuthorityHash(persisted) !== unsignedHash)
        return jsonResponse({ error: "c341_authority_readback_held" }, 409);
    }
    return jsonResponse({ authority: persisted }, 201);
  } catch (error) {
    if (error?.code === "A6_AUTHORITY_CONFLICT") {
      return jsonResponse({ error: "a6_authority_lifecycle_conflict" }, 409);
    }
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
   captureLivenessAlternative,
   hasCaptureReleaseBinding,
   usesScopedCaptureReleaseBinding,
   hasCurrentReleaseBinding,
  loadPolicy,
  findStoredAuthority,
  prepareAuthorityInsert,
  persistAuthority,
});
