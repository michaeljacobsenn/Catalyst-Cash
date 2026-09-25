#!/usr/bin/env node

import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import vm from "node:vm";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CATALOG_PATH = path.join(ROOT, "public/data/catalog.json");
const COMMIT = "0da71ba833ec17d86c64a435806c7f47625c2016";
const CLOSURE = Object.freeze({
  "scripts/catalog-rewards-evidence-audit.mjs": { blob: "531500f3163b800cdafb90ff04161f4b70c81261", sha256: "d8f857d50b2e2d256b62425dca3c3f1a6e3499de98ee011a7bb14bf2e6a07ec1" },
  "scripts/catalog-rewards-evidence-security.mjs": { blob: "381434d9776360607a6a1f0e447a6464bd08b391", sha256: "8b5c7ddd439ae62f78c9b548c7cde8d5aeea9f5f1aeb99db90a3476a73afb0c1" },
  "scripts/acquisition-grant-ledger.mjs": { blob: "895a4227c37e12f0569b5001cb066e737d7d0bd0", sha256: "e8f828075b8e238c3ab6a29c151b96df350799ee6a4672cb3dc2a4681af829d0" },
  "scripts/acquisition-approved-extension.mjs": { blob: "d6faf90bbb0ebd7c986e75759082f04339f94998", sha256: "5b71acb15c2b1f4f437bc117ead70d29a463acd210e0033fbca99348b992c90d" },
});
const SAFE_HOST_MODULES = new Set(["node:crypto", "node:net", "node:path", "node:url", "node:zlib", "jsdom"]);
const DENIED_HOST_EXPORTS = Object.freeze({ "node:child_process": ["spawnSync"], "node:dns/promises": ["default"], "node:http": ["default"], "node:https": ["default"], "node:os": ["default"] });

function sha256(value) { return crypto.createHash("sha256").update(value).digest("hex"); }
function gitText(args) { return execFileSync("git", args, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); }
function gitBytes(args) { return execFileSync("git", args, { cwd: ROOT, encoding: "buffer", stdio: ["ignore", "pipe", "ignore"] }); }
function readPinnedSource(relative) {
  const expected = CLOSURE[relative];
  if (!expected) throw new Error("HISTORICAL_CLOSURE_IMPORT_REFUSED: " + relative);
  if (gitText(["rev-parse", `${COMMIT}:${relative}`]) !== expected.blob) throw new Error("HISTORICAL_CLOSURE_BLOB_DRIFT: " + relative);
  const bytes = gitBytes(["show", `${COMMIT}:${relative}`]);
  if (sha256(bytes) !== expected.sha256) throw new Error("HISTORICAL_CLOSURE_SHA256_DRIFT: " + relative);
  return bytes.toString("utf8");
}
function relativeImport(from, specifier) {
  const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(from), specifier));
  if (!Object.hasOwn(CLOSURE, resolved)) throw new Error("HISTORICAL_CLOSURE_IMPORT_REFUSED: " + specifier);
  return resolved;
}
function deniedExport(specifier, name) { return function deniedHistoricalHostOperation() { throw new Error("HISTORICAL_HOST_OPERATION_DENIED: " + specifier + ":" + name); }; }
function restrictedCatalogFs(catalogBytes) {
  return Object.freeze({ readFileSync(file, encoding) {
    if (path.resolve(String(file)) !== CATALOG_PATH || (encoding !== "utf8" && encoding !== "utf-8" && typeof encoding !== "undefined")) throw new Error("HISTORICAL_HOST_OPERATION_DENIED: node:fs:readFileSync");
    return typeof encoding === "undefined" ? Buffer.from(catalogBytes) : catalogBytes.toString("utf8");
  } });
}

async function loadPinnedHistoricalModules(catalogBytes) {
  const context = vm.createContext({ Buffer, URL, console: Object.freeze({ log() {}, error() {}, warn() {} }), process: Object.freeze({ argv: [] }), setTimeout, clearTimeout });
  const localModules = new Map();
  const hostModules = new Map();
  async function hostModule(specifier) {
    if (hostModules.has(specifier)) return hostModules.get(specifier);
    let module;
    if (SAFE_HOST_MODULES.has(specifier)) {
      const namespace = await import(specifier === "jsdom" ? pathToFileURL(path.join(ROOT, "node_modules/jsdom/lib/api.js")).href : specifier);
      module = new vm.SyntheticModule(Object.keys(namespace), function initialize() { for (const name of Object.keys(namespace)) this.setExport(name, namespace[name]); }, { context, identifier: "historical-safe-host:" + specifier });
    } else if (specifier === "node:fs") {
      const restricted = restrictedCatalogFs(catalogBytes);
      module = new vm.SyntheticModule(["default"], function initialize() { this.setExport("default", restricted); }, { context, identifier: "historical-restricted-host:node:fs" });
    } else if (Object.hasOwn(DENIED_HOST_EXPORTS, specifier)) {
      const names = DENIED_HOST_EXPORTS[specifier];
      module = new vm.SyntheticModule(names, function initialize() { for (const name of names) this.setExport(name, deniedExport(specifier, name)); }, { context, identifier: "historical-denied-host:" + specifier });
    } else throw new Error("HISTORICAL_HOST_IMPORT_REFUSED: " + specifier);
    hostModules.set(specifier, module);
    await module.link(() => { throw new Error("HISTORICAL_HOST_NESTED_IMPORT_REFUSED"); });
    await module.evaluate();
    return module;
  }
  async function localModule(relative) {
    if (localModules.has(relative)) return localModules.get(relative);
    const identifier = pathToFileURL(path.join(ROOT, relative)).href;
    const module = new vm.SourceTextModule(readPinnedSource(relative), { context, identifier, initializeImportMeta(meta) { meta.url = identifier; } });
    localModules.set(relative, module);
    await module.link(async (specifier) => (specifier.startsWith(".") ? localModule(relativeImport(relative, specifier)) : hostModule(specifier)));
    return module;
  }
  const audit = await localModule("scripts/catalog-rewards-evidence-audit.mjs");
  const security = await localModule("scripts/catalog-rewards-evidence-security.mjs");
  await audit.evaluate();
  await security.evaluate();
  return { audit: audit.namespace, security: security.namespace };
}

