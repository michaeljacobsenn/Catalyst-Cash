import {
  CATALOG_SIGNATURE_ALGORITHM,
  canonicalCatalogJson,
  signCatalogEnvelope,
  verifyCatalogEnvelopeSignature,
} from "../../../shared/catalogEnvelopeSignature.js";
import {
  ACTIVE_CATALOG_SIGNING_KEY_ID,
  PINNED_CATALOG_PUBLIC_KEYS,
} from "../../../shared/catalogSigningKeys.js";
import { validateOtaDataSections } from "../../../shared/otaDataSections.js";
import {
  normalizeIdleCashRatePolicy,
  reviewIdleCashRatePolicy,
  strictIdleCashDateKey,
} from "../../../shared/idleCashRatePolicy.js";
import { fetchOfficialIdleCashRatePolicy } from "../lib/idleCashRatePolicy.js";

const PUBLIC_CATALOG_ID = "public";
const DEFAULT_PUBLIC_CATALOG_SOURCE_URL = "https://catalystcash.app/data/catalog.json";
const PUBLIC_CATALOG_REFRESH_MAX_AGE_MS = 25 * 60 * 60 * 1000;
const PUBLIC_CATALOG_SOURCE_TIMEOUT_MS = 10_000;
const PUBLIC_CATALOG_MAX_REVIEW_AGE_DAYS = 90;
const PUBLIC_WELCOME_BONUS_MAX_VERIFIED_AGE_DAYS = 65;
const PUBLIC_CARD_INCENTIVE_MAX_VERIFIED_AGE_DAYS = 180;
const SAFE_VERSION_PATTERN = /^[A-Za-z0-9._:-]{1,80}$/;
const CATALOG_ROUTE_PATHS = new Set(["/data/catalog.json", "/catalog.json", "/api/catalog"]);

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function toIsoDate(value) {
  return strictIdleCashDateKey(value);
}

function isExpiredByDate(value, now, exactInstantValue = null) {
  const exactInstant = Date.parse(String(exactInstantValue || ""));
  if (Number.isFinite(exactInstant)) return exactInstant < now.getTime();
  const day = toIsoDate(value);
  if (!day) return false;
  const expiresAt = new Date(`${day}T23:59:59.999Z`);
  return Number.isFinite(expiresAt.getTime()) && expiresAt.getTime() < now.getTime();
}

function isNotStartedByDate(value, now) {
  const day = toIsoDate(value);
  if (!day) return false;
  const startsAt = new Date(`${day}T00:00:00.000Z`);
  return Number.isFinite(startsAt.getTime()) && startsAt.getTime() > now.getTime();
}

function pruneRowsByActiveWindow(rows, { startField, endField, endInstantField }, now) {
  if (!Array.isArray(rows)) {
    return { kept: null, removedExpired: 0, removedNotStarted: 0, before: 0, after: 0 };
  }
  const kept = [];
  let removedExpired = 0;
  let removedNotStarted = 0;
  for (const row of rows) {
    if (endField && isExpiredByDate(row?.[endField], now, endInstantField ? row?.[endInstantField] : null)) {
      removedExpired += 1;
      continue;
    }
    if (startField && isNotStartedByDate(row?.[startField], now)) {
      removedNotStarted += 1;
      continue;
    }
    kept.push(row);
  }
  return {
    kept,
    removedExpired,
    removedNotStarted,
    before: rows.length,
    after: kept.length,
  };
}

function buildFreshnessReview(rows, { dateField, maxAgeDays, now }) {
  if (!Array.isArray(rows)) {
    return { maxAgeDays, missingDate: 0, staleDate: 0, needsReview: 0 };
  }
  const maxAgeMs = maxAgeDays * 24 * 60 * 60 * 1000;
  let missingDate = 0;
  let staleDate = 0;
  for (const row of rows) {
    const timestamp = Date.parse(String(row?.[dateField] || ""));
    if (!Number.isFinite(timestamp)) {
      missingDate += 1;
      continue;
    }
    if ((now.getTime() - timestamp) > maxAgeMs) staleDate += 1;
  }
  return {
    maxAgeDays,
    missingDate,
    staleDate,
    needsReview: missingDate + staleDate,
  };
}

function normalizeVersion(value, fallback) {
  const text = String(value || "").trim();
  return SAFE_VERSION_PATTERN.test(text) ? text : fallback;
}

function getCatalogGeneratedAtMs(catalog) {
  const timestamp = new Date(String(catalog?.generatedAt || "")).getTime();
  return Number.isFinite(timestamp) ? timestamp : 0;
}

