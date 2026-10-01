import { describe, expect, it, vi } from "vitest";

vi.mock("../lib/catalogSigningReadiness.js", () => ({
  validateConfiguredCatalogSigningKeyPair: vi.fn(async () => true),
}));
import { getCatalogControlReadiness } from "./catalogControlRoutes.js";
import { normalizeCatalogControlRuntimeVersion } from "./catalogControlRuntimeVersion.js";
import {
  AUTH_VALUE,
  BINDING_ENV,
  STATUS_AUTH_VALUE,
  TEST_DISCORD_WEBHOOK_URL,
  CatalogControlD1,
} from "./catalogControlTestSupport.js";

describe("catalog control readiness", () => {
  it("normalizes only strict Cloudflare UTC version timestamps to canonical milliseconds", () => {
    const id = "88cda361-e380-49bf-adff-e3bd96d3ba6f";
    const valid = [
      ["2026-07-31T18:21:21Z", "2026-07-31T18:21:21.000Z"],
      ["2026-07-31T18:21:21.5Z", "2026-07-31T18:21:21.500Z"],
      ["2026-07-31T18:21:21.53045Z", "2026-07-31T18:21:21.530Z"],
      ["2026-07-31T18:21:21.123456789Z", "2026-07-31T18:21:21.123Z"],
    ];
    for (const [timestamp, expected] of valid) {
      expect(normalizeCatalogControlRuntimeVersion({
        id,
        tag: "catalog-cutover",
        timestamp,
      })).toEqual({
        id,
        tag: "catalog-cutover",
        timestamp: expected,
      });
    }

    const invalid = [
      "2026-07-31T18:21:21.1234567890Z",
      "2026-07-31T18:21:21+00:00",
      "2026-07-31T18:21:21z",
      " 2026-07-31T18:21:21Z",
      "2026-07-31T18:21:21Z ",
      "2026-07-31T18:21:21.Z",
      "2026-02-30T18:21:21Z",
      "2026-07-31T24:00:00Z",
      null,
      123,
      new Date("2026-07-31T18:21:21.000Z"),
    ];
    for (const timestamp of invalid) {
      expect(normalizeCatalogControlRuntimeVersion({ id, tag: null, timestamp }))
        .toBeNull();
    }
  });

  it("accepts only credential-free standard-port Discord webhook endpoints", async () => {
    const suffix = ["/api", "webhooks", "123456789012345678", "not-a-real-token"].join("/");
    const credentials = ["user", "password"].join(":");
    const invalidUrls = [
      "https://example.com" + suffix,
      "https://discord.com:8443" + suffix,
      "https://" + credentials + "@discord.com" + suffix,
      "https://127.0.0.1" + suffix,
      "https://discord.com" + suffix + "#fragment",
    ];
    const base = {
      DB: new CatalogControlD1(),
      CATALOG_CONTROL_HEARTBEAT_TOKEN: AUTH_VALUE,
      CATALOG_CONTROL_STATUS_TOKEN: STATUS_AUTH_VALUE,
      ...BINDING_ENV,
    };

    const valid = await getCatalogControlReadiness({
      ...base,
      DISCORD_CATALOG_CONTROL_WEBHOOK_URL: TEST_DISCORD_WEBHOOK_URL,
    });
    expect(valid.errors).not.toContain("discord_webhook_invalid");

    for (const webhook of invalidUrls) {
      const result = await getCatalogControlReadiness({
        ...base,
        DISCORD_CATALOG_CONTROL_WEBHOOK_URL: webhook,
      });
      expect(result.errors).toContain("discord_webhook_invalid");
    }
  });

  it("fails closed when any required D1 column or contract binding is missing", async () => {
    const db = {
      prepare() {
        return {
          bind() {
            return this;
          },
          async all() {
            return { results: [] };
          },
        };
      },
    };
    const readiness = await getCatalogControlReadiness({
      DB: db,
      CATALOG_CONTROL_HEARTBEAT_TOKEN: AUTH_VALUE,
      CATALOG_CONTROL_STATUS_TOKEN: STATUS_AUTH_VALUE,
      DISCORD_CATALOG_CONTROL_WEBHOOK_URL: TEST_DISCORD_WEBHOOK_URL,
      ...BINDING_ENV,
    });

    expect(readiness.ready).toBe(false);
    expect(readiness.errors).toEqual([
      "storage_schema_invalid:catalog_control_runs",
      "storage_schema_invalid:catalog_control_monitor",
      "storage_schema_invalid:catalog_control_alert_outbox",
    ]);
  });

  it("caches healthy probes briefly and retries a failed schema after the short recovery TTL", async () => {
    const healthyDb = new CatalogControlD1();
    let migrated = false;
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
            return migrated ? statement.all() : { results: [] };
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

    const beforeMigration = await getCatalogControlReadiness(env, { nowMs: 0 });
    expect(beforeMigration.ready).toBe(false);
    expect(pragmaCalls).toBe(3);

    migrated = true;
    const stillCached = await getCatalogControlReadiness(env, { nowMs: 4_999 });
    expect(stillCached.ready).toBe(false);
    expect(pragmaCalls).toBe(3);

    const recovered = await getCatalogControlReadiness(env, { nowMs: 5_001 });
    expect(recovered.ready).toBe(true);
    expect(pragmaCalls).toBe(6);

    const healthyCacheHit = await getCatalogControlReadiness(env, { nowMs: 60_000 });
    expect(healthyCacheHit.ready).toBe(true);
    expect(pragmaCalls).toBe(6);

    const authenticatedRefresh = await getCatalogControlReadiness(env, {
      nowMs: 60_000,
      bypassCache: true,
    });
    expect(authenticatedRefresh.ready).toBe(true);
    expect(pragmaCalls).toBe(9);
  });
});
