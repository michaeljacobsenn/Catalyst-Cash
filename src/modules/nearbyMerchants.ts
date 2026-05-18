import { Capacitor, registerPlugin } from "@capacitor/core";
import type { MerchantCategory } from "../types/index.js";
import { inferMerchantIdentity, normalizeMerchantName } from "../../shared/merchantIdentity.js";
import { extractCategoryByKeywords, MERCHANT_DATABASE } from "./merchantDatabase.js";

export interface NearbyMerchantCandidate {
  id: string;
  name: string;
  category: MerchantCategory;
  color: string | null;
  distanceMeters: number | null;
  confidence: "high" | "medium" | "low";
  source: "offline" | "tag" | "inferred" | "fallback";
  descriptor: string | null;
  areaLabel: string | null;
}

interface ReverseLookupResponse {
  address?: Record<string, string | undefined>;
  namedetails?: Record<string, string | undefined>;
  name?: string;
  display_name?: string;
}

interface OverpassElement {
  type: string;
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string | undefined>;
}

interface NominatimSearchResult {
  place_id?: number | string;
  osm_type?: string;
  osm_id?: number | string;
  lat?: string | number;
  lon?: string | number;
  name?: string;
  display_name?: string;
  class?: string;
  type?: string;
  extratags?: Record<string, string | undefined>;
  namedetails?: Record<string, string | undefined>;
}

interface NativeNearbyPlace {
  id?: string;
  name?: string;
  categoryHint?: string | null;
  descriptor?: string | null;
  distanceMeters?: number | null;
  latitude?: number | null;
  longitude?: number | null;
}

interface NativeNearbyPlacesPlugin {
  search(options: {
    latitude: number;
    longitude: number;
    radiusMeters: number;
    limit?: number;
  }): Promise<NativeNearbyPlacesResponse>;
  searchCurrent?(options: {
    radiusMeters: number;
    limit?: number;
  }): Promise<NativeNearbyPlacesResponse>;
}

const NativeNearbyPlaces = registerPlugin<NativeNearbyPlacesPlugin>("NearbyPlaces");

interface NativeNearbyPlacesResponse {
  places?: NativeNearbyPlace[];
  latitude?: number | null;
  longitude?: number | null;
  accuracyMeters?: number | null;
  areaLabel?: string | null;
}

interface NearbyLookupResult {
  areaLabel: string | null;
  candidates: NearbyMerchantCandidate[];
}

export interface CurrentNearbyLookupResult extends NearbyLookupResult {
  position: {
    latitude: number;
    longitude: number;
    accuracyMeters: number | null;
  };
}

const CACHE_TTL_MS = 2 * 60 * 1000;
const DEFAULT_SEARCH_RADIUS_METERS = 800;
const MIN_SEARCH_RADIUS_METERS = 250;
const MAX_SEARCH_RADIUS_METERS = 1600;
const REVERSE_LOOKUP_TIMEOUT_MS = 3500;
const OVERPASS_LOOKUP_TIMEOUT_MS = 5500;
const NOMINATIM_SEARCH_TIMEOUT_MS = 4200;
const nearbyLookupCache = new Map<string, { ts: number; value: NearbyLookupResult }>();
const RETAIL_CLUSTER_PATTERN = /\b(mall|center|centre|plaza|outlet|market|square)\b/i;
const OVERPASS_ENDPOINTS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
];

const SHOP_CATEGORY_MAP: Partial<Record<string, MerchantCategory>> = {
  supermarket: "groceries",
  grocery: "groceries",
  convenience: "groceries",
  bakery: "dining",
  coffee: "dining",
  confectionery: "dining",
  department_store: "catch-all",
  mall: "catch-all",
  clothes: "catch-all",
  shoes: "catch-all",
  electronics: "catch-all",
  musical_instrument: "catch-all",
  doityourself: "catch-all",
  hardware: "catch-all",
  craft: "catch-all",
  art: "catch-all",
  beauty: "catch-all",
  cosmetics: "catch-all",
  furniture: "catch-all",
  sports: "catch-all",
  books: "catch-all",
  bookstore: "catch-all",
  gift: "catch-all",
  stationery: "catch-all",
  variety_store: "catch-all",
  discount: "catch-all",
  pet: "catch-all",
  car_repair: "catch-all",
  laundry: "catch-all",
  dry_cleaning: "catch-all",
  chemist: "drugstores",
  pharmacy: "drugstores",
};

