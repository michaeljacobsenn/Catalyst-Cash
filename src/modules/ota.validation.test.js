import { webcrypto } from "node:crypto";
import { readFile } from "node:fs/promises";
import { beforeAll, describe, expect, it } from "vitest";

import {
  OTA_VERIFIED_CATALOG_ENVELOPE_KEY,
  getMerchantDatabaseFromOtaEnvelope,
  validateCatalogPayload,
  validateMerchantOtaEnvelope,
  validateSignedOtaCatalogEnvelope,
} from "./ota.js";
import {
  extractCategoryByKeywords,
  getBundledMerchantPayloadEnvelope,
  MERCHANT_DATABASE,
} from "./merchantDatabase.js";
import { getActiveCardArtManifest } from "./cardArt/index.js";
import { signCatalogEnvelope } from "../../shared/catalogEnvelopeSignature.js";
import { ACTIVE_CATALOG_SIGNING_KEY_ID } from "../../shared/catalogSigningKeys.js";

const storage = new Map();
const TEST_SUBTLE = webcrypto.subtle;
let testPrivateKeyPkcs8;
let testPinnedKeys;

globalThis.localStorage = {
  getItem(key) {
    return storage.has(key) ? storage.get(key) || null : null;
  },
  setItem(key, value) {
    storage.set(key, String(value));
  },
  removeItem(key) {
    storage.delete(key);
  },
  clear() {
    storage.clear();
  },
};

const TEST_CARD_ART_PAYLOAD = {
  "Test Card": {
    slug: "test-card",
    path: "/img/card-art/test-card.123456789abc.webp",
    retinaPath: "/img/card-art/test-card.123456789abc@2x.webp",
    bundled: false,
    aspect: 1.586,
    orientation: "landscape",
    accent: "#123456",
    source: "https://example.com/test-card",
    sourcedAt: "2026-07-27",
  },
};
const TEST_MERCHANT_PAYLOAD = [{
  id: "test_cafe",
  name: "Test Cafe",
  category: "dining",
  color: "#123ABC",
}];

beforeAll(async () => {
  const keyPair = await TEST_SUBTLE.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  );
  testPrivateKeyPkcs8 = Buffer.from(
    await TEST_SUBTLE.exportKey("pkcs8", keyPair.privateKey),
  ).toString("base64url");
  testPinnedKeys = {
    [ACTIVE_CATALOG_SIGNING_KEY_ID]: Buffer.from(
      await TEST_SUBTLE.exportKey("spki", keyPair.publicKey),
    ).toString("base64url"),
  };
});

function createUnsignedEnvelope(sections = {}, options = {}) {
  const generatedAt = options.generatedAt || new Date().toISOString();
  return {
    schemaVersion: options.schemaVersion ?? 2,
    version: options.version || "2026-07-27.test",
    generatedAt,
    reviewedAt: options.reviewedAt || generatedAt,
    ...structuredClone(sections),
  };
}

async function signTestEnvelope(envelope = createUnsignedEnvelope()) {
  return signCatalogEnvelope(envelope, {
    privateKeyPkcs8: testPrivateKeyPkcs8,
    keyId: ACTIVE_CATALOG_SIGNING_KEY_ID,
    subtle: TEST_SUBTLE,
  });
}

function verificationOptions(overrides = {}) {
  return { pinnedKeys: testPinnedKeys, subtle: TEST_SUBTLE, ...overrides };
}

function structuralCandidate(overrides = {}) {
  const generatedAt = new Date().toISOString();
  return {
    schemaVersion: 2,
    version: "2026-07-27.test",
    generatedAt,
    reviewedAt: generatedAt,
    CARD_ART: TEST_CARD_ART_PAYLOAD,
    signature: {
      algorithm: "ECDSA-P256-SHA256",
      keyId: ACTIVE_CATALOG_SIGNING_KEY_ID,
      value: "A".repeat(86),
    },
    ...overrides,
  };
}

