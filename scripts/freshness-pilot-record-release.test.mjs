// Guards on the pilot-scope record release assembler. The acceptance oracle for a whole
// release is the accepted runtime's own reader, exercised in
// `freshness-record-release-candidate.test.mjs` (empty closure) and in the exact lane
// (evidence-bearing, over the real child's attempt and the real compiler). What is tested here
// is the refusals and the self-description — the things the reader does not check for us.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
import { completeDisposableNativeRelease, createDisposableNativeRewards } from "./test-helpers/disposable-native-rewards.mjs";
import { buildCatalogRecordWatchPlan } from "./catalog-record-watch-plan.mjs";
import { buildNativeRewardsBridgeCandidate } from "./rewards-native-record-consumer-compiler.mjs";
import {
  assemblePilotScopedRecordRelease, buildPilotModelReplayApplicability, buildPilotReleaseStatus,
  readPilotScopedRecordReleaseProducerSeal, readPilotScopedRecordReleaseWriterReceipt,
  writePilotScopedRecordRelease, PILOT_RECORD_RELEASE_ARTIFACT_NAMES,
} from "./freshness-pilot-record-release.mjs";

const NOW = "2026-09-22T12:00:00.000Z";
const SNAPSHOT = "e".repeat(39) + "1";
const CONTRACT = sha256Canonical("pilot-contract");
const hash = (value) => sha256Canonical(value);

function planRecord(surfaceId, recordId) {
  return {
    surfaceId, recordId,
    recordValueHash: hash([surfaceId, recordId, "value"]),
    proofTargetHash: hash([surfaceId, recordId, "target"]),
    adapterId: "pilot-html-v2",
    adapterContractHash: hash("adapter"),
    sourceAuthority: "official-issuer-product-or-program-terms",
    minimumAuthoritativeSources: 1,
    tombstone: false,
    deterministicExtractionEligible: true,
    automaticMonetaryGuidanceEligible: false,
    evidenceDebtReasonCodes: ["RECEIPT_MISSING"],
    requiredAssertions: [
      { fieldPath: "/cardKey", role: "IDENTITY", value: recordId, proofUnit: "field:/cardKey" },
      { fieldPath: "/rate", role: "MONETARY_FACT", value: 1.5, proofUnit: "field:/rate" },
    ],
  };
}

function plan() {
  const records = [planRecord("REWARDS_CATALOG", "a"), planRecord("ROTATING_CATEGORIES", "b")];
  const base = {
    schemaVersion: 2, type: "catalog-record-watch-plan", generatedAt: NOW,
    recordMetricVersion: "pilot-metric-v1", registryVersion: "pilot-registry-v1",
    recordContractHash: CONTRACT, typedAdapterContractHash: hash("typed-adapter"),
    maintainedSurfaceCount: 2, externalSurfaceCount: 2, nonExternalSurfaceCount: 0,
    recordCount: records.length, records,
    surfaceSummaries: ["REWARDS_CATALOG", "ROTATING_CATEGORIES"].map((surfaceId) => ({
      surfaceId, sourceAuthority: "official-issuer-product-or-program-terms",
      freshnessSlaDays: 1, recordDenominator: 1,
    })),
  };
  return { ...base, planCanonicalHash: hash(base) };
}

function bridge({ generatedAt = NOW, bindings = [] } = {}) {
  const pinned = bindings.length > 0;
  return buildNativeRewardsBridgeCandidate({
    generatedAt, recordContractHash: CONTRACT, manifestId: "catalog-record-pilot-bridge",
    provenance: {
      sourceRegistryCanonicalHash: pinned ? hash("registry") : null,
      watcherRuntimePackageRootHash: pinned ? hash("runtime") : null,
      officialHostRoleTrustStoreCanonicalHash: pinned ? hash("host-trust") : null,
      watcherTransportTrustStoreCanonicalHash: pinned ? hash("transport-trust") : null,
    },
    collections: {
      "host-approvals.json": [], "host-attestations.json": [], "judge-acknowledgements.json": [],
      "official-host-approval-sets.json": [], "receipt-bindings.json": bindings,
      "transport-provenance-receipts.json": [],
    },
  });
}

function binding(record, { observedAt = NOW, expiresAt = "2026-09-22T12:30:00.000Z" } = {}) {
  return {
    schemaVersion: 4, adapterId: record.adapterId, adapterContractHash: record.adapterContractHash,
    surfaceId: record.surfaceId, recordId: record.recordId,
    recordValueHash: record.recordValueHash, proofTargetHash: record.proofTargetHash,
    observedAt, expiresAt, sourceAuthority: record.sourceAuthority,
    sources: [{ url: "https://example.test/" + record.recordId, contentHash: hash(record.recordId) }],
    assertions: record.requiredAssertions,
  };
}

