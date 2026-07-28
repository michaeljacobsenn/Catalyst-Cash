#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  exactKeys,
  isCanonicalIso,
  isHash,
  sha256Bytes,
  sha256Canonical,
} from "./catalog-maintenance-adapter-contracts.mjs";

export const CATALOG_RECORD_WATCH_MANIFEST_FILE = "watch-manifest.json";
export const CATALOG_RECORD_WATCH_MANIFEST_SCHEMA_VERSION = 1;

const MANIFEST_TYPE = "catalog-record-watch-manifest";
const MANIFEST_KEYS = Object.freeze([
  "schemaVersion",
  "type",
  "manifestId",
  "generatedAt",
  "recordContractHash",
  "artifacts",
  "artifactSetHash",
  "manifestCanonicalHash",
]);
const ARTIFACT_KEYS = Object.freeze(["name", "kind", "bytesHash", "byteLength"]);
const REQUIRED_JSON_ARTIFACTS = Object.freeze({
  "host-attestations.json": "HOST_ATTESTATIONS",
  "judge-acknowledgements.json": "JUDGE_ACKNOWLEDGEMENTS",
  "receipt-bindings.json": "RECORD_BINDINGS",
});
const ARTIFACT_KINDS = new Set([
  ...Object.values(REQUIRED_JSON_ARTIFACTS),
  "SOURCE_CAPTURE",
  "SOURCE_EXTRACT",
]);
const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{2,127}$/;
const CAPTURE_NAME_PATTERN = /^captures\/([a-f0-9]{64})\.bin$/;
const EXTRACT_NAME_PATTERN = /^extracts\/([a-f0-9]{64})\.txt$/;
const MAX_ARTIFACT_BYTES = 64 * 1024 * 1024;
const MAX_MANIFEST_BYTES = 8 * 1024 * 1024;
const MAX_PACKAGE_BYTES = 512 * 1024 * 1024;
const MAX_ARTIFACTS = 20_000;

function serializeJson(value) {
  return JSON.stringify(value, null, 2) + "\n";
}

function fail(message) {
  throw new Error("catalog record watch manifest: " + message);
}

