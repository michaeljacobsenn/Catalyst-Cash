import { afterEach, describe, expect, it, vi } from "vitest";
import worker from "../index.js";
import { handleMarketRoute, __marketRouteInternals } from "./marketRoutes.js";

const cors = { "Access-Control-Allow-Origin": "*" };
const buildHeaders = (base, extra = {}) => ({ ...base, ...extra });
const PROVIDER_OBSERVED_AT = "2026-07-28T15:00:00.000Z";
const PROVIDER_OBSERVED_SECONDS = Date.parse(PROVIDER_OBSERVED_AT) / 1000;

function stubCache(hit = null) {
  const cache = {
    match: vi.fn(async () => hit),
    put: vi.fn(async () => undefined),
  };
  vi.stubGlobal("caches", { default: cache });
  return cache;
}

function availableRateLimiter() {
  return {
    idFromName: vi.fn((name) => name),
    get: vi.fn(() => ({
      fetch: vi.fn(async () =>
        new Response(JSON.stringify({ count: 1, allowed: true }), {
          headers: { "Content-Type": "application/json" },
        })
      ),
    })),
  };
}

async function route(
  path,
  fetchWithTimeout = vi.fn(),
  env = { RATE_LIMITER: availableRateLimiter() },
) {
  const request = new Request(`https://api.test${path}`, { method: "GET" });
  return handleMarketRoute({
    request,
    url: new URL(request.url),
    cors,
    buildHeaders,
    fetchWithTimeout,
    MARKET_TIMEOUT_MS: 1000,
    env,
  });
}

