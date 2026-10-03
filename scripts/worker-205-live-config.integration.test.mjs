// FINAL's Worker handlers under the configuration a `--keep-vars` deploy inherits from the
// live version 205: exactly the 51 retained plain-text values (scripts/test-fixtures/
// worker-205-retained-plain-vars.json, derived from the retained deployed wrangler.toml, whose
// sha256 is pinned below), synthetic TEST values for the core secrets only, and no A6, scoped
// or capture-liveness secret. D1 is SQLite with every migration through 0039.
//
// Substitutions, each stated: TEST secret values (never real ones); signing-key readiness
// mocked ready, a declared substitution only (a TEST key cannot equal the pinned production
// public key, and the live secret's equality to it is not established here); the network is a
// recording stub; the version metadata is a synthetic, well-formed
// value (a deploy creates a new version). Nothing here is evidence about live state.
//
// What it pins:
// - Public serving stays blocked: /health 503 degraded, /data/catalog.json 503 blocked.
// - The core catalog-control route is CONFIGURED (its tokens and binding vars are present)
//   and reports BLOCKED: it is not "not configured".
// - The A6 issuance, A6 control and capture-liveness routes are not configured.
// - Scheduled ticks run no scoped work, sign nothing and publish nothing. The only outbound
//   requests are the existing dead-man alert to the configured Discord webhook (core liveness,
//   inherited from 205) and, on the daily maintenance cron, the read of the public catalog
//   source, whose publication then refuses.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../worker/src/lib/catalogSigningReadiness.js", () => ({ validateConfiguredCatalogSigningKeyPair: vi.fn(async () => true) }));

import worker from "../worker/src/index.js";
import { publishLatestPublicCatalog } from "../worker/src/routes/catalogRoutes.js";
import { PRODUCTION_WORKER_BASELINE } from "./worker-release-binding.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FIXTURE = JSON.parse(fs.readFileSync(path.join(ROOT, "scripts/test-fixtures/worker-205-retained-plain-vars.json"), "utf8"));
const GOVERNED_ARTIFACT = fs.readFileSync(path.join(ROOT, "scripts/test-fixtures/worker-205-governed-public-catalog.json"));
const TRACKED_SOURCE = fs.readFileSync(path.join(ROOT, "public/data/catalog.json"));
const RETAINED_CONFIG_SHA256 = "3d6bc0e09f02e40ed2ac17459acc8f8ef37e55f1ae575156edaae2d531114286";
// SHA-256 of the 51 values as compact JSON with sorted keys: the exact inherited values, not just names.
const RETAINED_VALUES_SHA256 = "88e9351d35000f5823ace0fdb555835805f8c0825b2992d8c7c4608ed43762e0";
const GOVERNED_ARTIFACT_SHA256 = "4ed41d0d2f4509e7a6daa81616bf35ce8dfe27f60831b71cbc32ed2d3c922c0b";
const WEBHOOK = "https://discord.com/api/webhooks/000000000000000000/test-token";
const NOW = Date.parse("2026-10-03T13:30:00.000Z");
const STATUS_TOKEN = "s".repeat(48);
const GATED_PREFIXES = ["CATALOG_A6_", "CATALOG_CONTROL_SCOPED_", "CATALOG_CONTROL_CAPTURE_LIVENESS"];

function d1() {
  const sql = new DatabaseSync(":memory:");
  const names = fs.readdirSync(path.join(ROOT, "worker/migrations")).filter((file) => file.endsWith(".sql")).sort();
  for (const name of names) sql.exec(fs.readFileSync(path.join(ROOT, "worker/migrations", name), "utf8"));
  const prepare = (query) => {
    let args = [];
    const statement = {
      bind(...values) { args = values; return statement; },
      async first() { return sql.prepare(query).get(...args) ?? null; },
      async all() { return { results: sql.prepare(query).all(...args) }; },
      async run() { return { meta: { changes: Number(sql.prepare(query).run(...args).changes) } }; },
    };
    return statement;
  };
  return { sql, names, db: { prepare, async batch(statements) { return Promise.all(statements.map((statement) => statement.run())); } } };
}

