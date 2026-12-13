import { compilerAttestationHash, verifyCompilerAttestation } from "../../../shared/a6CompilerAttestation.js";
import { resolveTrustedRewardsBaseline } from "../../../shared/recordAvailability.js";
import { issueVerifiedCompilerDeliveryCapability } from "../../../shared/a6CompilerDeliveryCapability.js";
import { a6PilotScope, isExactA6PilotScope } from "../../../shared/a6PilotScopes.js";
import { signCompilerDeliveredEnvelope } from "./catalogCompilerDeliverySigning.js";
import { areAuthorityTokensSeparated, enforceAuthorityRateLimit } from "./catalogControlA6Authority.js";
import { isAuthorized, jsonResponse, readRequestPayload } from "./catalogControlSchema.js";
import { c341IsolatedWorkerContext } from "./catalogControlC341PilotContext.js";
import { C341_PUBLIC_HOLD, c341PublicCatalogHeld } from "./catalogControlK1PilotPurpose.js";

export const A6_COMPILER_DELIVERY_PATH = "/api/admin/catalog-control/a6-compiler-delivery";
const HASH = /^[a-f0-9]{64}$/;
const TOKEN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/;
const OUTCOME_KEYS = "cardName|reasonCodes|recordId|runtimeBindingPrepared";

async function configured(env) {
  const publicKeySpkiBase64Url = String(env?.CATALOG_A6_COMPILER_ATTESTATION_PUBLIC_KEY_SPKI_B64URL || "").trim();
  const compilerKeyId = String(env?.CATALOG_A6_COMPILER_KEY_ID || "").trim();
  const destination = String(env?.CATALOG_A6_COMPILER_DESTINATION || "").trim();
  const authorityId = String(env?.CATALOG_A6_COMPILER_AUTHORITY_ID || "").trim();
  const authorityEpoch = Number(env?.CATALOG_A6_COMPILER_AUTHORITY_EPOCH);
  const appSnapshotCommit = String(env?.CATALOG_CONTROL_APP_SNAPSHOT_COMMIT || "").trim();
  const runtimeRootHash = String(env?.CATALOG_A6_COMPILER_RUNTIME_ROOT_HASH || "").trim();
  const baselineHash = String(env?.CATALOG_A6_COMPILER_BASELINE_HASH || "").trim();
  const nativeReleaseId = String(env?.CATALOG_A6_COMPILER_NATIVE_RELEASE_ID || "").trim();
  const baselineJson = String(env?.CATALOG_A6_COMPILER_TRUSTED_BASELINE_JSON || "").trim();
  if (!/^[A-Za-z0-9_-]+$/.test(publicKeySpkiBase64Url) || !TOKEN.test(compilerKeyId) || !TOKEN.test(destination)
    || !TOKEN.test(authorityId) || !Number.isSafeInteger(authorityEpoch) || authorityEpoch < 1
    || !/^[a-f0-9]{40}$/.test(appSnapshotCommit) || !HASH.test(runtimeRootHash) || !HASH.test(baselineHash) || !TOKEN.test(nativeReleaseId)) return null;
  if (!baselineJson || new TextEncoder().encode(baselineJson).length > 256 * 1024) return null;
  try {
    const trustedRewardsBaseline = resolveTrustedRewardsBaseline(JSON.parse(baselineJson));
    if (await compilerAttestationHash(trustedRewardsBaseline) !== baselineHash) return null;
    return { publicKeySpkiBase64Url, trustedRewardsBaseline, binding: { compilerKeyId, destination, authorityId, authorityEpoch, appSnapshotCommit, runtimeRootHash, baselineHash, nativeReleaseId } };
  } catch { return null; }
}

function unsignedEnvelope(envelope) {
  if (!envelope || typeof envelope !== "object" || Array.isArray(envelope)) return envelope;
  const { signature: _signature, ...unsigned } = envelope;
  return unsigned;
}

// The scope the authority names in its own signed record: its issuance, or, for a successor, the SUPERSEDE control that
// issued it. Null when neither is recorded, the record names another authority, or the scope is not approved.
async function issuedAuthorityScope(db, authorityId, authorityEpoch) {
  const issued = await db.prepare("SELECT signed_authority_json AS json FROM a6_authority_issuances WHERE authority_id = ? AND authority_epoch = ?")
    .bind(authorityId, authorityEpoch).first();
  const row = issued ?? await db.prepare("SELECT signed_successor_authority_json AS json FROM a6_authority_controls WHERE action = 'SUPERSEDE' AND successor_authority_id = ? AND successor_authority_epoch = ?")
    .bind(authorityId, authorityEpoch).first();
  try {
    const signed = JSON.parse(row?.json ?? "null");
    return signed?.authorityId === authorityId && signed?.authorityEpoch === authorityEpoch && a6PilotScope(signed.scope) ? signed.scope : null;
  } catch { return null; }
}

