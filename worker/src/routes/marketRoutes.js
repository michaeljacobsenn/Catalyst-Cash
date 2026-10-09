import { reserveRateLimit } from "../lib/aiQuota.js";

const MARKET_SYMBOL_RE = /^[A-Z0-9]{1,10}(?:[.-][A-Z0-9]{1,10}){0,2}$/;
const MARKET_RATE_LIMIT_WINDOW_MS = 60 * 1000;
const DEFAULT_MARKET_IP_LIMIT = 60;
const MARKET_CACHE_SCHEMA_VERSION = 2;
const MARKET_CACHE_NAMESPACE = "v2";

function normalizeMarketSymbols(rawSymbols) {
  const values = String(rawSymbols || "")
    .split(",")
    .map((symbol) => symbol.trim().toUpperCase())
    .filter(Boolean);
  const symbols = [...new Set(values)];
  const invalidSymbols = symbols.filter((symbol) => !MARKET_SYMBOL_RE.test(symbol));
  return { symbols, invalidSymbols };
}

function buildYahooUrl(baseUrl, params) {
  const url = new URL(baseUrl);
  url.search = new URLSearchParams(params).toString();
  return url.toString();
}

function parsePositiveInteger(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

function normalizeProviderObservedAt(value) {
  if (value === null || value === undefined || value === "") return null;
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) return null;
  const epochMs = numeric < 1_000_000_000_000 ? numeric * 1000 : numeric;
  const date = new Date(epochMs);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function normalizePositivePrice(value) {
  const numeric = Number(value);
  return Number.isFinite(numeric) && numeric > 0 ? numeric : null;
}

function normalizeProviderCurrency(value) {
  return typeof value === "string" && /^[A-Z]{3}$/.test(value) ? value : null;
}

function buildObservedQuote({
  price,
  previousClose,
  name,
  currency,
  providerObservedAt,
}) {
  const livePrice = normalizePositivePrice(price);
  const observedAt = normalizeProviderObservedAt(providerObservedAt);
  const normalizedCurrency = normalizeProviderCurrency(currency);
  if (livePrice === null || observedAt === null || normalizedCurrency === null) return null;

  const priorClose = normalizePositivePrice(previousClose);
  return {
    price: livePrice,
    previousClose: priorClose,
    change: priorClose === null ? null : +(livePrice - priorClose).toFixed(2),
    changePct: priorClose === null ? null : +(((livePrice - priorClose) / priorClose) * 100).toFixed(2),
    name,
    currency: normalizedCurrency,
    observedAt,
  };
}

function sanitizeCachedMarketPayload(payload, symbols) {
  if (
    !payload
    || typeof payload !== "object"
    || Array.isArray(payload)
    || payload.schemaVersion !== MARKET_CACHE_SCHEMA_VERSION
    || !payload.data
    || typeof payload.data !== "object"
    || Array.isArray(payload.data)
  ) {
    return null;
  }

  const requestedSymbols = new Set(symbols);
  if (Object.keys(payload.data).some((symbol) => !requestedSymbols.has(symbol))) return null;

  const data = {};
  for (const symbol of symbols) {
    const rawQuote = payload.data[symbol];
    if (rawQuote === undefined) continue;
    if (!rawQuote || typeof rawQuote !== "object" || Array.isArray(rawQuote)) return null;

    const observedAtMs = Date.parse(String(rawQuote.observedAt || ""));
    const quote = buildObservedQuote({
      price: rawQuote.price,
      previousClose: rawQuote.previousClose,
      name: rawQuote.name,
      currency: rawQuote.currency,
      providerObservedAt: observedAtMs,
    });
    if (!quote || quote.observedAt !== rawQuote.observedAt) return null;
    data[symbol] = quote;
  }

  const fetchedAt = Number(payload.fetchedAt);
  if (!Number.isFinite(fetchedAt) || fetchedAt <= 0) return null;
  return {
    schemaVersion: MARKET_CACHE_SCHEMA_VERSION,
    data,
    fetchedAt,
  };
}

function readLatestObservedClose(row) {
  const closes = Array.isArray(row?.close) ? row.close : [];
  const timestamps = Array.isArray(row?.timestamp) ? row.timestamp : [];
  for (let index = closes.length - 1; index >= 0; index -= 1) {
    const price = normalizePositivePrice(closes[index]);
    const observedAt = normalizeProviderObservedAt(timestamps[index]);
    if (price !== null && observedAt !== null) {
      return { price, providerObservedAt: timestamps[index] };
    }
  }
  return null;
}

function hasRateLimiterBinding(env) {
  return Boolean(
    env?.RATE_LIMITER
    && typeof env.RATE_LIMITER.idFromName === "function"
    && typeof env.RATE_LIMITER.get === "function"
  );
}

function readClientIp(request) {
  const cfIp = request.headers.get("CF-Connecting-IP");
  if (cfIp) return cfIp.trim();
  const forwarded = request.headers.get("X-Forwarded-For");
  return forwarded ? forwarded.split(",")[0].trim() : "";
}

function sanitizeRateLimitKeyPart(value) {
  return String(value || "unknown-ip")
    .replace(/[^a-zA-Z0-9_.:@-]/g, "_")
    .slice(0, 160);
}

async function enforceMarketRateLimit(request, env) {
  if (!hasRateLimiterBinding(env)) {
    return { available: false, allowed: false };
  }

  const windowMs = parsePositiveInteger(env.MARKET_RATE_LIMIT_WINDOW_MS, MARKET_RATE_LIMIT_WINDOW_MS);
  const limit = parsePositiveInteger(env.MARKET_IP_RATE_LIMIT, DEFAULT_MARKET_IP_LIMIT);
  const now = Date.now();
  const period = Math.floor(now / windowMs);
  const retryAfter = Math.max(1, Math.ceil((((period + 1) * windowMs) - now) / 1000));

  try {
    const result = await reserveRateLimit({
      allowed: true,
      count: 0,
      remaining: limit,
      limit,
      retryAfter,
      key: `market-ip-${sanitizeRateLimitKeyPart(readClientIp(request))}`,
      periodKey: `market:${period}`,
    }, env);
    return { available: true, allowed: result.allowed, retryAfter };
  } catch {
    return { available: false, allowed: false };
  }
}

export async function handleMarketRoute({
  request,
  url,
  cors,
  buildHeaders,
  fetchWithTimeout,
  MARKET_TIMEOUT_MS,
  env,
}) {
  if (url.pathname !== "/market" || request.method !== "GET") return null;

  const { symbols, invalidSymbols } = normalizeMarketSymbols(url.searchParams.get("symbols"));
  if (symbols.length === 0 || symbols.length > 20) {
    return new Response(JSON.stringify({ error: "Provide 1-20 comma-separated symbols" }), {
      status: 400,
      headers: buildHeaders(cors, { "Content-Type": "application/json" }),
    });
  }
  if (invalidSymbols.length > 0) {
    return new Response(JSON.stringify({ error: "Invalid market symbol" }), {
      status: 400,
      headers: buildHeaders(cors, { "Content-Type": "application/json" }),
    });
  }

  const rateLimit = await enforceMarketRateLimit(request, env);
  if (!rateLimit.available) {
    return new Response(JSON.stringify({ error: "market_rate_limiter_unavailable" }), {
      status: 503,
      headers: buildHeaders(cors, {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      }),
    });
  }
  if (!rateLimit.allowed) {
    return new Response(JSON.stringify({ error: "rate_limited" }), {
      status: 429,
      headers: buildHeaders(cors, {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
        "Retry-After": String(rateLimit.retryAfter),
      }),
    });
  }

  const cacheKey = `https://market-data.internal/${MARKET_CACHE_NAMESPACE}/${symbols.sort().join(",")}`;
  const cache = caches.default;
  const cached = await cache.match(cacheKey);
  if (cached) {
    try {
      const payload = sanitizeCachedMarketPayload(await cached.json(), symbols);
      if (payload) {
        return new Response(JSON.stringify(payload), {
          status: 200,
          headers: buildHeaders(cors, { "Content-Type": "application/json", "X-Cache": "HIT" }),
        });
      }
    } catch {
      // Invalid or legacy cache entries are ignored and refreshed from the provider.
    }
  }

  try {
    const yfUrl = buildYahooUrl("https://query1.finance.yahoo.com/v8/finance/spark", {
      symbols: symbols.join(","),
      range: "1d",
      interval: "1d",
    });
    const yfRes = await fetchWithTimeout(
      yfUrl,
      {
        headers: { "User-Agent": "Mozilla/5.0 (compatible; CatalystCash/1.0)", Accept: "application/json" },
      },
      MARKET_TIMEOUT_MS
    );
    if (!yfRes.ok) throw new Error(`Yahoo Finance returned ${yfRes.status}`);
    const yfData = await yfRes.json();

    const result = {};
    for (const sym of symbols) {
      let quote = null;

      if (yfData[sym]) {
        const directSymbolData = yfData[sym];
        const latest = readLatestObservedClose(directSymbolData);
        if (latest) {
          quote = buildObservedQuote({
            price: latest.price,
            previousClose: directSymbolData.chartPreviousClose ?? directSymbolData.previousClose,
            name: directSymbolData.symbol || sym,
            currency: directSymbolData.currency,
            providerObservedAt: latest.providerObservedAt,
          });
        }
      } else if (yfData?.spark?.result) {
        const spark = yfData.spark.result.find((row) => row.symbol === sym);
        if (spark?.response?.[0]?.meta) {
          const meta = spark.response[0].meta;
          quote = buildObservedQuote({
            price: meta.regularMarketPrice,
            previousClose: meta.previousClose,
            name: meta.shortName || meta.symbol || sym,
            currency: meta.currency,
            providerObservedAt: meta.regularMarketTime,
          });
        }
      }

      if (quote) result[sym] = quote;
    }

    if (Object.keys(result).length === 0) {
      const fallbackUrl = buildYahooUrl("https://query2.finance.yahoo.com/v6/finance/quote", {
        symbols: symbols.join(","),
      });
      const fallbackRes = await fetchWithTimeout(
        fallbackUrl,
        {
          headers: { "User-Agent": "Mozilla/5.0 (compatible; CatalystCash/1.0)", Accept: "application/json" },
        },
        MARKET_TIMEOUT_MS
      );
      if (fallbackRes.ok) {
        const fallbackData = await fallbackRes.json();
        for (const quote of fallbackData?.quoteResponse?.result || []) {
          const symbol = String(quote?.symbol || "");
          if (!symbols.includes(symbol)) continue;
          const observedQuote = buildObservedQuote({
            price: quote.regularMarketPrice,
            previousClose: quote.regularMarketPreviousClose,
            name: quote.shortName || quote.longName || quote.symbol,
            currency: quote.currency,
            providerObservedAt: quote.regularMarketTime,
          });
          if (observedQuote) result[symbol] = observedQuote;
        }
      }
    }

    const json = JSON.stringify({
      schemaVersion: MARKET_CACHE_SCHEMA_VERSION,
      data: result,
      fetchedAt: Date.now(),
    });
    await cache.put(cacheKey, new Response(json, { headers: { "Cache-Control": "max-age=900" } }));

    return new Response(json, {
      status: 200,
      headers: buildHeaders(cors, { "Content-Type": "application/json", "X-Cache": "MISS" }),
    });
  } catch {
    // Candidate hardening kept over live: provider error text is not echoed to clients.
    return new Response(JSON.stringify({ error: "Market data unavailable" }), {
      status: 502,
      headers: buildHeaders(cors, { "Content-Type": "application/json" }),
    });
  }
}

export const __marketRouteInternals = {
  MARKET_SYMBOL_RE,
  buildObservedQuote,
  buildYahooUrl,
  enforceMarketRateLimit,
  hasRateLimiterBinding,
  normalizeMarketSymbols,
  normalizeProviderCurrency,
  normalizeProviderObservedAt,
  sanitizeCachedMarketPayload,
  readLatestObservedClose,
};
