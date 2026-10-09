import { webcrypto } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { compilerAttestationHash, signCompilerAttestation } from "../../../shared/a6CompilerAttestation.js";
import { resolveTrustedRewardsBaseline, rewardsBaselineReleaseDigest } from "../../../shared/recordAvailability.js";
import { handleCatalogControlCompilerDeliveryRoute } from "./catalogControlCompilerDelivery.js";
import { handleCatalogControlRoute } from "./catalogControlRoutes.js";
import { A6_PILOT_SCOPES } from "../../../shared/a6PilotScopes.js";
import { deriveRewardsAvailabilityRecords } from "../../../shared/rewardsRecordIdentity.js";
import { legacyRewardsRecordSubset } from "../../../shared/rewardsRecordInventory.js";

const TEN = A6_PILOT_SCOPES.EXACT_TEN_RECORD_CAPTURE.recordIds;

const hash = (digit) => digit.repeat(64);
const now = new Date("2026-09-18T21:00:00.000Z");
const token = "t".repeat(48);
const url = new URL("https://test/api/admin/catalog-control/a6-compiler-delivery");

function projectedEnvelope(overrides = {}) {
  const recordStates = [
    ...TEN.map((recordId, index) => ({ recordId, status: index < 8 ? "ELIGIBLE" : "UNAVAILABLE" })),
    ...Array.from({ length: 329 }, (_, index) => ({ recordId: `other-${index}`, status: "UNAVAILABLE" })),
  ];
  return { pilot: true, RECORD_CURRENTNESS: { appSnapshotCommit: "a".repeat(40), sections: [{ payloadKey: "REWARDS_CATALOG", recordAvailability: { eligibleRecordCount: 8, unavailableRecordCount: 331, recordStates } }] }, REWARDS_EVIDENCE: { fixture: true }, ...overrides };
}

