import { afterEach, describe, expect, it, vi } from "vitest";
import { buildRotatingCategoriesConfig } from "../lib/rotatingCategoriesConfig.js";
import { handleSystemRoute } from "./systemRoutes.js";

function buildHeaders(_cors, headers = {}) {
  return { "Access-Control-Allow-Origin": "*", ...headers };
}

function makeRouteOptions(request) {
  const url = new URL(request.url);
  return {
    request,
    url,
    env: { GATING_MODE: "live", MIN_VERSION: "2.0.0" },
    cors: {},
    buildHeaders,
    DEFAULTS: { openai: "gpt-5.4-mini" },
    getWorkerGatingMode: () => "live",
    resolveAuthenticatedActor: async () => null,
    resolveVerifiedRevenueCatAppUserId: async () => null,
    createIdentityChallenge: async () => null,
    completeIdentityChallenge: async () => null,
    rotateIdentityDeviceKey: async () => null,
    updateAuditLogRow: async () => null,
    loadPlaidRoiSummary: async () => null,
    loadAiUsageRoiSummary: async () => null,
    loadTelemetrySummary: async () => null,
    workerLog: { warn() {}, error() {}, info() {} },
  };
}

describe("system routes", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("keeps detailed catalog-control readiness errors off the public health route", async () => {
    const request = new Request("https://api.catalystcash.app/health", { method: "GET" });
    const options = makeRouteOptions(request);
    options.getCatalogControlReadiness = async () => ({
      ready: false,
      errors: ["storage_schema_invalid:catalog_control_runs"],
    });

    const response = await handleSystemRoute(options);
    const payload = await response.json();

    expect(response.status).toBe(503);
    expect(payload).toMatchObject({
      status: "degraded",
      catalogControlReady: false,
      catalogControlStatus: "unavailable",
    });
    expect(payload).not.toHaveProperty("catalogControlErrors");
    expect(JSON.stringify(payload)).not.toContain("storage_schema_invalid");
  });

  it("derives /config rotating categories from the bundled current-quarter catalog", async () => {
    const referenceDate = new Date("2026-07-02T12:00:00Z");
    vi.useFakeTimers();
    vi.setSystemTime(referenceDate);

    const request = new Request("https://api.catalystcash.app/config", { method: "GET" });
    const response = await handleSystemRoute(makeRouteOptions(request));
    const payload = await response.json();

    expect(payload.rotatingCategories).toEqual(buildRotatingCategoriesConfig(referenceDate));
    expect(payload.rotatingCategories).toMatchObject({
      "Chase Freedom Flex": ["gas", "transit", "entertainment"],
      "Discover it Cash Back": ["gas", "transit", "drugstores"],
    });
    expect(payload.rotatingCategories["Chase Freedom Flex"]).not.toContain("online_shopping");
  });

  it("rate limits identity challenge creation before writing more challenges", async () => {
    const createIdentityChallenge = vi.fn(async () => ({ challengeId: "challenge" }));
    const request = new Request("https://api.catalystcash.app/auth/challenge", {
      method: "POST",
      headers: { "CF-Connecting-IP": "203.0.113.9", "Content-Type": "application/json" },
      body: JSON.stringify({ publicKeyJwk: { kty: "OKP", crv: "Ed25519", x: "key" } }),
    });
    const options = makeRouteOptions(request);
    options.createIdentityChallenge = createIdentityChallenge;
    options.env = {
      ...options.env,
      DB: {},
      AUTH_RATE_LIMIT_PER_IP: 1,
      RATE_LIMITER: {
        idFromName: () => "limiter",
        get: () => ({
          fetch: async () => new Response(JSON.stringify({ count: 1, allowed: false, reserved: false })),
        }),
      },
    };

    const response = await handleSystemRoute(options);
    expect(response.status).toBe(429);
    await expect(response.json()).resolves.toEqual({ error: "rate_limited" });
    expect(createIdentityChallenge).not.toHaveBeenCalled();
  });
});
