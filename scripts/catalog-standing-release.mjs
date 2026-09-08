import fs from "node:fs";
import path from "node:path";
import { exactKeys, isHash, sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
import { resolveStandingMandate, requireStandingBaseline } from "./catalog-standing-policy.mjs";

export const STANDING_RELEASE_CONFIG = "shared/catalog-standing-policy-release.json";
const AUTHORITIES = new WeakMap();
const CONFIG_KEYS = ["schemaVersion", "status", "pinnedKeys", "currentAuthorityHash",
  "mandatePath", "adoptionPath"];
function fail(code) { throw new TypeError("standing release: " + code); }
function readLocal(root, relativePath) {
  if (typeof relativePath !== "string" || path.isAbsolute(relativePath)
    || relativePath.split(/[\\/]/u).some((part) => !part || part === "." || part === "..")) fail("PATH");
  const file = path.join(root, relativePath);
  const real = fs.realpathSync(file);
  if (real !== file || !fs.statSync(file).isFile()) fail("PATH");
  return JSON.parse(fs.readFileSync(file, "utf8"));
}
function configuration(root) {
  const value = readLocal(root, STANDING_RELEASE_CONFIG);
  if (!exactKeys(value, CONFIG_KEYS) || value.schemaVersion !== 1
    || value.status !== "ADOPTED" || !isHash(value.currentAuthorityHash)
    || !value.pinnedKeys || Object.keys(value.pinnedKeys).length === 0) fail("CONFIGURATION_MISSING");
  return value;
}

/**
 * This fixed release-input path is inside shared, already covered by release
 * artifact binding. Installed acquisition workers must receive it read-only.
 * Neither candidates nor proof documents select this path, roots, keys or hash.
 * The supplied root is the verifier's trusted checkout/package root.
 */
export async function loadProtectedStandingAuthority({ root, now }) {
  const resolvedRoot = fs.realpathSync(root);
  const config = configuration(resolvedRoot);
  const configHash = sha256Canonical(config);
  const authority = await resolveStandingMandate({
    candidate: readLocal(resolvedRoot, config.mandatePath),
    authority: readLocal(resolvedRoot, config.adoptionPath),
    pinnedKeys: config.pinnedKeys,
    expectedAuthorityHash: config.currentAuthorityHash, now,
  });
  if (sha256Canonical(configuration(resolvedRoot)) !== configHash) fail("CONFIGURATION_CHANGED");
  const capability = Object.freeze({ mandateHash: authority.mandateHash,
    authorityHash: authority.authorityHash, adoptedAt: authority.adoptedAt,
    validUntil: authority.validUntil, version: authority.version, revision: authority.revision });
  AUTHORITIES.set(capability, { authority, root: resolvedRoot, configHash });
  return capability;
}

export function requireProtectedStandingBaseline({ capability, root, now, ...baseline }) {
  const verified = AUTHORITIES.get(capability);
  if (!verified || fs.realpathSync(root) !== verified.root) fail("UNTRUSTED_AUTHORITY");
  const current = configuration(verified.root);
  if (sha256Canonical(current) !== verified.configHash) fail("CONFIGURATION_CHANGED");
  requireStandingBaseline({ ...baseline, capability: verified.authority,
    expectedAuthorityHash: current.currentAuthorityHash, now });
  return { mandateHash: capability.mandateHash, authorityHash: capability.authorityHash,
    ownerAdoptedAt: capability.adoptedAt };
}

export function standingArtifactHash(target) {
  return target.surfaceId === "ISSUER_CARD_PICKER"
    ? target.fileBindings.find((file) => file.relativePath === "catalog/sections/issuer-card-picker.json")?.bytesHash
    : target.sourceFileSetHash;
}