function sqliteD1({ seedAuthorityChain = false } = {}) {
  const database = new DatabaseSync(":memory:");
  database.exec(readFileSync(new URL("../../migrations/0032_a6_authority_controls.sql", import.meta.url), "utf8"));
  if (seedAuthorityChain) {
    database.prepare("INSERT INTO a6_authority_issuances (lifecycle_id, authority_epoch, authority_id, unsigned_authority_hash, signed_authority_json) VALUES (?, ?, ?, ?, ?)").run("test-lifecycle", 1, "test-authority", hash("a"), '{"scope":"EXACT_TEN_RECORD_CAPTURE","authorityId":"test-authority","authorityEpoch":1,"validUntil":"2026-09-18T22:00:00.000Z"}');
    database.prepare("INSERT INTO a6_authority_controls (lifecycle_id, sequence, control_id, action, authority_id, authority_epoch, unsigned_authority_hash, successor_authority_id, successor_authority_epoch, successor_unsigned_authority_hash, previous_control_hash, unsigned_control_hash, signed_control_json, signed_successor_authority_json) VALUES (?, ?, ?, 'SUPERSEDE', ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)").run("test-lifecycle", 1, "test-supersede", "test-authority", 1, hash("a"), "successor-authority", 2, hash("c"), hash("b"), "{}", '{"scope":"EXACT_TEN_RECORD_CAPTURE","authorityId":"successor-authority","authorityEpoch":2,"validUntil":"2026-09-18T22:00:00.000Z"}');
  }
  database.exec(readFileSync(new URL("../../migrations/0033_a6_compiler_deliveries.sql", import.meta.url), "utf8"));
  database.exec(readFileSync(new URL("../../migrations/0034_a6_active_authority.sql", import.meta.url), "utf8"));
  let waiting = 0;
  let arrivals = 0;
  let release = null;
  return {
    database,
    armClaimBarrier(contenders) { waiting = contenders; arrivals = 0; release = null; },
    revoke(authorityId, authorityEpoch) {
      database.prepare("INSERT INTO a6_authority_controls (lifecycle_id, sequence, control_id, action, authority_id, authority_epoch, unsigned_authority_hash, unsigned_control_hash, signed_control_json) VALUES (?, ?, ?, 'REVOKE', ?, ?, ?, ?, ?)")
        .run("test-lifecycle", 1, "test-revoke", authorityId, authorityEpoch, hash("a"), hash("b"), "{}");
    },
    supersede(authorityId, authorityEpoch) {
      database.prepare("INSERT INTO a6_authority_controls (lifecycle_id, sequence, control_id, action, authority_id, authority_epoch, unsigned_authority_hash, successor_authority_id, successor_authority_epoch, successor_unsigned_authority_hash, unsigned_control_hash, signed_control_json, signed_successor_authority_json) VALUES (?, ?, ?, 'SUPERSEDE', ?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .run("test-lifecycle", 1, "test-supersede", authorityId, authorityEpoch, hash("a"), "successor-authority", authorityEpoch + 1, hash("c"), hash("b"), "{}", '{"validUntil":"2026-09-18T22:00:00.000Z"}');
    },
    delivery(attestationHash) {
      return database.prepare("SELECT status, result_status FROM a6_compiler_deliveries WHERE attestation_hash = ?")
        .get(attestationHash) || null;
    },
    prepare(sql) {
      let values = [];
      const statement = {
        bind(...next) { values = next; return statement; },
        async run() {
          if (waiting > 0 && sql.includes("INSERT OR IGNORE INTO a6_compiler_deliveries")) {
            arrivals += 1;
            if (arrivals === waiting) release?.();
            else await new Promise((resolve) => { release = resolve; });
          }
          const result = database.prepare(sql).run(...values);
          return { meta: { changes: Number(result.changes) } };
        },
        async first() { return database.prepare(sql).get(...values) || null; },
      };
      return statement;
    },
  };
}

async function fixture({ seedAuthorityChain = false } = {}) {
  const pair = await webcrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const privateKeyPkcs8Base64Url = Buffer.from(await webcrypto.subtle.exportKey("pkcs8", pair.privateKey)).toString("base64url");
  const publicKeySpkiBase64Url = Buffer.from(await webcrypto.subtle.exportKey("spki", pair.publicKey)).toString("base64url");
  const records = legacyRewardsRecordSubset(deriveRewardsAvailabilityRecords(
      JSON.parse(readFileSync(new URL("../../../public/data/catalog.json", import.meta.url), "utf8")).REWARDS_CATALOG));
  const trustedBaseline = resolveTrustedRewardsBaseline({
    kind: "BUILT_IN",
    records,
    releaseDigest: rewardsBaselineReleaseDigest({ kind: "BUILT_IN", records }),
  });
  const baselineHash = await compilerAttestationHash(trustedBaseline, { subtle: webcrypto.subtle });
  const outcomes = TEN.map((recordId, index) => ({
    recordId,
    cardName: `Card ${index}`,
    runtimeBindingPrepared: index < 8,
    reasonCodes: index < 8 ? [] : ["FIXTURE_EVIDENCE_DEBT"],
  }));
  const d1 = sqliteD1({ seedAuthorityChain });
  // An issued authority (its signed record names its scope); the migration's trigger makes it active.
  if (!seedAuthorityChain) d1.database.prepare("INSERT INTO a6_authority_issuances (lifecycle_id, authority_epoch, authority_id, unsigned_authority_hash, signed_authority_json) VALUES (?, ?, ?, ?, ?)").run("test-lifecycle", 1, "test-authority", hash("a"), '{"scope":"EXACT_TEN_RECORD_CAPTURE","authorityId":"test-authority","authorityEpoch":1,"validUntil":"2026-09-18T22:00:00.000Z"}');
  const env = {
    DB: d1,
    CATALOG_A6_COMPILER_DELIVERY_TOKEN: token,
    CATALOG_A6_COMPILER_ATTESTATION_PUBLIC_KEY_SPKI_B64URL: publicKeySpkiBase64Url,
    CATALOG_A6_COMPILER_KEY_ID: "test-key",
    CATALOG_A6_COMPILER_DESTINATION: "pilot",
    CATALOG_A6_COMPILER_AUTHORITY_ID: seedAuthorityChain ? "successor-authority" : "test-authority",
    CATALOG_A6_COMPILER_AUTHORITY_EPOCH: seedAuthorityChain ? "2" : "1",
    CATALOG_CONTROL_APP_SNAPSHOT_COMMIT: "a".repeat(40),
    CATALOG_A6_COMPILER_RUNTIME_ROOT_HASH: hash("1"),
    CATALOG_A6_COMPILER_BASELINE_HASH: baselineHash,
    CATALOG_A6_COMPILER_TRUSTED_BASELINE_JSON: JSON.stringify(trustedBaseline),
    CATALOG_A6_COMPILER_NATIVE_RELEASE_ID: "test-release",
    RATE_LIMITER: { idFromName: () => "compiler-delivery", get: () => ({ fetch: async () => new Response(JSON.stringify({ allowed: true })) }) },
  };
  const delivery = async ({ sequence = 1, predecessorHash = null, envelope = projectedEnvelope(), authorityId = seedAuthorityChain ? "successor-authority" : "test-authority", authorityEpoch = seedAuthorityChain ? 2 : 1 } = {}) => ({
    attestation: await signCompilerAttestation({
      type: "a6-compiler-delivery-attestation-v1",
      compilerKeyId: "test-key",
      authorityId,
      authorityEpoch,
      appSnapshotCommit: "a".repeat(40),
      nativeReleaseId: "test-release",
      runtimeRootHash: hash("1"),
      baselineHash,
      evidenceHash: await compilerAttestationHash(envelope.REWARDS_EVIDENCE, { subtle: webcrypto.subtle }),
      envelopeHash: await compilerAttestationHash(envelope, { subtle: webcrypto.subtle }),
      outcomesHash: await compilerAttestationHash(outcomes, { subtle: webcrypto.subtle }),
      recordDenominator: 339,
      selectedRecordCount: 10,
      eligibleRecordCount: 8,
      selectedDebtRecordCount: 2,
      unavailableRecordCount: 331,
      occurrence: "daily:2026-09-18",
      destination: "pilot",
      sequence,
      predecessorHash,
      compiledAt: now.toISOString(),
      expiresAt: "2026-09-18T21:05:00.000Z",
    }, { privateKeyPkcs8Base64Url, subtle: webcrypto.subtle }),
    envelope,
    outcomes,
  });
  const invoke = (body, dependencies = {}, envOverrides = {}) => handleCatalogControlCompilerDeliveryRoute({
    request: new Request(url, { method: "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    url,
    env: { ...env, ...envOverrides },
    dependencies: { now, ...dependencies },
  });
  return { d1, delivery, env, invoke };
}

describe("compiler delivery migration-backed durable state", () => {
  it("backfills existing issued and revoked authority rows before the active-pointer triggers run", () => {
    const database = new DatabaseSync(":memory:");
    database.exec(readFileSync(new URL("../../migrations/0032_a6_authority_controls.sql", import.meta.url), "utf8"));
    database.prepare("INSERT INTO a6_authority_issuances (lifecycle_id, authority_epoch, authority_id, unsigned_authority_hash, signed_authority_json) VALUES (?, ?, ?, ?, ?)")
      .run("backfill", 1, "active-authority", hash("a"), '{"scope":"EXACT_TEN_RECORD_CAPTURE","authorityId":"active-authority","authorityEpoch":1,"validUntil":"2026-09-18T22:00:00.000Z"}');
    database.prepare("INSERT INTO a6_authority_issuances (lifecycle_id, authority_epoch, authority_id, unsigned_authority_hash, signed_authority_json) VALUES (?, ?, ?, ?, ?)")
      .run("revoked", 1, "revoked-authority", hash("b"), '{"scope":"EXACT_TEN_RECORD_CAPTURE","authorityId":"revoked-authority","authorityEpoch":1,"validUntil":"2026-09-18T22:00:00.000Z"}');
    database.prepare("INSERT INTO a6_authority_controls (lifecycle_id, sequence, control_id, action, authority_id, authority_epoch, unsigned_authority_hash, unsigned_control_hash, signed_control_json) VALUES (?, ?, ?, 'REVOKE', ?, ?, ?, ?, ?)")
      .run("revoked", 1, "backfill-revoke", "revoked-authority", 1, hash("b"), hash("c"), "{}");
    database.exec(readFileSync(new URL("../../migrations/0034_a6_active_authority.sql", import.meta.url), "utf8"));
    expect(database.prepare("SELECT authority_id, active FROM a6_active_authorities ORDER BY authority_id").all()).toEqual([
      { authority_id: "active-authority", active: 1 },
      { authority_id: "revoked-authority", active: 0 },
    ]);
  });
  it("fails closed for a malformed persisted control chain", () => {
    const database = new DatabaseSync(":memory:");
    database.exec(readFileSync(new URL("../../migrations/0032_a6_authority_controls.sql", import.meta.url), "utf8"));
    database.prepare("INSERT INTO a6_authority_issuances (lifecycle_id, authority_epoch, authority_id, unsigned_authority_hash, signed_authority_json) VALUES (?, ?, ?, ?, ?)").run("malformed", 1, "malformed-authority", hash("e"), '{"scope":"EXACT_TEN_RECORD_CAPTURE","authorityId":"malformed-authority","authorityEpoch":1,"validUntil":"2026-09-18T22:00:00.000Z"}');
    database.prepare("INSERT INTO a6_authority_controls (lifecycle_id, sequence, control_id, action, authority_id, authority_epoch, unsigned_authority_hash, successor_authority_id, successor_authority_epoch, successor_unsigned_authority_hash, unsigned_control_hash, signed_control_json, signed_successor_authority_json) VALUES (?, ?, ?, 'SUPERSEDE', ?, ?, ?, ?, ?, ?, ?, ?, ?)").run("malformed", 1, "malformed-control", "malformed-authority", 1, hash("e"), "malformed-successor", 2, hash("f"), hash("a"), "{}", "not-json");
    database.exec(readFileSync(new URL("../../migrations/0034_a6_active_authority.sql", import.meta.url), "utf8"));
    expect(database.prepare("SELECT active FROM a6_active_authorities WHERE authority_id = ?").get("malformed-authority")).toEqual({ active: 0 });
    expect(database.prepare("SELECT active FROM a6_active_authorities WHERE authority_id = ?").get("malformed-successor")).toBeUndefined();
  });
  it("deactivates every invalid lifecycle issuance while preserving complete chains, unrelated lifecycles, and terminal revoke", () => {
    const database = new DatabaseSync(":memory:");
    database.exec(readFileSync(new URL("../../migrations/0032_a6_authority_controls.sql", import.meta.url), "utf8"));
    const issue = database.prepare("INSERT INTO a6_authority_issuances (lifecycle_id, authority_epoch, authority_id, supersedes_authority_id, supersedes_unsigned_authority_hash, unsigned_authority_hash, signed_authority_json) VALUES (?, ?, ?, ?, ?, ?, ?)");
    const control = database.prepare("INSERT INTO a6_authority_controls (lifecycle_id, sequence, control_id, action, authority_id, authority_epoch, unsigned_authority_hash, successor_authority_id, successor_authority_epoch, successor_unsigned_authority_hash, previous_control_hash, unsigned_control_hash, signed_control_json, signed_successor_authority_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
    issue.run("orphan", 1, "orphan-a", null, null, hash("a"), '{"scope":"EXACT_TEN_RECORD_CAPTURE","authorityId":"orphan-a","authorityEpoch":1,"validUntil":"2026-09-18T22:00:00.000Z"}');
    control.run("orphan", 2, "orphan-b-to-c", "SUPERSEDE", "orphan-b", 2, hash("b"), "orphan-c", 3, hash("c"), hash("d"), hash("e"), "{}", '{"scope":"EXACT_TEN_RECORD_CAPTURE","authorityId":"orphan-c","authorityEpoch":3,"validUntil":"2026-09-18T22:00:00.000Z"}');
    issue.run("valid", 1, "valid-a", null, null, hash("f"), '{"scope":"EXACT_TEN_RECORD_CAPTURE","authorityId":"valid-a","authorityEpoch":1,"validUntil":"2026-09-18T22:00:00.000Z"}');
    control.run("valid", 1, "valid-a-to-b", "SUPERSEDE", "valid-a", 1, hash("f"), "valid-b", 2, hash("g"), null, hash("h"), "{}", '{"scope":"EXACT_TEN_RECORD_CAPTURE","authorityId":"valid-b","authorityEpoch":2,"validUntil":"2026-09-18T22:00:00.000Z"}');
    control.run("valid", 2, "valid-b-to-c", "SUPERSEDE", "valid-b", 2, hash("g"), "valid-c", 3, hash("i"), hash("h"), hash("j"), "{}", '{"scope":"EXACT_TEN_RECORD_CAPTURE","authorityId":"valid-c","authorityEpoch":3,"validUntil":"2026-09-18T22:00:00.000Z"}');
    issue.run("unrelated", 1, "unrelated-a", null, null, hash("k"), '{"scope":"EXACT_TEN_RECORD_CAPTURE","authorityId":"unrelated-a","authorityEpoch":1,"validUntil":"2026-09-18T22:00:00.000Z"}');
    issue.run("terminal", 1, "terminal-a", null, null, hash("l"), '{"scope":"EXACT_TEN_RECORD_CAPTURE","authorityId":"terminal-a","authorityEpoch":1,"validUntil":"2026-09-18T22:00:00.000Z"}');
    control.run("terminal", 1, "terminal-revoke", "REVOKE", "terminal-a", 1, hash("l"), null, null, null, null, hash("m"), "{}", null);
    database.exec(readFileSync(new URL("../../migrations/0033_a6_compiler_deliveries.sql", import.meta.url), "utf8"));
    database.exec(readFileSync(new URL("../../migrations/0034_a6_active_authority.sql", import.meta.url), "utf8"));
    expect(database.prepare("SELECT authority_id, active FROM a6_active_authorities ORDER BY authority_id").all()).toEqual([
      { authority_id: "orphan-a", active: 0 }, { authority_id: "terminal-a", active: 0 },
      { authority_id: "unrelated-a", active: 1 }, { authority_id: "valid-a", active: 0 },
      { authority_id: "valid-b", active: 0 }, { authority_id: "valid-c", active: 1 },
    ]);
  });
  it("backfills production-persisted SUPERSEDE ownership, admits its successor, and refuses predecessor and revoked successor", async () => {
    const { d1, delivery, invoke } = await fixture({ seedAuthorityChain: true });
    expect(d1.database.prepare("SELECT active FROM a6_active_authorities WHERE authority_id = ?").get("test-authority")).toEqual({ active: 0 });
    expect(d1.database.prepare("SELECT active FROM a6_active_authorities WHERE authority_id = ?").get("successor-authority")).toEqual({ active: 1 });
    const signing = { signEnvelope: async (envelope) => ({ ...envelope, signed: true }) };
    expect((await invoke(await delivery(), signing)).status).toBe(201);
    const predecessor = await delivery({ authorityId: "test-authority", authorityEpoch: 1 });
    const predecessorResponse = await invoke(predecessor, signing, {
      CATALOG_A6_COMPILER_AUTHORITY_ID: "test-authority", CATALOG_A6_COMPILER_AUTHORITY_EPOCH: "1",
    });
    expect(predecessorResponse.status).toBe(409);
    expect(await predecessorResponse.json()).toEqual({ error: "a6_compiler_delivery_authority_not_current" });
    d1.database.prepare("INSERT INTO a6_authority_controls (lifecycle_id, sequence, control_id, action, authority_id, authority_epoch, unsigned_authority_hash, previous_control_hash, unsigned_control_hash, signed_control_json) VALUES (?, ?, ?, 'REVOKE', ?, ?, ?, ?, ?, ?)").run("test-lifecycle", 2, "successor-revoke", "successor-authority", 2, hash("c"), hash("b"), hash("d"), "{}");
    const revoked = await invoke(await delivery(), signing);
    expect(revoked.status).toBe(409);
    expect(await revoked.json()).toEqual({ error: "a6_compiler_delivery_authority_revoked" });
  });
  it("is mounted behind its own auth, method, compiler-pin, and role-separation gates", async () => {
    const { delivery, env } = await fixture();
    const body = await delivery();
    const dispatch = (request) => handleCatalogControlRoute({ request, url, env });
    expect((await dispatch(new Request(url, { method: "POST", body: JSON.stringify(body) }))).status).toBe(401);
    expect((await dispatch(new Request(url, { method: "GET", headers: { Authorization: "Bearer " + token } }))).status).toBe(405);
    delete env.CATALOG_A6_COMPILER_ATTESTATION_PUBLIC_KEY_SPKI_B64URL;
    expect((await dispatch(new Request(url, { method: "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" }, body: JSON.stringify(body) }))).status).toBe(503);
    env.CATALOG_A6_COMPILER_ATTESTATION_PUBLIC_KEY_SPKI_B64URL = "missing-pin-is-not-reached";
    env.ADMIN_TOKEN = token;
    expect((await dispatch(new Request(url, { method: "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" }, body: JSON.stringify(body) }))).status).toBe(503);
  });

  it("fails closed when the shared authority limiter is unavailable or denies the compiler delivery", async () => {
    const { delivery, env, invoke } = await fixture();
    delete env.RATE_LIMITER;
    expect((await invoke(await delivery())).status).toBe(503);
    env.RATE_LIMITER = { idFromName: () => "compiler-delivery", get: () => ({ fetch: async () => new Response(JSON.stringify({ allowed: false })) }) };
    expect((await invoke(await delivery())).status).toBe(429);
  });

  it("refuses a post-sign authority loss, expiry, or guarded zero-row completion", async () => {
    const { d1, delivery, invoke } = await fixture();
    const value = await delivery();
    const revoked = await invoke(value, { signEnvelope: async (envelope) => {
      d1.database.prepare("UPDATE a6_active_authorities SET active = 0 WHERE authority_id = ?").run("test-authority");
      return { ...envelope, signed: true };
    } });
    expect(revoked.status).toBe(409);
    const deliveryHash = await compilerAttestationHash(value.attestation, { subtle: webcrypto.subtle });
    expect(d1.delivery(deliveryHash)).toEqual({ status: "FAILED", result_status: 409 });
    expect((await invoke(value)).status).toBe(409);
    const expiredFixture = await fixture();
    let ticks = 0;
    const expired = await expiredFixture.invoke(await expiredFixture.delivery(), { clock: () => new Date(ticks++ ? "2026-09-18T21:05:00.000Z" : now), signEnvelope: async (envelope) => ({ ...envelope, signed: true }) });
    expect(expired.status).toBe(409);
  });

  it("refuses a signed forged currentness projection before signing", async () => {
    const { delivery, invoke } = await fixture();
    const forged = projectedEnvelope();
    forged.RECORD_CURRENTNESS.sections[0].recordAvailability.recordStates[0].status = "UNAVAILABLE";
    const response = await invoke(await delivery({ envelope: forged }), { signEnvelope: async () => { throw new Error("must not sign"); } });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "a6_compiler_attestation_binding_mismatch" });
  });

  it("uses real migration constraints for exact replay and a conflicting sequence", async () => {
    const { delivery, invoke } = await fixture();
    let signs = 0;
    const signing = { signEnvelope: async (envelope, _env, { capability, trustedRewardsBaseline }) => {
      signs += 1;
      expect(capability).toBeTruthy();
      expect(trustedRewardsBaseline).toBeTruthy();
      return { ...envelope, signed: true };
    } };
    const firstDelivery = await delivery();
    const first = await invoke(firstDelivery, signing);
    expect(first.status).toBe(201);
    const firstResult = await first.json();
    const replay = await invoke(firstDelivery, signing);
    expect(replay.status).toBe(200);
    expect(await replay.json()).toEqual(firstResult);
    const conflicting = await invoke(await delivery({ envelope: projectedEnvelope({ pilot: "conflicting" }) }), signing);
    expect(conflicting.status).toBe(409);
    expect(await conflicting.json()).toEqual({ error: "a6_compiler_delivery_sequence_conflict" });
    expect(signs).toBe(1);
  });

  it("atomically permits one concurrent claim and retains an exact replay result", async () => {
    const { d1, delivery, invoke } = await fixture();
    const value = await delivery();
    let signs = 0;
    d1.armClaimBarrier(2);
    const signing = { signEnvelope: async (envelope) => { signs += 1; return { ...envelope, signed: true }; } };
    const concurrent = await Promise.all([invoke(value, signing), invoke(value, signing)]);
    expect(concurrent.map((response) => response.status).sort()).toEqual([201, 409]);
    expect(signs).toBe(1);
    const replay = await invoke(value, signing);
    expect(replay.status).toBe(200);
  });

  it("requires a completed immediate predecessor from the same authority", async () => {
    const { delivery, invoke } = await fixture();
    const signing = { signEnvelope: async (envelope) => ({ ...envelope, signed: true }) };
    const firstDelivery = await delivery();
    const firstHash = await compilerAttestationHash(firstDelivery.attestation, { subtle: webcrypto.subtle });
    const successor = await delivery({ sequence: 2, predecessorHash: firstHash });
    const before = await invoke(successor, signing);
    expect(before.status).toBe(409);
    expect(await before.json()).toEqual({ error: "a6_compiler_delivery_predecessor_incomplete" });
    expect((await invoke(firstDelivery, signing)).status).toBe(201);
    expect((await invoke(successor, signing)).status).toBe(201);
  });

  it("refuses a real SUPERSEDE control committed after the last authority read and replays its terminal refusal", async () => {
    const { d1, delivery, invoke } = await fixture();
    const value = await delivery();
    const deliveryHash = await compilerAttestationHash(value.attestation, { subtle: webcrypto.subtle });
    const response = await invoke(value, { signEnvelope: async (envelope) => {
      d1.supersede("test-authority", 1);
      return { ...envelope, signed: true };
    } });
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "a6_compiler_delivery_authority_not_current" });
    expect(d1.delivery(deliveryHash)).toEqual({ status: "FAILED", result_status: 409 });
    const replay = await invoke(value);
    expect(replay.status).toBe(409);
    expect(await replay.json()).toEqual({ error: "a6_compiler_delivery_authority_not_current" });
    expect(d1.database.prepare("SELECT active FROM a6_active_authorities WHERE authority_id = ?").get("test-authority")).toEqual({ active: 0 });
    expect(d1.database.prepare("SELECT active FROM a6_active_authorities WHERE authority_id = ?").get("successor-authority")).toEqual({ active: 1 });
  });

  it("rechecks revocation after claim and persists the terminal failure for exact replay", async () => {
    const { d1, delivery, invoke } = await fixture();
    const value = await delivery();
    const valueHash = await compilerAttestationHash(value.attestation, { subtle: webcrypto.subtle });
    const failed = await invoke(value, { signEnvelope: async (envelope) => {
      d1.revoke("test-authority", 1);
      return { ...envelope, signed: true };
    } });
    expect(failed.status).toBe(409);
    expect(await failed.json()).toEqual({ error: "a6_compiler_delivery_authority_revoked" });
    expect(d1.delivery(valueHash)).toEqual({ status: "FAILED", result_status: 409 });
    const replay = await invoke(value);
    expect(replay.status).toBe(409);
    expect(await replay.json()).toEqual({ error: "a6_compiler_delivery_authority_revoked" });
  });

  it("fails closed when the independently pinned trusted baseline is absent", async () => {
    const { delivery, env, invoke } = await fixture();
    delete env.CATALOG_A6_COMPILER_TRUSTED_BASELINE_JSON;
    const response = await invoke(await delivery(), { signEnvelope: async () => { throw new Error("must not sign"); } });
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "a6_compiler_delivery_not_configured" });
  });
});
