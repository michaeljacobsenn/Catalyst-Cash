import { signCatalogEnvelope } from "../../../shared/catalogEnvelopeSignature.js";
import { validateRecordCurrentnessEnvelopeBinding } from "../../../shared/recordCurrentness.js";
import { validateRowFreshness } from "../../../shared/catalogRowFreshness.js";
import { ACTIVE_CATALOG_SIGNING_KEY_ID } from "../../../shared/catalogSigningKeys.js";
import { validateOtaDataSections } from "../../../shared/otaDataSections.js";
import { normalizeIdleCashRatePolicy } from "../../../shared/idleCashRatePolicy.js";

async function signWithActiveKey(envelope, env) {
  const privateKeyPkcs8 = String(env?.CATALOG_SIGNING_P256_PRIVATE_KEY_PKCS8_B64URL || "").trim();
  const keyId = String(env?.CATALOG_SIGNING_KEY_ID || "").trim();
  if (!privateKeyPkcs8) throw new Error("catalog_signing_private_key_missing");
  if (!keyId) throw new Error("catalog_signing_key_id_missing");
  if (keyId !== ACTIVE_CATALOG_SIGNING_KEY_ID) throw new Error("catalog_signing_key_id_unpinned");
  return signCatalogEnvelope(envelope, { privateKeyPkcs8, keyId });
}

// The daily catalog proves currentness per row, so it never carries the catalog-wide permit.
export async function signDailyCatalogEnvelope(envelope, env, options = {}) {
  const now = options.now instanceof Date ? options.now : new Date();
  if (Object.hasOwn(envelope, "RECORD_CURRENTNESS")) throw new Error("catalog_record_currentness_forbidden");
  const freshnessErrors = validateRowFreshness(envelope, { now, strict: true });
  if (freshnessErrors.length > 0) throw new Error("catalog_row_freshness_invalid:" + freshnessErrors[0]);
  if (!validateOtaDataSections(envelope, { now }).ok) throw new Error("catalog_ota_data_sections_invalid");
  if (envelope.IDLE_CASH_RATE_POLICY != null && !normalizeIdleCashRatePolicy(envelope.IDLE_CASH_RATE_POLICY)) throw new Error("catalog_idle_cash_rate_policy_invalid");
  return signWithActiveKey(envelope, env);
}

export async function signPublicCatalogEnvelope(envelope, env, options = {}) {
  const now = options.now instanceof Date ? options.now : new Date(options.now || Date.now());
  const perRecord = envelope?.RECORD_CURRENTNESS?.sections?.some((section) => section.authorizationMode === "PER_RECORD");
  if (perRecord) {
    const { isCompilerNativeRewardsAuthority } = await import("../../../shared/nativeRewardsAuthority.js");
    if (!isCompilerNativeRewardsAuthority(options.acceptedNativeBridgeCapability)) throw new Error("catalog_native_compiler_authority_required");
  }
  const recordCurrentnessErrors = await validateRecordCurrentnessEnvelopeBinding(envelope, { now, compilerOnly: true, trustedRewardsBaseline: options.trustedRewardsBaseline, rewardsEvidenceReceipt: options.rewardsEvidenceReceipt, evidenceRows: options.evidenceRows, acceptedNativeBridgeCapability: options.acceptedNativeBridgeCapability });
  if (recordCurrentnessErrors.length > 0) throw new Error("catalog_record_currentness_invalid:" + recordCurrentnessErrors[0]);
  if (!validateOtaDataSections(envelope, { now }).ok) throw new Error("catalog_ota_data_sections_invalid");
  if (envelope?.IDLE_CASH_RATE_POLICY != null && !normalizeIdleCashRatePolicy(envelope.IDLE_CASH_RATE_POLICY)) throw new Error("catalog_idle_cash_rate_policy_invalid");
  return signWithActiveKey(envelope, env);
}
