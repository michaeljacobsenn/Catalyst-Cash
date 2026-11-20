#!/usr/bin/env node
// The production command for L3b (G2): prepare, or re-bootstrap, the pilot state root.
//
//   node scripts/freshness-pilot-state-root-command.mjs prepare --renewal-root=<dir> --stage=<inactive stage dir>
//   node scripts/freshness-pilot-state-root-command.mjs prepare --renewal-root=<dir> --stage=<dir> --rebootstrap
//
// Until now `prepareScopedPilotStateRoot` had only a test caller (the exact lane's fixture). This
// composes the reviewed pieces exactly as that caller does, with production inputs:
//
//   - every path comes from the one protected descriptor the environment itself binds
//     (`<renewal root>/pilot-environment.json`), so the root prepared here is the root the
//     renewal and the daily cycle later open, never a second one;
//   - the checkout this command runs from must be exactly the descriptor's snapshot (the loader's
//     tuple check), because the bootstrap's catalog plan is built from it;
//   - the inactive stage (`--stage`, before cutover) must verify through the selector module the
//     descriptor names, and its candidate runtime must be the descriptor's runtime: the runtime
//     modules and the runtime children all come from that staged runtime, never from this checkout;
//   - the bootstrap release is built from the stage's own manifest and written, fresh and 0700,
//     beside the anchors inside the pilot state root;
//   - the registered sources must already be exactly the cohort's (G1 registers them first), and
//     they are the only sources the preparation keeps, so a later FULL anchor capture can only
//     reach the cohort's hosts.
//
// It acquires nothing and signs nothing. A refusal names its code and happens before anything
// is written. `--rebootstrap` is the same sequence on a root that already has a registered
// release (the "every ≤ 7 days" item); a plain `prepare` refuses a root that has one.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { CHECKOUT_ROOT, verifyInstalledDependencies } from "./freshness-pilot-environment-loader.mjs";
import { captureExactInputs } from "./freshness-exact-tuple.mjs";
import {
  readPilotEnvironmentDescriptor, registeredSources, sourceForRecord, trustPolicies,
} from "./freshness-pilot-environment.mjs";
import { verifyRuntime } from "./option-b-installation-contract.mjs";
import { buildPilotBootstrapRecordRelease, pilotGuidance } from "./freshness-pilot-bootstrap.mjs";
import { writePilotScopedRecordRelease } from "./freshness-pilot-record-release.mjs";
import { buildCatalogRecordWatchPlan } from "./catalog-record-watch-plan.mjs";
import { assertIsolatedFromFullCustody, PREPARATION_STEPS, prepareRegistrationBase, prepareScopedPilotStateRoot } from "./freshness-pilot-state-root.mjs";
import { inspectPilotReadonlySelectedContext } from "./freshness-pilot-readonly-selected-context.mjs";
import { inspectPilotReadonlyLogicalState } from "./freshness-pilot-readonly-snapshot.mjs";
import { FULL_RECORD_RELEASE_CUSTODY } from "./freshness-record-release-candidate.mjs";
import { pilotCohortFromManifest } from "./freshness-pilot-plan-projection.mjs";

export const STATE_ROOT_COMMAND_TYPE = "scoped-pilot-state-root-command-receipt";
const CHILD_TIMEOUT_MS = 120_000;

const fail = (code, detail) => {
  throw Object.assign(new TypeError("pilot state root command: " + code + (detail ? ": " + detail : "")), { code });
};
const message = (error) => String(error?.message || error).slice(0, 400);
const within = (child, parent) => {
  const relative = path.relative(parent, child);
  return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);
};
const runtimeImport = (root, name) => import(pathToFileURL(path.join(root, name)).href);

/** The production dependencies; tests replace them one at a time. */
export const PRODUCTION_DEPENDENCIES = Object.freeze({
  readDescriptor: readPilotEnvironmentDescriptor,
  checkoutRoot: CHECKOUT_ROOT,
  verifyCheckout(root, commit, { allowGenerated = false } = {}) {
    captureExactInputs(root, commit, { generated: allowGenerated });
    verifyInstalledDependencies(root);
  },
  async verifyStage(selectorModule, selectionRoot) {
    const selector = await import(pathToFileURL(selectorModule).href);
    if (typeof selector.verifyExecutableSelection !== "function") fail("PILOT_SELECTOR_MODULE_INVALID");
    return selector.verifyExecutableSelection(selectionRoot);
  },
  verifyRuntime,
  runtimeImport,
  buildAppPlan: ({ root, generatedAt }) => buildCatalogRecordWatchPlan({ root, generatedAt }),
  spawn: (args, options) => spawnSync(process.execPath, args, { ...options, encoding: "utf8", timeout: CHILD_TIMEOUT_MS }),
  buildBootstrap: buildPilotBootstrapRecordRelease,
  writeRelease: writePilotScopedRecordRelease,
  prepare: prepareScopedPilotStateRoot,
  prepareBase: prepareRegistrationBase,
  fullCustody: FULL_RECORD_RELEASE_CUSTODY,
});