function catalogHasOutOfWindowRows(catalog, now) {
  const idleCashReview = reviewIdleCashRatePolicy(
    catalog?.IDLE_CASH_RATE_POLICY,
    now.toISOString().slice(0, 10)
  );
  return (
    (Array.isArray(catalog?.PUBLIC_OFFERS) && catalog.PUBLIC_OFFERS.some((offer) => isExpiredByDate(offer?.expiresAt, now) || isNotStartedByDate(offer?.startsAt, now))) ||
    (Array.isArray(catalog?.PUBLIC_WELCOME_BONUSES) && catalog.PUBLIC_WELCOME_BONUSES.some((bonus) => isExpiredByDate(bonus?.endsAt, now, bonus?.endsAtInstant) || isNotStartedByDate(bonus?.startsAt, now))) ||
    (Array.isArray(catalog?.PUBLIC_CARD_INCENTIVES) && catalog.PUBLIC_CARD_INCENTIVES.some((incentive) => isExpiredByDate(incentive?.endsAt, now) || isNotStartedByDate(incentive?.startsAt, now))) ||
    idleCashReview.needsReview > 0
  );
}

function buildIdleCashPolicyReview(policy, now, refresh = {}) {
  const review = reviewIdleCashRatePolicy(policy, now.toISOString().slice(0, 10));
  return {
    present: review.present,
    valid: review.valid,
    asOf: review.newestAsOf,
    oldestAsOf: review.oldestAsOf,
    ageDays: Number.isFinite(review.ageDays) ? review.ageDays : null,
    maxAgeDays: review.maxAgeDays,
    rowCount: review.rowCount,
    staleRows: review.staleRows,
    futureRows: review.futureRows,
    needsReview: review.needsReview,
    refreshStatus: refresh.status || "source_policy",
    fallbackReason: refresh.fallbackReason || null,
  };
}

export function shouldRefreshStoredPublicCatalog(catalog, now = new Date(), options = {}) {
  if (!isPlainObject(catalog)) return true;
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) return true;
  if (catalogHasOutOfWindowRows(catalog, now)) return true;
  if (
    options.requiresSignature &&
    (
      !isPlainObject(catalog.signature) ||
      catalog.signature.algorithm !== CATALOG_SIGNATURE_ALGORITHM ||
      catalog.signature.keyId !== ACTIVE_CATALOG_SIGNING_KEY_ID
    )
  ) return true;
  const generatedAtMs = getCatalogGeneratedAtMs(catalog);
  return !generatedAtMs || (now.getTime() - generatedAtMs) > PUBLIC_CATALOG_REFRESH_MAX_AGE_MS;
}

