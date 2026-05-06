  import { Browser } from "@capacitor/browser";
  import { Capacitor } from "@capacitor/core";
  import { LOG_LEVEL,Purchases,PURCHASES_ERROR_CODE } from "@revenuecat/purchases-capacitor";
  import { log } from "./logger.js";
  import { activatePro,deactivatePro } from "./subscription.js";

const ENTITLEMENT_ID = "Catalyst Cash Pro";
const APPLE_SUBSCRIPTIONS_URL = "https://apps.apple.com/account/subscriptions";
const APPLE_SUBSCRIPTIONS_NATIVE_URL = "itms-apps://apps.apple.com/account/subscriptions";
const RC_ENTITLEMENT_VERIFICATION_MODE = "INFORMATIONAL";
const RC_VERIFICATION_FAILED = "FAILED";
const REVENUECAT_TIMEOUT_MS = 1500;
const CATALYST_RC_USER_PREFIX = "cc_";

function getRevenueCatApiKey() {
  return String(import.meta.env.VITE_REVENUECAT_KEY || "").trim() || null;
}

// We keep a local cache of whether we are running on native iOS
const isNative = Capacitor.isNativePlatform() && Capacitor.getPlatform() === "ios";
let cachedRevenueCatAppUserId = null;
let revenueCatUiPromise = null;
let revenueCatConfigured = false;
let revenueCatInitPromise = null;
let customerInfoListenerId = null;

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

async function getRevenueCatUI() {
  if (!revenueCatUiPromise) {
    revenueCatUiPromise = import("@revenuecat/purchases-capacitor-ui").then(mod => mod.RevenueCatUI).catch(() => null);
  }
  return revenueCatUiPromise;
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
 * Presents the native paywall if the user does NOT have the Pro entitlement.
 * Returns true if they bought it/already had it, false if they cancelled/errored.
 */
export async function presentPaywall() {
  if (!isNative) {
    void log.info("revenuecat", "Paywall unavailable on web — falling back to simple web paywall");
    return null; // Signals the caller to show the web UI fallback
  }
  if (!getRevenueCatApiKey()) {
    if (window.toast) window.toast.error("Purchases are not configured in this build.");
    return false;
  }

  try {
    const RevenueCatUI = await getRevenueCatUI();
    if (!RevenueCatUI) {
      throw new Error("RevenueCat UI module unavailable");
    }
    await RevenueCatUI.presentPaywallIfNeeded({
      requiredEntitlementIdentifier: ENTITLEMENT_ID,
    });

    // Wait briefly for purchase flow to potentially resolve and trigger the listener
    await new Promise(r => setTimeout(r, 500));

    return await syncProStatus();
  } catch {
    log.error("revenuecat", "Error presenting paywall");
    if (window.toast) window.toast.error("Purchases are not configured yet. Check RevenueCat offerings.");
    return false;
  }
}

function getPreferredPackageForPlan(offering, plan = "monthly") {
  if (!offering) return null;
  if (plan === "lifetime") return offering.lifetime || null;
  return plan === "yearly" ? (offering.annual || null) : (offering.monthly || null);
}

export async function getAvailableProPlans() {
  if (!isNative) return ["monthly"];
  if (!getRevenueCatApiKey()) return ["monthly"];

  if (!revenueCatConfigured) {
    await initRevenueCat();
  }

  if (!revenueCatConfigured) return ["monthly"];

  try {
    const offerings = await withRevenueCatTimeout(
      () => Purchases.getOfferings(),
      "RevenueCat getOfferings"
    );
    const current = offerings?.current || null;
    const plans = [];
    if (current?.monthly) plans.push("monthly");
    if (current?.annual) plans.push("yearly");
    if (current?.lifetime) plans.push("lifetime");
    return plans.length ? plans : ["monthly"];
  } catch (error) {
    log.warn("revenuecat", "Could not resolve available Pro plans", {
      error: error instanceof Error ? error.message : "unknown",
    });
    return ["monthly"];
  }
}

export async function purchaseProPlan(plan = "monthly") {
  if (!isNative) return null;
  if (!getRevenueCatApiKey()) {
    if (window.toast) window.toast.error("Purchases are not configured in this build.");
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

    const offerings = await withRevenueCatTimeout(
      () => Purchases.getOfferings(),
      "RevenueCat getOfferings"
    );
    const selectedPackage = getPreferredPackageForPlan(offerings?.current || null, plan);

    if (!selectedPackage) {
      const monthlyPackage = getPreferredPackageForPlan(offerings?.current || null, "monthly");
      if (plan !== "monthly" && monthlyPackage) {
        log.warn("revenuecat", `No ${plan} package found in current offering, using monthly package`);
        const purchaseResult = await withRevenueCatTimeout(
          () => Purchases.purchasePackage({ aPackage: monthlyPackage }),
          "RevenueCat purchase monthly package"
        );
        const purchased = await applyCustomerInfo(purchaseResult?.customerInfo);
        if (purchased) return true;
        await new Promise(r => setTimeout(r, 400));
        return await syncProStatus();
      }

      log.warn("revenuecat", `No ${plan} package found in current offering, falling back to native paywall`);
      return presentPaywall();
    }

    const purchaseResult = await withRevenueCatTimeout(
      () => Purchases.purchasePackage({ aPackage: selectedPackage }),
      `RevenueCat purchase ${plan} package`
    );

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
    if (window.toast) window.toast.error("Purchase did not complete.");
    return false;
  }
}

/**
 * Prompts RevenueCat to restore purchases and updates local state.
 */
export async function restorePurchases() {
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
    if (window.toast) window.toast.error("Subscription management is only available in the iOS app.");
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

  if (window.toast)
    window.toast.error("Could not open subscriptions. Go to iOS Settings > Apple ID > Subscriptions.");
}
