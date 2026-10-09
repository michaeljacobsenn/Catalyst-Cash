import { describe, expect, it, vi } from "vitest";

vi.mock("../lib/catalogSigningReadiness.js", () => ({
  validateConfiguredCatalogSigningKeyPair: vi.fn(async () => true),
}));

import {
  signCatalogEnvelope,
  verifyCatalogEnvelopeSignature,
} from "../../../shared/catalogEnvelopeSignature.js";
import {
  ACTIVE_CATALOG_SIGNING_KEY_ID,
} from "../../../shared/catalogSigningKeys.js";
import {
  monitorCatalogControl,
  verifyCatalogControlLiveStatusAttestation,
} from "./catalogControlRoutes.js";
import { withComputedCurrentnessHash } from "./catalogControlSchema.js";
import {
  AUTH_VALUE,
  BINDING_ENV,
  DEFAULT_ATTEMPT_ID,
  FAKE_NOW,
  PUBLIC_CATALOG_CANONICAL_HASH,
  makeRecordControlFixture,
  RUNTIME_VERSION,
  STATUS_AUTH_VALUE,
  TEST_DISCORD_WEBHOOK_URL,
  CatalogControlD1,
  callRoute,
  getCatalogControlStatusTestSigning,
  makeCounts,
  makeHeartbeat,
} from "./catalogControlTestSupport.js";