describe("market routes", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("rejects symbols that do not match the strict market symbol pattern", async () => {
    const fetchWithTimeout = vi.fn();

    const response = await route("/market?symbols=AAPL,MSFT%0D%0AHost:evil.test", fetchWithTimeout);

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "Invalid market symbol" });
    expect(fetchWithTimeout).not.toHaveBeenCalled();
  });

  it("builds Yahoo spark URLs with URLSearchParams for validated symbols", async () => {
    const cache = stubCache();
    const fetchWithTimeout = vi.fn(async (input) => {
      const yahooUrl = new URL(String(input));
      expect(yahooUrl.origin).toBe("https://query1.finance.yahoo.com");
      expect(yahooUrl.pathname).toBe("/v8/finance/spark");
      expect(yahooUrl.searchParams.get("symbols")).toBe("AAPL,BRK-B,BTC-USD");
      expect(yahooUrl.searchParams.get("range")).toBe("1d");
      expect(yahooUrl.searchParams.get("interval")).toBe("1d");
      expect(String(input)).toContain("symbols=AAPL%2CBRK-B%2CBTC-USD");
      return new Response(JSON.stringify({
        spark: {
          result: [
            { symbol: "AAPL", response: [{ meta: { regularMarketPrice: 210, previousClose: 200, regularMarketTime: PROVIDER_OBSERVED_SECONDS, symbol: "AAPL", currency: "CAD" } }] },
            { symbol: "BRK-B", response: [{ meta: { regularMarketPrice: 500, previousClose: 490, regularMarketTime: PROVIDER_OBSERVED_SECONDS, symbol: "BRK-B", currency: "JPY" } }] },
            { symbol: "BTC-USD", response: [{ meta: { regularMarketPrice: 65000, previousClose: 64000, regularMarketTime: PROVIDER_OBSERVED_SECONDS, symbol: "BTC-USD", currency: "USD" } }] },
          ],
        },
      }), { headers: { "Content-Type": "application/json" } });
    });

    const response = await route("/market?symbols=AAPL,BRK-B,BTC-USD", fetchWithTimeout);

    expect(response.status).toBe(200);
    expect(fetchWithTimeout).toHaveBeenCalledTimes(1);
    expect(cache.put).toHaveBeenCalledTimes(1);
    const payload = await response.json();
    expect(payload.data).toMatchObject({
      AAPL: {
        price: 210,
        previousClose: 200,
        change: 10,
        changePct: 5,
        currency: "CAD",
        observedAt: PROVIDER_OBSERVED_AT,
      },
      "BRK-B": { price: 500, previousClose: 490, currency: "JPY", observedAt: PROVIDER_OBSERVED_AT },
      "BTC-USD": { price: 65000, previousClose: 64000, currency: "USD", observedAt: PROVIDER_OBSERVED_AT },
    });
  });

  it("builds Yahoo fallback quote URLs with URLSearchParams", async () => {
    stubCache();
    const fetchWithTimeout = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ spark: { result: [] } })))
      .mockImplementationOnce(async (input) => {
        const yahooUrl = new URL(String(input));
        expect(yahooUrl.origin).toBe("https://query2.finance.yahoo.com");
        expect(yahooUrl.pathname).toBe("/v6/finance/quote");
        expect(yahooUrl.searchParams.get("symbols")).toBe("VTI,VXUS");
        expect(String(input)).toContain("symbols=VTI%2CVXUS");
        return new Response(JSON.stringify({
          quoteResponse: {
            result: [
              {
                symbol: "VTI",
                regularMarketPrice: 300,
                regularMarketPreviousClose: 295,
                regularMarketChange: 5,
                regularMarketChangePercent: 1.6949,
                regularMarketTime: PROVIDER_OBSERVED_SECONDS,
                shortName: "Vanguard Total Stock Market ETF",
                currency: "USD",
              },
            ],
          },
        }), { headers: { "Content-Type": "application/json" } });
      });

    const response = await route("/market?symbols=VTI,VXUS", fetchWithTimeout);

    expect(response.status).toBe(200);
    expect(fetchWithTimeout).toHaveBeenCalledTimes(2);
    const payload = await response.json();
    expect(payload.data.VTI).toMatchObject({
      price: 300,
      previousClose: 295,
      change: 5,
      changePct: 1.69,
      name: "Vanguard Total Stock Market ETF",
      currency: "USD",
      observedAt: PROVIDER_OBSERVED_AT,
    });
  });

  it("binds direct close prices to their matching provider observation timestamp", async () => {
    stubCache();
    const fetchWithTimeout = vi.fn(async () =>
      new Response(JSON.stringify({
        VTI: {
          symbol: "VTI",
          close: [299, 300],
          timestamp: [PROVIDER_OBSERVED_SECONDS - 60, PROVIDER_OBSERVED_SECONDS],
          chartPreviousClose: 295,
          currency: "CAD",
        },
      }), { headers: { "Content-Type": "application/json" } })
    );

    const response = await route("/market?symbols=VTI", fetchWithTimeout);
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(payload.data.VTI).toMatchObject({
      price: 300,
      previousClose: 295,
      currency: "CAD",
      observedAt: PROVIDER_OBSERVED_AT,
    });
  });

  it("omits quotes without a provider observation timestamp and never promotes previousClose to live price", async () => {
    stubCache();
    const fetchWithTimeout = vi.fn(async () =>
      new Response(JSON.stringify({
        spark: {
          result: [
            {
              symbol: "AAPL",
              response: [{
                meta: {
                  regularMarketPrice: 210,
                  previousClose: 200,
                  regularMarketTime: PROVIDER_OBSERVED_SECONDS,
                  symbol: "AAPL",
                  currency: "USD",
                },
              }],
            },
            {
              symbol: "MSFT",
              response: [{ meta: { regularMarketPrice: 450, previousClose: 445, symbol: "MSFT", currency: "USD" } }],
            },
            {
              symbol: "GOOG",
              response: [{
                meta: {
                  previousClose: 190,
                  regularMarketTime: PROVIDER_OBSERVED_SECONDS,
                  symbol: "GOOG",
                  currency: "USD",
                },
              }],
            },
          ],
        },
      }), { headers: { "Content-Type": "application/json" } })
    );

    const response = await route("/market?symbols=AAPL,MSFT,GOOG", fetchWithTimeout);
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(fetchWithTimeout).toHaveBeenCalledTimes(1);
    expect(payload.data).toEqual({
      AAPL: expect.objectContaining({
        price: 210,
        currency: "USD",
        observedAt: PROVIDER_OBSERVED_AT,
      }),
    });
    expect(payload.data.MSFT).toBeUndefined();
    expect(payload.data.GOOG).toBeUndefined();
  });

  it.each([undefined, null, "", "usd", "GBp", "US", "USDX"])(
    "rejects noncanonical provider currency %s",
    (currency) => {
      expect(__marketRouteInternals.buildObservedQuote({
        price: 210,
        previousClose: 200,
        name: "AAPL",
        currency,
        providerObservedAt: PROVIDER_OBSERVED_SECONDS,
      })).toBeNull();
    }
  );

  it("ignores a legacy currency-less cache and uses the versioned cache namespace", async () => {
    const cache = stubCache(new Response(JSON.stringify({
      data: {
        AAPL: {
          price: 210,
          previousClose: 200,
          observedAt: PROVIDER_OBSERVED_AT,
        },
      },
      fetchedAt: Date.parse(PROVIDER_OBSERVED_AT),
    })));
    const fetchWithTimeout = vi.fn(async () =>
      new Response(JSON.stringify({
        spark: {
          result: [{
            symbol: "AAPL",
            response: [{
              meta: {
                regularMarketPrice: 210,
                previousClose: 200,
                regularMarketTime: PROVIDER_OBSERVED_SECONDS,
                symbol: "AAPL",
                currency: "USD",
              },
            }],
          }],
        },
      }), { headers: { "Content-Type": "application/json" } })
    );

    const response = await route("/market?symbols=AAPL", fetchWithTimeout);

    expect(response.status).toBe(200);
    expect(response.headers.get("X-Cache")).toBe("MISS");
    expect(cache.match).toHaveBeenCalledWith("https://market-data.internal/v2/AAPL");
    expect(fetchWithTimeout).toHaveBeenCalledTimes(1);
    expect((await response.json()).data.AAPL.currency).toBe("USD");
  });

  it("serves only a schema-valid currency-bound cache hit", async () => {
    const cache = stubCache(new Response(JSON.stringify({
      schemaVersion: 2,
      data: {
        AAPL: {
          price: 210,
          previousClose: 200,
          change: 10,
          changePct: 5,
          name: "AAPL",
          currency: "USD",
          observedAt: PROVIDER_OBSERVED_AT,
        },
      },
      fetchedAt: Date.parse(PROVIDER_OBSERVED_AT),
    })));
    const fetchWithTimeout = vi.fn();

    const response = await route("/market?symbols=AAPL", fetchWithTimeout);

    expect(response.status).toBe(200);
    expect(response.headers.get("X-Cache")).toBe("HIT");
    expect(cache.match).toHaveBeenCalledWith("https://market-data.internal/v2/AAPL");
    expect(fetchWithTimeout).not.toHaveBeenCalled();
    expect(await response.json()).toMatchObject({
      schemaVersion: 2,
      data: { AAPL: { currency: "USD", observedAt: PROVIDER_OBSERVED_AT } },
    });
  });

  it("keeps symbol normalization narrow and deterministic", () => {
    expect(__marketRouteInternals.normalizeMarketSymbols(" aapl , AAPL, brk-b , btc-usd ")).toEqual({
      symbols: ["AAPL", "BRK-B", "BTC-USD"],
      invalidSymbols: [],
    });
    expect(__marketRouteInternals.normalizeMarketSymbols("AAPL,../admin,MSFT?x=1")).toEqual({
      symbols: ["AAPL", "../ADMIN", "MSFT?X=1"],
      invalidSymbols: ["../ADMIN", "MSFT?X=1"],
    });
  });

  it.each([
    ["missing", {}],
    ["malformed", { RATE_LIMITER: { idFromName: "not-callable", get: null } }],
  ])("returns 503 without cache or upstream access when the rate limiter is %s", async (_label, env) => {
    const cache = stubCache(new Response(JSON.stringify({ data: { AAPL: { price: 210 } } })));
    const fetchWithTimeout = vi.fn();

    const response = await route("/market?symbols=AAPL", fetchWithTimeout, env);

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "market_rate_limiter_unavailable" });
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(cache.match).not.toHaveBeenCalled();
    expect(fetchWithTimeout).not.toHaveBeenCalled();
  });

  it("enforces the Durable Object rate limiter through the Worker entrypoint", async () => {
    stubCache();
    const limiterFetch = vi.fn(async () =>
      new Response(JSON.stringify({ count: 1, allowed: false }), {
        headers: { "Content-Type": "application/json" },
      })
    );
    const rateLimiter = {
      idFromName: vi.fn((name) => name),
      get: vi.fn(() => ({ fetch: limiterFetch })),
    };

    const response = await worker.fetch(
      new Request("https://api.test/market?symbols=AAPL", {
        method: "GET",
        headers: { "CF-Connecting-IP": "203.0.113.7" },
      }),
      {
        NODE_ENV: "test",
        MARKET_IP_RATE_LIMIT: "1",
        RATE_LIMITER: rateLimiter,
      },
      { waitUntil: vi.fn() }
    );

    expect(response.status).toBe(429);
    expect(await response.json()).toEqual({ error: "rate_limited" });
    expect(rateLimiter.idFromName).toHaveBeenCalledWith("market-ip-203.0.113.7");
    expect(limiterFetch).toHaveBeenCalledTimes(1);
  });
});
