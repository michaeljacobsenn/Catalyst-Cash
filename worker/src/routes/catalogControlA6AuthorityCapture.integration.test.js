import { describe, expect, it, vi } from "vitest";

vi.mock("../lib/catalogSigningReadiness.js", () => ({
  validateConfiguredCatalogSigningKeyPair: vi.fn(async () => true),
}));

import { handleCatalogControlRoute } from "./catalogControlRoutes.js";
import { getCatalogControlReadiness } from "./catalogControlReadiness.js";
import { expectedCatalogControlBindingFromEnv } from "./catalogControlSchema.js";
import {
  BINDING_ENV, CatalogControlD1, callRoute as postHeartbeat, makeAdapterResolution,
  makeCounts, makeHeartbeat,
} from "./catalogControlTestSupport.js";
import {
  AUTH_TOKEN, A6LifecycleD1, makeAuthority, makeEnv, makePolicy, realRateLimiterBinding,
  signingMaterial,
} from "./catalogControlA6AuthorityTestSupport.js";

const A6_TABLE_COLUMNS = Object.freeze({
  a6_authority_issuances: [
    "lifecycle_id", "authority_epoch", "authority_id", "supersedes_authority_id",
    "supersedes_unsigned_authority_hash", "unsigned_authority_hash", "signed_authority_json",
    "created_at",
  ],
  a6_authority_controls: [
    "lifecycle_id", "sequence", "control_id", "action", "authority_id", "authority_epoch",
    "unsigned_authority_hash", "successor_authority_id", "successor_authority_epoch",
    "successor_unsigned_authority_hash", "previous_control_hash", "unsigned_control_hash",
    "signed_control_json", "signed_successor_authority_json", "created_at",
  ],
});

class CaptureBootstrapD1 extends CatalogControlD1 {
  constructor() {
    super();
    this.lifecycle = new A6LifecycleD1();
  }

  prepare(sql) {
    const normalized = sql.replace(/\s+/g, " ").trim();
    if (normalized.startsWith("PRAGMA table_info(a6_authority_")) {
      const table = normalized.match(/^PRAGMA table_info\(([^)]+)\)$/)?.[1];
      return {
        bind() { return this; },
        async all() { return { results: (A6_TABLE_COLUMNS[table] || []).map((name) => ({ name })) }; },
      };
    }
    if (normalized.includes("a6_authority_")) return this.lifecycle.prepare(sql);
    return super.prepare(sql);
  }
}

