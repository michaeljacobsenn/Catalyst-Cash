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
  buildCatalogControlReleaseBindingReceipt,
  readCatalogControlReleaseDirectory,
  serializeCatalogControlReleaseBindingReceipt,
  validateCatalogControlReleaseBindingReceipt,
} from "./catalog-control-release.mjs";
import {
  buildCatalogSurfaceCensus,
  summarizeCatalogSurfaceCensus,
} from "./catalog-surface-census.mjs";
import {
  EXPECTED_SURFACE_COUNT,
  REQUIRED_SOURCE_SURFACE_IDS,
} from "../worker/src/routes/catalogControlSchema.js";

const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_RECEIPT_PATH = "catalog/evidence/catalog-control-release-binding.json";
const LEGACY_BINDING_KEYS = Object.freeze([
  ["CATALOG_CONTROL", "SURFACE_CONTRACT_HASH"].join("_"),
  ["CATALOG_CONTROL", "COMPONENT_CENSUS_HASH"].join("_"),
]);
const BINDING_FIELDS = Object.freeze([
  ["CATALOG_CONTROL_APP_SNAPSHOT_COMMIT", (receipt) => receipt.appSnapshotCommit],
  ["CATALOG_CONTROL_RELEASE_ID", (receipt) => receipt.releaseId],
  ["CATALOG_CONTROL_RELEASE_VERIFIED_AT", (receipt) => receipt.verifiedAt],
  ["CATALOG_CONTROL_PROMOTION_MANIFEST_CANONICAL_HASH", (receipt) => receipt.promotionManifestCanonicalHash],
  ["CATALOG_CONTROL_PROMOTED_MANIFEST_BYTES_HASH", (receipt) => receipt.promotedManifestBytesHash],
  ["CATALOG_CONTROL_CONTRACT_CANONICAL_HASH", (receipt) => receipt.contractCanonicalHash],
  ["CATALOG_CONTROL_CONTRACT_BYTES_HASH", (receipt) => receipt.contractBytesHash],
  ["CATALOG_CONTROL_CENSUS_CANONICAL_HASH", (receipt) => receipt.censusCanonicalHash],
  ["CATALOG_CONTROL_CENSUS_BYTES_HASH", (receipt) => receipt.censusBytesHash],
  ["CATALOG_CONTROL_COMPACT_CENSUS_PROJECTION_CANONICAL_HASH", (receipt) => receipt.compactCensusProjectionCanonicalHash],
  ["CATALOG_CONTROL_COMPACT_CENSUS_PROJECTION_BYTES_HASH", (receipt) => receipt.compactCensusProjectionBytesHash],
  ["CATALOG_CONTROL_COMPACT_CENSUS_RECEIPT_CANONICAL_HASH", (receipt) => receipt.compactCensusReceiptCanonicalHash],
  ["CATALOG_CONTROL_COMPACT_CENSUS_RECEIPT_BYTES_HASH", (receipt) => receipt.compactCensusReceiptBytesHash],
  ["CATALOG_CONTROL_COVERAGE_EXPORT_CANONICAL_HASH", (receipt) => receipt.coverageExportCanonicalHash],
  ["CATALOG_CONTROL_COVERAGE_EXPORT_BYTES_HASH", (receipt) => receipt.coverageExportBytesHash],
  ["CATALOG_CONTROL_LEDGER_RESOLUTION_CANONICAL_HASH", (receipt) => receipt.ledgerResolutionCanonicalHash],
  ["CATALOG_CONTROL_LEDGER_RESOLUTION_BYTES_HASH", (receipt) => receipt.ledgerResolutionBytesHash],
  ["CATALOG_CONTROL_ADAPTER_RESOLUTION_CANONICAL_HASH", (receipt) => receipt.adapterResolutionCanonicalHash],
  ["CATALOG_CONTROL_ADAPTER_RESOLUTION_BYTES_HASH", (receipt) => receipt.adapterResolutionBytesHash],
  ["CATALOG_CONTROL_BUNDLE_MANIFEST_CANONICAL_HASH", (receipt) => receipt.bundleManifestCanonicalHash],
  ["CATALOG_CONTROL_BUNDLE_MANIFEST_BYTES_HASH", (receipt) => receipt.bundleManifestBytesHash],
  ["CATALOG_CONTROL_ARTIFACT_INDEX_CANONICAL_HASH", (receipt) => receipt.artifactIndexCanonicalHash],
  ["CATALOG_CONTROL_RELEASE_BINDING_RECEIPT_CANONICAL_HASH", (receipt) => receipt.receiptCanonicalHash],
  ["CATALOG_CONTROL_ARTIFACT_COUNT", (receipt) => String(receipt.artifactCount)],
  ["CATALOG_CONTROL_SURFACE_COUNT", (receipt) => String(receipt.surfaceCount)],
  ["CATALOG_CONTROL_COMPONENT_COUNT", (receipt) => String(receipt.componentCount)],
  ["CATALOG_CONTROL_ADAPTER_BLOCKED_COUNT", (receipt) => String(receipt.statusCounts.BLOCKED)],
  ["CATALOG_CONTROL_ADAPTER_FULL_PASS_COUNT", (receipt) => String(receipt.statusCounts.FULL_PASS)],
  ["CATALOG_CONTROL_ADAPTER_MIGRATION_REQUIRED_COUNT", (receipt) => String(receipt.statusCounts.MIGRATION_REQUIRED)],
  ["CATALOG_CONTROL_ADAPTER_REVIEW_READY_COUNT", (receipt) => String(receipt.statusCounts.REVIEW_READY)],
  ["CATALOG_CONTROL_ADAPTER_STATUS", (receipt) => receipt.status],
  ["CATALOG_CONTROL_ADAPTER_CURRENT", (receipt) => String(receipt.current)],
]);
const UNCONFIGURED_NUMERIC_BINDING_KEYS = new Set([
  "CATALOG_CONTROL_ARTIFACT_COUNT",
  "CATALOG_CONTROL_SURFACE_COUNT",
  "CATALOG_CONTROL_COMPONENT_COUNT",
  "CATALOG_CONTROL_ADAPTER_BLOCKED_COUNT",
  "CATALOG_CONTROL_ADAPTER_FULL_PASS_COUNT",
  "CATALOG_CONTROL_ADAPTER_MIGRATION_REQUIRED_COUNT",
  "CATALOG_CONTROL_ADAPTER_REVIEW_READY_COUNT",
]);

