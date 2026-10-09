import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  refreshPlaidItemCache: vi.fn(),
  recordPlaidUsageDaily: vi.fn(async () => undefined),
  recordPlaidUsageAttributionBestEffort: vi.fn(),
}));

vi.mock("../lib/revenueCat.js", () => ({
  resolveEffectiveTier: vi.fn(async () => ({ tier: { id: "pro" } })),
}));

vi.mock("../lib/plaidSync.js", () => ({
  getStoredSyncRow: vi.fn(async () => null),
}));

vi.mock("../lib/plaidRoi.js", () => ({
  recordPlaidUsageDaily: mocks.recordPlaidUsageDaily,
}));

vi.mock("../lib/plaidCache.js", () => ({
  extractPlaidProviderError: (error) => ({
    errorCode: String(error?.message || "sync_failed"),
    errorType: "ITEM_ERROR",
    reconnectRequired: String(error?.message || "").includes("ITEM_LOGIN_REQUIRED"),
    displayMessage: String(error?.message || "Deep Plaid sync failed."),
    rawMessage: String(error?.message || ""),
  }),
  getPlaidDatasetTimestamp: vi.fn(async () => 0),
  hasPlaidBalancesPayload: vi.fn(() => false),
  hasPlaidLiabilitiesPayload: vi.fn(() => false),
  hasPlaidTransactionsPayload: vi.fn(() => false),
  recordPlaidUsageAttributionBestEffort: mocks.recordPlaidUsageAttributionBestEffort,
  refreshPlaidItemCache: mocks.refreshPlaidItemCache,
}));

import { handlePlaidSyncRoute } from "./plaidSyncRoutes.js";
import { normalizePlaidSyncFreshnessTimestamp } from "../lib/plaidSyncFreshnessTimestamp.js";

function makeDb(items) {
  const state = { cooldownWrites: 0 };

  return {
    state,
    prepare(sql) {
      return {
        bind() {
          return {
            async all() {
              if (sql.includes("item_id = 'deep_sync_meta'")) return { results: [] };
              if (sql.includes("SELECT * FROM sync_data")) return { results: [] };
              if (sql.includes("FROM plaid_items")) return { results: items };
              throw new Error(`Unexpected query: ${sql}`);
            },
            async run() {
              if (!sql.includes("INSERT INTO sync_data")) throw new Error(`Unexpected write: ${sql}`);
              state.cooldownWrites += 1;
              return { success: true };
            },
          };
        },
      };
    },
  };
}

async function syncRoute(path, items, reqBody = {}) {
  const db = makeDb(items);
  const request = new Request(`https://api.catalystcash.app${path}`, { method: "POST" });
  const response = await handlePlaidSyncRoute({
    request,
    url: new URL(request.url),
    env: { DB: db },
    ctx: {},
    cors: {},
    buildHeaders: (base, extra = {}) => ({ ...base, ...extra }),
    plaidActor: { actorId: "actor-1", userId: "actor-1" },
    plaidDomain: "https://production.plaid.com",
    reqBody,
    workerLog: vi.fn(),
    getPlaidCostTierId: () => "pro",
    getPlaidCooldownMs: () => 0,
  });
  return { db, response };
}

function deepSync(items) {
  return syncRoute("/api/sync/deep", items);
}

afterEach(() => {
  vi.clearAllMocks();
});

describe("Plaid sync routes", () => {
  it("reports only items that actually completed a manual sync", async () => {
    mocks.refreshPlaidItemCache
      .mockResolvedValueOnce({
        balancesRefreshed: true,
        transactionsRefreshed: false,
        liabilitiesRefreshed: true,
      })
      .mockRejectedValueOnce(new Error("provider_unavailable"));

    const { response } = await syncRoute("/api/sync/force", [
      { item_id: "item-1", access_token: "access-1" },
      { item_id: "item-2", access_token: "access-2" },
    ]);

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      success: true,
      partial: true,
      syncedItemIds: ["item-1"],
      failedItems: [{ itemId: "item-2", errorCode: "provider_unavailable" }],
    });
  });

  it("does not report success or start the cooldown when every item fails", async () => {
    mocks.refreshPlaidItemCache.mockRejectedValue(new Error("provider_unavailable"));

    const { db, response } = await deepSync([
      { item_id: "item-1", access_token: "access-1" },
      { item_id: "item-2", access_token: "access-2" },
    ]);

    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toMatchObject({
      error: "sync_failed",
      failedItems: [
        { itemId: "item-1", errorCode: "provider_unavailable" },
        { itemId: "item-2", errorCode: "provider_unavailable" },
      ],
    });
    expect(db.state.cooldownWrites).toBe(0);
    expect(mocks.recordPlaidUsageDaily).not.toHaveBeenCalled();
  });

  it("records a partial success and starts the cooldown only after fresh data exists", async () => {
    mocks.refreshPlaidItemCache
      .mockResolvedValueOnce({
        balancesRefreshed: true,
        transactionsRefreshed: false,
        liabilitiesRefreshed: true,
      })
      .mockRejectedValueOnce(new Error("ITEM_LOGIN_REQUIRED"));

    const { db, response } = await deepSync([
      { item_id: "item-1", access_token: "access-1" },
      { item_id: "item-2", access_token: "access-2" },
    ]);

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      success: true,
      partial: true,
      syncedItemIds: ["item-1"],
      failedItems: [{ itemId: "item-2", reconnectRequired: true }],
    });
    expect(db.state.cooldownWrites).toBe(1);
    expect(mocks.recordPlaidUsageDaily).toHaveBeenCalledTimes(1);
  });
});

describe("normalizePlaidSyncFreshnessTimestamp", () => {
  it.each([
    ["2026-06-12 12:30:00", "2026-06-12T12:30:00.000Z"],
    ["2026-06-12 12:30:00.123", "2026-06-12T12:30:00.123Z"],
    ["2026-06-12T12:30:00Z", "2026-06-12T12:30:00.000Z"],
    ["2026-06-12T08:30:00-04:00", "2026-06-12T12:30:00.000Z"],
  ])("normalizes exact dataset receipt %s to canonical UTC", (input, expected) => {
    expect(normalizePlaidSyncFreshnessTimestamp(input)).toBe(expected);
  });

  it.each([
    null,
    undefined,
    "",
    " 2026-06-12 12:30:00",
    "2026-06-12 12:30:00 ",
    "2026-06-12",
    "2026-06-12T12:30:00",
    "2026-02-31 12:30:00",
    "2026-06-12 25:30:00",
    "2026-06-12T24:00:00Z",
    "2026-06-12T12:60:00Z",
    "2026-06-12T12:30:60Z",
    "not-a-timestamp",
  ])("rejects ambiguous or malformed freshness %p", (input) => {
    expect(normalizePlaidSyncFreshnessTimestamp(input)).toBeNull();
  });
});
