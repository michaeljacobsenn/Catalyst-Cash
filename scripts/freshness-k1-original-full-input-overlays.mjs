// Fixed TEST overlays preserve original lexical values and declare changed executed bytes.
// This data-only builder cannot launch a child or grant execution authority.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
const sha = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const refused = () => { throw new Error("K1_FIXED_INPUT_OVERLAY_REFUSED"); };
const OBSERVER = new URL("./freshness-k1-original-full-preload.mjs", import.meta.url);
const MECHANICS = new URL("./freshness-k1-original-full-mechanics.mjs", import.meta.url);
import { originalFullMechanicalInput, ORIGINAL_FULL_MECHANICAL_PINS as PINS } from "./freshness-k1-original-full-mechanics.mjs";
/** Six exact original files only. No supplied transformation, path, callback, workload or execution authority. */
export function originalFullTestInputOverlay(relativePath, bytes) {
  if (arguments.length !== 2 || typeof relativePath !== "string" || !Object.hasOwn(PINS, relativePath) || !Buffer.isBuffer(bytes)
    || sha(bytes) !== PINS[relativePath]) refused();
  let text = originalFullMechanicalInput(relativePath, bytes);
  const imported = 'import { observeK1OriginalFullInput as _k1FullInput' + (relativePath === "run.mjs" ? ', pauseK1OriginalFullRetention' : '')
    + ' } from ' + JSON.stringify(OBSERVER.href) + ';\n';
  if (relativePath === "run.mjs") {
    if (!text.startsWith("#!/usr/bin/env node\n")) refused();
    text = "#!/usr/bin/env node\n" + imported + text.slice("#!/usr/bin/env node\n".length);
  } else text = imported + text;
  const executing = Buffer.from(text);
  return Object.freeze({ bytes: executing, descriptor: Object.freeze({
    domain: "ORIGINAL_FULL_LEXICAL_INPUT_TEST_ONLY", relativePath, atRestSha256: sha(bytes), executingTestSha256: sha(executing),
    overlayBuilderSha256: sha(fs.readFileSync(new URL(import.meta.url))), mechanicsModuleSha256: sha(fs.readFileSync(MECHANICS)), observerModuleSha256: sha(fs.readFileSync(OBSERVER)),
    executionAuthority: false, counted: false,
  }) });
}

/** The complete fixed package; no caller-supplied descriptors, transforms or optional modules. */
export function originalFullTestInputOverlayPackage(runtimeRoot) {
  if (arguments.length !== 1 || typeof runtimeRoot !== "string" || path.resolve(runtimeRoot) !== runtimeRoot
    || fs.realpathSync(runtimeRoot) !== runtimeRoot) refused();
  const modules = Object.entries(PINS).map(([relativePath]) => {
    const original = fs.readFileSync(path.join(runtimeRoot, relativePath));
    const overlay = originalFullTestInputOverlay(relativePath, original);
    return Object.freeze({ relativePath, original, bytes: overlay.bytes, descriptor: overlay.descriptor });
  });
  const descriptor = Object.freeze({ domain: "ORIGINAL_FULL_SIX_MODULE_INPUT_TEST_ONLY",
    overlayBuilderSha256: sha(fs.readFileSync(new URL(import.meta.url))), mechanicsModuleSha256: sha(fs.readFileSync(MECHANICS)),
    observerModuleSha256: sha(fs.readFileSync(OBSERVER)),
    inputContractSha256: sha(fs.readFileSync(new URL("./freshness-k1-original-full-input-contract.mjs", import.meta.url))),
    modules: Object.freeze(modules.map(({ descriptor: item }) => Object.freeze({ relativePath: item.relativePath,
      atRestSha256: item.atRestSha256, executingTestSha256: item.executingTestSha256 }))), executionAuthority: false, counted: false });
  if (modules.some(item => item.descriptor.mechanicsModuleSha256 !== descriptor.mechanicsModuleSha256
    || item.descriptor.overlayBuilderSha256 !== descriptor.overlayBuilderSha256
    || item.descriptor.observerModuleSha256 !== descriptor.observerModuleSha256)) refused();
  return Object.freeze({ modules: Object.freeze(modules), descriptor });
}