const RECONCILIATION = "2026-08-02.2";
function assemble(overrides = {}) {
  const p = overrides.plan ?? plan();
  const bindings = overrides.bindings ?? [];
  return assemblePilotScopedRecordRelease({
    plan: p, appSnapshotCommit: SNAPSHOT, releaseId: "pilot-records-1", generatedAt: NOW,
    receiptBridge: overrides.receiptBridge ?? bridge({ bindings }), bindings,
    guidance: { contractVersion: "catalog-record-pilot-guidance-v1",
      controlContractHash: hash("control"), enforcementBundleHash: hash("enforcement") },
    reconciliationVersion: RECONCILIATION, hashJson: sha256Canonical, approvalRoles: [],
    ...overrides.args,
  });
}

describe("the release names itself, and cannot be dressed as a FULL-lane artifact", () => {
  it("refuses a release id from the FULL lane's family", () => {
    for (const releaseId of [
      "catalog-record-v19.1-abc-20260803T150533Z",
      "catalog-record-v-19.1-abc",
      "catalog-record-19.1-abc",
      "catalog-record-vNEXT-abc",
      "CATALOG-RECORD-V19.1-abc",
      " catalog-record-v19.1",
      "catalog-record-anything",
      "catalog-records-anything",
      "catalogrecord-anything",
      "catalog_record-anything",
      // Underscore after the prefix: a `\b`-based rule let this one back in once.
      "catalog-record_v20-abc",
      "catalog..records-abc",
      "pilot-v19.1-anchor",
    ]) {
      expect(() => assemble({ args: { releaseId } }), releaseId)
        .toThrow(/PILOT_RELEASE_ID_IMPERSONATES_FULL_LANE/);
    }
    // An id that is not FULL-lane but is still not a plain identifier — leading whitespace, a
    // look-alike separator, an embedded path — is refused on shape.
    for (const releaseId of [" pilot-records", "pilot\u2010records", "pilot/records", "-pilot-records"]) {
      expect(() => assemble({ args: { releaseId } }), releaseId)
        .toThrow(/PILOT_RELEASE_ID_SHAPE_INVALID/);
    }
    // The ids the pilot's own tooling and fixtures use stay accepted, and so does this repo's
    // own `<date>.<n>` convention, which a bare `19.1` rule would have refused.
    for (const releaseId of ["offline-pilot-records", "offline-bounded-governed",
      "disposable-native-release", "pilot-records-1", "pilot-2026-09-19.1"]) {
      expect(() => assemble({ args: { releaseId } }), releaseId).not.toThrow();
    }
  });

  it("declares the lane, the custody and the absent authorisations in release-status.json", () => {
    const release = assemble();
    expect(release.documents["release-status.json"]).toMatchObject({
      type: "catalog-record-pilot-release-status", lane: "SCOPED_PILOT", custody: "PILOT_ISOLATED",
      promotable: false, publicationAuthorization: false, servingAuthorization: false,
      evidenceClass: "EMPTY_CLOSURE", bindingCount: 0,
    });
  });

  it("marks an evidence-bearing release as such", () => {
    const p = plan();
    const bindings = p.records.map((record) => binding(record));
    expect(assemble({ plan: p, bindings }).documents["release-status.json"])
      .toMatchObject({ evidenceClass: "PILOT_OBSERVED_EVIDENCE", bindingCount: 2 });
  });
});

describe("model-replay applicability is a statement, not an empty object", () => {
  it("declares non-applicability with the lane's zero model roles", () => {
    const replay = assemble().documents["model-replay.json"];
    expect(replay).toMatchObject({
      type: "catalog-record-model-replay-applicability", lane: "SCOPED_PILOT",
      applicable: false, modelRoleCount: 0, replaySuiteCount: 0,
      reason: "MODEL_ROLES_NOT_OPERATED_IN_THIS_LANE", recordContractHash: CONTRACT,
    });
    // The accepted runtime's own fixture ships `{}` here; a pilot release never does, and the
    // slot must not be mistakable for a replay result.
    expect(sha256Canonical(replay)).not.toBe(sha256Canonical({}));
    expect(replay.type).not.toMatch(/^catalog-model-replay$/);
    expect(replay).not.toHaveProperty("codexCli");
    expect(replay).not.toHaveProperty("summary");
  });

  it("refuses to build an applicability document without a real contract hash and instant", () => {
    expect(() => buildPilotModelReplayApplicability({ generatedAt: NOW, recordContractHash: "nope" }))
      .toThrow(/MODEL_REPLAY_APPLICABILITY_INPUTS_REQUIRED/);
    expect(() => buildPilotModelReplayApplicability({ generatedAt: "2026-09-22", recordContractHash: CONTRACT }))
      .toThrow(/MODEL_REPLAY_APPLICABILITY_INPUTS_REQUIRED/);
  });
});

