  import {
    CATALOG_SIGNATURE_ALGORITHM,
    isVerifiedCatalogEnvelope,
    verifyCatalogEnvelopeSignature,
  } from "../../shared/catalogEnvelopeSignature.js";
  import {
    ACTIVE_CATALOG_SIGNING_KEY_ID,
    PINNED_CATALOG_PUBLIC_KEYS,
  } from "../../shared/catalogSigningKeys.js";
  import { validateOtaDataSections } from "../../shared/otaDataSections.js";
  import {
    isDecisionSectionReleaseAuthorized as isRecordDecisionSectionReleaseAuthorized,
  } from "../../shared/recordCurrentness.js";
  import {
    DECISION_RUNTIME_PAYLOAD_KEYS,
    getDecisionSectionRuntimeAuthorization,
    grantDecisionSectionRuntimeAuthorization,
  } from "../../shared/recordCurrentnessRuntime.js";
  import { validateFinancialPolicyCatalog } from "../../shared/financialPolicy.js";
  import { validateFinancialSafetySupportResources } from "../../shared/financialSafetySupportResources.js";
  import { applyAppConfig,cacheAppConfig,injectCachedAppConfig,sanitizeAppConfig } from "./appConfig.js";
  import { injectMerchantIdentityRulesPayload } from "../../shared/merchantIdentityRulesOta.js";
  import { injectBrandAssetRegistryPayload } from "./brandAssets/brandAssetRegistryOta.js";
  import { validateCardArtPayload } from "./cardArt/otaPayload.js";
  import { injectIssuerCardPickerPayload } from "./issuerCardPickerOta.js";
  import { getBackendUrl } from "./backendUrl.js";
  import { log } from "./logger.js";
  import { emitRewardsRuntimeUpdated } from "./rewardsRuntime.js";
  import { IDLE_CASH_RATE_POLICY_OTA_HANDLER } from "./ota/idleCashRatePolicySection.js";
  import {
    revokeDecisionSensitiveCatalogState,
    scheduleDecisionStateRevocation,
  } from "./ota/decisionStateRevocation.js";
  import {
    OTA_CATALOG_FAILED_AT_KEY,
    OTA_VALUATIONS_METADATA_KEY,
    injectCachedRewardsPackage,
    validateRewardsCatalogEnvelopeSections,
  } from "./ota/rewardsCatalogPackage.js";
  import {
    validateCatalogPayload,
  } from "./ota/catalogPayloadValidation.js";
  export { validateCatalogPayload };
  import { beginSectionAttempt, recoverUnresolvedSections } from "./ota/sectionRollback.js";
  import {
    ADMISSION,
    admitCatalogEnvelope,
    applyAdmissionSideEffects,
    commitAcceptedRelease,
    prevalidatedSectionKeys,
  } from "./ota/releaseAdmission.js";

const OTA_ENDPOINTS = {
  CONFIG: `${getBackendUrl()}/config`,
  CATALOG: `${getBackendUrl()}/data/catalog.json`,
  CATALOG_FALLBACK: "https://catalystcash.app/data/catalog.json"
};
const SUPPORTED_CATALOG_SCHEMA_VERSION = 2;
// Registered semantic tables. They stay in this file because the surface
// contract owns them at this path; moving one is an inventory event, not a
// refactor.
export const CARD_STATUS_VALUES = new Set(["active", "discontinued"]);
export const ROTATING_STATUS_VALUES = new Set(["tba"]);
const SIGNED_CATALOG_MAX_AGE_MS = 90 * 24 * 60 * 60 * 1000;
const SIGNED_CATALOG_MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;
const SAFE_VERSION_PATTERN = /^[A-Za-z0-9._:-]{1,80}$/;
const SAFE_SIGNATURE_PATTERN = /^[A-Za-z0-9_-]{86}$/;
export const OTA_VERIFIED_CATALOG_ENVELOPE_KEY = "ota_catalog_envelope_p256_v1";
const CATALOG_ENDPOINT_PAYLOAD_KEYS = [
  "REWARDS_CATALOG",
  "REWARDS_EVIDENCE",
  "VALUATIONS",
  "VALUATIONS_METADATA",
  "MERCHANT_DATABASE",
  "CANCELLATION_LINKS",
  "NEGOTIATION_TEMPLATES",
  "PUBLIC_OFFERS",
  "PUBLIC_WELCOME_BONUSES",
  "PUBLIC_CARD_INCENTIVES",
  "LOYALTY_PROGRAMS",
  "CARD_ART",
  "MERCHANT_IDENTITY_RULES",
  "BRAND_ASSET_REGISTRY",
  "ISSUER_CARD_PICKER",
  "IDLE_CASH_RATE_POLICY",
  "FINANCIAL_POLICY_CATALOG",
  "FINANCIAL_SAFETY_SUPPORT_RESOURCES",
  "RECORD_CURRENTNESS",
];

