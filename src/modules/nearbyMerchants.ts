import { Capacitor, registerPlugin } from "@capacitor/core";
import type { MerchantCategory } from "../types/index.js";
import { inferMerchantIdentity, normalizeMerchantName } from "../../shared/merchantIdentity.js";
import { extractCategoryByKeywords, MERCHANT_DATABASE } from "./merchantDatabase.js";

const CATEGORY_EVIDENCE_TRUST = Symbol("catalyst-category-evidence-trust");
const CATEGORY_EVIDENCE_HASH_PATTERN = /^[a-f0-9]{64}$/;
const TRUSTED_CATEGORY_PROVIDERS = new Set(["mapkit", "plaid"]);
const TRUSTED_REWARD_CATEGORIES = new Set<MerchantCategory>([
  "dining",
  "groceries",
  "gas",
  "travel",
  "transit",
  "online_shopping",
  "home_improvement",
  "wholesale_clubs",
  "streaming",
  "drugstores",
  "utilities",
  "shipping",
  "catch-all",
]);

type CategoryEvidenceBase = Readonly<{
  schemaVersion: 1;
  category: MerchantCategory;
  recordId: string;
  [CATEGORY_EVIDENCE_TRUST]: true;
}>;

export type CategoryEvidenceProvenance =
  | (CategoryEvidenceBase & Readonly<{
      origin: "user-confirmed";
      confirmationId: string;
      confirmedAt: string;
    }>)
  | (CategoryEvidenceBase & Readonly<{
      origin: "provider-receipt";
      provider: "mapkit" | "plaid";
      providerRecordId: string;
      providerCategoryCode: string;
      observedAt: string;
      immutable: true;
    }>)
  | (CategoryEvidenceBase & Readonly<{
      origin: "catalog-receipt";
      bindingId: string;
      proofRef: string;
      observedAt: string;
      contentHash: string;
      immutable: true;
    }>);

function nonEmptyEvidenceValue(value: unknown) {
  return typeof value === "string" && value.trim().length > 0;
}

function canonicalEvidenceTimestamp(value: unknown) {
  if (typeof value !== "string" || !value) return false;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString() === value;
}

function isTrustedCategoryEvidenceShape(value: unknown): value is CategoryEvidenceProvenance {
  if (!value || typeof value !== "object" || !Object.isFrozen(value)) return false;
  const candidate = value as Record<PropertyKey, unknown>;
  if (
    candidate[CATEGORY_EVIDENCE_TRUST] !== true ||
    candidate.schemaVersion !== 1 ||
    !TRUSTED_REWARD_CATEGORIES.has(candidate.category as MerchantCategory) ||
    !nonEmptyEvidenceValue(candidate.recordId)
  ) {
    return false;
  }

  if (candidate.origin === "user-confirmed") {
    return nonEmptyEvidenceValue(candidate.confirmationId) && canonicalEvidenceTimestamp(candidate.confirmedAt);
  }
  if (candidate.origin === "provider-receipt") {
    return (
      candidate.immutable === true &&
      TRUSTED_CATEGORY_PROVIDERS.has(String(candidate.provider || "")) &&
      nonEmptyEvidenceValue(candidate.providerRecordId) &&
      nonEmptyEvidenceValue(candidate.providerCategoryCode) &&
      canonicalEvidenceTimestamp(candidate.observedAt)
    );
  }
  if (candidate.origin === "catalog-receipt") {
    return (
      candidate.immutable === true &&
      nonEmptyEvidenceValue(candidate.bindingId) &&
      nonEmptyEvidenceValue(candidate.proofRef) &&
      canonicalEvidenceTimestamp(candidate.observedAt) &&
      CATEGORY_EVIDENCE_HASH_PATTERN.test(String(candidate.contentHash || ""))
    );
  }
  return false;
}

function createTrustedMapKitCategoryEvidence(input: {
  category: MerchantCategory;
  recordId: string;
  providerRecordId: string;
  providerCategoryCode: string;
  observedAt: string;
}): CategoryEvidenceProvenance | null {
  if (
    !TRUSTED_REWARD_CATEGORIES.has(input.category) ||
    !nonEmptyEvidenceValue(input.recordId) ||
    !nonEmptyEvidenceValue(input.providerRecordId) ||
    !nonEmptyEvidenceValue(input.providerCategoryCode) ||
    !canonicalEvidenceTimestamp(input.observedAt)
  ) {
    return null;
  }
  return Object.freeze({
    schemaVersion: 1 as const,
    origin: "provider-receipt" as const,
    category: input.category,
    recordId: input.recordId.trim(),
    provider: "mapkit" as const,
    providerRecordId: input.providerRecordId.trim(),
    providerCategoryCode: input.providerCategoryCode.trim(),
    observedAt: input.observedAt,
    immutable: true as const,
    [CATEGORY_EVIDENCE_TRUST]: true as const,
  });
}