describe("evidence may not outlive the freshness its own surface declares", () => {
  it("accepts a binding inside the surface SLA and reports the longest lifetime", () => {
    const p = plan();
    const bindings = p.records.map((record) => binding(record, { expiresAt: "2026-09-23T11:59:00.000Z" }));
    expect(assemble({ plan: p, bindings }).evidenceLifetimeMs).toBe(86_340_000);
  });

  it("refuses a binding that claims more life than the surface's freshnessSlaDays", () => {
    const p = plan();
    // One day + one second over a surface that declares a one-day SLA.
    const bindings = p.records.map((record) => binding(record, { expiresAt: "2026-09-23T12:00:01.000Z" }));
    expect(() => assemble({ plan: p, bindings }))
      .toThrow(/PILOT_EVIDENCE_LIFETIME_EXCEEDS_SURFACE_SLA/);
  });

  it("refuses evidence already expired at the release instant, and evidence observed after it", () => {
    const p = plan();
    expect(() => assemble({ plan: p,
      bindings: p.records.map((record) => binding(record, { expiresAt: "2026-09-22T11:00:00.000Z" })) }))
      .toThrow(/PILOT_EVIDENCE_ALREADY_EXPIRED/);
    expect(() => assemble({ plan: p,
      bindings: p.records.map((record) =>
        binding(record, { observedAt: "2026-09-22T12:06:00.000Z", expiresAt: "2026-09-22T12:30:00.000Z" })) }))
      .toThrow(/PILOT_EVIDENCE_OBSERVED_AFTER_RELEASE/);
  });
});

describe("evidence rows are built from the bindings once, never patched afterwards", () => {
  it("marks exactly the bound records VERIFIED and every other row explicit debt", () => {
    const p = plan();
    const bindings = [binding(p.records[0])];
    const release = assemble({ plan: p, bindings });
    const rows = release.documents["record-evidence.json"].rows;
    expect(rows.map((row) => [row.recordId, row.state, row.servingDisposition])).toEqual([
      ["a", "VERIFIED", "RECEIPT_BACKED"],
      ["b", "EVIDENCE_DEBT", "WITHHOLD"],
    ]);
    expect(rows[0].reasonCodes).toEqual([]);
    expect(rows[1].reasonCodes).toEqual(["RECEIPT_MISSING"]);
    expect(release.documents["record-evidence.json"].rawEvidence)
      .toEqual({ numerator: 1, denominator: 2, percent: 50, fullCurrent: false });
    expect(release.manifest.rawEvidenceBreadth).toEqual(release.documents["record-evidence.json"].rawEvidence);
    expect(release.manifest.candidateSafeServing.receiptBacked).toBe(1);
  });

  it("propagates a record's own monetary-guidance eligibility onto its verified row", () => {
    // The reader requires a VERIFIED row to carry the plan record's own flag, and a non-verified
    // row to carry false. The post-hoc mutation this assembler replaced set neither.
    const p = plan();
    p.records[0].automaticMonetaryGuidanceEligible = true;
    p.records[1].automaticMonetaryGuidanceEligible = true;
    const release = assemble({ plan: p, bindings: [binding(p.records[0])] });
    const evidence = release.documents["record-evidence.json"];
    expect(evidence.rows.map((row) => row.automaticMonetaryGuidanceEligible)).toEqual([true, false]);
    expect(evidence.automaticMonetaryGuidance)
      .toEqual({ eligible: 1, verifiedButIneligible: 0, withheldUnverified: 1, denominator: 2 });
  });

  it("carries every source of a multi-source binding onto the row, sorted", () => {
    const p = plan();
    const multi = binding(p.records[0]);
    multi.sources = [
      { url: "https://example.test/z", contentHash: hash("z") },
      { url: "https://example.test/a", contentHash: hash("a") },
    ];
    const row = assemble({ plan: p, bindings: [multi] }).documents["record-evidence.json"].rows[0];
    expect(row.evidence[0].sourceUrls).toEqual(["https://example.test/a", "https://example.test/z"]);
    expect(row.evidence[0].contentHashes).toEqual([hash("a"), hash("z")].sort());
    expect(row.evidence[0].assertedFieldCount).toBe(multi.assertions.length);
  });

  it("keeps surface currentness and the currentness summary telling the same story", () => {
    const p = plan();
    // One of two surfaces fully covered.
    const partial = assemble({ plan: p, bindings: [binding(p.records[0])] });
    const partialEvidence = partial.documents["record-evidence.json"];
    expect(partialEvidence.surfaceSummaries.map((summary) => summary.fullyCurrent)).toEqual([true, false]);
    expect(partialEvidence.evidenceCurrentness)
      .toEqual({ currentSurfaceCount: 1, surfaceDenominator: 2, percent: 50, fullCurrent: false });
    expect(partial.manifest.maintenanceCurrentness).toEqual(partialEvidence.evidenceCurrentness);

    // Both surfaces covered.
    const full = assemble({ plan: p, bindings: p.records.map((record) => binding(record)) });
    const fullEvidence = full.documents["record-evidence.json"];
    expect(fullEvidence.evidenceCurrentness)
      .toEqual({ currentSurfaceCount: 2, surfaceDenominator: 2, percent: 100, fullCurrent: true });
    expect(fullEvidence.rawEvidence.fullCurrent).toBe(true);
    // `fullCurrentness` is a different, stricter quantity (it also requires a verified live
    // release and met operational-control targets, which this lane does not have), so it stays
    // false even with every surface covered.
    expect(full.manifest.fullCurrentness).toBe(false);

    // And nothing covered.
    const empty = assemble({ plan: p });
    expect(empty.documents["record-evidence.json"].evidenceCurrentness)
      .toEqual({ currentSurfaceCount: 0, surfaceDenominator: 2, percent: 0, fullCurrent: false });
  });

  it("binds the evidence rows hash to the rows it actually emitted", () => {
    const p = plan();
    const release = assemble({ plan: p, bindings: [binding(p.records[0])] });
    const evidence = release.documents["record-evidence.json"];
    expect(evidence.evidenceRowsHash).toBe(sha256Canonical({
      schemaVersion: 1, type: "catalog-record-evidence-state", generatedAt: NOW, rows: evidence.rows,
    }));
  });
});

