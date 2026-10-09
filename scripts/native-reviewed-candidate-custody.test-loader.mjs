import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ALLOWED_ENTRIES = new Set([path.join(ROOT, "scripts/bounded-native-intake.test.mjs")]);
const COMPILER_URL = pathToFileURL(fs.realpathSync(path.join(ROOT, "scripts/rewards-native-record-consumer-compiler.mjs"))).href;
const TEST_ADAPTER_URL = pathToFileURL(fs.realpathSync(path.join(ROOT, "scripts/native-reviewed-candidate-custody.test-adapter.mjs"))).href;
let enabled = false;

function fail() { throw new TypeError("native custody test loader entrypoint refused"); }
export async function initialize({ entrypoint } = {}) {
  try {
    const canonicalEntrypoint = fs.realpathSync(entrypoint);
    if (!ALLOWED_ENTRIES.has(canonicalEntrypoint)) fail();
    enabled = true;
  } catch { fail(); }
}
export async function resolve(specifier, context, nextResolve) {
  if (enabled && specifier === "./native-reviewed-candidate-custody.mjs" && context.parentURL === COMPILER_URL) {
    return { url: TEST_ADAPTER_URL, shortCircuit: true };
  }
  return nextResolve(specifier, context);
}
