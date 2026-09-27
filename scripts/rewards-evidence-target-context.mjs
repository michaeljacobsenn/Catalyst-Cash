// The catalog a reconciled generation was written against (S3g, H1).
//
// A generation records the sha256 and the git blob id of the exact catalog bytes its targets were
// derived from. A validator resolves those bytes (the current catalog, the git object store, or a
// map a caller supplies) and accepts them only if they hash to the recorded sha256: the context is
// content-addressed, so no source can substitute other bytes. History is then judged against the
// targets that catalog yields, while qualification stays against today's catalog.

import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

// A deliberate import cycle, as in the accounted-acquisition module: the targets are derived by the
// audit's own builder, never by a function a caller supplies. Nothing here runs at module evaluation.
import { buildRewardsEvidenceTargets, stableHash } from "./catalog-rewards-evidence-audit.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const HEX64 = /^[a-f0-9]{64}$/u;
const HEX40 = /^[a-f0-9]{40}$/u;
const CONTEXT_KEYS = "catalogGitBlob,catalogSha256,schemaVersion";
// Content-addressed, so a cache keyed by the verified sha256 can never serve other bytes.
const targetsBySha256 = new Map();

const sha256 = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");

function deepFreeze(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const nested of Object.values(value)) deepFreeze(nested);
  }
  return value;
}

/** The git blob id of these bytes (what `git hash-object` prints). */
export function gitBlobId(bytes) {
  return crypto.createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
}

/** The context a generation records for the catalog bytes it was written against. */
export function targetContextFor(catalogBytes) {
  const bytes = Buffer.isBuffer(catalogBytes) ? catalogBytes : Buffer.from(catalogBytes);
  return { schemaVersion: 1, catalogSha256: sha256(bytes), catalogGitBlob: gitBlobId(bytes) };
}

export function isTargetContextShape(context) {
  return Boolean(context) && typeof context === "object" && !Array.isArray(context)
    && Object.keys(context).sort().join(",") === CONTEXT_KEYS && context.schemaVersion === 1
    && HEX64.test(context.catalogSha256 || "") && HEX40.test(context.catalogGitBlob || "");
}

// Git objects are immutable: a blob read once need not be read again in this process.
const gitBlobs = new Map();
function fromGit(blob) {
  if (gitBlobs.has(blob)) return gitBlobs.get(blob);
  try {
    const bytes = execFileSync("git", ["cat-file", "blob", blob], { cwd: ROOT, maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] });
    gitBlobs.set(blob, bytes);
    return bytes;
  } catch {
    return null;
  }
}

/**
 * The exact catalog bytes a context names, or null. Sources are tried in order (the current bytes,
 * a caller's map, the git object store); whatever a source returns is accepted only if it hashes to
 * the recorded sha256 and blob id.
 */
export function resolveTargetContextBytes(context, { currentCatalogBytes = null, catalogBytesBySha256 = null } = {}) {
  if (!isTargetContextShape(context)) return null;
  const candidates = [
    () => currentCatalogBytes,
    () => (catalogBytesBySha256 instanceof Map ? catalogBytesBySha256.get(context.catalogSha256) : null),
    () => fromGit(context.catalogGitBlob),
  ];
  for (const candidate of candidates) {
    const value = candidate();
    if (!value) continue;
    const bytes = Buffer.isBuffer(value) ? value : Buffer.from(value);
    if (sha256(bytes) === context.catalogSha256 && gitBlobId(bytes) === context.catalogGitBlob) return bytes;
  }
  return null;
}

/**
 * The targets a generation was written against, and the hashes that bind the context to the rest of
 * the generation. Returns { catalog, targets, rewardsCatalogHash, sourceRegistryHash } or null when
 * the context cannot be resolved (callers fail closed).
 */
export function historicalTargetContext(context, { algorithmVersion, currentCatalogBytes = null, catalogBytesBySha256 = null } = {}) {
  // Availability is established on every call (the current bytes, the caller's map, git); only the
  // derivation of targets from bytes already verified under this sha256 is reused.
  const bytes = resolveTargetContextBytes(context, { currentCatalogBytes, catalogBytesBySha256 });
  if (!bytes) return null;
  let derived = targetsBySha256.get(context.catalogSha256);
  if (!derived) {
    let catalog;
    try { catalog = JSON.parse(bytes.toString("utf8")); } catch { return null; }
    if (!catalog || typeof catalog !== "object" || !catalog.REWARDS_CATALOG) return null;
    const targets = buildRewardsEvidenceTargets(catalog);
    // Frozen throughout: a caller can never change what a later resolution of these bytes returns.
    derived = deepFreeze({
      catalog,
      targets,
      rewardsCatalogHash: stableHash(catalog.REWARDS_CATALOG),
      sourceRegistryHash: stableHash(targets.map((target) => ({ cardName: target.cardName, sourcePolicyHash: target.sourcePolicyHash }))),
    });
    targetsBySha256.set(context.catalogSha256, derived);
  }
  return { catalog: derived.catalog, rewardsCatalogHash: derived.rewardsCatalogHash, sourceRegistryHash: derived.sourceRegistryHash,
    targets: derived.targets.map((target) => ({ ...target, algorithmVersion })) };
}

/** True when these bytes are the committed HEAD catalog (production writes must be resolvable later). */
export function isCommittedHeadCatalog(catalogBytes, relativePath = "public/data/catalog.json") {
  try {
    const committed = execFileSync("git", ["show", "HEAD:" + relativePath], { cwd: ROOT, maxBuffer: 64 * 1024 * 1024,
      stdio: ["ignore", "pipe", "ignore"] });
    return sha256(committed) === sha256(Buffer.isBuffer(catalogBytes) ? catalogBytes : Buffer.from(catalogBytes));
  } catch {
    return false;
  }
}
