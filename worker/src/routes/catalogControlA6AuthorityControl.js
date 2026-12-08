import {
  A6_AUTHORITY_CONTROL_PATH,
  a6AuthorityControlHash,
  a6UnsignedAuthorityHash,
  validateUnsignedA6AuthorityControl,
} from "../../../shared/a6AuthorityRevocation.js";
import { validateUnsignedA6Authority } from "../../../shared/a6BoundedPilotAuthority.js";
import { ACTIVE_CATALOG_SIGNING_KEY_ID } from "../../../shared/catalogSigningKeys.js";
import { signCatalogEnvelope } from "../../../shared/catalogEnvelopeSignature.js";
import { validateConfiguredCatalogSigningKeyPair } from "../lib/catalogSigningReadiness.js";
import { loadMonitorStatus } from "./catalogControlAlerts.js";
import { evaluateControlStatus, getCatalogControlReadiness } from "./catalogControlReadiness.js";
import { catalogControlA6AuthorityInternals } from "./catalogControlA6Authority.js";
import {
  expectedCatalogControlBindingFromEnv,
  isAuthorized,
  jsonResponse,
  parseBoundedHours,
  readRequestPayload,
} from "./catalogControlSchema.js";

import { c341CheckEffect, c341WorkerPurpose, c341WriteGuard } from "./catalogControlK1PilotPurpose.js";

const CONTROL_MAX_AGE_MS = 5 * 60_000;

function prepareControlInsert(db, control, unsignedHash, signedSuccessorJson, maxRenewals, guard) {
  return db.prepare(
    "INSERT OR IGNORE INTO a6_authority_controls (" +
      "lifecycle_id, sequence, control_id, action, authority_id, authority_epoch, unsigned_authority_hash, " +
      "successor_authority_id, successor_authority_epoch, successor_unsigned_authority_hash, " +
      "previous_control_hash, unsigned_control_hash, signed_control_json, signed_successor_authority_json" +
    ") SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE (" +
      "(? = 1 AND ? = 1 AND EXISTS (SELECT 1 FROM a6_authority_issuances WHERE lifecycle_id = ? " +
        "AND authority_epoch = 1 AND authority_id = ? AND unsigned_authority_hash = ?) " +
        "AND NOT EXISTS (SELECT 1 FROM a6_authority_controls WHERE lifecycle_id = ?)) OR " +
      "(? > 1 AND EXISTS (SELECT 1 FROM a6_authority_controls WHERE lifecycle_id = ? AND sequence = ? " +
        "AND unsigned_control_hash = ? AND action = 'SUPERSEDE' AND successor_authority_id = ? " +
         "AND successor_authority_epoch = ? AND successor_unsigned_authority_hash = ?))) " +
       "AND (? IS NULL OR ? = 1 OR EXISTS (SELECT 1 FROM a6_authority_controls WHERE lifecycle_id = ? AND sequence = ? AND json_extract(signed_control_json, '$.policyHash') = ?)) " +
       "AND (? IS NULL OR (SELECT COUNT(*) FROM a6_authority_controls WHERE lifecycle_id = ? AND action = 'SUPERSEDE') < ?)"
       + (guard ? " AND (" + guard.predicate + ")" : "")
  ).bind(
    control.lifecycleId,
    control.sequence,
    control.controlId,
    control.action,
    control.authorityId,
    control.authorityEpoch,
    control.unsignedAuthorityHash,
    control.successor?.authorityId || null,
    control.successor?.authorityEpoch || null,
    control.successor?.unsignedAuthorityHash || null,
    control.previousControlHash,
    unsignedHash,
    JSON.stringify(control),
    signedSuccessorJson,
    control.sequence,
    control.authorityEpoch,
    control.lifecycleId,
    control.authorityId,
    control.unsignedAuthorityHash,
    control.lifecycleId,
    control.sequence,
    control.lifecycleId,
    control.sequence - 1,
    control.previousControlHash,
    control.authorityId,
    control.authorityEpoch,
    control.unsignedAuthorityHash,
    maxRenewals,
    control.sequence,
    control.lifecycleId,
    control.sequence - 1,
    control.policyHash,
    maxRenewals,
    control.lifecycleId,
    maxRenewals,
    ...(guard?.args ?? []),
  );
}