// The outcomes are exactly the issued authority's scope: its members, each once; a count match alone never passes.
function validOutcomes(outcomes, attestation, scope) {
  if (!Array.isArray(outcomes) || outcomes.length !== attestation.selectedRecordCount
    || !isExactA6PilotScope(scope, outcomes.map((outcome) => outcome?.recordId))) return false;
  const recordIds = new Set(), cardNames = new Set();
  for (const outcome of outcomes) {
    if (!outcome || typeof outcome !== "object" || Array.isArray(outcome) || Object.keys(outcome).sort().join("|") !== OUTCOME_KEYS
      || !TOKEN.test(outcome.recordId) || typeof outcome.cardName !== "string" || !outcome.cardName.trim() || outcome.cardName.length > 200
      || typeof outcome.runtimeBindingPrepared !== "boolean" || !Array.isArray(outcome.reasonCodes)
      || outcome.reasonCodes.some((reason) => typeof reason !== "string" || !/^[A-Z][A-Z0-9_]{2,127}$/.test(reason))
      || (outcome.runtimeBindingPrepared ? outcome.reasonCodes.length !== 0 : outcome.reasonCodes.length === 0)
      || recordIds.has(outcome.recordId) || cardNames.has(outcome.cardName)) return false;
    recordIds.add(outcome.recordId); cardNames.add(outcome.cardName);
  }
  return outcomes.filter((outcome) => outcome.runtimeBindingPrepared).length === attestation.eligibleRecordCount
    && outcomes.filter((outcome) => !outcome.runtimeBindingPrepared).length === attestation.selectedDebtRecordCount;
}

function validProjection(envelope, outcomes, attestation) {
  const availability = envelope?.RECORD_CURRENTNESS?.sections?.find((section) => section?.payloadKey === "REWARDS_CATALOG")?.recordAvailability;
  const states = availability?.recordStates;
  if (!availability || !Array.isArray(states) || states.length !== attestation.recordDenominator
    || availability.eligibleRecordCount !== attestation.eligibleRecordCount
    || availability.unavailableRecordCount !== attestation.unavailableRecordCount) return false;
  const byId = new Map();
  for (const state of states) {
    if (!state || !TOKEN.test(state.recordId) || (state.status !== "ELIGIBLE" && state.status !== "UNAVAILABLE")
      || byId.has(state.recordId)) return false;
    byId.set(state.recordId, state.status);
  }
  return byId.size === attestation.recordDenominator
    && states.filter((state) => state.status === "ELIGIBLE").length === attestation.eligibleRecordCount
    && states.filter((state) => state.status === "UNAVAILABLE").length === attestation.unavailableRecordCount
    && outcomes.every((outcome) => (byId.get(outcome.recordId) === "ELIGIBLE") === outcome.runtimeBindingPrepared);
}

async function revoked(db, authorityId, authorityEpoch) {
  const row = await db.prepare("SELECT control_id FROM a6_authority_controls WHERE authority_id = ? AND authority_epoch = ? AND action = 'REVOKE' LIMIT 1").bind(authorityId, authorityEpoch).first();
  return Boolean(row);
}

async function claim(db, hash, attestation, envelope, now) {
  if ((attestation.sequence === 1 && attestation.predecessorHash !== null) || (attestation.sequence > 1 && !attestation.predecessorHash)) return { predecessorInvalid: true };
  if (attestation.predecessorHash) {
    const predecessor = await db.prepare("SELECT status, authority_id, authority_epoch, sequence FROM a6_compiler_deliveries WHERE attestation_hash = ?").bind(attestation.predecessorHash).first();
    if (predecessor?.status !== "COMPLETE" || predecessor.authority_id !== attestation.authorityId || predecessor.authority_epoch !== attestation.authorityEpoch || predecessor.sequence !== attestation.sequence - 1) return { predecessorIncomplete: true };
  }
  const readExisting = () => db.prepare("SELECT attestation_json, result_json, result_status, status, claimed_at FROM a6_compiler_deliveries WHERE attestation_hash = ?").bind(hash).first();
  const existing = await readExisting();
  if (existing) return { existing };
  const result = await db.prepare("INSERT OR IGNORE INTO a6_compiler_deliveries (attestation_hash, authority_id, authority_epoch, sequence, predecessor_hash, attestation_json, envelope_json, status, claimed_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'CLAIMED', ?)")
    .bind(hash, attestation.authorityId, attestation.authorityEpoch, attestation.sequence, attestation.predecessorHash, JSON.stringify(attestation), JSON.stringify(envelope), now.toISOString()).run();
  if (result.meta?.changes === 1) return { claimed: true };
  const replay = await readExisting();
  if (replay) return { existing: replay };
  const conflictingSequence = await db.prepare("SELECT attestation_json FROM a6_compiler_deliveries WHERE authority_id = ? AND authority_epoch = ? AND sequence = ?").bind(attestation.authorityId, attestation.authorityEpoch, attestation.sequence).first();
  if (conflictingSequence) return { sequenceConflict: true };
  return { unavailable: true };
}

