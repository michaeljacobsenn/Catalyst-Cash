// Preparation refusals. The happy path is qualified connected, in the exact lane, where the
// real runtime actually registers into a real pilot ledger; what a unit test can add is that
// the sequence refuses rather than half-preparing a root a cycle would then fail on.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { prepareScopedPilotStateRoot, assertIsolatedFromFullCustody, PREPARATION_STEPS } from "./freshness-pilot-state-root.mjs";
import { FULL_RECORD_RELEASE_CUSTODY } from "./freshness-record-release-candidate.mjs";

const SNAPSHOT = "a".repeat(40);
const cleanups = [];
afterEach(() => { for (const cleanup of cleanups.splice(0).reverse()) cleanup(); });

function workspace() {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pilot-state-root-")));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const name of ["state", "bundle", "records", "runtime"]) fs.mkdirSync(path.join(dir, name));
  fs.writeFileSync(path.join(dir, "binding.json"), "{}\n");
  return dir;
}

function harness(dir, { invoke, recordSummary = { ready: true, reasonCodes: [] } } = {}) {
  // Distinct objects per stage: one shared manifest made the ordering this module exists to
  // enforce impossible to observe from the outside.
  const governedManifest = { stage: "GOVERNED", surfaces: [], sources: [] };
  const overlaidManifest = { stage: "OVERLAID", surfaces: [], sources: [] };
  const preservedManifest = { stage: "PRESERVED", surfaces: [], sources: [] };
  return {
    governedManifest, overlaidManifest, preservedManifest,
    stateRoot: path.join(dir, "state"),
    runtimeRoot: path.join(dir, "runtime"),
    ledger: { db: {}, syncManifest: vi.fn() },
    invoke: invoke ?? vi.fn(async () => ({ status: 0, stdout: "", stderr: "" })),
    governance: {
      readGovernedReleaseBundle: vi.fn(() => ({ releaseId: "governed" })),
      buildGovernedWatcherManifest: vi.fn(() => ({ manifest: governedManifest })),
      registerGovernedRelease: vi.fn(),
    },
    recordControl: {
      applyRegisteredCatalogRecordDiscoveryOverlay: vi.fn(() => ({ manifest: overlaidManifest })),
      readRegisteredCatalogRecordSummary: vi.fn(() => recordSummary),
    },
    boundedCampaign: { preserveRegisteredBoundedSources: vi.fn(() => preservedManifest) },
    releaseBundle: path.join(dir, "bundle"),
    releaseBinding: path.join(dir, "binding.json"),
    recordReleaseDirectory: path.join(dir, "records"),
    appSnapshotCommit: SNAPSHOT,
    fullCustody: FULL_RECORD_RELEASE_CUSTODY,
  };
}

describe("isolation does not depend on the FULL tree existing", () => {
  it("accepts a root when the declared custody path is absent, instead of climbing to its parent", () => {
    // An earlier version walked up to the nearest existing ancestor, which on a machine without
    // `~/.codex` reached $HOME and refused every pilot root beneath it.
    const dir = workspace();
    const absent = path.join(dir, "no-such-codex-tree", "trust", "record-release");
    expect(assertIsolatedFromFullCustody(path.join(dir, "state"), absent))
      .toBe(fs.realpathSync(path.join(dir, "state")));
  });
});

describe("the pilot root is never prepared inside FULL custody", () => {
  it("refuses a state root under the FULL runtime's own tree, and the reverse", () => {
    const dir = workspace();
    const custody = path.join(dir, "state", "record-release");
    expect(() => assertIsolatedFromFullCustody(path.join(dir, "state"), custody))
      .toThrow(/PILOT_ROOT_INSIDE_FULL_CUSTODY/);
    expect(() => assertIsolatedFromFullCustody(path.join(dir, "state"), dir))
      .toThrow(/PILOT_ROOT_INSIDE_FULL_CUSTODY/);
  });

  it("accepts a root beside it", () => {
    const dir = workspace();
    expect(assertIsolatedFromFullCustody(path.join(dir, "state"), FULL_RECORD_RELEASE_CUSTODY))
      .toBe(fs.realpathSync(path.join(dir, "state")));
  });

  it("refuses the whole preparation when the root is not isolated", async () => {
    const dir = workspace();
    await expect(prepareScopedPilotStateRoot({ ...harness(dir), fullCustody: path.join(dir, "state", "x") }))
      .rejects.toThrow(/PILOT_ROOT_INSIDE_FULL_CUSTODY/);
  });
});