async function loadStoredControl(db, control, unsignedHash) {
  const existing = await db.prepare(
    "SELECT unsigned_control_hash, signed_control_json, signed_successor_authority_json FROM a6_authority_controls " +
      "WHERE lifecycle_id = ? AND sequence = ?"
  ).bind(control.lifecycleId, control.sequence).first();
  if (existing?.unsigned_control_hash !== unsignedHash) {
    const error = new Error("a6_authority_control_sequence_conflict");
    error.code = "A6_CONTROL_CONFLICT";
    throw error;
  }
  return { control: JSON.parse(existing.signed_control_json),
    successorAuthority: existing.signed_successor_authority_json
      ? JSON.parse(existing.signed_successor_authority_json)
      : null };
}

async function findStoredControl(db, control, unsignedHash) {
  const existing = await db.prepare(
    "SELECT unsigned_control_hash, signed_control_json, signed_successor_authority_json FROM a6_authority_controls " +
      "WHERE lifecycle_id = ? AND sequence = ?"
  ).bind(control.lifecycleId, control.sequence).first();
  if (!existing) return null;
  if (existing.unsigned_control_hash !== unsignedHash) {
    const error = new Error("a6_authority_control_sequence_conflict");
    error.code = "A6_CONTROL_CONFLICT";
    throw error;
  }
  return { control: JSON.parse(existing.signed_control_json),
    successorAuthority: existing.signed_successor_authority_json
      ? JSON.parse(existing.signed_successor_authority_json)
      : null };
}

async function persistControl(db, control, unsignedHash, successor, successorHash, maxRenewals, guard) {
  if (successor && await a6UnsignedAuthorityHash(successor) !== successorHash) {
    throw new Error("a6_authority_control_successor_hash_mismatch");
  }
  const result = await prepareControlInsert(db, control, unsignedHash,
    successor ? JSON.stringify(successor) : null, maxRenewals, guard).run();
  if (Number(result?.meta?.changes || 0) === 1) return { control, successorAuthority: successor };
  if (maxRenewals === null) return loadStoredControl(db, control, unsignedHash);
  const stored = await findStoredControl(db, control, unsignedHash);
  if (stored) return stored;
  throw new Error("a6_authority_control_renewal_exhausted");
}

