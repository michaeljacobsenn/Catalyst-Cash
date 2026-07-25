  import { injectOTAMerchants } from "./merchantDatabase.js";
  import { applyAppConfig,cacheAppConfig,injectCachedAppConfig,sanitizeAppConfig } from "./appConfig.js";
  import { injectMerchantIdentityRulesPayload } from "../../shared/merchantIdentityRulesOta.js";
  import { injectBrandAssetRegistryPayload } from "./brandAssets/brandAssetRegistryOta.js";
  import { injectCardArtPayload, validateCardArtPayload } from "./cardArt/otaPayload.js";
  import { injectIssuerCardPickerPayload } from "./issuerCardPickerOta.js";
  import { getBackendUrl } from "./backendUrl.js";
  import { log } from "./logger.js";
  import { emitRewardsRuntimeUpdated } from "./rewardsRuntime.js";
  import { getBuiltInRewardsCatalogMetadata, injectOTACatalog } from "./rewardsCatalog.js";
  import { IDLE_CASH_RATE_POLICY_OTA_HANDLER } from "./ota/idleCashRatePolicySection.js";

const OTA_ENDPOINTS = {
  CONFIG: `${getBackendUrl()}/config`,
  CATALOG: `${getBackendUrl()}/data/catalog.json`,
  CATALOG_FALLBACK: "https://catalystcash.app/data/catalog.json",
  MERCHANTS: "https://catalystcash.app/data/merchants.json"
};
const OTA_CATALOG_FAILED_AT_KEY = "ota_catalog_sync_failed_at";
const OTA_VALUATIONS_METADATA_KEY = "ota_valuations_metadata";
const SUPPORTED_CATALOG_SCHEMA_VERSION = 2;
const MAX_REWARD_CAP_AMOUNT = 500_000;
const REWARD_CAP_PERIOD_VALUES = new Set(["month", "quarter", "statement", "year"]);
const CARD_STATUS_VALUES = new Set(["active", "discontinued"]);
const ROTATING_STATUS_VALUES = new Set(["tba"]);
const SIGNED_CATALOG_MAX_AGE_MS = 90 * 24 * 60 * 60 * 1000;
const SIGNED_CATALOG_MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;
const SAFE_VERSION_PATTERN = /^[A-Za-z0-9._:-]{1,80}$/;
const SAFE_KEY_ID_PATTERN = /^[A-Za-z0-9._:-]{1,120}$/;
const SAFE_SIGNATURE_PATTERN = /^[A-Za-z0-9+/=_-]{32,512}$/;
const SUPPORTED_SIGNATURE_ALGORITHMS = new Set(["Ed25519", "HMAC-SHA256"]);
const SUPPORTED_PUBLIC_KEY_ALGORITHMS = new Set(["Ed25519"]);
const CATALOG_ENDPOINT_PAYLOAD_KEYS = [
  "REWARDS_CATALOG",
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

function catalogHasOtaDataSections(payload) {
  return OTA_DATA_SECTION_HANDLERS.some((handler) => payload?.[handler.payloadKey] != null);
}

function injectCachedOtaDataSection(handler) {
  const cached = localStorage.getItem(handler.cacheKey);
  if (!cached) return;

  try {
    const parsed = JSON.parse(cached);
    if (handler.inject(parsed)) {
      log.info("ota", `Injected cached ${handler.label}.`);
      return;
    }
  } catch {
    // Invalid JSON is handled exactly like a schema-invalid snapshot below.
  }

  log.warn("ota", `Cached ${handler.label} failed validation. Using built-in defaults.`);
  localStorage.removeItem(handler.cacheKey);
}

function injectAndCacheOtaDataSection(payload, handler) {
  const sectionPayload = payload?.[handler.payloadKey];
  if (sectionPayload == null) return false;
  if (!handler.inject(sectionPayload)) {
    log.warn("ota", `Remote ${handler.label} failed validation. Not caching.`);
    return false;
  }
  localStorage.setItem(handler.cacheKey, JSON.stringify(sectionPayload));
  log.info("ota", `Cached + applied latest ${handler.label} payload.`);
  return true;
}

function parseCatalogTimestamp(value) {
  const text = String(value || "").trim();
  if (!text) return null;
  const normalized = /^\d{4}[.-]\d{2}[.-]\d{2}$/.test(text) ? text.replace(/\./g, "-") : text;
  const parsed = new Date(normalized);
  return Number.isFinite(parsed.getTime()) ? parsed.getTime() : null;
}

function getCatalogPayloadReviewedAt(payload) {
  return payload?.reviewedAt || payload?.catalogReviewedAt || payload?.updatedAt || payload?.generatedAt || payload?.version || null;
}

function isRemoteCatalogOlderThanBuiltIn(payload) {
  const builtIn = getBuiltInRewardsCatalogMetadata();
  const remoteTimestamp = parseCatalogTimestamp(getCatalogPayloadReviewedAt(payload));
  const builtInTimestamp = parseCatalogTimestamp(builtIn.builtInReviewedAt || builtIn.builtInVersion);
  return Boolean(remoteTimestamp && builtInTimestamp && remoteTimestamp < builtInTimestamp);
}

function clearCachedCatalogOverrideIfOlderThanBuiltIn() {
  try {
    const builtIn = getBuiltInRewardsCatalogMetadata();
    const builtInTimestamp = parseCatalogTimestamp(builtIn.builtInReviewedAt || builtIn.builtInVersion);
    const cachedTimestamp = parseCatalogTimestamp(
      localStorage.getItem("ota_catalog_reviewed_at") ||
      localStorage.getItem("ota_catalog_synced_at") ||
      localStorage.getItem("ota_catalog_version")
    );
    if (cachedTimestamp && builtInTimestamp && cachedTimestamp >= builtInTimestamp) {
      localStorage.removeItem(OTA_CATALOG_FAILED_AT_KEY);
      return;
    }
    localStorage.removeItem("ota_catalog");
    localStorage.removeItem("ota_valuations");
    localStorage.removeItem(OTA_VALUATIONS_METADATA_KEY);
    localStorage.removeItem("ota_loyalty_programs");
    localStorage.removeItem("ota_public_card_incentives");
    localStorage.removeItem("ota_idle_cash_rate_policy");
    localStorage.removeItem("ota_catalog_version");
    localStorage.removeItem("ota_catalog_reviewed_at");
    localStorage.removeItem("ota_catalog_synced_at");
    localStorage.removeItem(OTA_CATALOG_FAILED_AT_KEY);
  } catch {
    // Storage failures should not block app launch.
  }
}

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

function hasCatalogEndpointPayload(envelope) {
  const payload = isPlainObject(envelope?.payload) ? envelope.payload : envelope;
  return CATALOG_ENDPOINT_PAYLOAD_KEYS.some((key) => payload?.[key] != null);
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
  if (signature == null) return true;
  if (!isPlainObject(signature)) return false;
  if (!SUPPORTED_SIGNATURE_ALGORITHMS.has(signature.algorithm)) return false;
  if (typeof signature.keyId !== "string" || !SAFE_KEY_ID_PATTERN.test(signature.keyId.trim())) return false;
  if (typeof signature.value !== "string" || !SAFE_SIGNATURE_PATTERN.test(signature.value.trim())) return false;
  if (signature.signedAt != null && !parseCatalogDate(signature.signedAt)) return false;
  return true;
}

function validatePublicKeyMetadata(publicKey) {
  if (publicKey == null) return true;
  if (!isPlainObject(publicKey)) return false;
  if (!SUPPORTED_PUBLIC_KEY_ALGORITHMS.has(publicKey.algorithm)) return false;
  if (typeof publicKey.keyId !== "string" || !SAFE_KEY_ID_PATTERN.test(publicKey.keyId.trim())) return false;
  if (typeof publicKey.value !== "string" || !SAFE_SIGNATURE_PATTERN.test(publicKey.value.trim())) return false;
  return true;
}

function signedCatalogValidationFailure(reason) {
  return { valid: false, reason };
}

export function validateSignedOtaCatalogEnvelope(envelope, options = {}) {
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
  if (payload.IDLE_CASH_RATE_POLICY != null && !isPlainObject(payload.IDLE_CASH_RATE_POLICY)) {
    return signedCatalogValidationFailure("idle_cash_rate_policy_payload_not_object");
  }
  if (!payload.REWARDS_CATALOG && !payload.VALUATIONS && !payload.MERCHANT_DATABASE && !payload.CANCELLATION_LINKS && !payload.NEGOTIATION_TEMPLATES && !payload.PUBLIC_OFFERS && !payload.PUBLIC_WELCOME_BONUSES && !payload.PUBLIC_CARD_INCENTIVES && !payload.LOYALTY_PROGRAMS && !payload.CARD_ART && !payload.MERCHANT_IDENTITY_RULES && !payload.BRAND_ASSET_REGISTRY && !payload.ISSUER_CARD_PICKER && !payload.IDLE_CASH_RATE_POLICY) {
    return signedCatalogValidationFailure("payload_empty");
  }

  if (!validateSignatureMetadata(envelope.signature)) {
    return signedCatalogValidationFailure("invalid_signature_metadata");
  }
  if (!validatePublicKeyMetadata(envelope.publicKey)) {
    return signedCatalogValidationFailure("invalid_public_key_metadata");
  }
  if (envelope.signature?.keyId && envelope.publicKey?.keyId && envelope.signature.keyId !== envelope.publicKey.keyId) {
    return signedCatalogValidationFailure("signature_key_mismatch");
  }

  return {
    valid: true,
    schemaVersion: envelope.schemaVersion,
    catalogVersion: String(envelopeVersion),
    generatedAt: generatedAt.toISOString(),
    signed: Boolean(envelope.signature),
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
    if (rules.capPeriods && (typeof rules.capPeriods !== "object" || Array.isArray(rules.capPeriods))) {
      log.warn("ota", `Invalid capPeriods for card "${cardName}". Rejecting payload.`);
      return false;
    }
    if (rules.caps) {
      for (const [capKey, capValue] of Object.entries(rules.caps)) {
        const isStructured = typeof capValue === "object" && capValue !== null && !Array.isArray(capValue);
        const amount = isStructured ? capValue.amount : capValue;
        const period = isStructured ? capValue.period : rules.capPeriods?.[capKey];

        if (
          typeof capKey !== "string"
          || !capKey.trim()
          || typeof amount !== "number"
          || !Number.isFinite(amount)
          || amount < 0
          || amount > MAX_REWARD_CAP_AMOUNT
          || (period != null && !REWARD_CAP_PERIOD_VALUES.has(period))
        ) {
          log.warn("ota", `Invalid cap for card "${cardName}" at ${capKey}.`);
          return false;
        }
      }
    }
    if (rules.capPeriods) {
      for (const [capKey, period] of Object.entries(rules.capPeriods)) {
        if (typeof capKey !== "string" || !capKey.trim() || !REWARD_CAP_PERIOD_VALUES.has(period)) {
          log.warn("ota", `Invalid cap period for card "${cardName}" at ${capKey}.`);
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

function validateValuationsPayload(valuations) {
  if (!valuations || typeof valuations !== "object" || Array.isArray(valuations)) return false;
  for (const [currency, cpp] of Object.entries(valuations)) {
    if (typeof cpp !== "number" || cpp < 0.1 || cpp > 5.0) {
      log.warn("ota", `Valuation out of bounds: ${currency} = ${cpp}`);
      return false;
    }
  }
  return true;
}

function validateValuationsMetadataPayload(metadata, valuations = null) {
  if (metadata == null) return true;
  if (typeof metadata !== "object" || Array.isArray(metadata)) return false;
  const currencies = valuations && typeof valuations === "object" ? Object.keys(valuations) : Object.keys(metadata);
  return currencies.every((currency) => {
    const entry = metadata[currency];
    return entry && typeof entry === "object" && !Array.isArray(entry) &&
      parseCatalogDate(entry.reviewedAt) &&
      typeof entry.source === "string" &&
      entry.source.trim().length > 0;
  });
}

function validateCatalogEnvelope(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return false;
  if (Number(payload.schemaVersion) !== SUPPORTED_CATALOG_SCHEMA_VERSION) {
    log.warn("ota", "Remote catalog schemaVersion is unsupported. Not caching.");
    return false;
  }
  if (!parseCatalogDate(getCatalogPayloadReviewedAt(payload))) {
    log.warn("ota", "Remote catalog is missing reviewedAt/generatedAt. Not caching.");
    return false;
  }
  if (payload.REWARDS_CATALOG && !validateCatalogPayload(payload.REWARDS_CATALOG)) return false;
  if (payload.VALUATIONS && !validateValuationsPayload(payload.VALUATIONS)) return false;
  if (!validateValuationsMetadataPayload(payload.VALUATIONS_METADATA, payload.VALUATIONS)) {
    log.warn("ota", "Remote valuations metadata failed validation. Not caching.");
    return false;
  }
  if (payload.CARD_ART && !validateCardArtPayload(payload.CARD_ART)) {
    log.warn("ota", "Remote card art failed validation. Not caching.");
    return false;
  }
  if (payload.IDLE_CASH_RATE_POLICY && !IDLE_CASH_RATE_POLICY_OTA_HANDLER.validate(payload.IDLE_CASH_RATE_POLICY)) {
    log.warn("ota", "Remote idle-cash rate policy failed validation. Not caching.");
    return false;
  }
  return true;
}

function validateCatalogTransportEnvelope(payload) {
  const signedEnvelope = validateSignedOtaCatalogEnvelope(payload);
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

export function validateMerchantOtaEnvelope(envelope, options = {}) {
  const signedEnvelope = validateSignedOtaCatalogEnvelope(envelope, {
    ...options,
    expectedSchemaVersion: Number.isInteger(options.expectedSchemaVersion) ? options.expectedSchemaVersion : 1,
    maxAgeMs: Number.isFinite(options.maxAgeMs) ? options.maxAgeMs : 365 * 24 * 60 * 60 * 1000,
  });
  if (!signedEnvelope.valid) return signedEnvelope;
  const merchants = getMerchantDatabaseFromOtaEnvelope(envelope);
  if (!validateMerchantsPayload(merchants)) {
    return { valid: false, reason: "invalid_merchant_database" };
  }
  return {
    valid: true,
    schemaVersion: signedEnvelope.schemaVersion,
    merchantVersion: signedEnvelope.catalogVersion,
    generatedAt: signedEnvelope.generatedAt,
    count: merchants.length,
    signed: signedEnvelope.signed,
  };
}

/**
 * Injects cached OTA payloads synchronously at app boot.
 * Call this in main.jsx before React renders.
 */
export function injectCachedOTA() {
  try {
    injectCachedAppConfig();

    const cachedCatalog = localStorage.getItem("ota_catalog");
    const cachedValuations = localStorage.getItem("ota_valuations");
    const cachedValuationsMetadata = localStorage.getItem(OTA_VALUATIONS_METADATA_KEY);
    const cachedMerchants = localStorage.getItem("ota_merchants");

    if (cachedCatalog || cachedValuations || cachedValuationsMetadata) {
      const parsedCatalog = cachedCatalog ? JSON.parse(cachedCatalog) : null;
      const parsedValuations = cachedValuations ? JSON.parse(cachedValuations) : null;
      const parsedValuationsMetadata = cachedValuationsMetadata ? JSON.parse(cachedValuationsMetadata) : null;

      const catalogValid = !parsedCatalog || validateCatalogPayload(parsedCatalog);
      const valuationsValid = !parsedValuations || validateValuationsPayload(parsedValuations);
      const valuationsMetadataValid = !parsedValuationsMetadata || validateValuationsMetadataPayload(parsedValuationsMetadata, parsedValuations);

      if (catalogValid && valuationsValid && valuationsMetadataValid) {
        injectOTACatalog(parsedCatalog, parsedValuations, parsedValuationsMetadata);
        log.info("ota", "Synchronously injected cached Catalog.");
      } else {
        log.warn("ota", "Cached catalog/valuations failed validation. Using built-in defaults.");
        // Clear invalid cache so it doesn't persist
        if (!catalogValid) localStorage.removeItem("ota_catalog");
        if (!valuationsValid) localStorage.removeItem("ota_valuations");
        if (!valuationsMetadataValid) localStorage.removeItem(OTA_VALUATIONS_METADATA_KEY);
      }
    }

    if (cachedMerchants) {
      const parsedMerchants = JSON.parse(cachedMerchants);
      if (validateMerchantsPayload(parsedMerchants)) {
        injectOTAMerchants(parsedMerchants);
        log.info("ota", "Synchronously injected cached Merchants.");
      } else {
        log.warn("ota", "Cached merchants failed validation. Using built-in defaults.");
        localStorage.removeItem("ota_merchants");
      }
    }

    for (const handler of OTA_DATA_SECTION_HANDLERS) {
      injectCachedOtaDataSection(handler);
    }

    const cachedCancellationLinks = localStorage.getItem("ota_cancellation_links");
    if (cachedCancellationLinks) {
      void injectCancellationLinksPayload(JSON.parse(cachedCancellationLinks))
        .then((applied) => {
          if (applied) {
            log.info("ota", "Injected cached Cancellation Links.");
            return;
          }
          log.warn("ota", "Cached cancellation links failed validation. Using built-in defaults.");
          localStorage.removeItem("ota_cancellation_links");
        })
        .catch((error) => {
          log.warn("ota", "Failed to inject cached Cancellation Links.", { error: error?.message || String(error) });
        });
    }

    const cachedNegotiationTemplates = localStorage.getItem("ota_negotiation_templates");
    if (cachedNegotiationTemplates) {
      void injectNegotiationTemplatesPayload(JSON.parse(cachedNegotiationTemplates))
        .then((applied) => {
          if (applied) {
            log.info("ota", "Injected cached Negotiation Templates.");
            return;
          }
          log.warn("ota", "Cached negotiation templates failed validation. Using built-in defaults.");
          localStorage.removeItem("ota_negotiation_templates");
        })
        .catch((error) => {
          log.warn("ota", "Failed to inject cached Negotiation Templates.", { error: error?.message || String(error) });
        });
    }

    const cachedPublicOffers = localStorage.getItem("ota_public_offers");
    if (cachedPublicOffers) {
      void injectPublicOffersPayload(JSON.parse(cachedPublicOffers))
        .then((applied) => {
          if (applied) {
            log.info("ota", "Injected cached Public Offers.");
            return;
          }
          log.warn("ota", "Cached public offers failed validation. Using built-in defaults.");
          localStorage.removeItem("ota_public_offers");
        })
        .catch((error) => {
          log.warn("ota", "Failed to inject cached Public Offers.", { error: error?.message || String(error) });
        });
    }

    const cachedPublicWelcomeBonuses = localStorage.getItem("ota_public_welcome_bonuses");
    if (cachedPublicWelcomeBonuses) {
      void injectPublicWelcomeBonusesPayload(JSON.parse(cachedPublicWelcomeBonuses))
        .then((applied) => {
          if (applied) {
            log.info("ota", "Injected cached Public Welcome Bonuses.");
            return;
          }
          log.warn("ota", "Cached public welcome bonuses failed validation. Using built-in defaults.");
          localStorage.removeItem("ota_public_welcome_bonuses");
        })
        .catch((error) => {
          log.warn("ota", "Failed to inject cached Public Welcome Bonuses.", { error: error?.message || String(error) });
        });
    }

    const cachedPublicCardIncentives = localStorage.getItem("ota_public_card_incentives");
    if (cachedPublicCardIncentives) {
      void injectPublicCardIncentivesPayload(JSON.parse(cachedPublicCardIncentives))
        .then((applied) => {
          if (applied) {
            log.info("ota", "Injected cached Public Card Incentives.");
            return;
          }
          log.warn("ota", "Cached public card incentives failed validation. Using built-in defaults.");
          localStorage.removeItem("ota_public_card_incentives");
        })
        .catch((error) => {
          log.warn("ota", "Failed to inject cached Public Card Incentives.", { error: error?.message || String(error) });
        });
    }

    const cachedLoyaltyPrograms = localStorage.getItem("ota_loyalty_programs");
    if (cachedLoyaltyPrograms) {
      void injectLoyaltyProgramsPayload(JSON.parse(cachedLoyaltyPrograms))
        .then((applied) => {
          if (applied) {
            log.info("ota", "Injected cached Loyalty Programs.");
            return;
          }
          log.warn("ota", "Cached loyalty programs failed validation. Using built-in defaults.");
          localStorage.removeItem("ota_loyalty_programs");
        })
        .catch((error) => {
          log.warn("ota", "Failed to inject cached Loyalty Programs.", { error: error?.message || String(error) });
        });
    }

    const cachedCardArt = localStorage.getItem("ota_card_art");
    if (cachedCardArt) {
      const parsedCardArt = JSON.parse(cachedCardArt);
      if (validateCardArtPayload(parsedCardArt)) {
        void injectCardArtPayload(parsedCardArt)
          .then((applied) => {
            if (applied) {
              log.info("ota", "Injected cached Card Art.");
              return;
            }
            log.warn("ota", "Cached card art failed validation. Using built-in defaults.");
            localStorage.removeItem("ota_card_art");
          })
          .catch((error) => {
            log.warn("ota", "Failed to inject cached Card Art.", { error: error?.message || String(error) });
          });
      } else {
        log.warn("ota", "Cached card art failed validation. Using built-in defaults.");
        localStorage.removeItem("ota_card_art");
      }
    }
  } catch (e) {
    log.error("ota", "Failed to inject cached OTA payloads", { error: e?.message || String(e) });
  }
}

/**
 * Fetches latest firmwares/datasets in the background and saves to localStorage.
 * Does NOT hot-reload to prevent layout shifts. Applies on next app boot.
 */
export async function syncOTAData() {
  try {
    let hotAppliedCatalog = false;
    let hotAppliedMerchants = false;
    let catalogVersion = null;
    let skippedOlderCatalog = false;
    const results = await Promise.allSettled([
      fetchJsonOrNull(OTA_ENDPOINTS.CONFIG),
      fetchCatalogOtaPayload(),
      fetchJsonOrNull(OTA_ENDPOINTS.MERCHANTS)
    ]);

    const configResult = results[0];
    const catalogResult = results[1];
    const merchantsResult = results[2];

    if (configResult.status === "fulfilled" && configResult.value?.appConfig) {
      const appConfig = sanitizeAppConfig(configResult.value.appConfig);
      if (appConfig && cacheAppConfig(appConfig)) {
        applyAppConfig(appConfig, { source: "ota-sync", hotOnly: true });
        log.info("ota", "Cached latest App Config payload.");
      } else {
        log.warn("ota", "Remote app config failed validation. Not caching.");
      }
    }

    if (catalogResult.status === 'fulfilled' && catalogResult.value) {
      const payload = catalogResult.value;
      const remoteCatalogOlderThanBuiltIn = Boolean(payload.REWARDS_CATALOG && isRemoteCatalogOlderThanBuiltIn(payload));
      const catalogHasEndpointPayload = hasCatalogEndpointPayload(payload);
      let catalogTransportEnvelopeValid = null;
      const getCatalogTransportEnvelopeValid = () => {
        if (catalogTransportEnvelopeValid == null) {
          catalogTransportEnvelopeValid = !catalogHasEndpointPayload || validateCatalogTransportEnvelope(payload);
        }
        return catalogTransportEnvelopeValid;
      };
      let strictCatalogEnvelopeValid = null;
      const getStrictCatalogEnvelopeValid = () => {
        if (strictCatalogEnvelopeValid == null) {
          strictCatalogEnvelopeValid = getCatalogTransportEnvelopeValid() && validateCatalogEnvelope(payload);
        }
        return strictCatalogEnvelopeValid;
      };
      const catalogEnvelopeValid = remoteCatalogOlderThanBuiltIn || getStrictCatalogEnvelopeValid();
      const otaDataSectionsEnvelopeValid =
        catalogHasOtaDataSections(payload) && getStrictCatalogEnvelopeValid();
      if (remoteCatalogOlderThanBuiltIn) {
        skippedOlderCatalog = true;
        clearCachedCatalogOverrideIfOlderThanBuiltIn();
        log.info("ota", "Remote rewards catalog is older than the bundled catalog. Keeping bundled rules.");
      } else if (payload.REWARDS_CATALOG && catalogEnvelopeValid) {
        localStorage.setItem("ota_catalog", JSON.stringify(payload.REWARDS_CATALOG));
        if (payload.VALUATIONS_METADATA) localStorage.setItem(OTA_VALUATIONS_METADATA_KEY, JSON.stringify(payload.VALUATIONS_METADATA));
        injectOTACatalog(payload.REWARDS_CATALOG, payload.VALUATIONS || null, payload.VALUATIONS_METADATA || null);
        hotAppliedCatalog = true;
        catalogVersion = payload.version || null;
        if (payload.version) localStorage.setItem("ota_catalog_version", payload.version);
        const catalogReviewedAt = getCatalogPayloadReviewedAt(payload);
        if (catalogReviewedAt) {
          localStorage.setItem("ota_catalog_reviewed_at", catalogReviewedAt);
        }
        localStorage.setItem("ota_catalog_synced_at", new Date().toISOString());
        localStorage.removeItem(OTA_CATALOG_FAILED_AT_KEY);
        log.info("ota", "Cached latest Rewards Catalog payload for next boot.");
      } else if (payload.REWARDS_CATALOG) {
        localStorage.setItem(OTA_CATALOG_FAILED_AT_KEY, new Date().toISOString());
        log.warn("ota", "Remote catalog failed validation. Not caching.");
      }
      if (!remoteCatalogOlderThanBuiltIn && catalogEnvelopeValid && payload.VALUATIONS && validateValuationsPayload(payload.VALUATIONS)) {
        localStorage.setItem("ota_valuations", JSON.stringify(payload.VALUATIONS));
        if (payload.VALUATIONS_METADATA && validateValuationsMetadataPayload(payload.VALUATIONS_METADATA, payload.VALUATIONS)) {
          localStorage.setItem(OTA_VALUATIONS_METADATA_KEY, JSON.stringify(payload.VALUATIONS_METADATA));
        }
        if (!hotAppliedCatalog) {
          injectOTACatalog(null, payload.VALUATIONS, payload.VALUATIONS_METADATA || null);
          hotAppliedCatalog = true;
        }
        log.info("ota", "Cached latest Valuations payload for next boot.");
      } else if (!remoteCatalogOlderThanBuiltIn && payload.VALUATIONS) {
        log.warn("ota", "Remote valuations failed validation. Not caching.");
      }

      // Cancellation links + negotiation templates ride in the same signed catalog
      // envelope. Persist + hot-apply only when present and accepted by the
      // module-level validators (which enforce https-only URLs / template shape).
      if (!remoteCatalogOlderThanBuiltIn && catalogEnvelopeValid && payload.CANCELLATION_LINKS != null) {
        if (await injectCancellationLinksPayload(payload.CANCELLATION_LINKS)) {
          localStorage.setItem("ota_cancellation_links", JSON.stringify(payload.CANCELLATION_LINKS));
          log.info("ota", "Cached + applied latest Cancellation Links payload.");
        } else {
          log.warn("ota", "Remote cancellation links failed validation. Not caching.");
        }
      }
      if (!remoteCatalogOlderThanBuiltIn && catalogEnvelopeValid && payload.NEGOTIATION_TEMPLATES != null) {
        if (await injectNegotiationTemplatesPayload(payload.NEGOTIATION_TEMPLATES)) {
          localStorage.setItem("ota_negotiation_templates", JSON.stringify(payload.NEGOTIATION_TEMPLATES));
          log.info("ota", "Cached + applied latest Negotiation Templates payload.");
        } else {
          log.warn("ota", "Remote negotiation templates failed validation. Not caching.");
        }
      }
      if (!remoteCatalogOlderThanBuiltIn && catalogEnvelopeValid && payload.PUBLIC_OFFERS != null) {
        if (await injectPublicOffersPayload(payload.PUBLIC_OFFERS)) {
          localStorage.setItem("ota_public_offers", JSON.stringify(payload.PUBLIC_OFFERS));
          log.info("ota", "Cached + applied latest Public Offers payload.");
        } else {
          log.warn("ota", "Remote public offers failed validation. Not caching.");
        }
      }
      if (!remoteCatalogOlderThanBuiltIn && catalogEnvelopeValid && payload.PUBLIC_WELCOME_BONUSES != null) {
        if (await injectPublicWelcomeBonusesPayload(payload.PUBLIC_WELCOME_BONUSES)) {
          localStorage.setItem("ota_public_welcome_bonuses", JSON.stringify(payload.PUBLIC_WELCOME_BONUSES));
          log.info("ota", "Cached + applied latest Public Welcome Bonuses payload.");
        } else {
          log.warn("ota", "Remote public welcome bonuses failed validation. Not caching.");
        }
      }
      if (!remoteCatalogOlderThanBuiltIn && catalogEnvelopeValid && payload.PUBLIC_CARD_INCENTIVES != null) {
        if (await injectPublicCardIncentivesPayload(payload.PUBLIC_CARD_INCENTIVES)) {
          localStorage.setItem("ota_public_card_incentives", JSON.stringify(payload.PUBLIC_CARD_INCENTIVES));
          log.info("ota", "Cached + applied latest Public Card Incentives payload.");
        } else {
          log.warn("ota", "Remote public card incentives failed validation. Not caching.");
        }
      }
      if (!remoteCatalogOlderThanBuiltIn && catalogEnvelopeValid && payload.LOYALTY_PROGRAMS != null) {
        if (await injectLoyaltyProgramsPayload(payload.LOYALTY_PROGRAMS)) {
          localStorage.setItem("ota_loyalty_programs", JSON.stringify(payload.LOYALTY_PROGRAMS));
          log.info("ota", "Cached + applied latest Loyalty Programs payload.");
        } else {
          log.warn("ota", "Remote loyalty programs failed validation. Not caching.");
        }
      }
      if (!remoteCatalogOlderThanBuiltIn && getCatalogTransportEnvelopeValid() && payload.CARD_ART != null) {
        if (validateCardArtPayload(payload.CARD_ART) && await injectCardArtPayload(payload.CARD_ART)) {
          localStorage.setItem("ota_card_art", JSON.stringify(payload.CARD_ART));
          hotAppliedCatalog = true;
          log.info("ota", "Cached + applied latest Card Art payload.");
        } else {
          log.warn("ota", "Remote card art failed validation. Not caching.");
        }
      }

      if (otaDataSectionsEnvelopeValid) {
        for (const handler of OTA_DATA_SECTION_HANDLERS) {
          if (injectAndCacheOtaDataSection(payload, handler)) {
            hotAppliedCatalog = true;
          }
        }
      }
    }

    if (merchantsResult.status === 'fulfilled' && merchantsResult.value) {
      const merchants = getMerchantDatabaseFromOtaEnvelope(merchantsResult.value);
      const merchantEnvelopeValid =
        Array.isArray(merchantsResult.value?.MERCHANT_DATABASE)
          ? validateMerchantsPayload(merchants)
          : validateMerchantOtaEnvelope(merchantsResult.value).valid;
      if (Array.isArray(merchants) && merchantEnvelopeValid) {
        localStorage.setItem("ota_merchants", JSON.stringify(merchants));
        if (merchantsResult.value.version || merchantsResult.value.merchantVersion) {
          localStorage.setItem("ota_merchants_version", String(merchantsResult.value.merchantVersion || merchantsResult.value.version));
        }
        localStorage.setItem("ota_merchants_synced_at", new Date().toISOString());
        injectOTAMerchants(merchants);
        hotAppliedMerchants = true;
        log.info("ota", "Cached latest Merchant Database payload for next boot.");
      } else if (merchants) {
        log.warn("ota", "Remote merchants failed validation. Not caching.");
      }
    }

    if (hotAppliedCatalog || hotAppliedMerchants) {
      emitRewardsRuntimeUpdated({
        source: "ota-sync",
        catalogHotApplied: hotAppliedCatalog,
        merchantsHotApplied: hotAppliedMerchants,
        catalogVersion,
      });
    }
    if (!hotAppliedCatalog && !skippedOlderCatalog) localStorage.setItem(OTA_CATALOG_FAILED_AT_KEY, new Date().toISOString());

  } catch (err) {
    try {
      localStorage.setItem(OTA_CATALOG_FAILED_AT_KEY, new Date().toISOString());
    } catch {
      // Storage failures should not block app launch.
    }
    log.warn("ota", "Background sync failed or endpoints unavailable", { error: err?.message || String(err) });
  }
}