function isRegularNonSymlink(filePath) {
  const stat = fs.lstatSync(filePath);
  return stat.isFile() && !stat.isSymbolicLink();
}

function readTomlValues(source, key) {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return [...source.matchAll(new RegExp("^" + escaped + "\\s*=\\s*\"([^\"]*)\"[ \\t]*$", "gm"))]
    .map((match) => match[1]);
}

export function buildExpectedCatalogControlBindings(receipt) {
  return Object.fromEntries(BINDING_FIELDS.map(([key, read]) => [key, String(read(receipt))]));
}

export function buildUnconfiguredCatalogControlBindings() {
  return Object.fromEntries(BINDING_FIELDS.map(([key]) => [
    key,
    key === "CATALOG_CONTROL_ADAPTER_CURRENT"
      ? "false"
      : UNCONFIGURED_NUMERIC_BINDING_KEYS.has(key)
        ? "-1"
        : "UNSET",
  ]));
}

function compareWranglerValues(wranglerSource, expected) {
  const errors = [];
  for (const legacyKey of LEGACY_BINDING_KEYS) {
    if (readTomlValues(wranglerSource, legacyKey).length > 0) {
      errors.push(legacyKey + " is obsolete and must be removed");
    }
  }
  for (const [key, value] of Object.entries(expected)) {
    const configured = readTomlValues(wranglerSource, key);
    if (configured.length !== 1) {
      errors.push(key + " must appear exactly once; found " + configured.length);
    } else if (configured[0] !== value) {
      errors.push(key + " expected " + value + " but has " + configured[0]);
    }
  }
  return { ok: errors.length === 0, errors, expected };
}

export function compareUnconfiguredWranglerBindings(wranglerSource) {
  return compareWranglerValues(
    wranglerSource,
    buildUnconfiguredCatalogControlBindings(),
  );
}

