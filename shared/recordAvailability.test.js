import fs from "node:fs";
import { describe, expect, it, vi } from "vitest";

import {
  signCatalogEnvelope,
  verifyCatalogEnvelopeSignature,
} from "./catalogEnvelopeSignature.js";
import {
  buildRewardsBaselineDescriptor,
  deriveRewardsAvailabilityRecords,
} from "./rewardsRecordIdentity.js";
import {
  createRewardsRecordCapability,
  isRewardsRecordCapability,
  isRewardsRecordCapabilityCurrent,
} from "./rewardsRecordCapability.js";
import {
  hashRecordAvailabilityStates,
  resolveTrustedRewardsBaseline,
  rewardsBaselineReleaseDigest,
  RECORD_AUTHORIZATION_MODES,
  validateRewardsAvailabilityProjection,
} from "./recordAvailability.js";
import { legacyRewardsRecordSubset } from "./rewardsRecordInventory.js";
import { buildCatalogRecordEvidence } from "../scripts/catalog-record-evidence.mjs";
import { buildRecordCurrentnessPayload } from "../scripts/catalog-record-currentness-payload.mjs";

const NOW = "2026-07-28T04:00:00.000Z";
const COMMIT = "b".repeat(40);
const RELEASE = "record-v2-test";
const ROOT = process.cwd();

async function fixture() {
  const catalog = JSON.parse(fs.readFileSync("public/data/catalog.json", "utf8"));
  const evidence = await buildCatalogRecordEvidence({ root: ROOT, asOf: NOW });
  const baselineRecords = buildRewardsBaselineDescriptor(
    catalog.REWARDS_CATALOG,
    "a".repeat(64),
  ).records;
  const trustedBaseline = resolveTrustedRewardsBaseline({
    kind: "BUILT_IN",
    releaseDigest: rewardsBaselineReleaseDigest({ kind: "BUILT_IN", records: baselineRecords }),
    records: baselineRecords,
  });
  const currentness = await buildRecordCurrentnessPayload({
    catalog,
    evidence,
    releaseId: RELEASE,
    appSnapshotCommit: COMMIT,
    generatedAt: NOW,
    rewardsAuthorizationMode: RECORD_AUTHORIZATION_MODES.PER_RECORD,
    trustedRewardsBaseline: trustedBaseline,
  });
  const section = currentness.sections.find((row) => row.payloadKey === "REWARDS_CATALOG");
  return { catalog, evidence, trustedBaseline, currentness, section };
}

