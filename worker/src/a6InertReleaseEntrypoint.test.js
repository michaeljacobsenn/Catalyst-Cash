import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("./lib/catalogSigningReadiness.js", () => ({
  validateConfiguredCatalogSigningKeyPair: vi.fn(async () => true),
}));

import worker from "./index.js";
import { validateConfiguredCatalogSigningKeyPair } from "./lib/catalogSigningReadiness.js";
import { withComputedCurrentnessHash } from "./routes/catalogControlSchema.js";
import {
  AUTH_VALUE,
  BINDING_ENV,
  CatalogControlD1,
  STATUS_AUTH_VALUE,
  TEST_DISCORD_WEBHOOK_URL,
  callRoute as callCatalogControlRoute,
  makeHeartbeat,
} from "./routes/catalogControlTestSupport.js";

function makeInertEnv(overrides = {}) {
  return {
    ALLOWED_ORIGIN: "https://catalystcash.app",
    GATING_MODE: "live",
    IDENTITY_SESSION_SECRET: "test-identity-session-secret",
    OPENAI_API_KEY: "test-openai-key",
    REVENUECAT_SECRET_KEY: "test-revenuecat-secret",
    RC_API_KEY: "test-revenuecat-api-key",
    REVENUECAT_WEBHOOK_AUTH_TOKEN: "test-revenuecat-webhook-token",
    PLAID_CLIENT_ID: "test-plaid-client-id",
    PLAID_SECRET: "test-plaid-secret",
    CATALOG_CONTROL_HEARTBEAT_TOKEN: AUTH_VALUE,
    CATALOG_CONTROL_STATUS_TOKEN: STATUS_AUTH_VALUE,
    DISCORD_CATALOG_CONTROL_WEBHOOK_URL: TEST_DISCORD_WEBHOOK_URL,
    ...BINDING_ENV,
    ...overrides,
  };
}

function inertContext() {
  return { waitUntil: vi.fn() };
}