describe("signed OTA catalog envelope validation", () => {
  it("cryptographically verifies a pinned P-256 envelope without applying it", async () => {
    const envelope = await signTestEnvelope(createUnsignedEnvelope({
      CARD_ART: TEST_CARD_ART_PAYLOAD,
    }));
    const result = await validateSignedOtaCatalogEnvelope(
      envelope,
      verificationOptions({ now: new Date(envelope.generatedAt) }),
    );

    expect(result).toMatchObject({
      valid: true,
      schemaVersion: 2,
      catalogVersion: "2026-07-27.test",
      signed: true,
      signatureVerified: true,
      keyId: ACTIVE_CATALOG_SIGNING_KEY_ID,
    });
    expect(localStorage.getItem(OTA_VERIFIED_CATALOG_ENVELOPE_KEY)).toBeNull();
    expect(getActiveCardArtManifest()["Test Card"]).toBeUndefined();
  });

  it("rejects unsigned, HMAC, Ed25519, extra-metadata, and unknown-key signatures", async () => {
    const unsigned = createUnsignedEnvelope({ CARD_ART: TEST_CARD_ART_PAYLOAD });
    expect((await validateSignedOtaCatalogEnvelope(unsigned)).reason)
      .toBe("signature_required_or_invalid");
    expect((await validateSignedOtaCatalogEnvelope({
      ...unsigned,
      signature: {
        algorithm: "HMAC-SHA256",
        keyId: ACTIVE_CATALOG_SIGNING_KEY_ID,
        value: "A".repeat(86),
      },
    })).reason).toBe("signature_required_or_invalid");
    expect((await validateSignedOtaCatalogEnvelope({
      ...unsigned,
      signature: {
        algorithm: "Ed25519",
        keyId: ACTIVE_CATALOG_SIGNING_KEY_ID,
        value: "A".repeat(86),
      },
    })).reason).toBe("signature_required_or_invalid");
    expect((await validateSignedOtaCatalogEnvelope({
      ...unsigned,
      signature: {
        algorithm: "ECDSA-P256-SHA256",
        keyId: ACTIVE_CATALOG_SIGNING_KEY_ID,
        value: "A".repeat(86),
        signedAt: unsigned.generatedAt,
      },
    })).reason).toBe("signature_required_or_invalid");
    expect((await validateSignedOtaCatalogEnvelope({
      ...unsigned,
      signature: {
        algorithm: "ECDSA-P256-SHA256",
        keyId: "attacker-key",
        value: "A".repeat(86),
      },
    })).reason).toBe("signature_required_or_invalid");
  });

  it("rejects self-declared public keys before cryptographic verification", async () => {
    const envelope = await signTestEnvelope(createUnsignedEnvelope({
      CARD_ART: TEST_CARD_ART_PAYLOAD,
    }));
    envelope.publicKey = testPinnedKeys[ACTIVE_CATALOG_SIGNING_KEY_ID];

    expect((await validateSignedOtaCatalogEnvelope(
      envelope,
      verificationOptions(),
    )).reason).toBe("self_declared_public_key_forbidden");
  });

  it("rejects a valid signature when the active key is not pinned", async () => {
    const envelope = await signTestEnvelope(createUnsignedEnvelope({
      CARD_ART: TEST_CARD_ART_PAYLOAD,
    }));

    expect((await validateSignedOtaCatalogEnvelope(envelope, {
      pinnedKeys: {},
      subtle: TEST_SUBTLE,
    })).reason).toBe("signature_key_unpinned");
  });

  it("rejects a one-byte payload mutation after signing", async () => {
    const envelope = await signTestEnvelope(createUnsignedEnvelope({
      CARD_ART: TEST_CARD_ART_PAYLOAD,
    }));
    envelope.CARD_ART["Test Card"].accent = "#654321";

    expect((await validateSignedOtaCatalogEnvelope(
      envelope,
      verificationOptions(),
    )).reason).toBe("signature_verification_failed");
  });

  it("rejects invalid, stale, and far-future generated timestamps", async () => {
    expect((await validateSignedOtaCatalogEnvelope(
      structuralCandidate({ generatedAt: "not-a-date" }),
    )).reason).toBe("invalid_generated_at");

    const stale = await signTestEnvelope(createUnsignedEnvelope(
      { CARD_ART: TEST_CARD_ART_PAYLOAD },
      { generatedAt: "2026-01-01T00:00:00.000Z" },
    ));
    expect((await validateSignedOtaCatalogEnvelope(
      stale,
      verificationOptions({ now: new Date("2026-07-27T00:00:00.000Z") }),
    )).reason).toBe("generated_at_stale");

    const future = await signTestEnvelope(createUnsignedEnvelope(
      { CARD_ART: TEST_CARD_ART_PAYLOAD },
      { generatedAt: "2026-07-27T01:00:00.000Z" },
    ));
    expect((await validateSignedOtaCatalogEnvelope(
      future,
      verificationOptions({ now: new Date("2026-07-27T00:00:00.000Z") }),
    )).reason).toBe("generated_at_in_future");
  });

  it("rejects malformed schema, version, payload, and known-section shapes", async () => {
    expect((await validateSignedOtaCatalogEnvelope(null)).reason)
      .toBe("envelope_not_object");
    expect((await validateSignedOtaCatalogEnvelope(
      structuralCandidate({ schemaVersion: "2" }),
    )).reason).toBe("unsupported_schema_version");
    expect((await validateSignedOtaCatalogEnvelope(
      structuralCandidate({ catalogVersion: "../bad" }),
    )).reason).toBe("invalid_catalog_version");
    expect((await validateSignedOtaCatalogEnvelope(
      structuralCandidate({ CARD_ART: undefined, payload: [] }),
    )).reason).toBe("payload_not_object");
    expect((await validateSignedOtaCatalogEnvelope(
      structuralCandidate({ CARD_ART: undefined, payload: {} }),
    )).reason).toBe("payload_empty");
    expect((await validateSignedOtaCatalogEnvelope(
      structuralCandidate({ CARD_ART: undefined, payload: { REWARDS_CATALOG: [] } }),
    )).reason).toBe("catalog_payload_not_object");
    expect((await validateSignedOtaCatalogEnvelope(
      structuralCandidate({ CARD_ART: undefined, PUBLIC_WELCOME_BONUSES: {} }),
    )).reason).toBe("public_welcome_bonuses_payload_not_array");
    expect((await validateSignedOtaCatalogEnvelope(
      structuralCandidate({ CARD_ART: undefined, RECORD_CURRENTNESS: [] }),
    )).reason).toBe("record_currentness_payload_not_object");
    expect((await validateSignedOtaCatalogEnvelope(
      structuralCandidate({
        CARD_ART: undefined,
        FINANCIAL_SAFETY_SUPPORT_RESOURCES: { country: "US" },
      }),
    )).reason).toBe("financial_safety_support_resources_invalid");
  });

  it("fails closed when WebCrypto verification is unavailable", async () => {
    const envelope = await signTestEnvelope(createUnsignedEnvelope({
      CARD_ART: TEST_CARD_ART_PAYLOAD,
    }));
    expect((await validateSignedOtaCatalogEnvelope(envelope, {
      pinnedKeys: testPinnedKeys,
      subtle: {},
    })).reason).toBe("signature_verifier_unavailable");
  });
});