export async function handleCatalogControlA6AuthorityControlRoute({ request, url, env, workerLog }) {
  if (url.pathname !== A6_AUTHORITY_CONTROL_PATH) return null;
  const token = String(env?.CATALOG_A6_AUTHORITY_CONTROL_TOKEN || "").trim();
  if (token.length < 43 || token.length > 512) {
    return jsonResponse({ error: "a6_authority_control_auth_not_configured" }, 503);
  }
  if (!isAuthorized(request, token)) return jsonResponse({ error: "unauthorized" }, 401);
  if (request.method !== "POST") return jsonResponse({ error: "method_not_allowed" }, 405);
  if (!catalogControlA6AuthorityInternals.areAuthorityTokensSeparated(
    env, token, "CATALOG_A6_AUTHORITY_CONTROL_TOKEN",
  )) return jsonResponse({ error: "a6_authority_control_tokens_not_separated" }, 503);
  try {
    const rateLimit = await catalogControlA6AuthorityInternals.enforceAuthorityRateLimit(
      env,
      Date.now(),
      "catalog-a6-authority-control",
    );
    if (rateLimit.unavailable) return jsonResponse({ error: "a6_authority_control_rate_limit_unavailable" }, 503);
    if (!rateLimit.allowed) return jsonResponse({ error: "a6_authority_control_rate_limited" }, 429);
  } catch (error) {
    workerLog?.(env, "error", "catalog-control", "A6 authority control rate limit failed.", { error });
    return jsonResponse({ error: "a6_authority_control_rate_limit_unavailable" }, 503);
  }
  let policy;
  try { policy = catalogControlA6AuthorityInternals.loadPolicy(env); }
  catch (error) {
    workerLog?.(env, "error", "catalog-control", "A6 issuance policy is unavailable.", { error });
    return jsonResponse({ error: "a6_authority_policy_not_configured" }, 503);
  }
  if (!env?.DB) return jsonResponse({ error: "a6_authority_control_db_unavailable" }, 503);
  const body = await readRequestPayload(request, {
    tooLargeError: "a6_authority_control_request_too_large",
    invalidJsonError: "a6_authority_control_request_invalid_json",
  });
  if (!body.ok) return jsonResponse({ error: body.error }, body.status);
  let control;
  let successor;
  let unsignedHash;
  try {
    if (!body.value || typeof body.value !== "object" || Array.isArray(body.value)
      || Object.keys(body.value).sort().join("\n") !== "control\nsuccessorAuthority") {
      return jsonResponse({ error: "a6_authority_control_request_invalid" }, 400);
    }
    control = await validateUnsignedA6AuthorityControl(body.value.control, policy);
    successor = body.value.successorAuthority;
    if (control.action === "SUPERSEDE") {
      const restoreTime = new Date(Math.max(
        Date.parse(successor?.validFrom),
        Date.parse(successor?.validUntil) - 1,
      ));
      await validateUnsignedA6Authority(successor, policy, { now: restoreTime });
      if (successor.authorityId !== control.successor.authorityId
        || successor.authorityEpoch !== control.successor.authorityEpoch
        || await a6UnsignedAuthorityHash(successor) !== control.successor.unsignedAuthorityHash
        || successor.supersedes?.authorityId !== control.authorityId
        || successor.supersedes?.authorityEpoch !== control.authorityEpoch
        || successor.supersedes?.unsignedAuthorityHash !== control.unsignedAuthorityHash) {
        return jsonResponse({ error: "a6_authority_control_request_invalid" }, 400);
      }
    } else if (successor !== null) return jsonResponse({ error: "a6_authority_control_request_invalid" }, 400);
    unsignedHash = await a6AuthorityControlHash(control);
    const stored = await findStoredControl(env.DB, control, unsignedHash);
    if (stored) {
      if (control.action === "REVOKE") return jsonResponse({ control: stored.control }, 201);
      if (!stored.successorAuthority
        || await a6UnsignedAuthorityHash(stored.successorAuthority) !== await a6UnsignedAuthorityHash(successor)) {
        throw new Error("a6_authority_control_atomic_commit_inconsistent");
      }
      return jsonResponse(stored, 201);
    }
  } catch (error) {
    if (error?.code === "A6_CONTROL_CONFLICT") {
      return jsonResponse({ error: "a6_authority_control_sequence_conflict" }, 409);
    }
    if (/^a6_authority_(?:control_)?/.test(String(error?.message || ""))) {
      return jsonResponse({ error: "a6_authority_control_request_invalid" }, 400);
    }
    workerLog?.(env, "error", "catalog-control", "A6 authority control lookup failed.", { error });
    return jsonResponse({ error: "a6_authority_control_issuance_unavailable" }, 503);
  }
  if (Date.now() - Date.parse(control.issuedAt) > CONTROL_MAX_AGE_MS) {
    return jsonResponse({ error: "a6_authority_control_request_stale" }, 400);
  }
  if (control.action === "SUPERSEDE") try {
    await validateUnsignedA6Authority(successor, policy);
  } catch {
    return jsonResponse({ error: "a6_authority_control_request_invalid" }, 400);
  }
  if (control.action === "SUPERSEDE" && !catalogControlA6AuthorityInternals.hasCaptureReleaseBinding(env, policy)) {
    return jsonResponse({ error: "a6_authority_release_not_current" }, 503);
  }
  if (control.action === "SUPERSEDE") try {
    const [status, readiness] = await Promise.all([
      loadMonitorStatus(env.DB),
      getCatalogControlReadiness(env, { bypassCache: true, capture: true }),
    ]);
    const evaluation = evaluateControlStatus(status, new Date(),
      parseBoundedHours(env.CATALOG_CONTROL_STALE_HOURS, 27), expectedCatalogControlBindingFromEnv(env));
    if (!readiness.ready || !((!catalogControlA6AuthorityInternals.usesScopedCaptureReleaseBinding(env)
      && evaluation.captureReady && evaluation.releaseBindingCurrent)
      || (await catalogControlA6AuthorityInternals.captureLivenessAlternative(env, policy)))) {
      return jsonResponse({ error: "a6_authority_release_not_current" }, 503);
    }
  } catch (error) {
    workerLog?.(env, "error", "catalog-control", "A6 release readiness check failed.", { error });
    return jsonResponse({ error: "a6_authority_release_not_current" }, 503);
  }
  const purpose = c341WorkerPurpose(env);
  const subject = { lifecycleId: control.lifecycleId, authorityId: control.authorityId, epoch: control.authorityEpoch };
  const currentGuard = () => c341WriteGuard(purpose, control.action === "REVOKE" ? "revoke" : "supersede", subject);
  try {
    if (!await c341CheckEffect(env.DB, currentGuard())) {
      return jsonResponse({ error: "c341_authority_control_held" }, 409);
    }
    if (!await validateConfiguredCatalogSigningKeyPair(env)) {
      return jsonResponse({ error: "a6_authority_signer_not_ready" }, 503);
    }
    const guard = currentGuard();
    if (!await c341CheckEffect(env.DB, guard)) return jsonResponse({ error: "c341_authority_control_held" }, 409);
    const signed = await signCatalogEnvelope(control, {
      keyId: ACTIVE_CATALOG_SIGNING_KEY_ID,
      privateKeyPkcs8: String(env.CATALOG_SIGNING_P256_PRIVATE_KEY_PKCS8_B64URL || "").trim(),
    });
    if (successor && !await c341CheckEffect(env.DB, currentGuard())) return jsonResponse({ error: "c341_authority_control_held" }, 409);
    const signedSuccessor = successor
      ? await signCatalogEnvelope(successor, {
        keyId: ACTIVE_CATALOG_SIGNING_KEY_ID,
        privateKeyPkcs8: String(env.CATALOG_SIGNING_P256_PRIVATE_KEY_PKCS8_B64URL || "").trim(),
      })
      : null;
    const persisted = await persistControl(
      env.DB,
      signed,
      unsignedHash,
      signedSuccessor,
      signedSuccessor ? await a6UnsignedAuthorityHash(signedSuccessor) : null,
      control.action === "SUPERSEDE" && policy.schemaVersion === 2 ? policy.standingPolicy.maxRenewals : null,
      guard,
    );
    return jsonResponse({ control: persisted.control,
      ...(persisted.successorAuthority ? { successorAuthority: persisted.successorAuthority } : {}) }, 201);
  } catch (error) {
    if (error?.code === "A6_CONTROL_CONFLICT") {
      return jsonResponse({ error: "a6_authority_control_sequence_conflict" }, 409);
    }
    if (/^a6_authority_(?:control_)?/.test(String(error?.message || ""))) {
      return jsonResponse({ error: "a6_authority_control_request_invalid" }, 400);
    }
    workerLog?.(env, "error", "catalog-control", "A6 authority control issuance failed.", { error });
    return jsonResponse({ error: "a6_authority_control_issuance_unavailable" }, 503);
  }
}

export const catalogControlA6AuthorityControlInternals = Object.freeze({ persistControl });
