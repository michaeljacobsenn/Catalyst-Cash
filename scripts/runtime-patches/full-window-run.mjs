// Fixed original FULL profile; its producer lineage starts at native transport 23e3ec.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const HERE = path.dirname(fileURLToPath(import.meta.url));
const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
export const FULL_WINDOW_CONTEXT = `import { AsyncLocalStorage } from "node:async_hooks";
const context = new AsyncLocalStorage();
let sourceEntry = null, scopedReservation = null;
const reservations = new WeakMap();
export function installScopedReservation(reserve) {
  if (scopedReservation || typeof reserve !== "function") throw new Error("SCOPED_WINDOW_CONTEXT_REFUSED");
  scopedReservation = reserve;
}
export function reserveScopedWindowStart(campaign, input) {
  const current = context.getStore();
  if (!current || !scopedReservation) throw new Error("SCOPED_WINDOW_CONTEXT_REQUIRED");
  const cumulative = scopedReservation(current.identity, campaign, input);
  const token = Object.freeze({});
  reservations.set(token, { cumulative, identity: current.identity, spent: false });
  return token;
}
export function withScopedDispatch(token, operation) {
  const current = context.getStore(), reserved = reservations.get(token);
  if (!current || !reserved || reserved.identity !== current.identity || reserved.spent || current.dispatch)
    throw new Error("SCOPED_WINDOW_RESERVATION_REQUIRED");
  current.dispatch = token;
  return Promise.resolve().then(operation).finally(() => { current.dispatch = null; });
}
export function consumeScopedReservation(url, sourceId, attemptId) {
  const current = context.getStore(), reserved = reservations.get(current?.dispatch);
  const request = reserved?.cumulative?.request;
  if (!current || !reserved || reserved.identity !== current.identity || reserved.spent
    || request.url !== url || request.sourceId !== sourceId || request.attemptId !== attemptId)
    throw new Error("SCOPED_WINDOW_RESERVATION_REQUIRED");
  reserved.spent = true;
  return reserved.cumulative;
}
export let nativeCatalogLedger = null;
export function installFullWindow({ CatalogLedger, source }) {
  if (sourceEntry || typeof CatalogLedger !== "function" || typeof source !== "function") throw new Error("FULL_WINDOW_CONTEXT_REFUSED");
  nativeCatalogLedger = CatalogLedger; sourceEntry = source;
}
export function fullWindowSource(args, operation) {
  if (!sourceEntry || context.getStore()) throw new Error("FULL_WINDOW_CONTEXT_REQUIRED");
  const nativeScheduler = args[4];
  if (nativeScheduler != null && typeof nativeScheduler !== "function") throw new Error("FULL_WINDOW_NATIVE_SCHEDULER_REFUSED");
  return sourceEntry(args, (identity, scheduler, confirm) => {
    // Preserve the original host queue and its clock observations. The finite
    // writer charges inside that queue before the original operation can resolve DNS.
    const dispatch = nativeScheduler == null ? scheduler : (hostname, request, metadata) =>
      nativeScheduler(hostname, () => scheduler(hostname, request, metadata), metadata);
    return context.run({ identity, confirm }, () => operation(dispatch));
  });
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
  } else if (name === "lib/bounded-campaign.mjs") {
    replace("import { admitBoundedWatcherStart } from './acquisition-grant-ledger.mjs';",
      "import { reserveScopedWindowStart } from './full-window-context.mjs';");
    replace("        admitBoundedWatcherStart({ ledgerPath:", "        reserveScopedWindowStart(campaign, { ledgerPath:");
    replace("import { validateA6PilotAllocation } from './a6-pilot-allocation.mjs';",
      "import { validateA6PilotAllocation } from './a6-pilot-allocation.mjs';\nimport { A6_FRESHNESS_CAPACITY } from './a6-freshness-capacity.mjs';");
    replace("  const ledger = fs.realpathSync(authority.ledgerPath), stat = fs.statSync(ledger);",
      "  if (!offline || authority.schemaVersion !== 3 || ![4, 5, 6].includes(authority.allocation?.schemaVersion)\n"
      + "    || authority.ledgerPath !== A6_FRESHNESS_CAPACITY.ledgerPath\n"
      + "    || authority.allocation.ledgerPath !== authority.ledgerPath) fail('FIXED_TEST_CANONICAL_LEDGER_REQUIRED');\n"
      + "  const ledger = fs.realpathSync(path.join(path.dirname(file), 'TEST-acquisition-ledger.jsonl')), stat = fs.statSync(ledger);");
  } else if (name === "lib/request-admission.mjs") {
    replace('import { isCampaignAuthority } from "./bounded-campaign.mjs";',
      'import { isCampaignAuthority } from "./bounded-campaign.mjs";\nimport { consumeScopedReservation } from "./full-window-context.mjs";');
    replace('campaign.admit({ sourceId, url, attemptId })', 'consumeScopedReservation(url, sourceId, attemptId)');
  } else throw new Error("FULL_WINDOW_TRANSFORM_FILE");
  const bytes = Buffer.from(text);
  if (hash(bytes) !== pins.files[name].after) throw new Error("FULL_WINDOW_OUTPUT_DRIFT");
  return bytes;
}