const AMENITY_CATEGORY_MAP: Partial<Record<string, MerchantCategory>> = {
  restaurant: "dining",
  fast_food: "dining",
  cafe: "dining",
  coffee_shop: "dining",
  ice_cream: "dining",
  pub: "dining",
  bar: "dining",
  pharmacy: "drugstores",
  fuel: "gas",
  car_rental: "travel",
  school: "catch-all",
  college: "catch-all",
  university: "catch-all",
  library: "catch-all",
  cinema: "catch-all",
  theatre: "catch-all",
};

const TOURISM_CATEGORY_MAP: Partial<Record<string, MerchantCategory>> = {
  hotel: "travel",
  motel: "travel",
  guest_house: "travel",
};

const LEISURE_CATEGORY_MAP: Partial<Record<string, MerchantCategory>> = {
  fitness_centre: "catch-all",
  sports_centre: "catch-all",
};

const SKIP_NAME_PATTERNS = [
  /\bentrance\b/i,
  /\bexit\b/i,
  /\bparking\b/i,
  /\bgarage\b/i,
  /\brestroom\b/i,
  /\btoilet\b/i,
  /\batm\b/i,
  /\belevator\b/i,
  /\bescalator\b/i,
  /\bwalkway\b/i,
  /\bfood court\b/i,
  /\bshopping center\b/i,
  /\b(headquarters|corporate|office|technologies|inc\.?|llc)\b/i,
];

function compactKey(value: string) {
  return normalizeMerchantName(value).replace(/\s+/g, "");
}

function clamp(value: number, minimum: number, maximum: number) {
  return Math.min(maximum, Math.max(minimum, value));
}

function buildCacheKey(latitude: number, longitude: number, radiusMeters: number) {
  return `${latitude.toFixed(4)}:${longitude.toFixed(4)}:${radiusMeters}`;
}

function toRadians(value: number) {
  return (value * Math.PI) / 180;
}

function distanceMeters(aLat: number, aLon: number, bLat: number, bLon: number) {
  const earthRadius = 6371000;
  const dLat = toRadians(bLat - aLat);
  const dLon = toRadians(bLon - aLon);
  const lat1 = toRadians(aLat);
  const lat2 = toRadians(bLat);
  const hav =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.sin(dLon / 2) * Math.sin(dLon / 2) * Math.cos(lat1) * Math.cos(lat2);
  return Math.round(2 * earthRadius * Math.atan2(Math.sqrt(hav), Math.sqrt(1 - hav)));
}

function getAreaLabel(reverseData: ReverseLookupResponse | null) {
  const address = reverseData?.address || {};
  return (
    address.mall ||
    address.retail ||
    address.shop ||
    address.amenity ||
    address.building ||
    address.house ||
    address.road ||
    address.neighbourhood ||
    address.suburb ||
    null
  );
}

export function resolveNearbySearchRadius(accuracyMeters?: number | null, preferredRadiusMeters?: number | null) {
  if (Number.isFinite(Number(preferredRadiusMeters)) && Number(preferredRadiusMeters) > 0) {
    return clamp(Math.round(Number(preferredRadiusMeters) / 10) * 10, MIN_SEARCH_RADIUS_METERS, MAX_SEARCH_RADIUS_METERS);
  }

  if (!Number.isFinite(Number(accuracyMeters))) return DEFAULT_SEARCH_RADIUS_METERS;
  const accuracy = Number(accuracyMeters);
  if (accuracy <= 0) return DEFAULT_SEARCH_RADIUS_METERS;
  const scaled = Math.round(Math.max(DEFAULT_SEARCH_RADIUS_METERS, accuracy * 1.35) / 10) * 10;
  return clamp(scaled, MIN_SEARCH_RADIUS_METERS, MAX_SEARCH_RADIUS_METERS);
}

function shouldExpandSearchArea(primaryRadius: number, candidateCount: number, areaLabel: string | null) {
  if (primaryRadius >= MAX_SEARCH_RADIUS_METERS) return false;
  if (candidateCount < 2) return true;
  if (areaLabel && RETAIL_CLUSTER_PATTERN.test(areaLabel) && candidateCount < 5) return true;
  return false;
}

function getExpandedSearchRadius(primaryRadius: number) {
  return clamp(Math.max(primaryRadius + 400, 1200), MIN_SEARCH_RADIUS_METERS, MAX_SEARCH_RADIUS_METERS);
}

function buildSearchViewbox(latitude: number, longitude: number, radiusMeters: number) {
  const latDelta = radiusMeters / 111_320;
  const lonDelta = radiusMeters / Math.max(20_000, 111_320 * Math.cos(toRadians(latitude)));
  const left = longitude - lonDelta;
  const right = longitude + lonDelta;
  const top = latitude + latDelta;
  const bottom = latitude - latDelta;
  return `${left.toFixed(6)},${top.toFixed(6)},${right.toFixed(6)},${bottom.toFixed(6)}`;
}