describe("binding and bridge closure", () => {
  it("refuses bindings that are not unique and sorted by record identity", () => {
    const p = plan();
    expect(() => assemble({ plan: p, bindings: [binding(p.records[1]), binding(p.records[0])] }))
      .toThrow(/PILOT_RELEASE_BINDINGS_NOT_UNIQUE_AND_SORTED/);
    expect(() => assemble({ plan: p, bindings: [binding(p.records[0]), binding(p.records[0])] }))
      .toThrow(/PILOT_RELEASE_BINDINGS_NOT_UNIQUE_AND_SORTED/);
  });

  it("refuses a binding for a record outside the plan", () => {
    const p = plan();
    const stray = binding(planRecord("REWARDS_CATALOG", "zzz"));
    expect(() => assemble({ plan: p, bindings: [stray] })).toThrow(/PILOT_RELEASE_BINDING_OUTSIDE_PLAN/);
  });

  it("refuses a binding over a record the plan says is not deterministically extractable", () => {
    const p = plan();
    p.records[0].deterministicExtractionEligible = false;
    expect(() => assemble({ plan: p, bindings: [binding(p.records[0])] }))
      .toThrow(/PILOT_RELEASE_BINDING_RECORD_NOT_DETERMINISTICALLY_EXTRACTABLE/);
  });

  it("refuses a bridge whose instant, contract or binding count disagrees with the release", () => {
    const p = plan();
    const bindings = [binding(p.records[0])];
    expect(() => assemble({ plan: p, bindings, receiptBridge: bridge({ generatedAt: "2026-09-22T13:00:00.000Z", bindings }) }))
      .toThrow(/PILOT_RELEASE_RECEIPT_BRIDGE_MISMATCH/);
    expect(() => assemble({ plan: p, bindings, receiptBridge: bridge({ bindings: [] }) }))
      .toThrow(/PILOT_RELEASE_RECEIPT_BRIDGE_MISMATCH/);
  });

  it("carries the bridge's provenance pins into the manifest unchanged", () => {
    const p = plan();
    const bindings = [binding(p.records[0])];
    const built = bridge({ bindings });
    const release = assemble({ plan: p, bindings, receiptBridge: built });
    for (const key of ["sourceRegistryCanonicalHash", "watcherRuntimePackageRootHash",
      "officialHostRoleTrustStoreCanonicalHash", "watcherTransportTrustStoreCanonicalHash"]) {
      expect(release.manifest[key]).toBe(built[key]);
    }
    expect(release.manifest.receiptBridgeBundleCanonicalHash).toBe(built.bundleCanonicalHash);
  });
});

