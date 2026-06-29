import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const nativeSecureStore = vi.hoisted(() => new Map());

// ── Mock the db module ────────────────────────────────────────
// subscription.js imports { db } from "./utils.js"
// We mock it to use an in-memory store so tests run without Capacitor.
const mockStore = {};
vi.mock("./utils.js", () => ({
  db: {
    get: vi.fn(key => Promise.resolve(mockStore[key] ?? null)),
    set: vi.fn((key, val) => {
      mockStore[key] = val;
      return Promise.resolve();
    }),
  },
}));

vi.mock("@capacitor/core", () => ({
  Capacitor: { isNativePlatform: () => true },
}));

vi.mock("./secureStore.js", () => ({
  getNativeSecureItem: vi.fn(async (key) => nativeSecureStore.get(key) ?? null),
  setNativeSecureItem: vi.fn(async (key, value) => {
    nativeSecureStore.set(key, value);
    return true;
  }),
}));

import { db } from "./utils.js";

// ── Import AFTER mocks are registered ─────────────────────────
import {
  TIERS,
  IAP_PRODUCTS,
  IAP_PRICING,
  __setGatingModeForTests,
  __resetSubscriptionCachesForTests,
  getGatingMode,
  isGatingEnforced,
  shouldShowGating,
  getSubscriptionState,
  getCurrentTier,
  getRawTier,
  hasFeature,
  isModelAvailable,
  normalizeModelForTier,
  checkChatQuota,
  checkAuditQuota,
  recordChatUsage,
  recordAuditUsage,
  getMarketRefreshTTL,
  getHistoryLimit,
  activatePro,
  deactivatePro,
  hasPaidProAccess,
  isPro,
  SUBSCRIPTION_STATE_CHANGED_EVENT,
  getUsageWindowKeys,
} from "./subscription.js";
import { AUDIT_HISTORY_RETENTION_LIMIT, FREE_HISTORY_LIMIT, PRO_MODEL_CAPS } from "./planCatalog.js";

// ── Helper: clear mock store between tests ────────────────────
beforeEach(() => {
  Object.keys(mockStore).forEach(k => delete mockStore[k]);
  nativeSecureStore.clear();
  __setGatingModeForTests("soft");
  __resetSubscriptionCachesForTests();
  vi.clearAllMocks();
});

afterEach(() => {
  vi.useRealTimers();
});

// ═══════════════════════════════════════════════════════════════
// TIER DEFINITIONS
// ═══════════════════════════════════════════════════════════════
describe("Tier Definitions", () => {
  it("free tier has correct limits", () => {
    expect(TIERS.free.auditsPerWeek).toBe(2);
    expect(TIERS.free.marketRefreshMs).toBe(60 * 60 * 1000); // 60 min
    expect(TIERS.free.historyLimit).toBe(FREE_HISTORY_LIMIT);
    expect(TIERS.free.models).toEqual(["gpt-5-nano"]);
  });

  it("pro tier has paid access with a 500-entry audit archive", () => {
    expect(TIERS.pro.auditsPerWeek).toBe(Infinity);
    expect(TIERS.pro.marketRefreshMs).toBe(5 * 60 * 1000); // 5 min
    expect(TIERS.pro.historyLimit).toBe(AUDIT_HISTORY_RETENTION_LIMIT);
    expect(TIERS.pro.models).toContain("gpt-5-nano");
    expect(TIERS.pro.models).toContain("gpt-5-mini");
    expect(TIERS.pro.models).toContain("gpt-5.1");
    expect(TIERS.pro.models).toHaveLength(3);
  });
});