function liveConfigEnv(db) {
  const { privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  return {
    ...FIXTURE.vars,
    DB: db,
    CF_VERSION_METADATA: { id: "00000000-0000-4000-8000-000000000205", tag: "", timestamp: "2026-10-03T00:00:00.000Z" },
    RATE_LIMITER: { idFromName: () => "id", get: () => ({ fetch: async () => new Response(JSON.stringify({ allowed: true })) }) },
    // Synthetic TEST values for the core secrets the Worker requires; never real ones.
    IDENTITY_SESSION_SECRET: "test-identity-" + "i".repeat(40), OPENAI_API_KEY: "test-openai", REVENUECAT_SECRET_KEY: "test-revenuecat",
    RC_API_KEY: "test-rc-api", REVENUECAT_WEBHOOK_AUTH_TOKEN: "test-webhook-" + "w".repeat(40), PLAID_CLIENT_ID: "test-plaid-client",
    PLAID_SECRET: "test-plaid-secret", CATALOG_CONTROL_HEARTBEAT_TOKEN: "h".repeat(48), CATALOG_CONTROL_STATUS_TOKEN: STATUS_TOKEN,
    CATALOG_SIGNING_P256_PRIVATE_KEY_PKCS8_B64URL: privateKey.export({ type: "pkcs8", format: "der" }).toString("base64url"),
    DISCORD_CATALOG_CONTROL_WEBHOOK_URL: WEBHOOK,
  };
}

let world;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  const { sql, db, names } = d1();
  const requests = [];
  vi.stubGlobal("fetch", vi.fn(async (input, init = {}) => {
    const url = String(input?.url || input);
    requests.push({ url, method: String(init.method || input?.method || "GET").toUpperCase() });
    if (url === "https://catalystcash.app/data/catalog.json") {
      return new Response(world.source, { status: 200, headers: { "Content-Type": "application/json" } });
    }
    return new Response(JSON.stringify({ id: "0" }), { status: 200, headers: { "Content-Type": "application/json" } });
  }));
  const sign = vi.spyOn(globalThis.crypto.subtle, "sign");
  world = { sql, db, names, requests, sign, env: liveConfigEnv(db), source: GOVERNED_ARTIFACT };
});
afterEach(() => {
  world?.sql.close();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const call = (method, route, headers = {}) => worker.fetch(new Request("https://api.catalystcash.app" + route,
  { method, headers, body: method === "POST" ? "{}" : undefined }), world.env, { waitUntil() {}, passThroughOnException() {} });

function nonEmptyTables() {
  const counts = {};
  for (const { name } of world.sql.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all()) {
    const { n } = world.sql.prepare(`SELECT COUNT(*) AS n FROM "${name}"`).get();
    if (n > 0) counts[name] = n;
  }
  return counts;
}

describe("FINAL under the retained version-205 plain vars (--keep-vars inheritance)", () => {
  it("uses exactly the 51 retained plain values, no A6/scoped/capture-liveness binding, and every migration through 0039", () => {
    expect(FIXTURE.provenance).toMatchObject({ versionId: "5734ee19-7784-4b29-b3ea-2450aca55561",
      wranglerConfigSha256: RETAINED_CONFIG_SHA256, plainTextOnly: true });
    expect(Object.keys(FIXTURE.vars).sort()).toEqual([...PRODUCTION_WORKER_BASELINE.bindings.plainTextNames]);
    expect(Object.values(FIXTURE.vars).every((value) => typeof value === "string")).toBe(true);
    const sortedValues = JSON.stringify(Object.fromEntries(Object.keys(FIXTURE.vars).sort().map((name) => [name, FIXTURE.vars[name]])));
    expect(crypto.createHash("sha256").update(sortedValues).digest("hex")).toBe(RETAINED_VALUES_SHA256);
    expect(Object.keys(world.env).filter((name) => GATED_PREFIXES.some((prefix) => name.startsWith(prefix)))).toEqual([]);
    expect(world.names.at(-1)).toBe("0039_catalog_control_capture_liveness.sql");
    expect(crypto.createHash("sha256").update(GOVERNED_ARTIFACT).digest("hex")).toBe(GOVERNED_ARTIFACT_SHA256);
  });

  it("keeps public serving blocked: /health 503 degraded and /data/catalog.json 503 blocked", async () => {
    const health = await call("GET", "/health");
    expect(health.status).toBe(503);
    expect(await health.json()).toMatchObject({ status: "degraded", requiredSecretsConfigured: true, catalogControlConfigured: true,
      catalogControlReady: false, catalogControlLiveReady: false, catalogServingReady: false, catalogControlStatus: "awaiting_fresh_cycle" });
    const catalog = await call("GET", "/data/catalog.json");
    expect(catalog.status).toBe(503);
    expect(catalog.headers.get("X-Catalog-Control")).toBe("blocked");
    expect(await catalog.json()).toEqual({ error: "catalog_unavailable" });
  });

  it("reports the core catalog-control route as configured yet BLOCKED, bound to the retained Aug-2 release", async () => {
    const status = await call("GET", "/api/admin/catalog-control/status", { Authorization: `Bearer ${STATUS_TOKEN}` });
    expect(status.status).toBe(503);
    const body = await status.json();
    expect(body).toMatchObject({ ok: false, readiness: { ready: true, errors: [] }, catalogReady: false, livenessHealthy: false,
      releaseBindingCurrent: false, reason: "missing", latest: null,
      a6AuthorityReadiness: { enabled: false, ready: false, errors: ["a6_authority_not_configured"] } });
    expect(body.expectedBinding.releaseId).toBe(FIXTURE.vars.CATALOG_CONTROL_RELEASE_ID);
  });

  it("keeps the A6 issuance, A6 control and capture-liveness routes not configured", async () => {
    const headers = { Authorization: "Bearer " + "a".repeat(48), "Content-Type": "application/json" };
    for (const [route, error] of [
      ["/api/admin/catalog-control/a6-authority", "a6_authority_auth_not_configured"],
      ["/api/admin/catalog-control/a6-authority-control", "a6_authority_control_auth_not_configured"],
      ["/api/admin/catalog-control/capture-liveness", "a6_capture_liveness_not_configured"],
    ]) {
      const response = await call("POST", route, headers);
      expect(response.status, route).toBe(503);
      expect(await response.json(), route).toEqual({ error });
    }
    expect(world.sign).not.toHaveBeenCalled();
  });

  it("runs no scoped work on any tick, signs nothing, publishes nothing; the only outbound requests are the dead-man alert and the daily source read", async () => {
    const ticks = {};
    for (const cron of ["30 13 * * *", "30 14 * * *", "17 * * * *", "0 4 * * *"]) {
      const waits = [];
      await worker.scheduled({ cron, scheduledTime: NOW }, world.env, { waitUntil: (promise) => waits.push(promise) });
      ticks[cron] = await Promise.allSettled(waits);
    }
    // No tick binding is configured, so the scoped job is never started (not merely idle).
    for (const cron of ["30 13 * * *", "30 14 * * *", "17 * * * *"]) {
      expect(ticks[cron], cron).toEqual([{ status: "fulfilled", value: expect.objectContaining({ publication: null, scopedOccurrence: null }) }]);
    }
    // The daily maintenance tick fails only on its publication refusal (below), never by publishing.
    expect(ticks["0 4 * * *"]).toEqual([{ status: "rejected",
      reason: expect.objectContaining({ message: expect.stringMatching(/^catalog_record_currentness_invalid:record_currentness_expired/) }) }]);
    expect(world.sign).not.toHaveBeenCalled();
    // Only the dead-man monitor's own state and its alert row (core liveness, inherited from
    // 205): no scoped occurrence, outbox, notice, resolution, A6, capture-liveness or
    // public-catalog row.
    expect(Object.keys(nonEmptyTables()).sort()).toEqual(["catalog_control_alert_outbox", "catalog_control_monitor"]);
    const outbound = world.requests.map(({ url, method }) => `${method} ${new URL(url).origin}${new URL(url).pathname}`);
    expect([...new Set(outbound)].sort()).toEqual([`GET https://catalystcash.app/data/catalog.json`, `POST ${WEBHOOK}`].sort());
    expect(world.requests.filter(({ url }) => url.startsWith("https://catalystcash.app/"))).toHaveLength(1);
    const catalog = await call("GET", "/data/catalog.json");
    expect(catalog.status).toBe(503);
    expect(catalog.headers.get("X-Catalog-Control")).toBe("blocked");
  });

  it("refuses daily publication before signing: the tracked source mismatches the pinned hash, and the exact governed artifact is no longer current", async () => {
    world.source = TRACKED_SOURCE;
    await expect(publishLatestPublicCatalog(world.env, {})).rejects.toThrow("catalog_source_hash_mismatch");
    world.source = GOVERNED_ARTIFACT;
    await expect(publishLatestPublicCatalog(world.env, {})).rejects.toThrow(/^catalog_record_currentness_invalid:record_currentness_expired/);
    expect(world.sign).not.toHaveBeenCalled();
    expect(nonEmptyTables()).toEqual({});
  });
});