async function finalise(db, hash, response, status, resultStatus, { attestation = null, now = null } = {}) {
  const guarded = status === "COMPLETE";
  const sql = guarded
    ? "UPDATE a6_compiler_deliveries SET result_json = ?, result_status = ?, status = ?, completed_at = CURRENT_TIMESTAMP WHERE attestation_hash = ? AND status = 'CLAIMED' AND EXISTS (SELECT 1 FROM a6_active_authorities WHERE authority_id = ? AND authority_epoch = ? AND active = 1 AND valid_until > ?) AND ((? = 1 AND ? IS NULL) OR EXISTS (SELECT 1 FROM a6_compiler_deliveries WHERE attestation_hash = ? AND status = 'COMPLETE' AND authority_id = ? AND authority_epoch = ? AND sequence = ?))"
    : "UPDATE a6_compiler_deliveries SET result_json = ?, result_status = ?, status = ?, completed_at = CURRENT_TIMESTAMP WHERE attestation_hash = ? AND status = 'CLAIMED'";
  const values = guarded
    ? [JSON.stringify(response), resultStatus, status, hash, attestation.authorityId, attestation.authorityEpoch, now.toISOString(), attestation.sequence, attestation.predecessorHash, attestation.predecessorHash, attestation.authorityId, attestation.authorityEpoch, attestation.sequence - 1]
    : [JSON.stringify(response), resultStatus, status, hash];
  const result = await db.prepare(sql).bind(...values).run();
  return Number(result?.meta?.changes || 0) === 1;
}

