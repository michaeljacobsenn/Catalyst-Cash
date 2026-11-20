// G2 command refusals and composition. The connected happy path (the real staged runtime
// registering into a real pilot ledger) is qualified in the exact lane; here every refusal is
// shown to happen before anything is written, and the composed call is shown to carry exactly
// the descriptor's root, the staged runtime and the cohort's registered sources.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { pilotGuidance } from "./freshness-pilot-bootstrap.mjs";
import { runPilotRegistrationBase, runPilotStateRootPreparation,
  runWindowZeroStateRootPreparation } from "./freshness-pilot-state-root-command.mjs";

const SNAPSHOT = "c".repeat(40);
const RUNTIME_HASH = "d".repeat(64);
const hashJson = (value) => JSON.stringify(value).length.toString(16).padStart(64, "0");
const GUIDANCE = pilotGuidance(hashJson);
const PAYPAL = { surfaceId: "REWARDS_CATALOG", recordId: "rewards-card:paypal-cashback-mastercard" };
const ONEPAY = { surfaceId: "REWARDS_CATALOG", recordId: "rewards-card:onepay-cashrewards-world-mastercard" };
const cleanups = [];
afterEach(() => { for (const cleanup of cleanups.splice(0).reverse()) cleanup(); });

const sourceRow = (sourceId, records) => ({ source_id: sourceId, registry_json: JSON.stringify({ sourceId,
  urls: [{ url: "https://www.example.com/" + sourceId }], facts: records.map((record) => ({ factId: record.recordId, surfaceId: record.surfaceId })) }) });

function harness({ sources = [sourceRow("paypal", [PAYPAL]), sourceRow("onepay", [ONEPAY])], registered = null, ...overrides } = {}) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pilot-state-root-command-")));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  const stateRoot = path.join(dir, "state");
  const checkout = path.join(dir, "checkout");
  for (const name of [stateRoot, checkout, path.join(dir, "runtime"), path.join(dir, "selection")]) fs.mkdirSync(name);
  fs.writeFileSync(path.join(stateRoot, "catalog-control.sqlite"), "");
  const manifestFile = path.join(dir, "manifest.json");
  fs.writeFileSync(manifestFile, JSON.stringify({ manifestDigest: "e".repeat(64), type: "option-b-supervised-pilot-package" }));
  const descriptor = {
    stateRoot, appSnapshotCommit: SNAPSHOT, descriptorSha256: "f".repeat(64),
    runtime: { root: path.join(dir, "runtime"), rootHash: RUNTIME_HASH, applicationCheckout: checkout },
    governedRelease: { bundle: path.join(dir, "bundle"), binding: path.join(dir, "binding.json"), maxBundleAgeSeconds: 604_800 },
    watcherEnvironment: { CATALOG_OFFICIAL_HOST_TRUST_STORE_PATH: path.join(dir, "host.json"), CATALOG_OFFICIAL_HOST_TRUST_STORE_SHA256: "1".repeat(64),
      CATALOG_WATCHER_TRANSPORT_SIGNING_KEY_PATH: path.join(dir, "transport.json"), CATALOG_WATCHER_TRANSPORT_TRUST_STORE_PATH: path.join(dir, "transport-trust.json"),
      CATALOG_WATCHER_TRANSPORT_TRUST_STORE_SHA256: "2".repeat(64) },
    cohort: { recordIds: [PAYPAL.recordId, ONEPAY.recordId], hosts: ["example.com"] },
    anchors: { currentDirectory: path.join(stateRoot, "pilot-anchors", "current"), stagingDirectory: path.join(stateRoot, "pilot-anchors", "staging"),
      maxRecordReleaseAgeSeconds: 604_800 },
    guidance: { ...GUIDANCE },
    scopedRun: { selectionRoot: path.join(dir, "selection"), selectorModule: path.join(dir, "selector.mjs"), timeoutMs: 60_000 },
    capture: { timeoutMs: 60_000, boundedPilotManifest: manifestFile, boundedPilotDigest: "e".repeat(64) },
  };
  const boundedPilot = { manifestDigest: "e".repeat(64), read: "by-the-runtime" };
  const ledger = { close: vi.fn(), db: { prepare: () => ({ all: () => sources }) } };
  const prepare = vi.fn(async (options) => ({ stateRoot: options.stateRoot, steps: ["COVERAGE_SYNC"], registeredRecordRelease: { ready: true, reasonCodes: [] } }));
  const writeRelease = vi.fn((directory) => { fs.mkdirSync(directory, { recursive: true }); return directory; });
  const spawn = vi.fn(() => ({ status: 0, stdout: "", stderr: "" }));
  const modules = {
    "lib/runtime-ledger.mjs": { openVerifiedRuntimeLedger: vi.fn(() => ({ ledger })) },
    "lib/control-plane.mjs": { hashJson },
    "lib/governed-release.mjs": { id: "governance" },
    "lib/record-control.mjs": { readRegisteredCatalogRecordWatchPlan: vi.fn(() => { if (!registered) throw new Error("none"); return registered; }) },
    "lib/bounded-campaign.mjs": { id: "bounded" },
    "lib/record-denominator-reconciliation.mjs": { RECORD_DENOMINATOR_RECONCILIATION_VERSION: "v-test" },
    "lib/bounded-pilot.mjs": { readBoundedPilotManifest: vi.fn(() => boundedPilot) },
    "lib/pilot-cohort-manifest.mjs": { pilotCohortManifest: vi.fn() },
  };
  const dependencies = {
    readDescriptor: vi.fn(() => descriptor),
    checkoutRoot: checkout,
    verifyCheckout: vi.fn(),
    verifyStage: vi.fn(async () => ({ selectionHash: "9".repeat(64), candidate: { rootHash: RUNTIME_HASH },
      app: { applicationSnapshotCommit: SNAPSHOT }, manifestFile, manifestDigest: "e".repeat(64) })),
    verifyRuntime: vi.fn(async () => ({})),
    runtimeImport: vi.fn(async (_root, name) => modules[name]),
    buildAppPlan: vi.fn(async () => ({ plan: "app" })),
    buildBootstrap: vi.fn(() => ({ release: { id: "bootstrap" }, receipt: { type: "bootstrap-receipt", guidance: GUIDANCE } })),
    writeRelease, spawn, prepare,
    fullCustody: path.join(dir, "full-custody"),
    ...overrides,
  };
  return { dir, descriptor, dependencies, ledger, prepare, writeRelease, spawn, modules, boundedPilot };
}

