import { readFileSync } from "node:fs";
import { webcrypto } from "node:crypto";
import { describe, expect, it } from "vitest";
import { compilerAttestationHash, signCompilerAttestation } from "../../../shared/a6CompilerAttestation.js";
import { resolveTrustedRewardsBaseline, rewardsBaselineReleaseDigest } from "../../../shared/recordAvailability.js";
import { handleCatalogControlCompilerDeliveryRoute } from "./catalogControlCompilerDelivery.js";
import { A6_PILOT_SCOPES } from "../../../shared/a6PilotScopes.js";
import { deriveRewardsAvailabilityRecords } from "../../../shared/rewardsRecordIdentity.js";
import { legacyRewardsRecordSubset } from "../../../shared/rewardsRecordInventory.js";

const TEN = A6_PILOT_SCOPES.EXACT_TEN_RECORD_CAPTURE.recordIds;

const hash = (digit) => digit.repeat(64);
const now = new Date("2026-09-18T21:00:00.000Z");
const deliveryToken = "t".repeat(48);
const routeUrl = new URL("https://test/api/admin/catalog-control/a6-compiler-delivery");

function projectedEnvelope(overrides = {}) {
  const recordStates = [
    ...TEN.map((recordId, index) => ({ recordId, status: index < 8 ? "ELIGIBLE" : "UNAVAILABLE" })),
    ...Array.from({ length: 329 }, (_, index) => ({ recordId: `other-${index}`, status: "UNAVAILABLE" })),
  ];
  return { pilot: true, RECORD_CURRENTNESS: { appSnapshotCommit: "a".repeat(40), sections: [{ payloadKey: "REWARDS_CATALOG", recordAvailability: { eligibleRecordCount: 8, unavailableRecordCount: 331, recordStates } }] }, REWARDS_EVIDENCE: { fixture: true }, ...overrides };
}

class DeliveryD1 {
  constructor(scope = "EXACT_TEN_RECORD_CAPTURE") { this.rows = new Map(); this.scope = scope; }
  prepare(sql) {
    const db = this;
    return { bind(...params) { return {
      async first() {
        if (sql.includes("a6_authority_controls")) return null;
        // The issued authority's signed record: only its scope is read by the delivery route.
        if (sql.includes("a6_authority_issuances")) return db.scope === null ? null : { json: JSON.stringify({ scope: db.scope, authorityId: params[0], authorityEpoch: params[1] }) };
        if (sql.includes("authority_id = ? AND authority_epoch")) return [...db.rows.values()].find((row) => row.authorityId === params[0] && row.authorityEpoch === params[1] && row.sequence === params[2]) || null;
        const row = db.rows.get(params[0]);
        return row ? { attestation_json: row.attestationJson, result_json: row.resultJson, result_status: row.resultStatus, status: row.status } : null;
      },
      async run() {
        if (sql.includes("INSERT OR IGNORE")) {
          if (db.rows.has(params[0])) return { meta: { changes: 0 } };
          db.rows.set(params[0], { authorityId: params[1], authorityEpoch: params[2], sequence: params[3], attestationJson: params[5], status: "CLAIMED", resultJson: null, resultStatus: null });
          return { meta: { changes: 1 } };
        }
        if (sql.includes("UPDATE a6_compiler")) {
          const row = db.rows.get(params[3]);
          row.resultJson = params[0]; row.resultStatus = params[1]; row.status = params[2];
        }
        return { meta: { changes: 1 } };
      },
    }; } };
  }
}

async function compilerMaterial() {
  const pair = await webcrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  return {
    privateKeyPkcs8Base64Url: Buffer.from(await webcrypto.subtle.exportKey("pkcs8", pair.privateKey)).toString("base64url"),
    publicKeySpkiBase64Url: Buffer.from(await webcrypto.subtle.exportKey("spki", pair.publicKey)).toString("base64url"),
  };
}