/**
 * Prepare (or re-bootstrap) the pilot state root the descriptor names. Returns the receipt.
 */
export function runPilotStateRootPreparation(input) {
  return prepareStateRoot(input);
}

/** The fixed window-zero entry consumes the dated G2 operation once. */
export async function runWindowZeroStateRootPreparation({ renewalRoot, stageDirectory }) {
  const { claimWindowZeroG2 } = await import("./freshness-pilot-window-zero-permit.mjs");
  const claim = await claimWindowZeroG2({ root: renewalRoot, stageDirectory });
  const preparation = await prepareStateRoot({ renewalRoot, stageDirectory }, claim);
  const registeredRoot = await inspectPreparedWindowZeroRoot(claim.preflight, preparation);
  claim.finish(preparation, registeredRoot);
  return preparation;
}

/** Native readback of the G2 facts. The original database remains closed. */
export async function inspectPreparedWindowZeroRoot(preflight, preparation) {
  const { bindings, stage } = preflight;
  const descriptor = readPilotEnvironmentDescriptor(bindings.renewalRoot);
  if (descriptor.descriptorSha256 !== bindings.descriptorSha256 || descriptor.stateRoot !== bindings.stateRoot
    || preparation?.type !== STATE_ROOT_COMMAND_TYPE || preparation.mode !== "PREPARE"
    || preparation.descriptorSha256 !== descriptor.descriptorSha256 || preparation.stateRoot !== descriptor.stateRoot
    || preparation.appSnapshotCommit !== descriptor.appSnapshotCommit
    || preparation.runtimeRootHash !== descriptor.runtime.rootHash || preparation.selectionHash !== stage.selectionHash
    || preparation.manifestDigest !== stage.manifestDigest || preparation.acquisition !== "NONE" || preparation.signatures !== "NONE"
    || preparation.registeredRecordRelease?.ready !== true
    || JSON.stringify(preparation.steps) !== JSON.stringify(PREPARATION_STEPS)) fail("WINDOW_ZERO_G2_RECEIPT_MISMATCH");
  const stateRoot = descriptor.stateRoot;
  const assertUnlocked = () => {
    if (fs.lstatSync(path.join(stateRoot, ".run-lock"), { throwIfNoEntry: false }))
      fail("WINDOW_ZERO_G2_STATE_BUSY");
  };
  assertUnlocked();
  const logical = await inspectPilotReadonlyLogicalState(stateRoot);
  if (logical.logicalState.tables.find(table => table.name === "attempts")?.rows.length !== 0)
    fail("WINDOW_ZERO_G2_STATE_NOT_INITIAL");
  const native = await inspectPilotReadonlySelectedContext({
    stateRoot, nativeRuntimeRoot: path.join(stage.directory, "native-verifier"),
    watcherRuntimePackageRootHash: descriptor.runtime.rootHash, ...trustPolicies(descriptor.watcherEnvironment),
  });
  const { registration, selected, databaseSnapshot } = native;
  const initialDb = logical.databaseSnapshot;
  if (databaseSnapshot.databaseSha256 !== initialDb.databaseSha256 || databaseSnapshot.walSha256 !== initialDb.walSha256
    || registration.recordDenominator !== 341 || registration.releaseId !== preparation.bootstrap?.releaseId
    || registration.bundleCanonicalHash !== preparation.bootstrap?.bundleCanonicalHash
    || registration.planCanonicalHash !== preparation.bootstrap?.planCanonicalHash
    || JSON.stringify(selected.map(row => row.recordId).sort()) !== JSON.stringify([...descriptor.cohort.recordIds].sort())
    || JSON.stringify(selected.map(row => row.sourceId).sort()) !== JSON.stringify(preparation.sourceIds))
    fail("WINDOW_ZERO_G2_REGISTRATION_MISMATCH");
  assertUnlocked();
  return { logicalStateSha256: logical.logicalStateSha256, registration, selected };
}