describe("the sequence runs in one order and stops at the first refusal", () => {
  it("performs all five steps in the documented order", async () => {
    const dir = workspace();
    const options = harness(dir);
    const receipt = await prepareScopedPilotStateRoot(options);
    expect(receipt.steps).toEqual([...PREPARATION_STEPS]);
    expect(receipt.type).toBe("scoped-pilot-state-root-preparation-receipt");
    expect(receipt.acquisition).toMatch(/^NONE/);
    // Exactly the runtime's own summary fields, plus the directory the caller registered.
    expect(receipt.registeredRecordRelease).toEqual({ ready: true, reasonCodes: [] });
    expect(receipt.recordReleaseDirectory).toBe(path.join(dir, "records"));
    // coverage-sync, then two record syncs — the overlay steps are in-process.
    expect(options.invoke).toHaveBeenCalledTimes(3);
    expect(options.invoke.mock.calls[0][0]).toContain("--coverage-sync");
    expect(options.invoke.mock.calls[1][0]).toEqual(options.invoke.mock.calls[2][0]);
    // The re-registration happens after the overlay, never before it.
    const overlayOrder = options.recordControl.applyRegisteredCatalogRecordDiscoveryOverlay.mock.invocationCallOrder[0];
    expect(overlayOrder).toBeGreaterThan(options.invoke.mock.invocationCallOrder[1]);
    expect(overlayOrder).toBeLessThan(options.invoke.mock.invocationCallOrder[2]);
    // Which manifest reached each stage, in order: the governed one is synchronised first, the
    // overlay is applied to it, and the preserved result is what the child will finally read.
    expect(options.ledger.syncManifest.mock.calls.map(([value]) => value.stage))
      .toEqual(["GOVERNED", "PRESERVED"]);
    expect(options.recordControl.applyRegisteredCatalogRecordDiscoveryOverlay.mock.calls[0][1].stage).toBe("GOVERNED");
    expect(options.boundedCampaign.preserveRegisteredBoundedSources.mock.calls[0][1].stage).toBe("OVERLAID");
    expect(receipt.manifest).toBe(options.preservedManifest);
  });

  it("an isolated pilot root (G3) is synchronised through the runtime's cohort manifest, after the first registration", async () => {
    const dir = workspace();
    const cohortManifest = { stage: "COHORT", surfaces: [], sources: [] };
    const boundedPilot = { manifestDigest: "e".repeat(64) };
    const pilotCohort = { pilotCohortManifest: vi.fn(() => ({ manifest: cohortManifest })) };
    const options = { ...harness(dir), pilotCohort, boundedPilot };
    const receipt = await prepareScopedPilotStateRoot(options);
    expect(receipt.steps).toEqual([...PREPARATION_STEPS]);
    expect(pilotCohort.pilotCohortManifest).toHaveBeenCalledWith(options.ledger, options.governedManifest, boundedPilot);
    const cohortOrder = pilotCohort.pilotCohortManifest.mock.invocationCallOrder[0];
    expect(cohortOrder).toBeGreaterThan(options.invoke.mock.invocationCallOrder[1]);
    expect(cohortOrder).toBeLessThan(options.invoke.mock.invocationCallOrder[2]);
    // The runtime's function owns the overlay gate and the preservation; this module does neither.
    expect(options.recordControl.applyRegisteredCatalogRecordDiscoveryOverlay).not.toHaveBeenCalled();
    expect(options.boundedCampaign.preserveRegisteredBoundedSources).not.toHaveBeenCalled();
    expect(options.ledger.syncManifest.mock.calls.map(([value]) => value.stage)).toEqual(["GOVERNED", "COHORT"]);
    expect(receipt.manifest).toBe(cohortManifest);
  });

  it("refuses a cohort module without its bounded manifest, or the reverse, before running anything", async () => {
    for (const extra of [{ pilotCohort: { pilotCohortManifest: vi.fn() } }, { boundedPilot: { manifestDigest: "e".repeat(64) } },
      { pilotCohort: {}, boundedPilot: {} }]) {
      const options = { ...harness(workspace()), ...extra };
      await expect(prepareScopedPilotStateRoot(options)).rejects.toMatchObject({ code: "PILOT_COHORT_INPUTS_INVALID" });
      expect(options.invoke).not.toHaveBeenCalled();
    }
  });

  it("stops at coverage-sync and never registers anything afterwards", async () => {
    const dir = workspace();
    const options = harness(dir, { invoke: vi.fn(async () => ({ status: 1, stderr: "coverage exploded" })) });
    await expect(prepareScopedPilotStateRoot(options)).rejects.toThrow(/COVERAGE_SYNC_FAILED/);
    expect(options.governance.registerGovernedRelease).not.toHaveBeenCalled();
    expect(options.recordControl.applyRegisteredCatalogRecordDiscoveryOverlay).not.toHaveBeenCalled();
  });

  it("stops at the first record registration and never applies the overlay", async () => {
    const dir = workspace();
    const invoke = vi.fn(async (args) => args.includes("--coverage-sync")
      ? { status: 0, stderr: "" } : { status: 1, stderr: "RECORD_RELEASE_STALE" });
    const options = harness(dir, { invoke });
    await expect(prepareScopedPilotStateRoot(options)).rejects.toThrow(/RECORD_RELEASE_REGISTRATION_FAILED/);
    expect(options.recordControl.applyRegisteredCatalogRecordDiscoveryOverlay).not.toHaveBeenCalled();
  });

  it("refuses when the re-registration fails after the overlay", async () => {
    const dir = workspace();
    let recordSyncs = 0;
    const invoke = vi.fn(async (args) => {
      if (args.includes("--coverage-sync")) return { status: 0, stderr: "" };
      recordSyncs += 1;
      return recordSyncs === 1 ? { status: 0, stderr: "" } : { status: 1, stderr: "MANIFEST_SYNC_REQUIRED" };
    });
    await expect(prepareScopedPilotStateRoot(harness(dir, { invoke })))
      .rejects.toThrow(/RECORD_RELEASE_REREGISTRATION_FAILED/);
  });
});

