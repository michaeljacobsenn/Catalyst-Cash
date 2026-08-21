const MARKET_SYMBOL_RE = /^[A-Z0-9]{1,10}(?:[.-][A-Z0-9]{1,10}){0,2}$/;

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

function finiteNumber(value) {
  if (value == null || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function lastPositiveNumber(values) {
  if (!Array.isArray(values)) return null;
  for (let index = values.length - 1; index >= 0; index -= 1) {
    const value = finiteNumber(values[index]);
    if (value != null && value > 0) return value;
  }
  return null;
}

function buildMarketQuote({
  symbol,
  price,
  previousClose,
  change,
  changePct,
  name,
  currency,
}) {
  const normalizedPrice = finiteNumber(price);
  if (normalizedPrice == null || normalizedPrice <= 0) return null;

  const normalizedPreviousClose = finiteNumber(previousClose);
  const safePreviousClose = normalizedPreviousClose != null && normalizedPreviousClose > 0
    ? normalizedPreviousClose
    : null;
  const computedChange = safePreviousClose != null ? normalizedPrice - safePreviousClose : null;
  const normalizedChange = finiteNumber(change) ?? computedChange;
  const normalizedChangePct = finiteNumber(changePct) ??
    (safePreviousClose != null ? (computedChange / safePreviousClose) * 100 : null);
  const normalizedSymbol = String(symbol || "").trim().toUpperCase();

  return {
    price: normalizedPrice,
    previousClose: safePreviousClose,
    change: normalizedChange == null ? null : +normalizedChange.toFixed(2),
    changePct: normalizedChangePct == null ? null : +normalizedChangePct.toFixed(2),
    name: String(name || normalizedSymbol).trim().slice(0, 160) || normalizedSymbol,
    currency: /^[A-Z]{3}$/.test(String(currency || "").trim().toUpperCase())
      ? String(currency).trim().toUpperCase()
      : "USD",
  };
}

export async function handleMarketRoute({
  request,
  url,
  cors,
  buildHeaders,
  fetchWithTimeout,
  MARKET_TIMEOUT_MS,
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

  const cacheKey = `https://market-data.internal/${symbols.sort().join(",")}`;
  const cache = caches.default;
  const cached = await cache.match(cacheKey);
  if (cached) {
    const body = await cached.text();
    return new Response(body, {
      status: 200,
      headers: buildHeaders(cors, { "Content-Type": "application/json", "X-Cache": "HIT" }),
    });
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
      let price = null;
      let prevClose = null;
      let name = sym;

      if (yfData[sym]) {
        const directSymbolData = yfData[sym];
        price = lastPositiveNumber(directSymbolData.close);
        prevClose = directSymbolData.chartPreviousClose ?? directSymbolData.previousClose ?? null;
        name = directSymbolData.symbol || sym;
      } else if (yfData?.spark?.result) {
        const spark = yfData.spark.result.find((row) => row.symbol === sym);
        if (spark?.response?.[0]?.meta) {
          const meta = spark.response[0].meta;
          price = meta.regularMarketPrice ?? meta.previousClose ?? null;
          prevClose = meta.previousClose ?? null;
          name = meta.shortName || meta.symbol || sym;
        }
      }

      const quote = buildMarketQuote({
        symbol: sym,
        price,
        previousClose: prevClose,
        name,
        currency: "USD",
      });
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
          const symbol = String(quote?.symbol || "").trim().toUpperCase();
          if (!symbols.includes(symbol)) continue;
          const normalizedQuote = buildMarketQuote({
            symbol,
            price: quote.regularMarketPrice,
            previousClose: quote.regularMarketPreviousClose,
            change: quote.regularMarketChange,
            changePct: quote.regularMarketChangePercent,
            name: quote.shortName || quote.longName || symbol,
            currency: quote.currency,
          });
          if (normalizedQuote) result[symbol] = normalizedQuote;
        }
      }
    }

    const json = JSON.stringify({ data: result, fetchedAt: Date.now() });
    await cache.put(cacheKey, new Response(json, { headers: { "Cache-Control": "max-age=900" } }));

    return new Response(json, {
      status: 200,
      headers: buildHeaders(cors, { "Content-Type": "application/json", "X-Cache": "MISS" }),
    });
  } catch {
    return new Response(JSON.stringify({ error: "Market data unavailable" }), {
      status: 502,
      headers: buildHeaders(cors, { "Content-Type": "application/json" }),
    });
  }
}

export const __marketRouteInternals = {
  MARKET_SYMBOL_RE,
  buildMarketQuote,
  buildYahooUrl,
  lastPositiveNumber,
  normalizeMarketSymbols,
};