async function prepareStateRoot({ renewalRoot, stageDirectory, rebootstrap = false, now = new Date(),
  allowGenerated = false, dependencies = {} }, windowZero = null) {
  const d = { ...PRODUCTION_DEPENDENCIES, ...dependencies };
  if (typeof renewalRoot !== "string" || !path.isAbsolute(renewalRoot)) fail("STATE_ROOT_USAGE", "--renewal-root=<absolute dir>");
  if (typeof stageDirectory !== "string" || !path.isAbsolute(stageDirectory)) fail("STATE_ROOT_USAGE", "--stage=<absolute dir>");
  const descriptor = d.readDescriptor(renewalRoot);

  // 1 — this checkout is exactly the snapshot the bootstrap plan is built from. (The runtime's own
  // app checkout, `runtime.applicationCheckout`, may be another directory at the same commit; the
  // environment bind checks it when the day runs.)
  let checkout;
  try { checkout = fs.realpathSync(d.checkoutRoot); } catch { fail("PILOT_CHECKOUT_NOT_SNAPSHOT", "the checkout is unreadable"); }
  const applicationRoot = windowZero ? descriptor.runtime.applicationCheckout : checkout;
  try {
    if (windowZero) {
      const { bindings } = windowZero.preflight;
      if (descriptor.descriptorSha256 !== bindings.descriptorSha256
        || windowZero.preflight.stage.directory !== stageDirectory) fail("WINDOW_ZERO_G2_BINDING_CHANGED");
      d.verifyCheckout(checkout, bindings.implementationCommit);
      captureExactInputs(applicationRoot, descriptor.appSnapshotCommit);
    } else d.verifyCheckout(checkout, descriptor.appSnapshotCommit, { allowGenerated });
  }
  catch (error) { fail("PILOT_CHECKOUT_NOT_SNAPSHOT", message(error)); }
  if (!fs.existsSync(descriptor.runtime.applicationCheckout)) fail("PILOT_APPLICATION_CHECKOUT_MISSING", descriptor.runtime.applicationCheckout);

  // 2 — the inactive stage verifies, and its candidate runtime is the descriptor's runtime.
  let stage;
  try { stage = windowZero ? windowZero.preflight.stage : await d.verifyStage(descriptor.scopedRun.selectorModule, stageDirectory); }
  catch (error) { fail("PILOT_STAGE_UNVERIFIED", message(error)); }
  if (stage?.candidate?.rootHash !== descriptor.runtime.rootHash) {
    fail("PILOT_RUNTIME_NOT_STAGED", "the descriptor's runtime is not the stage's candidate runtime");
  }
  if (stage?.app?.applicationSnapshotCommit !== descriptor.appSnapshotCommit) {
    fail("PILOT_RUNTIME_NOT_STAGED", "the stage was built for another snapshot");
  }
  try { await d.verifyRuntime(descriptor.runtime.root, descriptor.runtime.rootHash); }
  catch (error) { fail("PILOT_RUNTIME_UNVERIFIED", message(error)); }
  let manifest;
  try { manifest = JSON.parse(fs.readFileSync(stage.manifestFile, "utf8")); }
  catch (error) { fail("PILOT_STAGE_MANIFEST_UNREADABLE", message(error)); }
  if (manifest?.manifestDigest !== stage.manifestDigest) fail("PILOT_STAGE_MANIFEST_UNREADABLE", "digest differs from the stage's");
  // G3: the anchor capture's bounded manifest is the stage's own.
  if (descriptor.capture.boundedPilotDigest !== stage.manifestDigest) {
    fail("PILOT_CAPTURE_MANIFEST_NOT_STAGED", "the descriptor's capture manifest is not the stage's manifest");
  }

  // 3 — the pilot state root: isolated from FULL custody, already holding the ledger G1 created.
  assertIsolatedFromFullCustody(descriptor.stateRoot, d.fullCustody);
  const ledgerFile = path.join(descriptor.stateRoot, "catalog-control.sqlite");
  if (!fs.existsSync(ledgerFile)) fail("PILOT_LEDGER_MISSING", "register the cohort sources (G1) before preparing the root");
  const anchorsParent = path.dirname(descriptor.anchors.currentDirectory);
  const bootstrapDirectory = path.join(anchorsParent, "bootstrap-" + now.toISOString().replace(/[:.]/gu, ""));
  if (!within(bootstrapDirectory, descriptor.stateRoot) || within(bootstrapDirectory, descriptor.anchors.currentDirectory)
    || within(bootstrapDirectory, descriptor.anchors.stagingDirectory) || fs.existsSync(bootstrapDirectory)) {
    fail("PILOT_BOOTSTRAP_DIRECTORY_INVALID", bootstrapDirectory);
  }

  const modules = {
    ledger: await d.runtimeImport(descriptor.runtime.root, "lib/runtime-ledger.mjs"),
    control: await d.runtimeImport(descriptor.runtime.root, "lib/control-plane.mjs"),
    governance: await d.runtimeImport(descriptor.runtime.root, "lib/governed-release.mjs"),
    recordControl: await d.runtimeImport(descriptor.runtime.root, "lib/record-control.mjs"),
    boundedCampaign: await d.runtimeImport(descriptor.runtime.root, "lib/bounded-campaign.mjs"),
    reconciliation: await d.runtimeImport(descriptor.runtime.root, "lib/record-denominator-reconciliation.mjs"),
    boundedPilot: await d.runtimeImport(descriptor.runtime.root, "lib/bounded-pilot.mjs"),
    pilotCohort: await d.runtimeImport(descriptor.runtime.root, "lib/pilot-cohort-manifest.mjs"),
  };
  // The bounded manifest as the runtime reads it (digest, canonical form, snapshot, closed cohort).
  let boundedPilot;
  try {
    boundedPilot = modules.boundedPilot.readBoundedPilotManifest(descriptor.capture.boundedPilotManifest,
      descriptor.capture.boundedPilotDigest, descriptor.appSnapshotCommit);
  } catch (error) { fail("PILOT_CAPTURE_MANIFEST_UNVERIFIED", message(error)); }
  // 4 — the guidance the descriptor pins is the guidance the bootstrap will declare. It depends
  // on nothing but the staged runtime's canonical hash, so a mismatch is refused before any write
  // and names the values to pin.
  const guidance = pilotGuidance(modules.control.hashJson);
  if (descriptor.guidance.contractVersion !== guidance.contractVersion
    || descriptor.guidance.controlContractHash !== guidance.controlContractHash
    || descriptor.guidance.enforcementBundleHash !== guidance.enforcementBundleHash) {
    fail("PILOT_GUIDANCE_MISMATCH", "pin " + JSON.stringify(guidance) + " in pilot-environment.json guidance");
  }

  let ledger;
  windowZero?.recheck();
  try {
    ({ ledger } = modules.ledger.openVerifiedRuntimeLedger(ledgerFile, { runtimePackageRoot: descriptor.runtime.root,
      ledgerOptions: trustPolicies(descriptor.watcherEnvironment) }));
  } catch (error) { fail("PILOT_LEDGER_UNOPENED", message(error)); }
  try {
    // 5 — prepared or not, as the command was asked.
    let registered = null;
    try { registered = modules.recordControl.readRegisteredCatalogRecordWatchPlan(ledger, { now }); } catch { registered = null; }
    if (rebootstrap && registered === null) fail("PILOT_ROOT_NOT_PREPARED", "--rebootstrap needs a root with a registered release");
    if (!rebootstrap && registered !== null) fail("PILOT_ROOT_ALREADY_PREPARED", "use --rebootstrap to re-bootstrap a used root");

    // 6 — the active registered sources are exactly the cohort's: one per cohort record, no other.
    const cohortIds = new Set(descriptor.cohort.recordIds);
    const cohortRecords = pilotCohortFromManifest(manifest);
    if (cohortRecords.length !== cohortIds.size
      || cohortRecords.some((record) => !cohortIds.has(record.recordId))) {
      fail("PILOT_COHORT_NOT_STAGE_SCOPE", "the descriptor's cohort is not the stage manifest's selected records");
    }
    const active = registeredSources(ledger);
    if (active.length === 0) fail("PILOT_SOURCES_NOT_REGISTERED", "register the cohort sources (G1) first");
    const bySource = new Map();
    for (const record of cohortRecords) {
      let source;
      try { source = sourceForRecord(active, record); } catch (error) { fail("PILOT_SOURCES_NOT_REGISTERED", message(error)); }
      bySource.set(source.sourceId, source);
    }
    if (bySource.size !== active.length) {
      fail("PILOT_ACTIVE_SOURCES_NOT_COHORT", `${active.length} active sources, ${bySource.size} named by the cohort`);
    }
    const sources = [...bySource.values()].map((source) => source.definition);

    // 7 — the bootstrap release from the snapshot's catalog plan and the stage's manifest.
    const generatedAt = now.toISOString();
    const appPlan = await d.buildAppPlan({ root: applicationRoot, generatedAt });
    const bootstrap = d.buildBootstrap({ appPlan, manifest, appSnapshotCommit: descriptor.appSnapshotCommit,
      generatedAt, hashJson: modules.control.hashJson,
      reconciliationVersion: modules.reconciliation.RECORD_DENOMINATOR_RECONCILIATION_VERSION });
    windowZero?.recheck();
    const recordReleaseDirectory = d.writeRelease(bootstrapDirectory, bootstrap.release);

    // 8 — the reviewed preparation sequence, its children run from the staged runtime.
    const environment = { PATH: "/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin", HOME: process.env.HOME ?? "",
      ...descriptor.watcherEnvironment, CC_REPO: descriptor.runtime.applicationCheckout, WATCHER_STATE_DIR: descriptor.stateRoot };
    const invoke = (args) => d.spawn(args, { cwd: descriptor.runtime.root, env: environment });
    const preparation = await d.prepare({
      stateRoot: descriptor.stateRoot, runtimeRoot: descriptor.runtime.root, ledger, invoke,
      governance: modules.governance, recordControl: modules.recordControl, boundedCampaign: modules.boundedCampaign,
      releaseBundle: descriptor.governedRelease.bundle, releaseBinding: descriptor.governedRelease.binding,
      recordReleaseDirectory, appSnapshotCommit: descriptor.appSnapshotCommit, fullCustody: d.fullCustody,
      sources, now, maxBundleAgeSeconds: descriptor.governedRelease.maxBundleAgeSeconds,
      pilotCohort: modules.pilotCohort, boundedPilot,
      maxRecordReleaseAgeSeconds: descriptor.anchors.maxRecordReleaseAgeSeconds,
    });
    return Object.freeze({
      schemaVersion: 1, type: STATE_ROOT_COMMAND_TYPE, mode: rebootstrap ? "REBOOTSTRAP" : "PREPARE",
      stateRoot: preparation.stateRoot, appSnapshotCommit: descriptor.appSnapshotCommit, preparedAt: generatedAt,
      selectionHash: stage.selectionHash, runtimeRootHash: descriptor.runtime.rootHash, manifestDigest: stage.manifestDigest,
      descriptorSha256: descriptor.descriptorSha256, sourceIds: [...bySource.keys()].sort(),
      steps: preparation.steps, registeredRecordRelease: preparation.registeredRecordRelease,
      bootstrap: bootstrap.receipt, recordReleaseDirectory,
      // Pin these in pilot-environment.json `guidance` (already equal, or this command refused).
      guidance,
      acquisition: "NONE", signatures: "NONE",
    });
  } finally {
    ledger.close();
  }
}