describe("closed per-record rewards availability contract", () => {
  it("keeps all 341 identities and derives coverage from explicit unavailable states", async () => {
    const { section, trustedBaseline, catalog } = await fixture();
    const projection = section.recordAvailability;
    expect(projection.authorizationMode).toBe("PER_RECORD");
    expect(projection.recordStates).toHaveLength(341);
    expect(projection.eligibleRecordCount).toBe(0);
    expect(projection.unavailableRecordCount).toBe(341);
    expect(validateRewardsAvailabilityProjection(projection, {
      trustedBaseline,
      expectedRecords: deriveRewardsAvailabilityRecords(catalog.REWARDS_CATALOG),
      releaseId: RELEASE,
      appSnapshotCommit: COMMIT,
      generatedAt: NOW,
      now: NOW,
    })).toEqual([]);
  });

  it("preserves the exact legacy339 projection and schema1 baseline digest", async () => {
    const { section, trustedBaseline, catalog } = await fixture();
    const records = legacyRewardsRecordSubset(trustedBaseline.records);
    const baseline = resolveTrustedRewardsBaseline({ kind: "BUILT_IN", records,
      releaseDigest: rewardsBaselineReleaseDigest({ kind: "BUILT_IN", records }) });
    expect(Object.keys(baseline).sort()).toEqual(["kind", "recordSetHash", "records", "releaseDigest"]);
    const projection = structuredClone(section.recordAvailability);
    projection.baseline = { kind: baseline.kind, releaseDigest: baseline.releaseDigest, recordSetHash: baseline.recordSetHash };
    projection.recordStates = legacyRewardsRecordSubset(projection.recordStates);
    projection.recordStatesHash = hashRecordAvailabilityStates(projection.recordStates);
    projection.unavailableRecordCount = 339;
    expect(validateRewardsAvailabilityProjection(projection, { trustedBaseline: baseline,
      expectedRecords: legacyRewardsRecordSubset(deriveRewardsAvailabilityRecords(catalog.REWARDS_CATALOG)),
      releaseId: RELEASE, appSnapshotCommit: COMMIT, generatedAt: NOW, now: NOW })).toEqual([]);
    expect(validateRewardsAvailabilityProjection(projection, { trustedBaseline,
      expectedRecords: deriveRewardsAvailabilityRecords(catalog.REWARDS_CATALOG),
      releaseId: RELEASE, appSnapshotCommit: COMMIT, generatedAt: NOW, now: NOW }))
      .toContain("record_availability_identity_closure_invalid");
  });

  it.each([
    ["omitted identity", (p) => p.recordStates.pop()],
    ["extra identity", (p) => p.recordStates.push({ ...p.recordStates[0], recordId: "rewards-card:extra" })],
    ["duplicate identity", (p) => { p.recordStates[1] = structuredClone(p.recordStates[0]); }],
    ["denominator drift", (p) => { p.eligibleRecordCount = 1; }],
    ["self nominated baseline", (p) => { p.baseline.releaseDigest = "c".repeat(64); }],
    ["changed unavailable value", (p) => { p.recordStates[0].recordValueHash = "d".repeat(64); }],
    ["mixed release", (p) => { p.recordStates[0].releaseId = "other-release"; }],
  ])("rejects %s", async (_label, mutate) => {
    const { section, trustedBaseline, catalog } = await fixture();
    const projection = structuredClone(section.recordAvailability);
    mutate(projection);
    expect(validateRewardsAvailabilityProjection(projection, {
      trustedBaseline,
      expectedRecords: deriveRewardsAvailabilityRecords(catalog.REWARDS_CATALOG),
      releaseId: RELEASE,
      appSnapshotCommit: COMMIT,
      generatedAt: NOW,
      now: NOW,
    }).length).toBeGreaterThan(0);
  });

  it("rejects semantic-only proof, expired lifecycle, and an invalid rotating quarter", async () => {
    const { section, trustedBaseline, catalog } = await fixture();
    const expectedRecords = deriveRewardsAvailabilityRecords(catalog.REWARDS_CATALOG);
    for (const mutate of [
      (state) => {
        state.status = "ELIGIBLE";
        state.baselineRecordValueHash = null;
        state.unavailableReasonCodes = [];
        state.observedAt = NOW;
        state.expiresAt = "2026-07-29T04:00:00.000Z";
        state.evidenceBindingHash = "e".repeat(64);
        state.nativeBindingHash = "f".repeat(64);
        state.receiptRowHash = "1".repeat(64);
      },
      (state) => {
        state.status = "ELIGIBLE";
        state.baselineRecordValueHash = null;
        state.unavailableReasonCodes = [];
        state.observedAt = "2026-07-28T01:00:00.000Z";
        state.expiresAt = "2026-07-28T03:00:00.000Z";
        state.evidenceBindingHash = "e".repeat(64);
        state.nativeBindingHash = "f".repeat(64);
        state.receiptRowHash = "1".repeat(64);
      },
      (state) => {
        state.recordId = "rotating:card:2026-Q9";
      },
    ]) {
      const projection = structuredClone(section.recordAvailability);
      mutate(projection.recordStates[0]);
      projection.eligibleRecordCount = projection.recordStates
        .filter((state) => state.status === "ELIGIBLE").length;
      projection.unavailableRecordCount = 341 - projection.eligibleRecordCount;
      projection.recordStatesHash = hashRecordAvailabilityStates(projection.recordStates);
      expect(validateRewardsAvailabilityProjection(projection, {
        trustedBaseline,
        expectedRecords,
        releaseId: RELEASE,
        appSnapshotCommit: COMMIT,
        generatedAt: NOW,
        now: NOW,
      }).length).toBeGreaterThan(0);
    }
  });

  it("does not accept a caller-supplied baseline descriptor as authority", async () => {
    const { section, catalog } = await fixture();
    const projection = structuredClone(section.recordAvailability);
    const descriptor = buildRewardsBaselineDescriptor(catalog.REWARDS_CATALOG, "a".repeat(64));
    expect(validateRewardsAvailabilityProjection(projection, {
      trustedBaseline: descriptor,
      expectedRecords: deriveRewardsAvailabilityRecords(catalog.REWARDS_CATALOG),
      releaseId: RELEASE,
      appSnapshotCommit: COMMIT,
      generatedAt: NOW,
      now: NOW,
    })).toContain("record_availability_trusted_baseline_required");
  });

  it("requires a cryptographically verified PER_RECORD envelope before issuing the typed capability", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(NOW));
    const { currentness, trustedBaseline, catalog, evidence } = await fixture();
    const pair = await crypto.subtle.generateKey(
      { name: "ECDSA", namedCurve: "P-256" },
      true,
      ["sign", "verify"],
    );
    const keyId = "record-v2-test-key";
    const envelope = await signCatalogEnvelope({
      REWARDS_CATALOG: catalog.REWARDS_CATALOG,
      REWARDS_EVIDENCE: catalog.REWARDS_EVIDENCE,
      RECORD_CURRENTNESS: currentness,
    }, {
      keyId,
      privateKeyPkcs8: Buffer.from(
        await crypto.subtle.exportKey("pkcs8", pair.privateKey),
      ).toString("base64url"),
    });
    expect(() => createRewardsRecordCapability({
      envelope,
      trustedBaseline,
      expectedRecords: deriveRewardsAvailabilityRecords(catalog.REWARDS_CATALOG),
      rewardsEvidenceReceipt: catalog.REWARDS_EVIDENCE,
      evidenceRows: evidence.rows,
      isReleaseRevoked: () => false,
      now: NOW,
    })).toThrow("verified catalog envelope required");

    const verification = await verifyCatalogEnvelopeSignature(envelope, {
      pinnedKeys: {
        [keyId]: Buffer.from(
          await crypto.subtle.exportKey("spki", pair.publicKey),
        ).toString("base64url"),
      },
    });
    expect(verification.valid).toBe(true);
    expect(() => createRewardsRecordCapability({
      envelope,
      trustedBaseline,
      expectedRecords: deriveRewardsAvailabilityRecords(catalog.REWARDS_CATALOG),
      rewardsEvidenceReceipt: { ...catalog.REWARDS_EVIDENCE, generatedAt: "2026-07-29T04:00:00.000Z" },
      evidenceRows: evidence.rows,
      isReleaseRevoked: () => false,
      now: NOW,
    })).toThrow("signed rewards evidence binding required");
    const capability = createRewardsRecordCapability({
      envelope,
      trustedBaseline,
      expectedRecords: deriveRewardsAvailabilityRecords(catalog.REWARDS_CATALOG),
      rewardsEvidenceReceipt: catalog.REWARDS_EVIDENCE,
      evidenceRows: evidence.rows,
      now: NOW,
      isReleaseRevoked: () => false,
    });
    expect(isRewardsRecordCapability(capability)).toBe(true);
    expect(capability.getRecord("rewards-card:1-67-cash-back-visa")).toBeNull();
    expect(capability.getState("rewards-card:1-67-cash-back-visa").status).toBe("UNAVAILABLE");
    expect(isRewardsRecordCapabilityCurrent(capability, NOW)).toBe(true);
    vi.useRealTimers();
  });
});
