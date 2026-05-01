import { afterEach, describe, expect, it, vi } from "vitest";

import {
  deriveNearbyCandidate,
  fetchCurrentNativeNearbyMerchantCandidates,
  fetchNearbyMerchantCandidates,
  formatNearbyDistance,
  mergeNearbyMerchantCandidates,
  resolveNearbySearchRadius,
} from "./nearbyMerchants.js";

describe("nearbyMerchants", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("maps common osm tags into reward categories", () => {
    expect(deriveNearbyCandidate({ name: "Whole Foods Market", tags: { shop: "supermarket" } }).category).toBe("groceries");
    expect(deriveNearbyCandidate({ name: "Shell", tags: { amenity: "fuel" } }).category).toBe("gas");
    expect(deriveNearbyCandidate({ name: "Hilton Midtown", tags: { tourism: "hotel" } }).category).toBe("travel");
    expect(deriveNearbyCandidate({ name: "Essentials Tutoring", tags: { amenity: "school" } }).category).toBe("catch-all");
    expect(deriveNearbyCandidate({ name: "Silver Hanger II Cleaners", tags: { shop: "laundry" } }).category).toBe("catch-all");
    expect(deriveNearbyCandidate({ name: "Macy's", tags: { shop: "department_store" } }).category).toBe("catch-all");
  });

  it("keeps reward-specific nearby categories ahead of generic catch-all ties", () => {
    const merged = mergeNearbyMerchantCandidates([
      deriveNearbyCandidate({ name: "Silver Hanger II Cleaners", tags: { shop: "laundry" }, distanceMeters: 190 }),
      deriveNearbyCandidate({ name: "Island Pita", tags: { amenity: "restaurant" }, distanceMeters: 220 }),
      deriveNearbyCandidate({ name: "Beanie Cafe", tags: { amenity: "cafe" }, distanceMeters: 230 }),
    ]);

    expect(merged.map((candidate) => candidate.name)).toEqual([
      "Island Pita",
      "Beanie Cafe",
      "Silver Hanger II Cleaners",
    ]);
  });

  it("dedupes repeated mall candidates and keeps the strongest entry", () => {
    const merged = mergeNearbyMerchantCandidates([
      deriveNearbyCandidate({ name: "Macy's", tags: { shop: "department_store" }, distanceMeters: 42, areaLabel: "Mall" }),
      deriveNearbyCandidate({ name: "Macys", tags: { shop: "department_store" }, distanceMeters: 51, areaLabel: "Mall" }),
      deriveNearbyCandidate({ name: "Apple Store", tags: { shop: "electronics" }, distanceMeters: 28, areaLabel: "Mall" }),
    ]);

    expect(merged).toHaveLength(2);
    expect(merged.map((candidate) => candidate.name)).toEqual(expect.arrayContaining(["Macy's", "Apple Store"]));
    expect(merged.filter((candidate) => candidate.name.toLowerCase().includes("macy"))).toHaveLength(1);
  });

  it("formats user-friendly distance labels", () => {
    expect(formatNearbyDistance(null)).toBe("Nearby");
    expect(formatNearbyDistance(44)).toBe("45 m");
    expect(formatNearbyDistance(186)).toBe("190 m");
    expect(formatNearbyDistance(1380)).toBe("1.4 km");
  });

  it("widens nearby search radius when gps accuracy is loose", () => {
    expect(resolveNearbySearchRadius()).toBe(800);
    expect(resolveNearbySearchRadius(18)).toBe(800);
    expect(resolveNearbySearchRadius(92)).toBe(800);
    expect(resolveNearbySearchRadius(175)).toBe(800);
    expect(resolveNearbySearchRadius(500)).toBe(800);
    expect(resolveNearbySearchRadius(18, 1200)).toBe(1200);
    expect(resolveNearbySearchRadius(18, 5000)).toBe(1600);
  });

  it("returns instead of hanging when map providers stall", async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, init?: RequestInit) => {
        return new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
        });
      })
    );

    const lookup = fetchNearbyMerchantCandidates({
      latitude: 40.7505,
      longitude: -73.9934,
      radiusMeters: 400,
    });

    await vi.advanceTimersByTimeAsync(12_000);

    await expect(lookup).resolves.toEqual({
      areaLabel: null,
      candidates: [],
    });
  });

  it("does not cache empty provider misses so retry can recover", async () => {
    let overpassCalls = 0;
    const fetchMock = vi.fn((url: string) => {
      if (url.includes("nominatim")) {
        return Promise.resolve({
          ok: true,
          json: async () => ({ address: { road: "Main Street" } }),
        });
      }

      overpassCalls += 1;
      return Promise.resolve({
        ok: true,
        json: async () => ({
          elements:
            overpassCalls <= 4
              ? []
              : [
                  {
                    type: "node",
                    id: 100,
                    lat: 40.7506,
                    lon: -73.9935,
                    tags: { name: "Aldi", shop: "supermarket" },
                  },
                ],
        }),
      });
    });

    vi.stubGlobal("fetch", fetchMock);

    await expect(
      fetchNearbyMerchantCandidates({
        latitude: 40.7505,
        longitude: -73.9934,
        radiusMeters: 400,
      })
    ).resolves.toMatchObject({ candidates: [] });

    await expect(
      fetchNearbyMerchantCandidates({
        latitude: 40.7605,
        longitude: -73.9834,
        radiusMeters: 400,
      })
    ).resolves.toMatchObject({
      candidates: [expect.objectContaining({ name: "Aldi", category: "groceries" })],
    });
  });

  it("falls back to bounded place search when overpass has no nearby merchants", async () => {
    const fetchMock = vi.fn((url: string) => {
      if (url.includes("/reverse")) {
        return Promise.resolve({
          ok: true,
          json: async () => ({ address: { road: "Ellis Street" } }),
        });
      }

      if (url.includes("/search")) {
        return Promise.resolve({
          ok: true,
          json: async () =>
            url.includes("supermarket")
              ? [
                  {
                    place_id: 4242,
                    lat: "40.7510",
                    lon: "-73.9939",
                    name: "Aldi",
                    class: "shop",
                    type: "supermarket",
                  },
                ]
              : [],
        });
      }

      return Promise.resolve({
        ok: true,
        json: async () => ({ elements: [] }),
      });
    });

    vi.stubGlobal("fetch", fetchMock);

    await expect(
      fetchNearbyMerchantCandidates({
        latitude: 40.7505,
        longitude: -73.9934,
        radiusMeters: 400,
      })
    ).resolves.toMatchObject({
      areaLabel: "Ellis Street",
      candidates: [expect.objectContaining({ name: "Aldi", category: "groceries" })],
    });
  });

  it("uses native iOS local search before slower web providers", async () => {
    const nativeSearch = vi.fn(async () => ({
      places: [
        {
          id: "ross|40.7706|-73.9735",
          name: "Ross",
          categoryHint: "MKPOICategoryStore",
          descriptor: "Store",
          distanceMeters: 120,
          latitude: 40.7706,
          longitude: -73.9735,
        },
      ],
    }));
    vi.stubGlobal("Capacitor", { Plugins: { NearbyPlaces: { search: nativeSearch } } });
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) => {
        if (url.includes("/reverse")) {
          return Promise.resolve({
            ok: true,
            json: async () => ({ address: { road: "Ellis Street" } }),
          });
        }

        return Promise.resolve({
          ok: true,
          json: async () => ({ elements: [] }),
        });
      })
    );

    await expect(
      fetchNearbyMerchantCandidates({
        latitude: 40.7705,
        longitude: -73.9734,
        radiusMeters: 400,
      })
    ).resolves.toMatchObject({
      areaLabel: "Ellis Street",
      candidates: [expect.objectContaining({ name: "Ross", category: "catch-all", source: "offline" })],
    });
    expect(nativeSearch).toHaveBeenCalledWith(expect.objectContaining({ radiusMeters: 400 }));
  });

  it("filters native local search results that are not physical reward merchants", async () => {
    const nativeSearch = vi.fn(async () => ({
      places: [
        {
          id: "uber|40.7706|-73.9735",
          name: "Uber Technologies",
          categoryHint: "MKPOICategoryPublicTransport",
          descriptor: "Transit",
          distanceMeters: 50,
          latitude: 41.1206,
          longitude: -74.1235,
        },
      ],
    }));
    vi.stubGlobal("Capacitor", { Plugins: { NearbyPlaces: { search: nativeSearch } } });
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) => {
        if (url.includes("/reverse")) {
          return Promise.resolve({
            ok: true,
            json: async () => ({ address: { road: "Ellis Street" } }),
          });
        }

        return Promise.resolve({
          ok: true,
          json: async () => ({ elements: [] }),
        });
      })
    );

    await expect(
      fetchNearbyMerchantCandidates({
        latitude: 41.1205,
        longitude: -74.1234,
        radiusMeters: 400,
      })
    ).resolves.toMatchObject({
      areaLabel: "Ellis Street",
      candidates: [],
    });
    expect(nativeSearch).toHaveBeenCalledWith(expect.objectContaining({ radiusMeters: 400 }));
  });

  it("uses the native current-location lookup when available", async () => {
    const searchCurrent = vi.fn(async () => ({
      latitude: 40.7705,
      longitude: -73.9734,
      accuracyMeters: 14,
      places: [
        {
          id: "ross|40.7706|-73.9735",
          name: "Ross",
          categoryHint: "MKPOICategoryStore",
          descriptor: "Store",
          distanceMeters: 120,
          latitude: 40.7706,
          longitude: -73.9735,
        },
      ],
    }));
    vi.stubGlobal("Capacitor", { Plugins: { NearbyPlaces: { search: vi.fn(), searchCurrent } } });
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) => {
        if (url.includes("/reverse")) {
          return Promise.resolve({
            ok: true,
            json: async () => ({ address: { road: "Route 22" } }),
          });
        }

        return Promise.resolve({
          ok: true,
          json: async () => ({ elements: [] }),
        });
      })
    );

    await expect(
      fetchCurrentNativeNearbyMerchantCandidates({
        radiusMeters: 400,
        limit: 6,
      })
    ).resolves.toMatchObject({
      areaLabel: "Route 22",
      position: { latitude: 40.7705, longitude: -73.9734, accuracyMeters: 14 },
      candidates: [expect.objectContaining({ name: "Ross", category: "catch-all" })],
    });
    expect(searchCurrent).toHaveBeenCalledWith(expect.objectContaining({ radiusMeters: 400 }));
  });
});