/**
 * G2a, the governed registration base, as a command (`prepare-base`): the same descriptor, stage and
 * staged runtime as G2, on the pilot root's existing ledger, before any registration. It reads nothing
 * from the checkout (no plan is built), and acquires and signs nothing.
 */
export async function runPilotRegistrationBase({ renewalRoot, stageDirectory, now = new Date(), dependencies = {} }) {
  const d = { ...PRODUCTION_DEPENDENCIES, ...dependencies };
  if (typeof renewalRoot !== "string" || !path.isAbsolute(renewalRoot)) fail("STATE_ROOT_USAGE", "--renewal-root=<absolute dir>");
  if (typeof stageDirectory !== "string" || !path.isAbsolute(stageDirectory)) fail("STATE_ROOT_USAGE", "--stage=<absolute dir>");
  const descriptor = d.readDescriptor(renewalRoot);
  let stage;
  try { stage = await d.verifyStage(descriptor.scopedRun.selectorModule, stageDirectory); }
  catch (error) { fail("PILOT_STAGE_UNVERIFIED", message(error)); }
  if (stage?.candidate?.rootHash !== descriptor.runtime.rootHash || stage?.app?.applicationSnapshotCommit !== descriptor.appSnapshotCommit) {
    fail("PILOT_RUNTIME_NOT_STAGED", "the descriptor's runtime or snapshot is not the stage's");
  }
  try { await d.verifyRuntime(descriptor.runtime.root, descriptor.runtime.rootHash); }
  catch (error) { fail("PILOT_RUNTIME_UNVERIFIED", message(error)); }
  assertIsolatedFromFullCustody(descriptor.stateRoot, d.fullCustody);
  const ledgerFile = path.join(descriptor.stateRoot, "catalog-control.sqlite");
  if (!fs.existsSync(ledgerFile)) fail("PILOT_LEDGER_MISSING", "the pilot state root has no ledger (L3a)");
  const modules = {
    ledger: await d.runtimeImport(descriptor.runtime.root, "lib/runtime-ledger.mjs"),
    control: await d.runtimeImport(descriptor.runtime.root, "lib/control-plane.mjs"),
    governance: await d.runtimeImport(descriptor.runtime.root, "lib/governed-release.mjs"),
  };
  let ledger;
  try {
    ({ ledger } = modules.ledger.openVerifiedRuntimeLedger(ledgerFile, { runtimePackageRoot: descriptor.runtime.root,
      ledgerOptions: trustPolicies(descriptor.watcherEnvironment) }));
  } catch (error) { fail("PILOT_LEDGER_UNOPENED", message(error)); }
  try {
    const environment = { PATH: "/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin", HOME: process.env.HOME ?? "",
      ...descriptor.watcherEnvironment, CC_REPO: descriptor.runtime.applicationCheckout, WATCHER_STATE_DIR: descriptor.stateRoot };
    const base = await d.prepareBase({ stateRoot: descriptor.stateRoot, runtimeRoot: descriptor.runtime.root, ledger,
      invoke: (args) => d.spawn(args, { cwd: descriptor.runtime.root, env: environment }), governance: modules.governance,
      control: modules.control, releaseBundle: descriptor.governedRelease.bundle, releaseBinding: descriptor.governedRelease.binding,
      appSnapshotCommit: descriptor.appSnapshotCommit, fullCustody: d.fullCustody, now,
      maxBundleAgeSeconds: descriptor.governedRelease.maxBundleAgeSeconds });
    return Object.freeze({ ...base, selectionHash: stage.selectionHash, runtimeRootHash: descriptor.runtime.rootHash,
      descriptorSha256: descriptor.descriptorSha256 });
  } finally { ledger.close(); }
}

