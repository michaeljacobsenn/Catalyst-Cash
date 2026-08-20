#!/usr/bin/env node

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  canonicalJson,
  sha256Bytes,
  sha256Canonical,
} from "./catalog-maintenance-adapter-contracts.mjs";
import {
  PUBLISHED_RECEIPT_CROSS_HISTORY_ATTESTATION,
  PUBLISHED_RECEIPT_CROSS_HISTORY_DISPOSITION,
} from "./catalog-published-receipt-cross-history-attestation.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MANIFEST_PATH = "catalog/evidence/published-factual-claims.json";
const PACKAGE_PATH = "package.json";
const PAGES_PROOF_PATH = "catalog/evidence/published-pages-delivery-proof.json";
const APP_STORE_PROOF_PATH =
  "catalog/evidence/app-store-connect-storefront-proof.json";
const EXPECTED_CONTENT_HASH =
  "84b51660e6711457aec7c8291d1b2acc8ab47645f463c4cea1960d1a9544e1df";
const EXPECTED_ATTESTATION_CANONICAL_HASH =
  "c0f89f65a5636e6a3e563f3ba89043b7b656238bc0425718c89a5f81680176da";
const EXPECTED_MANIFEST_HASH =
  "a548bcc858a2235df9729e688d272b292c98648e25a34475abdb69a2bb3c1609";
const INPUT_LIMIT = 4 * 1024 * 1024;
const GIT_TEXT_LIMIT = 1024;
const GIT_TIMEOUT_MS = 5_000;
const GIT_EXECUTABLE = "/usr/bin/git";
const GIT_ENV = Object.freeze({
  PATH: "/usr/bin:/bin",
  LC_ALL: "C",
  GIT_NO_REPLACE_OBJECTS: "1",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_COUNT: "0",
  GIT_OPTIONAL_LOCKS: "0",
});
const HASH_PATTERN = /^[a-f0-9]{64}$/;
const COMMIT_PATTERN = /^[a-f0-9]{40}$/;
const TREE_PATTERN = /^[a-f0-9]{40}$/;
const SAFE_PATH_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;

const ATTESTATION_KEYS = Object.freeze([
  "schemaVersion", "type", "origin", "intake",
]);
const ORIGIN_KEYS = Object.freeze([
  "receiptToolingCommit",
  "deploymentSourceCommit",
  "deploymentSourceTree",
  "projectionModuleSha256",
  "projectionCanonicalHash",
  "contentProjectionCanonicalHash",
]);
const INTAKE_KEYS = Object.freeze([
  "targetCommit",
  "targetTree",
  "contentProjectionCanonicalHash",
  "consumerActivation",
]);
const MANIFEST_KEYS = Object.freeze([
  "schemaVersion",
  "policy",
  "signalIds",
  "scannerExemptions",
  "pageInventory",
  "claimShards",
  "appStoreClaims",
  "exemptions",
  "blockers",
  "coverageUnits",
]);
const SHARD_REF_KEYS = Object.freeze(["canonicalPath", "path", "sha256"]);
const PAGE_KEYS = Object.freeze(["canonicalPath", "mirrorPaths", "sha256"]);
const SHARD_KEYS = Object.freeze([
  "schemaVersion", "canonicalPath", "productClaims", "competitorClaims",
]);
const APP_STORE_CLAIM_KEYS = Object.freeze([
  "claimId",
  "surfaceId",
  "canonicalTruthSurfaceId",
  "deliveryTarget",
  "sourcePath",
  "canonicalLocator",
  "canonicalExtractor",
  "comparisonTransformId",
  "claimType",
  "claimValue",
  "canonicalValueHash",
  "storefrontProofPath",
  "primarySourceRefs",
  "verifiedAt",
  "effectiveFrom",
  "expiresAt",
  "status",
]);
const EXPECTED_PAGES_PROOF = Object.freeze({
  schemaVersion: 1,
  deliveryTarget: "pages",
  baseUrl: "https://catalystcash.app",
  status: "missing-production-receipt",
  capturedAt: null,
  expiresAt: null,
  pages: Object.freeze([]),
});
const EXPECTED_APP_STORE_PROOF = Object.freeze({
  schemaVersion: 1,
  storefront: "USA",
  status: "missing-authenticated-receipt",
  capturedAt: null,
  expiresAt: null,
  claims: Object.freeze([]),
});

function fail(message) {
  throw new Error("published receipt cross-history check: " + message);
}