vi.mock("./freshness-pilot-plan-projection.mjs", async (importOriginal) => ({
  ...(await importOriginal()),
  pilotCohortFromManifest: () => [PAYPAL, ONEPAY],
}));

const run = (h, options = {}) => runPilotStateRootPreparation({ renewalRoot: path.join(h.dir, "renewal"), stageDirectory: path.join(h.dir, "stage"),
  dependencies: h.dependencies,
  now: new Date("2026-10-01T12:00:00.000Z"), ...options });
const writtenNothing = (h) => {
  expect(h.writeRelease).not.toHaveBeenCalled();
  expect(h.prepare).not.toHaveBeenCalled();
  expect(fs.existsSync(path.join(h.descriptor.stateRoot, "pilot-anchors"))).toBe(false);
};

describe("G2 pilot state-root command", () => {
  it("holds the fixed window-zero entry before any root preparation while purpose trust is unadopted", async () => {
    await expect(runWindowZeroStateRootPreparation({ renewalRoot: "/not-mounted", stageDirectory: "/not-mounted" }))
      .rejects.toThrow("WINDOW_ZERO_PROGRAMME_NOT_RECORDED");
  });

  it("prepares the descriptor's root from the staged runtime with exactly the cohort's registered sources", async () => {
    const h = harness();
    const receipt = await run(h);
    expect(receipt).toMatchObject({ mode: "PREPARE", appSnapshotCommit: SNAPSHOT, runtimeRootHash: RUNTIME_HASH,
      sourceIds: ["onepay", "paypal"], acquisition: "NONE", signatures: "NONE", guidance: GUIDANCE });
    const call = h.prepare.mock.calls[0][0];
    expect(call.stateRoot).toBe(h.descriptor.stateRoot);
    expect(call.runtimeRoot).toBe(h.descriptor.runtime.root);
    expect(call.fullCustody).toBe(h.dependencies.fullCustody);
    expect(call.governance).toBe(h.modules["lib/governed-release.mjs"]);
    expect(call.sources.map((source) => source.sourceId).sort()).toEqual(["onepay", "paypal"]);
    expect(call.releaseBundle).toBe(h.descriptor.governedRelease.bundle);
    // G3: step 4 synchronises through the staged runtime's own cohort manifest, over the bounded
    // manifest exactly as the runtime reads it.
    expect(call.pilotCohort).toBe(h.modules["lib/pilot-cohort-manifest.mjs"]);
    expect(call.boundedPilot).toBe(h.boundedPilot);
    expect(h.modules["lib/bounded-pilot.mjs"].readBoundedPilotManifest).toHaveBeenCalledWith(h.descriptor.capture.boundedPilotManifest,
      h.descriptor.capture.boundedPilotDigest, SNAPSHOT);
    const directory = h.writeRelease.mock.calls[0][0];
    expect(path.dirname(directory)).toBe(path.join(h.descriptor.stateRoot, "pilot-anchors"));
    expect(path.basename(directory)).toMatch(/^bootstrap-2026-10-01T120000000Z$/u);
    call.invoke(["tool.mjs"]);
    expect(h.spawn).toHaveBeenCalledWith(["tool.mjs"], expect.objectContaining({ cwd: h.descriptor.runtime.root,
      env: expect.objectContaining({ WATCHER_STATE_DIR: h.descriptor.stateRoot, CC_REPO: h.descriptor.runtime.applicationCheckout }) }));
    expect(h.dependencies.verifyCheckout).toHaveBeenCalledWith(h.dependencies.checkoutRoot, SNAPSHOT, { allowGenerated: false });
    expect(h.dependencies.verifyStage).toHaveBeenCalledWith(h.descriptor.scopedRun.selectorModule, path.join(h.dir, "stage"));
    expect(h.dependencies.buildAppPlan).toHaveBeenCalledWith({ root: h.dependencies.checkoutRoot, generatedAt: "2026-10-01T12:00:00.000Z" });
    expect(h.ledger.close).toHaveBeenCalled();
  });

  it("refuses a capture manifest that is not the stage's, or that the runtime does not read, before writing anything (G3)", async () => {
    const other = harness();
    other.descriptor.capture.boundedPilotDigest = "d".repeat(64);
    await expect(run(other)).rejects.toMatchObject({ code: "PILOT_CAPTURE_MANIFEST_NOT_STAGED" });
    writtenNothing(other);
    const unread = harness();
    unread.modules["lib/bounded-pilot.mjs"].readBoundedPilotManifest.mockImplementation(() => { throw new Error("BOUNDED_PILOT_MANIFEST_DIGEST_MISMATCH"); });
    await expect(run(unread)).rejects.toMatchObject({ code: "PILOT_CAPTURE_MANIFEST_UNVERIFIED" });
    writtenNothing(unread);
  });

  it("G2a: lays the governed registration base from the staged runtime, on the descriptor's root, and refuses an unstaged runtime first", async () => {
    const h = harness();
    const prepareBase = vi.fn(async (options) => ({ type: "pilot-registration-base-receipt", stateRoot: options.stateRoot, steps: ["COVERAGE_SYNC"] }));
    const base = (overrides = {}) => runPilotRegistrationBase({ renewalRoot: path.join(h.dir, "renewal"), stageDirectory: path.join(h.dir, "stage"),
      dependencies: { ...h.dependencies, prepareBase, ...overrides } });
    const receipt = await base();
    expect(receipt).toMatchObject({ type: "pilot-registration-base-receipt", runtimeRootHash: RUNTIME_HASH });
    const call = prepareBase.mock.calls[0][0];
    expect(call.stateRoot).toBe(h.descriptor.stateRoot);
    expect(call.runtimeRoot).toBe(h.descriptor.runtime.root);
    expect(call.governance).toBe(h.modules["lib/governed-release.mjs"]);
    expect(call.releaseBundle).toBe(h.descriptor.governedRelease.bundle);
    expect(h.dependencies.verifyCheckout).not.toHaveBeenCalled();
    expect(h.ledger.close).toHaveBeenCalled();
    prepareBase.mockClear();
    await expect(base({ verifyStage: vi.fn(async () => ({ candidate: { rootHash: "0".repeat(64) }, app: { applicationSnapshotCommit: SNAPSHOT } })) }))
      .rejects.toMatchObject({ code: "PILOT_RUNTIME_NOT_STAGED" });
    await expect(base({ fullCustody: h.descriptor.stateRoot })).rejects.toMatchObject({ code: "PILOT_ROOT_INSIDE_FULL_CUSTODY" });
    expect(prepareBase).not.toHaveBeenCalled();
  });

  it("re-bootstraps only a root that already has a registered release, and prepares only one that has none", async () => {
    const used = harness({ registered: { plan: {} } });
    await expect(run(used)).rejects.toMatchObject({ code: "PILOT_ROOT_ALREADY_PREPARED" });
    writtenNothing(used);
    await expect(run(used, { rebootstrap: true })).resolves.toMatchObject({ mode: "REBOOTSTRAP" });
    const fresh = harness();
    await expect(run(fresh, { rebootstrap: true })).rejects.toMatchObject({ code: "PILOT_ROOT_NOT_PREPARED" });
    writtenNothing(fresh);
  });

  it.each([
    ["a runtime app checkout that does not exist", (h) => { h.descriptor.runtime.applicationCheckout = path.join(h.dir, "absent"); }, "PILOT_APPLICATION_CHECKOUT_MISSING"],
    ["a checkout that is not the snapshot", (h) => { h.dependencies.verifyCheckout = () => { throw new Error("dirty"); }; }, "PILOT_CHECKOUT_NOT_SNAPSHOT"],
    ["a stage that does not verify", (h) => { h.dependencies.verifyStage = async () => { throw new Error("STAGE_TAMPERED_OR_FULL_EXPANSION"); }; }, "PILOT_STAGE_UNVERIFIED"],
    ["a runtime that is not the stage's", (h) => { h.descriptor.runtime.rootHash = "0".repeat(64); }, "PILOT_RUNTIME_NOT_STAGED"],
    ["a runtime whose bytes do not verify", (h) => { h.dependencies.verifyRuntime = async () => { throw new Error("hash"); }; }, "PILOT_RUNTIME_UNVERIFIED"],
    ["a state root inside FULL custody", (h) => { h.dependencies.fullCustody = h.descriptor.stateRoot; }, "PILOT_ROOT_INSIDE_FULL_CUSTODY"],
    ["a root with no ledger (G1 not yet run)", (h) => { fs.rmSync(path.join(h.descriptor.stateRoot, "catalog-control.sqlite")); }, "PILOT_LEDGER_MISSING"],
    ["guidance the bootstrap would not declare", (h) => { h.descriptor.guidance.controlContractHash = "0".repeat(64); }, "PILOT_GUIDANCE_MISMATCH"],
  ])("refuses %s before writing anything", async (_label, mutate, code) => {
    const h = harness();
    mutate(h);
    await expect(run(h)).rejects.toMatchObject({ code });
    writtenNothing(h);
  });

  it("names the guidance to pin when the descriptor's differs", async () => {
    const h = harness();
    h.descriptor.guidance.enforcementBundleHash = "0".repeat(64);
    await expect(run(h)).rejects.toThrow(GUIDANCE.enforcementBundleHash);
  });

  it.each([
    ["no registered sources", [], "PILOT_SOURCES_NOT_REGISTERED"],
    ["a cohort record without its source", [sourceRow("paypal", [PAYPAL])], "PILOT_SOURCES_NOT_REGISTERED"],
    ["a record named by two sources", [sourceRow("paypal", [PAYPAL]), sourceRow("paypal-2", [PAYPAL]), sourceRow("onepay", [ONEPAY])], "PILOT_SOURCES_NOT_REGISTERED"],
    ["an active source outside the cohort", [sourceRow("paypal", [PAYPAL]), sourceRow("onepay", [ONEPAY]),
      sourceRow("other", [{ surfaceId: "REWARDS_CATALOG", recordId: "rewards-card:other" }])], "PILOT_ACTIVE_SOURCES_NOT_COHORT"],
  ])("refuses %s, so a FULL anchor capture could only reach the cohort", async (_label, sources, code) => {
    const h = harness({ sources });
    await expect(run(h)).rejects.toMatchObject({ code });
    writtenNothing(h);
    expect(h.ledger.close).toHaveBeenCalled();
  });

  it("refuses a descriptor cohort that is not the stage manifest's records", async () => {
    const h = harness();
    h.descriptor.cohort.recordIds = [PAYPAL.recordId];
    await expect(run(h)).rejects.toMatchObject({ code: "PILOT_COHORT_NOT_STAGE_SCOPE" });
    writtenNothing(h);
  });

  it("refuses a relative renewal root or stage", async () => {
    await expect(runPilotStateRootPreparation({ renewalRoot: "relative", stageDirectory: "/stage" })).rejects.toMatchObject({ code: "STATE_ROOT_USAGE" });
    await expect(runPilotStateRootPreparation({ renewalRoot: "/renewal", stageDirectory: "stage" })).rejects.toMatchObject({ code: "STATE_ROOT_USAGE" });
  });
});
