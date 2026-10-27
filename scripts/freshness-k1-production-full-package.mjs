// Inactive AT-REST production packaging. Historical source identity never grants adoption or execution.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { originalFullMechanicalInput, ORIGINAL_FULL_MECHANICAL_PINS } from "./freshness-k1-original-full-mechanics.mjs";
const HASH = value => crypto.createHash("sha256").update(value).digest("hex");
const SOURCE_ROOT = "d076e608b3a07c2bd9de4f435cb7cf33bd963db0037038f2dbf93475f850b123";
const VERIFIER = "7332985025c7a528a2c1aa70cdc4927f10a7eabab61560818039c04f4e9e97bd";
const MANIFEST = "runtime-package-manifest-v19.1.json", PROTOCOL = "k1-production-full-protocol.json";
const DOMAIN = "ORIGINAL_FULL_PRODUCTION_OBSERVATION_V1";
const CLOSURE = Object.freeze({
  "freshness-k1-production-full-observer.mjs": "k1-production-full-observer.mjs",
  "freshness-k1-production-full-package.mjs": "freshness-k1-production-full-package.mjs",
  "freshness-k1-original-full-mechanics.mjs": "freshness-k1-original-full-mechanics.mjs",
  "freshness-k1-original-full-input-contract.mjs": "freshness-k1-original-full-input-contract.mjs",
});
const refused = () => { throw new Error("K1_PRODUCTION_FULL_PACKAGE_REFUSED"); };
function canonical(root) {
  if (typeof root !== "string" || path.resolve(root) !== root || fs.realpathSync(root) !== root
    || !fs.lstatSync(root).isDirectory()) refused();
  return root;
}
function bytes(root, relative) {
  const target = path.join(root, relative), st = fs.lstatSync(target);
  if (!st.isFile() || st.isSymbolicLink() || st.nlink !== 1 || fs.realpathSync(target) !== target) refused();
  return fs.readFileSync(target);
}
function replace(text, before, after) {
  if (text.split(before).length !== 2) refused();
  return text.replace(before, after);
}
function closure() {
  const folder = path.dirname(fileURLToPath(import.meta.url)), packaged = path.basename(folder) === "lib";
  return Object.entries(CLOSURE).map(([source, destination]) => {
    let value = fs.readFileSync(path.join(folder, packaged ? destination : source));
    return { path: "lib/" + destination, bytes: value };
  });
}
function transform(relative, original) {
  let text = originalFullMechanicalInput(relative, original);
  if (relative === "lib/secure-transport.mjs") {
    // Values are tapped before normalization or slot.finish; association comes from the observed journal.
    text = replace(text, "  const bytes = await readResponseBytes(response, maximumBytes);",
      '  const bytes = await readResponseBytes(response, maximumBytes);\n  _k1FullInput("https-hop-input", { hopUrl: parsed.href, status, headers: Object.fromEntries(["content-type", "content-length", "location", "etag", "last-modified", "retry-after"].map(key => [key, response.headers[key] ?? null])), rawBodyHash: createHash("sha256").update(bytes).digest("hex"), rawBodyByteLength: bytes.length });');
    text = replace(text, "  return {\n    status: hop.status,\n    finalUrl: parsed.href,",
      '  _k1FullInput("https-final-input", { rawFinalUrl: parsed.href, rawRedirectHosts: [...new Set([...redirectHosts, parsed.hostname])], rawBodyHash: createHash("sha256").update(hop.bytes).digest("hex"), rawBodyByteLength: hop.bytes.length });\n  return {\n    status: hop.status,\n    finalUrl: parsed.href,');
  }
  const imported = 'import { observeK1ProductionOriginalFullInput as _k1FullInput'
    + (relative === "run.mjs" ? ', pauseK1ProductionOriginalFullRetention as pauseK1OriginalFullRetention' : '')
    + ' } from "' + (relative === "run.mjs" ? "./lib/" : "./") + 'k1-production-full-observer.mjs";\n';
  if (relative === "run.mjs") {
    if (!text.startsWith("#!/usr/bin/env node\n")) refused();
    text = "#!/usr/bin/env node\n" + imported + text.slice("#!/usr/bin/env node\n".length);
  } else text = imported + text;
  return Buffer.from(text);
}
function protocol(sourceManifest, modules) {
  return { schemaVersion: 1, domain: DOMAIN, sourceRootHash: SOURCE_ROOT,
    sourceManifest, modules: modules.map(item => ({ path: item.path, byteLength: item.bytes.length, sha256: HASH(item.bytes) })),
    executionAuthority: false, captureAllowed: false, counted: false };
}
async function integrity(root) {
  // The native verifier deliberately skips command shims. This package never carries that path.
  const inspect = directory => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const target = path.join(directory, entry.name), st = fs.lstatSync(target);
      if (st.isSymbolicLink() || (!st.isDirectory() && !st.isFile())
        || path.relative(root, target) === "node_modules/.bin") refused();
      if (st.isDirectory()) inspect(target);
    }
  };
  inspect(root);
  const verifier = bytes(root, "lib/runtime-package-integrity.mjs");
  if (HASH(verifier) !== VERIFIER) refused();
  return import("data:text/javascript;base64," + verifier.toString("base64"));
}
function expectedModules(root) {
  return [...Object.keys(ORIGINAL_FULL_MECHANICAL_PINS).flatMap(relative => {
    const original = bytes(root, "lib/k1-original-full-basis/" + relative);
    return [{ path: relative, bytes: transform(relative, original) },
      { path: "lib/k1-original-full-basis/" + relative, bytes: original }];
  }), ...closure()];
}
/** Read-only full-manifest and fixed source/import/protocol verification. No supplied callbacks or authority. */
export async function readK1ProductionFullPackage(runtimeRoot) {
  if (arguments.length !== 1) refused();
  canonical(runtimeRoot);
  const verifier = await integrity(runtimeRoot);
  const verified = verifier.verifyRuntimePackageIntegrity({ root: runtimeRoot });
  const manifest = JSON.parse(bytes(runtimeRoot, PROTOCOL));
  const original = manifest.sourceManifest;
  if (typeof original?.rootHash !== "string" || original.rootHash !== SOURCE_ROOT
    || !Array.isArray(original.files) || HASH(JSON.stringify(original.files)) !== SOURCE_ROOT
    || original.fileCount !== original.files.length || original.schemaVersion !== 1 || original.runtimeVersion !== "19.1.0"
    || original.hashAlgorithm !== "SHA-256" || Object.keys(original).join() !== "schemaVersion,runtimeVersion,hashAlgorithm,fileCount,files,rootHash") refused();
  const modules = expectedModules(runtimeRoot), expected = protocol(original, modules);
  if (JSON.stringify(manifest) !== JSON.stringify(expected)) refused();
  const expectedFiles = new Map(original.files.map(item => [item.path, item]));
  for (const item of modules) {
    if (!bytes(runtimeRoot, item.path).equals(item.bytes)) refused();
    expectedFiles.set(item.path, { path: item.path, byteLength: item.bytes.length, sha256: HASH(item.bytes) });
  }
  const protocolBytes = Buffer.from(JSON.stringify(expected) + "\n");
  if (!bytes(runtimeRoot, PROTOCOL).equals(protocolBytes)) refused();
  expectedFiles.set(PROTOCOL, { path: PROTOCOL, byteLength: protocolBytes.length, sha256: HASH(protocolBytes) });
  const actual = JSON.parse(bytes(runtimeRoot, MANIFEST)).files;
  const ordered = [...expectedFiles.values()].sort((a,b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  if (JSON.stringify(actual) !== JSON.stringify(ordered)) refused();
  return Object.freeze({ runtimeRoot, runtimeRootHash: verified.rootHash, observationProtocolHash: HASH(protocolBytes),
    sourceRootHash: SOURCE_ROOT, active: false, executionAuthority: false, captureAllowed: false, counted: false });
}
/** Creates a new inactive package using the original pinned manifest builder and verifier. */
export async function prepareK1ProductionFullPackage(options) {
  if (arguments.length !== 1 || !options || Object.keys(options).sort().join() !== "output,source"
    || typeof options.output !== "string") refused();
  const source = canonical(options.source), output = path.resolve(options.output);
  canonical(path.dirname(output));
  if (output === source || output.startsWith(source + path.sep) || fs.existsSync(output)
    || output.split(path.sep).includes("Prompts")) refused();
  const verifier = await integrity(source), verified = verifier.verifyRuntimePackageIntegrity({ root: source });
  if (verified.rootHash !== SOURCE_ROOT) refused();
  const sourceManifest = JSON.parse(bytes(source, MANIFEST));
  const runtimeRoot = path.join(output, "runtime"), modules = Object.keys(ORIGINAL_FULL_MECHANICAL_PINS).flatMap(relative => {
    const original = bytes(source, relative);
    return [{ path: relative, bytes: transform(relative, original) },
      { path: "lib/k1-original-full-basis/" + relative, bytes: original }];
  }).concat(closure());
  fs.mkdirSync(output, { mode: 0o700 }); fs.mkdirSync(runtimeRoot, { mode: 0o700 });
  const write = (relative, value) => {
    const target = path.join(runtimeRoot, relative);
    fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
    fs.writeFileSync(target, value, { flag: "wx", mode: 0o600 });
  };
  const changed = new Set(modules.map(item => item.path));
  for (const entry of sourceManifest.files) {
    const value = bytes(source, entry.path);
    if (value.length !== entry.byteLength || HASH(value) !== entry.sha256) refused();
    if (!changed.has(entry.path)) write(entry.path, value);
  }
  for (const item of modules) write(item.path, item.bytes);
  write(PROTOCOL, Buffer.from(JSON.stringify(protocol(sourceManifest, modules)) + "\n"));
  const final = verifier.buildRuntimePackageManifest(runtimeRoot);
  write(MANIFEST, JSON.stringify(final, null, 2) + "\n");
  fs.chmodSync(path.join(runtimeRoot, MANIFEST), 0o400);
  if (verifier.verifyRuntimePackageIntegrity({ root: source }).rootHash !== SOURCE_ROOT) refused();
  const result = await readK1ProductionFullPackage(runtimeRoot);
  fs.writeFileSync(path.join(output, "status.json"), JSON.stringify(result, null, 2) + "\n", { flag: "wx", mode: 0o600 });
  return result;
}