describe("rewards catalog payload validation", () => {
  it("accepts the complete bundled production rewards catalog", async () => {
    const envelope = JSON.parse(await readFile("public/data/catalog.json", "utf8"));
    expect(validateCatalogPayload(envelope.REWARDS_CATALOG)).toBe(true);
  });

  it("accepts cards with a direct currency", () => {
    expect(validateCatalogPayload({
      "Direct Card": { currency: "CASH", "catch-all": 2 },
    })).toBe(true);
  });

  it("accepts a variant whose currency resolves through an in-payload parent", () => {
    expect(validateCatalogPayload({
      "Chase Marriott premium co-brand family": {
        abstract: true,
        currency: "MARRIOTT_BONVOY",
        "catch-all": 2,
      },
      "The Ritz-Carlton Credit Card": {
        variantOf: "Chase Marriott premium co-brand family",
        annualFee: 450,
      },
    })).toBe(true);
  });

  it("resolves variant parents by a unique catalog alias", () => {
    expect(validateCatalogPayload({
      "Premium Family": {
        currency: "POINTS",
        aliases: ["Legacy Premium Family"],
      },
      "Premium Variant": { variantOf: "Legacy Premium Family" },
    })).toBe(true);
  });

  it("rejects variants whose parent is missing", () => {
    expect(validateCatalogPayload({
      "Orphan Variant": { variantOf: "Missing Family" },
    })).toBe(false);
  });

  it("rejects inheritance cycles that never resolve a currency", () => {
    expect(validateCatalogPayload({
      "Cycle A": { variantOf: "Cycle B" },
      "Cycle B": { variantOf: "Cycle A" },
    })).toBe(false);
  });

  it("still rejects non-variant cards without a currency", () => {
    expect(validateCatalogPayload({
      "Incomplete Card": { "catch-all": 1 },
    })).toBe(false);
  });

  it("does not exempt mobile-wallet reward multipliers from bounds checks", () => {
    expect(validateCatalogPayload({
      "Invalid Wallet Card": { currency: "CASH", mobileWallet: 25 },
    })).toBe(false);
  });
});

describe("standalone merchant OTA payloads", () => {
  it("keeps bundled merchant extraction available as a read-only helper", () => {
    const bundledEnvelope = getBundledMerchantPayloadEnvelope();
    expect(getMerchantDatabaseFromOtaEnvelope(bundledEnvelope)?.length)
      .toBe(MERCHANT_DATABASE.length);
    expect(MERCHANT_DATABASE.find((merchant) => merchant.id === "starbucks")?.category)
      .toBe("dining");
    expect(extractCategoryByKeywords("Local Pizza Cafe")).toBe("dining");
  });

  it("extracts nested merchant arrays without granting trust", () => {
    const envelope = { payload: { MERCHANT_DATABASE: TEST_MERCHANT_PAYLOAD } };
    expect(getMerchantDatabaseFromOtaEnvelope(envelope)).toEqual(TEST_MERCHANT_PAYLOAD);
  });

  it("rejects bundled, unsigned, and versioned standalone merchant envelopes", async () => {
    expect(await validateMerchantOtaEnvelope(getBundledMerchantPayloadEnvelope()))
      .toEqual({ valid: false, reason: "standalone_merchant_catalog_disabled" });
    expect(await validateMerchantOtaEnvelope(TEST_MERCHANT_PAYLOAD))
      .toEqual({ valid: false, reason: "standalone_merchant_catalog_disabled" });
    expect(await validateMerchantOtaEnvelope({
      schemaVersion: 1,
      merchantVersion: "2026-07-27.test",
      payload: { MERCHANT_DATABASE: TEST_MERCHANT_PAYLOAD },
    })).toEqual({ valid: false, reason: "standalone_merchant_catalog_disabled" });
  });
});