function getNativeNearbyPlacesPlugin() {
  if (Capacitor.isNativePlatform()) {
    return NativeNearbyPlaces;
  }

  const nativeBridge = globalThis as typeof globalThis & {
    Capacitor?: { Plugins?: Record<string, unknown> };
  };
  const plugin = nativeBridge.Capacitor?.Plugins?.NearbyPlaces as NativeNearbyPlacesPlugin | undefined;
  return plugin && typeof plugin.search === "function" ? plugin : null;
}

function nativeCategoryTags(hint: string | null | undefined): Record<string, string | undefined> {
  const normalized = String(hint || "")
    .replace(/^MKPOICategory/i, "")
    .replace(/[^a-z0-9]+/gi, "_")
    .toLowerCase();

  if (!normalized) return {};
  if (/\b(restaurant|food|bakery|cafe|coffee|brewery|winery|nightlife)\b/.test(normalized)) {
    return { amenity: "restaurant" };
  }
  if (/\b(grocery|market|supermarket|convenience)\b/.test(normalized)) {
    return { shop: "supermarket" };
  }
  if (/\b(gas|fuel|ev_charger|evcharger)\b/.test(normalized)) {
    return { amenity: "fuel" };
  }
  if (/\b(pharmacy|drug)\b/.test(normalized)) {
    return { amenity: "pharmacy" };
  }
  if (/\b(hotel|lodging|motel)\b/.test(normalized)) {
    return { tourism: "hotel" };
  }
  if (/\b(car_rental|carrental|airport)\b/.test(normalized)) {
    return { amenity: "car_rental" };
  }
  if (/\b(movie|theater|theatre|cinema)\b/.test(normalized)) {
    return { amenity: "cinema" };
  }
  if (/\b(book|bookstore|library|gift|school|education|college|university|tutor|learning)\b/.test(normalized)) {
    return { amenity: "school" };
  }
  if (/\b(laundry|cleaner|dry_clean|dryclean|tailor)\b/.test(normalized)) {
    return { shop: "laundry" };
  }
  if (/\b(beauty|salon|spa|barber)\b/.test(normalized)) {
    return { shop: "beauty" };
  }
  if (/\b(fitness|gym)\b/.test(normalized)) {
    return { leisure: "fitness_centre" };
  }
  if (/\b(hardware|home|store|shop|retail|department)\b/.test(normalized)) {
    return { shop: "department_store" };
  }

  return {};
}

function findMerchantDatabaseMatch(name: string) {
  const normalizedName = normalizeMerchantName(name);
  const compactName = compactKey(name);
  let bestMatch: (typeof MERCHANT_DATABASE)[number] | null = null;
  let bestScore = 0;

  for (const merchant of MERCHANT_DATABASE) {
    const merchantName = normalizeMerchantName(merchant.name);
    const merchantId = normalizeMerchantName(String(merchant.id).replace(/_/g, " "));
    const compactMerchantName = compactKey(merchant.name);
    const compactMerchantId = compactKey(String(merchant.id).replace(/_/g, " "));

    let score = 0;
    if (
      normalizedName === merchantName ||
      normalizedName === merchantId ||
      compactName === compactMerchantName ||
      compactName === compactMerchantId
    ) {
      score = 4;
    } else if (
      normalizedName.includes(merchantName) ||
      merchantName.includes(normalizedName) ||
      compactName.includes(compactMerchantName) ||
      compactMerchantName.includes(compactName)
    ) {
      score = 3;
    } else if (
      normalizedName.includes(merchantId) ||
      merchantId.includes(normalizedName) ||
      compactName.includes(compactMerchantId) ||
      compactMerchantId.includes(compactName)
    ) {
      score = 2;
    }

    if (score > bestScore) {
      bestMatch = merchant;
      bestScore = score;
    }
  }

  return bestMatch;
}

