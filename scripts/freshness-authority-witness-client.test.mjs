// Disposable signed route/client proof; no live credential, network, migration or authority.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { signCatalogEnvelope } from "../shared/catalogEnvelopeSignature.js";
import { a6AuthorityLifecycleId, a6IssuancePolicyHash } from "../shared/a6BoundedPilotAuthority.js";
import { a6UnsignedAuthorityHash } from "../shared/a6AuthorityRevocation.js";
import { ACTIVE_CATALOG_SIGNING_KEY_ID as KEY_ID } from "../shared/catalogSigningKeys.js";
import { handleCatalogControlA6AuthorityWitness } from "../worker/src/routes/catalogControlA6AuthorityWitness.js";
import { signAuthorityWitness } from "../worker/src/routes/catalogControlA6AuthorityWitnessSchema.js";
import { makePolicy, makeAuthority, signingMaterial } from "../worker/src/routes/catalogControlA6AuthorityTestSupport.js";
import { scopedRunConfiguration } from "./freshness-maintenance-bridge.mjs";
import { inspectWorkerAuthorityWitnessForTest, observeWorkerAuthorityWitness } from "./freshness-authority-witness-client.mjs";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TOKEN = "r".repeat(48), CLEANUP = [], DBS = [], FIELDS = ["runtimeVersion", "publicCatalogCanonicalHash",
  "recordControl", "selection", "authority", "floor", "policyBindings"];