function compareCodePoints(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

function safeArtifactName(value) {
  if (typeof value !== "string" || value.length < 1 || value.length > 256
    || value.startsWith("/") || value.includes("\\") || value.includes("\u0000")) {
    fail("artifact name is unsafe");
  }
  const segments = value.split("/");
  if (segments.some((segment) =>
    !segment || segment === "." || segment === ".."
    || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(segment))) {
    fail("artifact name is unsafe");
  }
  return value;
}

function expectedKind(name) {
  if (Object.hasOwn(REQUIRED_JSON_ARTIFACTS, name)) return REQUIRED_JSON_ARTIFACTS[name];
  if (CAPTURE_NAME_PATTERN.test(name)) return "SOURCE_CAPTURE";
  if (EXTRACT_NAME_PATTERN.test(name)) return "SOURCE_EXTRACT";
  fail("artifact name is outside the exact package contract: " + name);
}

function normalizedArtifact(artifact) {
  if (!artifact || typeof artifact !== "object") fail("artifact input must be an object");
  const name = safeArtifactName(artifact.name);
  const kind = expectedKind(name);
  if (artifact.kind !== kind || !ARTIFACT_KINDS.has(artifact.kind)) {
    fail("artifact kind does not match its exact path: " + name);
  }
  const bytes = Buffer.isBuffer(artifact.bytes)
    ? Buffer.from(artifact.bytes)
    : artifact.bytes instanceof Uint8Array
      ? Buffer.from(artifact.bytes)
      : fail("artifact bytes are required: " + name);
  if (bytes.length < 1 || bytes.length > MAX_ARTIFACT_BYTES) {
    fail("artifact byte length is out of bounds: " + name);
  }
  const contentHash = sha256Bytes(bytes);
  const contentAddress = CAPTURE_NAME_PATTERN.exec(name)?.[1]
    || EXTRACT_NAME_PATTERN.exec(name)?.[1]
    || null;
  if (contentAddress && contentAddress !== contentHash) {
    fail("content-addressed artifact filename does not match its bytes: " + name);
  }
  if (Object.hasOwn(REQUIRED_JSON_ARTIFACTS, name)) {
    let parsed;
    try {
      parsed = JSON.parse(bytes.toString("utf8"));
    } catch {
      fail("required JSON artifact is invalid: " + name);
    }
    if (!Array.isArray(parsed) || serializeJson(parsed) !== bytes.toString("utf8")) {
      fail("required JSON artifact must be a canonical pretty-printed array: " + name);
    }
  }
  return { name, kind, bytes };
}

function normalizeArtifacts(artifacts) {
  if (!Array.isArray(artifacts) || artifacts.length < 3 || artifacts.length > MAX_ARTIFACTS) {
    fail("artifact set is outside the exact bounds");
  }
  const normalized = artifacts.map(normalizedArtifact)
    .sort((left, right) => compareCodePoints(left.name, right.name));
  if (new Set(normalized.map((artifact) => artifact.name)).size !== normalized.length) {
    fail("artifact names must be unique");
  }
  for (const name of Object.keys(REQUIRED_JSON_ARTIFACTS)) {
    if (!normalized.some((artifact) => artifact.name === name)) {
      fail("required artifact is missing: " + name);
    }
  }
  const totalBytes = normalized.reduce((sum, artifact) => sum + artifact.bytes.length, 0);
  if (totalBytes > MAX_PACKAGE_BYTES) fail("package byte length exceeds the limit");
  return normalized;
}

function artifactMetadata(artifacts) {
  return artifacts.map((artifact) => ({
    name: artifact.name,
    kind: artifact.kind,
    bytesHash: sha256Bytes(artifact.bytes),
    byteLength: artifact.bytes.length,
  }));
}

function validateManifestShape(manifest) {
  if (!exactKeys(manifest, MANIFEST_KEYS)) fail("manifest shape is invalid");
  if (manifest.schemaVersion !== CATALOG_RECORD_WATCH_MANIFEST_SCHEMA_VERSION
    || manifest.type !== MANIFEST_TYPE) {
    fail("manifest header is invalid");
  }
  if (!ID_PATTERN.test(manifest.manifestId || "")) fail("manifestId is invalid");
  if (!isCanonicalIso(manifest.generatedAt)) fail("generatedAt is invalid");
  if (!isHash(manifest.recordContractHash)) fail("recordContractHash is invalid");
  if (!Array.isArray(manifest.artifacts)
    || manifest.artifacts.length < 3
    || manifest.artifacts.length > MAX_ARTIFACTS) {
    fail("manifest artifact list is invalid");
  }
  const names = new Set();
  let totalBytes = 0;
  for (const artifact of manifest.artifacts) {
    if (!exactKeys(artifact, ARTIFACT_KEYS)) fail("manifest artifact shape is invalid");
    safeArtifactName(artifact.name);
    if (artifact.kind !== expectedKind(artifact.name)) {
      fail("manifest artifact kind does not match its path");
    }
    if (names.has(artifact.name)) fail("manifest artifact names must be unique");
    names.add(artifact.name);
    if (!isHash(artifact.bytesHash)
      || !Number.isSafeInteger(artifact.byteLength)
      || artifact.byteLength < 1
      || artifact.byteLength > MAX_ARTIFACT_BYTES) {
      fail("manifest artifact hash or byte length is invalid");
    }
    totalBytes += artifact.byteLength;
  }
  const sorted = [...manifest.artifacts]
    .sort((left, right) => compareCodePoints(left.name, right.name));
  if (JSON.stringify(sorted) !== JSON.stringify(manifest.artifacts)) {
    fail("manifest artifacts must be sorted");
  }
  if (totalBytes > MAX_PACKAGE_BYTES) fail("manifest package byte length exceeds the limit");
  for (const name of Object.keys(REQUIRED_JSON_ARTIFACTS)) {
    if (!names.has(name)) fail("manifest required artifact is missing: " + name);
  }
  if (manifest.artifactSetHash !== sha256Canonical(manifest.artifacts)) {
    fail("artifactSetHash is invalid");
  }
  const { manifestCanonicalHash, ...base } = manifest;
  if (!isHash(manifestCanonicalHash)
    || manifestCanonicalHash !== sha256Canonical(base)) {
    fail("manifestCanonicalHash is invalid");
  }
}

export function buildCatalogRecordWatchPackage({
  manifestId,
  generatedAt,
  recordContractHash,
  artifacts,
}) {
  if (!ID_PATTERN.test(manifestId || "")) fail("manifestId is invalid");
  if (!isCanonicalIso(generatedAt)) fail("generatedAt is invalid");
  if (!isHash(recordContractHash)) fail("recordContractHash is invalid");
  const normalized = normalizeArtifacts(artifacts);
  const metadata = artifactMetadata(normalized);
  const base = {
    schemaVersion: CATALOG_RECORD_WATCH_MANIFEST_SCHEMA_VERSION,
    type: MANIFEST_TYPE,
    manifestId,
    generatedAt,
    recordContractHash,
    artifacts: metadata,
    artifactSetHash: sha256Canonical(metadata),
  };
  const manifest = {
    ...base,
    manifestCanonicalHash: sha256Canonical(base),
  };
  return {
    manifest,
    artifacts: normalized.map((artifact) => ({
      name: artifact.name,
      kind: artifact.kind,
      bytes: Buffer.from(artifact.bytes),
    })),
  };
}

export function validateCatalogRecordWatchPackage({
  manifest,
  artifacts,
  expectedRecordContractHash,
} = {}) {
  validateManifestShape(manifest);
  if (expectedRecordContractHash !== undefined
    && manifest.recordContractHash !== expectedRecordContractHash) {
    fail("record contract hash does not match the current catalog");
  }
  const normalized = normalizeArtifacts(artifacts);
  const metadata = artifactMetadata(normalized);
  if (JSON.stringify(metadata) !== JSON.stringify(manifest.artifacts)) {
    fail("artifact bytes do not match the manifest");
  }
  return {
    manifest: structuredClone(manifest),
    artifacts: normalized.map((artifact) => ({
      name: artifact.name,
      kind: artifact.kind,
      bytes: Buffer.from(artifact.bytes),
    })),
  };
}

function assertRealDirectory(directory) {
  const resolved = path.resolve(directory);
  let stat;
  try {
    stat = fs.lstatSync(resolved);
  } catch {
    fail("package directory does not exist");
  }
  if (!stat.isDirectory() || stat.isSymbolicLink()) {
    fail("package root must be a real directory");
  }
  return resolved;
}

function readPackageFiles(directory) {
  const root = assertRealDirectory(directory);
  const files = [];
  const visit = (current, depth) => {
    if (depth > 3) fail("package nesting is too deep");
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const target = path.join(current, entry.name);
      const stat = fs.lstatSync(target);
      if (stat.isSymbolicLink()) fail("symlinks are prohibited");
      if (stat.isDirectory()) {
        visit(target, depth + 1);
        continue;
      }
      if (!stat.isFile()) fail("package entries must be regular files");
      const relative = path.relative(root, target).split(path.sep).join("/");
      safeArtifactName(relative);
      files.push(relative);
    }
  };
  visit(root, 0);
  return { root, files: files.sort(compareCodePoints) };
}