function describeCandidate(tags: Record<string, string | undefined>) {
  const raw =
    tags.shop ||
    tags.amenity ||
    tags.tourism ||
    tags.leisure ||
    tags.brand ||
    tags.office ||
    null;

  if (!raw) return null;

  return raw
    .replace(/_/g, " ")
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

function resolveNearbyCategory(
  name: string,
  tags: Record<string, string | undefined>
): {
  category: MerchantCategory;
  color: string | null;
  confidence: "high" | "medium" | "low";
  source: "offline" | "tag" | "inferred" | "fallback";
} {
  const exactMatch = findMerchantDatabaseMatch(name);
  if (exactMatch) {
    return {
      category: exactMatch.category as MerchantCategory,
      color: exactMatch.color || null,
      confidence: "high" as const,
      source: "offline" as const,
    };
  }

  const tagCategory =
    (tags.shop && SHOP_CATEGORY_MAP[tags.shop]) ||
    (tags.amenity && AMENITY_CATEGORY_MAP[tags.amenity]) ||
    (tags.tourism && TOURISM_CATEGORY_MAP[tags.tourism]) ||
    (tags.leisure && LEISURE_CATEGORY_MAP[tags.leisure]) ||
    null;

  if (tagCategory) {
    return {
      category: tagCategory,
      color: null,
      confidence: "medium" as const,
      source: "tag" as const,
    };
  }

  const inferred = inferMerchantIdentity({ merchantName: name });
  if (inferred.rewardCategory) {
    return {
      category: inferred.rewardCategory as MerchantCategory,
      color: null,
      confidence: inferred.confidence === "high" ? "high" : "medium",
      source: "inferred" as const,
    };
  }

  const keywordCategory = extractCategoryByKeywords(name) as MerchantCategory | null;
  if (keywordCategory) {
    return {
      category: keywordCategory,
      color: null,
      confidence: "medium" as const,
      source: "inferred" as const,
    };
  }

  return {
    category: "catch-all" as MerchantCategory,
    color: null,
    confidence: "low" as const,
    source: "fallback" as const,
  };
}

function isUsefulCandidateName(name: string) {
  const trimmed = String(name || "").trim();
  if (!trimmed) return false;
  return !SKIP_NAME_PATTERNS.some((pattern) => pattern.test(trimmed));
}

function hasMerchantPoiTag(tags: Record<string, string | undefined>) {
  if (tags.shop && tags.shop !== "vacant" && tags.shop !== "yes") return true;
  return Boolean(
    (tags.amenity && AMENITY_CATEGORY_MAP[tags.amenity]) ||
      (tags.tourism && TOURISM_CATEGORY_MAP[tags.tourism]) ||
      (tags.leisure && LEISURE_CATEGORY_MAP[tags.leisure])
  );
}

function scoreCandidate(candidate: NearbyMerchantCandidate) {
  const confidenceWeight = candidate.confidence === "high" ? 260 : candidate.confidence === "medium" ? 150 : 40;
  const distanceWeight =
    candidate.distanceMeters == null ? 0 : Math.max(0, 900 - Math.min(candidate.distanceMeters, 900)) / 3;
  const brandWeight = candidate.source === "offline" ? 180 : candidate.source === "tag" ? 90 : 0;
  const categoryWeight: Partial<Record<MerchantCategory, number>> = {
    dining: 360,
    groceries: 345,
    gas: 330,
    drugstores: 315,
    wholesale_clubs: 275,
    travel: 220,
    transit: 180,
    online_shopping: 120,
    streaming: 90,
    "catch-all": 0,
  };
  return confidenceWeight + distanceWeight + brandWeight + (categoryWeight[candidate.category] ?? 0);
}

function mergeNearbyCandidates(candidates: NearbyMerchantCandidate[], limit: number) {
  const deduped = new Map<string, NearbyMerchantCandidate>();

  for (const candidate of candidates) {
    const key = compactKey(candidate.name);
    const existing = deduped.get(key);
    if (!existing) {
      deduped.set(key, candidate);
      continue;
    }

    if (scoreCandidate(candidate) > scoreCandidate(existing)) {
      deduped.set(key, candidate);
    }
  }

  return [...deduped.values()]
    .sort((left, right) => scoreCandidate(right) - scoreCandidate(left))
    .slice(0, limit);
}

function normalizeOverpassCandidates(
  elements: OverpassElement[],
  latitude: number,
  longitude: number,
  areaLabel: string | null
) {
  return elements
    .map((element) => normalizeOverpassCandidate(element, latitude, longitude, areaLabel))
    .filter(Boolean) as NearbyMerchantCandidate[];
}

function normalizeNominatimCandidates(
  places: NominatimSearchResult[],
  latitude: number,
  longitude: number,
  areaLabel: string | null
) {
  return places
    .map((place) => normalizeNominatimCandidate(place, latitude, longitude, areaLabel))
    .filter(Boolean) as NearbyMerchantCandidate[];
}

function normalizeNativeCandidates(
  places: NativeNearbyPlace[],
  latitude: number,
  longitude: number,
  areaLabel: string | null,
  radiusMeters: number
) {
  return places
    .map((place) => normalizeNativeCandidate(place, latitude, longitude, areaLabel, radiusMeters))
    .filter(Boolean) as NearbyMerchantCandidate[];
}

function normalizeOverpassCandidate(
  element: OverpassElement,
  latitude: number,
  longitude: number,
  areaLabel: string | null
) {
  const tags = element.tags || {};
  const name = tags.brand || tags.name || "";
  if (!isUsefulCandidateName(name)) return null;
  if (!hasMerchantPoiTag(tags)) return null;

  const pointLat = Number(element.lat ?? element.center?.lat);
  const pointLon = Number(element.lon ?? element.center?.lon);
  if (!Number.isFinite(pointLat) || !Number.isFinite(pointLon)) return null;

  const resolved = resolveNearbyCategory(name, tags);
  return {
    id: `${element.type}:${element.id}`,
    name: String(name).trim(),
    category: resolved.category,
    color: resolved.color,
    confidence: resolved.confidence,
    source: resolved.source,
    distanceMeters: distanceMeters(latitude, longitude, pointLat, pointLon),
    descriptor: describeCandidate(tags),
    areaLabel,
  } satisfies NearbyMerchantCandidate;
}

function normalizeNativeCandidate(
  place: NativeNearbyPlace,
  latitude: number,
  longitude: number,
  areaLabel: string | null,
  radiusMeters: number
) {
  const name = String(place.name || "").trim();
  if (!isUsefulCandidateName(name)) return null;

  const lat = Number(place.latitude);
  const lon = Number(place.longitude);
  const computedDistance = Number.isFinite(lat) && Number.isFinite(lon)
    ? distanceMeters(latitude, longitude, lat, lon)
    : Number(place.distanceMeters);
  const safeDistance = Number.isFinite(computedDistance) ? Math.max(0, Math.round(computedDistance)) : null;
  if (safeDistance != null && safeDistance > radiusMeters + 35) return null;

  const tags = nativeCategoryTags(place.categoryHint);
  const resolved = resolveNearbyCategory(name, tags);
  if (Object.keys(tags).length === 0 && resolved.source !== "offline") return null;
  const id = String(place.id || `native:${compactKey(name)}:${safeDistance ?? "nearby"}`);

  return {
    id: `native:${id}`,
    name,
    category: resolved.category,
    color: resolved.color,
    confidence: resolved.source === "fallback" ? "medium" : resolved.confidence,
    source: resolved.source === "fallback" ? "inferred" : resolved.source,
    distanceMeters: safeDistance,
    descriptor: place.descriptor || describeCandidate(tags),
    areaLabel,
  } satisfies NearbyMerchantCandidate;
}

function normalizeNominatimCandidate(
  place: NominatimSearchResult,
  latitude: number,
  longitude: number,
  areaLabel: string | null
) {
  const pointLat = Number(place.lat);
  const pointLon = Number(place.lon);
  if (!Number.isFinite(pointLat) || !Number.isFinite(pointLon)) return null;

  const tags: Record<string, string | undefined> = { ...(place.extratags || {}) };
  const placeClass = String(place.class || "").toLowerCase();
  const placeType = String(place.type || "").toLowerCase();
  if (placeClass === "shop" && placeType) tags.shop = tags.shop || placeType;
  if (placeClass === "amenity" && placeType) tags.amenity = tags.amenity || placeType;
  if (placeClass === "tourism" && placeType) tags.tourism = tags.tourism || placeType;
  if (placeClass === "leisure" && placeType) tags.leisure = tags.leisure || placeType;
  if (!hasMerchantPoiTag(tags)) return null;

  const displayName = String(place.name || place.namedetails?.name || place.display_name?.split(",")[0] || "").trim();
  if (!isUsefulCandidateName(displayName)) return null;

  const resolved = resolveNearbyCategory(displayName, tags);
  const placeId = place.osm_id || place.place_id || compactKey(displayName);
  return {
    id: `nominatim:${place.osm_type || placeClass || "place"}:${placeId}`,
    name: displayName,
    category: resolved.category,
    color: resolved.color,
    confidence: resolved.source === "fallback" ? "low" : resolved.confidence,
    source: resolved.source === "offline" ? "offline" : resolved.source === "tag" ? "tag" : "inferred",
    distanceMeters: distanceMeters(latitude, longitude, pointLat, pointLon),
    descriptor: describeCandidate(tags),
    areaLabel,
  } satisfies NearbyMerchantCandidate;
}

async function fetchWithTimeout(url: string, init: RequestInit | undefined, timeoutMs: number, timeoutMessage: string) {
  const controller = new AbortController();
  const timeout = globalThis.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw new Error(timeoutMessage);
    }
    throw error;
  } finally {
    globalThis.clearTimeout(timeout);
  }
}

