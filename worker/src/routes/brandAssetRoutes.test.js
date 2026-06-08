import { afterEach, describe, expect, it, vi } from "vitest";
import { handleBrandAssetRoute, __brandAssetRouteInternals } from "./brandAssetRoutes.js";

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

async function route(path, env = {}, fetchWithTimeout = vi.fn()) {
  const request = new Request(`https://api.test${path}`, { method: "GET" });
  return handleBrandAssetRoute({
    request,
    url: new URL(request.url),
    env,
    cors,
    buildHeaders,
    fetchWithTimeout,
  });
}

describe("brand asset routes", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("normalizes only public domains", () => {
    expect(__brandAssetRouteInternals.normalizeDomain("https://www.dentalsave.com/path")).toBe("dentalsave.com");
    expect(__brandAssetRouteInternals.normalizeDomain("localhost")).toBe("");
    expect(__brandAssetRouteInternals.normalizeDomain("127.0.0.1")).toBe("");
    expect(__brandAssetRouteInternals.getRootDomainFallback("music.apple.com")).toBe("apple.com");
    expect(__brandAssetRouteInternals.getRootDomainFallback("offers.bank.co.uk")).toBe("bank.co.uk");
    expect(__brandAssetRouteInternals.getRootDomainFallback("dentalsave.com")).toBe("");
  });

  it("requires a configured backend provider token", async () => {
    stubCache();
    const response = await route("/api/brand-assets/merchant/dentalsave?domain=dentalsave.com&size=160");
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ error: "Brand asset provider is not configured" });
  });

  it("proxies and caches high-resolution provider images from the backend", async () => {
    const cache = stubCache();
    const bytes = new Uint8Array(2048).fill(7);
    const fetchWithTimeout = vi.fn(async (url) => {
      expect(String(url)).toContain("img.logo.dev");
      expect(String(url)).toContain("dentalsave.com");
      expect(String(url)).toContain("size=160");
      expect(String(url)).toContain("retina=true");
      expect(String(url)).toContain("fallback=404");
      return new Response(bytes, { status: 200, headers: { "Content-Type": "image/png" } });
    });

    const response = await route(
      "/api/brand-assets/merchant/dentalsave?domain=dentalsave.com&size=160",
      { LOGO_DEV_TOKEN: "logo-token" },
      fetchWithTimeout,
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("image/png");
    expect(response.headers.get("X-Brand-Asset-Source")).toBe("logo-dev");
    expect(cache.put).toHaveBeenCalledTimes(1);
    expect(cache.match).toHaveBeenCalledWith("https://brand-assets.internal/v2/logo-dev/dentalsave.com/160");
    expect(cache.put).toHaveBeenCalledWith(
      "https://brand-assets.internal/v2/logo-dev/dentalsave.com/160",
      expect.any(Response),
    );
    expect((await response.arrayBuffer()).byteLength).toBe(2048);
  });

  it("resolves merchant domains on the worker when the app only sends a clean label", async () => {
    const cache = stubCache();
    const bytes = new Uint8Array(2048).fill(7);
    const fetchWithTimeout = vi.fn(async (url) => {
      expect(String(url)).toContain("futurebrand.com");
      return new Response(bytes, { status: 200, headers: { "Content-Type": "image/png" } });
    });

    const response = await route(
      "/api/brand-assets/merchant/futurebrand?label=Future%20Brand&size=160",
      {
        LOGO_DEV_TOKEN: "logo-token",
        BRAND_DOMAIN_OVERRIDES: JSON.stringify({ merchant: { "Future Brand": "futurebrand.com" } }),
      },
      fetchWithTimeout,
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("X-Brand-Asset-Domain")).toBe("futurebrand.com");
    expect(cache.match).toHaveBeenCalledWith("https://brand-assets.internal/v2/logo-dev/futurebrand.com/160");
  });

  it("uses worker-side built-in aliases for common merchant image misses", async () => {
    const cache = stubCache();
    const bytes = new Uint8Array(2048).fill(7);
    const fetchWithTimeout = vi.fn(async (url) => {
      expect(String(url)).toContain("acura.com");
      return new Response(bytes, { status: 200, headers: { "Content-Type": "image/png" } });
    });

    const response = await route(
      "/api/brand-assets/merchant/acurazdx?label=Acura%20ZDX&size=160",
      { LOGO_DEV_TOKEN: "logo-token" },
      fetchWithTimeout,
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("X-Brand-Asset-Domain")).toBe("acura.com");
    expect(cache.match).toHaveBeenCalledWith("https://brand-assets.internal/v2/logo-dev/acura.com/160");
  });

  it("supports backend-only domain aliases and blocklists from worker config", async () => {
    const cache = stubCache();
    const bytes = new Uint8Array(2048).fill(7);
    const fetchWithTimeout = vi.fn(async (url) => {
      expect(String(url)).toContain("rail.example.com");
      return new Response(bytes, { status: 200, headers: { "Content-Type": "image/png" } });
    });
    const env = {
      LOGO_DEV_TOKEN: "logo-token",
      BRAND_DOMAIN_OVERRIDES: JSON.stringify({
        merchant: {
          domains: { "Rail Co": "rail.example.com", "Bad Gym": "badgym.com" },
          aliases: { "Railway Plus": "Rail Co" },
          blocked: ["Bad Gym"],
        },
      }),
    };

    const response = await route(
      "/api/brand-assets/merchant/railwayplus?label=Railway%20Plus&size=160",
      env,
      fetchWithTimeout,
    );
    const blockedResponse = await route(
      "/api/brand-assets/merchant/badgym?label=Bad%20Gym&size=160",
      env,
      fetchWithTimeout,
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("X-Brand-Asset-Domain")).toBe("rail.example.com");
    expect(blockedResponse.status).toBe(404);
    expect(cache.match).toHaveBeenCalledWith("https://brand-assets.internal/v2/logo-dev/rail.example.com/160");
  });

  it("keeps peer-transfer labels out of worker-side merchant resolution", async () => {
    stubCache();
    const fetchWithTimeout = vi.fn();

    const response = await route(
      "/api/brand-assets/merchant/zellemoneysentmatthewalbert?label=Zelle%20Money%20Sent%20Matthew%20Albert&size=160",
      {
        LOGO_DEV_TOKEN: "logo-token",
        BRAND_DOMAIN_OVERRIDES: JSON.stringify({ "Matthew Albert": "albert.com" }),
      },
      fetchWithTimeout,
    );

    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ error: "Brand domain unresolved" });
    expect(fetchWithTimeout).not.toHaveBeenCalled();
  });

  it("rejects tiny provider responses instead of serving blurry icons", async () => {
    stubCache();
    const fetchWithTimeout = vi.fn(async () =>
      new Response(new Uint8Array(128), { status: 200, headers: { "Content-Type": "image/png" } })
    );

    const response = await route(
      "/api/brand-assets/merchant/geico?domain=geico.com&size=160",
      { LOGO_DEV_TOKEN: "logo-token" },
      fetchWithTimeout,
    );

    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ error: "Brand asset is too small for this UI" });
  });

  it("treats Logo.dev fallback=404 misses as an image-load miss", async () => {
    stubCache();
    const fetchWithTimeout = vi.fn(async (url) => {
      expect(String(url)).toContain("fallback=404");
      return new Response(null, { status: 404 });
    });

    const response = await route(
      "/api/brand-assets/merchant/local?domain=missing-brand.example&size=160",
      { LOGO_DEV_TOKEN: "logo-token" },
      fetchWithTimeout,
    );

    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ error: "Brand asset unavailable" });
  });

  it("retries a root domain when Logo.dev misses a curated subdomain", async () => {
    stubCache();
    const bytes = new Uint8Array(2048).fill(7);
    const fetchWithTimeout = vi.fn(async (url) => {
      if (String(url).includes("music.apple.com")) {
        return new Response(null, { status: 404 });
      }
      expect(String(url)).toContain("apple.com");
      return new Response(bytes, { status: 200, headers: { "Content-Type": "image/png" } });
    });

    const response = await route(
      "/api/brand-assets/merchant/applemusic?domain=music.apple.com&size=160",
      { LOGO_DEV_TOKEN: "logo-token" },
      fetchWithTimeout,
    );

    expect(response.status).toBe(200);
    expect(fetchWithTimeout).toHaveBeenCalledTimes(2);
    expect(response.headers.get("X-Brand-Asset-Domain")).toBe("apple.com");
    expect(response.headers.get("X-Brand-Asset-Requested-Domain")).toBe("music.apple.com");
    expect((await response.arrayBuffer()).byteLength).toBe(2048);
  });

  it("does not retry root domains on provider rate limits", async () => {
    stubCache();
    const fetchWithTimeout = vi.fn(async () =>
      new Response(JSON.stringify({ error: "rate_limited" }), { status: 429, headers: { "Content-Type": "application/json" } })
    );

    const response = await route(
      "/api/brand-assets/merchant/applemusic?domain=music.apple.com&size=160",
      { LOGO_DEV_TOKEN: "logo-token" },
      fetchWithTimeout,
    );

    expect(response.status).toBe(429);
    expect(fetchWithTimeout).toHaveBeenCalledTimes(1);
  });

  it("passes Logo.dev rate limits through as graceful image-load failures", async () => {
    stubCache();
    const fetchWithTimeout = vi.fn(async () =>
      new Response(JSON.stringify({ error: "rate_limited" }), { status: 429, headers: { "Content-Type": "application/json" } })
    );

    const response = await route(
      "/api/brand-assets/merchant/geico?domain=geico.com&size=160",
      { LOGO_DEV_TOKEN: "logo-token" },
      fetchWithTimeout,
    );

    expect(response.status).toBe(429);
    expect(await response.json()).toMatchObject({ error: "Brand asset unavailable" });
  });

  it("passes Logo.dev outages through as graceful image-load failures", async () => {
    stubCache();
    const fetchWithTimeout = vi.fn(async () =>
      new Response(JSON.stringify({ error: "unavailable" }), { status: 503, headers: { "Content-Type": "application/json" } })
    );

    const response = await route(
      "/api/brand-assets/merchant/geico?domain=geico.com&size=160",
      { LOGO_DEV_TOKEN: "logo-token" },
      fetchWithTimeout,
    );

    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ error: "Brand asset unavailable" });
  });
});
