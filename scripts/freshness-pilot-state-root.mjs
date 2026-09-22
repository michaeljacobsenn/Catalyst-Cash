// Pilot state-root preparation (L3b), as an ordered and refusable production sequence.
//
// The child refuses SCOPED on a fresh state root: it wants a governed release registered and
// synchronised (`MANIFEST_SYNC_REQUIRED`, `verifyRegisteredGovernedRelease`) and a record
// release registered and unexpired (`RECORD_RELEASE_NOT_REGISTERED` / `RECORD_RELEASE_STALE`,
// re-checked at every start). The only qualified reference for getting a root into that state
// is the sequence the exact harness performs, and until now it existed only inside that
// harness. This is that sequence as production code.
//
// It performs no acquisition: coverage-sync and record-sync are local, and the FULL-mode
// capture that an evidence-bearing anchor needs is a separate, metered step
// (`freshness-pilot-anchor-build.mjs`). It registers into the **pilot** state root only, and
// refuses the FULL runtime's own custody outright.
//
// The order matters and is enforced rather than documented: a record release registered before
// the governed release is synchronised does not survive the discovery overlay, and an overlay
// applied before registration has nothing to overlay.
import fs from "node:fs";
import path from "node:path";

export const MAX_BUNDLE_AGE_SECONDS = 604_800;
export const MAX_RECORD_RELEASE_AGE_SECONDS = 604_800;

const fail = (code, detail) => {
  throw Object.assign(new TypeError("pilot state root: " + code + (detail ? ": " + detail : "")), { code });
};
const plain = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const COMMIT = /^[a-f0-9]{40}$/u;

/**
 * The FULL runtime's own trust tree. Preparing a root inside it would mean the pilot writing
 * into FULL custody, which is never what this is for.
 */
export function assertIsolatedFromFullCustody(stateRoot, fullCustody) {
  const root = fs.realpathSync(stateRoot);
  const declared = path.resolve(fullCustody);
  const within = (child, parent) => {
    const relative = path.relative(parent, child);
    return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
  };
  // The custody path is compared as declared. An earlier version walked up to the nearest
  // existing ancestor when the FULL tree was absent, which on a machine without `~/.codex`
  // climbed to `$HOME` and refused every pilot root under it.
  if (within(root, declared) || within(declared, root)) fail("PILOT_ROOT_INSIDE_FULL_CUSTODY");
  // When the FULL tree does exist, its real path is compared too, so a symlinked custody
  // cannot hide the overlap.
  if (fs.existsSync(declared)) {
    const real = fs.realpathSync(declared);
    if (within(root, real) || within(real, root)) fail("PILOT_ROOT_INSIDE_FULL_CUSTODY");
  }
  return root;
}

/**
 * Steps in the exact order the harness runs them. Each names what it is for, so a failure
 * reports which prerequisite was not met rather than a runtime error from three layers down.
 */
export const PREPARATION_STEPS = Object.freeze([
  "COVERAGE_SYNC",
  "REGISTER_GOVERNED_RELEASE",
  "REGISTER_RECORD_RELEASE",
  "APPLY_DISCOVERY_OVERLAY",
  "REREGISTER_RECORD_RELEASE",
]);

/**
 * Prepare the pilot state root.
 *
 * `invoke(args)` runs the candidate runtime (a child process in production, the harness's own
 * spawn in qualification) and returns `{ status, stdout, stderr }`. `governance`,
 * `recordControl` and `boundedCampaign` are the accepted/candidate runtime modules; they are
 * injected rather than imported so this module never decides which runtime is authoritative.
 */
