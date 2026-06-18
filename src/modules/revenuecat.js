  import { Browser } from "@capacitor/browser";
  import { Capacitor } from "@capacitor/core";
  import { LOG_LEVEL,Purchases,PURCHASES_ERROR_CODE } from "@revenuecat/purchases-capacitor";
  import { log } from "./logger.js";
  import { activatePro,deactivatePro,getOrCreateDeviceId,IAP_PRODUCTS } from "./subscription.js";

const ENTITLEMENT_ID = "Catalyst Cash Pro";
const APPLE_SUBSCRIPTIONS_URL = "https://apps.apple.com/account/subscriptions";
const APPLE_SUBSCRIPTIONS_NATIVE_URL = "itms-apps://apps.apple.com/account/subscriptions";
const REFERRAL_OFFER_REDEEM_URL_PREFIX = "https://apps.apple.com/redeem?ctx=offercodes&id=6759579655&code=";
const RC_ENTITLEMENT_VERIFICATION_MODE = "INFORMATIONAL";
const RC_VERIFICATION_FAILED = "FAILED";
const REVENUECAT_TIMEOUT_MS = 1500;
const CATALYST_RC_USER_PREFIX = "cc_";
const PLAN_ORDER = ["yearly", "monthly", "lifetime"];
const PLAN_PRODUCT_IDS = {
  monthly: IAP_PRODUCTS.monthly,
  yearly: IAP_PRODUCTS.yearly,
  lifetime: IAP_PRODUCTS.lifetime,
};
const PRODUCT_PLAN_BY_ID = new Map(
  Object.entries(PLAN_PRODUCT_IDS).map(([plan, productId]) => [productId, plan]),
);

function getRevenueCatApiKey() {
  return String(import.meta.env.VITE_REVENUECAT_KEY || "").trim() || null;
}

function getE2ERevenueCatMock() {
  if (typeof globalThis !== "undefined" && globalThis.__E2E_REVENUECAT__) {
    return globalThis.__E2E_REVENUECAT__;
  }
  if (typeof window !== "undefined" && window.__E2E_REVENUECAT__) {
    return window.__E2E_REVENUECAT__;
  }
  return null;
}

function showToastError(message) {
  if (typeof window === "undefined") return;
  window.toast?.error?.(message);
}

// We keep a local cache of whether we are running on native iOS
const isNative = Capacitor.isNativePlatform() && Capacitor.getPlatform() === "ios";
let cachedRevenueCatAppUserId = null;
let revenueCatConfigured = false;
let revenueCatInitPromise = null;
let customerInfoListenerId = null;
let entitlementIdentityRefreshPromise = null;

function normalizeActorId(actorId) {
  return String(actorId || "")
    .trim()
    .replace(/[^A-Za-z0-9._-]/g, "_");
}

function getStableRevenueCatAppUserId(actorId) {
  const normalizedActorId = normalizeActorId(actorId);
  return normalizedActorId ? `${CATALYST_RC_USER_PREFIX}${normalizedActorId}` : null;
}

function isStableRevenueCatAppUserId(appUserId) {
  return String(appUserId || "").startsWith(CATALYST_RC_USER_PREFIX);
}

function unwrapCustomerInfo(payload) {
  if (!payload || typeof payload !== "object") return null;
  return payload.customerInfo && typeof payload.customerInfo === "object" ? payload.customerInfo : payload;
}

function isRevenueCatError(error) {
  return !!error && typeof error === "object" && typeof error.code === "string";
}

function normalizeStoreProductId(product) {
  return String(product?.identifier || product?.productIdentifier || product?.id || "").trim();
}

function getPackageProductId(pkg) {
  return normalizeStoreProductId(pkg?.product) || String(pkg?.productIdentifier || "").trim();
}

function addPlan(plans, plan) {
  if (!PLAN_ORDER.includes(plan) || plans.includes(plan)) return;
  plans.push(plan);
}

function sortPlans(plans) {
  return PLAN_ORDER.filter(plan => plans.includes(plan));
}

function getPreferredPackageForPlan(offering, plan = "monthly") {
  if (!offering) return null;
  const directPackage = plan === "lifetime" ? offering.lifetime : plan === "yearly" ? offering.annual : offering.monthly;
  if (directPackage) return directPackage;

  const expectedProductId = PLAN_PRODUCT_IDS[plan];
  if (!expectedProductId) return null;
  return (offering.availablePackages || []).find(pkg => getPackageProductId(pkg) === expectedProductId) || null;
}