async function main(args) {
  const option = (name) => args.find((argument) => argument.startsWith(`--${name}=`))?.slice(name.length + 3);
  if (args[0] === "reconcile-window-zero" && args.length === 2 && option("renewal-root")) {
    const { reconcileWindowZeroAnchorLiveness } = await import("./freshness-pilot-window-zero-anchor.mjs");
    const receipt = await reconcileWindowZeroAnchorLiveness(option("renewal-root"));
    process.stdout.write(JSON.stringify(receipt, null, 2) + "\n");
    if (receipt.status !== "MATCHED") process.exitCode = 1;
    return;
  }
  if (args[0] === "prepare-base" && args.length === 3 && args.slice(1).every((argument) => argument.startsWith("--renewal-root=")
    || argument.startsWith("--stage="))) {
    const receipt = await runPilotRegistrationBase({ renewalRoot: option("renewal-root"), stageDirectory: option("stage") });
    process.stdout.write(JSON.stringify(receipt, null, 2) + "\n");
    return;
  }
  if (["prepare-window-zero", "capture-window-zero", "bootstrap-window-zero"].includes(args[0])
    && args.length === 3 && option("renewal-root") && option("stage")) {
    const root = option("renewal-root"), stageDirectory = option("stage");
    let receipt;
    if (args[0] === "prepare-window-zero") receipt = await runWindowZeroStateRootPreparation({ renewalRoot: root, stageDirectory });
    else {
      const { runWindowZeroAnchorCapture, runWindowZeroAnchorWorkflow } = await import("./freshness-pilot-window-zero-anchor.mjs");
      receipt = await (args[0] === "capture-window-zero" ? runWindowZeroAnchorCapture : runWindowZeroAnchorWorkflow)({ root, stageDirectory });
    }
    process.stdout.write(JSON.stringify(receipt, null, 2) + "\n");
    return;
  }
  if (args[0] !== "prepare" || args.slice(1).some((argument) => !argument.startsWith("--renewal-root=")
    && !argument.startsWith("--stage=") && argument !== "--rebootstrap")) {
    fail("STATE_ROOT_USAGE", "prepare-base|prepare|prepare-window-zero|capture-window-zero|bootstrap-window-zero --renewal-root=<absolute dir> --stage=<absolute dir> [--rebootstrap]");
  }
  const receipt = await runPilotStateRootPreparation({ renewalRoot: option("renewal-root"), stageDirectory: option("stage"),
    rebootstrap: args.includes("--rebootstrap") });
  process.stdout.write(JSON.stringify(receipt, null, 2) + "\n");
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  main(process.argv.slice(2)).catch((error) => { console.error(error.message); process.exitCode = 1; });
}
