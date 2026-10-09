import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { catalogSourceCanonicalHash } from "../worker/src/routes/catalogRoutes.js";
import {
  buildCatalogRecordRelease,
  validateImmutableModelReplay,
  verifyCatalogRecordReleaseDirectory,
  writeCatalogRecordRelease,
} from "./catalog-record-release.mjs";
import {
  createModelReplayFixtureDirectory,
  importModelReplayFixture,
  removeModelReplayFixture,
} from "./catalog-model-replay-package.test-fixture.mjs";

import { adoptedExternalRecordCount, adoptedSupersessionTotals } from "./catalog-record-supersession.mjs";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const EXTERNAL_RECORD_COUNT = adoptedExternalRecordCount({ root: ROOT, base: 2024 });
const RETIRED = adoptedSupersessionTotals({ root: ROOT }).retiredRecordCount;
const ACTIVATED = JSON.parse(fs.readFileSync(path.join(ROOT, "catalog/record-activation-v19.4.json"), "utf8")).activatedRecordIds.length;
const GENERATED_AT = "2026-07-28T04:00:00.000Z";
const APP_COMMIT = "a".repeat(40);
const tempDirectories = [];
let built;
let replay;
let replayFiles;

function makeTempDirectory() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "catalog-record-release-test-"));
  tempDirectories.push(directory);
  return directory;
}

beforeAll(async () => {
  replayFiles = createModelReplayFixtureDirectory();
  replay = importModelReplayFixture(replayFiles);
  built = await buildCatalogRecordRelease({
    root: ROOT,
    sourceCatalog: JSON.parse(
      fs.readFileSync(path.join(ROOT, "public/data/catalog.json"), "utf8"),
    ),
    modelReplay: replay,
    releaseId: "catalog-record-release-test",
    appSnapshotCommit: APP_COMMIT,
    generatedAt: GENERATED_AT,
  });
});

afterAll(() => {
  removeModelReplayFixture(replayFiles);
});

afterEach(() => {
  while (tempDirectories.length > 0) {
    fs.rmSync(tempDirectories.pop(), { recursive: true, force: true });
  }
});