function exactKeys(value, expected, field) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    fail(field + " must be an object");
  }
  const actual = Object.keys(value).sort();
  const wanted = [...expected].sort();
  if (actual.length !== wanted.length
    || actual.some((key, index) => key !== wanted[index])) {
    fail(field + " has unexpected or missing keys");
  }
}

function assertLockedValue(actual, expected, field) {
  if (actual !== expected) fail(field + " does not match the locked attestation");
}

export function validatePublishedReceiptCrossHistoryAttestation(candidate) {
  exactKeys(candidate, ATTESTATION_KEYS, "attestation");
  exactKeys(candidate.origin, ORIGIN_KEYS, "attestation.origin");
  exactKeys(candidate.intake, INTAKE_KEYS, "attestation.intake");
  if (candidate.schemaVersion !== 1) fail("attestation.schemaVersion must be 1");
  if (candidate.type !== "catalog-published-receipt-cross-history-attestation") {
    fail("attestation.type is invalid");
  }
  for (const [field, pattern] of [
    ["origin.receiptToolingCommit", COMMIT_PATTERN],
    ["origin.deploymentSourceCommit", COMMIT_PATTERN],
    ["origin.deploymentSourceTree", TREE_PATTERN],
    ["origin.projectionModuleSha256", HASH_PATTERN],
    ["origin.projectionCanonicalHash", HASH_PATTERN],
    ["origin.contentProjectionCanonicalHash", HASH_PATTERN],
    ["intake.targetCommit", COMMIT_PATTERN],
    ["intake.targetTree", TREE_PATTERN],
    ["intake.contentProjectionCanonicalHash", HASH_PATTERN],
  ]) {
    const value = field.startsWith("origin.")
      ? candidate.origin[field.slice("origin.".length)]
      : candidate.intake[field.slice("intake.".length)];
    if (typeof value !== "string" || !pattern.test(value)) {
      fail("attestation." + field + " has invalid syntax");
    }
  }
  if (candidate.intake.consumerActivation !== "none") {
    fail("attestation.intake.consumerActivation must remain none");
  }
  if (sha256Canonical(candidate) !== EXPECTED_ATTESTATION_CANONICAL_HASH) {
    fail("attestation canonical hash does not match the locked provenance");
  }
  for (const key of ORIGIN_KEYS) {
    assertLockedValue(
      candidate.origin[key],
      PUBLISHED_RECEIPT_CROSS_HISTORY_ATTESTATION.origin[key],
      "attestation.origin." + key,
    );
  }
  for (const key of INTAKE_KEYS) {
    assertLockedValue(
      candidate.intake[key],
      PUBLISHED_RECEIPT_CROSS_HISTORY_ATTESTATION.intake[key],
      "attestation.intake." + key,
    );
  }
  return true;
}

function safeRepoPath(relativePath) {
  if (typeof relativePath !== "string"
    || relativePath.length === 0
    || relativePath.length > 512
    || path.isAbsolute(relativePath)
    || relativePath.includes("\\")
    || !SAFE_PATH_PATTERN.test(relativePath)) {
    fail("projection input path is unsafe");
  }
  const segments = relativePath.split("/");
  if (segments.some((segment) => segment === "" || segment === "." || segment === "..")) {
    fail("projection input path is unsafe");
  }
  return relativePath;
}

function canonicalRoot(root) {
  const resolved = path.resolve(root);
  let real;
  let stat;
  try {
    real = fs.realpathSync(resolved);
    stat = fs.lstatSync(resolved);
  } catch {
    fail("root must be an existing canonical directory");
  }
  if (real !== resolved || stat.isSymbolicLink() || !stat.isDirectory()) {
    fail("root must be a canonical non-symlink directory");
  }
  return real;
}

function readLiveBytes(root, relativePath) {
  const safe = safeRepoPath(relativePath);
  let current = root;
  try {
    for (const segment of safe.split("/")) {
      current = path.join(current, segment);
      const entry = fs.lstatSync(current);
      if (entry.isSymbolicLink()) {
        fail("projection input path contains a symlink");
      }
    }
    const expected = path.join(root, ...safe.split("/"));
    const real = fs.realpathSync(current);
    if (real !== expected || !real.startsWith(root + path.sep)) {
      fail("projection input escaped the canonical root");
    }
    const descriptor = fs.openSync(
      real,
      fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0),
    );
    try {
      const before = fs.fstatSync(descriptor);
      if (!before.isFile() || before.size < 1 || before.size > INPUT_LIMIT) {
        fail("projection input must be a bounded regular file");
      }
      const bytes = fs.readFileSync(descriptor);
      const after = fs.fstatSync(descriptor);
      if (before.dev !== after.dev
        || before.ino !== after.ino
        || before.size !== after.size
        || before.mtimeMs !== after.mtimeMs
        || bytes.length !== before.size) {
        fail("projection input changed during read");
      }
      return bytes;
    } finally {
      fs.closeSync(descriptor);
    }
  } catch (error) {
    if (error instanceof Error
      && error.message.startsWith("published receipt cross-history check:")) {
      throw error;
    }
    fail("projection input is unavailable: " + safe);
  }
}