function request(body) {
  return new Request(routeUrl, { method: "POST", headers: { Authorization: `Bearer ${deliveryToken}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
}

describe("compiler delivery Worker route", () => {
  it("verifies, claims, signs once, and returns its persisted exact replay result", async () => {
    const keys = await compilerMaterial();
    const records = legacyRewardsRecordSubset(deriveRewardsAvailabilityRecords(
      JSON.parse(readFileSync(new URL("../../../public/data/catalog.json", import.meta.url), "utf8")).REWARDS_CATALOG));
    const trustedBaseline = resolveTrustedRewardsBaseline({ kind: "BUILT_IN", records, releaseDigest: rewardsBaselineReleaseDigest({ kind: "BUILT_IN", records }) });
    const baselineHash = await compilerAttestationHash(trustedBaseline, { subtle: webcrypto.subtle });
    const envelope = projectedEnvelope();
    const outcomes = TEN.map((recordId, index) => ({ recordId, cardName: `Card ${index}`, runtimeBindingPrepared: index < 8, reasonCodes: index < 8 ? [] : ["FIXTURE_EVIDENCE_DEBT"] }));
    const attestation = await signCompilerAttestation({
      type: "a6-compiler-delivery-attestation-v1", compilerKeyId: "test-key", authorityId: "test-authority", authorityEpoch: 1,
      appSnapshotCommit: "a".repeat(40), nativeReleaseId: "test-release", runtimeRootHash: hash("1"), baselineHash, evidenceHash: await compilerAttestationHash(envelope.REWARDS_EVIDENCE, { subtle: webcrypto.subtle }), envelopeHash: await compilerAttestationHash(envelope, { subtle: webcrypto.subtle }), outcomesHash: await compilerAttestationHash(outcomes, { subtle: webcrypto.subtle }),
      recordDenominator: 339, selectedRecordCount: 10, eligibleRecordCount: 8, selectedDebtRecordCount: 2, unavailableRecordCount: 331,
      occurrence: "daily:2026-09-18", destination: "pilot", sequence: 1, predecessorHash: null, compiledAt: now.toISOString(), expiresAt: "2026-09-18T21:05:00.000Z",
    }, { ...keys, subtle: webcrypto.subtle });
    const env = { DB: new DeliveryD1(), CATALOG_A6_COMPILER_DELIVERY_TOKEN: deliveryToken, CATALOG_A6_COMPILER_ATTESTATION_PUBLIC_KEY_SPKI_B64URL: keys.publicKeySpkiBase64Url, CATALOG_A6_COMPILER_KEY_ID: "test-key", CATALOG_A6_COMPILER_DESTINATION: "pilot", CATALOG_A6_COMPILER_AUTHORITY_ID: "test-authority", CATALOG_A6_COMPILER_AUTHORITY_EPOCH: "1", CATALOG_CONTROL_APP_SNAPSHOT_COMMIT: "a".repeat(40), CATALOG_A6_COMPILER_RUNTIME_ROOT_HASH: hash("1"), CATALOG_A6_COMPILER_BASELINE_HASH: baselineHash, CATALOG_A6_COMPILER_TRUSTED_BASELINE_JSON: JSON.stringify(trustedBaseline), CATALOG_A6_COMPILER_NATIVE_RELEASE_ID: "test-release", RATE_LIMITER: { idFromName: () => "compiler-delivery", get: () => ({ fetch: async () => new Response(JSON.stringify({ allowed: true })) }) } };
    let signingCalls = 0;
    const dependencies = { now, signEnvelope: async (value, _env, { capability }) => { signingCalls += 1; expect(capability).toBeTruthy(); return { ...value, signed: true }; } };
    const invoke = (body) => handleCatalogControlCompilerDeliveryRoute({ request: request(body), url: routeUrl, env, dependencies });
    const first = await invoke({ attestation, envelope, outcomes });
    expect(first.status).toBe(201);
    expect((await first.json()).envelope).toEqual({ ...envelope, signed: true });
    const replay = await invoke({ attestation, envelope, outcomes });
    expect(replay.status).toBe(200);
    expect(signingCalls).toBe(1);
    const bindingMismatch = await invoke({ attestation: { ...attestation, destination: "other" }, envelope, outcomes });
    expect(bindingMismatch.status).toBe(400);
    // The outcomes must be exactly the issued authority's scope: never another scope's, never an unrecorded one.
    const refusedUnder = async (scope) => (await handleCatalogControlCompilerDeliveryRoute({ request: request({ attestation, envelope, outcomes }),
      url: routeUrl, env: { ...env, DB: new DeliveryD1(scope) }, dependencies })).status;
    expect(await refusedUnder("EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY")).toBe(400);
    expect(await refusedUnder(null)).toBe(400);
    expect(await refusedUnder("EXACT_NINE_RECORD_CAPTURE")).toBe(400);
    expect(signingCalls).toBe(1);
    // A database fault while reading the issued authority's scope is the service's, not the caller's: 503, logged,
    // and its message never returned (review R2 SF1).
    class ScopeFaultD1 extends DeliveryD1 {
      prepare(sql) {
        if (!sql.includes("a6_authority_issuances")) return super.prepare(sql);
        return { bind: () => ({ first: async () => { throw new Error("D1_INTERNAL_DETAIL"); } }) };
      }
    }
    const logged = [];
    const faulted = await handleCatalogControlCompilerDeliveryRoute({ request: request({ attestation, envelope, outcomes }), url: routeUrl,
      env: { ...env, DB: new ScopeFaultD1() }, dependencies, workerLog: (_env, level, _scope, message) => logged.push([level, message]) });
    expect(faulted.status).toBe(503);
    expect(await faulted.json()).toEqual({ error: "a6_compiler_delivery_unavailable" });
    expect(logged.some(([level]) => level === "error")).toBe(true);
    expect(signingCalls).toBe(1);
  });
});
