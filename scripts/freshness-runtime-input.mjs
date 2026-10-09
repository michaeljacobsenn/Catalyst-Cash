#!/usr/bin/env node
// Export only the verified manifest inventory, never operational state or keys.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { gzipSync, gunzipSync } from "node:zlib";
import { fileURLToPath, pathToFileURL } from "node:url";
import { prepareFreshnessRuntime } from "./prepare-freshness-runtime.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const INPUT = path.join(ROOT, "scripts/runtime-patches/base-runtime.json.gz");
const MANIFEST = "runtime-package-manifest-v19.1.json";
const BASE = "d0c8354fb7a991b9a787d44b4b906db0f30c8308f5738f6c10f3e2e7d05a7a32";
const VERIFIER = "7332985025c7a528a2c1aa70cdc4927f10a7eabab61560818039c04f4e9e97bd";
const digest = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");

async function verifiedBase(source) {
  const verifier = path.join(source, "lib/runtime-package-integrity.mjs");
  if (fs.lstatSync(verifier).isSymbolicLink() || digest(fs.readFileSync(verifier)) !== VERIFIER) {
    throw new Error("UNTRUSTED_VERIFIER");
  }
  const api = await import(pathToFileURL(verifier).href);
  const result = api.verifyRuntimePackageIntegrity({ root: source });
  if (result.rootHash !== BASE) throw new Error("UNPINNED_BASE_PACKAGE");
  return result;
}

export async function exportRuntimeInput(source, output = INPUT) {
  await verifiedBase(source);
  const manifest = JSON.parse(fs.readFileSync(path.join(source, MANIFEST), "utf8"));
  const files = [...manifest.files.map(({ path: name }) => name), MANIFEST].map((name) => {
    const bytes = fs.readFileSync(path.join(source, name));
    const pin = manifest.files.find((entry) => entry.path === name);
    if (pin && (digest(bytes) !== pin.sha256 || bytes.length !== pin.byteLength)) throw new Error("INPUT_CHANGED");
    return [name, bytes.toString("base64")];
  });
  await verifiedBase(source);
  fs.writeFileSync(output, gzipSync(Buffer.from(JSON.stringify(files)), { level: 9 }), { flag: "wx" });
  return { baseRootHash: BASE, fileCount: files.length - 1, archiveHash: digest(fs.readFileSync(output)) };
}

export async function prepareRuntimeInput(directory, input = INPUT) {
  const parent = fs.realpathSync(path.dirname(path.resolve(directory)));
  const output = path.join(parent, path.basename(directory));
  if (output.split(path.sep).includes("Prompts")) throw new Error("UNSAFE_RUNTIME_OUTPUT");
  const files = JSON.parse(gunzipSync(fs.readFileSync(input), { maxOutputLength: 128 * 1024 * 1024 }));
  if (!Array.isArray(files) || files.length !== 697) throw new Error("INVALID_RUNTIME_INPUT");
  const names = new Set();
  for (const entry of files) {
    if (!Array.isArray(entry) || entry.length !== 2) throw new Error("INVALID_RUNTIME_ENTRY");
    const [name, bytes] = entry;
    if (typeof name !== "string" || typeof bytes !== "string" || name.includes("\\")
      || name.split("/").some((part) => !part || part === "." || part === "..")
      || names.has(name)) throw new Error("UNSAFE_RUNTIME_ENTRY");
    names.add(name);
  }
  fs.mkdirSync(output, { mode: 0o700 });
  const source = path.join(output, "base");
  fs.mkdirSync(source, { mode: 0o700 });
  for (const [name, bytes] of files) {
    const target = path.join(source, name);
    fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
    fs.writeFileSync(target, Buffer.from(bytes, "base64"), { flag: "wx", mode: 0o400 });
  }
  await verifiedBase(source);
  return prepareFreshnessRuntime({ source, output: path.join(output, "candidate") });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [mode, directory] = process.argv.slice(2);
  if (!["export", "prepare"].includes(mode) || !directory) throw new Error("Usage: freshness-runtime-input.mjs export BASE | prepare NEW_DIRECTORY");
  console.log(JSON.stringify(await (mode === "export" ? exportRuntimeInput(directory) : prepareRuntimeInput(directory)), null, 2));
}
