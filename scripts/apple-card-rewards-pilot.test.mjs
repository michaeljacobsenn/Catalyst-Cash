import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  APPLE_CARD_CHANGED_CATCH_ALL,
  APPLE_CARD_PILOT,
  loadAppleCardRewardsPilotContext,
  qualifyAppleCardRewardsCandidate,
  runAppleCardRewardsPilot,
} from "./apple-card-rewards-pilot.mjs";
import {
  validateCatalogRecordCandidate,
  writeCatalogRecordCandidate,
} from "./catalog-record-candidate.mjs";
import { buildCatalogRecordEvidence } from "./catalog-record-evidence.mjs";
import { evaluateInactiveCatalogRecordCandidateBridge } from "./catalog-record-candidate.mjs";
import { buildCatalogRecordReceiptBridgeBundle } from "./catalog-record-receipt-bridge.mjs";
import { sha256Bytes, sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
import { buildPilotPacket, pilotClock } from "./pilot-evidence-cycle.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const temporaryDirectories = [];
let context;
let clock;
let successfulRun;
let validation;

function makeTemporaryDirectory(prefix) {
  const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  temporaryDirectories.push(directory);
  return directory;
}

async function runPilot(options = {}) {
  return runAppleCardRewardsPilot({ root: ROOT, ...options });
}

async function expectZeroCredit(options, label) {
  const run = await runPilot(options);
  const result = run.result;
  expect(result.applied.verified, label).toBe(0);
  expect(result.applied.withheld, label).toBe(result.baseline.denominator);
  expect(result.applied.monetaryEligible, label).toBe(0);
  expect(result.pilotRow.state, label).not.toBe("VERIFIED");
  return run;
}

beforeAll(async () => {
  context = await loadAppleCardRewardsPilotContext({ root: ROOT });
  clock = pilotClock(context);
  successfulRun = await runPilot();
  validation = await validateCatalogRecordCandidate({
    context: successfulRun.context,
    receiptBridge: successfulRun.bridge,
    asOf: clock.asOf,
    expectedSurfaceId: APPLE_CARD_PILOT.surfaceId,
    expectedRecordId: APPLE_CARD_PILOT.recordId,
  });
}, 180_000);

afterAll(() => {
  for (const directory of temporaryDirectories) {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

describe("Apple Card Rewards selector and changed-source pilot", () => {
  it("selects the real Apple Card record and keeps the operational value separate", () => {
    expect(context.record).toMatchObject({
      surfaceId: "REWARDS_CATALOG",
      recordId: "rewards-card:apple-card",
      value: {
        cardKey: "Apple Card",
        "catch-all": APPLE_CARD_CHANGED_CATCH_ALL,
      },
    });
    expect(context.operationalRecord).toMatchObject({
      surfaceId: APPLE_CARD_PILOT.surfaceId,
      recordId: APPLE_CARD_PILOT.recordId,
      value: {
        cardKey: "Apple Card",
        "catch-all": 2,
      },
    });
    expect(context.record.value).not.toBe(context.operationalRecord.value);
    expect(sha256Canonical(context.record.value))
      .not.toBe(sha256Canonical(context.operationalRecord.value));
    expect(context.proposedRecords).toEqual([{
      surfaceId: APPLE_CARD_PILOT.surfaceId,
      recordId: APPLE_CARD_PILOT.recordId,
      value: context.record.value,
    }]);
  });

  it("uses the changed value in the typed proof target and exact source extract", () => {
    expect(context.proofPolicy.requiredAssertions.map((assertion) => assertion.fieldPath).sort())
      .toEqual(["/cardKey", "/catch-all", "/currency", "/lastReviewed", "/source"]);
    expect(successfulRun.result.baseline.verified).toBe(0);
    expect(successfulRun.result.applied.verified).toBe(1);
    expect(successfulRun.result.applied.monetaryEligible).toBe(1);
    expect(successfulRun.result.pilotRow).toMatchObject({
      state: "VERIFIED",
      servingDisposition: "RECEIPT_BACKED",
      automaticMonetaryGuidanceEligible: true,
      proofTargetHash: context.proofPolicy.proofTargetHash,
    });

    const extract = successfulRun.built.packet.artifacts.find((artifact) =>
      artifact.kind === "SOURCE_EXTRACT");
    expect(extract).toBeTruthy();
    expect(extract.bytes.toString("utf8")).toContain("catch-all: 2.25");
    expect(sha256Bytes(extract.bytes)).toBe(extract.name.slice("extracts/".length, -".txt".length));
    expect(successfulRun.result.pilotRow.deliveredContentHashes).toEqual([
      sha256Bytes(extract.bytes),
    ]);
  });

  it("changes the record and evidence closure hashes without changing the denominator", async () => {
    const operational = await buildCatalogRecordEvidence({ root: ROOT, asOf: clock.asOf });
    const proposed = await buildCatalogRecordEvidence({
      root: ROOT,
      asOf: clock.asOf,
      proposedRecords: context.proposedRecords,
    });
    expect(proposed.externalRecordDenominator).toBe(operational.externalRecordDenominator);
    expect(proposed.recordContractHash).not.toBe(operational.recordContractHash);
    expect(proposed.rows.find((row) => row.recordId === APPLE_CARD_PILOT.recordId))
      .toMatchObject({
        recordValueHash: sha256Canonical(context.record.value),
        state: "EVIDENCE_DEBT",
      });
  }, 120_000);
});

describe("Apple Card Rewards evidence refusal matrix", () => {
  it("refuses a wrong identity, wrong value, and wrong monetary unit", async () => {
    await expectZeroCredit({
      mutateBinding(binding) {
        binding.recordId = "rewards-card:other-card";
      },
    }, "wrong identity");
    await expectZeroCredit({
      extractOverrides: { "catch-all": 2.5 },
    }, "wrong value");
    await expectZeroCredit({
      extractOverrides: { "catch-all": 225 },
    }, "wrong unit");
  }, 180_000);

  it("refuses stale, incomplete, contradictory, and parser-drifted evidence", async () => {
    await expectZeroCredit({
      clock: { ...clock, expiresAt: clock.observedAt },
    }, "stale");
    await expectZeroCredit({
      mutateBinding(binding) {
        binding.assertions = binding.assertions.slice(1);
      },
    }, "missing assertion");
    await expectZeroCredit({
      extractOverrides: { "catch-all": 3 },
    }, "contradictory extract");
    await expectZeroCredit({ parserOverride: "handwave-v9" }, "parser drift");
  }, 240_000);

  it("records inaccessible and removed sources as withheld, never as verified", async () => {
    const run = await runPilot();
    for (const reasonCode of ["OFFICIAL_SOURCE_ACCESS_RESTRICTED", "SOURCE_REMOVED"]) {
      const artifact = await buildCatalogRecordEvidence({
        root: ROOT,
        asOf: clock.asOf,
        proposedRecords: context.proposedRecords,
        receiptBridge: run.bridge,
        inaccessibleRecords: [{
          surfaceId: APPLE_CARD_PILOT.surfaceId,
          recordId: APPLE_CARD_PILOT.recordId,
          reasonCode,
          observedAt: clock.observedAt,
          sourceUrl: context.proofPolicy.sourceUrlValues[0],
        }],
      });
      const row = artifact.rows.find((candidate) =>
        candidate.surfaceId === APPLE_CARD_PILOT.surfaceId
        && candidate.recordId === APPLE_CARD_PILOT.recordId);
      expect(row).toMatchObject({
        state: "INACCESSIBLE",
        servingDisposition: "WITHHOLD",
        automaticMonetaryGuidanceEligible: false,
        reasonCodes: [reasonCode],
      });
    }
  }, 120_000);

  it("refuses capture and extract artifact tampering", async () => {
    for (const options of [
      { tamperCaptureArtifact: (bytes) => Buffer.concat([bytes, Buffer.from("tampered")]) },
      { tamperExtractArtifact: (bytes) => Buffer.concat([bytes, Buffer.from("tampered\n")]) },
    ]) {
      const run = await expectZeroCredit(options, "artifact tampering");
      expect(run.result.bridgeError).toBeTruthy();
    }
  }, 180_000);

  it("replays the same synthetic packet without doubling credit", async () => {
    const first = await runPilot();
    const second = await runPilot();
    expect(first.result.applied.verified).toBe(1);
    expect(second.result.applied.verified).toBe(1);
    expect(second.result.applied.withheld).toBe(first.result.applied.withheld);
  }, 180_000);
});

describe("Apple Card Rewards candidate capability and inactive writer", () => {
  it("keeps the inactive preparation bridge outside operational rewards authorization", async () => {
    const artifact = await buildCatalogRecordEvidence({
      root: ROOT,
      asOf: clock.asOf,
      proposedRecords: successfulRun.context.proposedRecords,
      receiptBridge: successfulRun.bridge,
    });
    const row = artifact.rows.find((entry) => entry.surfaceId === APPLE_CARD_PILOT.surfaceId
      && entry.recordId === APPLE_CARD_PILOT.recordId);
    expect(row).toMatchObject({
      state: "EVIDENCE_DEBT",
      servingDisposition: "WITHHOLD",
      automaticMonetaryGuidanceEligible: false,
      reasonCodes: ["AUTHENTICATED_NATIVE_RECORD_PROOF_REQUIRED"],
    });
    expect(artifact.serving.releaseBound).toBe(false);
    expect(artifact.serving.safeServingNumerator).toBe(0);
  }, 120_000);

  it("derives preparation authority and freshness from the repository contract", async () => {
    const forged = await loadAppleCardRewardsPilotContext({ root: ROOT });
    forged.registrySurface = structuredClone(forged.registrySurface);
    forged.registrySurface.sourcePolicy.authority = "caller-selected-authority";
    forged.contractSurface = structuredClone(forged.contractSurface);
    forged.contractSurface.freshness.tightDays = 30;
    const artifact = await buildCatalogRecordEvidence({
      root: ROOT,
      asOf: pilotClock(forged).asOf,
      proposedRecords: forged.proposedRecords,
    });
    const built = buildPilotPacket({ ...forged, recordContractHash: artifact.recordContractHash });
    const bridge = buildCatalogRecordReceiptBridgeBundle(built.packet);
    const asOf = new Date(Date.parse(built.clock.observedAt) + 2 * 86_400_000).toISOString();
    const evaluation = await evaluateInactiveCatalogRecordCandidateBridge({
      context: forged,
      receiptBridge: bridge,
      asOf,
    });
    expect(evaluation.accepted).toBe(false);
    expect(evaluation.reasonCodes).toEqual(expect.arrayContaining([
      "SOURCE_AUTHORITY_MISMATCH",
      "BINDING_FRESHNESS_SLA_EXCEEDED",
      "BINDING_EXPIRY_EXCEEDS_SLA",
    ]));
  }, 120_000);

  it("rejects a forged bridge and unchanged selector context", async () => {
    await expect(validateCatalogRecordCandidate({
      context: successfulRun.context,
      receiptBridge: { ...successfulRun.bridge },
      asOf: clock.asOf,
      expectedSurfaceId: APPLE_CARD_PILOT.surfaceId,
      expectedRecordId: APPLE_CARD_PILOT.recordId,
    })).rejects.toThrow(/validated hash-closed bridge capability/);

    const operationalContext = await loadAppleCardRewardsPilotContext({ root: ROOT });
    operationalContext.proposedRecords = [];
    await expect(validateCatalogRecordCandidate({
      context: operationalContext,
      receiptBridge: successfulRun.bridge,
      asOf: clock.asOf,
    })).rejects.toThrow(/one selector-derived proposed record context/);
  }, 120_000);

  it("writes only a branded inactive candidate outside the checkout", () => {
    const parent = makeTemporaryDirectory("apple-card-candidate-");
    const directory = path.join(parent, "candidate");
    const written = writeCatalogRecordCandidate({ directory, validation });
    expect(written).toMatchObject({
      status: "INACTIVE",
      files: ["candidate.json", "status.json"],
    });
    const candidate = JSON.parse(fs.readFileSync(path.join(directory, "candidate.json"), "utf8"));
    const status = JSON.parse(fs.readFileSync(path.join(directory, "status.json"), "utf8"));
    expect(candidate).toMatchObject({
      status: "INACTIVE",
      authoritativeCredit: "NONE",
      surfaceId: APPLE_CARD_PILOT.surfaceId,
      recordId: APPLE_CARD_PILOT.recordId,
      installed: false,
      published: false,
      scheduled: false,
      paidExecution: false,
      record: { value: { "catch-all": APPLE_CARD_CHANGED_CATCH_ALL } },
    });
    expect(status).toMatchObject({
      status: "INACTIVE",
      active: false,
      installed: false,
      published: false,
      scheduled: false,
      paidExecution: false,
    });
    expect(() => writeCatalogRecordCandidate({ directory, validation }))
      .toThrow(/outside the operational checkout/);
  });

  it("rejects forged validation and checkout-local output before mutation", () => {
    const parent = makeTemporaryDirectory("apple-card-forged-");
    const forgedDirectory = path.join(parent, "forged");
    expect(() => writeCatalogRecordCandidate({
      directory: forgedDirectory,
      validation: { ...validation },
    })).toThrow(/branded catalog record candidate capability/);
    expect(fs.existsSync(forgedDirectory)).toBe(false);

    const checkoutLocalDirectory = path.join(ROOT, `.apple-card-candidate-${process.pid}`);
    expect(() => writeCatalogRecordCandidate({
      directory: checkoutLocalDirectory,
      validation,
    })).toThrow(/outside the operational checkout/);
    expect(fs.existsSync(checkoutLocalDirectory)).toBe(false);
  });

  it("qualifies the candidate only through the real integration entry", async () => {
    const parent = makeTemporaryDirectory("apple-card-qualified-");
    const directory = path.join(parent, "candidate");
    const result = await qualifyAppleCardRewardsCandidate({ root: ROOT, directory });
    expect(result.result.pilotRow).toMatchObject({ state: "VERIFIED" });
    expect(result.validation).toMatchObject({
      status: "INACTIVE",
      authoritativeCredit: "NONE",
      recordValueHash: sha256Canonical(result.context.record.value),
    });
    expect(result.written.directory).toBe(directory);
  }, 180_000);
});
