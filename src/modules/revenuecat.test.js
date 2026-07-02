import { afterEach, describe, expect, it, vi } from "vitest";

const IAP_PRODUCTS = {
  monthly: "com.catalystcash.pro.monthly.v2",
  yearly: "com.catalystcash.pro.annual.v2",
  lifetime: "com.catalystcash.pro.lifetime.v2",
};
const INTRO_ELIGIBILITY_STATUS = {
  INTRO_ELIGIBILITY_STATUS_UNKNOWN: 0,
  INTRO_ELIGIBILITY_STATUS_INELIGIBLE: 1,
  INTRO_ELIGIBILITY_STATUS_ELIGIBLE: 2,
  INTRO_ELIGIBILITY_STATUS_NO_INTRO_OFFER_EXISTS: 3,
};

function storeProduct(plan, overrides = {}) {
  const isLifetime = plan === "lifetime";
  const defaults = {
    identifier: IAP_PRODUCTS[plan],
    title: `Catalyst Cash Pro ${plan === "yearly" ? "Annual" : plan[0].toUpperCase() + plan.slice(1)}`,
    price: plan === "monthly" ? 12.99 : plan === "yearly" ? 119.99 : 249.99,
    priceString: plan === "monthly" ? "$12.99" : plan === "yearly" ? "$119.99" : "$249.99",
    currencyCode: "USD",
    subscriptionPeriod: isLifetime ? null : plan === "monthly" ? "P1M" : "P1Y",
    pricePerWeekString: null,
    pricePerMonthString: plan === "yearly" ? "$10.00" : null,
    pricePerYearString: null,
    introPrice: null,
    productCategory: isLifetime ? "NON_SUBSCRIPTION" : "SUBSCRIPTION",
    productType: isLifetime ? "NON_CONSUMABLE" : "AUTO_RENEWABLE_SUBSCRIPTION",
  };
  return { ...defaults, ...overrides };
}

async function loadRevenueCatModule(overrides = {}) {
  vi.resetModules();

  const purchases = {
    getAppUserID: vi.fn(async () => ({ appUserID: "$RCAnonymousID:test" })),
    getCustomerInfo: vi.fn(async () => ({ customerInfo: { entitlements: { active: {} } } })),
    getOfferings: vi.fn(async () => ({
      current: {
        monthly: { identifier: "$rc_monthly", product: { identifier: "com.catalystcash.pro.monthly.v2" } },
        annual: { identifier: "$rc_annual", product: { identifier: "com.catalystcash.pro.annual.v2" } },
      },
    })),
    getProducts: vi.fn(async () => ({
      products: [
        { identifier: IAP_PRODUCTS.monthly },
        { identifier: IAP_PRODUCTS.yearly },
      ],
    })),
    purchasePackage: vi.fn(async () => ({ customerInfo: { entitlements: { active: {} } } })),
    purchaseStoreProduct: vi.fn(async () => ({ customerInfo: { entitlements: { active: {} } } })),
    checkTrialOrIntroductoryPriceEligibility: vi.fn(async ({ productIdentifiers }) => Object.fromEntries(
      productIdentifiers.map(productId => [productId, { status: INTRO_ELIGIBILITY_STATUS.INTRO_ELIGIBILITY_STATUS_NO_INTRO_OFFER_EXISTS }]),
    )),
    setLogLevel: vi.fn(async () => undefined),
    configure: vi.fn(async () => undefined),
    logIn: vi.fn(async ({ appUserID }) => ({
      customerInfo: {
        appUserId: appUserID,
        originalAppUserId: "$RCAnonymousID:test",
        entitlements: { active: {} },
      },
    })),
    addCustomerInfoUpdateListener: vi.fn(async () => "listener_1"),
    removeCustomerInfoUpdateListener: vi.fn(async () => ({ wasRemoved: true })),
    restorePurchases: vi.fn(async () => ({ customerInfo: { entitlements: { active: {} } } })),
  };
  Object.assign(purchases, overrides.purchases || {});
  const activatePro = vi.fn(async () => true);
  const deactivatePro = vi.fn(async () => true);
  const browserOpen = vi.fn(async () => undefined);
  const getIdentitySession = vi.fn(async () => ({
    actorId: "actor_test_123",
    token: "identity-token",
    expiresAt: "2099-01-01T00:00:00.000Z",
  }));

  vi.doMock("@capacitor/core", () => ({
    Capacitor: {
      isNativePlatform: () => true,
      getPlatform: () => "ios",
    },
  }));

  vi.doMock("@capacitor/browser", () => ({
    Browser: {
      open: browserOpen,
    },
  }));

  vi.doMock("@revenuecat/purchases-capacitor", () => ({
    INTRO_ELIGIBILITY_STATUS,
    LOG_LEVEL: { WARN: "WARN" },
    PURCHASES_ERROR_CODE: {
      PURCHASE_CANCELLED_ERROR: "1",
      PRODUCT_ALREADY_PURCHASED_ERROR: "6",
    },
    Purchases: purchases,
  }));

  vi.doMock("./logger.js", () => ({
    log: {
      warn: vi.fn(),
      info: vi.fn(),
      error: vi.fn(),
    },
  }));

  vi.doMock("./subscription.js", () => ({
    activatePro,
    deactivatePro,
    IAP_PRODUCTS,
  }));

  vi.doMock("./identitySession.js", () => ({
    getIdentitySession,
  }));

  vi.stubEnv("VITE_REVENUECAT_KEY", "test_rc_key");

  const mod = await import("./revenuecat.js");
  return { mod, purchases, activatePro, deactivatePro, browserOpen, getIdentitySession };
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.resetModules();
});