async function callWorkerCatalogControl(path, env, options = {}) {
  const request = new Request("https://api.catalystcash.app" + path, {
    method: options.method || "GET",
    headers: {
      Authorization: "Bearer " + (options.token || STATUS_AUTH_VALUE),
      ...(options.body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  return worker.fetch(request, env, inertContext());
}

function clearObservedEffects(effects) {
  for (const effect of effects) effect.mockClear();
}

function expectNoHealthSideEffects({ context, databasePrepare, outbound, readiness, signing }) {
  expect(context.waitUntil).not.toHaveBeenCalled();
  expect(databasePrepare).not.toHaveBeenCalled();
  expect(outbound).not.toHaveBeenCalled();
  expect(readiness).not.toHaveBeenCalled();
  expect(signing).not.toHaveBeenCalled();
}

describe("inert A6 release entrypoint contracts", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("returns the exact disabled errors before context, outbound, storage, signing, or limiter side effects", async () => {
    const database = { prepare: vi.fn(), batch: vi.fn(), exec: vi.fn() };
    const limiter = { idFromName: vi.fn(), get: vi.fn() };
    const signing = vi.spyOn(crypto.subtle, "sign");
    const outbound = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("unexpected outbound transport"));
    const env = makeInertEnv({ DB: database, RATE_LIMITER: limiter });
    const paths = [
      ["/api/admin/catalog-control/a6-authority", "a6_authority_auth_not_configured"],
      ["/api/admin/catalog-control/a6-authority-control", "a6_authority_control_auth_not_configured"],
    ];
    const contexts = [];

    for (const [path, error] of paths) {
      const context = inertContext();
      contexts.push(context);
      const response = await worker.fetch(new Request("https://api.catalystcash.app" + path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      }), env, context);
      expect(response.status).toBe(503);
      await expect(response.json()).resolves.toEqual({ error });
    }

    expect(database.prepare).not.toHaveBeenCalled();
    expect(database.batch).not.toHaveBeenCalled();
    expect(database.exec).not.toHaveBeenCalled();
    expect(limiter.idFromName).not.toHaveBeenCalled();
    expect(limiter.get).not.toHaveBeenCalled();
    expect(signing).not.toHaveBeenCalled();
    expect(outbound).not.toHaveBeenCalled();
    for (const context of contexts) expect(context.waitUntil).not.toHaveBeenCalled();
  });

  it("preserves full-entrypoint CORS, config, audit identity, and disabled-A6 status contracts", async () => {
    const db = new CatalogControlD1();
    const heartbeat = await callCatalogControlRoute({ db, body: makeHeartbeat() });
    expect(heartbeat.response.status).toBe(201);
    const env = makeInertEnv({ DB: db });

    const preflight = await worker.fetch(new Request("https://api.catalystcash.app/config", {
      method: "OPTIONS",
      headers: {
        Origin: "https://catalystcash.app",
        "Access-Control-Request-Method": "GET",
      },
    }), env, inertContext());
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("Access-Control-Allow-Origin")).toBe("https://catalystcash.app");

    const config = await worker.fetch(new Request("https://api.catalystcash.app/config", {
      headers: { Origin: "https://catalystcash.app" },
    }), env, inertContext());
    expect(config.status).toBe(200);
    expect(config.headers.get("Access-Control-Allow-Origin")).toBe("https://catalystcash.app");
    await expect(config.json()).resolves.toMatchObject({ gatingMode: "live" });

    const audit = await worker.fetch(new Request("https://api.catalystcash.app/audit", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ snapshot: "synthetic release regression" }),
    }), env, inertContext());
    expect(audit.status).toBe(401);

    const status = await worker.fetch(new Request(
      "https://api.catalystcash.app/api/admin/catalog-control/status",
      { headers: { Authorization: "Bearer " + STATUS_AUTH_VALUE } },
    ), env, inertContext());
    expect(status.status).toBe(200);
    await expect(status.json()).resolves.toMatchObject({
      ok: true,
      a6AuthorityReadiness: { enabled: false, ready: false },
    });
  });

  it("keeps public health separate from synthetic candidate heartbeat readiness, not authenticated predecessor evidence or real Controller acceptance", async () => {
    const database = new CatalogControlD1();
    const databasePrepare = vi.spyOn(database, "prepare");
    const outbound = vi.spyOn(globalThis, "fetch").mockRejectedValue(
      new Error("unexpected outbound transport")
    );
    const readiness = vi.mocked(validateConfiguredCatalogSigningKeyPair);
    readiness.mockClear();
    readiness.mockResolvedValue(true);
    const signing = vi.spyOn(crypto.subtle, "sign");
    const env = makeInertEnv({ DB: database });
    const healthBeforeContext = inertContext();

    const healthBefore = await worker.fetch(
      new Request("https://api.catalystcash.app/health"), env, healthBeforeContext
    );
    expect(healthBefore.status).toBe(200);
    const healthBeforePayload = await healthBefore.json();
    expect(healthBeforePayload.version).toBe("1.2");
    expect(Object.keys(healthBeforePayload)).toEqual([
      "status",
      "version",
      "providers",
      "defaultProvider",
      "defaultModel",
      "plaid",
      "requiredSecretsConfigured",
    ]);
    expectNoHealthSideEffects({
      context: healthBeforeContext,
      databasePrepare,
      outbound,
      readiness,
      signing,
    });

    clearObservedEffects([databasePrepare, outbound, readiness, signing]);
    const missingHeartbeatStatus = await callWorkerCatalogControl(
      "/api/admin/catalog-control/status", env
    );
    expect(missingHeartbeatStatus.status).toBe(503);
    await expect(missingHeartbeatStatus.json()).resolves.toMatchObject({
      ok: false,
      reason: "missing",
    });
    expect(databasePrepare).toHaveBeenCalled();
    expect(readiness).toHaveBeenCalled();

    clearObservedEffects([databasePrepare, outbound, readiness, signing]);
    const syntheticHeartbeat = await withComputedCurrentnessHash(makeHeartbeat());
    const acceptedHeartbeat = await callWorkerCatalogControl(
      "/api/admin/catalog-control/heartbeat", env, {
        method: "POST",
        token: AUTH_VALUE,
        body: syntheticHeartbeat,
      }
    );
    expect(acceptedHeartbeat.status).toBe(201);

    clearObservedEffects([databasePrepare, outbound, readiness, signing]);
    const healthyCatalogStatus = await callWorkerCatalogControl(
      "/api/admin/catalog-control/status", env
    );
    expect(healthyCatalogStatus.status).toBe(200);
    await expect(healthyCatalogStatus.json()).resolves.toMatchObject({
      ok: true,
      reason: null,
    });
    expect(databasePrepare).toHaveBeenCalled();
    expect(readiness).toHaveBeenCalled();

    clearObservedEffects([databasePrepare, outbound, readiness, signing]);
    const healthAfterContext = inertContext();
    const healthAfter = await worker.fetch(
      new Request("https://api.catalystcash.app/health"), env, healthAfterContext
    );
    expect(healthAfter.status).toBe(200);
    await expect(healthAfter.json()).resolves.toEqual(healthBeforePayload);
    expectNoHealthSideEffects({
      context: healthAfterContext,
      databasePrepare,
      outbound,
      readiness,
      signing,
    });
  });
});