describe("lean record-level governed release", () => {
  it("reports exact raw, safe-serving, operational, class, and surface fractions", () => {
    const status = built.documents["release-status.json"];
    expect(built.manifest).toMatchObject({
      type: "catalog-record-release-bundle",
      rawEvidenceBreadth: {
        numerator: 0,
        denominator: EXTERNAL_RECORD_COUNT,
        percent: 0,
        fullCurrent: false,
      },
      candidateSafeServing: {
        candidateEnforced: true,
        numerator: EXTERNAL_RECORD_COUNT,
        denominator: EXTERNAL_RECORD_COUNT,
        percent: 100,
        receiptBacked: 0,
        withheld: EXTERNAL_RECORD_COUNT,
        bindingErrors: [],
      },
      liveSafeServing: {
        verified: false,
        numerator: 0,
        denominator: EXTERNAL_RECORD_COUNT,
        percent: 0,
        reasonCodes: ["LIVE_RELEASE_NOT_VERIFIED"],
      },
      maintenanceCurrentness: {
        currentSurfaceCount: 0,
        surfaceDenominator: 41,
        percent: 0,
        fullCurrent: false,
      },
      operationalControlCoverage: {
        configuredSurfaceCount: 22,
        surfaceDenominator: 41,
        percent: 53.66,
        targetPercent: 100,
        targetMet: false,
        externalConfiguredSurfaceCount: 0,
        externalSurfaceDenominator: 19,
        nonExternalConfiguredSurfaceCount: 22,
        nonExternalSurfaceDenominator: 22,
        sourceDiscoveryDebtRecordCount: 1097 + RETIRED,
        recordControlReceiptPresent: false,
        recordControlReceiptCanonicalHash: null,
        watcherRegistryHash: null,
        receiptErrors: ["RECORD_CONTROL_RECEIPT_MISSING"],
      },
      operationalControlFreshness: {
        freshControlSurfaceCount: 0,
        configuredSurfaceCount: 22,
        surfaceDenominator: 41,
        percent: 0,
        targetPercent: 100,
        targetMet: false,
        liveControllerVerified: false,
        reasonCodes: [
          "LIVE_CONTROLLER_CYCLE_NOT_VERIFIED",
          "RECORD_WATCHER_REGISTRATION_NOT_VERIFIED",
        ],
      },
      fullCurrentness: false,
    });
    expect(status.surfaceSummaries).toHaveLength(41);
    expect(status).not.toHaveProperty("rawEvidence");
    expect(status).not.toHaveProperty("safeServing");
    expect(status).not.toHaveProperty("evidenceCurrentness");
    expect(status).not.toHaveProperty("operationalCurrentness");
    expect(status.maintenanceClassSummaries.EXTERNAL_RECORD).toMatchObject({
      surfaceCount: 19,
      verifiedRecords: 0,
      recordDenominator: EXTERNAL_RECORD_COUNT,
    });
    expect(status.maintenanceClassSummaries.REPLICA).toMatchObject({
      surfaceCount: 2,
      current: 0,
      evidenceDebt: 2,
    });
  });

  it("removes every unverified decision payload while retaining explicit currentness closure", () => {
    const catalog = built.documents["public-catalog.json"];
    const currentness = built.documents["record-currentness.json"];
    expect(built.documents["release-status.json"].authorizedDecisionPayloads).toEqual([]);
    expect(built.documents["release-status.json"].removedDecisionPayloads.length).toBeGreaterThan(0);
    expect(currentness.sections.every((section) =>
      !section.payloadPresent && !section.current)).toBe(true);
    expect(currentness.sections.every((section) =>
      !Object.hasOwn(catalog, section.payloadKey))).toBe(true);
    expect(catalog.RECORD_CURRENTNESS).toEqual(currentness);
  });

  it("binds the exact Worker source hash to the immutable release manifest", async () => {
    expect(await catalogSourceCanonicalHash(built.documents["public-catalog.json"]))
      .toBe(built.manifest.publicCatalogCanonicalHash);
    expect(built.manifest.recordContractHash)
      .toBe(built.documents["record-evidence.json"].recordContractHash);
    expect(built.documents["record-census.json"].externalRecordDenominator).toBe(EXTERNAL_RECORD_COUNT);
    expect(built.documents["record-evidence.json"].rows).toHaveLength(EXTERNAL_RECORD_COUNT);
    expect(built.documents["record-watch-plan.json"]).toMatchObject({
      externalSurfaceCount: 19,
      recordCount: EXTERNAL_RECORD_COUNT,
      counts: {
        watchableRecordCount: 927 + ACTIVATED,
        sourceDiscoveryDebtCount: 1097 + RETIRED,
        uniqueSourceUrlCount: 480,
      },
    });
    expect(built.manifest.recordWatchPlanCanonicalHash)
      .toBe(built.documents["record-watch-plan.json"].planCanonicalHash);
    expect(built.documents["record-control-receipt.json"]).toBeNull();
  });

  it("writes the manifest last and immutably replays every derived artifact", async () => {
    const directory = makeTempDirectory();
    writeCatalogRecordRelease({ directory, ...built });
    await expect(verifyCatalogRecordReleaseDirectory({
      root: ROOT,
      directory,
      now: new Date(GENERATED_AT),
    })).resolves.toMatchObject({
      ok: true,
      releaseId: "catalog-record-release-test",
      candidateSafeServing: { percent: 100, candidateEnforced: true },
      liveSafeServing: { percent: 0, verified: false },
      rawEvidenceBreadth: { percent: 0 },
      maintenanceCurrentness: { percent: 0 },
      operationalControlCoverage: { percent: 53.66, targetMet: false },
      operationalControlFreshness: { percent: 0, liveControllerVerified: false },
      fullCurrentness: false,
    });
  });

  it("rejects byte tampering and a replay that did not validate old versus new settings", async () => {
    const directory = makeTempDirectory();
    writeCatalogRecordRelease({ directory, ...built });
    fs.appendFileSync(path.join(directory, "public-catalog.json"), " ");
    await expect(verifyCatalogRecordReleaseDirectory({
      root: ROOT,
      directory,
      now: new Date(GENERATED_AT),
    })).rejects.toThrow("release artifact hash invalid: public-catalog.json");

    const forgedSummary = {
      schemaVersion: 1,
      type: "catalog-model-replay",
      replayId: "forged-summary",
      generatedAt: "2026-07-28T03:00:00.000Z",
      immutableInputHash: "b".repeat(64),
      oldConfigurationHash: "c".repeat(64),
      newConfigurationHash: "d".repeat(64),
      caseDenominator: 5,
      casePassCount: 5,
      criticalRegressionCount: 0,
      result: "PASS",
    };
    expect(validateImmutableModelReplay(forgedSummary, { generatedAt: GENERATED_AT }))
      .toEqual(["MODEL_REPLAY_CAPABILITY_REQUIRED"]);
    await expect(buildCatalogRecordRelease({
      root: ROOT,
      sourceCatalog: JSON.parse(
        fs.readFileSync(path.join(ROOT, "public/data/catalog.json"), "utf8"),
      ),
      modelReplay: forgedSummary,
      releaseId: "catalog-record-forged-model-replay",
      appSnapshotCommit: APP_COMMIT,
      generatedAt: GENERATED_AT,
    })).rejects.toThrow("MODEL_REPLAY_CAPABILITY_REQUIRED");
    await expect(buildCatalogRecordRelease({
      root: ROOT,
      sourceCatalog: JSON.parse(
        fs.readFileSync(path.join(ROOT, "public/data/catalog.json"), "utf8"),
      ),
      recordControlReceipt: {},
      modelReplay: replay,
      releaseId: "catalog-record-invalid-control-receipt",
      appSnapshotCommit: APP_COMMIT,
      generatedAt: GENERATED_AT,
    })).rejects.toThrow("RECORD_CONTROL_RECEIPT_SHAPE_INVALID");
  });
});