const MODE = process.argv[2];
if (MODE !== "--stdin-snapshot" && MODE !== "--stdin-ledger") throw new Error("HISTORICAL_WORKER_STDIN_SNAPSHOT_REQUIRED");
const snapshot = JSON.parse(fs.readFileSync(0, "utf8"));
const artifactBytes = Buffer.from(snapshot.artifactBase64 || "", "base64");
const catalogBytes = Buffer.from(snapshot.catalogBase64 || "", "base64");
if (snapshot.artifactSha256 !== sha256(artifactBytes) || snapshot.catalogSha256 !== sha256(catalogBytes)) throw new Error("HISTORICAL_WORKER_INPUT_DIGEST_INVALID");
const artifact = JSON.parse(artifactBytes.toString("utf8"));
const catalog = JSON.parse(catalogBytes.toString("utf8"));
const { audit, security } = await loadPinnedHistoricalModules(catalogBytes);
const parentProfileBase = { commit: COMMIT, algorithmVersion: "rewards-semantic-evidence-v5", closure: CLOSURE,
  inputDigests: { artifactSha256: snapshot.artifactSha256, catalogSha256: snapshot.catalogSha256 },
  hostImportPolicy: { safe: [...SAFE_HOST_MODULES].sort(), restrictedReadOnly: ["node:fs:public/data/catalog.json"], denied: Object.keys(DENIED_HOST_EXPORTS).sort(), osLevelNetworkSandbox: process.env.HISTORICAL_NETWORK_SANDBOX === "macos-sandbox-exec-deny-network" } };
if (MODE === "--stdin-ledger") {
  // Successor-ledger interpretation: one entry per parent index, in order, never keyed by
  // name and never aborting the batch; a record that cannot be interpreted says why.
  const ledgerTargets = new Map(audit.buildRewardsEvidenceTargets(catalog).map((target) => [target.cardName, target]));
  const entries = (Array.isArray(artifact.observations) ? artifact.observations : []).map((observation, index) => {
    const cardName = typeof observation?.cardName === "string" ? observation.cardName : null;
    const target = cardName ? ledgerTargets.get(cardName) : null;
    const binding = target ? { claimSetHash: audit.stableHash(target.claims), rowFactHash: target.rowFactHash,
      sourceUrl: target.sourceUrl, sourcePolicyHash: target.sourcePolicyHash } : null;
    if (!target || !observation?.evidenceCapture) return { index, cardName, target: binding, evaluation: null, error: target ? null : "HISTORICAL_TARGET_MISSING" };
    try {
      const evaluation = audit.evaluateNormalizedRewardsCapture(cardName, target.claims, security.decodeNormalizedEvidenceCapture(observation.evidenceCapture));
      return { index, cardName, target: binding, evaluation, error: null };
    } catch (error) {
      return { index, cardName, target: binding, evaluation: null, error: "HISTORICAL_REPLAY_FAILED: " + String(error?.message || error).slice(0, 200) };
    }
  });
  process.stdout.write(JSON.stringify({ parentProfile: parentProfileBase, entries }) + "\n");
} else {
const targets = audit.buildRewardsEvidenceTargets(catalog).map((target) => ({ cardName: target.cardName, claims: target.claims, claimSetHash: audit.stableHash(target.claims) }));
const targetByName = new Map(targets.map((target) => [target.cardName, target]));
const evaluations = Object.fromEntries(artifact.observations.filter((observation) => observation.evidenceCapture).map((observation) => {
  const target = targetByName.get(observation.cardName);
  if (!target) throw new Error("HISTORICAL_TARGET_MISSING: " + observation.cardName);
  return [observation.cardName, audit.evaluateNormalizedRewardsCapture(observation.cardName, target.claims, security.decodeNormalizedEvidenceCapture(observation.evidenceCapture))];
}));
process.stdout.write(JSON.stringify({ parentProfile: { commit: COMMIT, algorithmVersion: "rewards-semantic-evidence-v5", closure: CLOSURE,
  inputDigests: { artifactSha256: snapshot.artifactSha256, catalogSha256: snapshot.catalogSha256 },
  hostImportPolicy: { safe: [...SAFE_HOST_MODULES].sort(), restrictedReadOnly: ["node:fs:public/data/catalog.json"], denied: Object.keys(DENIED_HOST_EXPORTS).sort(), osLevelNetworkSandbox: process.env.HISTORICAL_NETWORK_SANDBOX === "macos-sandbox-exec-deny-network" } }, targets, evaluations }) + "\n");
}
