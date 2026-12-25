// Review G0 F2: unauthenticated /health reaches the catalog signing key-pair proof (an ECDSA sign
// and verify). The proof is memoised per key material, so repeated /health requests sign once, and
// changed key material is proved again. The proof runs un-mocked here, against a pinned TEST key.
import { describe, expect, it, vi } from "vitest";

vi.mock("../../shared/catalogSigningKeys.js", async (importOriginal) => {
  const original = await importOriginal();
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const other = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const encode = async (format, key) => Buffer.from(await crypto.subtle.exportKey(format, key)).toString("base64url");
  globalThis.__healthSigningKeys = { pinned: await encode("pkcs8", pair.privateKey), other: await encode("pkcs8", other.privateKey) };
  return { ...original, PINNED_CATALOG_PUBLIC_KEYS: Object.freeze({ [original.ACTIVE_CATALOG_SIGNING_KEY_ID]: await encode("spki", pair.publicKey) }) };
});

import worker from "./index.js";
import { AUTH_VALUE, BINDING_ENV, CatalogControlD1, STATUS_AUTH_VALUE, TEST_DISCORD_WEBHOOK_URL } from "./routes/catalogControlTestSupport.js";

// As in production before migration 0040: the daily catalog's tables do not exist yet.
function databaseBeforeDailyCatalog() {
  const db = new CatalogControlD1();
  const prepare = db.prepare.bind(db);
  db.prepare = (sql) => {
    const missing = /catalog_(?:versions|pipeline_\w+)/.exec(sql)?.[0];
    if (missing) throw new Error(`D1_ERROR: no such table: ${missing}: SQLITE_ERROR`);
    return prepare(sql);
  };
  return db;
}

function healthEnv(privateKey) {
  return { ALLOWED_ORIGIN: "https://catalystcash.app", GATING_MODE: "live", IDENTITY_SESSION_SECRET: "x", OPENAI_API_KEY: "x",
    REVENUECAT_SECRET_KEY: "x", RC_API_KEY: "x", REVENUECAT_WEBHOOK_AUTH_TOKEN: "x", PLAID_CLIENT_ID: "x", PLAID_SECRET: "x",
    CATALOG_CONTROL_HEARTBEAT_TOKEN: AUTH_VALUE, CATALOG_CONTROL_STATUS_TOKEN: STATUS_AUTH_VALUE,
    DISCORD_CATALOG_CONTROL_WEBHOOK_URL: TEST_DISCORD_WEBHOOK_URL, ...BINDING_ENV,
    CATALOG_SIGNING_P256_PRIVATE_KEY_PKCS8_B64URL: privateKey, DB: databaseBeforeDailyCatalog(),
    RATE_LIMITER: { idFromName: vi.fn(), get: vi.fn() } };
}

describe("/health signing cost", () => {
  it("proves the configured key pair once per key material, not once per request", async () => {
    const signing = vi.spyOn(crypto.subtle, "sign");
    const { pinned, other } = globalThis.__healthSigningKeys;
    for (let request = 0; request < 3; request += 1) {
      const response = await worker.fetch(new Request("https://api.catalystcash.app/health"), healthEnv(pinned), { waitUntil: vi.fn() });
      expect((await response.json()).catalogControlConfigured).toBe(true);
    }
    expect(signing).toHaveBeenCalledTimes(1);
    // Different key material is proved again, and a key that does not match the pin is not configured.
    const mismatched = await worker.fetch(new Request("https://api.catalystcash.app/health"), healthEnv(other), { waitUntil: vi.fn() });
    expect(signing).toHaveBeenCalledTimes(2);
    expect((await mismatched.json()).catalogControlConfigured).toBe(false);
    signing.mockRestore();
  });
});
