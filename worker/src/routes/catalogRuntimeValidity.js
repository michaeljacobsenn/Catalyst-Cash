import {
  signCatalogEnvelope,
  verifyCatalogEnvelopeSignature,
} from "../../../shared/catalogEnvelopeSignature.js";
import {
  validateRecordCurrentnessEnvelopeBinding,
} from "../../../shared/recordCurrentness.js";
import {
  ACTIVE_CATALOG_SIGNING_KEY_ID,
  PINNED_CATALOG_PUBLIC_KEYS,
} from "../../../shared/catalogSigningKeys.js";
import { C341_PUBLIC_HOLD, c341PublicCatalogHeld } from "./catalogControlK1PilotPurpose.js";

export async function inspectStoredPublicCatalog(
  stored,
  env,
  now,
  pinnedKeys = PINNED_CATALOG_PUBLIC_KEYS,
) {
  if (!stored) {
    return { valid: false, reason: "catalog_snapshot_missing" };
  }
  const signature = await verifyCatalogEnvelopeSignature(stored, {
    pinnedKeys,
  });
  if (!signature.valid) return signature;
  // Re-validate in the mode the candidate signs with (catalogPublicSigning.js),
  // so an expired binding is never served on the strength of a valid signature.
  const currentnessErrors = await validateRecordCurrentnessEnvelopeBinding(stored, {
    now,
    compilerOnly: true,
  });
  if (currentnessErrors.length > 0) {
    return {
      valid: false,
      reason: "catalog_record_currentness_invalid",
      errors: currentnessErrors,
    };
  }
  const expectedSourceCanonicalHash = String(
    env?.CATALOG_PUBLIC_SOURCE_CANONICAL_HASH || "",
  ).trim().toLowerCase();
  if (
    !/^[a-f0-9]{64}$/.test(expectedSourceCanonicalHash)
    || stored.serverCatalog?.sourceCanonicalHash !== expectedSourceCanonicalHash
  ) {
    return { valid: false, reason: "catalog_source_hash_mismatch" };
  }
  const expectedAppSnapshotCommit = String(
    env?.CATALOG_CONTROL_APP_SNAPSHOT_COMMIT || "",
  ).trim().toLowerCase();
  if (
    !/^[a-f0-9]{40}$/.test(expectedAppSnapshotCommit)
    || stored.RECORD_CURRENTNESS?.appSnapshotCommit !== expectedAppSnapshotCommit
  ) {
    return { valid: false, reason: "catalog_app_snapshot_commit_mismatch" };
  }
  return {
    valid: true,
    reason: null,
    sourceCanonicalHash: expectedSourceCanonicalHash,
    appSnapshotCommit: expectedAppSnapshotCommit,
  };
}

const CATALOG_SIGNING_KEY_PIN_PROBE = Object.freeze({
  schemaVersion: 1,
  type: "catalog-signing-key-pin-proof",
});

export async function proveCatalogSigningKeyPin(
  env = {},
  pinnedKeys = PINNED_CATALOG_PUBLIC_KEYS,
  options = {},
) {
  const keyId = String(env.CATALOG_SIGNING_KEY_ID || "").trim();
  const privateKeyPkcs8 = String(
    env.CATALOG_SIGNING_P256_PRIVATE_KEY_PKCS8_B64URL || "",
  ).trim();
  if (keyId !== ACTIVE_CATALOG_SIGNING_KEY_ID || !privateKeyPkcs8) {
    return { valid: false, reason: "catalog_signing_key_unavailable" };
  }
  try {
    const signed = await signCatalogEnvelope(CATALOG_SIGNING_KEY_PIN_PROBE, {
      keyId,
      privateKeyPkcs8,
      subtle: options.subtle,
    });
    const verification = await verifyCatalogEnvelopeSignature(signed, {
      pinnedKeys,
      subtle: options.subtle,
    });
    return verification.valid === true
      ? { valid: true, reason: null }
      : { valid: false, reason: "catalog_signing_key_pin_mismatch" };
  } catch {
    return { valid: false, reason: "catalog_signing_key_unusable" };
  }
}

export async function loadStoredPublicCatalogSnapshot(db) {
  if (!db) return null;
  const row = await db.prepare(
    "SELECT payload_json FROM public_catalog_snapshots WHERE catalog_id = ?",
  ).bind("public").first();
  if (typeof row?.payload_json !== "string") return null;
  try {
    const parsed = JSON.parse(row.payload_json);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed
      : null;
  } catch {
    return null;
  }
}

export async function loadCatalogServingReadiness(env = {}, options = {}) {
  if (c341PublicCatalogHeld()) return { catalogServingReady: false, reason: C341_PUBLIC_HOLD };
  const now = options.now instanceof Date
    ? options.now
    : new Date(options.now || Date.now());
  if (!Number.isFinite(now.getTime())) {
    return { catalogServingReady: false, reason: "catalog_reference_time_invalid" };
  }
  const pinnedKeys = options.pinnedCatalogPublicKeys || PINNED_CATALOG_PUBLIC_KEYS;
  const loadSnapshot = options.loadStoredPublicCatalogSnapshot
    || loadStoredPublicCatalogSnapshot;
  const inspectSnapshot = options.inspectStoredPublicCatalog
    || inspectStoredPublicCatalog;
  const proveSigningKey = options.proveCatalogSigningKeyPin
    || proveCatalogSigningKeyPin;
  try {
    const stored = await loadSnapshot(env.DB);
    const inspection = await inspectSnapshot(stored, env, now, pinnedKeys);
    if (inspection?.valid !== true) {
      return { catalogServingReady: false, reason: "catalog_snapshot_unavailable" };
    }
    const keyProof = await proveSigningKey(env, pinnedKeys, {
      subtle: options.subtle,
    });
    if (keyProof?.valid !== true) {
      return { catalogServingReady: false, reason: "catalog_signing_key_unavailable" };
    }
    return {
      catalogServingReady: true,
      reason: null,
      expiresAt: stored?.RECORD_CURRENTNESS?.expiresAt || null,
    };
  } catch {
    return { catalogServingReady: false, reason: "catalog_serving_check_failed" };
  }
}

function catalogResponseCacheControl(body, status, now = new Date()) {
  if (status !== 200 || !(now instanceof Date) || !Number.isFinite(now.getTime())) {
    return "no-store";
  }
  const expiresAtMs = Date.parse(String(body?.RECORD_CURRENTNESS?.expiresAt || ""));
  const remainingSeconds = Math.floor((expiresAtMs - now.getTime()) / 1000) - 1;
  if (!Number.isFinite(expiresAtMs) || remainingSeconds < 1) return "no-store";
  return "public, max-age=" + Math.min(3600, remainingSeconds) + ", must-revalidate";
}

export function catalogJsonResponse(
  body,
  status,
  cors,
  buildHeaders,
  extraHeaders = {},
) {
  return new Response(JSON.stringify(body), {
    status,
    headers: buildHeaders(cors, {
      "Content-Type": "application/json",
      "Cache-Control": catalogResponseCacheControl(body, status),
      ...extraHeaders,
    }),
  });
}

function readBearerToken(request) {
  const authHeader = request.headers.get("Authorization") || "";
  return authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
}

export function hasAdminCatalogAccess(request, env) {
  const expected = String(env?.CATALOG_ADMIN_TOKEN || env?.ADMIN_TOKEN || "").trim();
  return Boolean(expected && readBearerToken(request) === expected);
}
