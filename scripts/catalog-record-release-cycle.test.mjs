import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
import {
  buildCatalogRecordRelease,
  verifyCatalogRecordReleaseDirectory,
  writeCatalogRecordRelease,
} from "./catalog-record-release.mjs";
import {
  createModelReplayFixtureDirectory,
  importModelReplayFixture,
  removeModelReplayFixture,
} from "./catalog-model-replay-package.test-fixture.mjs";

import { adoptedExternalRecordCount } from "./catalog-record-supersession.mjs";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const EXTERNAL_RECORD_COUNT = adoptedExternalRecordCount({ root: ROOT, base: 2024 });
const APP_COMMIT = "a".repeat(40);
const BOOTSTRAP_AT = "2026-07-28T04:00:00.000Z";
const FINAL_AT = "2026-07-28T05:00:00.000Z";
const tempDirectories = [];
let replay;
let replayFiles;

beforeAll(() => {
  replayFiles = createModelReplayFixtureDirectory();
  replay = importModelReplayFixture(replayFiles);
});

function sourceCatalog() {
  return JSON.parse(fs.readFileSync(path.join(ROOT, "public/data/catalog.json"), "utf8"));
}

function sourceRegistration(plan) {
  const surfaceRegistration = plan.surfaceSummaries.map((surface) => ({
    surfaceId: surface.surfaceId,
    recordDenominator: surface.recordDenominator,
    watchableRecordCount: surface.watchableRecords,
    sourceDiscoveryDebtCount: surface.sourceDiscoveryDebt,
    sourceCandidateCount: surface.sourceCandidateCount,
    registeredSourceCandidateCount: surface.sourceCandidateCount,
    anyRegisteredWatchableRecordCount: surface.watchableRecords,
    fullyRegisteredWatchableRecordCount: surface.watchableRecords,
    noRegisteredCandidateWatchableRecordCount: 0,
    partiallyRegisteredWatchableRecordCount: 0,
    notFullyRegisteredWatchableRecordCount: 0,
  }));
  return {
    activeWatcherSourceCount: 586,
    planUniqueSourceUrlCount: plan.counts.uniqueSourceUrlCount,
    registeredPlanSourceUrlCount: plan.counts.uniqueSourceUrlCount,
    unregisteredPlanSourceUrlCount: 0,
    recordDenominator: plan.recordCount,
    watchableRecordCount: plan.counts.watchableRecordCount,
    sourceDiscoveryDebtCount: plan.counts.sourceDiscoveryDebtCount,
    sourceCandidateCount: plan.counts.sourceCandidateCount,
    registeredSourceCandidateCount: plan.counts.sourceCandidateCount,
    anyRegisteredWatchableRecordCount: plan.counts.watchableRecordCount,
    fullyRegisteredWatchableRecordCount: plan.counts.watchableRecordCount,
    noRegisteredCandidateWatchableRecordCount: 0,
    partiallyRegisteredWatchableRecordCount: 0,
    notFullyRegisteredWatchableRecordCount: 0,
    surfaceRegistration,
  };
}

function registrationReceipt(bootstrap) {
  const plan = bootstrap.documents["record-watch-plan.json"];
  const base = {
    schemaVersion: 1,
    type: "catalog-record-control-registration-receipt",
    registeredAt: "2026-07-28T04:05:00.000Z",
    releaseId: bootstrap.manifest.releaseId,
    appSnapshotCommit: APP_COMMIT,
    bundleCanonicalHash: bootstrap.manifest.bundleCanonicalHash,
    recordMetricVersion: plan.recordMetricVersion,
    recordContractHash: plan.recordContractHash,
    typedAdapterContractHash: plan.typedAdapterContractHash,
    planCanonicalHash: plan.planCanonicalHash,
    recordSetHash: plan.recordSetHash,
    sourceUrlSetHash: plan.sourceUrlSetHash,
    externalSurfaceCount: plan.externalSurfaceCount,
    recordDenominator: plan.recordCount,
    recordCounts: plan.counts,
    rawEvidence: bootstrap.manifest.rawEvidenceBreadth,
    safeServing: bootstrap.manifest.candidateSafeServing,
    sourceRegistration: sourceRegistration(plan),
    watcherRegistryHash: "4".repeat(64),
    planArtifactRelativePath:
      "record-control/releases/catalog-record-cycle-bootstrap/record-watch-plan.json",
  };
  return { ...base, receiptCanonicalHash: sha256Canonical(base) };
}

