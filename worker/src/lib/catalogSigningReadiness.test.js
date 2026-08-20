import { beforeAll, describe, expect, it } from "vitest";

import {
  validateCatalogSigningKeyPairForReadiness,
  validateConfiguredCatalogSigningKeyPair,
} from "./catalogSigningReadiness.js";
import { ACTIVE_CATALOG_SIGNING_KEY_ID } from "../../../shared/catalogSigningKeys.js";

function encodeBase64Url(bytes) {
  return Buffer.from(bytes).toString("base64url");
}

async function generateSigningPair() {
  const pair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"]
  );
  return {
    privateKeyPkcs8: encodeBase64Url(await crypto.subtle.exportKey("pkcs8", pair.privateKey)),
    publicKeySpki: encodeBase64Url(await crypto.subtle.exportKey("spki", pair.publicKey)),
  };
}

let validPair;
let wrongPair;

beforeAll(async () => {
  [validPair, wrongPair] = await Promise.all([
    generateSigningPair(),
    generateSigningPair(),
  ]);
});

describe("catalog signing readiness", () => {
  it("imports a generated P-256 PKCS#8 key and proves it matches the supplied pin", async () => {
    await expect(validateCatalogSigningKeyPairForReadiness({
      privateKeyPkcs8: validPair.privateKeyPkcs8,
      keyId: ACTIVE_CATALOG_SIGNING_KEY_ID,
      pinnedPublicKeySpki: validPair.publicKeySpki,
    })).resolves.toBe(true);
  });

  it("revalidates mutated key material instead of caching a prior match", async () => {
    const candidate = {
      privateKeyPkcs8: validPair.privateKeyPkcs8,
      keyId: ACTIVE_CATALOG_SIGNING_KEY_ID,
      pinnedPublicKeySpki: validPair.publicKeySpki,
    };

    await expect(validateCatalogSigningKeyPairForReadiness(candidate)).resolves.toBe(true);
    candidate.privateKeyPkcs8 = wrongPair.privateKeyPkcs8;
    await expect(validateCatalogSigningKeyPairForReadiness(candidate)).resolves.toBe(false);
  });

  it("rejects length-valid malformed DER and a valid private key for the wrong pin", async () => {
    const malformedDer = encodeBase64Url(new Uint8Array(180).fill(65));

    await expect(validateCatalogSigningKeyPairForReadiness({
      privateKeyPkcs8: malformedDer,
      keyId: ACTIVE_CATALOG_SIGNING_KEY_ID,
      pinnedPublicKeySpki: validPair.publicKeySpki,
    })).resolves.toBe(false);
    await expect(validateCatalogSigningKeyPairForReadiness({
      privateKeyPkcs8: wrongPair.privateKeyPkcs8,
      keyId: ACTIVE_CATALOG_SIGNING_KEY_ID,
      pinnedPublicKeySpki: validPair.publicKeySpki,
    })).resolves.toBe(false);
  });

  it("rejects swapped or missing key material without throwing", async () => {
    await expect(validateCatalogSigningKeyPairForReadiness({
      privateKeyPkcs8: validPair.publicKeySpki,
      keyId: ACTIVE_CATALOG_SIGNING_KEY_ID,
      pinnedPublicKeySpki: validPair.privateKeyPkcs8,
    })).resolves.toBe(false);
    await expect(validateCatalogSigningKeyPairForReadiness({
      privateKeyPkcs8: "",
      keyId: ACTIVE_CATALOG_SIGNING_KEY_ID,
      pinnedPublicKeySpki: validPair.publicKeySpki,
    })).resolves.toBe(false);
    await expect(validateCatalogSigningKeyPairForReadiness({
      privateKeyPkcs8: validPair.privateKeyPkcs8,
      keyId: "",
      pinnedPublicKeySpki: validPair.publicKeySpki,
    })).resolves.toBe(false);
  });

  it("keeps the production wrapper pinned to the active immutable key ID", async () => {
    await expect(validateConfiguredCatalogSigningKeyPair({
      CATALOG_SIGNING_KEY_ID: "catalog-unpinned-test-key",
      CATALOG_SIGNING_P256_PRIVATE_KEY_PKCS8_B64URL: validPair.privateKeyPkcs8,
    })).resolves.toBe(false);
  });
});
