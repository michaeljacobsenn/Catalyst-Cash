import {
  ACTIVE_CATALOG_SIGNING_KEY_ID,
  PINNED_CATALOG_PUBLIC_KEYS,
} from "../../../shared/catalogSigningKeys.js";

function decodeBase64Url(value) {
  if (
    typeof value !== "string" ||
    !/^[A-Za-z0-9_-]+$/.test(value) ||
    value.length % 4 === 1
  ) {
    throw new TypeError("catalog_signing_readiness_key_encoding_invalid");
  }
  const padded = value.replace(/-/g, "+").replace(/_/g, "/") +
    "=".repeat((4 - (value.length % 4)) % 4);
  const binary = globalThis.atob(padded);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function readinessChallenge(keyId) {
  return new globalThis.TextEncoder().encode(
    "CatalystCash/catalog-signing-readiness/v1\n" + keyId
  );
}

export async function validateCatalogSigningKeyPairForReadiness({
  privateKeyPkcs8,
  keyId,
  pinnedPublicKeySpki,
  subtle = globalThis.crypto?.subtle,
} = {}) {
  if (
    !subtle ||
    typeof keyId !== "string" ||
    keyId.length === 0 ||
    typeof privateKeyPkcs8 !== "string" ||
    typeof pinnedPublicKeySpki !== "string"
  ) {
    return false;
  }

  try {
    const privateKey = await subtle.importKey(
      "pkcs8",
      decodeBase64Url(privateKeyPkcs8),
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["sign"]
    );
    const publicKey = await subtle.importKey(
      "spki",
      decodeBase64Url(pinnedPublicKeySpki),
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["verify"]
    );
    const challenge = readinessChallenge(keyId);
    const signature = new Uint8Array(await subtle.sign(
      { name: "ECDSA", hash: "SHA-256" },
      privateKey,
      challenge
    ));
    if (signature.byteLength !== 64) return false;
    return await subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      publicKey,
      signature,
      challenge
    );
  } catch {
    return false;
  }
}

// The proof is an ECDSA sign and verify. Unauthenticated /health reaches it, so its result is
// memoised per isolate, keyed on the key id and a digest of the exact private-key binding:
// changed key material is proved again, unchanged material never twice (review G0 F2).
const KEY_PAIR_PROOF_CACHE = new Map();
const KEY_PAIR_PROOF_CACHE_LIMIT = 8;

async function keyMaterialDigest(keyId, privateKeyPkcs8) {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return null;
  const bytes = new globalThis.TextEncoder().encode(keyId + "\n" + privateKeyPkcs8);
  const digest = new Uint8Array(await subtle.digest("SHA-256", bytes));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function validateConfiguredCatalogSigningKeyPair(env = {}) {
  const keyId = String(env.CATALOG_SIGNING_KEY_ID || "").trim();
  if (keyId !== ACTIVE_CATALOG_SIGNING_KEY_ID) return false;
  const pinnedPublicKeySpki = PINNED_CATALOG_PUBLIC_KEYS[ACTIVE_CATALOG_SIGNING_KEY_ID];
  const privateKeyPkcs8 = String(
    env.CATALOG_SIGNING_P256_PRIVATE_KEY_PKCS8_B64URL || ""
  ).trim();
  const cacheKey = await keyMaterialDigest(keyId, privateKeyPkcs8);
  if (cacheKey !== null && KEY_PAIR_PROOF_CACHE.has(cacheKey)) return KEY_PAIR_PROOF_CACHE.get(cacheKey);
  const valid = await validateCatalogSigningKeyPairForReadiness({
    privateKeyPkcs8,
    keyId,
    pinnedPublicKeySpki,
  });
  if (cacheKey !== null) {
    if (KEY_PAIR_PROOF_CACHE.size >= KEY_PAIR_PROOF_CACHE_LIMIT) KEY_PAIR_PROOF_CACHE.clear();
    KEY_PAIR_PROOF_CACHE.set(cacheKey, valid);
  }
  return valid;
}
