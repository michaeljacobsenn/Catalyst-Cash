import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import zlib from "node:zlib";

// v5 is historical. Its records are interpreted only by the pinned v5 closure
// (scripts/rewards-semantic-evidence-v6-historical-worker.mjs), never by this
// evaluator, and are never relabelled.
export const REWARDS_EVIDENCE_V5_ALGORITHM_VERSION = "rewards-semantic-evidence-v5";
// v6 is the in-tree evaluator: v5 plus the semantic changes that shipped in
// e4a953d1 without a version change, plus the restricted-denomination family.
// Its semantics are frozen by a conformance digest
// (scripts/rewards-evidence-evaluator-identity.mjs); a semantic change needs a
// new identity. The bundled receipt stays a valid v5 receipt until a v6 receipt
// is legitimately eligible.
export const REWARDS_EVIDENCE_V6_ALGORITHM_VERSION = "rewards-semantic-evidence-v6";
export const REWARDS_EVIDENCE_ALGORITHM_VERSION = REWARDS_EVIDENCE_V6_ALGORITHM_VERSION;
export const REWARDS_EVIDENCE_CAPTURE_VERSION = "rewards-normalized-capture-v3";
export const MAX_NORMALIZED_CAPTURE_BYTES = 2 * 1024 * 1024;
export const MAX_PDF_TEXT_BYTES = 2 * 1024 * 1024;

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, nested]) => [key, canonicalize(nested)]),
    );
  }
  return value;
}

function sha256(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function assertNormalizedCaptureShape(capture) {
  if (!capture || typeof capture !== "object" || typeof capture.text !== "string" || !Array.isArray(capture.blocks)) {
    throw new Error("CAPTURE_INVALID: normalized capture must contain text and blocks");
  }
  for (const block of capture.blocks) {
    if (!block || typeof block !== "object" || typeof block.text !== "string" || !Array.isArray(block.headings)) {
      throw new Error("CAPTURE_INVALID: every normalized block must contain text and headings");
    }
    if (block.headings.some((heading) => typeof heading !== "string")) {
      throw new Error("CAPTURE_INVALID: normalized block headings must be strings");
    }
  }
}

export function encodeNormalizedEvidenceCapture(capture) {
  assertNormalizedCaptureShape(capture);
  const json = JSON.stringify(canonicalize(capture));
  const bytes = Buffer.from(json, "utf8");
  if (bytes.length > MAX_NORMALIZED_CAPTURE_BYTES) {
    throw new Error(`CAPTURE_TOO_LARGE: normalized capture exceeds ${MAX_NORMALIZED_CAPTURE_BYTES} bytes`);
  }
  const compressed = zlib.gzipSync(bytes, { level: 9 });
  return {
    format: "normalized-json-gzip-base64-v1",
    captureVersion: REWARDS_EVIDENCE_CAPTURE_VERSION,
    uncompressedBytes: bytes.length,
    captureHash: sha256(bytes),
    payload: compressed.toString("base64"),
  };
}

export function decodeNormalizedEvidenceCapture(encoded) {
  if (!encoded || encoded.format !== "normalized-json-gzip-base64-v1") {
    throw new Error("CAPTURE_INVALID: unsupported capture format");
  }
  const captureVersion = encoded.captureVersion
    || (encoded.algorithmVersion === "rewards-semantic-evidence-v3"
      ? REWARDS_EVIDENCE_CAPTURE_VERSION
      : null);
  if (captureVersion !== REWARDS_EVIDENCE_CAPTURE_VERSION) {
    throw new Error("CAPTURE_INVALID: normalized capture version drift");
  }
  if (!Number.isInteger(encoded.uncompressedBytes)
    || encoded.uncompressedBytes < 2
    || encoded.uncompressedBytes > MAX_NORMALIZED_CAPTURE_BYTES) {
    throw new Error("CAPTURE_INVALID: invalid uncompressed capture size");
  }
  if (!/^[a-f0-9]{64}$/.test(String(encoded.captureHash || ""))) {
    throw new Error("CAPTURE_INVALID: invalid capture hash");
  }
  if (typeof encoded.payload !== "string"
    || encoded.payload.length === 0
    || encoded.payload.length > MAX_NORMALIZED_CAPTURE_BYTES * 2
    || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded.payload)) {
    throw new Error("CAPTURE_INVALID: invalid compressed payload");
  }
  let bytes;
  try {
    bytes = zlib.gunzipSync(Buffer.from(encoded.payload, "base64"), {
      maxOutputLength: MAX_NORMALIZED_CAPTURE_BYTES,
    });
  } catch {
    throw new Error("CAPTURE_INVALID: compressed capture cannot be decoded");
  }
  if (bytes.length !== encoded.uncompressedBytes || sha256(bytes) !== encoded.captureHash) {
    throw new Error("CAPTURE_INVALID: capture size or hash mismatch");
  }
  let capture;
  try {
    capture = JSON.parse(bytes.toString("utf8"));
  } catch {
    throw new Error("CAPTURE_INVALID: normalized capture is not JSON");
  }
  assertNormalizedCaptureShape(capture);
  return capture;
}

