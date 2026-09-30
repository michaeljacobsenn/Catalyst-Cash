import { afterEach, describe, expect, it, vi } from "vitest";
import { buildRotatingCategoriesConfig } from "../lib/rotatingCategoriesConfig.js";
import {
  handleSystemRoute,
  loadCatalogControlLiveReadiness,
} from "./systemRoutes.js";
import {
  BINDING_ENV,
  FAKE_NOW,
  CatalogControlD1,
  callRoute,
  makeHeartbeat,
} from "./catalogControlTestSupport.js";

function buildHeaders(_cors, headers = {}) {
  return { "Access-Control-Allow-Origin": "*", ...headers };
}

const REQUIRED_HEALTH_BINDINGS = [
  "IDENTITY_SESSION_SECRET",
  "OPENAI_API_KEY",
  "REVENUECAT_SECRET_KEY",
  "RC_API_KEY",
  "REVENUECAT_WEBHOOK_AUTH_TOKEN",
  "CATALOG_CONTROL_HEARTBEAT_TOKEN",
  "CATALOG_SIGNING_P256_PRIVATE_KEY_PKCS8_B64URL",
  "CATALOG_CONTROL_STATUS_TOKEN",
  "DISCORD_CATALOG_CONTROL_WEBHOOK_URL",
  "PLAID_CLIENT_ID",
  "PLAID_SECRET",
];

function configuredHealthEnv() {
  return {
    ...Object.fromEntries(REQUIRED_HEALTH_BINDINGS.map((name) => [name, "configured-" + name])),
    CATALOG_PUBLIC_SOURCE_CANONICAL_HASH: "a".repeat(64),
    CATALOG_SIGNING_KEY_ID: "catalog-p256-2026-07-30",
    // The candidate validates the private-key binding's shape (120–512 base64url).
    CATALOG_SIGNING_P256_PRIVATE_KEY_PKCS8_B64URL: "A".repeat(120),
    RATE_LIMITER: {
      idFromName: () => "test-rate-limiter",
      get: () => ({ fetch: async () => new Response("{}") }),
    },
  };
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
    getCatalogServingReadiness: async () => ({
      catalogServingReady: true,
      reason: null,
    }),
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
    const liveReadiness = vi.fn(async () => ({
      catalogReady: true,
      livenessHealthy: true,
      reason: null,
    }));
    options.getCatalogControlLiveReadiness = liveReadiness;

    const response = await handleSystemRoute(options);
    const payload = await response.json();

    expect(response.status).toBe(503);
    expect(payload).toMatchObject({
      status: "degraded",
      catalogControlReady: false,
      catalogServingReady: false,
      catalogControlStatus: "unavailable",
    });
    expect(payload).not.toHaveProperty("catalogControlErrors");
    expect(JSON.stringify(payload)).not.toContain("storage_schema_invalid");
    expect(liveReadiness).not.toHaveBeenCalled();
  });

  it.each([
    ["missing heartbeat", { catalogReady: false, livenessHealthy: false, reason: "missing" }],
    ["stale heartbeat", { catalogReady: false, livenessHealthy: false, reason: "stale" }],
    ["latest unaccepted attempt", {
      catalogReady: false,
      livenessHealthy: false,
      reason: "latest_attempt_failed",
    }],
  ])("keeps /health degraded for configured catalog control with %s", async (_label, live) => {
    const request = new Request("https://api.catalystcash.app/health", { method: "GET" });
    const options = makeRouteOptions(request);
    options.env = { ...options.env, ...configuredHealthEnv() };
    options.getCatalogControlReadiness = async () => ({ ready: true, errors: [] });
    options.getCatalogControlLiveReadiness = async () => live;

    const response = await handleSystemRoute(options);
    const payload = await response.json();

    expect(response.status).toBe(503);
    expect(payload).toMatchObject({
      status: "degraded",
      catalogControlConfigured: true,
      catalogControlLiveReady: false,
      catalogControlReady: false,
      catalogControlLivenessHealthy: false,
      catalogServingReady: false,
      catalogControlStatus: "awaiting_fresh_cycle",
    });
    expect(JSON.stringify(payload)).not.toContain(live.reason);
  });

  it("derives live readiness from immutable monitor history", async () => {
    const database = new CatalogControlD1();
    const env = { DB: database, ...BINDING_ENV, CATALOG_CONTROL_STALE_HOURS: "27" };

    await expect(loadCatalogControlLiveReadiness(env, {
      now: FAKE_NOW,
      bypassCache: true,
    })).resolves.toEqual({
      catalogReady: false,
      livenessHealthy: false,
      reason: "missing",
    });

    const accepted = await callRoute({ db: database, body: makeHeartbeat() });
    expect(accepted.response.status).toBe(201);
    await expect(loadCatalogControlLiveReadiness(env, {
      now: new Date(FAKE_NOW.getTime() + 60 * 60 * 1000),
      bypassCache: true,
    })).resolves.toEqual({
      catalogReady: true,
      livenessHealthy: true,
      reason: null,
    });

    await expect(loadCatalogControlLiveReadiness(env, {
      now: new Date(FAKE_NOW.getTime() + 28 * 60 * 60 * 1000),
      bypassCache: true,
    })).resolves.toEqual({
      catalogReady: false,
      livenessHealthy: false,
      reason: "stale",
    });
  });

  it("keeps health degraded when catalog serving proof fails after a current cycle", async () => {
    const request = new Request("https://api.catalystcash.app/health", { method: "GET" });
    const options = makeRouteOptions(request);
    options.env = { ...options.env, ...configuredHealthEnv() };
    options.getCatalogControlReadiness = async () => ({ ready: true, errors: [] });
    options.getCatalogControlLiveReadiness = async () => ({
      catalogReady: true,
      livenessHealthy: true,
      reason: null,
    });
    options.getCatalogServingReadiness = async () => ({
      catalogServingReady: false,
      reason: "catalog_signing_key_pin_mismatch",
    });

    const response = await handleSystemRoute(options);
    const payload = await response.json();

    expect(response.status).toBe(503);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(payload).toMatchObject({
      status: "degraded",
      catalogControlConfigured: true,
      catalogControlLiveReady: true,
      catalogControlReady: true,
      catalogControlLivenessHealthy: true,
      catalogServingReady: false,
      catalogControlStatus: "serving_blocked",
    });
    expect(JSON.stringify(payload)).not.toContain("catalog_signing_key_pin_mismatch");
    expect(JSON.stringify(payload)).not.toContain(
      options.env.CATALOG_SIGNING_P256_PRIVATE_KEY_PKCS8_B64URL,
    );
  });

  it("reports catalog control ready only after a fresh authoritative cycle", async () => {
    const request = new Request("https://api.catalystcash.app/health", { method: "GET" });
    const options = makeRouteOptions(request);
    options.env = { ...options.env, ...configuredHealthEnv() };
    options.getCatalogControlReadiness = async () => ({ ready: true, errors: [] });
    options.getCatalogControlLiveReadiness = async () => ({
      catalogReady: true,
      livenessHealthy: true,
      reason: null,
    });

    const response = await handleSystemRoute(options);
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(payload).toMatchObject({
      status: "ok",
      catalogControlConfigured: true,
      catalogControlLiveReady: true,
      catalogControlReady: true,
      catalogControlLivenessHealthy: true,
      catalogServingReady: true,
      catalogControlStatus: "ready",
    });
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
