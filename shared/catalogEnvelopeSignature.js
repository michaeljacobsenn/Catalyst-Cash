const CATALOG_SIGNATURE_CONTEXT = "CatalystCash/catalog-envelope/v1";
export const CATALOG_SIGNATURE_ALGORITHM = "ECDSA-P256-SHA256";

const SAFE_KEY_ID_PATTERN = /^[A-Za-z0-9._:-]{1,120}$/;
const SAFE_BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/;
const SIGNATURE_METADATA_KEYS = Object.freeze([
  "algorithm",
  "keyId",
  "value",
]);
const VERIFIED_CATALOG_ENVELOPES = new WeakMap();

function isPlainObject(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function canonicalCatalogJsonValue(value, ancestors) {
  if (value === null || typeof value === "string" || typeof value === "boolean") {
    return JSON.stringify(value);
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new TypeError("catalog_signature_non_json_number");
    return JSON.stringify(value);
  }
  if (typeof value !== "object") {
    throw new TypeError("catalog_signature_non_json_value");
  }
  if (ancestors.has(value)) throw new TypeError("catalog_signature_cycle");
  ancestors.add(value);
  try {
    if (Array.isArray(value)) {
      if (
        Object.getOwnPropertySymbols(value).length > 0 ||
        Object.keys(value).some((key, index) => key !== String(index)) ||
        Object.keys(value).length !== value.length
      ) {
        throw new TypeError("catalog_signature_sparse_or_extended_array");
      }
      return `[${value
        .map((entry) => canonicalCatalogJsonValue(entry, ancestors))
        .join(",")}]`;
    }
    if (!isPlainObject(value)) throw new TypeError("catalog_signature_non_plain_object");
    if (Object.getOwnPropertySymbols(value).length > 0) {
      throw new TypeError("catalog_signature_symbol_key");
    }
    return `{${Object.keys(value)
      .sort()
      .map((key) => {
        if (value[key] === undefined) throw new TypeError("catalog_signature_undefined_value");
        return `${JSON.stringify(key)}:${canonicalCatalogJsonValue(value[key], ancestors)}`;
      })
      .join(",")}}`;
  } finally {
    ancestors.delete(value);
  }
}

export function canonicalCatalogJson(value) {
  return canonicalCatalogJsonValue(value, new WeakSet());
}

function getUnsignedEnvelope(envelope) {
  if (!isPlainObject(envelope)) throw new TypeError("catalog_signature_envelope_not_object");
  if (Object.hasOwn(envelope, "publicKey")) {
    throw new TypeError("catalog_signature_self_declared_key_forbidden");
  }
  return Object.fromEntries(
    Object.entries(envelope).filter(([key]) => key !== "signature")
  );
}

function normalizeSignatureMetadata(signature) {
  if (!isPlainObject(signature)) return null;
  if (
    Object.keys(signature).sort().join("\n") !==
    [...SIGNATURE_METADATA_KEYS].sort().join("\n")
  ) {
    return null;
  }
  if (signature.algorithm !== CATALOG_SIGNATURE_ALGORITHM) return null;
  if (
    typeof signature.keyId !== "string" ||
    !SAFE_KEY_ID_PATTERN.test(signature.keyId)
  ) {
    return null;
  }
  if (
    typeof signature.value !== "string" ||
    !SAFE_BASE64URL_PATTERN.test(signature.value)
  ) {
    return null;
  }
  return {
    algorithm: signature.algorithm,
    keyId: signature.keyId,
    value: signature.value,
  };
}

export function catalogEnvelopeSignaturePayload(envelope, keyId = envelope?.signature?.keyId) {
  if (typeof keyId !== "string" || !SAFE_KEY_ID_PATTERN.test(keyId)) {
    throw new TypeError("catalog_signature_key_id_invalid");
  }
  return [
    CATALOG_SIGNATURE_CONTEXT,
    CATALOG_SIGNATURE_ALGORITHM,
    keyId,
    canonicalCatalogJson(getUnsignedEnvelope(envelope)),
  ].join("\n");
}

function fromBase64Url(value) {
  if (
    typeof value !== "string" ||
    !SAFE_BASE64URL_PATTERN.test(value) ||
    value.length % 4 === 1
  ) {
    throw new TypeError("catalog_signature_base64url_invalid");
  }
  const padded = value.replace(/-/g, "+").replace(/_/g, "/") +
    "=".repeat((4 - (value.length % 4)) % 4);
  const binary = globalThis.atob(padded);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function toBase64Url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return globalThis.btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function getSubtleCrypto(override) {
  return override || globalThis.crypto?.subtle || null;
}

export async function signCatalogEnvelope(envelope, options = {}) {
  const keyId = String(options.keyId || "").trim();
  if (!SAFE_KEY_ID_PATTERN.test(keyId)) {
    throw new TypeError("catalog_signing_key_id_invalid");
  }
  const privateKeyBytes = fromBase64Url(options.privateKeyPkcs8);
  const subtle = getSubtleCrypto(options.subtle);
  if (!subtle) throw new Error("catalog_signature_crypto_unavailable");
  const unsignedEnvelope = getUnsignedEnvelope(envelope);
  const privateKey = await subtle.importKey(
    "pkcs8",
    privateKeyBytes,
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"]
  );
  const signatureBytes = new Uint8Array(await subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    privateKey,
    new globalThis.TextEncoder().encode(catalogEnvelopeSignaturePayload(unsignedEnvelope, keyId))
  ));
  if (signatureBytes.byteLength !== 64) {
    throw new Error("catalog_signature_encoding_invalid");
  }
  return {
    ...unsignedEnvelope,
    signature: {
      algorithm: CATALOG_SIGNATURE_ALGORITHM,
      keyId,
      value: toBase64Url(signatureBytes),
    },
  };
}

export function isVerifiedCatalogEnvelope(envelope) {
  if (!isPlainObject(envelope)) return false;
  const verifiedPayload = VERIFIED_CATALOG_ENVELOPES.get(envelope);
  if (!verifiedPayload) return false;
  try {
    return verifiedPayload === catalogEnvelopeSignaturePayload(envelope);
  } catch {
    return false;
  }
}

export async function verifyCatalogEnvelopeSignature(envelope, options = {}) {
  if (!isPlainObject(envelope)) {
    return { valid: false, reason: "envelope_not_object" };
  }
  if (Object.hasOwn(envelope, "publicKey")) {
    return { valid: false, reason: "self_declared_public_key_forbidden" };
  }
  const signature = normalizeSignatureMetadata(envelope.signature);
  if (!signature) {
    return { valid: false, reason: "signature_required_or_invalid" };
  }
  let signatureBytes;
  try {
    signatureBytes = fromBase64Url(signature.value);
  } catch {
    return { valid: false, reason: "signature_encoding_invalid" };
  }
  if (signatureBytes.byteLength !== 64) {
    return { valid: false, reason: "signature_encoding_invalid" };
  }
  const pinnedKeys = options.pinnedKeys;
  const pinnedKey = isPlainObject(pinnedKeys)
    ? pinnedKeys[signature.keyId]
    : null;
  if (
    typeof pinnedKey !== "string" ||
    !SAFE_BASE64URL_PATTERN.test(pinnedKey)
  ) {
    return { valid: false, reason: "signature_key_unpinned" };
  }
  const subtle = getSubtleCrypto(options.subtle);
  if (!subtle) {
    return { valid: false, reason: "signature_verifier_unavailable" };
  }
  let publicKey;
  try {
    publicKey = await subtle.importKey(
      "spki",
      fromBase64Url(pinnedKey),
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["verify"]
    );
  } catch {
    return { valid: false, reason: "signature_verifier_unavailable" };
  }
  let verified;
  const verifiedPayload = catalogEnvelopeSignaturePayload(envelope);
  try {
    verified = await subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      publicKey,
      signatureBytes,
      new globalThis.TextEncoder().encode(verifiedPayload)
    );
  } catch {
    return { valid: false, reason: "signature_verifier_unavailable" };
  }
  if (!verified) return { valid: false, reason: "signature_verification_failed" };
  if (catalogEnvelopeSignaturePayload(envelope) !== verifiedPayload) {
    return { valid: false, reason: "signature_payload_changed_during_verification" };
  }
  VERIFIED_CATALOG_ENVELOPES.set(envelope, verifiedPayload);
  return {
    valid: true,
    algorithm: signature.algorithm,
    keyId: signature.keyId,
  };
}
