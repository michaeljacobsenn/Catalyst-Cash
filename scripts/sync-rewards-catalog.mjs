#!/usr/bin/env node

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { build } from "esbuild";

import { REWARDS_EVIDENCE_RECEIPT_SCHEMA_VERSION } from "../src/modules/rewardsEvidenceReceipt.js";
import {
  isRewardsEvidenceReceiptIdentityAdmitted,
  isSupportedRewardsEvidenceAlgorithmVersion,
} from "../src/modules/rewardsEvidenceRuntime.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BUNDLED_SOURCE_PATH = path.join(ROOT, "src/modules/rewardsCatalog.js");
const CATALOG_PATHS = Object.freeze([
  path.join(ROOT, "public/data/catalog.json"),
  path.join(ROOT, "site/data/catalog.json"),
]);
const MINIMUM_REWARDS_ROWS = 300;
const MINIMUM_VALUATIONS = 20;

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function cloneJson(value) {
  return JSON.parse(JSON.stringify(value));
}

function stableJson(value) {
  return JSON.stringify(value, null, 2) + "\n";
}

export function validateBundledRewardsPayload(payload) {
  if (!isPlainObject(payload)) throw new Error("Bundled rewards payload must be an object");
  if (!isPlainObject(payload.REWARDS_CATALOG)
    || Object.keys(payload.REWARDS_CATALOG).length < MINIMUM_REWARDS_ROWS) {
    throw new Error("Bundled rewards catalog unexpectedly contains fewer than 300 rows");
  }
  if (!isPlainObject(payload.VALUATIONS)
    || Object.keys(payload.VALUATIONS).length < MINIMUM_VALUATIONS) {
    throw new Error("Bundled valuations unexpectedly contain fewer than 20 currencies");
  }
  if (!isPlainObject(payload.VALUATIONS_METADATA)) {
    throw new Error("Bundled valuation metadata must be an object");
  }
  if (!isPlainObject(payload.REWARDS_EVIDENCE)
    || payload.REWARDS_EVIDENCE.schemaVersion !== REWARDS_EVIDENCE_RECEIPT_SCHEMA_VERSION
    || !isSupportedRewardsEvidenceAlgorithmVersion(payload.REWARDS_EVIDENCE.algorithmVersion)
    || payload.REWARDS_EVIDENCE.freshnessSlaDays !== 1
    || !isPlainObject(payload.REWARDS_EVIDENCE.rows)
    || Object.keys(payload.REWARDS_EVIDENCE.rows).length === 0) {
    throw new Error("Bundled rewards evidence receipt is missing or invalid");
  }
  // The runtime's identity rules: a v5 label only for the pinned historical receipt, and its
  // observations never under another label.
  if (!isRewardsEvidenceReceiptIdentityAdmitted(payload.REWARDS_EVIDENCE)) {
    throw new Error("Bundled rewards evidence receipt fails the evaluator identity rules");
  }
  for (const [cardName, row] of Object.entries(payload.REWARDS_CATALOG)) {
    if (!cardName.trim() || !isPlainObject(row)) {
      throw new Error("Bundled rewards rows must use non-blank names and object values");
    }
  }
  for (const [currency, value] of Object.entries(payload.VALUATIONS)) {
    if (!currency.trim() || !Number.isFinite(Number(value)) || Number(value) <= 0) {
      throw new Error("Bundled valuation must be a positive number: " + currency);
    }
  }
  return payload;
}

export async function loadBundledRewardsPayload(root = ROOT) {
  const sourcePath = path.join(root, path.relative(ROOT, BUNDLED_SOURCE_PATH));
  const result = await build({
    absWorkingDir: root,
    entryPoints: [sourcePath],
    bundle: true,
    write: false,
    platform: "node",
    format: "esm",
    treeShaking: true,
    logLevel: "silent",
  });
  const output = result.outputFiles?.[0]?.text;
  if (typeof output !== "string" || output.length === 0) {
    throw new Error("esbuild did not produce a bundled rewards module");
  }
  const moduleUrl = "data:text/javascript;base64," + Buffer.from(output).toString("base64");
  const bundled = await import(moduleUrl);
  return validateBundledRewardsPayload(cloneJson({
    REWARDS_CATALOG: bundled.REWARDS_CATALOG,
    REWARDS_EVIDENCE: bundled.getActiveRewardsEvidenceReceipt(),
    VALUATIONS: bundled.VALUATIONS,
    VALUATIONS_METADATA: bundled.VALUATIONS_METADATA,
  }));
}