describe("revenuecat", () => {
  it("does not call native RevenueCat getters before configuration succeeds", async () => {
    const { mod, purchases } = await loadRevenueCatModule();

    await expect(mod.getRevenueCatAppUserId()).resolves.toBeNull();
    await expect(mod.syncProStatus()).resolves.toBe(false);

    expect(purchases.getAppUserID).not.toHaveBeenCalled();
    expect(purchases.getCustomerInfo).not.toHaveBeenCalled();
  });

  it("fetches identity and customer info after initialization", async () => {
    const { mod, purchases, deactivatePro } = await loadRevenueCatModule();

    await mod.initRevenueCat();
    await expect(mod.getRevenueCatAppUserId()).resolves.toBe("$RCAnonymousID:test");
    await expect(mod.syncProStatus()).resolves.toBe(false);

    expect(purchases.configure).toHaveBeenCalledTimes(1);
    expect(purchases.getAppUserID).toHaveBeenCalled();
    expect(purchases.getCustomerInfo).toHaveBeenCalled();
    expect(purchases.addCustomerInfoUpdateListener).toHaveBeenCalledTimes(1);
    expect(deactivatePro).toHaveBeenCalled();
  });

  it("enables AdServices attribution token collection after configure, and swallows its failures", async () => {
    const enableAdServices = vi.fn(async () => undefined);
    const { mod, purchases } = await loadRevenueCatModule({
      purchases: { enableAdServicesAttributionTokenCollection: enableAdServices },
    });

    await mod.initRevenueCat();

    expect(purchases.configure).toHaveBeenCalledTimes(1);
    expect(enableAdServices).toHaveBeenCalledTimes(1);
    expect(purchases.configure.mock.invocationCallOrder[0]).toBeLessThan(enableAdServices.mock.invocationCallOrder[0]);
  });

  it("keeps initialization healthy when AdServices token collection rejects or is unsupported", async () => {
    const enableAdServices = vi.fn(async () => {
      throw new Error("AdServices unavailable");
    });
    const failing = await loadRevenueCatModule({
      purchases: { enableAdServicesAttributionTokenCollection: enableAdServices },
    });
    await failing.mod.initRevenueCat();
    expect(enableAdServices).toHaveBeenCalledTimes(1);
    expect(failing.purchases.addCustomerInfoUpdateListener).toHaveBeenCalledTimes(1);
    await expect(failing.mod.syncProStatus()).resolves.toBe(false);

    vi.resetModules();

    // Older SDK/mocks without the method: init must not throw or stall.
    const legacy = await loadRevenueCatModule();
    await legacy.mod.initRevenueCat();
    expect(legacy.purchases.addCustomerInfoUpdateListener).toHaveBeenCalledTimes(1);
  });

  it("does not reconfigure or register duplicate listeners after initialization", async () => {
    const { mod, purchases } = await loadRevenueCatModule();

    await mod.initRevenueCat();
    await mod.initRevenueCat();

    expect(purchases.configure).toHaveBeenCalledTimes(1);
    expect(purchases.addCustomerInfoUpdateListener).toHaveBeenCalledTimes(1);
    expect(purchases.removeCustomerInfoUpdateListener).not.toHaveBeenCalled();
  });

  it("logs RevenueCat into the stable Catalyst actor id for cross-device entitlement continuity", async () => {
    const { mod, purchases } = await loadRevenueCatModule();

    await mod.initRevenueCat();

    await expect(mod.syncRevenueCatIdentityWithActor({ actorId: "actor_test_123" })).resolves.toMatchObject({
      synced: true,
      changed: true,
      appUserId: "cc_actor_test_123",
    });

    expect(purchases.logIn).toHaveBeenCalledWith({ appUserID: "cc_actor_test_123" });
    await expect(mod.getRevenueCatAppUserId()).resolves.toBe("cc_actor_test_123");
  });

  it("sanitizes actor ids before using them as RevenueCat app user ids", async () => {
    const { mod, purchases } = await loadRevenueCatModule();

    await mod.initRevenueCat();
    await mod.syncRevenueCatIdentityWithActor({ actorId: "actor:test/user" });

    expect(purchases.logIn).toHaveBeenCalledWith({ appUserID: "cc_actor_test_user" });
  });

  it("purchases the selected yearly package when requested", async () => {
    const { mod, purchases } = await loadRevenueCatModule();

    await mod.initRevenueCat();
    await mod.purchaseProPlan("yearly");

    expect(purchases.getOfferings).toHaveBeenCalled();
    expect(purchases.purchasePackage).toHaveBeenCalledWith({
      aPackage: expect.objectContaining({ identifier: "$rc_annual" }),
    });
  });

  it("resolves localized package metadata, direct StoreKit fallback, and eligible intro state", async () => {
    const monthly = storeProduct("monthly", { price: 11.99, priceString: "11,99 €", currencyCode: "EUR" });
    const annual = storeProduct("yearly", {
      price: 99.99,
      priceString: "99,99 €",
      currencyCode: "EUR",
      pricePerMonthString: "8,33 €",
      introPrice: {
        price: 0,
        priceString: "0,00 €",
        cycles: 1,
        period: "P1W",
        periodUnit: "WEEK",
        periodNumberOfUnits: 1,
      },
    });
    const lifetime = storeProduct("lifetime", { price: 229.99, priceString: "229,99 €", currencyCode: "EUR" });
    const { mod, purchases } = await loadRevenueCatModule({
      purchases: {
        getOfferings: vi.fn(async () => ({
          current: {
            monthly: { identifier: "$rc_monthly", offeringIdentifier: "current", product: monthly },
            annual: { identifier: "$rc_annual", offeringIdentifier: "current", product: annual },
          },
        })),
        getProducts: vi.fn(async () => ({ products: [monthly, annual, lifetime] })),
        checkTrialOrIntroductoryPriceEligibility: vi.fn(async () => ({
          [IAP_PRODUCTS.monthly]: { status: INTRO_ELIGIBILITY_STATUS.INTRO_ELIGIBILITY_STATUS_NO_INTRO_OFFER_EXISTS },
          [IAP_PRODUCTS.yearly]: { status: INTRO_ELIGIBILITY_STATUS.INTRO_ELIGIBILITY_STATUS_ELIGIBLE },
        })),
      },
    });

    await mod.initRevenueCat();
    const result = await mod.getProPurchaseOptions();

    expect(result.status).toBe("ready");
    expect(result.options).toHaveLength(3);
    expect(result.options.find(option => option.plan === "yearly")).toMatchObject({
      source: "package",
      packageIdentifier: "$rc_annual",
      offeringIdentifier: "current",
      introEligibilityStatus: "eligible",
      product: {
        identifier: IAP_PRODUCTS.yearly,
        price: 99.99,
        priceString: "99,99 €",
        currencyCode: "EUR",
        subscriptionPeriod: "P1Y",
        introPrice: { price: 0, period: "P1W" },
      },
    });
    expect(result.options.find(option => option.plan === "lifetime")).toMatchObject({
      source: "store_product",
      product: { identifier: IAP_PRODUCTS.lifetime, productType: "NON_CONSUMABLE" },
    });
    expect(purchases.checkTrialOrIntroductoryPriceEligibility).toHaveBeenCalledWith({
      productIdentifiers: [IAP_PRODUCTS.yearly, IAP_PRODUCTS.monthly],
    });
  });

  it("fails closed for incomplete StoreKit display metadata", async () => {
    const incompleteAnnual = storeProduct("yearly", { priceString: "" });
    const { mod } = await loadRevenueCatModule({
      purchases: {
        getOfferings: vi.fn(async () => ({
          current: { annual: { identifier: "$rc_annual", product: incompleteAnnual } },
        })),
        getProducts: vi.fn(async () => ({ products: [] })),
      },
    });

    await mod.initRevenueCat();
    await expect(mod.getProPurchaseOptions()).resolves.toEqual({ status: "unavailable", options: [] });
  });

  it("treats failed introductory eligibility as unknown", async () => {
    const annual = storeProduct("yearly", {
      introPrice: { price: 0, priceString: "$0.00", cycles: 1, period: "P1W", periodUnit: "WEEK", periodNumberOfUnits: 1 },
    });
    const { mod } = await loadRevenueCatModule({
      purchases: {
        getOfferings: vi.fn(async () => ({ current: { annual: { identifier: "$rc_annual", product: annual } } })),
        getProducts: vi.fn(async () => ({ products: [] })),
        checkTrialOrIntroductoryPriceEligibility: vi.fn(async () => {
          throw new Error("eligibility unavailable");
        }),
      },
    });

    await mod.initRevenueCat();
    const result = await mod.getProPurchaseOptions();
    expect(result.options[0]).toMatchObject({ plan: "yearly", introEligibilityStatus: "unknown" });
  });

  it("purchases the exact retained package after its product metadata re-checks", async () => {
    const annual = storeProduct("yearly");
    const annualPackage = { identifier: "$rc_annual", offeringIdentifier: "current", product: annual };
    const activeCustomerInfo = {
      entitlements: { active: { "Catalyst Cash Pro": { productIdentifier: IAP_PRODUCTS.yearly, expirationDate: "2099-01-01T00:00:00.000Z" } } },
    };
    const { mod, purchases } = await loadRevenueCatModule({
      purchases: {
        getOfferings: vi.fn(async () => ({ current: { annual: annualPackage } })),
        getProducts: vi.fn(async () => ({ products: [] })),
        purchasePackage: vi.fn(async () => ({ customerInfo: activeCustomerInfo })),
      },
    });

    await mod.initRevenueCat();
    const result = await mod.getProPurchaseOptions();
    const option = result.options.find(item => item.plan === "yearly");

    await expect(mod.purchaseProPlan({
      plan: option.plan,
      purchaseToken: option.purchaseToken,
      productId: option.product.identifier,
    })).resolves.toBe(true);
    expect(purchases.purchasePackage).toHaveBeenCalledWith({ aPackage: annualPackage });
  });

  it("purchases the exact retained direct StoreKit product after its metadata re-checks", async () => {
    const annual = storeProduct("yearly");
    const activeCustomerInfo = {
      entitlements: { active: { "Catalyst Cash Pro": { productIdentifier: IAP_PRODUCTS.yearly, expirationDate: "2099-01-01T00:00:00.000Z" } } },
    };
    const { mod, purchases } = await loadRevenueCatModule({
      purchases: {
        getOfferings: vi.fn(async () => ({ current: null })),
        getProducts: vi.fn(async () => ({ products: [annual] })),
        purchaseStoreProduct: vi.fn(async () => ({ customerInfo: activeCustomerInfo })),
      },
    });

    await mod.initRevenueCat();
    const result = await mod.getProPurchaseOptions();
    const option = result.options.find(item => item.plan === "yearly");

    await expect(mod.purchaseProPlan({
      plan: option.plan,
      purchaseToken: option.purchaseToken,
      productId: option.product.identifier,
    })).resolves.toBe(true);
    expect(purchases.purchaseStoreProduct).toHaveBeenCalledWith({ product: annual });
  });

  it("refreshes without purchasing when the displayed package changes before purchase", async () => {
    const displayedAnnual = storeProduct("yearly");
    const changedAnnual = storeProduct("yearly", { identifier: "com.catalystcash.pro.annual.changed", price: 109.99, priceString: "$109.99" });
    const getOfferings = vi.fn()
      .mockResolvedValueOnce({ current: { annual: { identifier: "$rc_annual", product: displayedAnnual } } })
      .mockResolvedValueOnce({ current: { annual: { identifier: "$rc_annual", product: changedAnnual } } });
    const { mod, purchases } = await loadRevenueCatModule({
      purchases: {
        getOfferings,
        getProducts: vi.fn(async () => ({ products: [] })),
      },
    });

    await mod.initRevenueCat();
    const result = await mod.getProPurchaseOptions();
    const option = result.options.find(item => item.plan === "yearly");

    await expect(mod.purchaseProPlan({
      plan: option.plan,
      purchaseToken: option.purchaseToken,
      productId: option.product.identifier,
    })).resolves.toEqual({ status: "pricing_changed" });
    expect(purchases.purchasePackage).not.toHaveBeenCalled();
    expect(purchases.purchaseStoreProduct).not.toHaveBeenCalled();
  });

  it("shows annual and lifetime when direct StoreKit products are available outside the current offering", async () => {
    const { mod } = await loadRevenueCatModule({
      purchases: {
        getOfferings: vi.fn(async () => ({
          current: {
            monthly: { identifier: "$rc_monthly", product: { identifier: IAP_PRODUCTS.monthly } },
          },
        })),
        getProducts: vi.fn(async () => ({
          products: [
            { identifier: IAP_PRODUCTS.monthly },
            { identifier: IAP_PRODUCTS.yearly },
            { identifier: IAP_PRODUCTS.lifetime },
          ],
        })),
      },
    });

    await mod.initRevenueCat();

    await expect(mod.getAvailableProPlans()).resolves.toEqual(["yearly", "monthly", "lifetime"]);
  });

  it("purchases the selected yearly direct StoreKit product when the offering omits that package", async () => {
    const { mod, purchases } = await loadRevenueCatModule({
      purchases: {
        getOfferings: vi.fn(async () => ({
          current: {
            monthly: { identifier: "$rc_monthly", product: { identifier: IAP_PRODUCTS.monthly } },
          },
        })),
        getProducts: vi.fn(async () => ({
          products: [{ identifier: IAP_PRODUCTS.yearly }],
        })),
      },
    });

    await mod.initRevenueCat();
    await mod.purchaseProPlan("yearly");

    expect(purchases.purchaseStoreProduct).toHaveBeenCalledWith({
      product: expect.objectContaining({ identifier: IAP_PRODUCTS.yearly }),
    });
    expect(purchases.purchasePackage).not.toHaveBeenCalledWith({
      aPackage: expect.objectContaining({ identifier: "$rc_monthly" }),
    });
  });

  it("does not substitute monthly when the selected yearly plan is unavailable", async () => {
    const { mod, purchases } = await loadRevenueCatModule({
      purchases: {
        getOfferings: vi.fn(async () => ({
          current: {
            monthly: { identifier: "$rc_monthly", product: { identifier: IAP_PRODUCTS.monthly } },
          },
        })),
        getProducts: vi.fn(async () => ({ products: [] })),
      },
    });

    await mod.initRevenueCat();

    await expect(mod.purchaseProPlan("yearly")).resolves.toBe(false);
    expect(purchases.purchasePackage).not.toHaveBeenCalled();
    expect(purchases.purchaseStoreProduct).not.toHaveBeenCalled();
  });

  it("recovers active entitlement after an already-subscribed purchase attempt", async () => {
    const { mod, purchases, activatePro } = await loadRevenueCatModule();

    purchases.getCustomerInfo
      .mockResolvedValueOnce({ customerInfo: { entitlements: { active: {} } } })
      .mockResolvedValueOnce({ customerInfo: { entitlements: { active: {} } } });
    purchases.restorePurchases.mockResolvedValueOnce({
      customerInfo: {
        entitlements: {
          active: {
            "Catalyst Cash Pro": {
              productIdentifier: "com.catalystcash.pro.annual.v2",
              latestPurchaseDate: "2026-04-15T00:00:00.000Z",
              expirationDate: "2099-01-01T00:00:00.000Z",
            },
          },
        },
      },
    });
    purchases.purchasePackage.mockRejectedValueOnce({
      code: "6",
      message: "already subscribed",
      userCancelled: false,
    });

    await mod.initRevenueCat();
    await expect(mod.purchaseProPlan("yearly")).resolves.toBe(true);
    expect(purchases.restorePurchases).toHaveBeenCalled();

    expect(activatePro).toHaveBeenCalledWith(
      "com.catalystcash.pro.annual.v2",
      3650,
      {
        isLifetime: false,
        purchaseDate: "2026-04-15T00:00:00.000Z",
        expiresAt: "2099-01-01T00:00:00.000Z",
      },
    );
  });

  it("restores an active entitlement and refreshes protected identity for backend gating", async () => {
    const { mod, purchases, activatePro, getIdentitySession } = await loadRevenueCatModule();

    purchases.restorePurchases.mockResolvedValueOnce({
      customerInfo: {
        entitlements: {
          active: {
            "Catalyst Cash Pro": {
              productIdentifier: "com.catalystcash.pro.annual.v2",
              latestPurchaseDate: "2026-04-15T00:00:00.000Z",
              expirationDate: "2099-01-01T00:00:00.000Z",
            },
          },
        },
      },
    });

    await mod.initRevenueCat();
    await expect(mod.restorePurchases()).resolves.toBe(true);

    expect(activatePro).toHaveBeenCalledWith(
      "com.catalystcash.pro.annual.v2",
      3650,
      {
        isLifetime: false,
        purchaseDate: "2026-04-15T00:00:00.000Z",
        expiresAt: "2099-01-01T00:00:00.000Z",
      },
    );
    expect(getIdentitySession).toHaveBeenCalledWith(true);
  });

  it("opens Apple subscription management when asked to manage Pro", async () => {
    const { mod, browserOpen } = await loadRevenueCatModule();

    await expect(mod.presentCustomerCenter()).resolves.toBeUndefined();

    expect(browserOpen).toHaveBeenCalledWith({
      url: "https://apps.apple.com/account/subscriptions",
      presentationStyle: "fullscreen",
    });
  });
});