export function prunePublicCatalog(sourceCatalog, options = {}) {
  if (!isPlainObject(sourceCatalog)) throw new Error("catalog_source_not_object");
  const now = options.now instanceof Date ? options.now : new Date(options.now || Date.now());
  if (!Number.isFinite(now.getTime())) throw new Error("catalog_reference_date_invalid");

  const sourceVersion = normalizeVersion(
    sourceCatalog.catalogVersion || sourceCatalog.version,
    "unknown"
  );
  const dateKey = now.toISOString().slice(0, 10);
  const catalogVersion = normalizeVersion(`${sourceVersion}.server-${dateKey}`, sourceVersion);
  const publicOffers = pruneRowsByActiveWindow(sourceCatalog.PUBLIC_OFFERS, { startField: "startsAt", endField: "expiresAt" }, now);
  const publicWelcomeBonuses = pruneRowsByActiveWindow(
    sourceCatalog.PUBLIC_WELCOME_BONUSES,
    { startField: "startsAt", endField: "endsAt", endInstantField: "endsAtInstant" },
    now
  );
  const publicCardIncentives = pruneRowsByActiveWindow(sourceCatalog.PUBLIC_CARD_INCENTIVES, { startField: "startsAt", endField: "endsAt" }, now);
  const generatedAt = now.toISOString();

  const envelope = {
    ...sourceCatalog,
    schemaVersion: 2,
    version: catalogVersion,
    catalogVersion,
    generatedAt,
    serverCatalog: {
      sourceVersion,
      sourceGeneratedAt: sourceCatalog.generatedAt || null,
      sourceReviewedAt: sourceCatalog.reviewedAt || sourceCatalog.catalogReviewedAt || null,
      prunedAt: generatedAt,
      publicOffers: {
        before: publicOffers.before,
        after: publicOffers.after,
        removedExpired: publicOffers.removedExpired,
        removedNotStarted: publicOffers.removedNotStarted,
        reviewFreshness: buildFreshnessReview(publicOffers.kept, {
          dateField: "verifiedAt",
          maxAgeDays: PUBLIC_CATALOG_MAX_REVIEW_AGE_DAYS,
          now,
        }),
      },
      publicWelcomeBonuses: {
        before: publicWelcomeBonuses.before,
        after: publicWelcomeBonuses.after,
        removedExpired: publicWelcomeBonuses.removedExpired,
        removedNotStarted: publicWelcomeBonuses.removedNotStarted,
        reviewFreshness: buildFreshnessReview(publicWelcomeBonuses.kept, {
          dateField: "verifiedAt",
          maxAgeDays: PUBLIC_WELCOME_BONUS_MAX_VERIFIED_AGE_DAYS,
          now,
        }),
      },
      publicCardIncentives: {
        before: publicCardIncentives.before,
        after: publicCardIncentives.after,
        removedExpired: publicCardIncentives.removedExpired,
        removedNotStarted: publicCardIncentives.removedNotStarted,
        reviewFreshness: buildFreshnessReview(publicCardIncentives.kept, {
          dateField: "verifiedAt",
          maxAgeDays: PUBLIC_CARD_INCENTIVE_MAX_VERIFIED_AGE_DAYS,
          now,
        }),
      },
      idleCashRatePolicy: buildIdleCashPolicyReview(
        sourceCatalog.IDLE_CASH_RATE_POLICY,
        now,
        options.idleCashRefresh
      ),
    },
  };
  delete envelope.signature;
  delete envelope.publicKey;

  if (publicOffers.kept) envelope.PUBLIC_OFFERS = publicOffers.kept;
  if (publicWelcomeBonuses.kept) envelope.PUBLIC_WELCOME_BONUSES = publicWelcomeBonuses.kept;
  if (publicCardIncentives.kept) envelope.PUBLIC_CARD_INCENTIVES = publicCardIncentives.kept;

  return {
    envelope,
    stats: envelope.serverCatalog,
  };
}

function bytesToHex(bytes) {
  return [...bytes]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

export async function catalogSourceCanonicalHash(catalog) {
  if (!isPlainObject(catalog)) throw new Error("catalog_source_not_object");
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(canonicalCatalogJson(catalog))
  );
  return bytesToHex(new Uint8Array(digest));
}

async function assertGovernedCatalogSource(catalog, env) {
  if (Object.hasOwn(catalog, "signature") || Object.hasOwn(catalog, "publicKey")) {
    throw new Error("catalog_source_transport_metadata_forbidden");
  }
  const expectedHash = String(env?.CATALOG_PUBLIC_SOURCE_CANONICAL_HASH || "")
    .trim()
    .toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(expectedHash)) {
    throw new Error("catalog_source_hash_missing_or_invalid");
  }
  const actualHash = await catalogSourceCanonicalHash(catalog);
  if (actualHash !== expectedHash) throw new Error("catalog_source_hash_mismatch");
  return actualHash;
}

export async function signPublicCatalogEnvelope(envelope, env, options = {}) {
  const now = options.now instanceof Date ? options.now : new Date(options.now || Date.now());
  const otaDataSections = validateOtaDataSections(envelope, { now });
  if (!otaDataSections.ok) throw new Error("catalog_ota_data_sections_invalid");
  if (
    envelope?.IDLE_CASH_RATE_POLICY != null &&
    !normalizeIdleCashRatePolicy(envelope.IDLE_CASH_RATE_POLICY)
  ) {
    throw new Error("catalog_idle_cash_rate_policy_invalid");
  }
  const privateKeyPkcs8 = String(
    env?.CATALOG_SIGNING_P256_PRIVATE_KEY_PKCS8_B64URL || ""
  ).trim();
  if (!privateKeyPkcs8) throw new Error("catalog_signing_private_key_missing");
  const keyId = normalizeVersion(
    env?.CATALOG_SIGNING_KEY_ID,
    ACTIVE_CATALOG_SIGNING_KEY_ID
  );
  if (keyId !== ACTIVE_CATALOG_SIGNING_KEY_ID) {
    throw new Error("catalog_signing_key_id_unpinned");
  }
  return signCatalogEnvelope(envelope, {
    privateKeyPkcs8,
    keyId,
  });
}