afterEach(() => {
  for (const db of DBS.splice(0)) db.close();
  for (const root of CLEANUP.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});
const temporary = parent => {
  fs.mkdirSync(parent, { recursive: true, mode: 0o700 });
  const root = fs.realpathSync(fs.mkdtempSync(path.join(parent, "witness-client-")));
  fs.chmodSync(root, 0o700); CLEANUP.push(root); return root;
};
async function fixture({ configured = true, issued = true } = {}) {
  const root = temporary(os.tmpdir()), maintenanceRoot = temporary(path.join(REPO, "tmp"));
  const config = { schemaVersion: 2, type: "production-scoped-run", maintenanceRoot, owner: "test-owner", epoch: 1,
    policyFile: path.join(root, "policy.json"), nativeReleaseDirectory: path.join(root, "release"),
    endpoint: "https://api.catalystcash.test", reportCredentialRef: "keychain:TEST-report",
    statusCredentialRef: "keychain:TEST-witness-read", timeoutMs: 1000 };
  const configFile = path.join(root, "scoped-run.json");
  const write = overrides => fs.writeFileSync(configFile, JSON.stringify({ ...config, ...overrides }), { mode: 0o600 });
  write({});
  const now = new Date(), material = await signingMaterial(), policy = await makePolicy(material, { now });
  const pins = { [KEY_ID]: material.appPublicKeySpki };
  const authority = await signCatalogEnvelope(await makeAuthority(material, policy, now),
    { keyId: KEY_ID, privateKeyPkcs8: material.appPrivateKeyPkcs8 });
  const authorityHash = await a6UnsignedAuthorityHash(authority), lifecycleId = a6AuthorityLifecycleId(policy);
  const db = new DatabaseSync(":memory:"); DBS.push(db);
  db.exec("CREATE TABLE a6_authority_issuances(lifecycle_id,authority_epoch,authority_id,unsigned_authority_hash,signed_authority_json);" +
    "CREATE TABLE a6_authority_controls(lifecycle_id,sequence,unsigned_control_hash,signed_control_json,signed_successor_authority_json);" +
    "CREATE TABLE a6_active_authorities(authority_id,authority_epoch,valid_until,active);");
  if (configured && issued) {
    db.prepare("INSERT INTO a6_authority_issuances VALUES(?,?,?,?,?)").run(lifecycleId, 1, authority.authorityId,
      authorityHash, JSON.stringify(authority));
    db.prepare("INSERT INTO a6_active_authorities VALUES(?,?,?,?)").run(authority.authorityId, 1, authority.validUntil, 1);
  }
  const queries = [];
  const DB = { prepare(sql) {
    if (!/^(SELECT|PRAGMA table_info)/u.test(sql)) throw Error("TEST write forbidden");
    queries.push(sql); const statement = db.prepare(sql);
    return { bind(...values) { return { all: async () => ({ success: true, results: statement.all(...values) }),
      first: async () => statement.get(...values) || null }; } };
  } };
  const recordControl = { releaseId: "TEST-record-release", bundleCanonicalHash: "1".repeat(64),
    manifestBytesHash: "2".repeat(64), planCanonicalHash: "3".repeat(64),
    controlContractHash: "4".repeat(64), enforcementBundleHash: "5".repeat(64) };
  const runtimeVersion = { id: "78cd8c43-c409-4dbf-b443-14c959a652fb", tag: "TEST-witness", timestamp: now.toISOString() };
  const env = { DB, CATALOG_CONTROL_STATUS_TOKEN: TOKEN, CATALOG_A6_AUTHORITY_TOKEN: "a".repeat(48),
    CATALOG_A6_AUTHORITY_CONTROL_TOKEN: "c".repeat(48), CATALOG_CONTROL_HEARTBEAT_TOKEN: "h".repeat(48),
    CATALOG_SIGNING_KEY_ID: KEY_ID, CATALOG_SIGNING_P256_PRIVATE_KEY_PKCS8_B64URL: material.appPrivateKeyPkcs8,
    CATALOG_PUBLIC_SOURCE_CANONICAL_HASH: "8".repeat(64), CF_VERSION_METADATA: runtimeVersion,
    CATALOG_RECORD_CONTROL_RELEASE_ID: recordControl.releaseId,
    CATALOG_RECORD_CONTROL_BUNDLE_CANONICAL_HASH: recordControl.bundleCanonicalHash,
    CATALOG_RECORD_CONTROL_MANIFEST_BYTES_HASH: recordControl.manifestBytesHash,
    CATALOG_RECORD_CONTROL_PLAN_CANONICAL_HASH: recordControl.planCanonicalHash,
    CATALOG_RECORD_CONTROL_CONTRACT_HASH: recordControl.controlContractHash,
    CATALOG_RECORD_CONTROL_ENFORCEMENT_BUNDLE_HASH: recordControl.enforcementBundleHash,
    ...(configured ? { CATALOG_A6_ISSUANCE_POLICY_JSON: JSON.stringify(policy) } : {}) };
  const selection = { lifecycleId, ...Object.fromEntries(["scope", "appSnapshotCommit", "manifestDigest", "runtimeRootHash",
    "selectionHash", "sourceGroupsHash", "releaseBindingHash"].map(key => [key, policy[key]])) };
  // Expected values come from this fixture's independently held policy/material, never the HTTP answer.
  const expected = { runtimeVersion, publicCatalogCanonicalHash: env.CATALOG_PUBLIC_SOURCE_CANONICAL_HASH, recordControl,
    selection: configured ? selection : null,
    authority: configured && issued ? { authorityId: authority.authorityId, authorityEpoch: 1, unsignedAuthorityHash: authorityHash,
      validFrom: authority.validFrom, validUntil: authority.validUntil } : null,
    floor: configured && issued ? { lifecycleId, sequence: 0, controlHash: null,
      active: { authorityId: authority.authorityId, authorityEpoch: 1, unsignedAuthorityHash: authorityHash } } : null,
    policyBindings: { issuancePolicyHash: configured ? await a6IssuancePolicyHash(policy) : null,
      captureStandingPolicyHash: null, recordJudgeDelegation: { status: "NOT_CONFIGURED", hash: null } } };
  const calls = [], reads = [];
  const route = async (url, init) => {
    calls.push({ url, method: init.method, redirect: init.redirect, cache: init.cache });
    expect(init.headers.Authorization).toBe("Bearer " + TOKEN);
    const request = new Request(url, init);
    const response = await handleCatalogControlA6AuthorityWitness({ request, url: new URL(url), env,
      options: { now, pinnedKeys: pins } });
    Object.defineProperty(response, "url", { value: url });
    return response;
  };
  const dependencies = { fetch: route, readCredential(reference) { reads.push(reference); return TOKEN; },
    clock: () => new Date(now), randomBytes: n => Buffer.alloc(n, 17), pinnedKeys: pins };
  const input = { root, expected }, run = (overrides = {}, value = input) =>
    inspectWorkerAuthorityWitnessForTest(value, { ...dependencies, ...overrides });
  const response = (body, url, status = 503) => {
    const value = new Response(typeof body === "string" ? body : JSON.stringify(body),
      { status, headers: { "Content-Type": "application/json" } });
    Object.defineProperty(value, "url", { value: url }); return value;
  };
  const signedBody = async (url, init, mutate = value => value) => {
    const original = await (await route(url, init)).json();
    const { signature: _signature, ...unsigned } = original;
    return response(await signAuthorityWitness(mutate(unsigned), env, { now, pinnedKeys: pins }), url);
  };
  return { root, maintenanceRoot, config, configFile, write, now, env, pins, material, expected,
    calls, reads, queries, dependencies, input, run, route, response, signedBody };
}

describe("bounded read-only signed Worker witness client", () => {
  it("runs the genuine unchanged route/verification once; signed ACTIVE503 remains nonexecuting", async () => {
    const f = await fixture(), value = await f.run();
    expect(value).toMatchObject({ mode: "TEST_INSPECTION_ONLY", httpStatus: 503, authenticated: true,
      authorityState: "ACTIVE", activeAuthorityCurrent: true, executionAllowed: false, claimAllowed: false,
      launchAllowed: false, deploymentAllowed: false, protectedContextQualified: false });
    expect(Object.isFrozen(value.witness.selection)).toBe(true);
    expect(f.calls).toHaveLength(1); expect(f.calls[0]).toMatchObject({ method: "GET", redirect: "error", cache: "no-store" });
    const url = new URL(f.calls[0].url);
    expect([...url.searchParams.keys()]).toEqual(["challenge"]);
    expect(url.pathname).toBe("/api/admin/catalog-control/a6-authority-witness");
    expect(f.reads).toEqual([f.config.statusCredentialRef]);
    expect(f.queries.filter(sql => sql.startsWith("SELECT"))).toHaveLength(1);
    expect(JSON.stringify(value)).not.toContain(TOKEN);
  });
  it.each([{ configured: true, issued: false, state: "ABSENT" }, { configured: false, issued: false, state: "UNCONFIGURED" }])("authenticates signed $state without inventing authority", async options => {
      const f = await fixture(options), value = await f.run();
      expect(value).toMatchObject({ authenticated: true, authorityState: options.state,
        activeAuthorityCurrent: false, executionAllowed: false, claimAllowed: false });
    });
  it("retains exact legacy schema1 but refuses missing or identical read-role references before resolving credentials", async () => {
    const f = await fixture();
    const { statusCredentialRef: _reference, ...legacy } = f.config;
    fs.writeFileSync(f.configFile, JSON.stringify({ ...legacy, schemaVersion: 1 }));
    expect(scopedRunConfiguration(f.root).schemaVersion).toBe(1);
    await expect(f.run()).rejects.toMatchObject({ code: "WITNESS_READ_ROLE_UNCONFIGURED" });
    for (const patch of [{ statusCredentialRef: f.config.reportCredentialRef }, { statusCredentialRef: null },
      { schemaVersion: 1 }, { schemaVersion: 3 }, { pinnedKeys: f.pins }]) {
      f.write(patch); await expect(f.run()).rejects.toMatchObject({ code: "WITNESS_CONFIGURATION_INVALID" });
    }
    expect(f.reads).toEqual([]); expect(f.calls).toEqual([]);
  });
  it.each(["http://api.catalystcash.test", "https://user@api.catalystcash.test",
    "https://api.catalystcash.test/", "https://api.catalystcash.test/path", "https://api.catalystcash.test?q=1",
    "https://api.catalystcash.test#fragment"])("rejects noncanonical HTTPS origin %s before credentials or requests", async endpoint => {
    const f = await fixture(); f.write({ endpoint });
    await expect(f.run()).rejects.toMatchObject({ code: "WITNESS_ENDPOINT_INVALID" });
    expect(f.reads).toEqual([]); expect(f.calls).toEqual([]);
  });
  it("snapshots all expected fields before fetch so caller mutation cannot alter verified bytes", async () => {
    const f = await fixture();
    const value = await f.run({ fetch: async (url, init) => {
      const response = await f.route(url, init);
      for (const key of FIELDS) f.expected[key] = null;
      return response;
    } });
    expect(value.authenticated).toBe(true);
    expect(value.witness.selection).not.toBeNull();
  });
  it.each(FIELDS)("refuses a signed response whose %s differs from independent expected context", async field => {
    const f = await fixture();
    const expected = { ...f.expected, [field]: null };
    await expect(f.run({}, { root: f.root, expected })).rejects.toMatchObject({ code: "WITNESS_AUTHENTICATION_FAILED" });
    expect(f.calls).toHaveLength(1);
  });
  it("refuses accessors, proxies, symbols and production dependency overrides without running them", async () => {
    const f = await fixture(); let invoked = false;
    const getter = { ...f.expected };
    Object.defineProperty(getter, "floor", { enumerable: true, get() { invoked = true; return null; } });
    for (const input of [{ ...f.input, expected: getter },
      { ...f.input, expected: new Proxy(f.expected, { ownKeys() { invoked = true; return []; } }) },
      { ...f.input, [Symbol("extra")]: true }, { ...f.input, pinnedKeys: f.pins }, { ...f.input, fetch: f.route }]) {
      await expect(observeWorkerAuthorityWitness(input)).rejects.toMatchObject({ code: "WITNESS_INPUT_INVALID" });
    }
    expect(invoked).toBe(false); expect(f.calls).toEqual([]); expect(f.reads).toEqual([]);
  });
  it("generates a fresh challenge per real invocation and refuses replayed signed bytes", async () => {
    const f = await fixture(); let counter = 0, retained;
    const randomBytes = n => Buffer.alloc(n, ++counter);
    const fetch = async (url, init) => {
      if (!retained) retained = await (await f.route(url, init)).json();
      return f.response(retained, url);
    };
    const first = await f.run({ fetch, randomBytes });
    await expect(f.run({ fetch, randomBytes })).rejects.toMatchObject({ code: "WITNESS_AUTHENTICATION_FAILED" });
    expect(first.challenge).toBe("01".repeat(32)); expect(counter).toBe(2);
  });
  it("refuses unknown/wrong signature and schema extras without surfacing response text", async () => {
    const f = await fixture();
    for (const mutate of [body => ({ ...body, extra: "private-response-canary" }),
      body => ({ ...body, signature: { ...body.signature, keyId: "unknown" } }),
      body => ({ ...body, signature: { ...body.signature, value: "A".repeat(86) } })]) {
      await expect(f.run({ fetch: async (url, init) => f.response(mutate(await (await f.route(url, init)).json()), url) }))
        .rejects.toMatchObject({ code: "WITNESS_AUTHENTICATION_FAILED", message: "WITNESS_AUTHENTICATION_FAILED" });
    }
  });
  it("uses completion time and refuses attestation that expires during verification", async () => {
    const f = await fixture(); let tick = 0;
    await expect(f.run({ clock: () => new Date(f.now.getTime() + (tick++ ? 300001 : 0)) }))
      .rejects.toMatchObject({ code: "WITNESS_AUTHENTICATION_FAILED" });
  });
  it("refuses stale and future signed attestations at the actual verification clock", async () => {
    const f = await fixture();
    for (const offset of [300001, -30001]) {
      await expect(f.run({ clock: () => new Date(f.now.getTime() + offset) }))
        .rejects.toMatchObject({ code: "WITNESS_AUTHENTICATION_FAILED" });
    }
  });
  it("refuses wrong HTTP status, redirect, response origin and unsigned503 with one request each", async () => {
    const f = await fixture();
    for (const status of [200, 302, 401, 429]) {
      let calls = 0;
      await expect(f.run({ fetch: async url => { calls++; return f.response({ error: "private" }, url, status); } }))
        .rejects.toMatchObject({ code: "WITNESS_RESPONSE_INVALID" });
      expect(calls).toBe(1);
    }
    await expect(f.run({ fetch: async url => f.response({}, url.replace("api.catalystcash.test", "foreign.test")) }))
      .rejects.toMatchObject({ code: "WITNESS_RESPONSE_INVALID" });
    await expect(f.run({ fetch: async url => f.response({ error: "private-response-canary" }, url) }))
      .rejects.toMatchObject({ code: "WITNESS_AUTHENTICATION_FAILED" });
    await expect(f.run({ fetch: async url => {
      const response = f.response({}, url); Object.defineProperty(response, "redirected", { value: true }); return response;
    } })).rejects.toMatchObject({ code: "WITNESS_RESPONSE_INVALID" });
  });
  it("rejects invalid/truncated JSON and oversized decoded streaming bodies", async () => {
    const f = await fixture();
    for (const body of ['{"unfinished":', "x".repeat(65537)]) {
      await expect(f.run({ fetch: async url => f.response(body, url) })).rejects.toMatchObject({ code: "WITNESS_BODY_INVALID" });
    }
  });
  it("keeps a single deadline across stalled response headers and streamed body; never retries", async () => {
    const f = await fixture();
    for (const bodyStall of [false, true]) {
      let calls = 0;
      await expect(f.run({ fetch: async url => {
        calls++;
        if (!bodyStall) return new Promise(() => {});
        const response = new Response(new ReadableStream({ start() {} }), { status: 503,
          headers: { "Content-Type": "application/json" } });
        Object.defineProperty(response, "url", { value: url }); return response;
      } })).rejects.toMatchObject({ code: "WITNESS_DEADLINE_EXCEEDED" });
      expect(calls).toBe(1);
    }
  }, 5000);
  it("redacts credential and transport failures; rejects unsafe protected config without reading secrets", async () => {
    const f = await fixture();
    await expect(f.run({ readCredential() { throw new Error(TOKEN + "-private"); } }))
      .rejects.toMatchObject({ code: "WITNESS_CREDENTIAL_UNAVAILABLE", message: "WITNESS_CREDENTIAL_UNAVAILABLE" });
    await expect(f.run({ fetch() { throw new Error(TOKEN + "-private"); } }))
      .rejects.toMatchObject({ code: "WITNESS_TRANSPORT_UNAVAILABLE", message: "WITNESS_TRANSPORT_UNAVAILABLE" });
    fs.chmodSync(f.configFile, 0o644);
    await expect(f.run()).rejects.toMatchObject({ code: "WITNESS_CONFIGURATION_INVALID" });
    fs.chmodSync(f.configFile, 0o600);
    fs.linkSync(f.configFile, f.configFile + ".hardlink");
    await expect(f.run()).rejects.toMatchObject({ code: "WITNESS_CONFIGURATION_INVALID" });
  });
});