function gitOutput(root, operands, encoding, maxBuffer) {
  try {
    return execFileSync(GIT_EXECUTABLE, operands, {
      cwd: root,
      encoding,
      env: GIT_ENV,
      maxBuffer,
      timeout: GIT_TIMEOUT_MS,
      stdio: ["ignore", "pipe", "ignore"],
      windowsHide: true,
    });
  } catch {
    fail("pinned Git object or path is unavailable");
  }
}

function verifyFixedTarget(root) {
  const commit = PUBLISHED_RECEIPT_CROSS_HISTORY_ATTESTATION.intake.targetCommit;
  const expectedTree =
    PUBLISHED_RECEIPT_CROSS_HISTORY_ATTESTATION.intake.targetTree;
  const resolved = gitOutput(
    root,
    ["rev-parse", "--verify", commit + "^{commit}"],
    "utf8",
    GIT_TEXT_LIMIT,
  ).trim();
  if (resolved !== commit) fail("pinned target commit resolved unexpectedly");
  const tree = gitOutput(
    root,
    ["rev-parse", commit + "^{tree}"],
    "utf8",
    GIT_TEXT_LIMIT,
  ).trim();
  if (tree !== expectedTree) fail("pinned target tree does not match");
}

function readFrozenBytes(root, relativePath) {
  const safe = safeRepoPath(relativePath);
  const commit = PUBLISHED_RECEIPT_CROSS_HISTORY_ATTESTATION.intake.targetCommit;
  return gitOutput(
    root,
    ["cat-file", "blob", commit + ":" + safe],
    "buffer",
    INPUT_LIMIT,
  );
}

function parseJson(bytes, field) {
  try {
    const value = JSON.parse(bytes.toString("utf8"));
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      fail(field + " must contain a JSON object");
    }
    return value;
  } catch (error) {
    if (error instanceof Error
      && error.message.startsWith("published receipt cross-history check:")) {
      throw error;
    }
    fail(field + " is not valid JSON");
  }
}

function assertSortedUnique(values, field) {
  const sorted = [...values].sort((left, right) =>
    left < right ? -1 : left > right ? 1 : 0);
  if (new Set(values).size !== values.length
    || values.some((value, index) => value !== sorted[index])) {
    fail(field + " must be sorted and unique");
  }
}

function validateManifest(manifest, manifestBytes) {
  exactKeys(manifest, MANIFEST_KEYS, "manifest");
  if (manifest.schemaVersion !== 1) fail("manifest schemaVersion must be 1");
  if (sha256Bytes(manifestBytes) !== EXPECTED_MANIFEST_HASH) {
    fail("manifest bytes do not match the frozen projection");
  }
  if (!Array.isArray(manifest.claimShards) || manifest.claimShards.length !== 18) {
    fail("manifest must contain exactly 18 claim shards");
  }
  if (!Array.isArray(manifest.pageInventory) || manifest.pageInventory.length !== 18) {
    fail("manifest must contain exactly 18 pages");
  }
  if (!Array.isArray(manifest.appStoreClaims)
    || manifest.appStoreClaims.length !== 5) {
    fail("manifest must contain exactly 5 App Store claims");
  }
  manifest.claimShards.forEach((ref, index) => {
    exactKeys(ref, SHARD_REF_KEYS, "manifest.claimShards[" + index + "]");
    safeRepoPath(ref.canonicalPath);
    safeRepoPath(ref.path);
    if (!ref.path.startsWith("catalog/evidence/published-claim-shards/")
      || !ref.path.endsWith(".json")
      || !HASH_PATTERN.test(ref.sha256)) {
      fail("manifest claim shard reference is invalid");
    }
  });
  manifest.pageInventory.forEach((page, index) => {
    exactKeys(page, PAGE_KEYS, "manifest.pageInventory[" + index + "]");
    safeRepoPath(page.canonicalPath);
    if (!page.canonicalPath.startsWith("site/")
      || !page.canonicalPath.endsWith(".html")
      || !Array.isArray(page.mirrorPaths)
      || !HASH_PATTERN.test(page.sha256)) {
      fail("manifest page reference is invalid");
    }
    page.mirrorPaths.forEach((mirror) => safeRepoPath(mirror));
  });
  manifest.appStoreClaims.forEach((claim, index) => {
    exactKeys(
      claim,
      APP_STORE_CLAIM_KEYS,
      "manifest.appStoreClaims[" + index + "]",
    );
    if (typeof claim.claimId !== "string"
      || typeof claim.claimValue !== "string"
      || typeof claim.claimType !== "string") {
      fail("manifest App Store claim is invalid");
    }
  });
  assertSortedUnique(
    manifest.claimShards.map((ref) => ref.canonicalPath),
    "manifest claim shard paths",
  );
  assertSortedUnique(
    manifest.pageInventory.map((page) => page.canonicalPath),
    "manifest page paths",
  );
  assertSortedUnique(
    manifest.appStoreClaims.map((claim) => claim.claimId),
    "manifest App Store claim IDs",
  );
  const shardPages = manifest.claimShards.map((ref) => ref.canonicalPath);
  const pages = manifest.pageInventory.map((page) => page.canonicalPath);
  if (canonicalJson(shardPages) !== canonicalJson(pages)) {
    fail("manifest page and shard inventories must align");
  }
}