function collectOfferingPlans(offering) {
  const plans = [];
  if (!offering) return plans;
  if (getPreferredPackageForPlan(offering, "yearly")) addPlan(plans, "yearly");
  if (getPreferredPackageForPlan(offering, "monthly")) addPlan(plans, "monthly");
  if (getPreferredPackageForPlan(offering, "lifetime")) addPlan(plans, "lifetime");
  for (const pkg of offering.availablePackages || []) {
    const plan = PRODUCT_PLAN_BY_ID.get(getPackageProductId(pkg));
    if (plan) addPlan(plans, plan);
  }
  return sortPlans(plans);
}

async function getStoreProductsByPlan() {
  if (typeof Purchases.getProducts !== "function") return new Map();
  const response = await withRevenueCatTimeout(
    () => Purchases.getProducts({ productIdentifiers: Object.values(PLAN_PRODUCT_IDS) }),
    "RevenueCat getProducts"
  );
  const products = Array.isArray(response?.products) ? response.products : Array.isArray(response) ? response : [];
  const productsByPlan = new Map();
  for (const product of products) {
    const plan = PRODUCT_PLAN_BY_ID.get(normalizeStoreProductId(product));
    if (plan) productsByPlan.set(plan, product);
  }
  return productsByPlan;
}

function withRevenueCatTimeout(promiseFactory, label) {
  let timer = null;
  return Promise.race([
    Promise.resolve().then(promiseFactory),
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label} timed out`)), REVENUECAT_TIMEOUT_MS);
    }),
  ]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

async function openAppleSubscriptionManagement() {
  await Browser.open({
    url: APPLE_SUBSCRIPTIONS_URL,
    presentationStyle: "fullscreen",
  });
}

function fallbackToAppleSubscriptionsUrl() {
  if (typeof window === "undefined") return false;

  try {
    window.location.href = APPLE_SUBSCRIPTIONS_NATIVE_URL;
    return true;
  } catch {
    return false;
  }
}

async function copyTextToClipboard(text) {
  const normalizedText = String(text || "").trim();
  if (!normalizedText) return false;

  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(normalizedText);
    return true;
  }

  if (typeof document === "undefined" || !document.body) return false;

  const textarea = document.createElement("textarea");
  textarea.value = normalizedText;
  textarea.setAttribute("readonly", "true");
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  textarea.style.pointerEvents = "none";
  textarea.style.top = "0";
  textarea.style.left = "0";
  document.body.appendChild(textarea);
  textarea.focus();
  textarea.select();

  let copied = false;
  try {
    copied = document.execCommand("copy");
  } finally {
    textarea.remove();
  }

  return copied;
}

function buildReferralOfferRedeemUrl(code, redeemUrl = "") {
  const normalizedUrl = String(redeemUrl || "").trim();
  if (normalizedUrl) return normalizedUrl;
  return `${REFERRAL_OFFER_REDEEM_URL_PREFIX}${encodeURIComponent(String(code || "").trim())}`;
}

async function openReferralOfferRedeemUrl(url) {
  const normalizedUrl = String(url || "").trim();
  if (!normalizedUrl) return false;

  try {
    await Browser.open({ url: normalizedUrl, presentationStyle: "fullscreen" });
    return true;
  } catch (error) {
    log.warn("revenuecat", "Referral offer-code browser fallback failed", {
      error: error instanceof Error ? error.message : "unknown",
    });
  }

  if (typeof window === "undefined") return false;

  try {
    window.location.href = normalizedUrl;
    return true;
  } catch {
    return false;
  }
}

function getEntitlementInfo(customerInfo) {
  return customerInfo?.entitlements?.active?.[ENTITLEMENT_ID];
}

function cacheRevenueCatIdentity(customerInfo, explicitAppUserId = null) {
  const explicit = String(explicitAppUserId || "").trim();
  if (explicit) {
    cachedRevenueCatAppUserId = explicit;
    return;
  }

  const appUserId = customerInfo?.appUserId || customerInfo?.originalAppUserId || null;
  if (!appUserId) return;
  if (isStableRevenueCatAppUserId(cachedRevenueCatAppUserId) && !isStableRevenueCatAppUserId(appUserId)) return;
  cachedRevenueCatAppUserId = appUserId;
}

function resolveEntitlementPurchaseDate(entitlement) {
  const latest = String(entitlement?.latestPurchaseDate || "").trim();
  if (latest) return latest;
  const original = String(entitlement?.originalPurchaseDate || "").trim();
  if (original) return original;
  const purchasedAt = String(entitlement?.purchaseDate || "").trim();
  return purchasedAt || null;
}

/**
 * Joins RevenueCat events to the existing Amplitude funnel user.
 *
 * Funnel telemetry reaches Amplitude keyed by the keychain device UUID, while
 * RevenueCat's native Amplitude integration sends events keyed by its own
 * app_user_id (`cc_<actorId>`) — landing as a separate Amplitude user. Setting
 * the reserved `$amplitudeDeviceId` subscriber attribute makes RevenueCat send
 * its events with our device id so Amplitude merges them onto the same user.
 *
 * Best-effort and non-fatal: never affects purchase or identity flows.
 * See docs/ai/proposals/2026-06-11-revenuecat-amplitude-connection.md.
 */
async function syncAmplitudeDeviceAttribute() {
  if (!revenueCatConfigured) return false;
  if (typeof Purchases.setAttributes !== "function") return false;

  try {
    const deviceId = await getOrCreateDeviceId();
    if (!deviceId || typeof deviceId !== "string") return false;
    await withRevenueCatTimeout(
      () => Purchases.setAttributes({ $amplitudeDeviceId: deviceId }),
      "RevenueCat setAttributes"
    );
    return true;
  } catch (error) {
    log.warn("revenuecat", "Could not set $amplitudeDeviceId subscriber attribute", {
      error: error instanceof Error ? error.message : "unknown",
    });
    return false;
  }
}

async function refreshProtectedIdentityAfterEntitlement() {
  if (entitlementIdentityRefreshPromise) return entitlementIdentityRefreshPromise;

  entitlementIdentityRefreshPromise = (async () => {
    try {
      const { getIdentitySession } = await import("./identitySession.js");
      await getIdentitySession(true);
    } catch (error) {
      log.warn("revenuecat", "Could not refresh protected identity after Pro entitlement", {
        error: error instanceof Error ? error.message : "unknown",
      });
    }
  })().finally(() => {
    entitlementIdentityRefreshPromise = null;
  });

  return entitlementIdentityRefreshPromise;
}

async function applyCustomerInfo(customerInfo) {
  const normalizedCustomerInfo = unwrapCustomerInfo(customerInfo);
  cacheRevenueCatIdentity(normalizedCustomerInfo);
  const entitlement = getEntitlementInfo(normalizedCustomerInfo);
  if (entitlement?.verification === RC_VERIFICATION_FAILED) {
    log.warn("revenuecat", "Entitlement verification failed");
  }

  if (entitlement) {
    // Detect lifetime (non-consumable) purchases — they have no expirationDate
    const isLifetime = !entitlement.expirationDate || entitlement.productIdentifier?.includes("lifetime");
    const purchaseDate = resolveEntitlementPurchaseDate(entitlement);
    await activatePro(
      entitlement.productIdentifier || "com.catalystcash.pro.rc",
      isLifetime ? 36500 : 3650,
      {
        isLifetime,
        purchaseDate,
        expiresAt: entitlement.expirationDate || null,
      },
    );
    await refreshProtectedIdentityAfterEntitlement();

    // Confirm any pending referral now that we have a verified purchase
    try {
      const { confirmReferral } = await import("./referral.js");
      await confirmReferral();
    } catch { /* referral confirmation is best-effort */ }

    return true;
  }

  await deactivatePro();
  return false;
}

async function applyE2ERevenueCatResult(result) {
  if (result === undefined) return undefined;
  if (result === null || typeof result === "boolean") return result;
  if (result?.customerInfo) return applyCustomerInfo(result.customerInfo);
  if (result?.entitlements) return applyCustomerInfo(result);
  return Boolean(result);
}

async function runE2ERevenueCatMock(action, payload = {}) {
  const mock = getE2ERevenueCatMock();
  const handler = mock && typeof mock[action] === "function" ? mock[action] : null;
  if (!handler) return undefined;
  return applyE2ERevenueCatResult(await handler({
    entitlementId: ENTITLEMENT_ID,
    productIds: PLAN_PRODUCT_IDS,
    ...payload,
  }));
}

export async function getRevenueCatAppUserId() {
  if (!isNative) return null;
  if (!getRevenueCatApiKey()) return null;
  if (!revenueCatConfigured) return cachedRevenueCatAppUserId;
  if (cachedRevenueCatAppUserId) return cachedRevenueCatAppUserId;

  try {
    const { appUserID } = await withRevenueCatTimeout(
      () => Purchases.getAppUserID(),
      "RevenueCat getAppUserID"
    );
    if (appUserID) {
      cachedRevenueCatAppUserId = appUserID;
      return appUserID;
    }
  } catch {
    log.warn("revenuecat", "Could not fetch RevenueCat app user ID");
  }

  return cachedRevenueCatAppUserId;
}

/**
 * Moves RevenueCat from an anonymous platform identity to Catalyst's durable actor id.
 *
 * This is the subscription portability bridge for future Mac/Android/Windows work:
 * purchases remain managed by RevenueCat, while the app-level customer identity is
 * stable across devices and stores once the backend has issued a protected actor.
 */
export async function syncRevenueCatIdentityWithActor(identitySession) {
  if (!isNative) return { synced: false, changed: false, appUserId: null, reason: "not-native" };
  if (!getRevenueCatApiKey()) return { synced: false, changed: false, appUserId: null, reason: "missing-api-key" };

  const targetAppUserId = getStableRevenueCatAppUserId(identitySession?.actorId || identitySession?.userId);
  if (!targetAppUserId) return { synced: false, changed: false, appUserId: null, reason: "missing-actor" };

  if (!revenueCatConfigured) {
    await initRevenueCat();
  }
  if (!revenueCatConfigured) {
    return { synced: false, changed: false, appUserId: null, reason: "not-configured" };
  }

  const currentAppUserId = await getRevenueCatAppUserId().catch(() => null);
  if (currentAppUserId === targetAppUserId) {
    return { synced: true, changed: false, appUserId: targetAppUserId, reason: "already-current" };
  }

  try {
    const loginResult = await withRevenueCatTimeout(
      () => Purchases.logIn({ appUserID: targetAppUserId }),
      "RevenueCat logIn"
    );
    cacheRevenueCatIdentity(loginResult?.customerInfo, targetAppUserId);
    await applyCustomerInfo(loginResult?.customerInfo);
    // logIn creates/switches the RC subscriber — re-assert the Amplitude join on the new identity.
    await syncAmplitudeDeviceAttribute();
    return {
      synced: true,
      changed: currentAppUserId !== targetAppUserId,
      appUserId: targetAppUserId,
      reason: "logged-in",
    };
  } catch (error) {
    log.warn("revenuecat", "Could not bind RevenueCat to Catalyst actor", {
      error: error instanceof Error ? error.message : "unknown",
    });
    return {
      synced: false,
      changed: false,
      appUserId: currentAppUserId || null,
      reason: "login-failed",
    };
  }
}

/**
 * Sync local state with RevenueCat's latest entitlement status
 */
export async function syncProStatus() {
  if (!isNative) return false;
  if (!getRevenueCatApiKey()) return false;
  if (!revenueCatConfigured) return false;

  try {
    const { customerInfo } = await withRevenueCatTimeout(
      () => Purchases.getCustomerInfo(),
      "RevenueCat getCustomerInfo"
    );
    await getRevenueCatAppUserId();
    return applyCustomerInfo(customerInfo);
  } catch {
    log.error("revenuecat", "Error syncing Pro status");
    return false;
  }
}

/**
 * Initializes the RevenueCat SDK and sets up the listener for purchase updates.
 * Call this once on app boot from App.jsx or similar.
 */
export async function initRevenueCat() {
  if (!isNative) return;
  if (revenueCatConfigured) return;
  if (revenueCatInitPromise) {
    await revenueCatInitPromise;
    return;
  }

  revenueCatInitPromise = (async () => {
    try {
    const apiKey = getRevenueCatApiKey();
    if (!apiKey) {
      log.info("revenuecat", "RevenueCat not configured; skipping initialization");
      return;
    }
    await withRevenueCatTimeout(
      () => Purchases.setLogLevel({ level: LOG_LEVEL.WARN }),
      "RevenueCat setLogLevel"
    );
    await withRevenueCatTimeout(
      () =>
        Purchases.configure({
          apiKey,
          entitlementVerificationMode: RC_ENTITLEMENT_VERIFICATION_MODE,
        }),
      "RevenueCat configure"
    );
    revenueCatConfigured = true;
    await getRevenueCatAppUserId();
    await syncAmplitudeDeviceAttribute();

    // Listen for real-time changes to the customer's purchase status
    if (customerInfoListenerId) {
      await Purchases.removeCustomerInfoUpdateListener({ listenerToRemove: customerInfoListenerId }).catch(() => {});
      customerInfoListenerId = null;
    }
    customerInfoListenerId = await Purchases.addCustomerInfoUpdateListener(async customerInfo => {
      await applyCustomerInfo(customerInfo);
    });

    // Sync state on boot
    await syncProStatus();
  } catch (error) {
    revenueCatConfigured = false;
    customerInfoListenerId = null;
    log.error("revenuecat", "Failed to initialize RevenueCat", {
      error: error instanceof Error ? error.message : "unknown",
    });
  } finally {
    revenueCatInitPromise = null;
  }
  })();

  await revenueCatInitPromise;
}

/**
 * Legacy entry point kept for older callers. Catalyst Cash uses its own paywall
 * so customers can choose monthly, annual, or lifetime consistently.
 */
export async function presentPaywall() {
  if (!isNative) {
    void log.info("revenuecat", "Paywall unavailable on web — falling back to simple web paywall");
    return null; // Signals the caller to show the web UI fallback
  }
  if (!getRevenueCatApiKey()) {
    showToastError("Purchases are not configured in this build.");
    return false;
  }

  return await syncProStatus();
}

export async function getAvailableProPlans() {
  const e2ePlans = getE2ERevenueCatMock()?.availablePlans;
  if (Array.isArray(e2ePlans) && e2ePlans.length) {
    return sortPlans(e2ePlans);
  }
  if (!isNative) return ["monthly", "yearly", "lifetime"];
  if (!getRevenueCatApiKey()) return ["monthly", "yearly", "lifetime"];

  if (!revenueCatConfigured) {
    await initRevenueCat();
  }

  if (!revenueCatConfigured) return ["monthly"];

  const plans = [];
  try {
    const offerings = await withRevenueCatTimeout(
      () => Purchases.getOfferings(),
      "RevenueCat getOfferings"
    );
    for (const plan of collectOfferingPlans(offerings?.current || null)) addPlan(plans, plan);
  } catch (error) {
    log.warn("revenuecat", "Could not resolve available Pro plans", {
      error: error instanceof Error ? error.message : "unknown",
    });
  }

  try {
    const productsByPlan = await getStoreProductsByPlan();
    for (const plan of productsByPlan.keys()) addPlan(plans, plan);
  } catch (error) {
    log.warn("revenuecat", "Could not resolve direct StoreKit products", {
      error: error instanceof Error ? error.message : "unknown",
    });
  }

  return plans.length ? sortPlans(plans) : ["monthly"];
}

async function getCurrentOfferingForPurchase() {
  try {
    const offerings = await withRevenueCatTimeout(
      () => Purchases.getOfferings(),
      "RevenueCat getOfferings"
    );
    return offerings?.current || null;
  } catch (error) {
    log.warn("revenuecat", "Could not resolve RevenueCat offering for purchase", {
      error: error instanceof Error ? error.message : "unknown",
    });
    return null;
  }
}

export async function purchaseProPlan(plan = "monthly") {
  const e2eResult = await runE2ERevenueCatMock("purchaseProPlan", { plan });
  if (e2eResult !== undefined) return e2eResult;

  if (!isNative) return null;
  if (!getRevenueCatApiKey()) {
    showToastError("Purchases are not configured in this build.");
    return false;
  }

  if (!revenueCatConfigured) {
    await initRevenueCat();
  }

  try {
    const alreadyActive = await syncProStatus().catch(() => false);
    if (alreadyActive) {
      return true;
    }

    const currentOffering = await getCurrentOfferingForPurchase();
    const selectedPackage = getPreferredPackageForPlan(currentOffering, plan);

    if (!selectedPackage) {
      try {
        const productsByPlan = await getStoreProductsByPlan();
        const selectedProduct = productsByPlan.get(plan);
        if (selectedProduct && typeof Purchases.purchaseStoreProduct === "function") {
          log.info("revenuecat", `Purchasing ${plan} through direct StoreKit product fallback`);
          const purchaseResult = await Purchases.purchaseStoreProduct({ product: selectedProduct });
          const purchased = await applyCustomerInfo(purchaseResult?.customerInfo);
          if (purchased) return true;
          await new Promise(r => setTimeout(r, 400));
          return await syncProStatus();
        }
      } catch (error) {
        log.warn("revenuecat", `Could not purchase ${plan} through direct StoreKit product fallback`, {
          error: error instanceof Error ? error.message : "unknown",
        });
      }

      log.warn("revenuecat", `No ${plan} package or StoreKit product found`);
      showToastError("That Pro plan is not available from Apple yet. Try again after the store finishes updating.");
      return false;
    }

    const purchaseResult = await Purchases.purchasePackage({ aPackage: selectedPackage });

    const purchased = await applyCustomerInfo(purchaseResult?.customerInfo);
    if (purchased) {
      return true;
    }

    await new Promise(r => setTimeout(r, 400));
    return await syncProStatus();
  } catch (error) {
    log.error("revenuecat", "Error purchasing selected Pro plan", {
      error: error instanceof Error ? error.message : "unknown",
      plan,
    });
    if (isRevenueCatError(error) && error.code === PURCHASES_ERROR_CODE.PURCHASE_CANCELLED_ERROR) {
      return false;
    }
    if (isRevenueCatError(error) && error.code === PURCHASES_ERROR_CODE.PRODUCT_ALREADY_PURCHASED_ERROR) {
      const restored = await restorePurchases().catch(() => false);
      if (restored) {
        return true;
      }
    }
    const recovered = await syncProStatus().catch(() => false);
    if (recovered) {
      return true;
    }
    showToastError("Purchase could not start. Check that this build was synced with the RevenueCat iOS key and App Store products.");
    return false;
  }
}

export async function presentReferralOfferCode({ code, redeemUrl } = {}) {
  const normalizedCode = String(code || "").trim();
  if (!normalizedCode) return { ok: false, method: "none" };

  const e2eResult = await runE2ERevenueCatMock("presentReferralOfferCode", {
    code: normalizedCode,
    redeemUrl,
  });
  if (e2eResult !== undefined) return { ok: Boolean(e2eResult), method: "mock" };

  const finalRedeemUrl = buildReferralOfferRedeemUrl(normalizedCode, redeemUrl);
  const copied = await copyTextToClipboard(normalizedCode).catch(() => false);
  if (copied && typeof window !== "undefined") {
    window.toast?.info?.("Offer code copied. Paste it if Apple asks.");
  }

  if (isNative && getRevenueCatApiKey() && typeof Purchases.presentCodeRedemptionSheet === "function") {
    if (!revenueCatConfigured) {
      await initRevenueCat();
    }
    if (revenueCatConfigured) {
      try {
        await withRevenueCatTimeout(
          () => Purchases.presentCodeRedemptionSheet(),
          "RevenueCat code redemption"
        );
        await new Promise(r => setTimeout(r, 400));
        void syncProStatus().catch(() => false);
        return { ok: true, method: "sheet" };
      } catch (error) {
        log.warn("revenuecat", "RevenueCat code redemption sheet unavailable", {
          error: error instanceof Error ? error.message : "unknown",
        });
      }
    }
  }

  if (await openReferralOfferRedeemUrl(finalRedeemUrl)) {
    return { ok: true, method: "url" };
  }

  showToastError("Could not open Apple's code redemption screen.");
  return { ok: false, method: "none" };
}

/**
 * Prompts RevenueCat to restore purchases and updates local state.
 */
export async function restorePurchases() {
  const e2eResult = await runE2ERevenueCatMock("restorePurchases");
  if (e2eResult !== undefined) return e2eResult;

  if (!isNative) return null; // Web fallback — no IAP available
  if (!getRevenueCatApiKey()) return false;

  try {
    const { customerInfo } = await withRevenueCatTimeout(
      () => Purchases.restorePurchases(),
      "RevenueCat restorePurchases"
    );
    return applyCustomerInfo(customerInfo);
  } catch {
    log.error("revenuecat", "Error restoring purchases");
    const recovered = await syncProStatus().catch(() => false);
    if (recovered) {
      return true;
    }
    return false;
  }
}

/**
 * Presents the RevenueCat Customer Center for self-service subscription management.
 * If running on web, it does nothing or logs a warning.
 */
export async function presentCustomerCenter() {
  if (!isNative) {
    void log.info("revenuecat", "Customer Center unavailable on web");
    showToastError("Subscription management is only available in the iOS app.");
    return;
  }

  try {
    await openAppleSubscriptionManagement();
    return;
  } catch (browserError) {
    log.warn("revenuecat", "Subscription management browser handoff failed", {
      error: browserError instanceof Error ? browserError.message : "unknown",
    });
  }

  if (fallbackToAppleSubscriptionsUrl()) {
    return;
  }

  showToastError("Could not open subscriptions. Go to iOS Settings > Apple ID > Subscriptions.");
}
