import fs from "node:fs";
import { createHash } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";

import {
  OMITTED_TARGETS,
  PILOT_CARD_NAMES,
  acquirePilotGroupLock,
  assertCompleteGroupObservation,
  buildPilotManifestBody,
  pilotGroupCampaign,
  pilotGroupStarts,
  withManifestDigest,
} from "./option-b-pilot-package.mjs";
import { APPROVED_ACQUISITION_LEDGER } from "./acquisition-approved-extension.mjs";

const SNAPSHOT = "1".repeat(40);
const PREPARED_AT = "2026-09-12T20:30:00.000Z";
const hasRetainedCensus = fs.existsSync(path.join(path.dirname(APPROVED_ACQUISITION_LEDGER),
  "release-evidence-gap-package/operational-feasibility-census.json"));
const manifestPath = new URL("../catalog/option-b-pilot-manifest.json", import.meta.url);
const manifestBytes = fs.readFileSync(manifestPath);
const committedManifest = JSON.parse(manifestBytes);
const hashBytes = bytes => createHash("sha256").update(bytes).digest("hex");
const digest = committedManifest.accounting.baselineLedgerHash;

describe("Option B supervised pilot package", () => {
  it("closes ten independent URL groups inside the existing allowance", async () => {
    const body = committedManifest;
    // Exact historical preparation from5c2ce569; it conveys no current341 authority.
    expect(hashBytes(manifestBytes)).toBe("5d30e45cf448ab8bf514e9e5e603f79c0fb821b13ca86581effcd07fdbfda69a");
    const { manifestDigest: _digest, ...unsignedBody } = body;
    expect(withManifestDigest(unsignedBody).manifestDigest).toBe(body.manifestDigest);
    expect(body.selectedRecords.map((row) => row.cardName)).toEqual(PILOT_CARD_NAMES);
    expect(body.sourceGroups).toHaveLength(10);
    expect(new Set(body.sourceGroups.map((group) => group.sourceUrl))).toHaveProperty("size", 10);
    expect(body.accounting).toMatchObject({ baselineStarts: 431, remainingAtBaseline: 169, nominalPilotStarts: 10, maximumPilotStarts: 50, remainingAfterMaximum: 119, discoveryStarts: 0 });
    expect(body.policy).toMatchObject({
      globalRecordDenominator: 339, selectedTargetCount: 10,
      currentEligibleRecordCount: 0, currentUnavailableRecordCount: 339,
      expectedEligibleAfterCompleteAuthority: 10, rotatingDemonstration: "WITHHELD",
    });
    expect(body.operationallyReady).toBe(false);
  });

  it.skipIf(!hasRetainedCensus)("refuses current semantic drift against the retained339 preparation without rewriting inputs", async () => {
    const inputs = [manifestPath, new URL("../public/data/catalog.json", import.meta.url),
      new URL("../catalog/evidence/rewards-evidence-observations.json", import.meta.url),
      APPROVED_ACQUISITION_LEDGER,
      path.join(path.dirname(APPROVED_ACQUISITION_LEDGER), "release-evidence-gap-package/operational-feasibility-census.json")];
    const before = inputs.map(file => hashBytes(fs.readFileSync(file)));
    await expect(buildPilotManifestBody({ applicationSnapshotCommit: SNAPSHOT, preparedAt: PREPARED_AT, baselineLedgerHash: digest }))
      .rejects.toMatchObject({ name: "TypeError", message: "retained semantic preparation drifted: Costco Anywhere Visa Business Card by Citi" });
    expect(inputs.map(file => hashBytes(fs.readFileSync(file)))).toEqual(before);
  });

  it("preserves full per-record assertions and proves retained bytes are preparation only", async () => {
    const body = committedManifest;
    for (const record of body.selectedRecords) {
      expect(record.requiredAssertions.length).toBeGreaterThan(0);
      expect(record.retainedPreparation).toMatchObject({ prepared: true, operationalAuthorization: false, currentOperationalProof: false });
      expect(record.retainedPreparation.nativeExtractHash).toMatch(/^[a-f0-9]{64}$/);
      expect(record.retainedPreparation.wireResponseHash).toMatch(/^[a-f0-9]{64}$/);
    }
  });

  it("reconciles only derivative claim bindings while retaining source/fact/assertion bytes", () => {
    expect(committedManifest.preparationQualification).toMatchObject({
      sourceGroupsHash: "cb78c2200f0d6c3721f6688d36120eee2d4ed10c57d6e0a9950fe6b5a584e205",
      recordAssertionsHash: "9754584c8ae012e4a74b1d9f4676f4aec9d7d82816d8c8ca19316566f17706a7",
      currentSemanticEvidence: "EVIDENCE_DEBT", freshRecordBoundProofRequired: true,
    });
    expect(committedManifest.preparationQualification.currentSemanticClaimBindingDrift).toEqual([]);
    expect(committedManifest.preparationQualification.reconciledSemanticClaimBindings.map(row => row.cardName))
      .toEqual(["Costco Anywhere Visa Business Card by Citi", "Costco Anywhere Visa Card by Citi"]);
    for (const row of committedManifest.preparationQualification.reconciledSemanticClaimBindings) {
      expect(row.currentClaimSetHash).not.toBe(row.retainedClaimSetHash);
      expect(row).toMatchObject({ classification: "DERIVATIVE_PARSER_BINDING_ONLY",
        changedComponent: "cap:gas.anchorGroups", sourceOrFactAdoption: "NONE",
        freshRecordBoundProofRequired: true });
    }
    expect(committedManifest.selectedRecords.filter(row => row.cardName.startsWith("Costco Anywhere"))
      .every(row => row.claimSetHash === "ba8c650c86e7c5a4d36642012f7be5eb18f88b0dc88305b6b4d675e17d0795fb"))
      .toBe(true);
  });

  it("keeps the Chase parent and rotating period as explicit debt", () => {
    expect(OMITTED_TARGETS).toEqual(expect.arrayContaining([
      expect.objectContaining({ recordId: "rewards-card:chase-freedom" }),
      expect.objectContaining({ recordId: "rotating:chase-freedom:2026-Q3", parentRecordId: "rewards-card:chase-freedom" }),
    ]));
  });

  it("binds the complete body so substitutions change the digest", async () => {
    const { manifestDigest: _manifestDigest, ...body } = committedManifest;
    const manifest = withManifestDigest(body);
    const changed = structuredClone(body);
    changed.selectedRecords[0].recordId = "rewards-card:forged";
    expect(withManifestDigest(changed).manifestDigest).not.toBe(manifest.manifestDigest);
  });

  it("stops after retaining any incomplete or multi-record acquisition outcome", () => {
    expect(() => assertCompleteGroupObservation({ observations: [] })).toThrow(/complete verified record/);
    expect(() => assertCompleteGroupObservation({ observations: [
      { semanticStatus: "VERIFIED" }, { semanticStatus: "VERIFIED" },
    ] })).toThrow(/complete verified record/);
    expect(() => assertCompleteGroupObservation({ observations: [
      { semanticStatus: "EVIDENCE_DEBT" },
    ] })).toThrow(/complete verified record/);
    expect(() => assertCompleteGroupObservation({ observations: [
      { semanticStatus: "VERIFIED" },
    ] })).not.toThrow();
  });

  it("counts a group's starts across interrupted attempts by its durable campaign", () => {
    const campaign = pilotGroupCampaign(3);
    const bytes = Buffer.from([
      { type: "START", at: "2026-09-12T20:00:00.000Z", campaign, host: "www.citi.com", transport: "https.request" },
      { type: "START", at: "2026-09-12T20:00:01.000Z", campaign: pilotGroupCampaign(2), host: "www.citi.com", transport: "https.request" },
      { type: "START", at: "2026-09-12T20:00:02.000Z", campaign, host: "www.citi.com", transport: "https.request" },
    ].map((row) => JSON.stringify(row)).join("\n") + "\n");
    expect(pilotGroupStarts(bytes, 3)).toBe(2);
    expect(pilotGroupStarts(bytes, 2)).toBe(1);
  });

  it("serializes one campaign group across processes and distinct manifest directories", () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "option-b-pilot-lock-"));
    fs.mkdirSync(path.join(directory, "manifest-a"));
    fs.mkdirSync(path.join(directory, "manifest-b"));
    const campaignLockRoot = path.join(directory, ".campaign-locks");
    const held = acquirePilotGroupLock(campaignLockRoot, 0);
    const moduleUrl = new URL("./option-b-pilot-package.mjs", import.meta.url).href;
    const childSource = `import { acquirePilotGroupLock } from ${JSON.stringify(moduleUrl)}; const lock = acquirePilotGroupLock(${JSON.stringify(campaignLockRoot)}, 0); lock.release();`;
    const blocked = spawnSync(process.execPath, ["--input-type=module", "-e", childSource], { encoding: "utf8" });
    expect(blocked.status).not.toBe(0);
    expect(blocked.stderr).toContain("pilot source group is locked");
    held.release();
    const admitted = spawnSync(process.execPath, ["--input-type=module", "-e", childSource], { encoding: "utf8" });
    expect(admitted.status).toBe(0);
    fs.rmSync(directory, { recursive: true, force: true });
  });
});