function buildContentProjection(readBytes) {
  const manifestBytes = readBytes(MANIFEST_PATH);
  const manifest = parseJson(manifestBytes, "manifest");
  validateManifest(manifest, manifestBytes);

  const pageClaimIds = [];
  for (const ref of manifest.claimShards) {
    const shardBytes = readBytes(ref.path);
    if (sha256Bytes(shardBytes) !== ref.sha256) {
      fail("claim shard bytes do not match manifest");
    }
    const shard = parseJson(shardBytes, "claim shard");
    exactKeys(shard, SHARD_KEYS, "claim shard");
    if (shard.schemaVersion !== 1
      || shard.canonicalPath !== ref.canonicalPath
      || !Array.isArray(shard.productClaims)
      || !Array.isArray(shard.competitorClaims)) {
      fail("claim shard schema is invalid");
    }
    for (const row of [...shard.productClaims, ...shard.competitorClaims]) {
      if (!row || typeof row !== "object" || Array.isArray(row)
        || typeof row.claimId !== "string" || row.claimId.length === 0) {
        fail("claim shard claim ID is invalid");
      }
      pageClaimIds.push(row.claimId);
    }
  }
  pageClaimIds.sort((left, right) => left < right ? -1 : left > right ? 1 : 0);
  if (pageClaimIds.length !== 1065
    || new Set(pageClaimIds).size !== pageClaimIds.length) {
    fail("page claim roster must contain exactly 1065 unique IDs");
  }

  const packageDocument = parseJson(readBytes(PACKAGE_PATH), "package");
  if (String(packageDocument.version) !== "2.1.7"
    || String(packageDocument.catalyst?.build) !== "83") {
    fail("package version/build does not match 2.1.7/83");
  }

  const projection = {
    manifestBytesHash: sha256Bytes(manifestBytes),
    claimShardsHash: sha256Canonical(manifest.claimShards),
    pageClaimRosterHash: sha256Canonical(pageClaimIds),
    emptyPageRosterHash: sha256Canonical([]),
    appVersion: String(packageDocument.version),
    appBuild: String(packageDocument.catalyst.build),
    pages: manifest.pageInventory.map((page) => {
      const bytes = readBytes(page.canonicalPath);
      if (sha256Bytes(bytes) !== page.sha256) {
        fail("page bytes do not match manifest");
      }
      return {
        canonicalPath: page.canonicalPath,
        repoByteLength: bytes.length,
        repoSha256: sha256Bytes(bytes),
      };
    }),
    appStoreClaims: manifest.appStoreClaims.map((row) => ({
      claimId: row.claimId,
      claimValue: row.claimValue,
      claimType: row.claimType,
      valueHash: sha256Bytes(row.claimValue),
    })),
  };

  return {
    projection,
    summary: {
      pageCount: projection.pages.length,
      claimShardCount: manifest.claimShards.length,
      appStoreClaimCount: projection.appStoreClaims.length,
      pageClaimCount: pageClaimIds.length,
      appVersion: projection.appVersion,
      appBuild: projection.appBuild,
    },
  };
}