// ═══════════════════════════════════════════════════════════════
// IAP CONSTANTS
// ═══════════════════════════════════════════════════════════════
describe("IAP Constants", () => {
  it("has product IDs for all plans", () => {
    expect(IAP_PRODUCTS.monthly).toBe("com.catalystcash.pro.monthly.v2");
    expect(IAP_PRODUCTS.yearly).toBe("com.catalystcash.pro.annual.v2");
    expect(IAP_PRODUCTS.lifetime).toBe("com.catalystcash.pro.lifetime.v2");
  });

  it("has display pricing", () => {
    expect(IAP_PRICING.monthly.price).toBe("$12.99");
    expect(IAP_PRICING.yearly.price).toBe("$119.99");
    expect(IAP_PRICING.yearly.perMonth).toBe("$10.00");
    expect(IAP_PRICING.yearly.savings).toBe("save $36/yr vs monthly");
    expect(IAP_PRICING.lifetime.price).toBe("$249.99");
  });
});

// ═══════════════════════════════════════════════════════════════
// GATING MODE
// ═══════════════════════════════════════════════════════════════
describe("Gating Mode", () => {
  it("defaults to the current build/runtime gating mode when no test override is set", () => {
    __setGatingModeForTests(null);
    expect(getGatingMode()).toBe("live");
  });

  it("isGatingEnforced returns false when soft", () => {
    expect(isGatingEnforced()).toBe(false);
  });

  it("shouldShowGating returns true when soft", () => {
    expect(shouldShowGating()).toBe(true);
  });

  it("isPro reports true in soft mode so client headers match effective Pro access", async () => {
    expect(await isPro()).toBe(true);
  });

  it("hasPaidProAccess stays false in soft mode until the user is actually subscribed", async () => {
    expect(await hasPaidProAccess()).toBe(false);
    await activatePro(IAP_PRODUCTS.monthly, 30);
    expect(await hasPaidProAccess()).toBe(true);
  });
});

// ═══════════════════════════════════════════════════════════════
// LIVE GATING — free users stay free until they buy Pro
// ═══════════════════════════════════════════════════════════════
describe('Live Gating — unpaid users stay on Free limits', () => {
  beforeEach(() => {
    __setGatingModeForTests("live");
  });

  it("getCurrentTier returns Free tier for unpaid users", async () => {
    const tier = await getCurrentTier();
    expect(tier.id).toBe("free");
  });

  it("isPro reports false for unpaid users in live mode", async () => {
    expect(await isPro()).toBe(false);
  });

  it("checkAuditQuota returns the free tier quota", async () => {
    const quota = await checkAuditQuota();
    expect(quota.allowed).toBe(true);
    expect(quota.limit).toBe(2);
  });

  it("getMarketRefreshTTL returns Free cadence", async () => {
    const ttl = await getMarketRefreshTTL();
    expect(ttl).toBe(60 * 60 * 1000);
  });

  it("getHistoryLimit returns the free history limit", async () => {
    const limit = await getHistoryLimit();
    expect(limit).toBe(FREE_HISTORY_LIMIT);
  });

  it("getHistoryLimit returns the Pro 500-entry archive limit after upgrade", async () => {
    await activatePro(IAP_PRODUCTS.monthly, 30);

    const limit = await getHistoryLimit();

    expect(limit).toBe(AUDIT_HISTORY_RETENTION_LIMIT);
  });

  it("hasFeature returns false for Pro-only features", async () => {
    expect(await hasFeature("premium_models")).toBe(false);
    expect(await hasFeature("monthly_audit_cap")).toBe(false);
  });

  it("hasFeature returns true for free-tier features", async () => {
    expect(await hasFeature("basic_audit")).toBe(true);
  });
});

