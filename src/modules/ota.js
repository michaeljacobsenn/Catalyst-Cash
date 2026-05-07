  import { injectOTAMerchants } from "./merchantDatabase.js";
  import { log } from "./logger.js";
  import { emitRewardsRuntimeUpdated } from "./rewardsRuntime.js";
  import { getBuiltInRewardsCatalogMetadata, injectOTACatalog } from "./rewardsCatalog.js";

const OTA_ENDPOINTS = {
  CATALOG: "https://catalystcash.app/data/catalog.json",
  MERCHANTS: "https://catalystcash.app/data/merchants.json"
};
const OTA_CATALOG_FAILED_AT_KEY = "ota_catalog_sync_failed_at";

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

function validateCatalogPayload(catalog) {
  if (!catalog || typeof catalog !== "object" || Array.isArray(catalog)) return false;
  for (const [cardName, rules] of Object.entries(catalog)) {
    if (typeof rules !== "object" || rules === null) {
      log.warn("ota", `Invalid rules for card "${cardName}". Rejecting payload.`);
      return false;
    }
    if (typeof rules.currency !== "string" || !rules.currency.trim()) {
      log.warn("ota", `Missing currency for card "${cardName}". Rejecting payload.`);
      return false;
    }
    // Multiplier bounds check (0-20 is generous for hotel points like Hilton 14x)
    for (const [key, val] of Object.entries(rules)) {
      if (["currency", "caps", "capPeriods", "notes", "mobileWallet", "bonusRules"].includes(key)) continue;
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

function validateMerchantsPayload(merchants) {
  if (!Array.isArray(merchants) || merchants.length === 0) return false;
  return merchants.every(m =>
    m && typeof m.id === "string" && typeof m.name === "string" &&
    typeof m.category === "string" && typeof m.color === "string"
  );
}

/**
 * Injects cached OTA payloads synchronously at app boot.
 * Call this in main.jsx before React renders.
 */
export function injectCachedOTA() {
  try {
    const cachedCatalog = localStorage.getItem("ota_catalog");
    const cachedValuations = localStorage.getItem("ota_valuations");
    const cachedMerchants = localStorage.getItem("ota_merchants");

    if (cachedCatalog || cachedValuations) {
      const parsedCatalog = cachedCatalog ? JSON.parse(cachedCatalog) : null;
      const parsedValuations = cachedValuations ? JSON.parse(cachedValuations) : null;

      const catalogValid = !parsedCatalog || validateCatalogPayload(parsedCatalog);
      const valuationsValid = !parsedValuations || validateValuationsPayload(parsedValuations);

      if (catalogValid && valuationsValid) {
        injectOTACatalog(parsedCatalog, parsedValuations);
        log.info("ota", "Synchronously injected cached Catalog.");
      } else {
        log.warn("ota", "Cached catalog/valuations failed validation. Using built-in defaults.");
        // Clear invalid cache so it doesn't persist
        if (!catalogValid) localStorage.removeItem("ota_catalog");
        if (!valuationsValid) localStorage.removeItem("ota_valuations");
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
      fetch(OTA_ENDPOINTS.CATALOG).then(res => res.ok ? res.json() : null).catch(() => null),
      fetch(OTA_ENDPOINTS.MERCHANTS).then(res => res.ok ? res.json() : null).catch(() => null)
    ]);

    const catalogResult = results[0];
    const merchantsResult = results[1];

    if (catalogResult.status === 'fulfilled' && catalogResult.value) {
      const payload = catalogResult.value;
      const remoteCatalogOlderThanBuiltIn = payload.REWARDS_CATALOG && isRemoteCatalogOlderThanBuiltIn(payload);
      if (remoteCatalogOlderThanBuiltIn) {
        skippedOlderCatalog = true;
        clearCachedCatalogOverrideIfOlderThanBuiltIn();
        log.info("ota", "Remote rewards catalog is older than the bundled catalog. Keeping bundled rules.");
      } else if (payload.REWARDS_CATALOG && validateCatalogPayload(payload.REWARDS_CATALOG)) {
        localStorage.setItem("ota_catalog", JSON.stringify(payload.REWARDS_CATALOG));
        injectOTACatalog(payload.REWARDS_CATALOG, payload.VALUATIONS || null);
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
      if (!remoteCatalogOlderThanBuiltIn && payload.VALUATIONS && validateValuationsPayload(payload.VALUATIONS)) {
        localStorage.setItem("ota_valuations", JSON.stringify(payload.VALUATIONS));
        if (!hotAppliedCatalog) {
          injectOTACatalog(null, payload.VALUATIONS);
          hotAppliedCatalog = true;
        }
        log.info("ota", "Cached latest Valuations payload for next boot.");
      } else if (!remoteCatalogOlderThanBuiltIn && payload.VALUATIONS) {
        log.warn("ota", "Remote valuations failed validation. Not caching.");
      }
    }

    if (merchantsResult.status === 'fulfilled' && merchantsResult.value) {
      const merchants = merchantsResult.value.MERCHANT_DATABASE;
      if (Array.isArray(merchants) && validateMerchantsPayload(merchants)) {
        localStorage.setItem("ota_merchants", JSON.stringify(merchants));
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
