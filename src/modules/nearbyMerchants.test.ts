import { afterEach, describe, expect, it, vi } from "vitest";

import * as nearbyMerchantModule from "./nearbyMerchants.js";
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

  it("does not expose a public trust mint or accept caller-supplied provenance", () => {
    const unprovedTagged = deriveNearbyCandidate({ name: "Beanie Cafe", tags: { amenity: "cafe" } });
    const inferred = deriveNearbyCandidate({ name: "Beanie Cafe" });
    const frozenLookalike = Object.freeze({
      schemaVersion: 1,
      origin: "provider-receipt",
      category: "dining",
      recordId: unprovedTagged.id,
      provider: "mapkit",
      providerRecordId: "mapkit:forged",
      providerCategoryCode: "cafe",
      observedAt: "2026-07-27T11:00:00.000Z",
      immutable: true,
    });
    const forged = deriveNearbyCandidate({
      name: "Beanie Cafe",
      tags: { amenity: "cafe" },
      categoryEvidence: frozenLookalike,
    } as never);

    expect("createTrustedCategoryEvidence" in nearbyMerchantModule).toBe(false);
    expect("createTrustedMapKitCategoryEvidence" in nearbyMerchantModule).toBe(false);
    expect(unprovedTagged.categoryEvidence).toBeNull();
    expect(inferred.categoryEvidence).toBeNull();
    expect(forged.categoryEvidence).toBeNull();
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

  it("fails closed without the native MapKit plugin and makes no remote request", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      fetchNearbyMerchantCandidates({
        latitude: 40.7505,
        longitude: -73.9934,
        radiusMeters: 400,
      })
    ).resolves.toEqual({ areaLabel: null, candidates: [] });

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("uses web-exposed MapKit candidates without granting native-only trust", async () => {
    const nativeSearch = vi.fn(async () => ({
      areaLabel: "Midtown",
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
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      fetchNearbyMerchantCandidates({
        latitude: 40.7705,
        longitude: -73.9734,
        radiusMeters: 400,
      })
    ).resolves.toMatchObject({
      areaLabel: "Midtown",
      candidates: [expect.objectContaining({
        name: "Ross",
        category: "catch-all",
        source: "offline",
        categoryEvidence: null,
      })],
    });
    expect(nativeSearch).toHaveBeenCalledWith(expect.objectContaining({ radiusMeters: 400 }));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("filters unusable MapKit results without falling back to a remote provider", async () => {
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
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      fetchNearbyMerchantCandidates({
        latitude: 41.1205,
        longitude: -74.1234,
        radiusMeters: 400,
      })
    ).resolves.toMatchObject({
      areaLabel: null,
      candidates: [],
    });
    expect(nativeSearch).toHaveBeenCalledWith(expect.objectContaining({ radiusMeters: 400 }));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("uses the native current-location result without reverse geocoding", async () => {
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
    const nativeSearch = vi.fn();
    const fetchMock = vi.fn();
    vi.stubGlobal("Capacitor", { Plugins: { NearbyPlaces: { search: nativeSearch, searchCurrent } } });
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      fetchCurrentNativeNearbyMerchantCandidates({
        radiusMeters: 400,
        limit: 6,
      })
    ).resolves.toMatchObject({
      areaLabel: null,
      position: { latitude: 40.7705, longitude: -73.9734, accuracyMeters: 14 },
      candidates: [expect.objectContaining({ name: "Ross", category: "catch-all" })],
    });
    expect(searchCurrent).toHaveBeenCalledWith(expect.objectContaining({ radiusMeters: 400 }));
    expect(nativeSearch).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("fails closed when current MapKit results are empty and makes no remote request", async () => {
    const searchCurrent = vi.fn(async () => ({
      latitude: 40.7705,
      longitude: -73.9734,
      accuracyMeters: 14,
      places: [],
    }));
    const nativeSearch = vi.fn();
    const fetchMock = vi.fn();
    vi.stubGlobal("Capacitor", { Plugins: { NearbyPlaces: { search: nativeSearch, searchCurrent } } });
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      fetchCurrentNativeNearbyMerchantCandidates({
        radiusMeters: 400,
        limit: 6,
      })
    ).resolves.toEqual({
      areaLabel: null,
      position: { latitude: 40.7705, longitude: -73.9734, accuracyMeters: 14 },
      candidates: [],
    });

    expect(nativeSearch).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
