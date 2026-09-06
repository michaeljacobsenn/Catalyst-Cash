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
    grantDecisionSectionRuntimeAuthorization,
  } from "../../shared/recordCurrentnessRuntime.js";
  import {
    injectVerifiedFinancialPolicyCatalog,
    validateFinancialPolicyCatalog,
  } from "../../shared/financialPolicy.js";
  import {
    injectVerifiedFinancialSafetySupportResources,
    validateFinancialSafetySupportResources,
  } from "../../shared/financialSafetySupportResources.js";
  import { injectOTAMerchants } from "./merchantDatabase.js";
  import { applyAppConfig,cacheAppConfig,injectCachedAppConfig,sanitizeAppConfig } from "./appConfig.js";
  import { injectMerchantIdentityRulesPayload } from "../../shared/merchantIdentityRulesOta.js";
  import { injectBrandAssetRegistryPayload } from "./brandAssets/brandAssetRegistryOta.js";
  import { injectCardArtPayload, validateCardArtPayload } from "./cardArt/otaPayload.js";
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
    applyRemoteRewardsPackage,
    clearCachedCatalogOverrideIfOlderThanBuiltIn,
    injectCachedRewardsPackage,
    isRemoteCatalogOlderThanBuiltIn,
    validateRewardsCatalogEnvelopeSections,
  } from "./ota/rewardsCatalogPackage.js";
  import {
    isCandidateBelowAcceptedFloor,
    recordAcceptedRelease,
  } from "./ota/acceptedReleaseFloor.js";

const OTA_ENDPOINTS = {
  CONFIG: `${getBackendUrl()}/config`,
  CATALOG: `${getBackendUrl()}/data/catalog.json`,
  CATALOG_FALLBACK: "https://catalystcash.app/data/catalog.json"
};
const SUPPORTED_CATALOG_SCHEMA_VERSION = 2;
const CARD_STATUS_VALUES = new Set(["active", "discontinued"]);
const ROTATING_STATUS_VALUES = new Set(["tba"]);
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

async function injectCancellationLinksPayload(payload) {
  const { injectOTACancellationLinks } = await import("./tabs/renewals/helpers");
  return injectOTACancellationLinks(payload);
}

async function injectNegotiationTemplatesPayload(payload) {
  const { injectOTANegotiationTemplates } = await import("./negotiation.js");
  return injectOTANegotiationTemplates(payload);
}

async function injectPublicOffersPayload(payload) {
  const { injectOTAPublicOffers } = await import("./publicOffersCatalog.js");
  return injectOTAPublicOffers(payload);
}

async function injectPublicWelcomeBonusesPayload(payload) {
  const { injectOTAPublicWelcomeBonuses } = await import("./publicWelcomeBonusCatalog.js");
  return injectOTAPublicWelcomeBonuses(payload);
}

async function injectPublicCardIncentivesPayload(payload) {
  const { injectOTAPublicCardIncentives } = await import("./publicCardIncentiveCatalog.js");
  return injectOTAPublicCardIncentives(payload);
}

async function injectLoyaltyProgramsPayload(payload) {
  const { injectOTALoyaltyProgramCatalog } = await import("./loyaltyProgramCatalog.js");
  return injectOTALoyaltyProgramCatalog(payload);
}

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