export function decodeEvidenceBody(body, encoding, maxOutputBytes) {
  const input = Buffer.isBuffer(body) ? body : Buffer.from(body || "");
  const normalized = String(encoding || "identity").trim().toLowerCase();
  const limit = Math.max(1, Number(maxOutputBytes) || MAX_NORMALIZED_CAPTURE_BYTES);
  if (normalized === "identity" || normalized === "") return input;
  try {
    if (normalized === "gzip" || normalized === "x-gzip") {
      return zlib.gunzipSync(input, { maxOutputLength: limit });
    }
    if (normalized === "deflate") {
      return zlib.inflateSync(input, { maxOutputLength: limit });
    }
    if (normalized === "br") {
      return zlib.brotliDecompressSync(input, { maxOutputLength: limit });
    }
  } catch {
    throw new Error("UNSUPPORTED_ENCODING: compressed response cannot be decoded within the bound");
  }
  throw new Error("UNSUPPORTED_ENCODING: unsupported content encoding");
}

export function extractPdfTextBounded(body, options = {}) {
  const input = Buffer.isBuffer(body) ? body : Buffer.from(body || "");
  const command = options.command || "pdftotext";
  const timeoutMs = Math.min(20_000, Math.max(1_000, Number(options.timeoutMs) || 10_000));
  const runner = options.runner || spawnSync;
  const result = runner(command, ["-", "-"], {
    input,
    encoding: "utf8",
    maxBuffer: MAX_PDF_TEXT_BYTES,
    timeout: timeoutMs,
    windowsHide: true,
    shell: false,
  });
  if (result?.error) {
    const reason = result.error.code === "ENOENT" ? "PDF_EXTRACTOR_UNAVAILABLE" : "PDF_EXTRACTION_FAILED";
    return { status: reason, text: "", reason };
  }
  if (result?.signal === "SIGTERM" || result?.error?.code === "ETIMEDOUT") {
    return { status: "PDF_EXTRACTION_TIMEOUT", text: "", reason: "PDF_EXTRACTION_TIMEOUT" };
  }
  if (Number(result?.status) !== 0) {
    return { status: "PDF_EXTRACTION_FAILED", text: "", reason: "PDF_EXTRACTION_FAILED" };
  }
  const text = String(result?.stdout || "");
  if (Buffer.byteLength(text, "utf8") > MAX_PDF_TEXT_BYTES) {
    return { status: "PDF_EXTRACTION_TOO_LARGE", text: "", reason: "PDF_EXTRACTION_TOO_LARGE" };
  }
  return { status: "OK", text, reason: null };
}

function ipv4Number(address) {
  const parts = String(address).split(".");
  if (parts.length !== 4 || parts.some((part) => !/^\d{1,3}$/.test(part) || Number(part) > 255)) return null;
  return parts.reduce((value, part) => (value << 8n) | BigInt(Number(part)), 0n);
}

function ipv4FromNumber(value) {
  return [24n, 16n, 8n, 0n].map((shift) => Number((value >> shift) & 255n)).join(".");
}

function ipv6Number(address) {
  let source = String(address || "").toLowerCase().split("%")[0];
  if (!source) return null;
  const ipv4Tail = source.match(/(?:^|:)(\d+\.\d+\.\d+\.\d+)$/)?.[1];
  if (ipv4Tail) {
    const embedded = ipv4Number(ipv4Tail);
    if (embedded == null) return null;
    const high = ((embedded >> 16n) & 0xffffn).toString(16);
    const low = (embedded & 0xffffn).toString(16);
    source = source.slice(0, -ipv4Tail.length) + high + ":" + low;
  }
  if ((source.match(/::/g) || []).length > 1) return null;
  const [leftSource, rightSource = null] = source.split("::");
  const left = leftSource ? leftSource.split(":") : [];
  const right = rightSource ? rightSource.split(":") : [];
  if (left.some((part) => !/^[a-f0-9]{1,4}$/.test(part))
    || right.some((part) => !/^[a-f0-9]{1,4}$/.test(part))) return null;
  const omitted = rightSource == null ? 0 : 8 - left.length - right.length;
  if ((rightSource == null && left.length !== 8) || omitted < 1) return null;
  const groups = [...left, ...Array(omitted).fill("0"), ...right];
  if (groups.length !== 8) return null;
  return groups.reduce((value, group) => (value << 16n) | BigInt(`0x${group}`), 0n);
}