async function fetchReverseLookup(latitude: number, longitude: number) {
  const response = await fetchWithTimeout(
    `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${latitude}&lon=${longitude}&zoom=18&addressdetails=1&namedetails=1`,
    undefined,
    REVERSE_LOOKUP_TIMEOUT_MS,
    "Reverse lookup timed out"
  );
  if (!response.ok) {
    throw new Error("Reverse lookup failed");
  }
  return (await response.json()) as ReverseLookupResponse;
}

async function fetchNativeNearbyCandidates(latitude: number, longitude: number, radiusMeters: number, limit: number) {
  const plugin = getNativeNearbyPlacesPlugin();
  if (!plugin) return [];

  const response = await plugin.search({
    latitude,
    longitude,
    radiusMeters,
    limit: Math.max(limit, 12),
  });
  return Array.isArray(response.places) ? response.places : [];
}

function parseNativeLocationResponse(response: NativeNearbyPlacesResponse) {
  const latitude = Number(response.latitude);
  const longitude = Number(response.longitude);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
    throw new Error("Current location is unavailable. Try again when the location indicator is active.");
  }

  const accuracy = response.accuracyMeters == null ? null : Number(response.accuracyMeters);
  return {
    latitude,
    longitude,
    accuracyMeters: typeof accuracy === "number" && Number.isFinite(accuracy) && accuracy >= 0 ? accuracy : null,
  };
}