export async function handleCatalogControlCompilerDeliveryRoute({ request, url, env, workerLog, dependencies = {} }) {
  if (url.pathname !== A6_COMPILER_DELIVERY_PATH) return null;
  if (c341PublicCatalogHeld() || c341IsolatedWorkerContext(env)) return jsonResponse({ error: C341_PUBLIC_HOLD }, 503);
  const token = String(env?.CATALOG_A6_COMPILER_DELIVERY_TOKEN || "").trim();
  if (token.length < 43 || token.length > 512 || !env?.DB) return jsonResponse({ error: "a6_compiler_delivery_not_configured" }, 503);
  if (!isAuthorized(request, token)) return jsonResponse({ error: "unauthorized" }, 401);
  if (request.method !== "POST") return jsonResponse({ error: "method_not_allowed" }, 405);
  if (!areAuthorityTokensSeparated(env, token, "CATALOG_A6_COMPILER_DELIVERY_TOKEN")) return jsonResponse({ error: "a6_compiler_delivery_tokens_not_separated" }, 503);
  try {
    const rateLimit = await enforceAuthorityRateLimit(env, Date.now(), "catalog-a6-compiler-delivery");
    if (rateLimit.unavailable) return jsonResponse({ error: "a6_compiler_delivery_rate_limit_unavailable" }, 503);
    if (!rateLimit.allowed) return jsonResponse({ error: "a6_compiler_delivery_rate_limited" }, 429);
  } catch (error) {
    workerLog?.(env, "error", "catalog-control", "Compiler delivery rate limit failed.", { error });
    return jsonResponse({ error: "a6_compiler_delivery_rate_limit_unavailable" }, 503);
  }
  const freshNow = typeof dependencies.clock === "function" ? dependencies.clock : () => (dependencies.now instanceof Date ? new Date(dependencies.now) : new Date());
  const configuration = await configured(env);
  if (!configuration) return jsonResponse({ error: "a6_compiler_delivery_not_configured" }, 503);
  const body = await readRequestPayload(request, { maxBytes: 8 * 1024 * 1024, tooLargeError: "a6_compiler_delivery_too_large", invalidJsonError: "a6_compiler_delivery_invalid_json" });
  if (!body.ok) return jsonResponse({ error: body.error }, body.status);
  if (!body.value || Object.keys(body.value).sort().join("|") !== "attestation|envelope|outcomes") return jsonResponse({ error: "a6_compiler_delivery_invalid" }, 400);
  const now = freshNow();
  let attestation;
  try {
    attestation = await verifyCompilerAttestation(body.value.attestation, { ...configuration, now, binding: configuration.binding,
      inventoryContext: { trustedRewardsBaseline: configuration.trustedRewardsBaseline, envelope: body.value.envelope } });
  } catch (error) {
    return jsonResponse({ error: String(error?.message || "a6_compiler_delivery_invalid") }, 400);
  }
  // Reading the issued authority's scope is the service's own dependency: a database fault is logged and unavailable,
  // never reported to the caller as its input error.
  let scope;
  try {
    scope = await issuedAuthorityScope(env.DB, attestation.authorityId, attestation.authorityEpoch);
  } catch (error) {
    workerLog?.(env, "error", "catalog-control", "Compiler delivery authority scope lookup failed.", { error });
    return jsonResponse({ error: "a6_compiler_delivery_unavailable" }, 503);
  }
  try {
    if (!validOutcomes(body.value.outcomes, attestation, scope)
      || !validProjection(body.value.envelope, body.value.outcomes, attestation)
      || body.value.envelope?.RECORD_CURRENTNESS?.appSnapshotCommit !== attestation.appSnapshotCommit
      || await compilerAttestationHash(body.value.outcomes) !== attestation.outcomesHash
      || await compilerAttestationHash(unsignedEnvelope(body.value.envelope)) !== attestation.envelopeHash
      || await compilerAttestationHash(body.value.envelope?.REWARDS_EVIDENCE) !== attestation.evidenceHash) throw new TypeError("a6_compiler_attestation_binding_mismatch");
  } catch (error) {
    return jsonResponse({ error: String(error?.message || "a6_compiler_delivery_invalid") }, 400);
  }
  let deliveryHash = null;
  let claimed = false;
  try {
    if (await revoked(env.DB, attestation.authorityId, attestation.authorityEpoch)) return jsonResponse({ error: "a6_compiler_delivery_authority_revoked" }, 409);
    deliveryHash = await compilerAttestationHash(attestation);
    const reservation = await claim(env.DB, deliveryHash, attestation, body.value.envelope, now);
    if (reservation.predecessorInvalid) return jsonResponse({ error: "a6_compiler_delivery_predecessor_invalid" }, 409);
    if (reservation.predecessorIncomplete) return jsonResponse({ error: "a6_compiler_delivery_predecessor_incomplete" }, 409);
    if (reservation.sequenceConflict) return jsonResponse({ error: "a6_compiler_delivery_sequence_conflict" }, 409);
    if (reservation.existing?.result_json) return jsonResponse(JSON.parse(reservation.existing.result_json), reservation.existing.result_status || 200);
    if (reservation.unavailable) return jsonResponse({ error: "a6_compiler_delivery_unavailable" }, 503);
    if (!reservation.claimed) {
      if (reservation.existing?.attestation_json !== JSON.stringify(attestation)) return jsonResponse({ error: "a6_compiler_delivery_replay_conflict" }, 409);
      return jsonResponse({ error: "a6_compiler_delivery_in_progress" }, 409);
    }
    claimed = true;
    if (await revoked(env.DB, attestation.authorityId, attestation.authorityEpoch)) {
      const response = { error: "a6_compiler_delivery_authority_revoked" };
      await finalise(env.DB, deliveryHash, response, "FAILED", 409);
      return jsonResponse(response, 409);
    }
    const capability = issueVerifiedCompilerDeliveryCapability(body.value.envelope, deliveryHash);
    const signer = dependencies.signEnvelope || signCompilerDeliveredEnvelope;
    const signedEnvelope = await signer(body.value.envelope, env, { capability, trustedRewardsBaseline: configuration.trustedRewardsBaseline, now });
    const commitNow = freshNow();
    if (commitNow.getTime() >= Date.parse(attestation.expiresAt)) {
      const response = { error: "a6_compiler_delivery_expired" };
      await finalise(env.DB, deliveryHash, response, "FAILED", 409);
      return jsonResponse(response, 409);
    }
    if (await revoked(env.DB, attestation.authorityId, attestation.authorityEpoch)) {
      const response = { error: "a6_compiler_delivery_authority_revoked" };
      await finalise(env.DB, deliveryHash, response, "FAILED", 409);
      return jsonResponse(response, 409);
    }
    const response = { attestation, envelope: signedEnvelope };
    if (!await finalise(env.DB, deliveryHash, response, "COMPLETE", 200, { attestation, now: commitNow })) {
      const refused = { error: "a6_compiler_delivery_authority_not_current" };
      await finalise(env.DB, deliveryHash, refused, "FAILED", 409);
      return jsonResponse(refused, 409);
    }
    return jsonResponse(response, 201);
  } catch (error) {
    workerLog?.(env, "error", "catalog-control", "Compiler delivery failed.", { error });
    const response = { error: "a6_compiler_delivery_unavailable" };
    if (deliveryHash && claimed) {
      try { await finalise(env.DB, deliveryHash, response, "FAILED", 503); } catch (persistenceError) { workerLog?.(env, "error", "catalog-control", "Compiler delivery terminal persistence failed.", { error: persistenceError }); }
    }
    return jsonResponse(response, 503);
  }
}