function inIpv6Prefix(value, prefix, bits) {
  const prefixValue = ipv6Number(prefix);
  if (value == null || prefixValue == null) return false;
  const shift = 128n - BigInt(bits);
  return (value >> shift) === (prefixValue >> shift);
}

export function isPublicNetworkAddress(address) {
  const kind = net.isIP(address);
  if (kind === 4) {
    const number = ipv4Number(address);
    if (number == null) return false;
    const [a, b, c] = String(address).split(".").map(Number);
    return !(
      a === 0
      || a === 10
      || a === 127
      || (a === 100 && b >= 64 && b <= 127)
      || (a === 169 && b === 254)
      || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 0 && c === 0)
      || (a === 192 && b === 0 && c === 2)
      || (a === 192 && b === 88 && c === 99)
      || (a === 192 && b === 168)
      || (a === 198 && (b === 18 || b === 19))
      || (a === 198 && b === 51 && c === 100)
      || (a === 203 && b === 0 && c === 113)
      || a >= 224
    );
  }
  if (kind !== 6) return false;
  const value = ipv6Number(address);
  if (value == null) return false;
  if (value === 0n || value === 1n) return false;
  const denied = [
    ["::ffff:0:0", 96],
    ["64:ff9b:1::", 48],
    ["100::", 64],
    ["2001::", 32],
    ["2001:2::", 48],
    ["2001:10::", 28],
    ["2001:20::", 28],
    ["2001:db8::", 32],
    ["2002::", 16],
    ["3fff::", 20],
    ["fc00::", 7],
    ["fe80::", 10],
    ["ff00::", 8],
  ];
  if (denied.some(([prefix, bits]) => inIpv6Prefix(value, prefix, bits))) {
    if (inIpv6Prefix(value, "::ffff:0:0", 96)) {
      return isPublicNetworkAddress(ipv4FromNumber(value & 0xffffffffn));
    }
    if (inIpv6Prefix(value, "2002::", 16)) {
      return isPublicNetworkAddress(ipv4FromNumber((value >> 80n) & 0xffffffffn));
    }
    return false;
  }
  if (inIpv6Prefix(value, "64:ff9b::", 96)) {
    return isPublicNetworkAddress(ipv4FromNumber(value & 0xffffffffn));
  }
  if (inIpv6Prefix(value, "::", 96)) {
    return isPublicNetworkAddress(ipv4FromNumber(value & 0xffffffffn));
  }
  return true;
}

function processExists(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code !== "ESRCH";
  }
}

export function acquireExclusiveEvidenceLock(lockPath, options = {}) {
  const target = path.resolve(lockPath);
  const parent = path.dirname(target);
  const stat = fs.lstatSync(parent);
  if (!stat.isDirectory() || stat.isSymbolicLink()) {
    throw new Error("LOCK_INVALID: lock directory must be a regular directory");
  }
  const staleAfterMs = Math.max(60_000, Number(options.staleAfterMs) || 30 * 60 * 1000);
  const now = options.now instanceof Date ? options.now : new Date(options.now || Date.now());
  const token = crypto.randomUUID();
  const claim = { pid: process.pid, acquiredAt: now.toISOString(), token };
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const descriptor = fs.openSync(target, "wx", 0o600);
      try {
        fs.writeFileSync(descriptor, JSON.stringify(claim) + "\n", "utf8");
        fs.fsyncSync(descriptor);
      } finally {
        fs.closeSync(descriptor);
      }
      return () => {
        if (!fs.existsSync(target)) return;
        const current = fs.lstatSync(target);
        if (!current.isFile() || current.isSymbolicLink()) {
          throw new Error("LOCK_INVALID: refusing to remove a non-regular lock");
        }
        const parsed = JSON.parse(fs.readFileSync(target, "utf8"));
        if (parsed.token !== token) throw new Error("LOCK_OWNERSHIP_LOST: lock token changed");
        fs.unlinkSync(target);
      };
    } catch (error) {
      if (error?.code !== "EEXIST" || attempt > 0) throw error;
      const current = fs.lstatSync(target);
      if (!current.isFile() || current.isSymbolicLink()) {
        throw new Error("LOCK_INVALID: existing lock must be a regular file", { cause: error });
      }
      let existing;
      try {
        existing = JSON.parse(fs.readFileSync(target, "utf8"));
      } catch (readError) {
        throw new Error("LOCK_INVALID: existing lock is unreadable", { cause: readError });
      }
      const acquiredAt = new Date(existing.acquiredAt).getTime();
      const stale = Number.isFinite(acquiredAt) && now.getTime() - acquiredAt > staleAfterMs;
      if (!stale && processExists(Number(existing.pid))) {
        throw new Error(
          `LOCK_HELD: rewards evidence audit already runs as pid ${existing.pid}`,
          { cause: error },
        );
      }
      fs.unlinkSync(target);
    }
  }
  throw new Error("LOCK_HELD: could not acquire rewards evidence lock");
}
