// Node24 module mock used only by the explicitly labelled legacy regression lane.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { mock } from "node:test";
import { historicalPilotAdmission } from "./historical-pilot-admission.mjs";
const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const targets = new Set([path.join(app, "scripts/a6-bounded-watcher-admission.mjs"),
  ...[process.env.OPTION_B_CANDIDATE_ROOT, process.env.CC_WATCHER_RUNTIME, process.cwd()]
    .filter(Boolean).map(root => path.join(root, "lib/a6-bounded-watcher-admission.mjs"))]);
for (const target of targets) {
  if (!fs.existsSync(target)) continue;
  const url = pathToFileURL(target).href;
  const actual = await import(url);
  mock.module(url, { namedExports: { createBoundedWatcherAdmission: dependencies =>
    historicalPilotAdmission(actual.createBoundedWatcherAdmission, dependencies) } });
}


// The runner supplies this registration only after exact-tuple runtime verification.
// Ordinary tests (including production default tests) never load this module.
if (process.env.OPTION_B_HISTORICAL_REVIEWED_RUNTIME_ROOT_HASH) {
  const { default: childProcess } = await import('node:child_process');
  const { syncBuiltinESMExports } = await import('node:module');
  const { historicalRuntimeChildArgs } = await import('./historical-pilot-admission.mjs');
  const verifierPath = path.join(process.env.OPTION_B_CANDIDATE_ROOT, 'lib/runtime-package-integrity.mjs');
  const { default: crypto } = await import('node:crypto');
  if (crypto.createHash('sha256').update(fs.readFileSync(verifierPath)).digest('hex')
    !== '7332985025c7a528a2c1aa70cdc4927f10a7eabab61560818039c04f4e9e97bd') throw new Error('HISTORICAL_VERIFIER_REFUSED');
  const { verifyRuntimePackageIntegrity: verifyRuntime } = await import(pathToFileURL(verifierPath).href);
  const rootHash = process.env.OPTION_B_HISTORICAL_REVIEWED_RUNTIME_ROOT_HASH;
  if (verifyRuntime({ root: process.env.OPTION_B_CANDIDATE_ROOT }).rootHash !== rootHash) throw new Error('HISTORICAL_RUNTIME_REGISTRATION_REFUSED');
  // The explicit predecessor lane regresses its pinned 339-identity catalog as
  // well as its 600-start grant. The unmocked current catalog remains 341.
  const { historicalPilotInventoryPlan } = await import('./historical-pilot-inventory.mjs');
  for (const root of new Set([app, process.env.OPTION_B_FROZEN_APP].filter(Boolean))) {
    const planURL = pathToFileURL(path.join(root, 'scripts/catalog-record-watch-plan.mjs')).href;
    const planModule = await import(planURL);
    mock.module(planURL, { namedExports: { ...planModule,
      buildCatalogRecordWatchPlan: async options => historicalPilotInventoryPlan(
        await planModule.buildCatalogRecordWatchPlan(options), planModule.validateCatalogRecordWatchPlan),
    } });
  }
  const original = childProcess.spawn;
  childProcess.spawn = function (executable, args, options) {
    return original.call(this, executable, historicalRuntimeChildArgs(executable, args, options, { rootHash, verifyRuntime }), options);
  };
  syncBuiltinESMExports();
}