async function ensurePublicCatalogTable(db) {
  if (!db) return false;
  await db.prepare(
    `CREATE TABLE IF NOT EXISTS public_catalog_snapshots (
      catalog_id TEXT PRIMARY KEY,
      catalog_version TEXT NOT NULL,
      generated_at TEXT NOT NULL,
      source_url TEXT,
      payload_json TEXT NOT NULL,
      stats_json TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`
  ).bind().run();
  return true;
}

async function loadStoredPublicCatalog(db) {
  if (!db) return null;
  await ensurePublicCatalogTable(db);
  const row = await db.prepare(
    "SELECT payload_json FROM public_catalog_snapshots WHERE catalog_id = ?"
  ).bind(PUBLIC_CATALOG_ID).first();
  if (!row?.payload_json) return null;
  try {
    const parsed = JSON.parse(row.payload_json);
    return isPlainObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

async function storePublicCatalogSnapshot(db, envelope, stats, sourceUrl) {
  if (!db || !isPlainObject(envelope)) return false;
  await ensurePublicCatalogTable(db);
  await db.prepare(
    `INSERT INTO public_catalog_snapshots (
       catalog_id,
       catalog_version,
       generated_at,
       source_url,
       payload_json,
       stats_json
     ) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(catalog_id) DO UPDATE SET
       catalog_version = excluded.catalog_version,
       generated_at = excluded.generated_at,
       source_url = excluded.source_url,
       payload_json = excluded.payload_json,
       stats_json = excluded.stats_json,
       updated_at = CURRENT_TIMESTAMP`
  ).bind(
    PUBLIC_CATALOG_ID,
    String(envelope.catalogVersion || envelope.version || ""),
    String(envelope.generatedAt || ""),
    sourceUrl || null,
    JSON.stringify(envelope),
    JSON.stringify(stats || {})
  ).run();
  return true;
}

async function loadSourceCatalog(env, { fetchWithTimeout, timeoutMs = PUBLIC_CATALOG_SOURCE_TIMEOUT_MS } = {}) {
  const inlineCatalog = String(env?.PUBLIC_CATALOG_JSON || "").trim();
  if (inlineCatalog) {
    return {
      catalog: JSON.parse(inlineCatalog),
      sourceUrl: "env:PUBLIC_CATALOG_JSON",
    };
  }

  const sourceUrl = String(env?.PUBLIC_CATALOG_SOURCE_URL || DEFAULT_PUBLIC_CATALOG_SOURCE_URL).trim();
  const fetcher = typeof fetchWithTimeout === "function" ? fetchWithTimeout : fetch;
  const response = await fetcher(sourceUrl, {
    headers: { Accept: "application/json" },
  }, timeoutMs);
  if (!response?.ok) throw new Error("catalog_source_fetch_failed");
  return {
    catalog: await response.json(),
    sourceUrl,
  };
}

export async function publishLatestPublicCatalog(env, options = {}) {
  const now = options.now instanceof Date ? options.now : new Date(options.now || Date.now());
  const { catalog, sourceUrl } = await loadSourceCatalog(env, options);
  const sourceCanonicalHash = await assertGovernedCatalogSource(catalog, env);
  let publishCatalog = catalog;
  let idleCashRefresh = { status: "source_policy", fallbackReason: null };
  try {
    const idleCashRatePolicy = await fetchOfficialIdleCashRatePolicy({
      fetchWithTimeout: options.fetchWithTimeout,
      now,
      timeoutMs: options.timeoutMs || PUBLIC_CATALOG_SOURCE_TIMEOUT_MS,
    });
    publishCatalog = { ...catalog, IDLE_CASH_RATE_POLICY: idleCashRatePolicy };
    idleCashRefresh = { status: "official_live", fallbackReason: null };
  } catch (error) {
    const errorCode = String(error?.message || "idle_cash_rate_refresh_failed");
    idleCashRefresh = {
      status: "source_fallback",
      fallbackReason: /^idle_cash_rate_[a-z_]+$/.test(errorCode)
        ? errorCode
        : "idle_cash_rate_refresh_failed",
    };
    if (typeof options.workerLog === "function") {
      options.workerLog(env, "warn", "catalog", "Official idle-cash rate refresh failed; preserving fail-closed source policy", { error });
    }
  }
  const { envelope, stats } = prunePublicCatalog(publishCatalog, { now, idleCashRefresh });
  const signedEnvelope = await signPublicCatalogEnvelope(envelope, env, { now });
  const stored = await storePublicCatalogSnapshot(env?.DB, signedEnvelope, stats, sourceUrl);
  return {
    envelope: signedEnvelope,
    stats,
    sourceUrl,
    stored,
    sourceCanonicalHash,
  };
}

function jsonResponse(body, status, cors, buildHeaders, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: buildHeaders(cors, {
      "Content-Type": "application/json",
      "Cache-Control": "public, max-age=3600, stale-while-revalidate=86400",
      ...extraHeaders,
    }),
  });
}