describe("the manifest binds the exact fifteen-artifact closure", () => {
  it("hashes every artifact by canonical value and by written bytes", () => {
    const release = assemble();
    expect(release.manifest.artifacts.map((artifact) => artifact.name))
      .toEqual([...PILOT_RECORD_RELEASE_ARTIFACT_NAMES]);
    for (const artifact of release.manifest.artifacts) {
      const bytes = release.encoded[artifact.name];
      expect(artifact.byteLength).toBe(bytes.length);
      expect(artifact.bytesHash).toBe(crypto.createHash("sha256").update(bytes).digest("hex"));
      expect(artifact.canonicalHash).toBe(sha256Canonical(release.documents[artifact.name]));
    }
    const { bundleCanonicalHash, ...base } = release.manifest;
    expect(bundleCanonicalHash).toBe(sha256Canonical(base));
  });

  it("hashes with the canonicaliser it was given, not with one of its own", () => {
    // The reader recomputes every canonical hash with the accepted runtime's `hashJson`; the
    // assembler must use exactly the function it is handed. A sentinel proves it does.
    const seen = [];
    const sentinel = (value) => { seen.push(value); return "a".repeat(64); };
    const release = assemble({ args: { hashJson: sentinel } });
    expect(seen.length).toBeGreaterThan(5);
    expect(release.manifest.bundleCanonicalHash).toBe("a".repeat(64));
    expect(release.manifest.recordWatchPlanCanonicalHash).toBe(release.documents["record-watch-plan.json"].planCanonicalHash);
    for (const artifact of release.manifest.artifacts) {
      expect(artifact.canonicalHash).toBe("a".repeat(64));
      // Byte hashes are real sha256 over the written bytes, never the injected canonicaliser.
      expect(artifact.bytesHash).not.toBe("a".repeat(64));
    }
    // The artifact-level hash alone would stay the sentinel even if a hash computed INSIDE a
    // document reverted to a local canonicaliser, so the derived fields are asserted too.
    expect(release.documents["record-evidence.json"].evidenceRowsHash).toBe("a".repeat(64));
    expect(release.documents["record-evidence.json"].typedIdentityRosterHash).toBe("a".repeat(64));
    expect(release.documents["record-denominator-reconciliation.json"].reconciliationCanonicalHash)
      .toBe("a".repeat(64));
    expect(release.documents["record-census.json"].contractHash).toBe("a".repeat(64));
    expect(release.documents["record-census.json"].recordIdHash).toBe("a".repeat(64));
  });

  it("refuses inputs the reader would only reject later as a hash difference", () => {
    expect(() => assemble({ args: { appSnapshotCommit: "short" } }))
      .toThrow(/PILOT_RELEASE_APP_SNAPSHOT_COMMIT_REQUIRED/);
    expect(() => assemble({ args: { generatedAt: "2026-09-22T12:00:00Z" } }))
      .toThrow(/PILOT_RELEASE_GENERATED_AT_REQUIRED/);
    expect(() => assemble({ args: { reconciliationVersion: "" } }))
      .toThrow(/PILOT_RELEASE_RECONCILIATION_VERSION_REQUIRED/);
    expect(() => assemble({ args: { guidance: { contractVersion: "v1", controlContractHash: "nope", enforcementBundleHash: hash("e") } } }))
      .toThrow(/PILOT_RELEASE_GUIDANCE_CONTROL_REQUIRED/);
    const derived = plan();
    derived.nonExternalSurfaceCount = 1;
    expect(() => assemble({ plan: derived }))
      .toThrow(/PILOT_RELEASE_NON_EXTERNAL_SURFACES_UNSUPPORTED/);
    expect(() => assemble({ args: { hashJson: undefined } }))
      .toThrow(/PILOT_RELEASE_CANONICAL_HASH_REQUIRED/);
  });
});

describe("release status reports the approval roles it was given", () => {
  it("sorts them and keeps the caller's list", () => {
    expect(buildPilotReleaseStatus({
      generatedAt: NOW, releaseId: "pilot-records-1", appSnapshotCommit: SNAPSHOT,
      bindingCount: 1, recordDenominator: 2,
      approvalRoles: ["catalog-maintenance-judge", "catalog-independent-safety-net"],
      evidenceLifetimeMs: 1800000,
    }).approvalRoles).toEqual(["catalog-independent-safety-net", "catalog-maintenance-judge"]);
  });
});

