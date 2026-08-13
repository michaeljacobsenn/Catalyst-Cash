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
    env: {
      GATING_MODE: "live",
      MIN_VERSION: "2.0.0",
      IDENTITY_SESSION_SECRET: "identity-session-secret",
      OPENAI_API_KEY: "openai-test-key",
      REVENUECAT_SECRET_KEY: "revenuecat-secret-key",
      RC_API_KEY: "revenuecat-api-key",
      REVENUECAT_WEBHOOK_AUTH_TOKEN: "revenuecat-webhook-token",
      PLAID_CLIENT_ID: "plaid-client-id",
      PLAID_SECRET: "plaid-secret",
    },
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

  it("keeps cheap liveness serving while catalog readiness is degraded", async () => {
    const request = new Request("https://api.catalystcash.app/health", { method: "GET" });
    const options = makeRouteOptions(request);
    const getCatalogControlReadiness = vi.fn(async () => ({
      ready: false,
      errors: ["storage_schema_invalid:catalog_control_runs"],
    }));
    options.getCatalogControlReadiness = getCatalogControlReadiness;

    const response = await handleSystemRoute(options);
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(payload).toMatchObject({
      status: "ok",
      requiredSecretsConfigured: true,
    });
    expect(payload).not.toHaveProperty("catalogControlReady");
    expect(payload).not.toHaveProperty("catalogControlStatus");
    expect(payload).not.toHaveProperty("catalogControlErrors");
    expect(JSON.stringify(payload)).not.toContain("storage_schema_invalid");
    expect(getCatalogControlReadiness).not.toHaveBeenCalled();
  });

  it("derives /config rotating categories from the bundled current-quarter catalog", async () => {
    const referenceDate = new Date("2026-07-02T12:00:00Z");
    vi.useFakeTimers();
    vi.setSystemTime(referenceDate);

    const request = new Request("https://api.catalystcash.app/config", { method: "GET" });
    const response = await handleSystemRoute(makeRouteOptions(request));
    const payload = await response.json();

    expect(payload.rotatingCategories).toEqual(buildRotatingCategoriesConfig(referenceDate));
    expect(payload.rotatingCategories).toEqual({});
    expect(payload.rotatingCategories).not.toHaveProperty("Chase Freedom Flex");
    expect(payload.rotatingCategories).not.toHaveProperty("Discover it Cash Back");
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