export function readCatalogRecordWatchPackage({
  directory,
  expectedRecordContractHash,
} = {}) {
  const { root, files } = readPackageFiles(directory);
  if (!files.includes(CATALOG_RECORD_WATCH_MANIFEST_FILE)) {
    fail("watch-manifest.json is missing");
  }
  let manifest;
  const manifestPath = path.join(root, CATALOG_RECORD_WATCH_MANIFEST_FILE);
  const manifestStat = fs.lstatSync(manifestPath);
  if (!manifestStat.isFile() || manifestStat.isSymbolicLink()
    || manifestStat.size < 1 || manifestStat.size > MAX_MANIFEST_BYTES) {
    fail("watch-manifest.json is not an exact bounded regular file");
  }
  const manifestBytes = fs.readFileSync(manifestPath);
  try {
    manifest = JSON.parse(manifestBytes.toString("utf8"));
  } catch {
    fail("watch-manifest.json is invalid JSON");
  }
  if (serializeJson(manifest) !== manifestBytes.toString("utf8")) {
    fail("watch-manifest.json is not canonical pretty-printed JSON");
  }
  validateManifestShape(manifest);
  const expectedFiles = [
    CATALOG_RECORD_WATCH_MANIFEST_FILE,
    ...manifest.artifacts.map((artifact) => artifact.name),
  ].sort(compareCodePoints);
  if (JSON.stringify(files) !== JSON.stringify(expectedFiles)) {
    fail("package file closure differs from the manifest");
  }
  const artifacts = manifest.artifacts.map((metadata) => {
    const target = path.join(root, ...metadata.name.split("/"));
    const relative = path.relative(root, target);
    if (!relative || relative.startsWith(".." + path.sep) || path.isAbsolute(relative)) {
      fail("artifact path escapes the package root");
    }
    const stat = fs.lstatSync(target);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size !== metadata.byteLength) {
      fail("artifact is not the exact bounded regular file: " + metadata.name);
    }
    return {
      name: metadata.name,
      kind: metadata.kind,
      bytes: fs.readFileSync(target),
    };
  });
  return validateCatalogRecordWatchPackage({
    manifest,
    artifacts,
    expectedRecordContractHash,
  });
}