export function compareRequiredSourceSurfaceIds(
  contract,
  configuredIds = REQUIRED_SOURCE_SURFACE_IDS,
) {
  const expected = (Array.isArray(contract?.surfaces) ? contract.surfaces : [])
    .filter((surface) => Number(surface?.sources?.minimumPrimarySources || 0) > 0)
    .map((surface) => String(surface.id || ""))
    .sort();
  const configured = Array.isArray(configuredIds) ? [...configuredIds] : [];
  return {
    ok:
      expected.length === configured.length &&
      expected.every((surfaceId, index) => configured[index] === surfaceId),
    expected,
    configured,
  };
}

export function validateReceiptForWorker(receipt, now = new Date()) {
  const errors = validateCatalogControlReleaseBindingReceipt(receipt);
  if (receipt.surfaceCount !== EXPECTED_SURFACE_COUNT) {
    errors.push("receipt:SURFACE_COUNT_NOT_EXACTLY_" + EXPECTED_SURFACE_COUNT);
  }
  if (!Number.isSafeInteger(receipt.componentCount) || receipt.componentCount < 1) {
    errors.push("receipt:COMPONENT_COUNT_INVALID");
  }
  if (
    receipt.status !== "FULL_PASS" ||
    receipt.current !== true ||
    receipt.statusCounts?.FULL_PASS !== EXPECTED_SURFACE_COUNT ||
    receipt.statusCounts?.BLOCKED !== 0 ||
    receipt.statusCounts?.MIGRATION_REQUIRED !== 0 ||
    receipt.statusCounts?.REVIEW_READY !== 0
  ) {
    errors.push("receipt:FULL_PASS_REQUIRED");
  }
  const verifiedAtMs = Date.parse(receipt.verifiedAt || "");
  if (!Number.isFinite(verifiedAtMs) || verifiedAtMs > now.getTime() + 5 * 60 * 1000) {
    errors.push("receipt:VERIFIED_AT_INVALID");
  }
  return [...new Set(errors)].sort();
}

export function compareWranglerBindings(wranglerSource, receipt) {
  return compareWranglerValues(
    wranglerSource,
    buildExpectedCatalogControlBindings(receipt),
  );
}

