import { compilerAttestationHash, verifyCompilerAttestation } from "../../../shared/a6CompilerAttestation.js";
import { verifyCatalogEnvelopeSignature } from "../../../shared/catalogEnvelopeSignature.js";
import { applyVerifiedCatalogEnvelope } from "../ota.js";
import { resolveRewardsRecordAdmissionBaseline } from "./rewardsRecordAdmission.js";

export const A6_ISOLATED_PILOT_CACHE_KEY = "ota_a6_isolated_pilot_delivery_v1";

function unsignedEnvelope(envelope) {
  if (!envelope || typeof envelope !== "object" || Array.isArray(envelope)) return envelope;
  const { signature: _signature, ...unsigned } = envelope;
  return unsigned;
}

function configuration(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new TypeError("a6_isolated_pilot_config_invalid");
  return value;
}

export async function validateIsolatedPilotDelivery(delivery, options = {}) {
  const config = configuration(options.compilerAttestation);
  if (!delivery || typeof delivery !== "object" || Array.isArray(delivery) || Object.keys(delivery).sort().join("|") !== "attestation|envelope") {
    return { valid: false, reason: "a6_isolated_pilot_delivery_invalid" };
  }
  try {
    const inventoryContext = delivery.attestation?.type === "a6-compiler-delivery-attestation-v2"
      ? { trustedRewardsBaseline: await resolveRewardsRecordAdmissionBaseline(delivery.envelope), envelope: delivery.envelope }
      : undefined;
    const attestation = await verifyCompilerAttestation(delivery.attestation, { ...config, now: options.now,
      binding: config.binding, inventoryContext });
    if (await compilerAttestationHash(unsignedEnvelope(delivery.envelope), { subtle: options.subtle }) !== attestation.envelopeHash
      || await compilerAttestationHash(delivery.envelope?.REWARDS_EVIDENCE, { subtle: options.subtle }) !== attestation.evidenceHash) {
      return { valid: false, reason: "a6_isolated_pilot_attestation_binding_mismatch" };
    }
    const envelopeVerification = await (options.verifyEnvelope || verifyCatalogEnvelopeSignature)(delivery.envelope, { pinnedKeys: options.pinnedKeys, subtle: options.subtle });
    if (!envelopeVerification.valid) return { valid: false, reason: "a6_isolated_pilot_envelope_" + envelopeVerification.reason };
    return { valid: true, attestation, envelope: delivery.envelope };
  } catch (error) {
    return { valid: false, reason: String(error?.message || "a6_isolated_pilot_attestation_invalid") };
  }
}

export async function applyIsolatedPilotDelivery(delivery, options = {}) {
  const validated = await validateIsolatedPilotDelivery(delivery, options);
  if (!validated.valid) return { accepted: false, admission: validated.reason };
  const apply = options.applyEnvelope || applyVerifiedCatalogEnvelope;
  return apply(validated.envelope, {
    ...options,
    cache: true,
    cacheKey: A6_ISOLATED_PILOT_CACHE_KEY,
    cacheValue: JSON.stringify(delivery),
  });
}

export async function applyCachedIsolatedPilotDelivery(options = {}) {
  let delivery;
  try { delivery = JSON.parse(options.storage?.getItem?.(A6_ISOLATED_PILOT_CACHE_KEY) || "null"); } catch { return { accepted: false, admission: "a6_isolated_pilot_cache_invalid" }; }
  if (!delivery) return { accepted: false, admission: "a6_isolated_pilot_cache_missing" };
  return applyIsolatedPilotDelivery(delivery, options);
}

export async function rollbackIsolatedPilotDelivery(target, options = {}) {
  let stored;
  try { stored = JSON.parse(options.storage?.getItem?.(A6_ISOLATED_PILOT_CACHE_KEY) || "null"); } catch { return { accepted: false, admission: "a6_isolated_pilot_rollback_cache_invalid" }; }
  if (!stored || !target || await compilerAttestationHash(stored, { subtle: options.subtle }) !== await compilerAttestationHash(target, { subtle: options.subtle })) {
    return { accepted: false, admission: "a6_isolated_pilot_rollback_target_missing" };
  }
  return applyIsolatedPilotDelivery(target, options);
}