function request(path, token, body) {
  return new Request("https://api.example.test" + path, {
    method: body === undefined ? "GET" : "POST",
    headers: { Authorization: "Bearer " + token, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function route({ path, token, body, env, workerLog }) {
  const incoming = request(path, token, body);
  return handleCatalogControlRoute({ request: incoming, url: new URL(incoming.url), env, workerLog });
}

describe("A6 capture bootstrap follows persisted catalog control state", () => {
  it("permits an integrity-valid exact-bound BLOCKED heartbeat for capture while the publication status route stays blocked", async () => {
    const material = await signingMaterial();
    const policy = await makePolicy(material);
    const { CATALOG_SIGNING_P256_PRIVATE_KEY_PKCS8_B64URL: ignoredFixtureKey, ...captureBindingEnv } = BINDING_ENV;
    void ignoredFixtureKey;
    Object.assign(captureBindingEnv, {
      CATALOG_CONTROL_RELEASE_BINDING_RECEIPT_CANONICAL_HASH: policy.releaseBindingReceiptCanonicalHash,
      CATALOG_CONTROL_ADAPTER_BLOCKED_COUNT: "1",
      CATALOG_CONTROL_ADAPTER_FULL_PASS_COUNT: "6",
      CATALOG_CONTROL_ADAPTER_STATUS: "BLOCKED",
      CATALOG_CONTROL_ADAPTER_CURRENT: "false",
    });
    const db = new CaptureBootstrapD1();
    const env = makeEnv(material, policy, {
      ...captureBindingEnv,
      DB: db,
      RATE_LIMITER: realRateLimiterBinding(),
      DISCORD_CATALOG_CONTROL_WEBHOOK_URL: "https://discord.com/api/webhooks/123456789012345678/not-a-real-token",
    });
    const heartbeat = makeHeartbeat({
      status: "degraded", counts: makeCounts({ changed: 1 }),
      adapterResolution: makeAdapterResolution({
        status: "BLOCKED", current: false, currentnessBlockerCount: 1,
        statusCounts: { BLOCKED: 1, FULL_PASS: 6, MIGRATION_REQUIRED: 0, REVIEW_READY: 0 },
      }),
    });
    heartbeat.hashes.releaseBindingReceiptCanonicalHash = policy.releaseBindingReceiptCanonicalHash;

    const accepted = await postHeartbeat({ db, env, token: env.CATALOG_CONTROL_HEARTBEAT_TOKEN, body: heartbeat });
    expect(accepted.response.status, JSON.stringify(await accepted.response.clone().json())).toBe(201);
    await expect(getCatalogControlReadiness(env, { bypassCache: true, capture: true }))
      .resolves.toEqual({ ready: true, errors: [] });
    await expect(getCatalogControlReadiness(env, { bypassCache: true }))
      .resolves.toMatchObject({ ready: false, errors: expect.arrayContaining([
        "catalog_control_binding_adapter_status_invalid",
        "catalog_control_binding_adapter_current_invalid",
      ]) });

    const publication = await route({
      path: "/api/admin/catalog-control/status", token: env.CATALOG_CONTROL_STATUS_TOKEN, env,
    });
    expect(publication.status).toBe(503);
    await expect(publication.json()).resolves.toMatchObject({
      ok: false, catalogReady: false, releaseBindingCurrent: true, reason: "catalog_action_required",
    });

    const authority = await makeAuthority(material, policy);
    const issued = await route({
      path: "/api/admin/catalog-control/a6-authority", token: AUTH_TOKEN, body: authority, env,
    });
    expect(issued.status, JSON.stringify(await issued.clone().json())).toBe(201);
  });

  it("refuses a mismatched heartbeat before persistence and a mismatched configured A6 release binding", async () => {
    const material = await signingMaterial();
    const policy = await makePolicy(material);
    const db = new CaptureBootstrapD1();
    const configured = {
      ...BINDING_ENV,
      CATALOG_CONTROL_RELEASE_BINDING_RECEIPT_CANONICAL_HASH: policy.releaseBindingReceiptCanonicalHash,
    };
    const env = makeEnv(material, policy, {
      ...configured,
      DB: db,
      RATE_LIMITER: realRateLimiterBinding(),
      DISCORD_CATALOG_CONTROL_WEBHOOK_URL: "https://discord.com/api/webhooks/123456789012345678/not-a-real-token",
    });
    const mismatchedHeartbeat = makeHeartbeat();
    mismatchedHeartbeat.hashes.releaseBindingReceiptCanonicalHash = "0".repeat(64);
    const rejectedHeartbeat = await postHeartbeat({ db, env, token: env.CATALOG_CONTROL_HEARTBEAT_TOKEN, body: mismatchedHeartbeat });
    expect(rejectedHeartbeat.response.status).toBe(400);
    await expect(rejectedHeartbeat.response.json()).resolves.toEqual({ error: "heartbeat_release_binding_mismatch" });
    expect(db.runs.size).toBe(0);

    const authority = await makeAuthority(material, policy);
    const rejectedAuthority = await route({
      path: "/api/admin/catalog-control/a6-authority", token: AUTH_TOKEN, body: authority,
      env: { ...env, CATALOG_CONTROL_RELEASE_BINDING_RECEIPT_CANONICAL_HASH: "0".repeat(64) },
    });
    expect(rejectedAuthority.status).toBe(503);
    await expect(rejectedAuthority.json()).resolves.toEqual({ error: "a6_authority_release_not_current" });
    expect(expectedCatalogControlBindingFromEnv(env).adapterCurrent).toBe(true);
  });
});
