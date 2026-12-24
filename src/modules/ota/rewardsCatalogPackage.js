import { isVerifiedCatalogEnvelope } from "../../../shared/catalogEnvelopeSignature.js";
import { log } from "../logger.js";
import {
  getBuiltInRewardsCatalogMetadata,
  injectOTACatalog,
  validateRewardsCatalogEvidencePackage,
} from "../rewardsCatalog.js";

export const OTA_CATALOG_FAILED_AT_KEY = "ota_catalog_sync_failed_at";
export const OTA_VALUATIONS_METADATA_KEY = "ota_valuations_metadata";
export const OTA_REWARDS_PACKAGE_KEY = "ota_rewards_package_v1";
export const OTA_REWARDS_PACKAGE_SCHEMA_VERSION = 1;

export function parseCatalogDate(value) {
  const parsed = new Date(String(value || ""));
  return Number.isFinite(parsed.getTime()) ? parsed : null;
}

function parseCatalogTimestamp(value) {
  const text = String(value || "").trim();
  if (!text) return null;
  const normalized = /^\d{4}[.-]\d{2}[.-]\d{2}$/.test(text) ? text.replace(/\./g, "-") : text;
  const parsed = new Date(normalized);
  return Number.isFinite(parsed.getTime()) ? parsed.getTime() : null;
}

export function getCatalogPayloadReviewedAt(payload) {
  return payload?.reviewedAt || payload?.catalogReviewedAt || null;
}

export function validateValuationsPayload(valuations) {
  if (!valuations || typeof valuations !== "object" || Array.isArray(valuations)) return false;
  for (const [currency, cpp] of Object.entries(valuations)) {
    if (typeof cpp !== "number" || cpp < 0.1 || cpp > 5.0) {
      log.warn("ota", `Valuation out of bounds: ${currency} = ${cpp}`);
      return false;
    }
  }
  return true;
}

export function validateValuationsMetadataPayload(metadata, valuations = null) {
  if (metadata == null) return true;
  if (typeof metadata !== "object" || Array.isArray(metadata)) return false;
  const currencies = valuations && typeof valuations === "object" ? Object.keys(valuations) : Object.keys(metadata);
  return currencies.every((currency) => {
    const entry = metadata[currency];
    if (!entry || typeof entry !== "object" || Array.isArray(entry) || !parseCatalogDate(entry.reviewedAt)) {
      return false;
    }
    const hasSource = typeof entry.source === "string" && entry.source.trim().length > 0;
    const isExplicitEvidenceDebt = entry.source === null &&
      entry.evidenceStatus === "EVIDENCE_DEBT" &&
      typeof entry.methodology === "string" && entry.methodology.trim().length > 0;
    return hasSource || isExplicitEvidenceDebt;
  });
}

export function validateRewardsCatalogEnvelopeSections(payload, validateCatalogPayload) {
  if (!parseCatalogDate(getCatalogPayloadReviewedAt(payload))) {
    log.warn("ota", "Remote catalog is missing an explicit reviewedAt. Not caching.");
    return false;
  }
  if (payload.REWARDS_CATALOG &&
    (typeof validateCatalogPayload !== "function" || !validateCatalogPayload(payload.REWARDS_CATALOG))) {
    return false;
  }
  // A daily catalog proves reward rows through its per-row checks instead of an evidence receipt.
  if (payload.REWARDS_CATALOG && !payload.REWARDS_EVIDENCE && !payload.ROW_FRESHNESS?.rows?.REWARDS_CATALOG) {
    log.warn("ota", "Remote rewards catalog is missing its evidence receipt. Not caching.");
    return false;
  }
  if (payload.REWARDS_EVIDENCE &&
    !validateRewardsCatalogEvidencePackage(payload.REWARDS_CATALOG || null, payload.REWARDS_EVIDENCE)) {
    log.warn("ota", "Remote rewards evidence receipt does not match the catalog. Not caching.");
    return false;
  }
  if (payload.VALUATIONS && !validateValuationsPayload(payload.VALUATIONS)) return false;
  if (!validateValuationsMetadataPayload(payload.VALUATIONS_METADATA, payload.VALUATIONS)) {
    log.warn("ota", "Remote valuations metadata failed validation. Not caching.");
    return false;
  }
  return true;
}

export function isRemoteCatalogOlderThanBuiltIn(payload) {
  const builtIn = getBuiltInRewardsCatalogMetadata();
  const remoteTimestamp = parseCatalogTimestamp(getCatalogPayloadReviewedAt(payload));
  const builtInTimestamp = parseCatalogTimestamp(builtIn.builtInReviewedAt || builtIn.builtInVersion);
  return Boolean(remoteTimestamp && builtInTimestamp && remoteTimestamp < builtInTimestamp);
}

export function clearCachedCatalogOverrideIfOlderThanBuiltIn() {
  try {
    const builtIn = getBuiltInRewardsCatalogMetadata();
    const builtInTimestamp = parseCatalogTimestamp(builtIn.builtInReviewedAt || builtIn.builtInVersion);
    const cachedTimestamp = parseCatalogTimestamp(localStorage.getItem("ota_catalog_reviewed_at"));
    if (cachedTimestamp && builtInTimestamp && cachedTimestamp >= builtInTimestamp) {
      localStorage.removeItem(OTA_CATALOG_FAILED_AT_KEY);
      return;
    }
    localStorage.removeItem(OTA_REWARDS_PACKAGE_KEY);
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

export function injectCachedRewardsPackage() {
  localStorage.removeItem(OTA_REWARDS_PACKAGE_KEY);
  localStorage.removeItem("ota_catalog");
  localStorage.removeItem("ota_rewards_evidence");
  localStorage.removeItem("ota_valuations");
  localStorage.removeItem(OTA_VALUATIONS_METADATA_KEY);
  return false;
}

export function applyRemoteRewardsPackage(payload, verifiedEnvelope) {
  if (
    payload !== verifiedEnvelope ||
    !isVerifiedCatalogEnvelope(verifiedEnvelope)
  ) {
    log.warn(
      "ota",
      "Rejected Rewards package without the exact verified catalog envelope.",
    );
    return { applied: false, catalogVersion: null };
  }
  const catalogReviewedAt = getCatalogPayloadReviewedAt(payload);
  const catalogVersion = payload.version || payload.catalogVersion || null;
  const rewardsApplied = injectOTACatalog(
    payload.REWARDS_CATALOG,
    payload.VALUATIONS || null,
    payload.VALUATIONS_METADATA || null,
    payload.REWARDS_EVIDENCE,
    verifiedEnvelope
  );
  if (!rewardsApplied) {
    localStorage.setItem(OTA_CATALOG_FAILED_AT_KEY, new Date().toISOString());
    log.warn("ota", "Remote Rewards package failed atomic application.");
    return { applied: false, catalogVersion: null };
  }

  localStorage.removeItem(OTA_CATALOG_FAILED_AT_KEY);
  log.info("ota", "Applied the verified atomic Rewards Catalog + evidence package.");
  return { applied: true, catalogVersion, catalogReviewedAt };
}