export async function fetchCurrentNativeNearbyMerchantCandidates({
  radiusMeters,
  limit = 6,
}: {
  radiusMeters?: number | null;
  limit?: number;
}): Promise<CurrentNearbyLookupResult | null> {
  const plugin = getNativeNearbyPlacesPlugin();
  if (!plugin?.searchCurrent) return null;

  const primaryRadius = resolveNearbySearchRadius(null, radiusMeters);
  const response = await plugin.searchCurrent({
    radiusMeters: primaryRadius,
    limit: Math.max(limit, 12),
  });
  const position = parseNativeLocationResponse(response);
  const reverseData = await fetchReverseLookup(position.latitude, position.longitude).catch(() => null);
  const areaLabel = response.areaLabel || getAreaLabel(reverseData);
  const nativeCandidates = normalizeNativeCandidates(
    Array.isArray(response.places) ? response.places : [],
    position.latitude,
    position.longitude,
    areaLabel,
    primaryRadius
  );

  if (nativeCandidates.length > 0) {
    const candidates = mergeNearbyCandidates(nativeCandidates, limit);
    nearbyLookupCache.set(buildCacheKey(position.latitude, position.longitude, primaryRadius), {
      ts: Date.now(),
      value: { areaLabel, candidates },
    });
    return { areaLabel, candidates, position };
  }

  const fallback = await fetchNearbyMerchantCandidates({
    ...position,
    radiusMeters: primaryRadius,
    limit,
  });
  return { ...fallback, position };
}

async function fetchNominatimSearchCandidates(latitude: number, longitude: number, radiusMeters: number) {
  const viewbox = buildSearchViewbox(latitude, longitude, radiusMeters);
  const terms = ["restaurant", "coffee", "supermarket", "store", "gas station", "pharmacy"];
  const lookups = await Promise.allSettled(
    terms.map(async (term) => {
      const params = new URLSearchParams({
        format: "jsonv2",
        addressdetails: "1",
        extratags: "1",
        namedetails: "1",
        bounded: "1",
        limit: "8",
        viewbox,
        q: term,
      });
      const response = await fetchWithTimeout(
        `https://nominatim.openstreetmap.org/search?${params.toString()}`,
        undefined,
        NOMINATIM_SEARCH_TIMEOUT_MS,
        "Nearby place search timed out"
      );
      if (!response.ok) {
        throw new Error(`Nearby place search failed with ${response.status}`);
      }
      const data = await response.json();
      return Array.isArray(data) ? data as NominatimSearchResult[] : [];
    })
  );

  return lookups.flatMap((result) => (result.status === "fulfilled" ? result.value : []));
}