function cycleReceipt(bootstrap, registration, overrides = {}) {
  const plan = bootstrap.documents["record-watch-plan.json"];
  const base = {
    schemaVersion: 1,
    type: "catalog-record-control-cycle-receipt",
    generatedAt: "2026-07-28T04:32:00.000Z",
    recordControlRegistrationReceiptCanonicalHash:
      registration.receiptCanonicalHash,
    sourceReleaseId: registration.releaseId,
    appSnapshotCommit: APP_COMMIT,
    recordContractHash: plan.recordContractHash,
    planCanonicalHash: plan.planCanonicalHash,
    watcherRegistryHash: registration.watcherRegistryHash,
    surfaceContractHash: "5".repeat(64),
    surfaceSetHash: "6".repeat(64),
    attemptId: "attempt-record-cycle-integration",
    epoch: "2026-07-28",
    startedAt: "2026-07-28T04:10:00.000Z",
    completedAt: "2026-07-28T04:30:00.000Z",
    publishedAt: "2026-07-28T04:30:30.000Z",
    artifactManifestHash: "7".repeat(64),
    localArtifactManifestHash: "8".repeat(64),
    localHeartbeatCanonicalHash: "9".repeat(64),
    localHeartbeatBytesHash: "a".repeat(64),
    remoteDelivery: {
      status: "SENT",
      httpStatus: 204,
      deliveredAt: "2026-07-28T04:31:00.000Z",
      endpointHash: "b".repeat(64),
      responseHash: "c".repeat(64),
    },
    sourceRun: {
      activeSourceCount: 586,
      registrySourceCount: 586,
      scopedSourceCount: 586,
      observationCount: 586,
      allSourcesProcessed: true,
      totals: { UNCHANGED: 586 },
    },
    surfaceRun: {
      activeSurfaceCount: 41,
      checkedSurfaceCount: 41,
      censusSurfaceCount: 41,
      censusComponentCount: 1654,
      expectedComponentCount: 1654,
      allSurfacesChecked: true,
    },
    evidenceDebtSnapshot: {
      openEventCount: 0,
      sourceDiscoveryDebtRecordCount: plan.counts.sourceDiscoveryDebtCount,
      rawEvidenceNumerator: bootstrap.manifest.rawEvidenceBreadth.numerator,
      rawEvidenceDenominator: bootstrap.manifest.rawEvidenceBreadth.denominator,
      safeServingNumerator: bootstrap.manifest.candidateSafeServing.numerator,
      safeServingDenominator: bootstrap.manifest.candidateSafeServing.denominator,
    },
    pass: true,
    ...overrides,
  };
  return { ...base, receiptCanonicalHash: sha256Canonical(base) };
}

afterAll(() => {
  removeModelReplayFixture(replayFiles);
});

afterEach(() => {
  while (tempDirectories.length > 0) {
    fs.rmSync(tempDirectories.pop(), { recursive: true, force: true });
  }
});

describe("record-control cycle release integration", () => {
  it("reports 41/41 control freshness without mislabeling catalog data current", async () => {
    const bootstrap = await buildCatalogRecordRelease({
      root: ROOT,
      sourceCatalog: sourceCatalog(),
      modelReplay: replay,
      releaseId: "catalog-record-cycle-bootstrap",
      appSnapshotCommit: APP_COMMIT,
      generatedAt: BOOTSTRAP_AT,
    });
    const registration = registrationReceipt(bootstrap);
    const cycle = cycleReceipt(bootstrap, registration);
    const final = await buildCatalogRecordRelease({
      root: ROOT,
      sourceCatalog: sourceCatalog(),
      recordControlReceipt: registration,
      recordControlCycleReceipt: cycle,
      recordWatchPlan: bootstrap.documents["record-watch-plan.json"],
      modelReplay: replay,
      releaseId: "catalog-record-cycle-final",
      appSnapshotCommit: APP_COMMIT,
      generatedAt: FINAL_AT,
    });

    expect(final.manifest).toMatchObject({
      rawEvidenceBreadth: { numerator: 0, denominator: EXTERNAL_RECORD_COUNT, percent: 0 },
      candidateSafeServing: { numerator: EXTERNAL_RECORD_COUNT, denominator: EXTERNAL_RECORD_COUNT, percent: 100 },
      liveSafeServing: { numerator: 0, denominator: EXTERNAL_RECORD_COUNT, percent: 0, verified: false },
      maintenanceCurrentness: { currentSurfaceCount: 0, surfaceDenominator: 41, percent: 0 },
      operationalControlCoverage: {
        configuredSurfaceCount: 41,
        surfaceDenominator: 41,
        percent: 100,
        targetMet: true,
      },
      operationalControlFreshness: {
        freshControlSurfaceCount: 41,
        configuredSurfaceCount: 41,
        surfaceDenominator: 41,
        percent: 100,
        targetMet: true,
        liveControllerVerified: true,
        cycleAttemptId: "attempt-record-cycle-integration",
        cycleSourceCount: 586,
        cycleErrors: [],
        reasonCodes: [],
      },
      fullCurrentness: false,
    });
    expect(final.manifest).not.toHaveProperty("operationalCurrentness");
    expect(final.documents["record-control-cycle-receipt.json"])
      .toEqual(cycle);
    expect(final.documents["record-watch-plan.json"].planCanonicalHash)
      .toBe(registration.planCanonicalHash);

    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "catalog-record-cycle-release-"));
    tempDirectories.push(directory);
    writeCatalogRecordRelease({ directory, ...final });
    await expect(verifyCatalogRecordReleaseDirectory({
      root: ROOT,
      directory,
      now: new Date(FINAL_AT),
    })).resolves.toMatchObject({
      operationalControlFreshness: { percent: 100, liveControllerVerified: true },
      maintenanceCurrentness: { percent: 0 },
      rawEvidenceBreadth: { percent: 0 },
      candidateSafeServing: { percent: 100 },
      liveSafeServing: { percent: 0, verified: false },
      fullCurrentness: false,
    });

    const partialCycle = cycleReceipt(bootstrap, registration, {
      sourceRun: {
        activeSourceCount: 586,
        registrySourceCount: 586,
        scopedSourceCount: 586,
        observationCount: 585,
        allSourcesProcessed: false,
        totals: { UNCHANGED: 585 },
      },
    });
    await expect(buildCatalogRecordRelease({
      root: ROOT,
      sourceCatalog: sourceCatalog(),
      recordControlReceipt: registration,
      recordControlCycleReceipt: partialCycle,
      recordWatchPlan: bootstrap.documents["record-watch-plan.json"],
      modelReplay: replay,
      releaseId: "catalog-record-cycle-partial",
      appSnapshotCommit: APP_COMMIT,
      generatedAt: FINAL_AT,
    })).rejects.toThrow("RECORD_CONTROL_CYCLE_SOURCE_RUN_INCOMPLETE");
  // The complete hosted lane measured above 30 seconds under two-worker CPU
  // contention; retain a finite bound without weakening any assertion.
  }, 60_000);
});
