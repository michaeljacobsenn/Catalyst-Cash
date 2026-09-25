// Applies the shared HTML5 interpretation layer to a copy of the runtime, after the rendered
// record-proof patch: the reader's proof extract is then the interpretation's
// (SOURCE_VISIBLE_HTML5_DOM_V3), record control hands the reader the hash-bound capture so rival
// names are counted in the interpretation's competition views, and the pinned parser closure is
// copied into the runtime's own node_modules, where the sealed package manifest covers it. The
// rendered patch and its pins stay byte-identical: this is a successor layer, and the version-2
// reader remains in the file as the historical interpreter, selected by contract hash only. Every
// input and every patched file is pinned before and after; any other starting point refuses.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
export const SOURCE_VISIBLE_HTML_LAYER_PINS_FILE = path.join(HERE, "source-visible-html.pins.json");
const INPUTS = Object.freeze({
  patch: path.join(HERE, "source-visible-html.patch"),
  interpreter: path.join(HERE, "source-visible-html.mjs"),
  closure: path.join(HERE, "source-visible-html.closure.json"),
});
const PATCHED = Object.freeze({ reader: "lib/catalog-record-html-proof.mjs", recordControl: "lib/record-control.mjs" });
const INTERPRETER = "lib/source-visible-html.mjs";
const MANIFEST = "runtime-package-manifest-v19.1.json";
const sha256 = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");

function fail(code, detail = "") {
  throw Object.assign(new Error("source-visible HTML layer: " + code + (detail ? ":" + detail : "")), { code });
}

/** The layer's pinned inputs, read once and checked; the returned bytes are the ones applied. */
export function readSourceVisibleHtmlLayer() {
  const pinBytes = fs.readFileSync(SOURCE_VISIBLE_HTML_LAYER_PINS_FILE);
  const pins = JSON.parse(pinBytes);
  const bytes = Object.fromEntries(Object.entries(INPUTS).map(([name, file]) => [name, fs.readFileSync(file)]));
  for (const name of Object.keys(INPUTS)) {
    if (sha256(bytes[name]) !== pins[name]) fail("INPUT_CHANGED", name);
  }
  const closure = JSON.parse(bytes.closure);
  if (closure.closureSha256 !== sha256(JSON.stringify(closure.files)) || closure.fileCount !== closure.files.length
    || !bytes.interpreter.toString("utf8").includes(`closureSha256: "${closure.closureSha256}"`)) {
    fail("CLOSURE_INVALID");
  }
  return { pins, pinsSha256: sha256(pinBytes), bytes, closure };
}

/**
 * Apply the layer to `runtimeRoot` (which must carry the rendered reader), copying the parser
 * closure from `nodeModules` (the application's lockfile install), then reseal the runtime
 * manifest over the whole tree.
 */
export async function applySourceVisibleHtmlLayer(runtimeRoot, { nodeModules = path.join(ROOT, "node_modules") } = {}) {
  const { pins, pinsSha256, bytes, closure } = readSourceVisibleHtmlLayer();
  for (const [name, relative] of Object.entries(PATCHED)) {
    const file = path.join(runtimeRoot, relative);
    if (sha256(fs.readFileSync(file)) !== pins[name].before) fail("BEFORE_MISMATCH", relative);
    fs.chmodSync(file, 0o600);
  }
  execFileSync("git", ["apply", "-p1", "-"], { cwd: runtimeRoot, input: bytes.patch, stdio: ["pipe", "pipe", "pipe"] });
  for (const [name, relative] of Object.entries(PATCHED)) {
    if (sha256(fs.readFileSync(path.join(runtimeRoot, relative))) !== pins[name].after) fail("AFTER_MISMATCH", relative);
  }
  fs.writeFileSync(path.join(runtimeRoot, INTERPRETER), bytes.interpreter, { flag: "wx", mode: 0o600 });
  for (const { name } of closure.packages) {
    if (fs.existsSync(path.join(runtimeRoot, "node_modules", name))) fail("CLOSURE_TARGET_EXISTS", name);
  }
  for (const file of closure.files) {
    if (!fs.existsSync(path.join(nodeModules, file.path))) fail("CLOSURE_SOURCE_MISSING", file.path);
    const content = fs.readFileSync(path.join(nodeModules, file.path));
    if (sha256(content) !== file.sha256) fail("CLOSURE_SOURCE_MISMATCH", file.path);
    const target = path.join(runtimeRoot, "node_modules", file.path);
    fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
    fs.writeFileSync(target, content, { flag: "wx", mode: 0o600 });
  }
  const verifierBytes = fs.readFileSync(path.join(runtimeRoot, "lib/runtime-package-integrity.mjs"));
  const verifier = await import("data:text/javascript;base64," + verifierBytes.toString("base64"));
  const manifestPath = path.join(runtimeRoot, MANIFEST);
  fs.chmodSync(manifestPath, 0o600);
  const manifest = verifier.buildRuntimePackageManifest(runtimeRoot);
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
  return Object.freeze({ pinsSha256, readerSha256: pins.reader.after, recordControlSha256: pins.recordControl.after,
    interpreterSha256: pins.interpreter,
    closureSha256: closure.closureSha256, manifestRootHash: manifest.rootHash });
}