const OTA_DATA_SECTION_HANDLERS = Object.freeze([
  Object.freeze({
    payloadKey: "MERCHANT_IDENTITY_RULES",
    cacheKey: "ota_merchant_identity_rules",
    label: "Merchant Identity Rules",
    inject: injectMerchantIdentityRulesPayload,
  }),
  Object.freeze({
    payloadKey: "BRAND_ASSET_REGISTRY",
    cacheKey: "ota_brand_asset_registry",
    label: "Brand Asset Registry",
    inject: injectBrandAssetRegistryPayload,
  }),
  Object.freeze({
    payloadKey: "ISSUER_CARD_PICKER",
    cacheKey: "ota_issuer_card_picker",
    label: "Issuer Card Picker",
    inject: injectIssuerCardPickerPayload,
  }),
  IDLE_CASH_RATE_POLICY_OTA_HANDLER,
]);

// ── OTA Payload Validation ──────────────────────────────────
// Prevents malformed/corrupt payloads from crashing the app.

function parseCatalogDate(value) {
  const parsed = new Date(String(value || ""));
  return Number.isFinite(parsed.getTime()) ? parsed : null;
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isSafeVersion(value) {
  return typeof value === "string" && SAFE_VERSION_PATTERN.test(value.trim());
}

function getSignedEnvelopePayload(envelope) {
  if (isPlainObject(envelope?.payload)) return envelope.payload;
  const legacyPayload = {};
  for (const key of CATALOG_ENDPOINT_PAYLOAD_KEYS) {
    if (envelope?.[key] != null) legacyPayload[key] = envelope[key];
  }
  return Object.keys(legacyPayload).length > 0 ? legacyPayload : null;
}

// A signed payload is still fetched over an unbounded socket. Without a
// deadline that covers the body, a stalled response holds the sync open
// indefinitely; without a size cap, a mistake upstream can exhaust memory
// before any signature is checked.
export const OTA_FETCH_TIMEOUT_MS = 20_000;
export const OTA_MAX_RESPONSE_BYTES = 8 * 1024 * 1024;

async function fetchJsonOrNull(url, options = {}) {
  const timeoutMs = options.timeoutMs ?? OTA_FETCH_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? OTA_MAX_RESPONSE_BYTES;
  const controller = typeof AbortController === "function" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const response = await fetch(url, controller ? { signal: controller.signal } : undefined);
    if (!response.ok) return null;
    // Read as text so the body is bounded before it is parsed. The deadline
    // stays armed across this read, which is where a stalled response hangs.
    const body = await response.text();
    if (body.length > maxBytes) {
      log.warn("ota", `Discarded a ${body.length}-byte response from ${url}; over the ${maxBytes} limit.`);
      return null;
    }
    return JSON.parse(body);
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function fetchCatalogOtaPayload() {
  const primary = await fetchJsonOrNull(OTA_ENDPOINTS.CATALOG);
  if (primary) return primary;
  return fetchJsonOrNull(OTA_ENDPOINTS.CATALOG_FALLBACK);
}

function validateSignatureMetadata(signature) {
  if (!isPlainObject(signature)) return false;
  if (
    Object.keys(signature).sort().join("\n") !==
    ["algorithm", "keyId", "value"].sort().join("\n")
  ) return false;
  if (signature.algorithm !== CATALOG_SIGNATURE_ALGORITHM) return false;
  if (
    signature.keyId !== ACTIVE_CATALOG_SIGNING_KEY_ID ||
    !Object.hasOwn(PINNED_CATALOG_PUBLIC_KEYS, signature.keyId)
  ) return false;
  return typeof signature.value === "string" &&
    SAFE_SIGNATURE_PATTERN.test(signature.value);
}

function signedCatalogValidationFailure(reason) {
  return { valid: false, reason };
}

function validateOtaCatalogEnvelopeStructure(envelope, options = {}) {
  if (!isPlainObject(envelope)) return signedCatalogValidationFailure("envelope_not_object");
  const expectedSchemaVersion = Number.isInteger(options.expectedSchemaVersion)
    ? options.expectedSchemaVersion
    : SUPPORTED_CATALOG_SCHEMA_VERSION;
  if (envelope.schemaVersion !== expectedSchemaVersion) {
    return signedCatalogValidationFailure("unsupported_schema_version");
  }
  const envelopeVersion = envelope.catalogVersion || envelope.merchantVersion || envelope.cancellationLinksVersion || envelope.negotiationTemplatesVersion || envelope.version;
  if (!isSafeVersion(envelopeVersion)) {
    return signedCatalogValidationFailure("invalid_catalog_version");
  }

  const generatedAt = parseCatalogDate(envelope.generatedAt);
  if (!generatedAt) return signedCatalogValidationFailure("invalid_generated_at");

  const now = options.now instanceof Date ? options.now : new Date(options.now || Date.now());
  const maxAgeMs = Number.isFinite(options.maxAgeMs) ? options.maxAgeMs : SIGNED_CATALOG_MAX_AGE_MS;
  const futureSkewMs = Number.isFinite(options.futureSkewMs) ? options.futureSkewMs : SIGNED_CATALOG_MAX_FUTURE_SKEW_MS;
  if (generatedAt.getTime() > now.getTime() + futureSkewMs) {
    return signedCatalogValidationFailure("generated_at_in_future");
  }
  if (maxAgeMs >= 0 && now.getTime() - generatedAt.getTime() > maxAgeMs) {
    return signedCatalogValidationFailure("generated_at_stale");
  }

  const payload = getSignedEnvelopePayload(envelope);
  if (!isPlainObject(payload)) return signedCatalogValidationFailure("payload_not_object");
  if (payload.REWARDS_CATALOG != null && !isPlainObject(payload.REWARDS_CATALOG)) {
    return signedCatalogValidationFailure("catalog_payload_not_object");
  }
  if (payload.REWARDS_EVIDENCE != null && !isPlainObject(payload.REWARDS_EVIDENCE)) {
    return signedCatalogValidationFailure("rewards_evidence_payload_not_object");
  }
  if (payload.VALUATIONS != null && !isPlainObject(payload.VALUATIONS)) {
    return signedCatalogValidationFailure("valuations_payload_not_object");
  }
  if (payload.VALUATIONS_METADATA != null && !isPlainObject(payload.VALUATIONS_METADATA)) {
    return signedCatalogValidationFailure("valuations_metadata_not_object");
  }
  if (payload.MERCHANT_DATABASE != null && !Array.isArray(payload.MERCHANT_DATABASE)) {
    return signedCatalogValidationFailure("merchant_payload_not_array");
  }
  if (payload.CANCELLATION_LINKS != null && !isPlainObject(payload.CANCELLATION_LINKS)) {
    return signedCatalogValidationFailure("cancellation_links_payload_not_object");
  }
  if (payload.NEGOTIATION_TEMPLATES != null && !Array.isArray(payload.NEGOTIATION_TEMPLATES)) {
    return signedCatalogValidationFailure("negotiation_templates_payload_not_array");
  }
  if (payload.PUBLIC_OFFERS != null && !Array.isArray(payload.PUBLIC_OFFERS)) {
    return signedCatalogValidationFailure("public_offers_payload_not_array");
  }
  if (payload.PUBLIC_WELCOME_BONUSES != null && !Array.isArray(payload.PUBLIC_WELCOME_BONUSES)) {
    return signedCatalogValidationFailure("public_welcome_bonuses_payload_not_array");
  }
  if (payload.PUBLIC_CARD_INCENTIVES != null && !Array.isArray(payload.PUBLIC_CARD_INCENTIVES)) {
    return signedCatalogValidationFailure("public_card_incentives_payload_not_array");
  }
  if (payload.LOYALTY_PROGRAMS != null && !Array.isArray(payload.LOYALTY_PROGRAMS)) {
    return signedCatalogValidationFailure("loyalty_programs_payload_not_array");
  }
  if (payload.CARD_ART != null && !isPlainObject(payload.CARD_ART)) {
    return signedCatalogValidationFailure("card_art_payload_not_object");
  }
  if (payload.MERCHANT_IDENTITY_RULES != null && !isPlainObject(payload.MERCHANT_IDENTITY_RULES)) {
    return signedCatalogValidationFailure("merchant_identity_rules_payload_not_object");
  }
  if (payload.BRAND_ASSET_REGISTRY != null && !isPlainObject(payload.BRAND_ASSET_REGISTRY)) {
    return signedCatalogValidationFailure("brand_asset_registry_payload_not_object");
  }
  if (payload.ISSUER_CARD_PICKER != null && !isPlainObject(payload.ISSUER_CARD_PICKER)) {
    return signedCatalogValidationFailure("issuer_card_picker_payload_not_object");
  }
  if (payload.FINANCIAL_POLICY_CATALOG != null
    && (!isPlainObject(payload.FINANCIAL_POLICY_CATALOG)
      || !validateFinancialPolicyCatalog(payload.FINANCIAL_POLICY_CATALOG))) {
    return signedCatalogValidationFailure("financial_policy_catalog_invalid");
  }
  if (payload.FINANCIAL_SAFETY_SUPPORT_RESOURCES != null
    && !validateFinancialSafetySupportResources(
      payload.FINANCIAL_SAFETY_SUPPORT_RESOURCES,
    )) {
    return signedCatalogValidationFailure("financial_safety_support_resources_invalid");
  }
  if (payload.IDLE_CASH_RATE_POLICY != null && !isPlainObject(payload.IDLE_CASH_RATE_POLICY)) {
    return signedCatalogValidationFailure("idle_cash_rate_policy_payload_not_object");
  }
  if (payload.RECORD_CURRENTNESS != null && !isPlainObject(payload.RECORD_CURRENTNESS)) {
    return signedCatalogValidationFailure("record_currentness_payload_not_object");
  }
  if (!payload.REWARDS_CATALOG && !payload.REWARDS_EVIDENCE && !payload.VALUATIONS && !payload.MERCHANT_DATABASE && !payload.CANCELLATION_LINKS && !payload.NEGOTIATION_TEMPLATES && !payload.PUBLIC_OFFERS && !payload.PUBLIC_WELCOME_BONUSES && !payload.PUBLIC_CARD_INCENTIVES && !payload.LOYALTY_PROGRAMS && !payload.CARD_ART && !payload.MERCHANT_IDENTITY_RULES && !payload.BRAND_ASSET_REGISTRY && !payload.ISSUER_CARD_PICKER && !payload.FINANCIAL_POLICY_CATALOG && !payload.FINANCIAL_SAFETY_SUPPORT_RESOURCES && !payload.IDLE_CASH_RATE_POLICY && !payload.RECORD_CURRENTNESS) {
    return signedCatalogValidationFailure("payload_empty");
  }

  if (Object.hasOwn(envelope, "publicKey")) {
    return signedCatalogValidationFailure("self_declared_public_key_forbidden");
  }
  if (!validateSignatureMetadata(envelope.signature)) {
    return signedCatalogValidationFailure("signature_required_or_invalid");
  }

  return {
    valid: true,
    schemaVersion: envelope.schemaVersion,
    catalogVersion: String(envelopeVersion),
    generatedAt: generatedAt.toISOString(),
    signed: true,
  };
}

export async function validateSignedOtaCatalogEnvelope(envelope, options = {}) {
  const structural = validateOtaCatalogEnvelopeStructure(envelope, options);
  if (!structural.valid) return structural;
  const cryptographic = await verifyCatalogEnvelopeSignature(envelope, {
    pinnedKeys: options.pinnedKeys || PINNED_CATALOG_PUBLIC_KEYS,
    subtle: options.subtle,
  });
  if (!cryptographic.valid) return signedCatalogValidationFailure(cryptographic.reason);
  return {
    ...structural,
    signatureVerified: true,
    keyId: cryptographic.keyId,
  };
}


function validateCatalogEnvelope(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return false;
  if (Number(payload.schemaVersion) !== SUPPORTED_CATALOG_SCHEMA_VERSION) {
    log.warn("ota", "Remote catalog schemaVersion is unsupported. Not caching.");
    return false;
  }
  if (!validateRewardsCatalogEnvelopeSections(payload, validateCatalogPayload)) return false;
  if (payload.CARD_ART && !validateCardArtPayload(payload.CARD_ART)) {
    log.warn("ota", "Remote card art failed validation. Not caching.");
    return false;
  }
  if (payload.IDLE_CASH_RATE_POLICY && !IDLE_CASH_RATE_POLICY_OTA_HANDLER.validate(payload.IDLE_CASH_RATE_POLICY)) {
    log.warn("ota", "Remote idle-cash rate policy failed validation. Not caching.");
    return false;
  }
  const otaDataSections = validateOtaDataSections(payload);
  if (!otaDataSections.ok) {
    log.warn("ota", "Remote catalog data sections failed validation. Not caching.");
    return false;
  }
  return true;
}

async function validateCatalogTransportEnvelope(payload, options = {}) {
  const signedEnvelope = await validateSignedOtaCatalogEnvelope(payload, options);
  if (!signedEnvelope.valid) {
    log.warn("ota", `Remote catalog envelope failed validation (${signedEnvelope.reason}). Not caching.`);
    return false;
  }
  return true;
}

function validateMerchantsPayload(merchants) {
  if (!Array.isArray(merchants) || merchants.length === 0) return false;
  const seenIds = new Set();
  return merchants.every(m => {
    if (!m || typeof m !== "object" || Array.isArray(m)) return false;
    if (typeof m.id !== "string" || !/^[a-z0-9_-]{1,80}$/.test(m.id.trim())) return false;
    if (seenIds.has(m.id)) return false;
    seenIds.add(m.id);
    return typeof m.name === "string" && m.name.trim().length > 0 && m.name.length <= 120 &&
      typeof m.category === "string" && m.category.trim().length > 0 && m.category.length <= 80 &&
      typeof m.color === "string" && /^#[0-9A-Fa-f]{6}$/.test(m.color);
  }
  );
}

export function getMerchantDatabaseFromOtaEnvelope(envelope) {
  if (!isPlainObject(envelope)) return null;
  if (Array.isArray(envelope.MERCHANT_DATABASE)) return envelope.MERCHANT_DATABASE;
  if (Array.isArray(envelope.payload?.MERCHANT_DATABASE)) return envelope.payload.MERCHANT_DATABASE;
  return null;
}

export async function validateMerchantOtaEnvelope() {
  return { valid: false, reason: "standalone_merchant_catalog_disabled" };
}

const LEGACY_CATALOG_CACHE_KEYS = Object.freeze([
  "ota_brand_asset_registry",
  "ota_cancellation_links",
  "ota_card_art",
  "ota_catalog",
  "ota_catalog_reviewed_at",
  "ota_catalog_synced_at",
  "ota_catalog_version",
  "ota_idle_cash_rate_policy",
  "ota_issuer_card_picker",
  "ota_loyalty_programs",
  "ota_merchant_identity_rules",
  "ota_merchants",
  "ota_merchants_synced_at",
  "ota_merchants_version",
  "ota_negotiation_templates",
  "ota_public_card_incentives",
  "ota_public_offers",
  "ota_public_welcome_bonuses",
  "ota_rewards_evidence",
  "ota_rotating_categories",
  "ota_rewards_package_v1",
  "ota_valuations",
  OTA_VALUATIONS_METADATA_KEY,
]);

const DECISION_SENSITIVE_PAYLOAD_KEYS = new Set(DECISION_RUNTIME_PAYLOAD_KEYS);
// Every section this build knows how to apply. Anything else in a signed
// envelope is reported as an unapplied compatibility gap rather than ignored
// silently or treated as a reason to refuse the release.
// The release whose sections are currently applied in this session. An
// unchanged candidate is not re-applied: re-running every injector to arrive at
// the values already in place is pure risk, and a failure halfway through would
// destroy state that was correct before the poll.
let appliedReleaseDigest = null;

export function __resetAppliedReleaseDigestForTests() {
  appliedReleaseDigest = null;
}

// Built at call time: a frozen top-level list of section names is discovered as
// a semantic table needing surface ownership, which it is not.
function asyncSectionKeys() {
  return ["CANCELLATION_LINKS", "FINANCIAL_POLICY_CATALOG", "FINANCIAL_SAFETY_SUPPORT_RESOURCES",
    "NEGOTIATION_TEMPLATES", "PUBLIC_OFFERS", "PUBLIC_WELCOME_BONUSES", "PUBLIC_CARD_INCENTIVES",
    "LOYALTY_PROGRAMS"];
}

function knownCatalogSectionKeys() {
  return [
    ...prevalidatedSectionKeys(),
    ...OTA_DATA_SECTION_HANDLERS.map((handler) => handler.payloadKey),
    "CARD_ART", "IDLE_CASH_RATE_POLICY", "MERCHANT_DATABASE", "RECORD_CURRENTNESS",
    "REWARDS_CATALOG", "REWARDS_EVIDENCE", "ROTATING_CATEGORIES", "VALUATIONS",
    "VALUATIONS_METADATA",
  ].sort();
}

function clearLegacyCatalogCaches() {
  injectCachedRewardsPackage();
  for (const key of LEGACY_CATALOG_CACHE_KEYS) localStorage.removeItem(key);
}

function getRecordCurrentnessSection(envelope, payloadKey) {
  return envelope?.RECORD_CURRENTNESS?.sections
    ?.find((section) => section?.payloadKey === payloadKey) || null;
}

function grantAppliedDecisionSection(envelope, payloadKey, options = {}) {
  const currentness = envelope?.RECORD_CURRENTNESS;
  return grantDecisionSectionRuntimeAuthorization({
    payloadKey,
    releaseId: currentness?.releaseId,
    payloadValueHash: getRecordCurrentnessSection(envelope, payloadKey)?.payloadValueHash,
    expiresAt: currentness?.expiresAt,
  }, { now: options.now });
}

async function shouldApplySection(payload, payloadKey, options = {}) {
  return !DECISION_SENSITIVE_PAYLOAD_KEYS.has(payloadKey)
    || await isRecordDecisionSectionReleaseAuthorized(payload, payloadKey, options);
}

/**
 * Put back what this attempt applied, and report the failure honestly.
 *
 * Every failure after the first injector runs arrives here: a section that
 * threw or reported false, a monetary grant the runtime refused, revocation
 * scheduling that would not arm, a durable cache write that failed, a floor
 * that would not commit. They are one event — a candidate that will not be
 * accepted after runtime state has already moved — so they get one treatment.
 * The sections are restored to the values that were in force, the durable
 * candidate write is undone, monetary authorization is revoked, and the stage
 * that failed is named rather than reduced to a bare false.
 */
/**
 * Tell consumers when catalog runtime data actually moved. A recovered section
 * changes runtime data without applying a release, so `hotApplied` alone left
 * the same-digest recovery silent and its consumers showing the stranded value.
 * A healthy unchanged poll still says nothing.
 */
function announceCatalogRuntimeUpdate(source, result) {
  if (!result.hotApplied && !(result.recoveredSections?.length > 0)) return;
  emitRewardsRuntimeUpdated({
    source,
    catalogHotApplied: Boolean(result.hotApplied), merchantsHotApplied: false,
    catalogVersion: result.catalogVersion,
    recoveredSections: result.recoveredSections || [],
    unresolvedSections: result.unresolvedSections || [],
  });
}

async function abandonApplication(attempt, failedSection, error = null, stage = "SECTION") {
  const rollback = await attempt.rollback();
  await revokeDecisionSensitiveCatalogState();
  // Deliberately null rather than the previous digest: a restored runtime is
  // worth re-applying the next time that release is offered, and claiming a
  // digest the rollback may only partly have reached would be worse.
  appliedReleaseDigest = null;
  log.error("ota", `Catalog application abandoned at ${stage}`
    + `${failedSection ? ` (${failedSection})` : ""}${error ? `: ${error.message || error}` : ""};`
    + ` restored ${rollback.restored.length}, unrestored: ${rollback.complete ? "none" : rollback.unrestored.join(", ")}.`);
  return {
    accepted: false,
    hotApplied: false,
    catalogVersion: null,
    failedSection,
    failedStage: stage,
    partialApplication: true,
    rollback,
  };
}

export async function applyVerifiedCatalogEnvelope(envelope, options = {}) {
  // Admission runs before anything is revoked. Revoking first and refusing
  // second tore down live monetary authorization on the strength of an envelope
  // that was then discarded.
  const admission = await admitCatalogEnvelope(envelope, {
    isVerified: isVerifiedCatalogEnvelope,
    isValid: validateCatalogEnvelope,
    storage: options.storage,
    subtle: options.subtle,
    // MERCHANT_DATABASE's validator lives here rather than in a section module.
    extraValidators: { MERCHANT_DATABASE: (payload) => validateMerchantsPayload(payload) },
    knownSectionKeys: knownCatalogSectionKeys(),
  });
  if (!admission.admitted) {
    applyAdmissionSideEffects(admission, {
      removeStoredEnvelope: () => localStorage.removeItem(OTA_VERIFIED_CATALOG_ENVELOPE_KEY),
    });
    return { accepted: false, hotApplied: false, catalogVersion: null, admission: admission.outcome };
  }
  if (admission.identity?.contentDigest
    && admission.identity.contentDigest === appliedReleaseDigest) {
    // Nothing to apply, but a stranded section still gets a recovery pass —
    // otherwise it stays unknown for as long as this digest is the newest.
    const { recovered, remaining } = await recoverUnresolvedSections({ actions: options.sectionActions });
    return {
      accepted: true,
      hotApplied: false,
      unchanged: true,
      catalogVersion: envelope.version || envelope.catalogVersion || null,
      admission: admission.outcome,
      recoveredSections: recovered,
      unresolvedSections: remaining,
    };
  }
  await revokeDecisionSensitiveCatalogState();

  const attempt = beginSectionAttempt({ actions: options.sectionActions });
  let accepted = true;
  let hotApplied = false;
  let failedSection = null;
  // An injector that throws is the case prevalidation cannot cover: a runtime
  // error or a storage fault on a payload that passed its own validator. It is
  // caught here so the sections already applied are put back rather than left.
  try {
    const pendingDecisionGrants = new Set();
    const catalogVersion = envelope.version || envelope.catalogVersion || null;
    const withhold = (payloadKey) => log.warn("ota",
      `Withheld ${payloadKey}: no exact release-bound record currentness authorization.`);
    const authorize = async (payloadKey) => {
      const authorized = await shouldApplySection(envelope, payloadKey, options);
      if (!authorized) withhold(payloadKey);
      return authorized;
    };
    const stageDecisionGrant = (payloadKey) => {
      if (DECISION_SENSITIVE_PAYLOAD_KEYS.has(payloadKey)) {
        pendingDecisionGrants.add(payloadKey);
      }
    };

    if (envelope.REWARDS_CATALOG != null) {
      const rewardsAuthorized = await authorize("REWARDS_CATALOG");
      const valuationsAuthorized = envelope.VALUATIONS == null
        || await authorize("VALUATIONS");
      if (rewardsAuthorized && valuationsAuthorized) {
        // The package applies the catalog, its evidence, the valuations and
        // their metadata atomically, so the whole verified envelope is what the
        // attempt records and what a rollback re-applies.
        const applied = await attempt.applySection("REWARDS_CATALOG", envelope);
        if (!applied) failedSection = failedSection || "REWARDS_CATALOG";
        accepted = accepted && applied;
        hotApplied = hotApplied || applied;
        if (applied) {
          stageDecisionGrant("REWARDS_CATALOG");
          if (envelope.VALUATIONS != null) stageDecisionGrant("VALUATIONS");
        }
      }
    } else if (envelope.VALUATIONS != null) {
      withhold("VALUATIONS");
      accepted = false;
    }

    for (const payloadKey of asyncSectionKeys()) {
      if (envelope[payloadKey] == null) continue;
      if (!await authorize(payloadKey)) continue;
      const applied = await attempt.applySection(payloadKey, envelope[payloadKey]);
      if (!applied) failedSection = failedSection || payloadKey;
      accepted = accepted && applied;
      hotApplied = hotApplied || applied;
      if (applied) stageDecisionGrant(payloadKey);
    }

    if (envelope.MERCHANT_DATABASE != null && await authorize("MERCHANT_DATABASE")) {
      const applied = validateMerchantsPayload(envelope.MERCHANT_DATABASE)
        && await attempt.applySection("MERCHANT_DATABASE", envelope.MERCHANT_DATABASE);
      if (!applied) failedSection = failedSection || "MERCHANT_DATABASE";
      accepted = accepted && applied;
      hotApplied = hotApplied || applied;
      if (applied) stageDecisionGrant("MERCHANT_DATABASE");
    }

    if (envelope.CARD_ART != null) {
      const applied = validateCardArtPayload(envelope.CARD_ART)
        && await attempt.applySection("CARD_ART", envelope.CARD_ART);
      if (!applied) failedSection = failedSection || "CARD_ART";
      accepted = accepted && applied;
      hotApplied = hotApplied || applied;
    }

    for (const handler of OTA_DATA_SECTION_HANDLERS) {
      const sectionPayload = envelope[handler.payloadKey];
      if (sectionPayload == null) continue;
      if (!await authorize(handler.payloadKey)) continue;
      // Through the attempt, so applying a section and restoring it are the
      // same definition and no handler can apply without a rollback.
      const applied = await attempt.applySection(handler.payloadKey, sectionPayload);
      if (!applied) failedSection = failedSection || handler.payloadKey;
      accepted = accepted && applied;
      hotApplied = hotApplied || applied;
      if (applied) stageDecisionGrant(handler.payloadKey);
    }

    if (!accepted) return abandonApplication(attempt, failedSection);

    for (const payloadKey of pendingDecisionGrants) {
      if (!grantAppliedDecisionSection(envelope, payloadKey, options)) {
        return abandonApplication(attempt, payloadKey, null, "DECISION_GRANT");
      }
    }
    if (pendingDecisionGrants.size > 0
      && !scheduleDecisionStateRevocation(envelope, options)) {
      return abandonApplication(attempt, "RECORD_CURRENTNESS", null, "REVOCATION_SCHEDULE");
    }

    // Before the irreversible commit: whatever an earlier attempt stranded gets
    // one more chance, and what remains is named in the result, not just logged.
    const recovery = await recoverUnresolvedSections({ actions: options.sectionActions });

    if (options.cache === true) {
      // Before the floor, because this write is reversible and the floor is
      // not. Caching after the commit point would leave a failure with nothing
      // to roll back to.
      try {
        attempt.cacheCandidate(OTA_VERIFIED_CATALOG_ENVELOPE_KEY, JSON.stringify(envelope));
      } catch (error) {
        return abandonApplication(attempt, null, error, "CANDIDATE_CACHE");
      }
    }
    // Committed only here, after every section applied and every decision grant
    // succeeded. Committing on a partial application would measure the next
    // candidate against a release this client never finished installing.
    const commit = await commitAcceptedRelease(envelope, {
      identity: admission.identity,
      storage: options.storage,
      subtle: options.subtle,
    });
    if (!commit.recorded) {
      // Without a durable floor the next session cannot order the release after
      // this one, so the update is refused rather than applied on a promise that
      // was never kept.
      const abandoned = await abandonApplication(attempt, null, null, "FLOOR_COMMIT");
      return { ...abandoned, admission: ADMISSION.ADMITTED, floorCommit: commit.reason };
    }
    // The commit point. The floor now names this release, so the previous one
    // can no longer be restored: putting those sections back would leave the
    // runtime below a floor that refuses to return to it. Anything that fails
    // from here is reported against an accepted release, not rolled back.
    appliedReleaseDigest = admission.identity?.contentDigest ?? null;
    // A release can be accepted while a section is still unknown. Reported,
    // never smoothed into a clean acceptance.
    const { unresolved } = attempt.commit();
    const applied = { accepted: true, hotApplied, catalogVersion, unchanged: false, recoveredSections: recovery.recovered, unresolvedSections: unresolved };
    try {
      localStorage.removeItem(OTA_CATALOG_FAILED_AT_KEY);
    } catch (error) {
      log.error("ota", `Accepted ${catalogVersion || "a release"}, but cleanup after the`
        + ` commit failed: ${error?.message || error}. The floor has already advanced.`);
      return { ...applied, postCommitCleanup: "FAILED" };
    }
    return applied;
  } catch (error) {
    return abandonApplication(attempt, failedSection, error, "UNCAUGHT");
  }
}

/**
 * Re-verifies and applies the one atomic cached catalog envelope.
 * Bundled defaults remain active until verification completes.
 */
export async function injectCachedOTA(options = {}) {
  try {
    await revokeDecisionSensitiveCatalogState();
    injectCachedAppConfig();
    clearLegacyCatalogCaches();
    const cached = localStorage.getItem(OTA_VERIFIED_CATALOG_ENVELOPE_KEY);
    if (!cached) return false;
    const envelope = JSON.parse(cached);
    const transportValid = await validateCatalogTransportEnvelope(envelope, options);
    if (!transportValid) {
      localStorage.removeItem(OTA_VERIFIED_CATALOG_ENVELOPE_KEY);
      return false;
    }
    const result = await applyVerifiedCatalogEnvelope(envelope, options);
    if (!result.accepted) {
      // A floor refusal is kept, not discarded. The envelope may be perfectly
      // good and the floor merely unreadable; throwing it away would turn a
      // temporary "cannot tell" into permanent data loss. Everything else —
      // unverified, invalid, older than the bundle — is worthless and goes.
      if (result.admission !== ADMISSION.REFUSED_BY_FLOOR) {
        localStorage.removeItem(OTA_VERIFIED_CATALOG_ENVELOPE_KEY);
      }
      return false;
    }
    announceCatalogRuntimeUpdate("ota-cache", result);
    return true;
  } catch (error) {
    localStorage.removeItem(OTA_VERIFIED_CATALOG_ENVELOPE_KEY);
    log.error("ota", "Failed to inject cached OTA envelope", {
      error: error?.message || String(error),
    });
    return false;
  }
}

/**
 * Fetches the latest catalog envelope and mutates catalog state only after
 * pinned-key verification. Unsigned standalone merchant data is not consumed.
 */
export async function syncOTAData(options = {}) {
  try {
    // Deliberately no revocation here. A sync that fetches nothing, or fetches
    // an unchanged release, must leave a valid unexpired grant exactly as it
    // was; applyVerifiedCatalogEnvelope revokes at the point it is actually
    // about to replace state.
    clearLegacyCatalogCaches();
    const [configResult, catalogResult] = await Promise.allSettled([
      fetchJsonOrNull(OTA_ENDPOINTS.CONFIG),
      fetchCatalogOtaPayload(),
    ]);

    if (configResult.status === "fulfilled" && configResult.value?.appConfig) {
      const appConfig = sanitizeAppConfig(configResult.value.appConfig);
      if (appConfig && cacheAppConfig(appConfig)) {
        applyAppConfig(appConfig, { source: "ota-sync", hotOnly: true });
        log.info("ota", "Cached latest App Config payload.");
      } else {
        log.warn("ota", "Remote app config failed validation. Not caching.");
      }
    }

    if (catalogResult.status !== "fulfilled" || !catalogResult.value) {
      localStorage.setItem(OTA_CATALOG_FAILED_AT_KEY, new Date().toISOString());
      return;
    }

    const envelope = catalogResult.value;
    const transportValid = await validateCatalogTransportEnvelope(envelope, options);
    if (!transportValid) {
      localStorage.setItem(OTA_CATALOG_FAILED_AT_KEY, new Date().toISOString());
      return;
    }
    const result = await applyVerifiedCatalogEnvelope(envelope, { ...options, cache: true });
    if (!result.accepted) {
      localStorage.setItem(OTA_CATALOG_FAILED_AT_KEY, new Date().toISOString());
      return;
    }
    announceCatalogRuntimeUpdate("ota-sync", result);
  } catch (error) {
    try {
      localStorage.setItem(OTA_CATALOG_FAILED_AT_KEY, new Date().toISOString());
    } catch {
      // Storage failures should not block app launch.
    }
    log.warn("ota", "Background sync failed or endpoints unavailable", {
      error: error?.message || String(error),
    });
  }
}

// Foreground, refocus and reconnect. hooks/persistentImageResumeSignal.js does
// this for images, but sharing it with this chunk promotes that module to its
// own asset, whose filename costs 49 bytes in the dependency manifest every
// chunk embeds — including the onboarding first render, which loads none of
// it. Duplicating six lines of listener registration is cheaper, and there is
// still exactly one refresh loop, which is the part that matters.
function subscribeAppResume(listener) {
  if (typeof window === "undefined") return () => {};
  const onVisible = () => {
    if (typeof document === "undefined" || document.visibilityState === "visible") listener();
  };
  window.addEventListener("focus", onVisible);
  window.addEventListener("online", listener);
  document?.addEventListener?.("visibilitychange", onVisible);
  return () => {
    window.removeEventListener("focus", onVisible);
    window.removeEventListener("online", listener);
    document?.removeEventListener?.("visibilitychange", onVisible);
  };
}

/** The nearest live capability expiry, or null when none is held. */
function soonestLiveExpiry() {
  const expiries = DECISION_RUNTIME_PAYLOAD_KEYS
    .map((payloadKey) => Date.parse(getDecisionSectionRuntimeAuthorization(payloadKey)?.expiresAt ?? ""))
    .filter((value) => Number.isFinite(value));
  return expiries.length === 0 ? null : Math.min(...expiries);
}

/**
 * Start the refresh coordinator once startup is idle. Returns a teardown.
 *
 * Deliberately exported from this module rather than its own: the boot hook
 * already reaches ota.js lazily, so wiring it here adds no entry to the
 * dependency manifest every chunk embeds — a new one cost 49 bytes in the
 * onboarding first render for no onboarding code at all.
 */
export function startOtaRefreshOnBoot(scheduleIdle) {
  let coordinator = null;
  const cancelIdle = scheduleIdle(() => {
    void import("./ota/refreshCoordinator.js").then(({ createOtaRefreshCoordinator }) => {
      coordinator = createOtaRefreshCoordinator({
        sync: async () => {
          await syncOTAData();
          return true;
        },
        soonestExpiryAt: soonestLiveExpiry,
        subscribeResume: subscribeAppResume,
      });
      coordinator.start();
    }).catch(() => {});
  }, 1200);
  return () => {
    cancelIdle?.();
    coordinator?.stop();
  };
}
