const DEFAULT_BRAND_ASSET_TTL_SECONDS = 7 * 24 * 60 * 60;
const BRAND_ASSET_TIMEOUT_MS = 8_000;
const DOMAIN_RE = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/i;
const BLOCKED_HOST_RE = /(?:^|\.)localhost$|(?:^|\.)local$|(?:^|\.)internal$/i;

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

  const domain = normalizeDomain(url.searchParams.get("domain"));
  if (!domain) {
    return errorResponse(400, "A valid public brand domain is required", cors, buildHeaders);
  }

  const size = normalizeSize(url.searchParams.get("size"));
  const cacheKey = `https://brand-assets.internal/logo-dev/${domain}/${size}`;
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
  try {
    providerResponse = await fetchLogoDevAsset({ domain, size, token, fetchWithTimeout });
  } catch {
    return errorResponse(502, "Brand asset provider unavailable", cors, buildHeaders);
  }

  if (!providerResponse.ok) {
    return errorResponse(providerResponse.status === 404 ? 404 : 502, "Brand asset unavailable", cors, buildHeaders);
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
    "X-Brand-Asset-Domain": domain,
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
  normalizeDomain,
  normalizeSize,
};
