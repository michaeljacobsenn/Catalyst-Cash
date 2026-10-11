import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

import { sha256Bytes, sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";

export const PUBLISHED_INTAKE_GIT_ENV = Object.freeze({
  PATH: "/usr/bin:/bin", LC_ALL: "C", GIT_NO_REPLACE_OBJECTS: "1",
  GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_COUNT: "0", GIT_OPTIONAL_LOCKS: "0",
});
const LIMIT = 4 * 1024 * 1024;
const MANIFEST = "catalog/evidence/published-factual-claims.json";
const PROOFS = [
  ["catalog/evidence/published-pages-delivery-proof.json", {
    schemaVersion: 1, deliveryTarget: "pages", baseUrl: "https://catalystcash.app",
    status: "missing-production-receipt", capturedAt: null, expiresAt: null, pages: [],
  }],
  ["catalog/evidence/app-store-connect-storefront-proof.json", {
    schemaVersion: 1, storefront: "USA", status: "missing-authenticated-receipt",
    capturedAt: null, expiresAt: null, claims: [],
  }],
];
function refuse(message) { throw new Error("published current intake: " + message); }
export function safePublishedIntakePath(relative) {
  if (typeof relative !== "string" || relative.length > 512
    || !/^[A-Za-z0-9][A-Za-z0-9._/@-]*$/.test(relative)
    || relative.split("/").some(part => !part || part === "." || part === "..")) {
    refuse("unsafe path");
  }
  return relative;
}
export function canonicalPublishedIntakeRoot(root) {
  const full = path.resolve(root);
  if (fs.realpathSync(full) !== full || !fs.lstatSync(full).isDirectory()) refuse("noncanonical root");
  return full;
}
export function publishedIntakeGit(root, args, encoding = "utf8", maxBuffer = LIMIT) {
  const started = performance.now();
  try {
    return execFileSync("/usr/bin/git", args, {
      cwd: root, env: PUBLISHED_INTAKE_GIT_ENV, encoding, maxBuffer,
      timeout: 15000, stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (failure) {
    // Keep bounded diagnostics without echoing repository text, paths or credentials.
    const stderr = Buffer.from(failure.stderr ?? "").toString("utf8");
    const categories = [
      ["NO_SPACE", /no space left on device/i], ["READ_ONLY", /read-only file system/i],
      ["PERMISSION", /permission denied/i], ["LOCK", /unable to create.*lock|index.lock/i],
      ["MISSING_OBJECT", /bad object|invalid object|unknown revision|not a valid object|ambiguous argument/i],
      ["MISSING_REPOSITORY", /not a git repository/i],
    ].filter(([, pattern]) => pattern.test(stderr)).map(([category]) => category);
    const diagnostic = {
      operation: args.find(value => ["clone", "checkout", "sparse-checkout", "rev-parse",
        "cat-file", "ls-tree", "merge-base"].includes(value)) ?? "git",
      status: Number.isInteger(failure.status) ? failure.status : null,
      signal: ["SIGTERM", "SIGKILL", "SIGABRT", "SIGSEGV"].includes(failure.signal) ? failure.signal : null,
      code: ["ETIMEDOUT", "ENOBUFS", "ENOENT", "EACCES"].includes(failure.code) ? failure.code : null,
      elapsedMs: Math.round(performance.now() - started),
      stderrBytes: Buffer.byteLength(stderr),
      stderrCategories: categories.length ? categories : ["UNCLASSIFIED"],
    };
    const error = new Error("published current intake: Git object or ancestry unavailable "
      + JSON.stringify(diagnostic));
    error.gitFailure = Object.freeze(diagnostic);
    throw error;
  }
}
function samePhysical(first, second) {
  return ["dev", "ino", "size", "mode", "uid", "nlink", "mtimeNs", "ctimeNs"]
    .every(key => first[key] === second[key]);
}
export function createPublishedIntakeReader(root) {
  const canonical = canonicalPublishedIntakeRoot(root);
  const observations = new Map();
  const inventories = new Map();
  const read = relative => {
    safePublishedIntakePath(relative);
    let full = canonical;
    for (const part of relative.split("/")) {
      full = path.join(full, part);
      if (fs.lstatSync(full).isSymbolicLink()) refuse("symlink input");
    }
    if (fs.realpathSync(full) !== full) refuse("input escaped root");
    const fd = fs.openSync(full, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    try {
      const before = fs.fstatSync(fd, { bigint: true });
      if (!before.isFile() || before.nlink !== 1n || before.size > BigInt(LIMIT)
        || before.uid !== BigInt(process.getuid())) refuse("unowned or unbounded input");
      const bytes = fs.readFileSync(fd);
      const after = fs.fstatSync(fd, { bigint: true });
      if (!samePhysical(before, after)) refuse("input changed during read");
      const previous = observations.get(relative);
      if (previous && (!samePhysical(previous.stat, after)
        || previous.hash !== sha256Bytes(bytes))) refuse("input changed during projection");
      observations.set(relative, { stat: after, hash: sha256Bytes(bytes) });
      return bytes;
    } finally { fs.closeSync(fd); }
  };
  const listInventory = (relative, extension) => {
    safePublishedIntakePath(relative);
    const records = [], directories = [];
    let count = 0;
    const walk = (directory, depth) => {
      if (depth > 12 || ++count > 3000) refuse("unbounded inventory");
      safePublishedIntakePath(directory);
      const full = path.join(canonical, directory);
      const before = fs.lstatSync(full, { bigint: true });
      if (!before.isDirectory() || before.isSymbolicLink()
        || before.uid !== BigInt(process.getuid())
        || fs.realpathSync(full) !== full) refuse("unowned or symlink inventory directory");
      const names = fs.readdirSync(full).sort();
      for (const name of names) {
        const child = directory + "/" + name;
        safePublishedIntakePath(child);
        const stat = fs.lstatSync(path.join(canonical, child));
        if (stat.isDirectory() && !stat.isSymbolicLink()) walk(child, depth + 1);
        else {
          if (!stat.isFile() || stat.isSymbolicLink()) refuse("nonregular inventory input");
          if (++count > 3000) refuse("unbounded inventory");
          if (child.endsWith(extension)) records.push(child);
        }
      }
      const after = fs.lstatSync(full, { bigint: true });
      if (!samePhysical(before, after)) refuse("inventory changed during walk");
      directories.push([directory, String(after.dev), String(after.ino), String(after.mtimeNs), String(after.ctimeNs), names]);
    };
    walk(relative, 0);
    const value = JSON.stringify({ records: records.sort(), directories });
    const key = relative + ":" + extension;
    const previous = inventories.get(key);
    if (previous && previous.value !== value) refuse("inventory changed during projection");
    inventories.set(key, { relative, extension, value });
    return records;
  };
  return { read, listInventory, assertUnchanged: () => {
    for (const relative of observations.keys()) read(relative);
    for (const { relative, extension } of inventories.values()) listInventory(relative, extension);
  } };
}
export function createPublishedIntakeSnapshotReader(root, commit) {
  return {
    read: relative => publishedIntakeGit(root, ["cat-file", "blob", commit + ":" + safePublishedIntakePath(relative)], "buffer"),
    listInventory: (relative, extension) => {
      safePublishedIntakePath(relative);
      const output = publishedIntakeGit(root, ["ls-tree", "-r", "-z", "--full-tree", commit, "--", relative]);
      const records = [];
      for (const row of output.split("\0").filter(Boolean)) {
        const match = /^(100644|100755) blob [a-f0-9]{40}\t(.+)$/.exec(row);
        if (!match) refuse("nonregular snapshot inventory");
        safePublishedIntakePath(match[2]);
        if (match[2].endsWith(extension)) records.push(match[2]);
      }
      return records.sort();
    },
  };
}
function json(read, relative) {
  const value = JSON.parse(read(relative).toString("utf8"));
  if (!value || typeof value !== "object" || Array.isArray(value)) refuse("invalid JSON object");
  return value;
}
function exactKeys(value, expected) {
  if (JSON.stringify(Object.keys(value).sort()) !== JSON.stringify([...expected].sort())) refuse("unknown keys");
}
function sortedUnique(values) {
  if (values.some(value => typeof value !== "string") || new Set(values).size !== values.length
    || JSON.stringify(values) !== JSON.stringify([...values].sort())) refuse("roster not sorted and unique");
}
export function buildPublishedCurrentIntakeProjection(read, listInventory) {
  const manifestBytes = read(MANIFEST);
  const manifest = JSON.parse(manifestBytes.toString("utf8"));
  if (manifest.schemaVersion !== 1 || manifest.pageInventory.length !== 18
    || manifest.claimShards.length !== 18 || manifest.appStoreClaims.length !== 5) refuse("inventory changed");
  sortedUnique(manifest.pageInventory.map(row => row.canonicalPath));
  sortedUnique(manifest.claimShards.map(row => row.canonicalPath));
  sortedUnique(manifest.appStoreClaims.map(row => row.claimId));
  if (JSON.stringify(manifest.pageInventory.map(row => row.canonicalPath))
    !== JSON.stringify(manifest.claimShards.map(row => row.canonicalPath))) refuse("page/shard roster differs");
  const expectedHtml = manifest.pageInventory.flatMap(page => [page.canonicalPath, ...page.mirrorPaths]).sort();
  sortedUnique(expectedHtml);
  const expectedShards = manifest.claimShards.map(ref => ref.path).sort();
  sortedUnique(expectedShards);
  if (JSON.stringify(listInventory("site", ".html")) !== JSON.stringify(expectedHtml)
    || JSON.stringify(listInventory("catalog/evidence/published-claim-shards", ".json")) !== JSON.stringify(expectedShards)) {
    refuse("physical published inventory differs");
  }
  const inputs = new Map([[MANIFEST, sha256Bytes(manifestBytes)]]);
  const claimIds = [];
  const pages = manifest.pageInventory.map(page => {
    exactKeys(page, ["canonicalPath", "mirrorPaths", "sha256"]);
    const bytes = read(page.canonicalPath);
    if (sha256Bytes(bytes) !== page.sha256) refuse("page hash differs");
    inputs.set(page.canonicalPath, sha256Bytes(bytes));
    if (!Array.isArray(page.mirrorPaths)) refuse("mirror roster invalid");
    sortedUnique(page.mirrorPaths);
    for (const mirror of page.mirrorPaths) {
      const mirrorBytes = read(mirror);
      if (!bytes.equals(mirrorBytes)) refuse("mirror differs");
      inputs.set(mirror, sha256Bytes(mirrorBytes));
    }
    return { canonicalPath: page.canonicalPath, mirrorPaths: page.mirrorPaths,
      byteLength: bytes.length, sha256: sha256Bytes(bytes) };
  });
  for (const ref of manifest.claimShards) {
    exactKeys(ref, ["canonicalPath", "path", "sha256"]);
    if (!ref.path.startsWith("catalog/evidence/published-claim-shards/")
      || !ref.path.endsWith(".json")) refuse("invalid shard path");
    const bytes = read(ref.path);
    if (sha256Bytes(bytes) !== ref.sha256) refuse("shard hash differs");
    inputs.set(ref.path, sha256Bytes(bytes));
    const shard = JSON.parse(bytes.toString("utf8"));
    exactKeys(shard, ["schemaVersion", "canonicalPath", "productClaims", "competitorClaims"]);
    if (shard.schemaVersion !== 1 || shard.canonicalPath !== ref.canonicalPath
      || !Array.isArray(shard.productClaims) || !Array.isArray(shard.competitorClaims)) refuse("invalid shard");
    for (const row of [...shard.productClaims, ...shard.competitorClaims]) claimIds.push(row.claimId);
  }
  claimIds.sort();
  sortedUnique(claimIds);
  if (claimIds.length !== 1065) refuse("claim roster changed");
  const packageDocument = json(read, "package.json");
  const version = String(packageDocument.version), build = String(packageDocument.catalyst?.build);
  if (version !== "2.1.7" || build !== "83") refuse("version/build changed");
  for (const [relative, expected] of PROOFS) {
    const bytes = read(relative), proof = JSON.parse(bytes.toString("utf8"));
    if (sha256Canonical(proof) !== sha256Canonical(expected)) refuse("proof placeholder changed");
    inputs.set(relative, sha256Bytes(bytes));
  }
  return {
    schemaVersion: 1, type: "published-current-intake-physical-projection",
    packageProjectionFields: ["version", "catalyst.build"], appVersion: version, appBuild: build,
    inputs: [...inputs].sort(([left], [right]) => left.localeCompare(right))
      .map(([relativePath, sha256]) => ({ relativePath, sha256 })),
    pages, claimRosterHash: sha256Canonical(claimIds), pageClaimCount: claimIds.length,
    appStoreClaims: manifest.appStoreClaims, consumerActivation: "none",
    deliveryDisposition: "audit-only-not-deployment-proof",
  };
}