function validateProjectionSummary(summary) {
  if (summary.pageCount !== 18
    || summary.claimShardCount !== 18
    || summary.appStoreClaimCount !== 5
    || summary.pageClaimCount !== 1065
    || summary.appVersion !== "2.1.7"
    || summary.appBuild !== "83") {
    fail("content projection summary does not match the frozen intake");
  }
}

function validateProofPlaceholder(readBytes, relativePath, expected, field) {
  const value = parseJson(readBytes(relativePath), field);
  exactKeys(value, Object.keys(expected), field);
  if (canonicalJson(value) !== canonicalJson(expected)) {
    fail(field + " must remain the exact missing/null placeholder");
  }
  return value;
}

export function checkPublishedReceiptCrossHistory(
  root = ROOT,
  attestation = PUBLISHED_RECEIPT_CROSS_HISTORY_ATTESTATION,
) {
  validatePublishedReceiptCrossHistoryAttestation(attestation);
  const canonical = canonicalRoot(root);
  verifyFixedTarget(canonical);

  const current = buildContentProjection(
    (relativePath) => readLiveBytes(canonical, relativePath),
  );
  const frozen = buildContentProjection(
    (relativePath) => readFrozenBytes(canonical, relativePath),
  );
  validateProjectionSummary(current.summary);
  validateProjectionSummary(frozen.summary);

  const currentHash = sha256Canonical(current.projection);
  const frozenHash = sha256Canonical(frozen.projection);
  if (currentHash !== EXPECTED_CONTENT_HASH
    || frozenHash !== EXPECTED_CONTENT_HASH
    || currentHash !== attestation.intake.contentProjectionCanonicalHash
    || frozenHash !== attestation.intake.contentProjectionCanonicalHash
    || currentHash !== attestation.origin.contentProjectionCanonicalHash
    || canonicalJson(current.projection) !== canonicalJson(frozen.projection)) {
    fail("current, frozen, and attested content projections do not match");
  }

  const currentPagesProof = validateProofPlaceholder(
    (relativePath) => readLiveBytes(canonical, relativePath),
    PAGES_PROOF_PATH,
    EXPECTED_PAGES_PROOF,
    "Pages proof placeholder",
  );
  const frozenPagesProof = validateProofPlaceholder(
    (relativePath) => readFrozenBytes(canonical, relativePath),
    PAGES_PROOF_PATH,
    EXPECTED_PAGES_PROOF,
    "frozen Pages proof placeholder",
  );
  const currentAppStoreProof = validateProofPlaceholder(
    (relativePath) => readLiveBytes(canonical, relativePath),
    APP_STORE_PROOF_PATH,
    EXPECTED_APP_STORE_PROOF,
    "App Store proof placeholder",
  );
  const frozenAppStoreProof = validateProofPlaceholder(
    (relativePath) => readFrozenBytes(canonical, relativePath),
    APP_STORE_PROOF_PATH,
    EXPECTED_APP_STORE_PROOF,
    "frozen App Store proof placeholder",
  );
  if (canonicalJson(currentPagesProof) !== canonicalJson(frozenPagesProof)
    || canonicalJson(currentAppStoreProof) !== canonicalJson(frozenAppStoreProof)) {
    fail("current and frozen proof placeholders do not match");
  }

  return Object.freeze({
    schemaVersion: 1,
    type: "catalog-published-receipt-cross-history-check-result",
    targetCommit: attestation.intake.targetCommit,
    targetTree: attestation.intake.targetTree,
    originDeploymentSourceCommit: attestation.origin.deploymentSourceCommit,
    attestationCanonicalHash: EXPECTED_ATTESTATION_CANONICAL_HASH,
    contentProjectionCanonicalHash: currentHash,
    pageCount: current.summary.pageCount,
    claimShardCount: current.summary.claimShardCount,
    appStoreClaimCount: current.summary.appStoreClaimCount,
    pageClaimCount: current.summary.pageClaimCount,
    appVersion: current.summary.appVersion,
    appBuild: current.summary.appBuild,
    consumerActivation: attestation.intake.consumerActivation,
    disposition: PUBLISHED_RECEIPT_CROSS_HISTORY_DISPOSITION,
  });
}

function runCli() {
  if (process.argv.length !== 2) {
    fail("command accepts no arguments or path/ref overrides");
  }
  const result = checkPublishedReceiptCrossHistory();
  console.log(
    "Published receipt cross-history attestation check passed:",
    JSON.stringify(result),
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runCli();
}
