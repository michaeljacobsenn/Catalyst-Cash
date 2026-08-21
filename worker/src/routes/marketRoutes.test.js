import { afterEach, describe, expect, it, vi } from "vitest";
import { handleMarketRoute, __marketRouteInternals } from "./marketRoutes.js";

const cors = { "Access-Control-Allow-Origin": "*" };
const buildHeaders = (base, extra = {}) => ({ ...base, ...extra });

function stubCache(hit = null) {
  const cache = {
    match: vi.fn(async () => hit),
    put: vi.fn(async () => undefined),
  };
  vi.stubGlobal("caches", { default: cache });
  return cache;
}

async function route(path, fetchWithTimeout = vi.fn()) {
  const request = new Request(`https://api.test${path}`, { method: "GET" });
  return handleMarketRoute({
    request,
    url: new URL(request.url),
    cors,
    buildHeaders,
    fetchWithTimeout,
    MARKET_TIMEOUT_MS: 1000,
  });
}

describe("market routes", () => {
  it("computes missing change fields instead of coercing null values to zero", () => {
    expect(__marketRouteInternals.buildMarketQuote({
      symbol: "AAPL",
      price: 205,
      previousClose: 200,
      change: null,
      changePct: "",
      name: "Apple",
      currency: "USD",
    })).toMatchObject({
      change: 5,
      changePct: 2.5,
    });
  });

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
            { symbol: "AAPL", response: [{ meta: { regularMarketPrice: 210, previousClose: 200, symbol: "AAPL" } }] },
            { symbol: "BRK-B", response: [{ meta: { regularMarketPrice: 500, previousClose: 490, symbol: "BRK-B" } }] },
            { symbol: "BTC-USD", response: [{ meta: { regularMarketPrice: 65000, previousClose: 64000, symbol: "BTC-USD" } }] },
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
      AAPL: { price: 210, previousClose: 200, change: 10, changePct: 5 },
      "BRK-B": { price: 500, previousClose: 490 },
      "BTC-USD": { price: 65000, previousClose: 64000 },
    });
  });

  it("uses the last valid close when Yahoo ends a series with null placeholders", async () => {
    stubCache();
    const fetchWithTimeout = vi.fn(async () => new Response(JSON.stringify({
      AAPL: {
        symbol: "AAPL",
        close: [200, 205, null],
        chartPreviousClose: 200,
      },
    }), { headers: { "Content-Type": "application/json" } }));

    const response = await route("/market?symbols=AAPL", fetchWithTimeout);

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      data: {
        AAPL: {
          price: 205,
          previousClose: 200,
          change: 5,
          changePct: 2.5,
        },
      },
    });
    expect(fetchWithTimeout).toHaveBeenCalledTimes(1);
  });

  it("does not expose upstream failure details", async () => {
    stubCache();
    const fetchWithTimeout = vi.fn(async () => {
      throw new Error("internal provider details");
    });

    const response = await route("/market?symbols=AAPL", fetchWithTimeout);

    expect(response.status).toBe(502);
    await expect(response.json()).resolves.toEqual({ error: "Market data unavailable" });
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
});