describe("two exit-zero syncs are not a prepared root", () => {
  it("refuses when the runtime still does not report the registered release ready", async () => {
    const dir = workspace();
    const options = harness(dir, { recordSummary: { ready: false, reasonCodes: ["RECORD_RELEASE_STALE"] } });
    await expect(prepareScopedPilotStateRoot(options))
      .rejects.toThrow(/RECORD_RELEASE_NOT_READY_AFTER_PREPARATION/);
  });

  it("names the runtime's own reason rather than inventing one", async () => {
    const dir = workspace();
    const options = harness(dir, { recordSummary: { ready: false, reasonCodes: ["RECORD_RELEASE_NOT_REGISTERED"] } });
    await expect(prepareScopedPilotStateRoot(options)).rejects.toThrow(/RECORD_RELEASE_NOT_REGISTERED/);
  });
});

describe("inputs are required rather than defaulted", () => {
  it("refuses a missing snapshot, invoker, runtime module or input path", async () => {
    const dir = workspace();
    await expect(prepareScopedPilotStateRoot({ ...harness(dir), appSnapshotCommit: "short" }))
      .rejects.toThrow(/APP_SNAPSHOT_COMMIT_REQUIRED/);
    await expect(prepareScopedPilotStateRoot({ ...harness(dir), invoke: null }))
      .rejects.toThrow(/RUNTIME_INVOKER_REQUIRED/);
    await expect(prepareScopedPilotStateRoot({ ...harness(dir), governance: null }))
      .rejects.toThrow(/RUNTIME_MODULES_REQUIRED/);
    await expect(prepareScopedPilotStateRoot({ ...harness(dir), ledger: {} }))
      .rejects.toThrow(/PILOT_LEDGER_REQUIRED/);
    await expect(prepareScopedPilotStateRoot({ ...harness(dir), recordReleaseDirectory: path.join(dir, "absent") }))
      .rejects.toThrow(/PREPARATION_INPUT_MISSING/);
  });
});