export function categoryEvidenceQualifies(
  evidence: unknown,
  {
    category,
    recordId,
    providerCategoryCode,
  }: {
    category: MerchantCategory;
    recordId: string | null | undefined;
    providerCategoryCode?: string | number | null;
  }
): evidence is CategoryEvidenceProvenance {
  if (
    !isTrustedCategoryEvidenceShape(evidence) ||
    evidence.category !== category ||
    !nonEmptyEvidenceValue(recordId) ||
    evidence.recordId !== String(recordId).trim()
  ) {
    return false;
  }
  return evidence.origin !== "provider-receipt" ||
    providerCategoryCode == null ||
    evidence.providerCategoryCode === String(providerCategoryCode).trim();
}

export interface NearbyMerchantCandidate {
  id: string;
  name: string;
  category: MerchantCategory;
  color: string | null;
  distanceMeters: number | null;
  confidence: "high" | "medium" | "low";
  source: "offline" | "tag" | "inferred" | "fallback";
  categoryEvidence?: CategoryEvidenceProvenance | null;
  descriptor: string | null;
  areaLabel: string | null;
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
const nearbyLookupCache = new Map<string, { ts: number; value: NearbyLookupResult }>();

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

function getNativeNearbyPlacesPlugin() {
  const trustedNative = Capacitor.isNativePlatform();
  if (trustedNative) {
    return { plugin: NativeNearbyPlaces, trustedNative };
  }

  const nativeBridge = globalThis as typeof globalThis & {
    Capacitor?: { Plugins?: Record<string, unknown> };
  };
  const plugin = nativeBridge.Capacitor?.Plugins?.NearbyPlaces as NativeNearbyPlacesPlugin | undefined;
  return plugin && typeof plugin.search === "function" ? { plugin, trustedNative: false } : null;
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

function resolveProviderCategory(tags: Record<string, string | undefined>) {
  const candidates = [
    [tags.shop, SHOP_CATEGORY_MAP],
    [tags.amenity, AMENITY_CATEGORY_MAP],
    [tags.tourism, TOURISM_CATEGORY_MAP],
    [tags.leisure, LEISURE_CATEGORY_MAP],
  ] as const;
  for (const [code, catalog] of candidates) {
    if (code && catalog[code]) return { category: catalog[code] as MerchantCategory, code };
  }
  return null;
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
  providerCategory: MerchantCategory | null;
} {
  const providerCategory = resolveProviderCategory(tags);
  const tagCategory = providerCategory?.category || null;
  const exactMatch = findMerchantDatabaseMatch(name);
  if (exactMatch) {
    return {
      category: exactMatch.category as MerchantCategory,
      color: exactMatch.color || null,
      confidence: "high" as const,
      source: "offline" as const,
      providerCategory: tagCategory === exactMatch.category ? tagCategory : null,
    };
  }

  if (tagCategory) {
    return {
      category: tagCategory,
      color: null,
      confidence: "medium" as const,
      source: "tag" as const,
      providerCategory: tagCategory,
    };
  }

  const inferred = inferMerchantIdentity({ merchantName: name });
  if (inferred.rewardCategory) {
    return {
      category: inferred.rewardCategory as MerchantCategory,
      color: null,
      confidence: inferred.confidence === "high" ? "high" : "medium",
      source: "inferred" as const,
      providerCategory: null,
    };
  }

  const keywordCategory = extractCategoryByKeywords(name) as MerchantCategory | null;
  if (keywordCategory) {
    return {
      category: keywordCategory,
      color: null,
      confidence: "medium" as const,
      source: "inferred" as const,
      providerCategory: null,
    };
  }

  return {
    category: "catch-all" as MerchantCategory,
    color: null,
    confidence: "low" as const,
    source: "fallback" as const,
    providerCategory: null,
  };
}

function isUsefulCandidateName(name: string) {
  const trimmed = String(name || "").trim();
  if (!trimmed) return false;
  return !SKIP_NAME_PATTERNS.some((pattern) => pattern.test(trimmed));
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

function normalizeNativeCandidates(
  places: NativeNearbyPlace[],
  latitude: number,
  longitude: number,
  areaLabel: string | null,
  radiusMeters: number,
  trustedNative: boolean
) {
  return places
    .map((place) => normalizeNativeCandidate(place, latitude, longitude, areaLabel, radiusMeters, trustedNative))
    .filter(Boolean) as NearbyMerchantCandidate[];
}

function normalizeNativeCandidate(
  place: NativeNearbyPlace,
  latitude: number,
  longitude: number,
  areaLabel: string | null,
  radiusMeters: number,
  trustedNative: boolean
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
  const candidateId = "native:" + id;
  const categoryEvidence =
    trustedNative && resolved.providerCategory === resolved.category && place.id && place.categoryHint
      ? createTrustedMapKitCategoryEvidence({
          category: resolved.category,
          recordId: candidateId,
          providerRecordId: String(place.id),
          providerCategoryCode: String(place.categoryHint),
          observedAt: new Date().toISOString(),
        })
      : null;

  return {
    id: candidateId,
    name,
    category: resolved.category,
    color: resolved.color,
    confidence: resolved.source === "fallback" ? "medium" : resolved.confidence,
    source: resolved.source === "fallback" ? "inferred" : resolved.source,
    categoryEvidence,
    distanceMeters: safeDistance,
    descriptor: place.descriptor || describeCandidate(tags),
    areaLabel,
  } satisfies NearbyMerchantCandidate;
}

async function fetchNativeNearbyLookup(latitude: number, longitude: number, radiusMeters: number, limit: number) {
  const nativeSource = getNativeNearbyPlacesPlugin();
  if (!nativeSource) return null;

  const response = await nativeSource.plugin.search({
    latitude,
    longitude,
    radiusMeters,
    limit: Math.max(limit, 12),
  });
  return { response, trustedNative: nativeSource.trustedNative };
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
  const nativeSource = getNativeNearbyPlacesPlugin();
  if (!nativeSource?.plugin.searchCurrent) return null;

  const primaryRadius = resolveNearbySearchRadius(null, radiusMeters);
  const response = await nativeSource.plugin.searchCurrent({
    radiusMeters: primaryRadius,
    limit: Math.max(limit, 12),
  });
  const position = parseNativeLocationResponse(response);
  const areaLabel = String(response.areaLabel || "").trim() || null;
  const nativeCandidates = normalizeNativeCandidates(
    Array.isArray(response.places) ? response.places : [],
    position.latitude,
    position.longitude,
    areaLabel,
    primaryRadius,
    nativeSource.trustedNative
  );

  const candidates = mergeNearbyCandidates(nativeCandidates, limit);
  const cacheKey = buildCacheKey(position.latitude, position.longitude, primaryRadius);
  if (candidates.length > 0) {
    nearbyLookupCache.set(cacheKey, {
      ts: Date.now(),
      value: { areaLabel, candidates },
    });
  } else {
    nearbyLookupCache.delete(cacheKey);
  }
  return { areaLabel, candidates, position };
}

export function formatNearbyDistance(distanceMeters: number | null | undefined) {
  if (distanceMeters == null || !Number.isFinite(Number(distanceMeters))) return "Nearby";
  const value = Number(distanceMeters);
  if (value < 80) return `${Math.max(5, Math.round(value / 5) * 5)} m`;
  if (value < 1000) return `${Math.round(value / 10) * 10} m`;
  return `${(value / 1000).toFixed(1)} km`;
}

export function deriveNearbyCandidate(
  input: {
    name: string;
    tags?: Record<string, string | undefined>;
    distanceMeters?: number | null;
    areaLabel?: string | null;
  }
) {
  const tags = input.tags || {};
  const resolved = resolveNearbyCategory(input.name, tags);
  const id = compactKey(input.name);
  return {
    id,
    name: input.name,
    category: resolved.category,
    color: resolved.color,
    confidence: resolved.confidence,
    source: resolved.source,
    categoryEvidence: null,
    distanceMeters: input.distanceMeters ?? null,
    descriptor: describeCandidate(tags),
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

  const nativeLookup = await fetchNativeNearbyLookup(latitude, longitude, primaryRadius, limit).catch(() => null);
  const nativeResponse = nativeLookup?.response;
  const areaLabel = String(nativeResponse?.areaLabel || "").trim() || null;
  const candidates = mergeNearbyCandidates(
    normalizeNativeCandidates(
      Array.isArray(nativeResponse?.places) ? nativeResponse.places : [],
      latitude,
      longitude,
      areaLabel,
      primaryRadius,
      nativeLookup?.trustedNative === true
    ),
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
