import { ACTIVE_CATALOG_SIGNING_KEY_ID, PINNED_CATALOG_PUBLIC_KEYS } from "../../../shared/catalogSigningKeys.js";
import { compiledC341IsolatedTarget } from "../../../shared/c341IsolatedPilotTarget.js";
import { validateConfiguredCatalogSigningKeyPair, validateCatalogSigningKeyPairForReadiness } from "../lib/catalogSigningReadiness.js";
import { catalogRecordControlBindingFromEnv, validateCatalogRecordControlBinding } from "./catalogRecordControlBinding.js";
import { normalizeCatalogControlRuntimeVersion } from "./catalogControlRuntimeVersion.js";

const contexts = new WeakMap();
const pilotContext = env => contexts.get(env) ?? null;
export { pilotContext as c341IsolatedWorkerContext };
export const C341_PILOT_PUBLIC_BINDINGS = Object.freeze([
  "CF_VERSION_METADATA", "CATALOG_K1_SUPERVISED_PILOT_PURPOSE_SHA256", "CATALOG_CONTROL_SCOPED_STANDING_CONFIG",
  "CATALOG_A6_ISSUANCE_POLICY_JSON", "CATALOG_CONTROL_SCOPED_MONITOR_TICK_BINDING", "CATALOG_CONTROL_SCOPED_NOTICE_CHANNEL",
  "CATALOG_CONTROL_STALE_HOURS", "CATALOG_PUBLIC_SOURCE_CANONICAL_HASH",
  "CATALOG_CONTROL_APP_SNAPSHOT_COMMIT", "CATALOG_CONTROL_RELEASE_BINDING_RECEIPT_CANONICAL_HASH",
  "CATALOG_RECORD_CONTROL_RELEASE_ID", "CATALOG_RECORD_CONTROL_CONTRACT_HASH",
  "CATALOG_RECORD_CONTROL_PLAN_CANONICAL_HASH", "CATALOG_RECORD_CONTROL_BUNDLE_CANONICAL_HASH",
  "CATALOG_RECORD_CONTROL_ENFORCEMENT_BUNDLE_HASH", "CATALOG_RECORD_CONTROL_MANIFEST_BYTES_HASH",
  "CATALOG_A6_COMPILER_ATTESTATION_PUBLIC_KEY_SPKI_B64URL", "CATALOG_A6_COMPILER_AUTHORITY_EPOCH",
  "CATALOG_A6_COMPILER_AUTHORITY_ID", "CATALOG_A6_COMPILER_BASELINE_HASH", "CATALOG_A6_COMPILER_DESTINATION",
  "CATALOG_A6_COMPILER_KEY_ID", "CATALOG_A6_COMPILER_NATIVE_RELEASE_ID", "CATALOG_A6_COMPILER_RUNTIME_ROOT_HASH",
  "CATALOG_A6_COMPILER_TRUSTED_BASELINE_JSON", "CATALOG_A6_SCOPED_CAPTURE_RELEASE_BINDING",
]);
export const C341_PILOT_SECRET_BINDINGS = Object.freeze([
  "CATALOG_A6_AUTHORITY_TOKEN", "CATALOG_A6_AUTHORITY_CONTROL_TOKEN", "CATALOG_A6_COMPILER_DELIVERY_TOKEN",
  "CATALOG_CONTROL_CAPTURE_LIVENESS_TOKEN", "CATALOG_CONTROL_SCOPED_REPORT_TOKEN", "CATALOG_CONTROL_STATUS_TOKEN",
  "CATALOG_CONTROL_SCOPED_RESEND_API_KEY", "C341_PILOT_SIGNING_PKCS8", "C341_PILOT_NOTICE_WEBHOOK",
]);
const BINDINGS = new Set([...C341_PILOT_PUBLIC_BINDINGS, ...C341_PILOT_SECRET_BINDINGS, "RATE_LIMITER", "DB"]);
const HEX = /^[a-f0-9]{64}$/u;
const workerContextId = env => normalizeCatalogControlRuntimeVersion(env?.CF_VERSION_METADATA);

async function fingerprint(value) {
  const bytes = Uint8Array.from(atob(value.replace(/-/gu, "+").replace(/_/gu, "/") + "=="), c => c.charCodeAt(0));
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), b => b.toString(16).padStart(2, "0")).join("");
}

/** Only the dedicated Worker calls this. Unknown bindings or another database fail before routes run. */
export async function openC341IsolatedWorkerEnv(env) {
  const target = compiledC341IsolatedTarget();
  if (!target || !env || Object.keys(env).some(name => !BINDINGS.has(name)) || !env.DB || !env.RATE_LIMITER) return null;
  const runtimeVersion = workerContextId(env);
  if (!runtimeVersion || await fingerprint(target.publicKeySpki) !== target.signingPublicSpkiSha256) return null;
  const identity = await env.DB.prepare("SELECT target_sha256 FROM c341_pilot_database_identity WHERE singleton = 1").first();
  if (identity?.target_sha256 !== target.targetDigest) return null;
  const roleCredentials = C341_PILOT_SECRET_BINDINGS.slice(0, 6).map(name => env[name]);
  if (roleCredentials.some(role => typeof role !== "string" || !/^[A-Za-z0-9_-]{43,512}$/u.test(role))
    || new Set(roleCredentials).size !== roleCredentials.length) return null;
  const scoped = Object.freeze({ ...env,
    ...(env.C341_PILOT_NOTICE_WEBHOOK ? { DISCORD_CATALOG_CONTROL_WEBHOOK_URL: env.C341_PILOT_NOTICE_WEBHOOK } : {}) });
  contexts.set(scoped, Object.freeze({ target, runtimeVersion, pinnedKeys: Object.freeze({ [target.signingKeyId]: target.publicKeySpki }) }));
  return scoped;
}

export function c341A6Trust(env) {
  const isolated = pilotContext(env);
  return isolated ? { keyId: isolated.target.signingKeyId, pinnedKeys: isolated.pinnedKeys }
    : { keyId: ACTIVE_CATALOG_SIGNING_KEY_ID, pinnedKeys: PINNED_CATALOG_PUBLIC_KEYS };
}

export function c341A6Signer(env) {
  const { keyId } = c341A6Trust(env);
  const privateKeyPkcs8 = String((pilotContext(env) ? env.C341_PILOT_SIGNING_PKCS8
    : env?.CATALOG_SIGNING_P256_PRIVATE_KEY_PKCS8_B64URL) || "").trim();
  return { keyId, privateKeyPkcs8 };
}

export async function validateC341A6Signer(env) {
  const isolated = pilotContext(env);
  if (!isolated) return validateConfiguredCatalogSigningKeyPair(env);
  return validateCatalogSigningKeyPairForReadiness({ ...c341A6Signer(env), pinnedPublicKeySpki: isolated.target.publicKeySpki });
}

/** Isolated capture readiness binds record-control and version, with no public publication dependencies. */
export function c341IsolatedCaptureReady(env) {
  return Boolean(pilotContext(env) && HEX.test(env.CATALOG_PUBLIC_SOURCE_CANONICAL_HASH ?? "")
    && validateCatalogRecordControlBinding(catalogRecordControlBindingFromEnv(env)).length === 0
    && env.CATALOG_CONTROL_SCOPED_MONITOR_TICK_BINDING === "30 13 * * *,30 14 * * *"
    && env.CATALOG_CONTROL_SCOPED_NOTICE_CHANNEL === "email" && env.CATALOG_CONTROL_SCOPED_RESEND_API_KEY
    && env.C341_PILOT_NOTICE_WEBHOOK && typeof env.DB.batch === "function");
}