export function renderWranglerBindings(wranglerSource, receipt) {
  const validationErrors = validateReceiptForWorker(receipt);
  if (validationErrors.length > 0) {
    throw new TypeError("Worker release receipt is not promotable: " + validationErrors.join("; "));
  }
  let rendered = wranglerSource;
  for (const [key, value] of Object.entries(buildExpectedCatalogControlBindings(receipt))) {
    if (/["]|\r|\n/.test(value)) throw new TypeError(key + " contains an unsafe TOML value");
    const configured = readTomlValues(rendered, key);
    if (configured.length !== 1) {
      throw new TypeError(key + " must appear exactly once before binding write");
    }
    const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    rendered = rendered.replace(
      new RegExp("^" + escaped + "\\s*=\\s*\"[^\"]*\"[ \\t]*$", "m"),
      key + " = \"" + value + "\"",
    );
  }
  const comparison = compareWranglerBindings(rendered, receipt);
  if (!comparison.ok) throw new TypeError("Rendered Wrangler bindings are invalid: " + comparison.errors.join("; "));
  return rendered;
}

function readTrackedReceipt(root) {
  const receiptPath = path.join(root, DEFAULT_RECEIPT_PATH);
  if (!fs.existsSync(receiptPath)) {
    throw new Error("Tracked catalog-control release binding receipt is missing: " + DEFAULT_RECEIPT_PATH);
  }
  if (!isRegularNonSymlink(receiptPath)) {
    throw new Error("Tracked catalog-control release binding receipt must be a regular non-symlink file");
  }
  try {
    return JSON.parse(fs.readFileSync(receiptPath, "utf8"));
  } catch {
    throw new Error("Tracked catalog-control release binding receipt is invalid JSON");
  }
}

function verifyUnconfiguredRepository(root) {
  const errors = [];
  const census = buildCatalogSurfaceCensus({ root });
  if (census.errors.length > 0) {
    errors.push(...census.errors.map((error) => "census:" + error));
    return { errors, summary: null };
  }
  const requiredSources = compareRequiredSourceSurfaceIds(census.contract);
  if (!requiredSources.ok) {
    errors.push(
      "REQUIRED_SOURCE_SURFACE_IDS expected " + requiredSources.expected.join(",") +
      " but Worker exports " + (requiredSources.configured.join(",") || "MISSING")
    );
  }
  const summary = summarizeCatalogSurfaceCensus(census.contract, census.discovery, census.graph);
  if (summary.surfaceCount !== EXPECTED_SURFACE_COUNT) {
    errors.push("unconfigured catalog surfaceCount is not exactly " + EXPECTED_SURFACE_COUNT);
  }
  return { errors, summary };
}

function verifyReceiptAgainstCurrentRepository(root, receipt) {
  const errors = [];
  const contractPath = path.join(root, "catalog/surface-contract.json");
  const contractBytes = fs.readFileSync(contractPath);
  const contract = JSON.parse(contractBytes.toString("utf8"));
  const requiredSources = compareRequiredSourceSurfaceIds(contract);
  if (!requiredSources.ok) {
    errors.push(
      "REQUIRED_SOURCE_SURFACE_IDS expected " + requiredSources.expected.join(",") +
      " but Worker exports " + (requiredSources.configured.join(",") || "MISSING")
    );
  }
  if (sha256Bytes(contractBytes) !== receipt.contractBytesHash) {
    errors.push("tracked receipt contractBytesHash does not match catalog/surface-contract.json");
  }
  if (sha256Canonical(contract) !== receipt.contractCanonicalHash) {
    errors.push("tracked receipt contractCanonicalHash does not match catalog/surface-contract.json");
  }
  try {
    execFileSync(
      "git",
      ["merge-base", "--is-ancestor", receipt.appSnapshotCommit, "HEAD"],
      { cwd: root, stdio: "ignore" },
    );
  } catch {
    errors.push("receipt appSnapshotCommit is not an ancestor of the current repository HEAD");
  }

  const census = buildCatalogSurfaceCensus({ root });
  if (census.errors.length > 0) {
    errors.push(...census.errors.map((error) => "census:" + error));
    return { errors, summary: null };
  }
  const summary = summarizeCatalogSurfaceCensus(census.contract, census.discovery, census.graph);
  const censusBytes = Buffer.from(JSON.stringify(summary, null, 2) + "\n", "utf8");
  if (summary.surfaceCount !== receipt.surfaceCount) errors.push("receipt surfaceCount is stale");
  if (summary.componentCount !== receipt.componentCount) errors.push("receipt componentCount is stale");
  if (sha256Bytes(censusBytes) !== receipt.censusBytesHash) {
    errors.push("tracked receipt censusBytesHash does not match the current full census");
  }
  if (sha256Canonical(summary) !== receipt.censusCanonicalHash) {
    errors.push("tracked receipt censusCanonicalHash does not match the current full census");
  }
  return { errors, summary };
}

function stageFile(target, bytes) {
  const parent = path.dirname(target);
  fs.mkdirSync(parent, { recursive: true });
  if (fs.existsSync(target) && !isRegularNonSymlink(target)) {
    throw new TypeError("Refusing to replace non-regular or symlink target: " + target);
  }
  const temporary = path.join(
    parent,
    "." + path.basename(target) + "." + process.pid + ".catalog-control.tmp",
  );
  const descriptor = fs.openSync(temporary, "wx", 0o644);
  try {
    fs.writeFileSync(descriptor, bytes);
    fs.fsyncSync(descriptor);
  } finally {
    fs.closeSync(descriptor);
  }
  return temporary;
}

function fsyncDirectory(directory) {
  const descriptor = fs.openSync(directory, "r");
  try {
    fs.fsyncSync(descriptor);
  } finally {
    fs.closeSync(descriptor);
  }
}

function writeFilesTransactionally(root, entries) {
  const lockPath = path.join(root, ".catalog-control-bindings.lock");
  const lock = fs.openSync(lockPath, "wx", 0o600);
  const staged = [];
  const backups = [];
  const installed = [];
  let committed = false;
  try {
    for (const entry of entries) {
      const target = path.resolve(entry.target);
      if (!target.startsWith(path.resolve(root) + path.sep)) {
        throw new TypeError("Binding write target escapes repository root");
      }
      staged.push({ ...entry, target, temporary: stageFile(target, entry.bytes) });
    }
    for (const entry of staged) {
      if (fs.existsSync(entry.target)) {
        const backup = entry.target + ".catalog-control.backup";
        if (fs.existsSync(backup)) throw new Error("Stale catalog-control backup exists: " + backup);
        fs.renameSync(entry.target, backup);
        backups.push({ target: entry.target, backup });
      }
    }
    for (const entry of staged) {
      fs.renameSync(entry.temporary, entry.target);
      installed.push(entry.target);
    }
    for (const directory of new Set(staged.map((entry) => path.dirname(entry.target)))) {
      fsyncDirectory(directory);
    }
    committed = true;
  } catch (error) {
    for (const target of installed.reverse()) {
      if (fs.existsSync(target)) fs.unlinkSync(target);
    }
    for (const { target, backup } of backups.reverse()) {
      if (fs.existsSync(backup)) fs.renameSync(backup, target);
    }
    for (const entry of staged) {
      if (fs.existsSync(entry.temporary)) fs.unlinkSync(entry.temporary);
    }
    throw error;
  } finally {
    if (committed) {
      for (const { backup } of backups) {
        try {
          if (fs.existsSync(backup)) fs.unlinkSync(backup);
        } catch {
          // The installed pair is authoritative; a recovery copy is safer than rollback.
        }
      }
    }
    fs.closeSync(lock);
    try {
      if (fs.existsSync(lockPath)) fs.unlinkSync(lockPath);
    } catch {
      // A stale lock fails the next write closed instead of risking concurrent promotion.
    }
  }
}

export function writeReceiptAndWranglerBindings({ root = DEFAULT_ROOT, receipt }) {
  const validationErrors = validateReceiptForWorker(receipt);
  if (validationErrors.length > 0) {
    throw new TypeError("Worker release receipt is not promotable: " + validationErrors.join("; "));
  }
  const repository = verifyReceiptAgainstCurrentRepository(root, receipt);
  if (repository.errors.length > 0) {
    throw new TypeError("Release receipt does not match the current repository: " + repository.errors.join("; "));
  }
  const receiptPath = path.join(root, DEFAULT_RECEIPT_PATH);
  const wranglerPath = path.join(root, "worker/wrangler.toml");
  const wrangler = fs.readFileSync(wranglerPath, "utf8");
  const rendered = renderWranglerBindings(wrangler, receipt);
  writeFilesTransactionally(root, [
    {
      target: receiptPath,
      bytes: Buffer.from(serializeCatalogControlReleaseBindingReceipt(receipt), "utf8"),
    },
    { target: wranglerPath, bytes: Buffer.from(rendered, "utf8") },
  ]);
  return { receiptPath, wranglerPath, summary: repository.summary };
}

export async function runCatalogControlBindingsCheck({
  root = DEFAULT_ROOT,
  releaseDirectory = null,
  write = false,
  verifiedAt = null,
  now = new Date(),
  output = console,
} = {}) {
  try {
    const receiptPath = path.join(root, DEFAULT_RECEIPT_PATH);
    if (!releaseDirectory && !fs.existsSync(receiptPath)) {
      const wranglerPath = path.join(root, "worker/wrangler.toml");
      if (!fs.existsSync(wranglerPath) || !isRegularNonSymlink(wranglerPath)) {
        throw new Error(
          "Tracked catalog-control release binding receipt is missing and " +
          "Worker fail-closed sentinel configuration is unavailable"
        );
      }
      const wrangler = fs.readFileSync(wranglerPath, "utf8");
      const comparison = compareUnconfiguredWranglerBindings(wrangler);
      if (!comparison.ok) {
        throw new Error(
          "Tracked catalog-control release binding receipt is missing and " +
          "Worker fail-closed sentinel configuration is invalid: " +
          comparison.errors.join("; ")
        );
      }
      const repository = verifyUnconfiguredRepository(root);
      if (repository.errors.length > 0) {
        throw new Error(
          "Unconfigured catalog-control repository check failed closed: " +
          repository.errors.join("; ")
        );
      }
      output.log(
        "Catalog control release binding is explicitly UNCONFIGURED and fail-closed: " +
        repository.summary.surfaceCount + " surfaces, " +
        repository.summary.componentCount + " components."
      );
      return {
        ok: true,
        mode: "UNCONFIGURED_FAIL_CLOSED",
        expected: comparison.expected,
        summary: repository.summary,
      };
    }

    let receipt;
    let verification = null;
    if (releaseDirectory) {
      let tracked = null;
      if (!write) tracked = readTrackedReceipt(root);
      const files = readCatalogControlReleaseDirectory(releaseDirectory);
      const built = await buildCatalogControlReleaseBindingReceipt(files, {
        verifiedAt: verifiedAt || tracked?.verifiedAt,
      });
      receipt = built.receipt;
      verification = built.verification;
      if (!write && canonicalJson(tracked) !== canonicalJson(receipt)) {
        throw new Error("Verified release bundle does not exactly match the tracked binding receipt");
      }
    } else {
      if (write) throw new TypeError("--write requires --release-dir");
      if (verifiedAt) throw new TypeError("--verified-at requires --release-dir");
      receipt = readTrackedReceipt(root);
    }

    const receiptErrors = validateReceiptForWorker(receipt, now);
    if (receiptErrors.length > 0) {
      throw new Error("Tracked release binding receipt failed closed: " + receiptErrors.join("; "));
    }
    const repository = verifyReceiptAgainstCurrentRepository(root, receipt);
    if (repository.errors.length > 0) {
      throw new Error("Catalog-control release binding is stale: " + repository.errors.join("; "));
    }

    if (write) {
      writeReceiptAndWranglerBindings({ root, receipt });
    }
    const wrangler = fs.readFileSync(path.join(root, "worker/wrangler.toml"), "utf8");
    const comparison = compareWranglerBindings(wrangler, receipt);
    if (!comparison.ok) {
      throw new Error("Catalog-control Worker bindings are stale: " + comparison.errors.join("; "));
    }

    output.log(
      "Catalog control release binding passed: " + receipt.releaseId + ", " +
      receipt.surfaceCount + " surfaces, " + receipt.componentCount + " components, " +
      receipt.artifactCount + " bound artifacts, receipt " +
      receipt.receiptCanonicalHash.slice(0, 12) + "."
    );
    return { ok: true, receipt, expected: comparison.expected, summary: repository.summary, verification };
  } catch (error) {
    const message = String(error?.message || error);
    output.error(message);
    return { ok: false, errors: [message] };
  }
}

function parseArgs(argv) {
  const parsed = { releaseDirectory: null, write: false, verifiedAt: null };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--write") {
      if (parsed.write) throw new TypeError("--write may be supplied only once");
      parsed.write = true;
      continue;
    }
    if (!["--release-dir", "--verified-at"].includes(argument)) {
      throw new TypeError("Unknown argument: " + argument);
    }
    const value = argv[index + 1];
    if (!value || value.startsWith("--")) throw new TypeError(argument + " requires a value");
    index += 1;
    const field = argument === "--release-dir" ? "releaseDirectory" : "verifiedAt";
    if (parsed[field]) throw new TypeError(argument + " may be supplied only once");
    parsed[field] = value;
  }
  if (parsed.write && !parsed.releaseDirectory) throw new TypeError("--write requires --release-dir");
  if (parsed.verifiedAt && !parsed.releaseDirectory) throw new TypeError("--verified-at requires --release-dir");
  return parsed;
}

function isMainModule() {
  return Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
}

if (isMainModule()) {
  try {
    const options = parseArgs(process.argv.slice(2));
    const result = await runCatalogControlBindingsCheck(options);
    if (!result.ok) process.exitCode = 1;
  } catch (error) {
    console.error("Catalog control binding check failed closed: " + String(error?.message || error));
    process.exitCode = 1;
  }
}
