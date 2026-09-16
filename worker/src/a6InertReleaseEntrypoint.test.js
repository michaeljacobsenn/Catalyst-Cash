import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("./lib/catalogSigningReadiness.js", () => ({
  validateConfiguredCatalogSigningKeyPair: vi.fn(async () => true),
}));

import worker from "./index.js";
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
});