export async function prepareScopedPilotStateRoot({
  stateRoot, runtimeRoot, ledger, invoke, governance, recordControl, boundedCampaign,
  releaseBundle, releaseBinding, recordReleaseDirectory, appSnapshotCommit,
  fullCustody, sources = null, now = new Date(),
  maxBundleAgeSeconds = MAX_BUNDLE_AGE_SECONDS, maxRecordReleaseAgeSeconds = MAX_RECORD_RELEASE_AGE_SECONDS,
}) {
  if (!COMMIT.test(appSnapshotCommit || "")) fail("APP_SNAPSHOT_COMMIT_REQUIRED");
  if (typeof invoke !== "function") fail("RUNTIME_INVOKER_REQUIRED");
  if (!plain(governance) || !plain(recordControl) || !plain(boundedCampaign)) fail("RUNTIME_MODULES_REQUIRED");
  if (!ledger?.db) fail("PILOT_LEDGER_REQUIRED");
  for (const [name, value] of [["releaseBundle", releaseBundle], ["releaseBinding", releaseBinding],
    ["recordReleaseDirectory", recordReleaseDirectory]]) {
    if (typeof value !== "string" || !fs.existsSync(value)) fail("PREPARATION_INPUT_MISSING", name);
  }
  const root = assertIsolatedFromFullCustody(stateRoot, fullCustody);
  const completed = [];
  const step = (name) => {
    if (completed.includes(name)) fail("PREPARATION_STEP_REPEATED", name);
    const expected = PREPARATION_STEPS[completed.length];
    if (name !== expected) fail("PREPARATION_ORDER_VIOLATED", `${name} before ${expected}`);
    completed.push(name);
  };

  const trustArgs = ["--release-bundle", releaseBundle, "--release-binding", releaseBinding,
    "--expected-app-commit", appSnapshotCommit, "--max-bundle-age-seconds", String(maxBundleAgeSeconds)];
  const recordSyncArgs = [path.join(runtimeRoot, "tools/sync-record-release.mjs"),
    "--release", recordReleaseDirectory, "--expected-app-commit", appSnapshotCommit,
    "--max-age-seconds", String(maxRecordReleaseAgeSeconds)];

  // 1 — coverage-sync registers the governed release and synchronises the manifest.
  step("COVERAGE_SYNC");
  const coverage = await invoke([path.join(runtimeRoot, "run.mjs"), "--coverage-sync", ...trustArgs]);
  if (coverage?.status !== 0) fail("COVERAGE_SYNC_FAILED", String(coverage?.stderr || "").trim().slice(0, 400));

  // 2 — read the governed release back and register it against this ledger.
  step("REGISTER_GOVERNED_RELEASE");
  const governedRelease = governance.readGovernedReleaseBundle({
    bundleRoot: releaseBundle, bindingReceiptPath: releaseBinding,
    expectedAppCommit: appSnapshotCommit, maxBundleAgeMs: maxBundleAgeSeconds * 1000, trustedNow: now,
  });
  const governedManifest = governance.buildGovernedWatcherManifest(governedRelease).manifest;
  ledger.syncManifest(sources ? { ...governedManifest, sources } : governedManifest);
  governance.registerGovernedRelease(ledger, governedRelease);

  // 3 — register the record release. The child re-reads its age at every start, so registering
  // a release that is already near its limit buys a root that goes stale within the day.
  step("REGISTER_RECORD_RELEASE");
  const firstRecordSync = await invoke(recordSyncArgs);
  if (firstRecordSync?.status !== 0) fail("RECORD_RELEASE_REGISTRATION_FAILED", String(firstRecordSync?.stderr || "").trim().slice(0, 400));

  // 4 — the discovery overlay, then bounded-source preservation. Without the preservation the
  // overlay drops the registered bounded cohort and the scoped run has nothing to select.
  step("APPLY_DISCOVERY_OVERLAY");
  const overlaid = recordControl.applyRegisteredCatalogRecordDiscoveryOverlay(ledger, governedManifest).manifest;
  const preserved = boundedCampaign.preserveRegisteredBoundedSources(ledger, overlaid);
  ledger.syncManifest(preserved);
  governance.registerGovernedRelease(ledger, governedRelease);

  // 5 — re-register against the reconciled manifest, which is what the child will read.
  step("REREGISTER_RECORD_RELEASE");
  const secondRecordSync = await invoke(recordSyncArgs);
  if (secondRecordSync?.status !== 0) fail("RECORD_RELEASE_REREGISTRATION_FAILED", String(secondRecordSync?.stderr || "").trim().slice(0, 400));

  // The root is only prepared if the runtime itself now says the registered release is ready;
  // two exit-zero syncs are not the same claim.
  const registered = recordControl.readRegisteredCatalogRecordSummary(ledger, { now });
  if (registered?.ready !== true) {
    fail("RECORD_RELEASE_NOT_READY_AFTER_PREPARATION",
      (registered?.reasonCodes || []).join(",") || "summary unavailable");
  }
  return Object.freeze({
    schemaVersion: 1, type: "scoped-pilot-state-root-preparation-receipt",
    stateRoot: root, appSnapshotCommit, preparedAt: now.toISOString(),
    steps: Object.freeze([...completed]),
    manifest: preserved,
    // Exactly what the runtime's own summary says, with no invented fields: an earlier version
    // reported a `generatedAt` the summary cannot carry, so it shipped null on every run.
    registeredRecordRelease: { ready: true, reasonCodes: [...(registered.reasonCodes || [])] },
    recordReleaseDirectory,
    acquisition: "NONE — preparation is local; the anchor's capture is a separate metered step",
  });
}