async function fetchOverpassCandidates(latitude: number, longitude: number, radiusMeters: number) {
  const query = `
[out:json][timeout:12];
(
  node(around:${radiusMeters},${latitude},${longitude})[name][shop];
  way(around:${radiusMeters},${latitude},${longitude})[name][shop];
  relation(around:${radiusMeters},${latitude},${longitude})[name][shop];
  node(around:${radiusMeters},${latitude},${longitude})[brand][shop];
  way(around:${radiusMeters},${latitude},${longitude})[brand][shop];
  relation(around:${radiusMeters},${latitude},${longitude})[brand][shop];
  node(around:${radiusMeters},${latitude},${longitude})[name][amenity~"restaurant|fast_food|cafe|ice_cream|bar|pub|pharmacy|fuel|car_rental|cinema|theatre"];
  way(around:${radiusMeters},${latitude},${longitude})[name][amenity~"restaurant|fast_food|cafe|ice_cream|bar|pub|pharmacy|fuel|car_rental|cinema|theatre"];
  relation(around:${radiusMeters},${latitude},${longitude})[name][amenity~"restaurant|fast_food|cafe|ice_cream|bar|pub|pharmacy|fuel|car_rental|cinema|theatre"];
  node(around:${radiusMeters},${latitude},${longitude})[brand][amenity~"restaurant|fast_food|cafe|ice_cream|bar|pub|pharmacy|fuel|car_rental|cinema|theatre"];
  way(around:${radiusMeters},${latitude},${longitude})[brand][amenity~"restaurant|fast_food|cafe|ice_cream|bar|pub|pharmacy|fuel|car_rental|cinema|theatre"];
  relation(around:${radiusMeters},${latitude},${longitude})[brand][amenity~"restaurant|fast_food|cafe|ice_cream|bar|pub|pharmacy|fuel|car_rental|cinema|theatre"];
  node(around:${radiusMeters},${latitude},${longitude})[name][tourism~"hotel|motel|guest_house"];
  way(around:${radiusMeters},${latitude},${longitude})[name][tourism~"hotel|motel|guest_house"];
  relation(around:${radiusMeters},${latitude},${longitude})[name][tourism~"hotel|motel|guest_house"];
  node(around:${radiusMeters},${latitude},${longitude})[name][leisure~"fitness_centre|sports_centre"];
  way(around:${radiusMeters},${latitude},${longitude})[name][leisure~"fitness_centre|sports_centre"];
  relation(around:${radiusMeters},${latitude},${longitude})[name][leisure~"fitness_centre|sports_centre"];
);
out center tags 24;
`;

  const lookups = await Promise.allSettled(
    OVERPASS_ENDPOINTS.map(async (endpoint) => {
      const response = await fetchWithTimeout(
        endpoint,
        {
          method: "POST",
          headers: { "Content-Type": "text/plain;charset=UTF-8" },
          body: query,
        },
        OVERPASS_LOOKUP_TIMEOUT_MS,
        "Nearby lookup timed out"
      );

      if (!response.ok) {
        throw new Error(`Nearby lookup failed with ${response.status}`);
      }

      const data = (await response.json()) as { elements?: OverpassElement[] };
      return Array.isArray(data.elements) ? data.elements : [];
    })
  );

  const fulfilled = lookups.filter(
    (result): result is PromiseFulfilledResult<OverpassElement[]> => result.status === "fulfilled"
  );
  const nonEmpty = fulfilled.find((result) => result.value.length > 0);
  if (nonEmpty) return nonEmpty.value;
  if (fulfilled[0]) return fulfilled[0].value;

  const firstError = lookups.find((result): result is PromiseRejectedResult => result.status === "rejected")?.reason;
  throw firstError instanceof Error ? firstError : new Error("Nearby lookup failed");
}

function buildReverseFallbackCandidate(reverseData: ReverseLookupResponse | null, areaLabel: string | null) {
  const reverseTags = {
    shop: reverseData?.address?.shop,
    amenity: reverseData?.address?.amenity,
  };
  if (!hasMerchantPoiTag(reverseTags)) return null;

  const name =
    reverseData?.name ||
    reverseData?.namedetails?.name ||
    reverseData?.address?.shop ||
    reverseData?.address?.amenity ||
    null;

  if (!name || !isUsefulCandidateName(name)) return null;

  const resolved = resolveNearbyCategory(name, reverseTags);
  return {
    id: "reverse:fallback",
    name,
    category: resolved.category,
    color: resolved.color,
    confidence: resolved.source === "fallback" ? "low" : resolved.confidence,
    source: "fallback" as const,
    distanceMeters: null,
    descriptor: areaLabel ? "Nearby place" : null,
    areaLabel,
  } satisfies NearbyMerchantCandidate;
}

export function formatNearbyDistance(distanceMeters: number | null | undefined) {
  if (distanceMeters == null || !Number.isFinite(Number(distanceMeters))) return "Nearby";
  const value = Number(distanceMeters);
  if (value < 80) return `${Math.max(5, Math.round(value / 5) * 5)} m`;
  if (value < 1000) return `${Math.round(value / 10) * 10} m`;
  return `${(value / 1000).toFixed(1)} km`;
}

