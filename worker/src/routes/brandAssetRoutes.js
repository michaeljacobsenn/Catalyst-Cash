import { resolveServerBrandDomain } from "../lib/brandResolution.js";

const DEFAULT_BRAND_ASSET_TTL_SECONDS = 7 * 24 * 60 * 60;
const BRAND_ASSET_TIMEOUT_MS = 8_000;
const BRAND_ASSET_CACHE_VERSION = "v2";
const DOMAIN_RE = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/i;
const BLOCKED_HOST_RE = /(?:^|\.)localhost$|(?:^|\.)local$|(?:^|\.)internal$/i;
const COMPOUND_PUBLIC_SUFFIXES = new Set([
  "co.uk",
  "com.au",
  "com.br",
  "com.mx",
  "com.sg",
  "co.jp",
  "co.nz",
]);

function normalizeDomain(value) {
  const raw = String(value || "").trim().toLowerCase();
  if (!raw || raw.length > 253) return "";
  let hostname = raw;
  try {
    hostname = raw.includes("://") ? new URL(raw).hostname : new URL(`https://${raw}`).hostname;
  } catch {
    hostname = raw.split("/")[0] || "";
  }
  hostname = hostname.replace(/^www\./, "").replace(/\.$/, "");
  if (!DOMAIN_RE.test(hostname) || BLOCKED_HOST_RE.test(hostname)) return "";
  if (/^\d+\.\d+\.\d+\.\d+$/.test(hostname) || hostname.includes(":")) return "";
  return hostname;
}

function normalizeSize(value) {
  const size = Number.parseInt(String(value || ""), 10);
  if (!Number.isFinite(size)) return 128;
  return Math.min(512, Math.max(64, size));
}

function getRootDomainFallback(domain) {
  const normalized = normalizeDomain(domain);
  if (!normalized) return "";
  const parts = normalized.split(".");
  if (parts.length <= 2) return "";
  const suffix = parts.slice(-2).join(".");
  const depth = COMPOUND_PUBLIC_SUFFIXES.has(suffix) ? 3 : 2;
  if (parts.length <= depth) return "";
  return parts.slice(-depth).join(".");
}

function getLogoDevToken(env) {
  // LOGO_DEV_TOKEN enables the backend brand-logo proxy that fetches high-resolution
  // Logo.dev images without exposing the token to the browser. Without it, the route
  // returns 503 and the app falls back to bundled official SVGs, public site icons,
  // and neutral category glyphs. Create a Community plan token at https://www.logo.dev/.
  return String(env?.LOGO_DEV_TOKEN || env?.VITE_LOGO_DEV_TOKEN || "").trim();
}

function errorResponse(status, message, cors, buildHeaders) {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: buildHeaders(cors, {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    }),
  });
}

async function fetchLogoDevAsset({ domain, size, token, fetchWithTimeout }) {
  const params = new URLSearchParams({
    token,
    size: String(size),
    format: "png",
    greyscale: "false",
    retina: "true",
    fallback: "404",
  });
  const sourceUrl = `https://img.logo.dev/${encodeURIComponent(domain)}?${params.toString()}`;
  return fetchWithTimeout(
    sourceUrl,
    {
      headers: {
        Accept: "image/png,image/webp,image/svg+xml,image/*;q=0.8",
        "User-Agent": "CatalystCash/1.0 (+https://catalystcash.app)",
      },
    },
    BRAND_ASSET_TIMEOUT_MS,
  );
}

async function fetchLogoDevAssetWithFallback({ domain, size, token, fetchWithTimeout }) {
  const rootDomain = getRootDomainFallback(domain);
  const candidates = rootDomain && rootDomain !== domain ? [domain, rootDomain] : [domain];
  let response = null;
  let resolvedDomain = domain;
  for (const candidate of candidates) {
    resolvedDomain = candidate;
    response = await fetchLogoDevAsset({ domain: candidate, size, token, fetchWithTimeout });
    if (response.ok || response.status !== 404) break;
  }
  return { response, resolvedDomain };
}

export async function handleBrandAssetRoute({
  request,
  url,
  env,
  cors,
  buildHeaders,
  fetchWithTimeout,
}) {
  if (!url.pathname.startsWith("/api/brand-assets/")) return null;
  if (request.method !== "GET") {
    return errorResponse(405, "Method not allowed", cors, buildHeaders);
  }

  const token = getLogoDevToken(env);
  if (!token) {
    return errorResponse(503, "Brand asset provider is not configured", cors, buildHeaders);
  }

  const parts = url.pathname.split("/").filter(Boolean);
  const kind = parts[2] || "";
  const key = decodeURIComponent(parts[3] || "");
  const explicitDomain = normalizeDomain(url.searchParams.get("domain"));
  const routeResolvedDomain = explicitDomain || resolveServerBrandDomain({
    kind,
    key,
    label: url.searchParams.get("label"),
    env,
  });
  const domain = normalizeDomain(routeResolvedDomain);
  if (!domain) {
    return errorResponse(404, "Brand domain unresolved", cors, buildHeaders);
  }

  const size = normalizeSize(url.searchParams.get("size"));
  const cacheKey = `https://brand-assets.internal/${BRAND_ASSET_CACHE_VERSION}/logo-dev/${domain}/${size}`;
  const cache = caches.default;
  const cached = await cache.match(cacheKey);
  if (cached) {
    return new Response(cached.body, {
      status: 200,
      headers: buildHeaders(cors, {
        "Content-Type": cached.headers.get("Content-Type") || "image/png",
        "Cache-Control": `public, max-age=${DEFAULT_BRAND_ASSET_TTL_SECONDS}, immutable`,
        "X-Brand-Asset-Source": "cache",
      }),
    });
  }

  let providerResponse;
  let providerResolvedDomain = domain;
  try {
    const result = await fetchLogoDevAssetWithFallback({ domain, size, token, fetchWithTimeout });
    providerResponse = result.response;
    providerResolvedDomain = result.resolvedDomain;
  } catch {
    return errorResponse(502, "Brand asset provider unavailable", cors, buildHeaders);
  }

  if (!providerResponse.ok) {
    const providerStatus = [404, 429, 503].includes(providerResponse.status) ? providerResponse.status : 502;
    return errorResponse(providerStatus, "Brand asset unavailable", cors, buildHeaders);
  }

  const contentType = providerResponse.headers.get("Content-Type") || "image/png";
  if (!/^image\//i.test(contentType)) {
    return errorResponse(502, "Brand asset provider returned a non-image response", cors, buildHeaders);
  }

  const bytes = await providerResponse.arrayBuffer();
  if (bytes.byteLength < 1024) {
    return errorResponse(404, "Brand asset is too small for this UI", cors, buildHeaders);
  }

  const responseHeaders = {
    "Content-Type": contentType,
    "Cache-Control": `public, max-age=${DEFAULT_BRAND_ASSET_TTL_SECONDS}, immutable`,
    "X-Brand-Asset-Source": "logo-dev",
    "X-Brand-Asset-Domain": providerResolvedDomain,
    ...(providerResolvedDomain === domain ? {} : { "X-Brand-Asset-Requested-Domain": domain }),
  };
  const cachedResponse = new Response(bytes.slice(0), {
    status: 200,
    headers: responseHeaders,
  });
  await cache.put(cacheKey, cachedResponse.clone());

  return new Response(bytes, {
    status: 200,
    headers: buildHeaders(cors, responseHeaders),
  });
}

export const __brandAssetRouteInternals = {
  BRAND_ASSET_CACHE_VERSION,
  getRootDomainFallback,
  normalizeDomain,
  normalizeSize,
};