// The synthetic plan above is deliberately minimal, so nothing in it can detect drift against
// the accepted runtime's reader. This block builds over the REAL pilot-scope plan and hands the
// result to that reader, which is the only authority on whether a release is well formed.
describe("against the accepted runtime's own reader", () => {
  // A disposable TEST clock follows the current catalog review metadata; it grants no live freshness.
  const NATIVE_NOW = "2026-10-08T12:00:00.000Z";
  const NATIVE_SNAPSHOT = "f".repeat(39) + "1";
  let f, tmp, reconciliationVersion, readCatalogRecordRelease, native;

  beforeAll(async () => {
    tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pilot-release-oracle-")));
    // Every ROTATING_CATEGORIES record selected, so that surface can reach full coverage —
    // the state a pilot anchor is trying to get to, and the one the fixtures never reach.
    // Enumerated from the plan builder rather than from a second throwaway fixture: building a
    // whole disposable state root just to read record ids doubled this file's setup cost.
    const rotating = (await buildCatalogRecordWatchPlan({ generatedAt: NATIVE_NOW })).records
      .filter((record) => record.surfaceId === "ROTATING_CATEGORIES");
    // One source per record, so every record's proof resolves on its own capture and the whole
    // surface can be covered — the state the fixtures have never reached.
    const sourceOverrides = Object.fromEntries(rotating.map((record, index) =>
      [record.recordId, "https://rotating-" + index + ".example.test/categories"]));
    f = await createDisposableNativeRewards({ now: NATIVE_NOW, snapshot: NATIVE_SNAPSHOT, parent: tmp,
      selected: rotating.map((record) => record.recordId), sourceOverrides });
    native = f.native;
    ({ RECORD_DENOMINATOR_RECONCILIATION_VERSION: reconciliationVersion } =
      await native("lib/record-denominator-reconciliation.mjs"));
    ({ readCatalogRecordRelease } = await native("lib/record-control.mjs"));
  });
  afterAll(() => { f?.cleanup(); if (tmp) fs.rmSync(tmp, { recursive: true, force: true }); });

  const nativeHash = (value) => f.control.hashJson(value);

  function nativeBindings(surfaceId) {
    return f.plan.records.filter((record) => record.surfaceId === surfaceId).map((record) => ({
      schemaVersion: 4, adapterId: record.adapterId, adapterContractHash: record.adapterContractHash,
      surfaceId: record.surfaceId, recordId: record.recordId,
      recordValueHash: record.recordValueHash, proofTargetHash: record.proofTargetHash,
      observedAt: NATIVE_NOW, expiresAt: "2026-10-08T12:30:00.000Z",
      sourceAuthority: record.sourceAuthority,
      sources: [{ url: record.sourceCandidates[0].url, contentHash: nativeHash(record.recordId) }],
      assertions: record.requiredAssertions,
    }));
  }

  function nativeRelease(bindings) {
    const pinned = bindings.length > 0;
    const receiptBridge = buildNativeRewardsBridgeCandidate({
      generatedAt: NATIVE_NOW, recordContractHash: f.plan.recordContractHash,
      manifestId: "catalog-record-pilot-oracle-bridge",
      provenance: {
        sourceRegistryCanonicalHash: pinned ? nativeHash("registry") : null,
        watcherRuntimePackageRootHash: pinned ? nativeHash("runtime") : null,
        officialHostRoleTrustStoreCanonicalHash: pinned ? nativeHash("host") : null,
        watcherTransportTrustStoreCanonicalHash: pinned ? nativeHash("transport") : null,
      },
      collections: { "host-approvals.json": [], "host-attestations.json": [],
        "judge-acknowledgements.json": [], "official-host-approval-sets.json": [],
        "receipt-bindings.json": bindings, "transport-provenance-receipts.json": [] },
    });
    return assemblePilotScopedRecordRelease({ plan: f.plan, appSnapshotCommit: NATIVE_SNAPSHOT,
      releaseId: "pilot-oracle-release", generatedAt: NATIVE_NOW, receiptBridge, bindings,
      guidance: { contractVersion: "catalog-record-pilot-guidance-v1",
        controlContractHash: nativeHash("control"), enforcementBundleHash: nativeHash("enforcement") },
      reconciliationVersion, hashJson: nativeHash, approvalRoles: [] });
  }

  function readWritten(release) {
    const directory = writePilotScopedRecordRelease(
      path.join(tmp, "oracle-" + Math.random().toString(16).slice(2)), release);
    try {
      readCatalogRecordRelease({ ledger: null, directory, expectedAppCommit: NATIVE_SNAPSHOT,
        now: new Date(NATIVE_NOW) });
      return { accepted: true, message: null };
    } catch (error) {
      return { accepted: false, message: String(error?.message || error) };
    }
  }

  it("accepts an empty-closure release over the real plan", () => {
    const result = readWritten(nativeRelease([]));
    expect(result).toEqual({ accepted: true, message: null });
  });

  // The goal state: a surface with every record receipt-backed, assembled from the fixture's
  // own real captures, transport receipts and role signatures, and read back by the accepted
  // runtime's reader with the live pilot ledger. Nothing weaker proves the release a cycle is
  // trying to produce is actually readable.
  let covered;
  it("produces a release the reader ACCEPTS with a surface fully covered", async () => {
    covered = await completeDisposableNativeRelease(f, { now: NATIVE_NOW, snapshot: NATIVE_SNAPSHOT });
    expect(covered.bindings).toHaveLength(17);
    // The reader's own returned proof, not merely "it did not throw".
    expect(covered.verified.manifest.releaseId).toBe(covered.release.manifest.releaseId);
    expect(covered.verified.receiptProof.rawEvidenceNumerator).toBe(17);
    expect(covered.verified.receiptBridge.bindings).toHaveLength(17);
    const evidence = covered.release.documents["record-evidence.json"];
    const rotating = evidence.surfaceSummaries.find((summary) => summary.surfaceId === "ROTATING_CATEGORIES");
    const rewards = evidence.surfaceSummaries.find((summary) => summary.surfaceId === "REWARDS_CATALOG");
    expect(rotating).toMatchObject({ denominator: 17, verified: 17, evidenceDebt: 0,
      rawBreadthPercent: 100, fullyCurrent: true });
    expect(rewards).toMatchObject({ verified: 0, fullyCurrent: false });
    // The reader never cross-checks this block against the surface summaries, so nothing but
    // this assertion stops the document contradicting itself.
    expect(evidence.evidenceCurrentness)
      .toEqual({ currentSurfaceCount: 1, surfaceDenominator: 2, percent: 50, fullCurrent: false });
    expect(covered.release.manifest.maintenanceCurrentness).toEqual(evidence.evidenceCurrentness);
    expect(evidence.rawEvidence).toEqual({ numerator: 17, denominator: 341, percent: 4.99, fullCurrent: false });
  }, 60_000);

  it("negative control: the constant `fullyCurrent: false` is refused on those same accepted bytes", () => {
    expect(covered, "the accepted-release test must run first").toBeTruthy();
    const target = path.join(tmp, "forced-" + Math.random().toString(16).slice(2));
    fs.cpSync(covered.directory, target, { recursive: true });
    const evidencePath = path.join(target, "record-evidence.json");
    const manifestPath = path.join(target, "manifest.json");
    const document = JSON.parse(fs.readFileSync(evidencePath, "utf8"));
    for (const summary of document.surfaceSummaries) summary.fullyCurrent = false;
    const bytes = Buffer.from(JSON.stringify(document, null, 2) + "\n");
    fs.writeFileSync(evidencePath, bytes);
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    const entry = manifest.artifacts.find((artifact) => artifact.name === "record-evidence.json");
    entry.canonicalHash = nativeHash(document);
    entry.bytesHash = crypto.createHash("sha256").update(bytes).digest("hex");
    entry.byteLength = bytes.length;
    const { bundleCanonicalHash: _superseded, ...base } = manifest;
    manifest.bundleCanonicalHash = nativeHash(base);
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
    let message = null;
    try {
      readCatalogRecordRelease({ ledger: f.ledger, directory: target,
        expectedAppCommit: NATIVE_SNAPSHOT, now: new Date(NATIVE_NOW) });
    } catch (error) { message = String(error?.message || error); }
    expect(message).toMatch(/record evidence surface closure is invalid/);
  });

  it("refuses to write a release over a directory that already exists", () => {
    const release = nativeRelease([]);
    const directory = path.join(tmp, "collision");
    writePilotScopedRecordRelease(directory, release);
    expect(() => writePilotScopedRecordRelease(directory, release))
      .toThrow(/PILOT_RELEASE_DIRECTORY_EXISTS/);
  });

  it("refuses a bridge carrying a different binding set of the same length", () => {
    const bindings = nativeBindings("ROTATING_CATEGORIES");
    const substituted = bindings.map((binding, index) =>
      index === 0 ? { ...binding, observedAt: "2026-09-22T11:59:00.000Z" } : binding);
    const pinned = nativeHash("registry");
    const receiptBridge = buildNativeRewardsBridgeCandidate({
      generatedAt: NATIVE_NOW, recordContractHash: f.plan.recordContractHash,
      manifestId: "catalog-record-pilot-oracle-bridge",
      provenance: { sourceRegistryCanonicalHash: pinned, watcherRuntimePackageRootHash: pinned,
        officialHostRoleTrustStoreCanonicalHash: pinned, watcherTransportTrustStoreCanonicalHash: pinned },
      collections: { "host-approvals.json": [], "host-attestations.json": [],
        "judge-acknowledgements.json": [], "official-host-approval-sets.json": [],
        "receipt-bindings.json": substituted, "transport-provenance-receipts.json": [] },
    });
    expect(() => assemblePilotScopedRecordRelease({ plan: f.plan, appSnapshotCommit: NATIVE_SNAPSHOT,
      releaseId: "pilot-oracle-release", generatedAt: NATIVE_NOW, receiptBridge, bindings,
      guidance: { contractVersion: "catalog-record-pilot-guidance-v1",
        controlContractHash: nativeHash("control"), enforcementBundleHash: nativeHash("enforcement") },
      reconciliationVersion, hashJson: nativeHash, approvalRoles: [] }))
      .toThrow(/PILOT_RELEASE_RECEIPT_BRIDGE_MISMATCH/);
  });
});


