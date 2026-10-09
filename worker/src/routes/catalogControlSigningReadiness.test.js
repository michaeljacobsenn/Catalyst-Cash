import { describe, expect, it, vi } from "vitest";

vi.mock("../lib/catalogSigningReadiness.js", () => ({
  validateConfiguredCatalogSigningKeyPair: vi.fn(async () => true),
}));

import { validateConfiguredCatalogSigningKeyPair } from "../lib/catalogSigningReadiness.js";
import { getCatalogControlReadiness } from "./catalogControlRoutes.js";
import {
  AUTH_VALUE,
  BINDING_ENV,
  STATUS_AUTH_VALUE,
  TEST_DISCORD_WEBHOOK_URL,
  CatalogControlD1,
  callRoute,
} from "./catalogControlTestSupport.js";

describe("catalog control signing readiness", () => {
  it.each([
    "CATALOG_CONTROL_HEARTBEAT_TOKEN",
    "CATALOG_SIGNING_P256_PRIVATE_KEY_PKCS8_B64URL",
    "CATALOG_PUBLIC_SOURCE_CANONICAL_HASH",
    "CATALOG_SIGNING_KEY_ID",
    "CATALOG_CONTROL_STATUS_TOKEN",
    "DISCORD_CATALOG_CONTROL_WEBHOOK_URL",
  ])("fails readiness closed without exposing the missing %s binding", async (name) => {
    const env = {
      DB: new CatalogControlD1(),
      CATALOG_CONTROL_HEARTBEAT_TOKEN: AUTH_VALUE,
      CATALOG_CONTROL_STATUS_TOKEN: STATUS_AUTH_VALUE,
      DISCORD_CATALOG_CONTROL_WEBHOOK_URL: TEST_DISCORD_WEBHOOK_URL,
      ...BINDING_ENV,
    };
    const removedValue = env[name];
    delete env[name];

    const readiness = await getCatalogControlReadiness(env, { bypassCache: true });
    const serialized = JSON.stringify(readiness);

    expect(readiness.ready).toBe(false);
    expect(readiness.errors).toContain("catalog_runtime_bindings_invalid");
    expect(serialized).not.toContain(name);
    expect(serialized).not.toContain(String(removedValue));
  });

  it.each([
    "CATALOG_SIGNING_P256_PRIVATE_KEY_PKCS8_B64URL",
    "CATALOG_PUBLIC_SOURCE_CANONICAL_HASH",
    "CATALOG_SIGNING_KEY_ID",
  ])("returns generic 503 status when %s is absent", async (name) => {
    const result = await callRoute({
      method: "GET",
      path: "/api/admin/catalog-control/status",
      token: STATUS_AUTH_VALUE,
      env: { [name]: "" },
    });
    const payload = await result.response.json();
    const serialized = JSON.stringify(payload);

    expect(result.response.status).toBe(503);
    expect(payload).toMatchObject({
      readiness: {
        ready: false,
        errors: expect.arrayContaining(["catalog_runtime_bindings_invalid"]),
      },
    });
    expect(serialized).not.toContain(name);
    expect(serialized).not.toContain("test-" + "x".repeat(120));
  });

  it("rejects pairwise-swapped signing roles with only a generic readiness error", async () => {
    const env = {
      DB: new CatalogControlD1(),
      CATALOG_CONTROL_HEARTBEAT_TOKEN: AUTH_VALUE,
      CATALOG_CONTROL_STATUS_TOKEN: STATUS_AUTH_VALUE,
      DISCORD_CATALOG_CONTROL_WEBHOOK_URL: TEST_DISCORD_WEBHOOK_URL,
      ...BINDING_ENV,
      CATALOG_SIGNING_P256_PRIVATE_KEY_PKCS8_B64URL:
        BINDING_ENV.CATALOG_PUBLIC_SOURCE_CANONICAL_HASH,
      CATALOG_PUBLIC_SOURCE_CANONICAL_HASH: BINDING_ENV.CATALOG_SIGNING_KEY_ID,
      CATALOG_SIGNING_KEY_ID:
        BINDING_ENV.CATALOG_SIGNING_P256_PRIVATE_KEY_PKCS8_B64URL,
    };

    const readiness = await getCatalogControlReadiness(env, { bypassCache: true });
    expect(readiness).toMatchObject({
      ready: false,
      errors: expect.arrayContaining(["catalog_runtime_bindings_invalid"]),
    });
    expect(JSON.stringify(readiness)).not.toContain("CATALOG_SIGNING_");
  });

  it("revalidates signing readiness even when the storage schema cache hits", async () => {
    const signingValidation = vi.mocked(validateConfiguredCatalogSigningKeyPair);
    signingValidation
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);
    const healthyDb = new CatalogControlD1();
    let pragmaCalls = 0;
    const db = {
      prepare(sql) {
        const statement = healthyDb.prepare(sql);
        if (!sql.startsWith("PRAGMA table_info(")) return statement;
        return {
          bind(...values) {
            statement.bind(...values);
            return this;
          },
          async all() {
            pragmaCalls += 1;
            return statement.all();
          },
        };
      },
    };
    const env = {
      DB: db,
      CATALOG_CONTROL_HEARTBEAT_TOKEN: AUTH_VALUE,
      CATALOG_CONTROL_STATUS_TOKEN: STATUS_AUTH_VALUE,
      DISCORD_CATALOG_CONTROL_WEBHOOK_URL: TEST_DISCORD_WEBHOOK_URL,
      ...BINDING_ENV,
    };
    const validationCallsBefore = signingValidation.mock.calls.length;

    const ready = await getCatalogControlReadiness(env, { nowMs: 0, bypassCache: true });
    expect(ready.ready).toBe(true);
    expect(pragmaCalls).toBe(3);

    env.CATALOG_SIGNING_P256_PRIVATE_KEY_PKCS8_B64URL = "test-" + "y".repeat(120);
    const mutated = await getCatalogControlReadiness(env, { nowMs: 1 });
    expect(mutated).toMatchObject({
      ready: false,
      errors: expect.arrayContaining(["catalog_runtime_bindings_invalid"]),
    });
    expect(pragmaCalls).toBe(3);
    expect(signingValidation.mock.calls.length - validationCallsBefore).toBe(2);

    const authenticatedRefresh = await getCatalogControlReadiness(env, {
      nowMs: 1,
      bypassCache: true,
    });
    expect(authenticatedRefresh.ready).toBe(true);
    expect(pragmaCalls).toBe(6);
    expect(signingValidation.mock.calls.length - validationCallsBefore).toBe(3);
    signingValidation.mockResolvedValue(true);
  });
});