// ═══════════════════════════════════════════════════════════════
// MODEL GATING — live mode restricts unpaid users to the profitable lineup
// ═══════════════════════════════════════════════════════════════
describe('Model Gating (launch mode "live")', () => {
  beforeEach(() => {
    __setGatingModeForTests("live");
  });

  it("normalizeModelForTier keeps free users on nano and defaults Pro to GPT-5 mini", () => {
    expect(normalizeModelForTier("free", "gpt-5-mini", "backend")).toBe("gpt-5-nano");
    expect(normalizeModelForTier("free", null, "backend")).toBe("gpt-5-nano");
    expect(normalizeModelForTier("pro", null, "backend")).toBe("gpt-5-mini");
  });

  it("unpaid users can access only the free model", async () => {
    expect(await isModelAvailable("gpt-5-nano")).toBe(true);
    expect(await isModelAvailable("gpt-5-mini")).toBe(false);
    expect(await isModelAvailable("gpt-5.1")).toBe(false);
  });

  it("pro user can access the curated premium lineup", async () => {
    await activatePro(IAP_PRODUCTS.monthly, 30);
    expect(await isModelAvailable("gpt-5-nano")).toBe(true);
    expect(await isModelAvailable("gpt-5-mini")).toBe(true);
    expect(await isModelAvailable("gpt-5.1")).toBe(true);
  });

  it("reports every alternate Pro chat model with remaining capacity", async () => {
    await activatePro(IAP_PRODUCTS.monthly, 30);

    for (let index = 0; index < 15; index += 1) {
      await recordChatUsage("gpt-5-mini");
    }

    const quota = await checkChatQuota("gpt-5-mini");

    expect(quota.allowed).toBe(false);
    expect(quota.remaining).toBe(0);
    expect(quota.dailyCapReached).toBeUndefined();
    expect(quota.alternateModels).toEqual([
      { modelId: "gpt-5-nano", remaining: 15, limit: 15 },
      { modelId: "gpt-5.1", remaining: 5, limit: 5 },
    ]);
  });

  it("recovers per-model Pro chat counters from native secure storage after local state loss", async () => {
    __setGatingModeForTests("live");
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-04-30T12:00:00.000Z"));
    await activatePro(IAP_PRODUCTS.monthly, 30, {
      purchaseDate: "2026-04-15T09:30:00.000Z",
      expiresAt: "2026-05-15T09:30:00.000Z",
    });

    for (let index = 0; index < PRO_MODEL_CAPS["gpt-5-mini"]; index += 1) {
      await recordChatUsage("gpt-5-mini");
    }

    delete mockStore["subscription-state"];
    __resetSubscriptionCachesForTests();
    await activatePro(IAP_PRODUCTS.monthly, 30, {
      purchaseDate: "2026-04-15T09:30:00.000Z",
      expiresAt: "2026-05-15T09:30:00.000Z",
    });

    const state = await getSubscriptionState();
    const quota = await checkChatQuota("gpt-5-mini");

    expect(state.chatMessagesToday).toBe(PRO_MODEL_CAPS["gpt-5-mini"]);
    expect(state.chatMessagesByModel["gpt-5-mini"]).toBe(PRO_MODEL_CAPS["gpt-5-mini"]);
    expect(quota.allowed).toBe(false);
    expect(quota.remaining).toBe(0);
    expect(quota.dailyCapReached).toBeUndefined();
  });
});

