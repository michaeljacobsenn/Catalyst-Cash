import { describe, expect, it } from "vitest";

import {
  canonicalCatalogJson,
  catalogEnvelopeSignaturePayload,
  isVerifiedCatalogEnvelope,
  signCatalogEnvelope,
  verifyCatalogEnvelopeSignature,
} from "./catalogEnvelopeSignature.js";

function toBase64Url(bytes) {
  return Buffer.from(bytes).toString("base64url");
}

async function generateTestKeyPair() {
  const pair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"]
  );
  return {
    privateKeyPkcs8: toBase64Url(
      await crypto.subtle.exportKey("pkcs8", pair.privateKey)
    ),
    publicKeySpki: toBase64Url(
      await crypto.subtle.exportKey("spki", pair.publicKey)
    ),
  };
}

function testEnvelope() {
  return {
    schemaVersion: 2,
    version: "test-1",
    generatedAt: "2026-07-27T12:00:00.000Z",
    payload: {
      VALUATIONS: { CASH: 1 },
      REWARDS_CATALOG: {
        "Test Card": { currency: "CASH", "catch-all": 2 },
      },
    },
  };
}

describe("catalog envelope signatures", () => {
  it("canonicalizes object keys while preserving array order", () => {
    expect(canonicalCatalogJson({ z: 1, a: [3, { y: 2, x: 1 }] }))
      .toBe('{"a":[3,{"x":1,"y":2}],"z":1}');
  });

  it("rejects non-JSON values, sparse arrays, and cycles", () => {
    expect(() => canonicalCatalogJson({ bad: undefined }))
      .toThrow("catalog_signature_undefined_value");
    expect(() => canonicalCatalogJson([, 1]))
      .toThrow("catalog_signature_sparse_or_extended_array");
    const cycle = {};
    cycle.self = cycle;
    expect(() => canonicalCatalogJson(cycle)).toThrow("catalog_signature_cycle");
  });

  it("signs and verifies an exact envelope with a pinned P-256 key", async () => {
    const keys = await generateTestKeyPair();
    const signed = await signCatalogEnvelope(testEnvelope(), {
      privateKeyPkcs8: keys.privateKeyPkcs8,
      keyId: "test-catalog-key",
    });
    expect(isVerifiedCatalogEnvelope(signed)).toBe(false);
    await expect(verifyCatalogEnvelopeSignature(signed, {
      pinnedKeys: { "test-catalog-key": keys.publicKeySpki },
    })).resolves.toEqual({
      valid: true,
      algorithm: "ECDSA-P256-SHA256",
      keyId: "test-catalog-key",
    });
    expect(isVerifiedCatalogEnvelope(signed)).toBe(true);
  });

  it("binds payload bytes, algorithm, and key ID", async () => {
    const keys = await generateTestKeyPair();
    const signed = await signCatalogEnvelope(testEnvelope(), {
      privateKeyPkcs8: keys.privateKeyPkcs8,
      keyId: "test-catalog-key",
    });
    const mutations = [
      { ...signed, version: "attacker-version" },
      { ...signed, payload: { ...signed.payload, VALUATIONS: { CASH: 2 } } },
      { ...signed, signature: { ...signed.signature, algorithm: "HMAC-SHA256" } },
      { ...signed, signature: { ...signed.signature, keyId: "other-key" } },
    ];
    for (const mutation of mutations) {
      const result = await verifyCatalogEnvelopeSignature(mutation, {
        pinnedKeys: {
          "test-catalog-key": keys.publicKeySpki,
          "other-key": keys.publicKeySpki,
        },
      });
      expect(result.valid).toBe(false);
    }
  });

  it("rejects unsigned, malformed, unpinned, and self-declared-key envelopes", async () => {
    const keys = await generateTestKeyPair();
    await expect(verifyCatalogEnvelopeSignature(testEnvelope(), {
      pinnedKeys: { "test-catalog-key": keys.publicKeySpki },
    })).resolves.toEqual({
      valid: false,
      reason: "signature_required_or_invalid",
    });

    const signed = await signCatalogEnvelope(testEnvelope(), {
      privateKeyPkcs8: keys.privateKeyPkcs8,
      keyId: "test-catalog-key",
    });
    await expect(verifyCatalogEnvelopeSignature(signed, {
      pinnedKeys: {},
    })).resolves.toEqual({
      valid: false,
      reason: "signature_key_unpinned",
    });
    await expect(verifyCatalogEnvelopeSignature({
      ...signed,
      publicKey: keys.publicKeySpki,
    }, {
      pinnedKeys: { "test-catalog-key": keys.publicKeySpki },
    })).resolves.toEqual({
      valid: false,
      reason: "self_declared_public_key_forbidden",
    });
    await expect(verifyCatalogEnvelopeSignature({
      ...signed,
      signature: { ...signed.signature, value: "not+base64url" },
    }, {
      pinnedKeys: { "test-catalog-key": keys.publicKeySpki },
    })).resolves.toEqual({
      valid: false,
      reason: "signature_required_or_invalid",
    });
  });

  it("rejects wrong signature lengths and one-byte mutations", async () => {
    const keys = await generateTestKeyPair();
    const signed = await signCatalogEnvelope(testEnvelope(), {
      privateKeyPkcs8: keys.privateKeyPkcs8,
      keyId: "test-catalog-key",
    });
    const shortSignature = {
      ...signed,
      signature: { ...signed.signature, value: toBase64Url(new Uint8Array(63)) },
    };
    await expect(verifyCatalogEnvelopeSignature(shortSignature, {
      pinnedKeys: { "test-catalog-key": keys.publicKeySpki },
    })).resolves.toEqual({
      valid: false,
      reason: "signature_encoding_invalid",
    });

    const tampered = structuredClone(signed);
    tampered.payload.REWARDS_CATALOG["Test Card"]["catch-all"] = 3;
    await expect(verifyCatalogEnvelopeSignature(tampered, {
      pinnedKeys: { "test-catalog-key": keys.publicKeySpki },
    })).resolves.toEqual({
      valid: false,
      reason: "signature_verification_failed",
    });
  });

  it("fails closed when the verifier is unavailable", async () => {
    const keys = await generateTestKeyPair();
    const signed = await signCatalogEnvelope(testEnvelope(), {
      privateKeyPkcs8: keys.privateKeyPkcs8,
      keyId: "test-catalog-key",
    });
    await expect(verifyCatalogEnvelopeSignature(signed, {
      pinnedKeys: { "test-catalog-key": keys.publicKeySpki },
      subtle: {},
    })).resolves.toEqual({
      valid: false,
      reason: "signature_verifier_unavailable",
    });
  });

  it("uses one stable domain-separated signing payload", async () => {
    const keys = await generateTestKeyPair();
    const signed = await signCatalogEnvelope(testEnvelope(), {
      privateKeyPkcs8: keys.privateKeyPkcs8,
      keyId: "test-catalog-key",
    });
    expect(catalogEnvelopeSignaturePayload(signed)).toMatch(
      /^CatalystCash\/catalog-envelope\/v1\nECDSA-P256-SHA256\ntest-catalog-key\n/
    );
    expect(catalogEnvelopeSignaturePayload(signed)).not.toContain(
      signed.signature.value
    );
  });
});
