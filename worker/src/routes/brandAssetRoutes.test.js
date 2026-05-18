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
    expect((await response.arrayBuffer()).byteLength).toBe(2048);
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
});