function readBearerToken(request) {
  const authHeader = request.headers.get("Authorization") || "";
  return authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
}

function hasAdminCatalogAccess(request, env) {
  const expected = String(env?.CATALOG_ADMIN_TOKEN || env?.ADMIN_TOKEN || "").trim();
  return Boolean(expected && readBearerToken(request) === expected);
}

async function publishWithLogging(env, options) {
  try {
    return await publishLatestPublicCatalog(env, options);
  } catch (error) {
    if (typeof options?.workerLog === "function") {
      options.workerLog(env, "warn", "catalog", "Public catalog refresh failed", { error });
    }
    throw error;
  }
}

export async function handleCatalogRoute({
  request,
  url,
  env,
  ctx,
  cors,
  buildHeaders,
  fetchWithTimeout,
  workerLog,
}) {
  const isCatalogRead = CATALOG_ROUTE_PATHS.has(url.pathname);
  const isAdminRefresh = url.pathname === "/api/admin/catalog/refresh";
  if (!isCatalogRead && !isAdminRefresh) return null;

  if (isAdminRefresh) {
    if (request.method !== "POST") {
      return jsonResponse({ error: "Method not allowed" }, 405, cors, buildHeaders);
    }
    if (!hasAdminCatalogAccess(request, env)) {
      return jsonResponse({ error: "Unauthorized" }, 401, cors, buildHeaders);
    }
    try {
      const result = await publishWithLogging(env, { fetchWithTimeout, workerLog });
      return jsonResponse({
        ok: true,
        version: result.envelope.catalogVersion || result.envelope.version,
        generatedAt: result.envelope.generatedAt,
        signed: Boolean(result.envelope.signature),
        stored: result.stored,
        sourceUrl: result.sourceUrl,
        stats: result.stats,
      }, 200, cors, buildHeaders);
    } catch {
      return jsonResponse({ error: "catalog_refresh_failed" }, 502, cors, buildHeaders);
    }
  }

  if (request.method !== "GET") {
    return jsonResponse({ error: "Method not allowed" }, 405, cors, buildHeaders);
  }

  const now = new Date();
  try {
    const stored = await loadStoredPublicCatalog(env?.DB);
    const storedSignature = stored
      ? await verifyCatalogEnvelopeSignature(stored, {
          pinnedKeys: PINNED_CATALOG_PUBLIC_KEYS,
        })
      : { valid: false, reason: "catalog_snapshot_missing" };
    if (
      stored &&
      storedSignature.valid &&
      !shouldRefreshStoredPublicCatalog(stored, now, { requiresSignature: true })
    ) {
      return jsonResponse(stored, 200, cors, buildHeaders, { "X-Catalog-Source": "d1" });
    }

    const result = await publishWithLogging(env, { fetchWithTimeout, workerLog, now });
    return jsonResponse(result.envelope, 200, cors, buildHeaders, {
      "X-Catalog-Source": result.stored ? "source-d1" : "source",
    });
  } catch (error) {
    if (typeof workerLog === "function") {
      workerLog(env, "warn", "catalog", "Serving fallback public catalog failed", { error });
    }
    const stored = await loadStoredPublicCatalog(env?.DB).catch(() => null);
    const storedSignature = stored
      ? await verifyCatalogEnvelopeSignature(stored, {
          pinnedKeys: PINNED_CATALOG_PUBLIC_KEYS,
        })
      : { valid: false, reason: "catalog_snapshot_missing" };
    if (stored && storedSignature.valid) {
      const { envelope } = prunePublicCatalog(stored, { now });
      const signed = await signPublicCatalogEnvelope(envelope, env, { now });
      if (ctx?.waitUntil) {
        ctx.waitUntil(storePublicCatalogSnapshot(env?.DB, signed, signed.serverCatalog, "stored-fallback"));
      }
      return jsonResponse(signed, 200, cors, buildHeaders, { "X-Catalog-Source": "d1-pruned" });
    }
    return jsonResponse({ error: "catalog_unavailable" }, 503, cors, buildHeaders);
  }
}
