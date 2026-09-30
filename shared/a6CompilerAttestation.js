// Domain-separated, WebCrypto-compatible compiler delivery attestation.
const HASH = /^[a-f0-9]{64}$/;
const TOKEN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/;
const CONTEXT = "CATALYST_A6_COMPILER_DELIVERY_V1";
const KEYS = Object.freeze(["appSnapshotCommit", "authorityEpoch", "authorityId", "baselineHash", "compiledAt", "compilerKeyId", "destination", "eligibleRecordCount", "envelopeHash", "evidenceHash", "expiresAt", "nativeReleaseId", "occurrence", "outcomesHash", "predecessorHash", "recordDenominator", "runtimeRootHash", "selectedDebtRecordCount", "selectedRecordCount", "sequence", "signature", "type", "unavailableRecordCount"]);

function plain(value) { return Boolean(value) && typeof value === "object" && !Array.isArray(value) && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null); }
function exact(value, keys) { return plain(value) && JSON.stringify(Object.keys(value).sort()) === JSON.stringify([...keys].sort()); }
function canonical(value) {
  if (value === null || typeof value === "string" || typeof value === "boolean" || typeof value === "number") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (!plain(value)) throw new TypeError("a6_compiler_attestation_non_json");
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;
}
function bytes(value) { return new TextEncoder().encode(value); }
function base64url(bytesValue) { let value = ""; for (const byte of new Uint8Array(bytesValue)) value += String.fromCharCode(byte); return globalThis.btoa(value).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, ""); }
function fromBase64url(value) { if (typeof value !== "string" || !/^[A-Za-z0-9_-]+$/.test(value)) throw new TypeError("a6_compiler_attestation_signature_invalid"); const padded = value.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - value.length % 4) % 4); const binary = globalThis.atob(padded); return Uint8Array.from(binary, (character) => character.charCodeAt(0)); }
function subtle(value) { const implementation = value || globalThis.crypto?.subtle; if (!implementation) throw new TypeError("a6_compiler_attestation_crypto_unavailable"); return implementation; }
function iso(value) { return typeof value === "string" && new Date(value).toISOString() === value ? Date.parse(value) : null; }
function token(value) { return typeof value === "string" && TOKEN.test(value); }
function hash(value) { return typeof value === "string" && HASH.test(value); }
function unsigned(attestation) { const { signature: _signature, ...value } = attestation; return value; }

export function compilerAttestationPayload(attestation) { return CONTEXT + "\0" + canonical(unsigned(attestation)); }
// The selected count is an approved scope's size: the sizes of shared/a6PilotScopes.js's scopes, stated here so the app
// bundle that validates attestations does not carry the scope table (a6CompilerAttestation.test holds them equal). The
// delivery route binds the outcomes' identities to the issued authority's scope before anything is signed.
export function isApprovedA6ScopeSize(count) { return count === 2 || count === 10; }

export function validateCompilerAttestation(attestation, { now = new Date(), binding = null } = {}) {
  if (!exact(attestation, KEYS) || attestation.type !== "a6-compiler-delivery-attestation-v1" || !token(attestation.compilerKeyId)
    || !token(attestation.authorityId) || !token(attestation.destination) || !/^daily:\d{4}-\d\d-\d\d$/.test(attestation.occurrence)
    || !Number.isSafeInteger(attestation.authorityEpoch) || attestation.authorityEpoch < 1
    || !Number.isSafeInteger(attestation.sequence) || attestation.sequence < 1
    || !Number.isSafeInteger(attestation.recordDenominator) || attestation.recordDenominator !== 339
    || !Number.isSafeInteger(attestation.selectedRecordCount) || !isApprovedA6ScopeSize(attestation.selectedRecordCount)
    || !Number.isSafeInteger(attestation.eligibleRecordCount) || attestation.eligibleRecordCount < 0 || attestation.eligibleRecordCount > attestation.selectedRecordCount
    || !Number.isSafeInteger(attestation.selectedDebtRecordCount) || attestation.selectedDebtRecordCount !== attestation.selectedRecordCount - attestation.eligibleRecordCount
    || !Number.isSafeInteger(attestation.unavailableRecordCount) || attestation.unavailableRecordCount !== attestation.recordDenominator - attestation.eligibleRecordCount
    || !hash(attestation.baselineHash) || !hash(attestation.envelopeHash) || !hash(attestation.evidenceHash) || !hash(attestation.outcomesHash) || !hash(attestation.runtimeRootHash)
    || (attestation.predecessorHash !== null && !hash(attestation.predecessorHash))
    || !token(attestation.nativeReleaseId) || !/^[a-f0-9]{40}$/.test(attestation.appSnapshotCommit)
    || iso(attestation.compiledAt) === null || iso(attestation.expiresAt) === null || iso(attestation.expiresAt) <= iso(attestation.compiledAt)
    || typeof attestation.signature !== "string") throw new TypeError("a6_compiler_attestation_invalid");
  const nowMs = now instanceof Date ? now.getTime() : Date.parse(now);
  if (!Number.isFinite(nowMs) || nowMs >= iso(attestation.expiresAt)) throw new TypeError("a6_compiler_attestation_expired");
  if (binding && (!plain(binding) || Object.entries(binding).some(([key, value]) => attestation[key] !== value))) throw new TypeError("a6_compiler_attestation_binding_mismatch");
  return Object.freeze(structuredClone(attestation));
}

export async function signCompilerAttestation(unsignedAttestation, { privateKeyPkcs8Base64Url, subtle: implementation } = {}) {
  const attestation = { ...unsignedAttestation, signature: "pending" };
  validateCompilerAttestation(attestation, { now: new Date(iso(unsignedAttestation.compiledAt)) });
  const signer = subtle(implementation);
  const key = await signer.importKey("pkcs8", fromBase64url(privateKeyPkcs8Base64Url), { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const signature = await signer.sign({ name: "ECDSA", hash: "SHA-256" }, key, bytes(compilerAttestationPayload(attestation)));
  return Object.freeze({ ...unsigned(attestation), signature: base64url(signature) });
}

export async function verifyCompilerAttestation(attestation, { publicKeySpkiBase64Url, now, binding, subtle: implementation } = {}) {
  const validated = validateCompilerAttestation(attestation, { now, binding });
  const verifier = subtle(implementation);
  const key = await verifier.importKey("spki", fromBase64url(publicKeySpkiBase64Url), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  const valid = await verifier.verify({ name: "ECDSA", hash: "SHA-256" }, key, fromBase64url(validated.signature), bytes(compilerAttestationPayload(validated)));
  if (!valid) throw new TypeError("a6_compiler_attestation_signature_invalid");
  return validated;
}

export async function compilerAttestationHash(attestation, { subtle: implementation } = {}) {
  const digest = await subtle(implementation).digest("SHA-256", bytes(canonical(attestation)));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
