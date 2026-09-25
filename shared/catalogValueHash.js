import { canonicalCatalogJson } from "./catalogEnvelopeSignature.js";

// Synchronous SHA-256 keeps existing consumer validators synchronous.
// No credentials or authority are created by this value hash.
const INITIAL = [0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
const ROUND = [
  0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
  0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
  0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
  0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
  0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
  0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
  0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
  0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2,
];
const rotate = (word, bits) => (word >>> bits) | (word << (32 - bits));
export function hashCatalogBytesSync(value) {
  const bytes = value instanceof Uint8Array ? value : new Uint8Array(value);
  const padded = new Uint8Array(Math.ceil((bytes.length + 9) / 64) * 64);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  const bitLength = bytes.length * 8;
  view.setUint32(padded.length - 8, Math.floor(bitLength / 0x100000000));
  view.setUint32(padded.length - 4, bitLength >>> 0);
  const state = [...INITIAL];
  const words = new Uint32Array(64);
  for (let offset = 0; offset < padded.length; offset += 64) {
    for (let i = 0; i < 16; i++) words[i] = view.getUint32(offset + i * 4);
    for (let i = 16; i < 64; i++) {
      const left = words[i - 15], right = words[i - 2];
      const s0 = rotate(left, 7) ^ rotate(left, 18) ^ (left >>> 3);
      const s1 = rotate(right, 17) ^ rotate(right, 19) ^ (right >>> 10);
      words[i] = (words[i - 16] + s0 + words[i - 7] + s1) >>> 0;
    }
    let [a,b,c,d,e,f,g,h] = state;
    for (let i = 0; i < 64; i++) {
      const choice = (e & f) ^ (~e & g);
      const majority = (a & b) ^ (a & c) ^ (b & c);
      const sum0 = rotate(a, 2) ^ rotate(a, 13) ^ rotate(a, 22);
      const sum1 = rotate(e, 6) ^ rotate(e, 11) ^ rotate(e, 25);
      const first = (h + sum1 + choice + ROUND[i] + words[i]) >>> 0;
      const second = (sum0 + majority) >>> 0;
      [a,b,c,d,e,f,g,h] = [(first + second) >>> 0,a,b,c,(d + first) >>> 0,e,f,g];
    }
    [a,b,c,d,e,f,g,h].forEach((word, i) => { state[i] = (state[i] + word) >>> 0; });
  }
  return state.map((word) => word.toString(16).padStart(8, "0")).join("");
}

export function hashCatalogValueSync(value) {
  return hashCatalogBytesSync(new TextEncoder().encode(canonicalCatalogJson(value)));
}

// The derived provenance names the evaluator identity that replayed the native capture;
// it must be the receipt's own identity.
const NATIVE_DERIVED_PROVENANCE_TYPES = Object.freeze({
  "rewards-semantic-evidence-v5": "native-to-v5-derived-provenance",
  "rewards-semantic-evidence-v6": "native-to-v6-derived-provenance",
});

export function nativeDerivedProvenanceType(algorithmVersion) {
  return Object.hasOwn(NATIVE_DERIVED_PROVENANCE_TYPES, algorithmVersion) ? NATIVE_DERIVED_PROVENANCE_TYPES[algorithmVersion] : null;
}

export function validateNativeRewardsProofAssociation(receipt, row) {
  const provenance = row.recordEvidenceProvenance;
  if (provenance == null) return receipt.nativeRecordProofBridge == null && row.recordEvidenceBinding == null;
  try {
    const bridge = receipt.nativeRecordProofBridge;
    const { bundleCanonicalHash, ...base } = bridge;
    const expectedType = nativeDerivedProvenanceType(receipt.algorithmVersion);
    if (bridge.schemaVersion !== 4 || !expectedType || provenance.type !== expectedType
      || provenance.nativeBridgeHash !== bundleCanonicalHash
      || bundleCanonicalHash !== hashCatalogValueSync(base)
      || provenance.semanticContentHash !== row.contentHash
      || provenance.semanticCaptureHash !== row.evidenceCaptureHash
      || provenance.runtimeBindingHash !== hashCatalogValueSync(row.recordEvidenceBinding)) return false;
    const artifact = bridge.artifacts.find((entry) => entry.name === "receipt-bindings.json");
    const bytes = Uint8Array.from(atob(artifact.bytesBase64), (char) => char.charCodeAt(0));
    const bindings = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    const native = bindings.find((binding) => binding.recordId === row.recordEvidenceBinding.recordId
      && binding.surfaceId === "REWARDS_CATALOG");
    return Boolean(native
      && provenance.nativeBindingHash === hashCatalogValueSync(native)
      && provenance.nativeProofTargetHash === native.proofTargetHash
      && native.recordValueHash === row.recordEvidenceBinding.recordValueHash
      && native.observedAt === row.observedAt
      && hashCatalogValueSync(provenance.nativeSource) === hashCatalogValueSync(native.sources[0]));
  } catch {
    return false;
  }
}