export function deriveNearbyCandidate(
  input: { name: string; tags?: Record<string, string | undefined>; distanceMeters?: number | null; areaLabel?: string | null }
) {
  const resolved = resolveNearbyCategory(input.name, input.tags || {});
  return {
    id: compactKey(input.name),
    name: input.name,
    category: resolved.category,
    color: resolved.color,
    confidence: resolved.confidence,
    source: resolved.source,
    distanceMeters: input.distanceMeters ?? null,
    descriptor: describeCandidate(input.tags || {}),
    areaLabel: input.areaLabel || null,
  } satisfies NearbyMerchantCandidate;
}

export function mergeNearbyMerchantCandidates(candidates: NearbyMerchantCandidate[], limit = 6) {
  return mergeNearbyCandidates(candidates, limit);
}

export async function fetchNearbyMerchantCandidates({
  latitude,
  longitude,
  accuracyMeters,
  radiusMeters,
  limit = 6,
}: {
  latitude: number;
  longitude: number;
  accuracyMeters?: number | null;
  radiusMeters?: number | null;
  limit?: number;
}) {
  const primaryRadius = resolveNearbySearchRadius(accuracyMeters, radiusMeters);
  const cacheKey = buildCacheKey(latitude, longitude, primaryRadius);
  const cached = nearbyLookupCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < CACHE_TTL_MS) {
    return cached.value;
  }

  const expandedRadius = getExpandedSearchRadius(primaryRadius);
  const shouldPreloadExpanded = expandedRadius > primaryRadius;
  const reverseLookupPromise = fetchReverseLookup(latitude, longitude);
  const nativeLookupPromise = fetchNativeNearbyCandidates(latitude, longitude, primaryRadius, Math.max(limit, 12));
  const overpassLookupPromise = fetchOverpassCandidates(latitude, longitude, primaryRadius);
  const expandedOverpassLookupPromise = shouldPreloadExpanded
    ? fetchOverpassCandidates(latitude, longitude, expandedRadius)
    : Promise.resolve([]);

  const [reverseResult, nativeResult] = await Promise.allSettled([
    reverseLookupPromise,
    nativeLookupPromise,
  ]);

  const reverseData = reverseResult.status === "fulfilled" ? reverseResult.value : null;
  const areaLabel = getAreaLabel(reverseData);

  const nativeCandidates = nativeResult.status === "fulfilled"
    ? normalizeNativeCandidates(nativeResult.value, latitude, longitude, areaLabel, primaryRadius)
    : [];
  if (nativeCandidates.length > 0) {
    const candidates = mergeNearbyCandidates(nativeCandidates, limit);
    const result = { areaLabel, candidates };
    nearbyLookupCache.set(cacheKey, { ts: Date.now(), value: result });
    return result;
  }

  const [overpassResult, expandedOverpassResult] = await Promise.allSettled([
    overpassLookupPromise,
    expandedOverpassLookupPromise,
  ]);
  let rawCandidates = overpassResult.status === "fulfilled"
    ? normalizeOverpassCandidates(overpassResult.value, latitude, longitude, areaLabel)
    : [];

  if (
    shouldPreloadExpanded &&
    shouldExpandSearchArea(primaryRadius, rawCandidates.length, areaLabel) &&
    expandedOverpassResult.status === "fulfilled"
  ) {
    const expandedCandidates = normalizeOverpassCandidates(expandedOverpassResult.value, latitude, longitude, areaLabel);
    rawCandidates = mergeNearbyCandidates([...rawCandidates, ...expandedCandidates], Math.max(limit, 8));
  }

  if (rawCandidates.length === 0) {
    try {
      const searchPlaces = await fetchNominatimSearchCandidates(latitude, longitude, primaryRadius);
      rawCandidates = mergeNearbyCandidates(
        normalizeNominatimCandidates(searchPlaces, latitude, longitude, areaLabel),
        Math.max(limit, 8)
      );
    } catch {
      // Keep the reverse fallback path available when provider search fails.
    }
  }

  const candidates = mergeNearbyCandidates(
    rawCandidates.length > 0 ? rawCandidates : [buildReverseFallbackCandidate(reverseData, areaLabel)].filter(Boolean) as NearbyMerchantCandidate[],
    limit
  );

  const result = { areaLabel, candidates };
  if (candidates.length > 0) {
    nearbyLookupCache.set(cacheKey, { ts: Date.now(), value: result });
  } else {
    nearbyLookupCache.delete(cacheKey);
  }
  return result;
}
