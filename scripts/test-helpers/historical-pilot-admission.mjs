// Explicit predecessor-600 regression only. Never loaded by a production entrypoint.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { sha256Canonical } from "../catalog-maintenance-adapter-contracts.mjs";
import { a6PilotScopeNameForRecords, a6PilotScope } from "../../shared/a6PilotScopes.js";
import { APPROVED_ACQUISITION_LEDGER, resolveApprovedLedgerGrant } from "../acquisition-approved-extension.mjs";
const PREFIX = "7595f1ca65b4f5dbbc4b2576e4810d4e0146f2b634264f5e70f1471efcf87525";
export function historicalPilotAdmission(factory, dependencies) {
  let current;
  const admission = factory({ ...dependencies, resolveGrant(bytes, options) {
    if (!current) throw new Error("HISTORICAL_FIXTURE_CONTEXT_REQUIRED");
    let end = 0;
    for (let i = 0; i < 429; i++) { end = bytes.indexOf(10, end) + 1; if (!end) break; }
    if (!end || crypto.createHash("sha256").update(bytes.subarray(0, end)).digest("hex") !== PREFIX) {
      throw new Error("HISTORICAL_FIXTURE_PREFIX_REFUSED");
    }
    return resolveApprovedLedgerGrant(bytes, { ...options, successors: [] });
  } });
  return { ...admission, admitBoundedWatcherStart(input) {
    if (path.resolve(input.ledgerPath) === APPROVED_ACQUISITION_LEDGER) throw new Error("HISTORICAL_FIXTURE_AUTHORITY_REFUSED");
    const resolved = fs.realpathSync(input.ledgerPath);
    if (input.qualification !== true || resolved === APPROVED_ACQUISITION_LEDGER
      || !resolved.startsWith(fs.realpathSync(os.tmpdir()) + path.sep)
      || !resolved.split(path.sep).some(part => part.startsWith("bounded-offline-"))
      || (input.allocation && (input.allocation.schemaVersion !== 2 || input.allocation.globalCeiling !== 600))) {
      throw new Error("HISTORICAL_FIXTURE_AUTHORITY_REFUSED: signed allocation is required outside historical qualification");
    }
    current = input;
    try { return admission.admitBoundedWatcherStart(input); } finally { current = null; }
  } };
}

// Only owned regression test callsites opt their Node child into this lane.
export function historicalPilotNodeArgs(args) {
  const preload = new URL("./historical-pilot-preload.mjs", import.meta.url).pathname;
  const explicitPreload = process.execArgv.some((arg, index) => arg === "--import"
    && path.resolve(process.execArgv[index + 1] || "") === preload);
  return explicitPreload && process.execArgv.includes("--experimental-test-module-mocks")
    ? ["--experimental-test-module-mocks", "--import", new URL("./historical-pilot-preload.mjs", import.meta.url).pathname, ...args]
    : args;
}

// Returns the same args for every nonmatching process; caller options/callbacks stay untouched.
export function historicalRuntimeChildArgs(executable, args, options, { rootHash, verifyRuntime }) {
  if (executable !== process.execPath || !Array.isArray(args) || typeof args[0] !== 'string') return args;
  try {
    const script = path.resolve(options?.cwd || process.cwd(), args[0]);
    if (fs.realpathSync(script) !== script) return args;
    const root = path.basename(script) === 'run.mjs' ? path.dirname(script)
      : path.basename(script) === 'run-bounded-pilot.mjs' && path.basename(path.dirname(script)) === 'tools'
        ? path.dirname(path.dirname(script)) : null;
    if (!root || fs.realpathSync(root) !== root || verifyRuntime({ root }).rootHash !== rootHash) return args;
    const env = options?.env || process.env;
    const file = env.CATALOG_BOUNDED_PILOT_AUTHORIZATION_PATH;
    if (!file || fs.realpathSync(file) !== path.resolve(file)) return args;
    const authority = JSON.parse(fs.readFileSync(file));
    const ledger = fs.realpathSync(authority.ledgerPath);
    if (authority.mode !== 'OFFLINE_QUALIFICATION' || ![2, 3].includes(authority.schemaVersion)
      || (authority.schemaVersion === 3 && (authority.allocation?.schemaVersion !== 2 || authority.allocation.globalCeiling !== 600))
      || ledger === APPROVED_ACQUISITION_LEDGER || !ledger.startsWith(fs.realpathSync(os.tmpdir()) + path.sep)
      || !ledger.split(path.sep).some(part => part.startsWith('bounded-offline-'))) return args;
    const bytes = fs.readFileSync(ledger); let end = 0;
    for (let i = 0; i < 429; i++) { end = bytes.indexOf(10, end) + 1; if (!end) return args; }
    if (crypto.createHash('sha256').update(bytes.subarray(0, end)).digest('hex') !== PREFIX) return args;
    return ['--experimental-test-module-mocks', '--import', new URL('./historical-pilot-preload.mjs', import.meta.url).pathname, ...args];
  } catch { return args; }
}

export function isQualifiedHistoricalManifest(manifest) {
  const { manifestDigest, ...body } = manifest;
  const scope = a6PilotScopeNameForRecords(manifest.selectedRecords?.map(row => row.recordId) || []);
  const tuple = scope === 'EXACT_TEN_RECORD_CAPTURE'
    ? ['3114a59c881d37cdc1ac5c80d6d3889d026c71f3befd2be1c29cd64fe6f01fe7', 431, '8e92a932c4e795b78884d17fd7dd6f99404d07cf1f020bc2d9f1ca5ff8794519']
    : scope === 'EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY'
      ? ['e2979694d1a2e6f3909ce168adc0005f8a69c25d0984947cdc7fed85ed58e9d0', 453, '3600cc290dba6567dfcb4d2eec27c7c2366201f3279eed7dbaa5f849b7683134'] : null;
  return Boolean(tuple && manifestDigest === tuple[0] && sha256Canonical(body) === manifestDigest
    && manifest.accounting?.baselineStarts === tuple[1] && manifest.accounting.baselineLedgerHash === tuple[2]
    && manifest.accounting.cumulativeCeiling === 600
    && manifest.selectedRecords.length === a6PilotScope(scope).recordIds.length);
}