export function renderRewardsCatalog(catalog, payload) {
  if (!isPlainObject(catalog)) throw new Error("Published catalog must be an object");
  validateBundledRewardsPayload(payload);
  return {
    ...catalog,
    REWARDS_CATALOG: payload.REWARDS_CATALOG,
    REWARDS_EVIDENCE: payload.REWARDS_EVIDENCE,
    VALUATIONS: payload.VALUATIONS,
    VALUATIONS_METADATA: payload.VALUATIONS_METADATA,
  };
}

export function writeRewardsCatalogAtomically(filePath, content) {
  const target = path.resolve(filePath);
  const parent = path.dirname(target);
  const parentStat = fs.lstatSync(parent);
  if (!parentStat.isDirectory() || parentStat.isSymbolicLink()) {
    throw new Error("Rewards catalog parent must be a regular directory");
  }
  const currentStat = fs.lstatSync(target);
  if (!currentStat.isFile() || currentStat.isSymbolicLink()) {
    throw new Error("Rewards catalog target must be a regular non-symlink file");
  }
  const temporaryPath = path.join(
    parent,
    "." + path.basename(target) + "." + process.pid + "." + crypto.randomUUID() + ".tmp",
  );
  let descriptor = null;
  try {
    descriptor = fs.openSync(temporaryPath, "wx", currentStat.mode & 0o777);
    fs.writeFileSync(descriptor, content, "utf8");
    fs.fsyncSync(descriptor);
    fs.closeSync(descriptor);
    descriptor = null;
    fs.renameSync(temporaryPath, target);
    const directoryDescriptor = fs.openSync(parent, "r");
    try {
      fs.fsyncSync(directoryDescriptor);
    } finally {
      fs.closeSync(directoryDescriptor);
    }
  } catch (error) {
    if (descriptor !== null) fs.closeSync(descriptor);
    if (fs.existsSync(temporaryPath)) fs.unlinkSync(temporaryPath);
    throw error;
  }
}

export async function buildRewardsCatalogOutputs(root = ROOT) {
  const payload = await loadBundledRewardsPayload(root);
  const outputs = CATALOG_PATHS.map((defaultPath) => {
    const filePath = path.join(root, path.relative(ROOT, defaultPath));
    const current = fs.readFileSync(filePath, "utf8");
    const catalog = JSON.parse(current);
    return {
      filePath,
      current,
      output: stableJson(renderRewardsCatalog(catalog, payload)),
    };
  });
  if (outputs[0].output !== outputs[1].output) {
    throw new Error("Public and site catalog mirrors diverge outside rewards and valuation surfaces");
  }
  return { payload, outputs };
}

export async function runRewardsCatalogSync({ root = ROOT, checkOnly = false } = {}) {
  const { payload, outputs } = await buildRewardsCatalogOutputs(root);
  const stale = outputs.filter((entry) => entry.current !== entry.output);
  if (checkOnly && stale.length > 0) {
    throw new Error(
      "Rewards catalog mirrors are stale: "
      + stale.map((entry) => path.relative(root, entry.filePath)).join(", ")
      + ". Run npm run catalog:rewards:sync.",
    );
  }
  if (!checkOnly) {
    for (const entry of stale) writeRewardsCatalogAtomically(entry.filePath, entry.output);
  }
  return {
    checkOnly,
    rewardRowCount: Object.keys(payload.REWARDS_CATALOG).length,
    valuationCount: Object.keys(payload.VALUATIONS).length,
    changedPaths: stale.map((entry) => path.relative(root, entry.filePath)),
  };
}

function isMainModule() {
  return Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
}

if (isMainModule()) {
  try {
    const unknown = process.argv.slice(2).filter((argument) => argument !== "--check");
    if (unknown.length > 0) throw new Error("Unknown argument: " + unknown[0]);
    const result = await runRewardsCatalogSync({ checkOnly: process.argv.includes("--check") });
    console.log(
      (result.checkOnly ? "Validated " : "Synchronized ")
      + result.rewardRowCount
      + " reward rows and "
      + result.valuationCount
      + " valuations"
      + (result.changedPaths.length > 0 ? " in " + result.changedPaths.join(", ") : " with no replica changes"),
    );
  } catch (error) {
    console.error(error?.stack || error);
    process.exitCode = 1;
  }
}
