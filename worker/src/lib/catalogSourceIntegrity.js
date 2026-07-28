import { canonicalCatalogJson } from "../../../shared/catalogEnvelopeSignature.js";

function bytesToHex(bytes) {
  return [...bytes]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

export async function catalogSourceCanonicalHash(catalog) {
  if (!catalog || typeof catalog !== "object" || Array.isArray(catalog)) {
    throw new Error("catalog_source_not_object");
  }
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(canonicalCatalogJson(catalog)),
  );
  return bytesToHex(new Uint8Array(digest));
}

export async function assertGovernedCatalogSource(catalog, env) {
  if (Object.hasOwn(catalog, "signature") || Object.hasOwn(catalog, "publicKey")) {
    throw new Error("catalog_source_transport_metadata_forbidden");
  }
  const expectedHash = String(env?.CATALOG_PUBLIC_SOURCE_CANONICAL_HASH || "")
    .trim()
    .toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(expectedHash)) {
    throw new Error("catalog_source_hash_missing_or_invalid");
  }
  const actualHash = await catalogSourceCanonicalHash(catalog);
  if (actualHash !== expectedHash) throw new Error("catalog_source_hash_mismatch");
  return actualHash;
}