export function writeCatalogRecordWatchPackage({ directory, manifest, artifacts }) {
  const validated = validateCatalogRecordWatchPackage({ manifest, artifacts });
  const resolved = path.resolve(directory);
  if (fs.existsSync(resolved)) {
    const stat = fs.lstatSync(resolved);
    if (!stat.isDirectory() || stat.isSymbolicLink() || fs.readdirSync(resolved).length > 0) {
      fail("output directory must be absent or an empty real directory");
    }
  } else {
    fs.mkdirSync(resolved, { recursive: true });
  }
  for (const artifact of validated.artifacts) {
    const target = path.join(resolved, ...artifact.name.split("/"));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, artifact.bytes, { flag: "wx" });
  }
  fs.writeFileSync(
    path.join(resolved, CATALOG_RECORD_WATCH_MANIFEST_FILE),
    serializeJson(validated.manifest),
    { flag: "wx" },
  );
  return resolved;
}

function parseArgs(argv) {
  const result = {};
  const allowed = new Set(["directory", "record-contract-hash"]);
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (!token.startsWith("--")) fail("unexpected argument: " + token);
    const key = token.slice(2);
    if (!allowed.has(key) || Object.hasOwn(result, key)) fail("unexpected argument: " + token);
    result[key] = argv[++index];
  }
  return result;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2));
  if (!args.directory) fail("--directory is required");
  const result = readCatalogRecordWatchPackage({
    directory: args.directory,
    expectedRecordContractHash: args["record-contract-hash"],
  });
  process.stdout.write(serializeJson({
    ok: true,
    manifestId: result.manifest.manifestId,
    recordContractHash: result.manifest.recordContractHash,
    artifactCount: result.manifest.artifacts.length,
    artifactSetHash: result.manifest.artifactSetHash,
    manifestCanonicalHash: result.manifest.manifestCanonicalHash,
  }));
}