describe("catalog control Worker route", () => {
  it("rejects a structurally valid heartbeat when a bound hash changes after signing", async () => {
    const signed = await withComputedCurrentnessHash(makeHeartbeat());
    const tampered = {
      ...signed,
      hashes: {
        ...signed.hashes,
        queueWatermark: "a" + signed.hashes.queueWatermark.slice(1),
      },
    };

    const result = await callRoute({
      body: tampered,
      signHeartbeat: false,
    });

    expect(result.response.status).toBe(400);
    await expect(result.response.json()).resolves.toEqual({
      error: "invalid_heartbeat_currentness_hash",
    });
  });

  it("fails closed when auth is missing, weakly configured, incorrect, or shared", async () => {
    const missing = await callRoute({ body: makeHeartbeat(), token: null });
    expect(missing.response.status).toBe(401);

    const wrong = await callRoute({ body: makeHeartbeat(), token: "wrong" });
    expect(wrong.response.status).toBe(401);

    const unconfigured = await callRoute({
      body: makeHeartbeat(),
      env: { CATALOG_CONTROL_HEARTBEAT_TOKEN: "" },
    });
    expect(unconfigured.response.status).toBe(503);

    const weak = await callRoute({
      body: makeHeartbeat(),
      token: "short",
      env: { CATALOG_CONTROL_HEARTBEAT_TOKEN: "short" },
    });
    expect(weak.response.status).toBe(503);

    const shared = await callRoute({
      body: makeHeartbeat(),
      env: { CATALOG_CONTROL_STATUS_TOKEN: AUTH_VALUE },
    });
    expect(shared.response.status).toBe(503);
    expect(await shared.response.json()).toEqual({
      error: "catalog_control_tokens_not_separated",
    });
  });

  it("uses a separate read-only credential for status", async () => {
    const db = new CatalogControlD1();
    const accepted = await callRoute({ db, body: makeHeartbeat() });
    expect(accepted.response.status).toBe(201);

    const heartbeatCredential = await callRoute({
      db,
      method: "GET",
      path: "/api/admin/catalog-control/status",
      token: AUTH_VALUE,
    });
    expect(heartbeatCredential.response.status).toBe(401);

    const cloudflareRuntimeVersion = {
      ...RUNTIME_VERSION,
      timestamp: RUNTIME_VERSION.timestamp.replace(/\.000Z$/u, ".53045Z"),
    };
    const canonicalRuntimeVersion = {
      ...RUNTIME_VERSION,
      timestamp: RUNTIME_VERSION.timestamp.replace(/\.000Z$/u, ".530Z"),
    };
    const statusCredential = await callRoute({
      db,
      method: "GET",
      path: "/api/admin/catalog-control/status",
      token: STATUS_AUTH_VALUE,
      env: { CF_VERSION_METADATA: cloudflareRuntimeVersion },
    });
    expect(statusCredential.response.status).toBe(200);
    const attestation = await statusCredential.response.json();
    expect(Object.keys(attestation).sort()).toEqual([
      "attestedAt",
      "catalogReady",
      "contractCurrent",
      "expectedBinding",
      "latest",
      "latestFullCurrent",
      "latestLivenessAccepted",
      "livenessHealthy",
      "pendingAlertCount",
      "publicCatalogCanonicalHash",
      "readiness",
      "reason",
      "recordControl",
      "releaseBindingCurrent",
      "runtimeVersion",
      "schemaVersion",
      "servingMode",
      "signature",
      "staleHours",
      "type",
      "workerName",
    ]);
    expect(attestation).toMatchObject({
      schemaVersion: 2,
      type: "catalog-control-live-status-attestation",
      workerName: "catalystcash-api",
      servingMode: "FULL_CURRENT",
      runtimeVersion: canonicalRuntimeVersion,
      publicCatalogCanonicalHash: PUBLIC_CATALOG_CANONICAL_HASH,
      recordControl: makeRecordControlFixture(),
      readiness: { ready: true, errors: [] },
      livenessHealthy: true,
      catalogReady: true,
      releaseBindingCurrent: true,
      contractCurrent: true,
      reason: null,
      pendingAlertCount: 0,
      signature: {
        algorithm: "ECDSA-P256-SHA256",
        keyId: ACTIVE_CATALOG_SIGNING_KEY_ID,
      },
    });
    expect(new Date(attestation.attestedAt).toISOString())
      .toBe(attestation.attestedAt);
    expect(attestation.ok).toBeUndefined();
    const signing = await getCatalogControlStatusTestSigning();
    await expect(verifyCatalogControlLiveStatusAttestation(attestation, {
      httpStatus: 200,
      now: new Date(attestation.attestedAt),
      pinnedCatalogPublicKeys: signing.pinnedKeys,
    })).resolves.toMatchObject({
      valid: true,
      reason: null,
      keyId: ACTIVE_CATALOG_SIGNING_KEY_ID,
    });

    const sharedCredential = await callRoute({
      db,
      method: "GET",
      path: "/api/admin/catalog-control/status",
      token: AUTH_VALUE,
      env: { CATALOG_CONTROL_STATUS_TOKEN: AUTH_VALUE },
    });
    expect(sharedCredential.response.status).toBe(503);
    await expect(sharedCredential.response.json()).resolves.toMatchObject({
      readiness: {
        ready: false,
        errors: expect.arrayContaining(["catalog_control_tokens_not_separated"]),
      },
    });
  });

  it("canonicalizes SQLite CURRENT_TIMESTAMP before signing live status", async () => {
    const db = new CatalogControlD1();
    const accepted = await callRoute({ db, body: makeHeartbeat() });
    expect(accepted.response.status).toBe(201);

    const stored = db.runs.get(DEFAULT_ATTEMPT_ID);
    const canonicalReceivedAt = stored.received_at;
    stored.received_at = canonicalReceivedAt
      .replace("T", " ")
      .replace(".000Z", "");
    expect(stored.received_at).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/u);

    const productionTimestamp = await callRoute({
      db,
      method: "GET",
      path: "/api/admin/catalog-control/status",
      token: STATUS_AUTH_VALUE,
    });
    expect(productionTimestamp.response.status).toBe(200);
    const attestation = await productionTimestamp.response.json();
    expect(attestation.latest.receivedAt).toBe(canonicalReceivedAt);
    expect(attestation.latestLivenessAccepted.receivedAt).toBe(canonicalReceivedAt);
    const signing = await getCatalogControlStatusTestSigning();
    await expect(verifyCatalogControlLiveStatusAttestation(attestation, {
      httpStatus: 200,
      now: new Date(attestation.attestedAt),
      pinnedCatalogPublicKeys: signing.pinnedKeys,
    })).resolves.toMatchObject({ valid: true, reason: null });

    stored.received_at = "2026-08-01T22:38:28";
    const malformedTimestamp = await callRoute({
      db,
      method: "GET",
      path: "/api/admin/catalog-control/status",
      token: STATUS_AUTH_VALUE,
    });
    expect(malformedTimestamp.response.status).toBe(503);
    const blocked = await malformedTimestamp.response.json();
    expect(blocked.signature).toBeUndefined();
    expect(blocked.ok).toBe(false);
  });

  it("fails status closed without exact deployed-version and public-catalog bindings", async () => {
    const db = new CatalogControlD1();
    const accepted = await callRoute({ db, body: makeHeartbeat() });
    expect(accepted.response.status).toBe(201);

    const missingVersion = await callRoute({
      db,
      method: "GET",
      path: "/api/admin/catalog-control/status",
      env: { CF_VERSION_METADATA: undefined },
    });
    expect(missingVersion.response.status).toBe(503);
    await expect(missingVersion.response.json()).resolves.toMatchObject({
      ok: false,
      runtimeVersion: null,
      publicCatalogCanonicalHash: null,
      readiness: {
        ready: false,
        errors: expect.arrayContaining(["worker_version_metadata_invalid"]),
      },
    });

    const missingCatalogHash = await callRoute({
      db,
      method: "GET",
      path: "/api/admin/catalog-control/status",
      env: { CATALOG_PUBLIC_SOURCE_CANONICAL_HASH: "UNSET" },
    });
    expect(missingCatalogHash.response.status).toBe(503);
    await expect(missingCatalogHash.response.json()).resolves.toMatchObject({
      ok: false,
      publicCatalogCanonicalHash: null,
      readiness: {
        ready: false,
        errors: expect.arrayContaining(["public_catalog_hash_invalid"]),
      },
    });
  });

  it("rejects unsigned, tampered, stale-shaped, cross-protocol, and wrong-key status claims", async () => {
    const db = new CatalogControlD1();
    const accepted = await callRoute({ db, body: makeHeartbeat() });
    expect(accepted.response.status).toBe(201);
    const response = await callRoute({
      db,
      method: "GET",
      path: "/api/admin/catalog-control/status",
    });
    expect(response.response.status).toBe(200);
    const attestation = await response.response.json();
    const signing = await getCatalogControlStatusTestSigning();
    const now = new Date(attestation.attestedAt);
    const unsigned = structuredClone(attestation);
    delete unsigned.signature;
    await expect(verifyCatalogControlLiveStatusAttestation(unsigned, {
      httpStatus: 200,
      now,
      pinnedCatalogPublicKeys: signing.pinnedKeys,
    })).resolves.toEqual({
      valid: false,
      reason: "attestation_schema_invalid",
    });

    const tampered = structuredClone(attestation);
    tampered.recordControl.controlContractHash = "d".repeat(64);
    await expect(verifyCatalogControlLiveStatusAttestation(tampered, {
      httpStatus: 200,
      now,
      pinnedCatalogPublicKeys: signing.pinnedKeys,
    })).resolves.toEqual({
      valid: false,
      reason: "signature_verification_failed",
    });

    const { signature: ignoredSignature, ...unsignedPayload } = attestation;
    void ignoredSignature;
    const resign = (overrides) => signCatalogEnvelope(
      { ...unsignedPayload, ...overrides },
      {
        keyId: ACTIVE_CATALOG_SIGNING_KEY_ID,
        privateKeyPkcs8:
          signing.env.CATALOG_SIGNING_P256_PRIVATE_KEY_PKCS8_B64URL,
      },
    );
    const stale = await resign({
      attestedAt: new Date(now.getTime() - 5 * 60 * 1000 - 1).toISOString(),
    });
    await expect(verifyCatalogControlLiveStatusAttestation(stale, {
      httpStatus: 200,
      now,
      pinnedCatalogPublicKeys: signing.pinnedKeys,
    })).resolves.toEqual({
      valid: false,
      reason: "attestation_schema_invalid",
    });

    const future = await resign({
      attestedAt: new Date(now.getTime() + 30_001).toISOString(),
    });
    await expect(verifyCatalogControlLiveStatusAttestation(future, {
      httpStatus: 200,
      now,
      pinnedCatalogPublicKeys: signing.pinnedKeys,
    })).resolves.toEqual({
      valid: false,
      reason: "attestation_schema_invalid",
    });

    const signatureSwap = structuredClone(attestation);
    signatureSwap.signature = stale.signature;
    await expect(verifyCatalogControlLiveStatusAttestation(signatureSwap, {
      httpStatus: 200,
      now,
      pinnedCatalogPublicKeys: signing.pinnedKeys,
    })).resolves.toEqual({
      valid: false,
      reason: "signature_verification_failed",
    });

    const malformedTime = await resign({ attestedAt: "2026-07-30T00:00:00Z" });
    await expect(verifyCatalogControlLiveStatusAttestation(malformedTime, {
      httpStatus: 200,
      now,
      pinnedCatalogPublicKeys: signing.pinnedKeys,
    })).resolves.toEqual({
      valid: false,
      reason: "attestation_schema_invalid",
    });

    const signedPublicCatalog = await signCatalogEnvelope(
      {
        schemaVersion: 2,
        version: "catalog-public-test",
        generatedAt: now.toISOString(),
        serverCatalog: { sourceCanonicalHash: "e".repeat(64) },
      },
      {
        keyId: ACTIVE_CATALOG_SIGNING_KEY_ID,
        privateKeyPkcs8:
          signing.env.CATALOG_SIGNING_P256_PRIVATE_KEY_PKCS8_B64URL,
      },
    );
    await expect(verifyCatalogEnvelopeSignature(signedPublicCatalog, {
      pinnedKeys: signing.pinnedKeys,
    })).resolves.toMatchObject({ valid: true });
    await expect(verifyCatalogControlLiveStatusAttestation(signedPublicCatalog, {
      httpStatus: 200,
      now,
      pinnedCatalogPublicKeys: signing.pinnedKeys,
    })).resolves.toEqual({
      valid: false,
      reason: "attestation_schema_invalid",
    });

    const extraField = await signCatalogEnvelope(
      { ...unsignedPayload, unexpected: true },
      {
        keyId: ACTIVE_CATALOG_SIGNING_KEY_ID,
        privateKeyPkcs8:
          signing.env.CATALOG_SIGNING_P256_PRIVATE_KEY_PKCS8_B64URL,
      },
    );
    await expect(verifyCatalogControlLiveStatusAttestation(extraField, {
      httpStatus: 200,
      now,
      pinnedCatalogPublicKeys: signing.pinnedKeys,
    })).resolves.toEqual({
      valid: false,
      reason: "attestation_schema_invalid",
    });
    await expect(signCatalogEnvelope(
      { ...unsignedPayload, publicKey: "self-declared" },
      {
        keyId: ACTIVE_CATALOG_SIGNING_KEY_ID,
        privateKeyPkcs8:
          signing.env.CATALOG_SIGNING_P256_PRIVATE_KEY_PKCS8_B64URL,
      },
    )).rejects.toThrow("catalog_signature_self_declared_key_forbidden");

    const wrongPair = await crypto.subtle.generateKey(
      { name: "ECDSA", namedCurve: "P-256" },
      true,
      ["sign", "verify"],
    );
    const wrongPublicKey = Buffer.from(
      await crypto.subtle.exportKey("spki", wrongPair.publicKey),
    ).toString("base64url");
    const wrongPin = await callRoute({
      db,
      method: "GET",
      path: "/api/admin/catalog-control/status",
      statusAttestationOptions: {
        pinnedCatalogPublicKeys: {
          [ACTIVE_CATALOG_SIGNING_KEY_ID]: wrongPublicKey,
        },
      },
    });
    expect(wrongPin.response.status).toBe(503);
    await expect(wrongPin.response.json()).resolves.toEqual({
      error: "catalog_control_status_unavailable",
    });

    const unusableKey = await callRoute({
      db,
      method: "GET",
      path: "/api/admin/catalog-control/status",
      env: {
        CATALOG_SIGNING_P256_PRIVATE_KEY_PKCS8_B64URL: "A".repeat(120),
      },
    });
    expect(unusableKey.response.status).toBe(503);
    await expect(unusableKey.response.json()).resolves.toEqual({
      error: "catalog_control_status_unavailable",
    });
  });

  it("fails status closed for missing signing capability and record-control bindings", async () => {
    const db = new CatalogControlD1();
    await callRoute({ db, body: makeHeartbeat() });

    const missingSigningKey = await callRoute({
      db,
      method: "GET",
      path: "/api/admin/catalog-control/status",
      env: { CATALOG_SIGNING_P256_PRIVATE_KEY_PKCS8_B64URL: undefined },
    });
    expect(missingSigningKey.response.status).toBe(503);
    await expect(missingSigningKey.response.json()).resolves.toMatchObject({
      ok: false,
      readiness: {
        ready: false,
        errors: expect.arrayContaining(["catalog_signing_private_key_invalid"]),
      },
    });

    const bindingCases = [
      ["CATALOG_RECORD_CONTROL_RELEASE_ID", "release_id_invalid"],
      [
        "CATALOG_RECORD_CONTROL_BUNDLE_CANONICAL_HASH",
        "bundleCanonicalHash_invalid",
      ],
      ["CATALOG_RECORD_CONTROL_MANIFEST_BYTES_HASH", "manifestBytesHash_invalid"],
      ["CATALOG_RECORD_CONTROL_PLAN_CANONICAL_HASH", "planCanonicalHash_invalid"],
      ["CATALOG_RECORD_CONTROL_CONTRACT_HASH", "controlContractHash_invalid"],
      [
        "CATALOG_RECORD_CONTROL_ENFORCEMENT_BUNDLE_HASH",
        "enforcementBundleHash_invalid",
      ],
    ];
    for (const [envKey, reason] of bindingCases) {
      const missingRecordBinding = await callRoute({
        db,
        method: "GET",
        path: "/api/admin/catalog-control/status",
        env: { [envKey]: "UNSET" },
      });
      expect(missingRecordBinding.response.status).toBe(503);
      await expect(missingRecordBinding.response.json()).resolves.toMatchObject({
        ok: false,
        recordControl: null,
        readiness: {
          ready: false,
          errors: expect.arrayContaining([
            "record_control_binding_" + reason,
          ]),
        },
      });
    }
  });

  it("persists immutable attempts, permits exact retries, and rejects conflicts", async () => {
    const db = new CatalogControlD1();
    const first = await callRoute({ db, body: makeHeartbeat() });
    expect(first.response.status).toBe(201);
    expect(await first.response.json()).toMatchObject({
      ok: true,
      attemptId: DEFAULT_ATTEMPT_ID,
      duplicate: false,
    });

    const duplicate = await callRoute({ db, body: makeHeartbeat() });
    expect(duplicate.response.status).toBe(200);
    expect((await duplicate.response.json()).duplicate).toBe(true);

    const conflict = await callRoute({
      db,
      body: makeHeartbeat({ status: "failed" }),
    });
    expect(conflict.response.status).toBe(409);
    expect(await conflict.response.json()).toEqual({ error: "attempt_id_conflict" });
  });

  it("atomically caps unique attempts per epoch while preserving idempotent retries", async () => {
    const db = new CatalogControlD1();
    const env = { CATALOG_CONTROL_MAX_ATTEMPTS_PER_EPOCH: "2" };
    const first = await callRoute({
      db,
      env,
      body: makeHeartbeat({ attemptId: "watcher-test-attempt-01" }),
    });
    const second = await callRoute({
      db,
      env,
      body: makeHeartbeat({ attemptId: "watcher-test-attempt-02" }),
    });
    const limited = await callRoute({
      db,
      env,
      body: makeHeartbeat({ attemptId: "watcher-test-attempt-03" }),
    });
    const retry = await callRoute({
      db,
      env,
      body: makeHeartbeat({ attemptId: "watcher-test-attempt-01" }),
    });

    expect(first.response.status).toBe(201);
    expect(second.response.status).toBe(201);
    expect(limited.response.status).toBe(429);
    expect(await limited.response.json()).toEqual({ error: "heartbeat_epoch_attempt_limit" });
    expect(retry.response.status).toBe(200);
  });

  it("treats post-persistence row tampering as an invalid active attempt", async () => {
    const db = new CatalogControlD1();
    const accepted = await callRoute({ db, body: makeHeartbeat() });
    expect(accepted.response.status).toBe(201);

    const counts = makeCounts({ changed: 2, pendingEvents: 2 });
    const stored = db.runs.get(DEFAULT_ATTEMPT_ID);
    stored.counts_json = JSON.stringify(counts);
    stored.currentness_json = JSON.stringify(
      makeHeartbeat({ status: "degraded", counts }).currentness
    );

    const { response } = await callRoute({
      db,
      method: "GET",
      path: "/api/admin/catalog-control/status",
    });
    expect(response.status).toBe(503);
    const payload = await response.json();
    expect(payload).toMatchObject({
      ok: false,
      livenessHealthy: false,
      catalogReady: false,
      releaseBindingCurrent: false,
      contractCurrent: false,
      reason: "latest_attempt_completed_invalid",
      latestLivenessAccepted: {
        attemptId: DEFAULT_ATTEMPT_ID,
        status: "completed",
        integrityValid: false,
      },
      pendingAlertCount: 0,
      expectedBinding: {
        surfaceCount: Number(BINDING_ENV.CATALOG_CONTROL_SURFACE_COUNT),
        componentCount: 343,
      },
    });
    expect(JSON.stringify(payload)).not.toContain("payload_json");
    expect(JSON.stringify(payload)).not.toContain("surface_contract_hash");

    stored.currentness_json = JSON.stringify({
      ...JSON.parse(stored.currentness_json),
      fullyCurrent: true,
      reasons: [],
      oldestPendingAt: null,
    });
    const corrupted = await callRoute({
      db,
      method: "GET",
      path: "/api/admin/catalog-control/status",
    });
    expect(corrupted.response.status).toBe(503);
    expect(await corrupted.response.json()).toMatchObject({
      ok: false,
      catalogReady: false,
      contractCurrent: false,
      reason: "latest_attempt_completed_invalid",
    });
  });

  it("requires a fresh heartbeat when any promoted release binding changes", async () => {
    const db = new CatalogControlD1();
    await callRoute({ db, body: makeHeartbeat() });
    const { response } = await callRoute({
      db,
      method: "GET",
      path: "/api/admin/catalog-control/status",
      env: { CATALOG_CONTROL_CONTRACT_CANONICAL_HASH: "e".repeat(64) },
    });
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({
      ok: false,
      livenessHealthy: true,
      catalogReady: false,
      contractCurrent: false,
      reason: "release_binding_awaiting_fresh_heartbeat",
    });
  });

  it("allows a new bound release and rejects rollback to a previously accepted release", async () => {
    const db = new CatalogControlD1();
    const first = await callRoute({ db, body: makeHeartbeat() });
    expect(first.response.status).toBe(201);

    const nextReleaseId = "catalog-release-test-0002";
    const nextReceiptHash = "4".repeat(64);
    const nextCompletedAt = new Date(Date.parse(makeHeartbeat().completedAt) + 1_000).toISOString();
    const nextHeartbeat = makeHeartbeat({
      attemptId: "watcher-test-next-release",
      completedAt: nextCompletedAt,
    });
    nextHeartbeat.release = {
      ...nextHeartbeat.release,
      appSnapshotCommit: "b".repeat(40),
      releaseId: nextReleaseId,
    };
    nextHeartbeat.hashes = {
      ...nextHeartbeat.hashes,
      releaseBindingReceiptCanonicalHash: nextReceiptHash,
    };
    const nextRelease = await callRoute({
      db,
      env: { CATALOG_CONTROL_RELEASE_ID: nextReleaseId },
      body: nextHeartbeat,
    });
    expect(nextRelease.response.status).toBe(400);
    expect(await nextRelease.response.json()).toEqual({
      error: "heartbeat_release_binding_mismatch",
    });

    const acceptedNext = await callRoute({
      db,
      env: {
        CATALOG_CONTROL_APP_SNAPSHOT_COMMIT: "b".repeat(40),
        CATALOG_CONTROL_RELEASE_ID: nextReleaseId,
        CATALOG_CONTROL_RELEASE_BINDING_RECEIPT_CANONICAL_HASH: nextReceiptHash,
      },
      body: nextHeartbeat,
    });
    expect(acceptedNext.response.status).toBe(201);

    const rollback = await callRoute({
      db,
      body: makeHeartbeat({
        attemptId: "watcher-test-release-rollback",
        completedAt: new Date(Date.parse(nextCompletedAt) + 1_000).toISOString(),
      }),
    });
    expect(rollback.response.status).toBe(409);
    expect(await rollback.response.json()).toEqual({
      error: "stale_release_downgrade",
    });
  });

  it("durably queues a degraded action-required alert and retries it later", async () => {
    const db = new CatalogControlD1();
    const failedFetch = vi.fn().mockResolvedValue(new Response(null, { status: 503 }));
    const originalFetch = globalThis.fetch;
    globalThis.fetch = failedFetch;
    try {
      const { response } = await callRoute({
        db,
        body: makeHeartbeat({
          attemptId: "watcher-test-degraded-attempt",
          status: "degraded",
          counts: makeCounts({ brokenSource: 2, pendingEvents: 4 }),
        }),
        env: { DISCORD_CATALOG_CONTROL_WEBHOOK_URL: TEST_DISCORD_WEBHOOK_URL },
      });
      expect(response.status).toBe(201);
      expect(await response.json()).toMatchObject({ alertQueued: true });
      expect([...db.outbox.values()][0]).toMatchObject({
        alert_kind: "run-degraded",
        status: "pending",
        attempt_count: 1,
        last_error: "catalog_control_webhook_failed_503",
      });
    } finally {
      globalThis.fetch = originalFetch;
    }

    const retryFetch = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    const result = await monitorCatalogControl(
      {
        DB: db,
        DISCORD_CATALOG_CONTROL_WEBHOOK_URL: TEST_DISCORD_WEBHOOK_URL,
        CATALOG_CONTROL_STALE_HOURS: "27",
        CATALOG_CONTROL_ALERT_REPEAT_HOURS: "24",
        ...BINDING_ENV,
      },
      {
        now: new Date(FAKE_NOW.getTime() + 11 * 60 * 1000),
        fetchImpl: retryFetch,
      }
    );
    expect(result).toMatchObject({
      ok: true,
      healthy: false,
      reason: "catalog_action_required",
      livenessHealthy: true,
      catalogReady: false,
      pendingAlertCount: 0,
    });
    expect(retryFetch).toHaveBeenCalledTimes(1);
    expect([...db.outbox.values()][0].status).toBe("sent");
  });
});