async function fetchJsonOrNull(url) {
  try {
    const res = await fetch(url);
    return res.ok ? res.json() : null;
  } catch {
    return null;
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

function validateCategoryList(value, fieldName) {
  if (!Array.isArray(value)) {
    log.warn("ota", `Invalid category list at ${fieldName}. Rejecting payload.`);
    return false;
  }
  return value.every((entry) => typeof entry === "string" && entry.trim().length > 0);
}

function validateRotatingCalendarPayload(calendar, cardName) {
  if (calendar == null) return true;
  if (typeof calendar !== "object" || Array.isArray(calendar)) {
    log.warn("ota", `Invalid rotatingCalendar for card "${cardName}". Rejecting payload.`);
    return false;
  }
  for (const [quarter, entry] of Object.entries(calendar)) {
    if (!/^\d{4}-Q[1-4]$/.test(quarter) || !entry || typeof entry !== "object" || Array.isArray(entry)) {
      log.warn("ota", `Invalid rotating quarter for card "${cardName}". Rejecting payload.`);
      return false;
    }
    if (!validateCategoryList(entry.categories, `${cardName}.${quarter}.categories`)) return false;
    if (entry.status != null && !ROTATING_STATUS_VALUES.has(entry.status)) {
      log.warn("ota", `Invalid rotating status for card "${cardName}". Rejecting payload.`);
      return false;
    }
    if (!entry.status && (!entry.source || !parseCatalogDate(entry.verifiedAt))) {
      log.warn("ota", `Rotating quarter for card "${cardName}" is missing source or verifiedAt. Rejecting payload.`);
      return false;
    }
  }
  return true;
}

function validateSignupBonusCalendarPayload(calendar, cardName) {
  if (calendar == null) return true;
  if (!Array.isArray(calendar)) {
    log.warn("ota", `Invalid signupBonusCalendar for card "${cardName}". Rejecting payload.`);
    return false;
  }
  return calendar.every((entry) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return false;
    if (!(Number(entry.amount) > 0)) return false;
    if (typeof entry.currency !== "string" || !entry.currency.trim()) return false;
    if (!(Number(entry.spendRequired) >= 0)) return false;
    if (!(Number(entry.spendWindowDays) >= 0)) return false;
    if (entry.startsAt != null && !parseCatalogDate(entry.startsAt)) return false;
    if (entry.endsAt != null && !parseCatalogDate(entry.endsAt)) return false;
    if (entry.verifiedAt != null && !parseCatalogDate(entry.verifiedAt)) return false;
    return true;
  });
}

function normalizeCatalogLookupName(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\b(credit card|card)\b/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function resolveCatalogRuleKey(catalog, reference) {
  const directKey = String(reference || "").trim();
  if (!directKey) return null;
  if (Object.prototype.hasOwnProperty.call(catalog, directKey)) return directKey;

  const normalizedReference = normalizeCatalogLookupName(directKey);
  if (!normalizedReference) return null;
  const matches = Object.entries(catalog)
    .filter(([key, rules]) => {
      if (normalizeCatalogLookupName(key) === normalizedReference) return true;
      return Array.isArray(rules?.aliases) && rules.aliases.some((alias) => normalizeCatalogLookupName(alias) === normalizedReference);
    })
    .map(([key]) => key);
  return matches.length === 1 ? matches[0] : null;
}

function resolveCatalogCurrency(catalog, cardName, visited = new Set()) {
  const cardKey = resolveCatalogRuleKey(catalog, cardName);
  if (!cardKey || visited.has(cardKey)) return null;
  visited.add(cardKey);

  const rules = catalog[cardKey];
  if (!rules || typeof rules !== "object" || Array.isArray(rules)) return null;
  if (typeof rules.currency === "string" && rules.currency.trim()) return rules.currency.trim();
  if (typeof rules.variantOf !== "string" || !rules.variantOf.trim()) return null;
  return resolveCatalogCurrency(catalog, rules.variantOf, visited);
}

export function validateCatalogPayload(catalog) {
  if (!catalog || typeof catalog !== "object" || Array.isArray(catalog)) return false;
  for (const [cardName, rules] of Object.entries(catalog)) {
    if (typeof rules !== "object" || rules === null || Array.isArray(rules)) {
      log.warn("ota", `Invalid rules for card "${cardName}". Rejecting payload.`);
      return false;
    }
    if (!resolveCatalogCurrency(catalog, cardName)) {
      log.warn("ota", `Missing currency for card "${cardName}". Rejecting payload.`);
      return false;
    }
    // Multiplier bounds check (0-20 is generous for hotel points like Hilton 14x)
    for (const [key, val] of Object.entries(rules)) {
      if (["currency", "caps", "capPeriods", "notes", "annualFee", "pointValuation", "bonusRules", "choiceBonuses", "rotatingCalendar", "signupBonusCalendar", "cardStatus", "discontinuedAt", "lastReviewed"].includes(key)) continue;
      if (["rotating", "highest-spend"].includes(key)) {
        if (typeof val !== "number" || val < 0 || val > 20) {
          log.warn("ota", `Multiplier out of bounds: ${cardName}.${key} = ${val}`);
          return false;
        }
        continue;
      }
      if (key === "catch-all" || typeof val === "number") {
        if (typeof val === "number" && (val < 0 || val > 20)) {
          log.warn("ota", `Multiplier out of bounds: ${cardName}.${key} = ${val}`);
          return false;
        }
      }
    }
    if (rules.cardStatus != null && !CARD_STATUS_VALUES.has(rules.cardStatus)) {
      log.warn("ota", `Invalid cardStatus for card "${cardName}". Rejecting payload.`);
      return false;
    }
    if (rules.discontinuedAt != null && !parseCatalogDate(rules.discontinuedAt)) {
      log.warn("ota", `Invalid discontinuedAt for card "${cardName}". Rejecting payload.`);
      return false;
    }
    if (rules.lastReviewed != null && !parseCatalogDate(rules.lastReviewed)) {
      log.warn("ota", `Invalid lastReviewed for card "${cardName}". Rejecting payload.`);
      return false;
    }
    if (rules.caps && (typeof rules.caps !== "object" || Array.isArray(rules.caps))) {
      log.warn("ota", `Invalid caps for card "${cardName}". Rejecting payload.`);
      return false;
    }
    if (rules.caps) {
      for (const [capKey, capValue] of Object.entries(rules.caps)) {
        const amount = typeof capValue === "object" && capValue !== null ? Number(capValue.amount) : Number(capValue);
        if (typeof capKey !== "string" || !Number.isFinite(amount) || amount < 0 || amount > 250000) {
          log.warn("ota", `Invalid cap for card "${cardName}" at ${capKey}.`);
          return false;
        }
      }
    }
    if (rules.bonusRules && !Array.isArray(rules.bonusRules)) {
      log.warn("ota", `Invalid bonusRules for card "${cardName}". Rejecting payload.`);
      return false;
    }
    if (Array.isArray(rules.bonusRules)) {
      for (const rule of rules.bonusRules) {
        if (!rule || typeof rule !== "object" || typeof rule.multiplier !== "number" || rule.multiplier < 0 || rule.multiplier > 20) {
          log.warn("ota", `Invalid bonus rule for card "${cardName}". Rejecting payload.`);
          return false;
        }
        for (const key of ["categories", "merchantBrands", "merchantTypes", "rewardCategories", "mccs", "portalPrograms"]) {
          if (rule[key] != null && !Array.isArray(rule[key])) {
            log.warn("ota", `Invalid ${key} bonus rule for card "${cardName}". Rejecting payload.`);
            return false;
          }
        }
      }
    }
    if (rules.choiceBonuses && !Array.isArray(rules.choiceBonuses)) {
      log.warn("ota", `Invalid choiceBonuses for card "${cardName}". Rejecting payload.`);
      return false;
    }
    if (Array.isArray(rules.choiceBonuses)) {
      for (const rule of rules.choiceBonuses) {
        if (!rule || typeof rule !== "object" || typeof rule.multiplier !== "number" || rule.multiplier < 0 || rule.multiplier > 20) {
          log.warn("ota", `Invalid choice bonus for card "${cardName}". Rejecting payload.`);
          return false;
        }
        if (rule.categories != null && !Array.isArray(rule.categories)) {
          log.warn("ota", `Invalid choice bonus categories for card "${cardName}". Rejecting payload.`);
          return false;
        }
      }
    }
    if (!validateRotatingCalendarPayload(rules.rotatingCalendar, cardName)) return false;
    if (!validateSignupBonusCalendarPayload(rules.signupBonusCalendar, cardName)) {
      log.warn("ota", `Invalid signup bonus calendar for card "${cardName}". Rejecting payload.`);
      return false;
    }
  }
  return true;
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

function clearLegacyCatalogCaches() {
  injectCachedRewardsPackage();
  for (const key of LEGACY_CATALOG_CACHE_KEYS) localStorage.removeItem(key);
}

function getRecordCurrentnessSection(envelope, payloadKey) {
  return envelope?.RECORD_CURRENTNESS?.sections?.find(
    (section) => section?.payloadKey === payloadKey,
  ) || null;
}

function grantAppliedDecisionSection(envelope, payloadKey, options = {}) {
  const currentness = envelope?.RECORD_CURRENTNESS;
  const section = getRecordCurrentnessSection(envelope, payloadKey);
  return grantDecisionSectionRuntimeAuthorization({
    payloadKey,
    releaseId: currentness?.releaseId,
    payloadValueHash: section?.payloadValueHash,
    expiresAt: currentness?.expiresAt,
  }, { now: options.now });
}

async function shouldApplySection(payload, payloadKey, options = {}) {
  return !DECISION_SENSITIVE_PAYLOAD_KEYS.has(payloadKey)
    || await isRecordDecisionSectionReleaseAuthorized(payload, payloadKey, options);
}

async function applyVerifiedCatalogEnvelope(envelope, options = {}) {
  await revokeDecisionSensitiveCatalogState();
  if (!isVerifiedCatalogEnvelope(envelope)) {
    return { accepted: false, hotApplied: false, catalogVersion: null };
  }
  if (!validateCatalogEnvelope(envelope)) {
    return { accepted: false, hotApplied: false, catalogVersion: null };
  }
  if (isRemoteCatalogOlderThanBuiltIn(envelope)) {
    localStorage.removeItem(OTA_VERIFIED_CATALOG_ENVELOPE_KEY);
    clearCachedCatalogOverrideIfOlderThanBuiltIn();
    return { accepted: false, hotApplied: false, catalogVersion: null };
  }
  // The built-in comparison above only rules out a release older than the
  // shipped bundle. A correctly signed release that is older than the one this
  // client already accepted passes it, so the accepted floor is checked too.
  const floorCheck = isCandidateBelowAcceptedFloor(envelope);
  if (floorCheck.refuse) {
    log.warn("ota", `Refused catalog envelope against the accepted-release floor: ${floorCheck.decision}.`);
    // The stored envelope and cached override are left alone: the client's
    // existing, newer state is valid and must survive a rollback attempt.
    return { accepted: false, hotApplied: false, catalogVersion: null };
  }

  let accepted = true;
  let hotApplied = false;
  const pendingDecisionGrants = new Set();
  const catalogVersion = envelope.version || envelope.catalogVersion || null;
  const withhold = (payloadKey) => {
    log.warn(
      "ota",
      `Withheld ${payloadKey}: no exact release-bound record currentness authorization.`,
    );
  };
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
      const rewardsResult = applyRemoteRewardsPackage(envelope, envelope);
      accepted = accepted && rewardsResult.applied;
      hotApplied = hotApplied || rewardsResult.applied;
      if (rewardsResult.applied) {
        stageDecisionGrant("REWARDS_CATALOG");
        if (envelope.VALUATIONS != null) stageDecisionGrant("VALUATIONS");
      }
    }
  } else if (envelope.VALUATIONS != null) {
    withhold("VALUATIONS");
    accepted = false;
  }

  const asyncSections = [
    ["CANCELLATION_LINKS", injectCancellationLinksPayload],
    ["FINANCIAL_POLICY_CATALOG", injectVerifiedFinancialPolicyCatalog],
    ["FINANCIAL_SAFETY_SUPPORT_RESOURCES", injectVerifiedFinancialSafetySupportResources],
    ["NEGOTIATION_TEMPLATES", injectNegotiationTemplatesPayload],
    ["PUBLIC_OFFERS", injectPublicOffersPayload],
    ["PUBLIC_WELCOME_BONUSES", injectPublicWelcomeBonusesPayload],
    ["PUBLIC_CARD_INCENTIVES", injectPublicCardIncentivesPayload],
    ["LOYALTY_PROGRAMS", injectLoyaltyProgramsPayload],
  ];
  for (const [payloadKey, inject] of asyncSections) {
    if (envelope[payloadKey] == null) continue;
    if (!await authorize(payloadKey)) continue;
    const applied = await inject(envelope[payloadKey]);
    accepted = accepted && applied;
    hotApplied = hotApplied || applied;
    if (applied) stageDecisionGrant(payloadKey);
  }

  if (envelope.MERCHANT_DATABASE != null) {
    if (await authorize("MERCHANT_DATABASE")) {
      if (validateMerchantsPayload(envelope.MERCHANT_DATABASE)) {
        injectOTAMerchants(envelope.MERCHANT_DATABASE);
        hotApplied = true;
        stageDecisionGrant("MERCHANT_DATABASE");
      } else {
        accepted = false;
      }
    }
  }

  if (envelope.CARD_ART != null) {
    const applied = validateCardArtPayload(envelope.CARD_ART)
      && await injectCardArtPayload(envelope.CARD_ART);
    accepted = accepted && applied;
    hotApplied = hotApplied || applied;
  }

  for (const handler of OTA_DATA_SECTION_HANDLERS) {
    const sectionPayload = envelope[handler.payloadKey];
    if (sectionPayload == null) continue;
    if (!await authorize(handler.payloadKey)) continue;
    const applied = await handler.inject(sectionPayload);
    accepted = accepted && applied;
    hotApplied = hotApplied || applied;
    if (applied) stageDecisionGrant(handler.payloadKey);
  }

  if (!accepted) {
    await revokeDecisionSensitiveCatalogState();
    return { accepted: false, hotApplied: false, catalogVersion: null };
  }

  for (const payloadKey of pendingDecisionGrants) {
    if (!grantAppliedDecisionSection(envelope, payloadKey, options)) {
      await revokeDecisionSensitiveCatalogState();
      return { accepted: false, hotApplied: false, catalogVersion: null };
    }
  }
  if (pendingDecisionGrants.size > 0
    && !scheduleDecisionStateRevocation(envelope, options)) {
    await revokeDecisionSensitiveCatalogState();
    return { accepted: false, hotApplied: false, catalogVersion: null };
  }

  if (options.cache === true) {
    localStorage.setItem(
      OTA_VERIFIED_CATALOG_ENVELOPE_KEY,
      JSON.stringify(envelope),
    );
  }
  localStorage.removeItem(OTA_CATALOG_FAILED_AT_KEY);
  // Raised only here, after every section applied and every decision grant
  // succeeded. Raising it on a partial application would measure the next
  // candidate against a release this client never finished installing.
  recordAcceptedRelease(envelope);
  return { accepted: true, hotApplied, catalogVersion };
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
      localStorage.removeItem(OTA_VERIFIED_CATALOG_ENVELOPE_KEY);
      return false;
    }
    if (result.hotApplied) {
      emitRewardsRuntimeUpdated({
        source: "ota-cache",
        catalogHotApplied: true,
        merchantsHotApplied: false,
        catalogVersion: result.catalogVersion,
      });
    }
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
    await revokeDecisionSensitiveCatalogState();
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
    if (result.hotApplied) {
      emitRewardsRuntimeUpdated({
        source: "ota-sync",
        catalogHotApplied: true,
        merchantsHotApplied: false,
        catalogVersion: result.catalogVersion,
      });
    }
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