describe("C184 sealed original release bytes and observed writer FD provenance", () => {
  let root;
  beforeEach(() => { root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "release-writer-TEST-"))); fs.chmodSync(root, 0o700); });
  afterEach(() => { vi.restoreAllMocks(); fs.rmSync(root, { recursive: true, force: true }); });
  const target = () => path.join(root, "new-parent", "release");
  it("retains pure producer hashes and rejects caller-shaped or cloned producer provenance", () => {
    const release = assemble(), seal = readPilotScopedRecordReleaseProducerSeal(release);
    expect(seal.files.map(file => file.name).sort()).toEqual([...PILOT_RECORD_RELEASE_ARTIFACT_NAMES, "manifest.json"].sort());
    expect(seal.executionAuthority).toBe(false); expect(seal.ownerContinuationAllowed).toBe(false);
    for (const fake of [{ ...release }, {}, null]) {
      expect(() => readPilotScopedRecordReleaseProducerSeal(fake)).toThrow(/PRODUCER_SEAL_REQUIRED/);
      expect(() => writePilotScopedRecordRelease(target(), fake, true)).toThrow(/PRODUCER_SEAL_REQUIRED/);
      expect(fs.existsSync(path.dirname(target()))).toBe(false);
    }
  });
  it.each([0o022, 0o027, 0o077])("writes exact original bytes and16 original FD identities at umask %i", umask => {
    const release = assemble(), previous = process.umask(umask);
    try {
      expect(writePilotScopedRecordRelease(target(), release, true)).toBe(target());
      const seal = readPilotScopedRecordReleaseProducerSeal(release);
      const receipt = readPilotScopedRecordReleaseWriterReceipt(release, target());
      expect(receipt.files).toHaveLength(16); expect(receipt.umask).toBe(umask);
      for (const file of receipt.files) {
        const name = path.join(target(), file.name), stat = fs.lstatSync(name, { bigint: true });
        expect(file.identity).toEqual(["dev", "ino", "uid", "mode", "nlink", "size", "mtimeNs", "ctimeNs"].map(key => String(stat[key])));
        expect(stat.mode & 0o777n).toBe(BigInt(0o666 & ~umask));
        const description = seal.files.find(item => item.name === file.name);
        expect(file.sha256).toBe(description.sha256); expect(fs.readFileSync(name).length).toBe(description.byteLength);
        expect(crypto.createHash("sha256").update(fs.readFileSync(name)).digest("hex")).toBe(description.sha256);
      }
      expect(() => readPilotScopedRecordReleaseWriterReceipt({ ...release }, target())).toThrow(/ORIGINAL_WRITER_REQUIRED/);
      expect(() => readPilotScopedRecordReleaseWriterReceipt(release, target() + "-other")).toThrow(/ORIGINAL_WRITER_REQUIRED/);
      expect(receipt.executionAuthority).toBe(false); expect(receipt.ownerContinuationAllowed).toBe(false);
    } finally { process.umask(previous); }
  });
  it.each(["buffer", "length", "manifest", "accessor", "proxy", "extra", "manifest-getter"])("refuses mutated %s before first mkdir without invoking accessors", kind => {
    const release = assemble(); let hooks = 0;
    const name = PILOT_RECORD_RELEASE_ARTIFACT_NAMES[0];
    if (kind === "buffer") release.encoded[name][0] ^= 1;
    if (kind === "length") release.encoded[name] = Buffer.concat([release.encoded[name], Buffer.from("x")]);
    if (kind === "manifest") release.manifest.releaseId += "-tampered";
    if (kind === "accessor") Object.defineProperty(release.encoded, name, { enumerable: true, get() { hooks++; throw Error("no getter"); } });
    if (kind === "proxy") release.encoded[name] = new Proxy(release.encoded[name], { get() { hooks++; throw Error("no proxy"); } });
    if (kind === "extra") release.encoded["extra.json"] = Buffer.from("{}");
    if (kind === "manifest-getter") Object.defineProperty(release.manifest, "releaseId", { enumerable: true, get() { hooks++; throw Error("no getter"); } });
    expect(() => writePilotScopedRecordRelease(target(), release, true)).toThrow();
    expect(hooks).toBe(0); expect(fs.existsSync(path.dirname(target()))).toBe(false);
    expect(() => readPilotScopedRecordReleaseWriterReceipt(release, target())).toThrow(/ORIGINAL_WRITER_REQUIRED/);
  });
  it("does not derive a receipt from a default unobserved write or accept unsupported umask", () => {
    const release = assemble(); writePilotScopedRecordRelease(target(), release);
    expect(() => readPilotScopedRecordReleaseWriterReceipt(release, target())).toThrow(/ORIGINAL_WRITER_REQUIRED/);
    const previous = process.umask(0o002), other = path.join(root, "unsupported", "release");
    try { expect(() => writePilotScopedRecordRelease(other, assemble(), true)).toThrow(/UMASK_REFUSED/); }
    finally { process.umask(previous); }
    expect(fs.existsSync(path.dirname(other))).toBe(false);
  });
  it("retains partial original writes but never issues a successful receipt or retries", () => {
    const release = assemble(), original = fs.fsyncSync;
    vi.spyOn(fs, "fsyncSync").mockImplementation(fd => {
      if (fs.fstatSync(fd).isFile()) throw Object.assign(new Error("TEST release durability failure"), { code: "EIO" });
      return original(fd);
    });
    expect(() => writePilotScopedRecordRelease(target(), release, true)).toThrow(/durability failure/);
    vi.restoreAllMocks(); expect(fs.readdirSync(target())).toHaveLength(1);
    expect(() => readPilotScopedRecordReleaseWriterReceipt(release, target())).toThrow(/ORIGINAL_WRITER_REQUIRED/);
    expect(() => writePilotScopedRecordRelease(target(), release, true)).toThrow(/ALREADY_ATTEMPTED/);
  });
  it("retains a substituted original inode but never brands the replacement as its writer", () => {
    const release = assemble(), original = fs.fsyncSync; let switched = false;
    vi.spyOn(fs, "fsyncSync").mockImplementation(fd => {
      original(fd);
      if (!switched && fs.fstatSync(fd).isFile()) {
        switched = true; const file = path.join(target(), PILOT_RECORD_RELEASE_ARTIFACT_NAMES[0]), bytes = fs.readFileSync(file);
        fs.renameSync(file, file + ".retained"); fs.writeFileSync(file, bytes);
      }
    });
    expect(() => writePilotScopedRecordRelease(target(), release, true)).toThrow(/WRITER_IDENTITY_CHANGED/);
    vi.restoreAllMocks(); expect(switched).toBe(true);
    expect(() => readPilotScopedRecordReleaseWriterReceipt(release, target())).toThrow(/ORIGINAL_WRITER_REQUIRED/);
  });
  it("completes short writes without deriving output from partial target files", () => {
    const release = assemble(), write = fs.writeSync;
    vi.spyOn(fs, "writeSync").mockImplementation((fd, bytes, offset, length) => write(fd, bytes, offset, Math.min(length, 13)));
    writePilotScopedRecordRelease(target(), release, true); vi.restoreAllMocks();
    expect(readPilotScopedRecordReleaseWriterReceipt(release, target()).files).toHaveLength(16);
  });
});
