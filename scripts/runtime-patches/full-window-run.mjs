// Fixed original FULL profile; its producer lineage starts at native transport 23e3ec.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const HERE = path.dirname(fileURLToPath(import.meta.url));
const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
export const FULL_WINDOW_CONTEXT = `import { AsyncLocalStorage } from "node:async_hooks";
const context = new AsyncLocalStorage();
let sourceEntry = null;
export let nativeCatalogLedger = null;
export function installFullWindow({ CatalogLedger, source }) {
  if (sourceEntry || typeof CatalogLedger !== "function" || typeof source !== "function") throw new Error("FULL_WINDOW_CONTEXT_REFUSED");
  nativeCatalogLedger = CatalogLedger; sourceEntry = source;
}
export function fullWindowSource(args, operation) {
  if (!sourceEntry || context.getStore()) throw new Error("FULL_WINDOW_CONTEXT_REQUIRED");
  return sourceEntry(args, (identity, scheduler, confirm) => context.run({ identity, confirm }, () => operation(scheduler)));
}
export function currentFullIdentity() { return context.getStore()?.identity || null; }
export function fullWindowPass(pass) {
  const current = context.getStore();
  if (!current || !["FIRST_PASS", "CONFIRMATION_PASS"].includes(pass)) throw new Error("FULL_WINDOW_CONTEXT_REQUIRED");
  if (pass === "CONFIRMATION_PASS") return current.confirm(pass);
}
`;
export function fullWindowTransform(name, original) {
  const pins = JSON.parse(fs.readFileSync(path.join(HERE, "full-window-run.pins.json")));
  if (hash(original) !== pins.files[name]?.before) throw new Error("FULL_WINDOW_NATIVE_INPUT_REQUIRED:" + name);
  let text = original.toString("utf8");
  const replace = (before, after) => {
    if (text.split(before).length !== 2) throw new Error("FULL_WINDOW_TRANSFORM_ANCHOR:" + name);
    text = text.replace(before, after);
  };
  if (name === "run.mjs") {
    replace('  CatalogLedger,\n', '');
    replace('const HERE = path.dirname(fileURLToPath(import.meta.url));',
      'import { fullWindowSource, fullWindowPass, nativeCatalogLedger as CatalogLedger } from "./lib/full-window-context.mjs";\nconst HERE = path.dirname(fileURLToPath(import.meta.url));');
    replace('export async function observeSource(', 'async function observeFullSource(');
    replace('  let firstDocuments = await collectDocuments(source, requestScheduler, conditionalCache);',
      '  fullWindowPass("FIRST_PASS");\n  let firstDocuments = await collectDocuments(source, requestScheduler, null);');
    replace('      confirmationDocuments = await collectDocuments(source, requestScheduler, null);',
      '      await fullWindowPass("CONFIRMATION_PASS");\n      confirmationDocuments = await collectDocuments(source, requestScheduler, null);');
    text += '\nexport async function observeSource(...args) {\n  return fullWindowSource(args, scheduler => observeFullSource(...args.slice(0, 4), scheduler, ...args.slice(5)));\n}\n';
  } else if (name === "lib/secure-transport.mjs") {
    replace('import https from "node:https";', 'import https from "node:https";\nimport { currentFullIdentity } from "./full-window-context.mjs";');
    replace('await requestScheduler(hostname, runAttempt, { deadlineAt })',
      'await requestScheduler(hostname, runAttempt, { deadlineAt, registrationUrl: cacheKey })');
    replace('      protocol: "https:",', '      agent: false,\n      rejectUnauthorized: true,\n      protocol: "https:",');
    replace('maximumAttempts: Math.min(retryOptions.maximumAttempts ?? 4, 4)', 'maximumAttempts: 1');
    replace('  if (redirectCount > MAX_REDIRECTS) throw new Error("FETCH_REDIRECT_LIMIT");',
      '  if (!currentFullIdentity()) throw new Error("FULL_WINDOW_CONTEXT_REQUIRED");\n  if (redirectCount > 1) throw new Error("FETCH_REDIRECT_LIMIT");\n  if (conditionalCache !== null || maximumBytes !== MAX_RESPONSE_BYTES) throw new Error("FULL_WINDOW_FIXED_PROFILE_REQUIRED");\n  retryOptions = { ...retryOptions, maximumAttempts: 1 };');
  } else throw new Error("FULL_WINDOW_TRANSFORM_FILE");
  const bytes = Buffer.from(text);
  if (hash(bytes) !== pins.files[name].after) throw new Error("FULL_WINDOW_OUTPUT_DRIFT");
  return bytes;
}

