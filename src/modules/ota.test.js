import { afterEach, describe, expect, it, vi } from "vitest";

import { syncOTAData } from "./ota.js";

const storage = new Map();

globalThis.localStorage = {
  getItem(key) {
    return storage.has(key) ? storage.get(key) || null : null;
  },
  setItem(key, value) {
    storage.set(key, String(value));
  },
  removeItem(key) {
    storage.delete(key);
  },
  clear() {
    storage.clear();
  },
};

describe("OTA rewards catalog sync", () => {
  afterEach(() => {
    storage.clear();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("does not downgrade the bundled rewards catalog with an older remote payload", async () => {
    localStorage.setItem("ota_catalog", JSON.stringify({ "Old Cached Card": { currency: "CASH", "catch-all": 1 } }));
    localStorage.setItem("ota_catalog_version", "2026-04-01");
    localStorage.setItem("ota_catalog_synced_at", "2026-04-01T00:00:00.000Z");
    localStorage.setItem("ota_valuations", JSON.stringify({ CASH: 1 }));

    vi.stubGlobal("fetch", vi.fn(async (url) => ({
      ok: true,
      json: async () => String(url).includes("catalog")
        ? {
            version: "2026-04-26",
            generatedAt: "2026-04-26T00:00:00.000Z",
            REWARDS_CATALOG: {
              "Remote Older Card": { currency: "CASH", "catch-all": 2 },
            },
            VALUATIONS: { CASH: 1 },
          }
        : { MERCHANT_DATABASE: [{ id: "merchant-1", name: "Test Merchant", category: "catch-all", color: "#64748b" }] },
    })));

    await syncOTAData();

    expect(localStorage.getItem("ota_catalog")).toBeNull();
    expect(localStorage.getItem("ota_catalog_version")).toBeNull();
    expect(localStorage.getItem("ota_catalog_synced_at")).toBeNull();
    expect(localStorage.getItem("ota_valuations")).toBeNull();
    expect(localStorage.getItem("ota_catalog_sync_failed_at")).toBeNull();
  });

  it("keeps an existing newer cached catalog when the remote endpoint rolls back", async () => {
    const cachedCatalog = { "Newer Cached Card": { currency: "CASH", "catch-all": 3 } };
    localStorage.setItem("ota_catalog", JSON.stringify(cachedCatalog));
    localStorage.setItem("ota_catalog_version", "2026-05-08");
    localStorage.setItem("ota_catalog_reviewed_at", "2026-05-08T00:00:00.000Z");
    localStorage.setItem("ota_catalog_synced_at", "2026-05-08T00:00:00.000Z");

    vi.stubGlobal("fetch", vi.fn(async (url) => ({
      ok: true,
      json: async () => String(url).includes("catalog")
        ? {
            version: "2026-04-26",
            generatedAt: "2026-04-26T00:00:00.000Z",
            REWARDS_CATALOG: {
              "Remote Older Card": { currency: "CASH", "catch-all": 2 },
            },
          }
        : { MERCHANT_DATABASE: [{ id: "merchant-1", name: "Test Merchant", category: "catch-all", color: "#64748b" }] },
    })));

    await syncOTAData();

    expect(JSON.parse(localStorage.getItem("ota_catalog"))).toEqual(cachedCatalog);
    expect(localStorage.getItem("ota_catalog_version")).toBe("2026-05-08");
    expect(localStorage.getItem("ota_catalog_sync_failed_at")).toBeNull();
  });

  it("accepts future catalog payloads with scoped bonus rules and structured caps", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url) => ({
      ok: true,
      json: async () => String(url).includes("catalog")
        ? {
            version: "2026-05-08",
            reviewedAt: "2026-05-08T00:00:00.000Z",
            REWARDS_CATALOG: {
              "Future Scoped Card": {
                currency: "CASH",
                "catch-all": 1,
                caps: { online_shopping: { amount: 1500, period: "quarter" } },
                bonusRules: [
                  { merchantBrands: ["amazon"], categories: ["online_shopping"], multiplier: 5 },
                ],
              },
            },
          }
        : { MERCHANT_DATABASE: [{ id: "merchant-1", name: "Test Merchant", category: "catch-all", color: "#64748b" }] },
    })));

    await syncOTAData();

    expect(localStorage.getItem("ota_catalog_version")).toBe("2026-05-08");
    expect(JSON.parse(localStorage.getItem("ota_catalog"))["Future Scoped Card"].caps.online_shopping).toEqual({
      amount: 1500,
      period: "quarter",
    });
    expect(localStorage.getItem("ota_catalog_sync_failed_at")).toBeNull();
  });
});