// ═══════════════════════════════════════════════════════════════
// SUBSCRIPTION STATE MANAGEMENT
// ═══════════════════════════════════════════════════════════════
describe("Subscription State", () => {
  it("defaults to free tier with no state", async () => {
    const state = await getSubscriptionState();
    expect(state.tier).toBe("free");
    expect(state.auditsThisWeek).toBe(0);
  });

  it("normalizes malformed persisted state", async () => {
    mockStore["subscription-state"] = "corrupted";
    const state = await getSubscriptionState();
    expect(state.tier).toBe("free");
    expect(state.chatMessagesByModel).toEqual({});
  });

  it("activatePro sets tier and expiration", async () => {
    const state = await activatePro(IAP_PRODUCTS.monthly, 30);
    expect(state.tier).toBe("pro");
    expect(state.productId).toBe(IAP_PRODUCTS.monthly);
    expect(state.expiresAt).toBeTruthy();
    expect(await isPro()).toBe(true);
  });

  it("activatePro preserves the real purchase anchor when entitlement dates are provided", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-04-19T16:00:00.000Z"));

    const state = await activatePro(IAP_PRODUCTS.yearly, 3650, {
      purchaseDate: "2026-04-15T09:30:00.000Z",
      expiresAt: "2027-04-15T09:30:00.000Z",
    });

    expect(state.purchaseDate).toBe("2026-04-15T09:30:00.000Z");
    expect(state.purchaseAnchorDay).toBe(15);
    expect(state.billingCycleKey).toBe("2026-04-15");
    expect(state.expiresAt).toBe("2027-04-15T09:30:00.000Z");
  });

  it("deactivatePro resets to free", async () => {
    await activatePro(IAP_PRODUCTS.monthly, 30);
    await deactivatePro();
    // Verify state directly so we do not couple this check to the current gating mode.
    const state = await getSubscriptionState();
    expect(state.tier).toBe("free");
    expect(state.expiresAt).toBeNull();
    expect(state.productId).toBeNull();
    expect(state.isLifetime).toBe(false);
    expect(state.purchaseDate).toBeNull();
    expect(state.purchaseAnchorDay).toBeNull();
    expect(state.billingCycleKey).toBeNull();
  });

  it("broadcasts entitlement changes so the app shell can drop gating without a reload", async () => {
    const originalDispatch = globalThis.dispatchEvent;
    const originalCustomEvent = globalThis.CustomEvent;
    const dispatchSpy = vi.fn();

    class TestCustomEvent {
      constructor(type, init = {}) {
        this.type = type;
        this.detail = init.detail;
      }
    }

    Object.defineProperty(globalThis, "dispatchEvent", {
      value: dispatchSpy,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, "CustomEvent", {
      value: TestCustomEvent,
      configurable: true,
      writable: true,
    });

    try {
      await activatePro(IAP_PRODUCTS.monthly, 30);
      await deactivatePro();
    } finally {
      if (originalDispatch) {
        Object.defineProperty(globalThis, "dispatchEvent", {
          value: originalDispatch,
          configurable: true,
          writable: true,
        });
      } else {
        delete globalThis.dispatchEvent;
      }

      if (originalCustomEvent) {
        Object.defineProperty(globalThis, "CustomEvent", {
          value: originalCustomEvent,
          configurable: true,
          writable: true,
        });
      } else {
        delete globalThis.CustomEvent;
      }
    }

    const matchingEvents = dispatchSpy.mock.calls
      .map(([event]) => event)
      .filter(event => event?.type === SUBSCRIPTION_STATE_CHANGED_EVENT);

    expect(matchingEvents).toHaveLength(2);
    expect(matchingEvents[0].detail).toMatchObject({ proEnabled: true, tier: "pro" });
    expect(matchingEvents[1].detail).toMatchObject({ proEnabled: false, tier: "free" });
  });

  it("hasPaidProAccess returns the raw stored entitlement state", async () => {
    expect(await hasPaidProAccess()).toBe(false);
    await activatePro(IAP_PRODUCTS.monthly, 30);
    expect(await hasPaidProAccess()).toBe(true);
    await deactivatePro();
    expect(await hasPaidProAccess()).toBe(false);
  });

  it("recordAuditUsage increments counter", async () => {
    await recordAuditUsage();
    await recordAuditUsage();
    const state = await getSubscriptionState();
    expect(state.auditsThisWeek).toBe(2);
  });

  it("reuses the cached subscription state between immediate reads", async () => {
    const first = await getSubscriptionState();
    const second = await getSubscriptionState();

    expect(first).toEqual(second);
    expect(first).not.toBe(second);
    expect(db.get).toHaveBeenCalledTimes(1);
  });

  it("resets the monthly audit window when a user re-enters Pro on a new billing anchor", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-05-14T12:00:00.000Z"));
    mockStore["subscription-state"] = {
      tier: "free",
      productId: null,
      purchaseAnchorDay: 2,
      billingCycleKey: "2026-03-02",
      auditsThisMonth: 9,
    };

    const state = await activatePro(IAP_PRODUCTS.yearly, 3650, {
      purchaseDate: "2026-04-15T09:30:00.000Z",
      expiresAt: "2027-04-15T09:30:00.000Z",
    });

    expect(state.purchaseAnchorDay).toBe(15);
    expect(state.billingCycleKey).toBe("2026-04-15");
    expect(state.auditsThisMonth).toBe(0);
  });

  it("expired pro reverts to free", async () => {
    // Set expiration in the past
    mockStore["subscription-state"] = {
      tier: "pro",
      expiresAt: new Date(Date.now() - 86400000).toISOString(), // yesterday
      auditsThisWeek: 0,
      weekStartDate: null,
    };
    const state = await getSubscriptionState();
    expect(state.tier).toBe("free");
  });

  it("resets malformed per-model chat usage maps", async () => {
    mockStore["subscription-state"] = {
      tier: "pro",
      chatMessagesByModel: ["bad-shape"],
    };
    const state = await getSubscriptionState();
    expect(state.chatMessagesByModel).toEqual({});
  });

  it("uses UTC day, week, and month windows to match the backend", () => {
    const keys = getUsageWindowKeys(new Date("2026-03-01T23:30:00-05:00"));
    expect(keys.dayKey).toBe("2026-03-02");
    expect(keys.weekStartDate).toBe("2026-03-02");
    expect(keys.monthKey).toBe("2026-03");
  });

  describe("Billing Cycle Anchoring", () => {
    it("anchors to standard mid-month date", () => {
      // Anchor 15th, currently Mar 10 -> cycle started Feb 15
      const key1 = getUsageWindowKeys(new Date("2026-03-10T12:00:00Z"), 15).billingCycleKey;
      expect(key1).toBe("2026-02-15");

      // Anchor 15th, currently Mar 16 -> cycle started Mar 15
      const key2 = getUsageWindowKeys(new Date("2026-03-16T12:00:00Z"), 15).billingCycleKey;
      expect(key2).toBe("2026-03-15");
    });

    it("clamps anchor to month length (e.g. 31st in short month)", () => {
      // Anchor 31, currently Feb 10 (2026 not leap year) -> cycle started Jan 31
      const key1 = getUsageWindowKeys(new Date("2026-02-10T12:00:00Z"), 31).billingCycleKey;
      expect(key1).toBe("2026-01-31");

      // Anchor 31, currently Mar 5 -> cycle started Feb 28
      const key2 = getUsageWindowKeys(new Date("2026-03-05T12:00:00Z"), 31).billingCycleKey;
      expect(key2).toBe("2026-02-28");

      // Anchor 30, currently Mar 5 -> cycle started Feb 28
      const key3 = getUsageWindowKeys(new Date("2026-03-05T12:00:00Z"), 30).billingCycleKey;
      expect(key3).toBe("2026-02-28");
    });

    it("handles leap years correctly", () => {
      // Anchor 31, currently Mar 5 (2024 leap year) -> cycle started Feb 29
      const key1 = getUsageWindowKeys(new Date("2024-03-05T12:00:00Z"), 31).billingCycleKey;
      expect(key1).toBe("2024-02-29");
    });

    it("handles crossing year boundaries", () => {
      // Anchor 15, currently Jan 5 -> cycle started Dec 15 of prior year
      const key1 = getUsageWindowKeys(new Date("2026-01-05T12:00:00Z"), 15).billingCycleKey;
      expect(key1).toBe("2025-12-15");
    });
  });
});

// ═══════════════════════════════════════════════════════════════
// RAW TIER (for display purposes)
// ═══════════════════════════════════════════════════════════════
describe("getRawTier", () => {
  it("returns free tier when no subscription", async () => {
    const tier = await getRawTier();
    expect(tier.id).toBe("free");
  });

  it("returns pro tier when subscribed", async () => {
    await activatePro(IAP_PRODUCTS.yearly, 365);
    const tier = await getRawTier();
    expect(tier.id).toBe("pro");
  });
});
