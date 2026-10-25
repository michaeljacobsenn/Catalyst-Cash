// Pilot-scope catalog record release assembler.
//
// The scoped pilot's compile step reads a FULL-approved record release through the accepted
// prior runtime's own reader (`readCatalogRecordRelease`). That reader is unchanged here and
// remains the oracle. What this module adds is the one piece the pilot has never had: a
// deterministic *production* assembler for a release in the pilot's own scope, built from the
// pilot's own state root, registry and trust, so the reader's provenance pins can close at all
// (a FULL-lane release produced against the FULL registry can never pin the pilot ledger —
// see `cutover-package-20260921/07-FULL-RECORD-RELEASE-DEPENDENCY.md` §3b).
//
// What this module is not:
//   * it does not capture, fetch, sign, register, promote or publish anything;
//   * it never writes into the FULL runtime's `record-release/current` custody;
//   * it does not relabel FULL-lane material — the release names itself as pilot-scoped, in
//     `release-status.json` and in the model-replay applicability declaration, and the
//     assembler refuses a release id that impersonates the FULL lane's release family.
//
// Approval separation is preserved where it actually lives: evidence enters a release only
// through Ed25519 role-key signatures (official-host reviewer/judge, record judge) that the
// unattended daily scoped run does not hold. This assembler consumes those signed collections;
// it cannot mint them.
//
// It has no production caller yet. The anchor build that will call it — a FULL-mode run in the
// prepared pilot state root, followed by role signing and registration — belongs to the pilot
// state-root preparation (L3b), which this package does not build. Today every caller is a test
// or a test helper, and the exact lane is what qualifies these bytes.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { types } from "node:util";
import { copyOriginalFullSqlModelData as copySealData } from "./freshness-k1-full-sql-tail.mjs";
import { sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";

export const PILOT_RELEASE_LANE = "SCOPED_PILOT";
export const PILOT_RELEASE_TYPE = "catalog-record-release-bundle";
export const PILOT_RELEASE_SCHEMA_VERSION = 2;

// The reader's exact artifact closure (accepted runtime `lib/record-control.mjs`): fifteen
// names, sorted, no more and no fewer.
export const PILOT_RECORD_RELEASE_ARTIFACT_NAMES = Object.freeze([
  "automatic-guidance-control.json",
  "inaccessible-records.json",
  "maintenance-receipts.json",
  "model-replay.json",
  "public-catalog.json",
  "receipt-bridge.json",
  "record-census.json",
  "record-control-cycle-receipt.json",
  "record-control-receipt.json",
  "record-currentness.json",
  "record-denominator-reconciliation.json",
  "record-evidence.json",
  "record-watch-plan.json",
  "release-status.json",
  "source-catalog.json",
]);

// A release id that reads as the FULL lane's own artifact would make a pilot-scope bundle
// indistinguishable from `catalog-record-v19.1-<sha>-<stamp>` in a directory listing or a
// receipt. Three rules, because a blacklist of version shapes was the wrong shape of rule:
// an allowlisted id form (so leading whitespace, capitals and look-alike separators cannot
// dress an id up), then a refusal of the FULL family's own prefix in any spelling, then a
// refusal of its lineage version. `v19.1` rather than bare `19.1`, so this repo's own
// `<date>.<n>` ids (`pilot-2026-09-19.1`) stay legal.
const PILOT_RELEASE_ID_SHAPE = /^[A-Za-z0-9][A-Za-z0-9._-]{2,127}$/u;
const FULL_LANE_PREFIX = /^catalog[-_.]*records?/u;
const FULL_LANE_VERSION = /v19\.1/u;
const HASH = /^[a-f0-9]{64}$/u;
const COMMIT = /^[a-f0-9]{40}$/u;
const CANONICAL_ISO = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/u;
const DAY_MS = 86_400_000;

// Every canonical hash in a release is recomputed by the accepted runtime's reader with the
// runtime's own `hashJson`. The assembler therefore hashes with that same function, injected by
// the caller alongside `reconciliationVersion`, rather than with a local canonicaliser that
// merely agrees on today's shapes: a disagreement over integer-like keys, `undefined` values or
// a Date would otherwise surface as `RECORD_RELEASE_TAMPERED` — a refusal naming the wrong cause.
const fail = (code) => { throw Object.assign(new TypeError("pilot record release: " + code), { code }); };
const encodedJson = (value) => Buffer.from(JSON.stringify(value, null, 2) + "\n");
const sha256Bytes = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
const producerSeals = new WeakMap(), observedWrites = new WeakMap();
const fileIdentity = stat => ["dev", "ino", "uid", "mode", "nlink", "size", "mtimeNs", "ctimeNs"].map(key => String(stat[key]));
const percent = (numerator, denominator) =>
  denominator === 0 ? 0 : Number(((numerator / denominator) * 100).toFixed(2));
const recordKey = (row) => row.surfaceId + "\u0000" + row.recordId;
const ordered = (left, right) => left < right ? -1 : left > right ? 1 : 0;

// The model-replay artifact is required by name and hash-bound by the reader, which never
// parses it (`model-replay.json` appears once in the accepted runtime's reader, in the artifact
// name list). "The reader ignores this field" is not a reason to ship an empty object: the slot
// still has to say something true. The pilot lane runs no model roles at all — every check in
// its cycle is deterministic recomputation plus role-key signatures — so the truthful content
// is an explicit non-applicability declaration, not a copied or fabricated FULL replay summary.
export function buildPilotModelReplayApplicability({ generatedAt, recordContractHash, lane = PILOT_RELEASE_LANE }) {
  if (!CANONICAL_ISO.test(generatedAt || "") || !HASH.test(recordContractHash || "")) {
    fail("MODEL_REPLAY_APPLICABILITY_INPUTS_REQUIRED");
  }
  return {
    schemaVersion: 1,
    type: "catalog-record-model-replay-applicability",
    lane,
    generatedAt,
    recordContractHash,
    applicable: false,
    modelRoleCount: 0,
    replaySuiteCount: 0,
    conformanceDecisions: [],
    reason: "MODEL_ROLES_NOT_OPERATED_IN_THIS_LANE",
    statement: "The scoped pilot lane operates no model role. Its record release is assembled "
      + "deterministically from the pilot state root and authenticated by role-key signatures, "
      + "so the FULL lane's model-replay conformance suite has no subject here. This artifact "
      + "asserts non-applicability; it is not a replay result and must not be read as one.",
  };
}

// The release says out loud what it is and what it is not. Nothing reads this document today,
// which is exactly why it must not be `{}` — it is the artifact a reviewer opens first.
export function buildPilotReleaseStatus({
  generatedAt, releaseId, appSnapshotCommit, lane = PILOT_RELEASE_LANE,
  bindingCount, recordDenominator, approvalRoles, evidenceLifetimeMs,
}) {
  return {
    schemaVersion: 1,
    type: "catalog-record-pilot-release-status",
    lane,
    generatedAt,
    releaseId,
    appSnapshotCommit,
    producer: "scripts/freshness-pilot-record-release.mjs",
    custody: "PILOT_ISOLATED",
    promotable: false,
    publicationAuthorization: false,
    servingAuthorization: false,
    evidenceClass: bindingCount > 0 ? "PILOT_OBSERVED_EVIDENCE" : "EMPTY_CLOSURE",
    bindingCount,
    recordDenominator,
    approvalRoles: [...approvalRoles].sort(ordered),
    evidenceLifetimeMs,
    statement: "Pilot-scope release. Built from the pilot state root by the scoped lane's own "
      + "assembler for the scoped lane's own projection. It is not a FULL-lane release, carries "
      + "no publication or serving authorisation, and is never promoted into FULL custody.",
  };
}

function pilotRecordCensus(plan, hashJson) {
  const external = plan.surfaceSummaries.map((surface) => {
    const rows = plan.records.filter((record) => record.surfaceId === surface.surfaceId);
    return {
      surfaceId: surface.surfaceId,
      selectorId: "pilot:" + surface.surfaceId,
      recordCount: rows.length,
      recordIdHash: hashJson(rows.map((record) => record.recordId)),
      recordValueHash: hashJson(rows.map((record) => [record.recordId, record.recordValueHash])),
      exclusionCount: 0,
      tombstoneCount: rows.filter((record) => record.tombstone).length,
    };
  });
  // The pilot scope is two external record surfaces and nothing else, which
  // `assemblePilotScopedRecordRelease` enforces. Rather than carry an untested derived-surface
  // branch with invented policy constants, the non-external collections are simply empty.
  const nonExternal = [];
  return {
    schemaVersion: 1,
    recordMetricVersion: plan.recordMetricVersion,
    registryVersion: plan.registryVersion,
    surfaceCount: plan.maintainedSurfaceCount,
    maintenanceClassSurfaceCounts: { DERIVED: nonExternal.length, EXTERNAL_RECORD: external.length },
    externalRecordSurfaceCount: plan.externalSurfaceCount,
    externalRecordDenominator: plan.recordCount,
    recordIdHash: hashJson(plan.records.map((record) => record.surfaceId + ":" + record.recordId)),
    recordValueHash: hashJson(plan.records.map((record) =>
      [record.surfaceId, record.recordId, record.recordValueHash])),
    // Derived from the plan this census describes, so it moves whenever the plan does.
    contractHash: hashJson(["catalog-record-pilot-census", plan.planCanonicalHash]),
    typedAdapterContractHash: plan.typedAdapterContractHash,
    typedAdapterSurfaceSummaries: [],
    nonExternalMaintenanceContractHash: hashJson([]),
    nonExternalMaintenanceSurfaceCount: nonExternal.length,
    nonExternalPolicyConfiguredSurfaceCount: nonExternal.length,
    nonExternalMaintenanceClassSummaries: {},
    nonExternalMaintenanceSurfaceSummaries: nonExternal,
    maintenanceReclassification: {},
    surfaceSummaries: external,
    records: plan.records.map((record) => ({
      surfaceId: record.surfaceId,
      recordId: record.recordId,
      valueHash: record.recordValueHash,
    })),
    pins: [],
    errors: [],
  };
}

// One evidence row per plan record, in plan order. A row is VERIFIED exactly when a signed
// receipt binding covers it; every other row states its debt reasons. The reader recomputes
// every count from these rows, so they are built once here and never patched afterwards.
function pilotRecordEvidence(plan, generatedAt, bindingsByKey, hashJson) {
  const rows = plan.records.map((record) => {
    const binding = bindingsByKey.get(recordKey(record));
    const base = {
      surfaceId: record.surfaceId,
      recordId: record.recordId,
      recordValueHash: record.recordValueHash,
      proofTargetHash: record.proofTargetHash,
      adapterId: record.adapterId,
      riskCriticalProofUnitCount: record.requiredAssertions.filter((assertion) =>
        assertion.role !== "LIFECYCLE_SOURCE").length,
      lifecycleProofUnitCount: record.requiredAssertions.filter((assertion) =>
        assertion.role === "LIFECYCLE_SOURCE").length,
      monetaryProofUnitCount: record.requiredAssertions.filter((assertion) =>
        assertion.role === "MONETARY_FACT" && assertion.value !== null).length,
      tombstone: record.tombstone,
      partialEvidence: false,
    };
    if (!binding) {
      return {
        ...base,
        state: "EVIDENCE_DEBT",
        reasonCodes: record.evidenceDebtReasonCodes.length > 0
          ? [...record.evidenceDebtReasonCodes].sort(ordered)
          : ["RECEIPT_MISSING"],
        servingDisposition: "WITHHOLD",
        automaticMonetaryGuidanceEligible: false,
        evidence: [],
      };
    }
    return {
      ...base,
      state: "VERIFIED",
      reasonCodes: [],
      servingDisposition: "RECEIPT_BACKED",
      automaticMonetaryGuidanceEligible: record.automaticMonetaryGuidanceEligible,
      evidence: [{
        adapterId: binding.adapterId,
        adapterContractHash: binding.adapterContractHash,
        observedAt: binding.observedAt,
        expiresAt: binding.expiresAt,
        sourceUrls: binding.sources.map((source) => source.url).sort(ordered),
        contentHashes: binding.sources.map((source) => source.contentHash).sort(ordered),
        assertedFieldCount: binding.assertions.length,
      }],
    };
  });
  const denominator = plan.recordCount;
  const verified = rows.filter((row) => row.state === "VERIFIED").length;
  const monetaryEligible = rows.filter((row) => row.automaticMonetaryGuidanceEligible).length;
  const withheld = denominator - verified;
  const rawEvidence = {
    numerator: verified,
    denominator,
    percent: percent(verified, denominator),
    // Deliberately WITHOUT the `errors.length === 0` term that `evidenceCurrentness.fullCurrent`
    // carries. The two authorities disagree here — the reader omits it (`record-control.mjs`
    // raw-evidence snapshot) while the FULL producer includes it
    // (`catalog-record-evidence.mjs:743`) — and the reader is the one that decides acceptance.
    fullCurrent: verified === denominator,
  };
  const errors = [];
  const currentnessOf = (summaries) => {
    const currentSurfaceCount = summaries.filter((summary) => summary.fullyCurrent).length;
    return {
      currentSurfaceCount,
      surfaceDenominator: plan.maintainedSurfaceCount,
      percent: percent(currentSurfaceCount, plan.maintainedSurfaceCount),
      // The oracle's rule carries a trailing `&& errors.length === 0`. This lane emits no
      // errors, but stating the whole rule keeps the two from drifting apart silently.
      fullCurrent: currentSurfaceCount === plan.maintainedSurfaceCount && errors.length === 0,
    };
  };
  const surfaceSummaries = plan.surfaceSummaries.map((surface) => {
    const surfaceRows = rows.filter((row) => row.surfaceId === surface.surfaceId);
    const surfaceVerified = surfaceRows.filter((row) => row.state === "VERIFIED").length;
    return {
      surfaceId: surface.surfaceId,
      sourceAuthority: surface.sourceAuthority,
      freshnessSlaDays: surface.freshnessSlaDays,
      denominator: surfaceRows.length,
      verified: surfaceVerified,
      evidenceDebt: surfaceRows.length - surfaceVerified,
      inaccessible: 0,
      rawBreadthPercent: percent(surfaceVerified, surfaceRows.length),
      emptyActiveFrontier: surfaceRows.length === 0,
      // The reader recomputes this (`lib/record-control.mjs:1596`), so it cannot be the
      // constant `false` the accepted runtime's own test fixture ships: the first surface to
      // reach full receipt coverage — the pilot's goal state — would be refused as an invalid
      // surface closure.
      fullyCurrent: surfaceRows.length > 0 && surfaceVerified === surfaceRows.length,
    };
  });
  const currentness = currentnessOf(surfaceSummaries);
  return {
    schemaVersion: 2,
    type: "catalog-record-evidence",
    generatedAt,
    recordMetricVersion: plan.recordMetricVersion,
    registryVersion: plan.registryVersion,
    surfaceCount: plan.maintainedSurfaceCount,
    externalRecordSurfaceCount: plan.externalSurfaceCount,
    externalRecordDenominator: denominator,
    recordContractHash: plan.recordContractHash,
    typedAdapterContractHash: plan.typedAdapterContractHash,
    // A real roster over the records this release describes, not a constant.
    typedIdentityRosterHash: hashJson(plan.records.map((record) =>
      [record.surfaceId, record.recordId, record.adapterId])),
    nonExternalMaintenanceContractHash: hashJson([]),
    maintenanceReclassification: {},
    evidenceRowsHash: hashJson({
      schemaVersion: 1,
      type: "catalog-record-evidence-state",
      generatedAt,
      rows,
    }),
    rawEvidence,
    serving: {
      receiptBacked: verified,
      withheld,
      policyCovered: denominator,
      denominator,
      policyCoveragePercent: percent(denominator, denominator),
      releaseBound: false,
      safeServingNumerator: verified,
      safeServingPercent: percent(verified, denominator),
    },
    evidenceStateCounts: { VERIFIED: verified, EVIDENCE_DEBT: withheld, INACCESSIBLE: 0 },
    // Derived from the surface summaries above, as the repo's own evidence builder derives it
    // (`catalog-record-evidence.mjs:712`). A constant here would let the document contradict
    // itself the moment a surface goes fully current — the reader checks this block only for
    // internal consistency and would not catch it.
    evidenceCurrentness: currentness,
    maintenanceClassSummaries: {},
    nonExternalMaintenance: {},
    partialEvidenceRecordCount: 0,
    automaticMonetaryGuidance: {
      eligible: monetaryEligible,
      verifiedButIneligible: verified - monetaryEligible,
      withheldUnverified: withheld,
      denominator,
    },
    surfaceSummaries,
    rows,
    // A copy: the document must not share the array `fullCurrent` was computed from, or a later
    // push would leave the two disagreeing and produce exactly the wrong-cause refusal the rest
    // of this module exists to avoid.
    errors: [...errors],
  };
}

// The pilot maps no inventory candidates, so the reconciliation is a closed empty mapping over
// the pilot's own denominator. `reconciliationVersion` is supplied by the caller from the
// accepted runtime's own constant rather than duplicated here, so a runtime bump fails loudly
// at the reader instead of silently disagreeing.
function pilotDenominatorReconciliation(plan, reconciliationVersion, hashJson) {
  const base = {
    schemaVersion: 1,
    type: "catalog-record-denominator-reconciliation",
    reconciliationVersion,
    sourceInventoryMetricVersion: "pilot-inventory-v1",
    sourceInventoryFactUnitCount: 0,
    otherInventoryFactUnitCount: 0,
    sourceRecordMetricVersion: plan.recordMetricVersion,
    targetRecordMetricVersion: plan.recordMetricVersion,
    sourceRecordDenominator: plan.recordCount,
    targetRecordDenominator: plan.recordCount,
    maintainedSurfaceCount: plan.maintainedSurfaceCount,
    externalSurfaceCount: plan.externalSurfaceCount,
    nonExternalSurfaceCount: plan.nonExternalSurfaceCount,
    candidateSurfaceIds: [],
    candidateUnitCount: 0,
    candidateUnitHash: hashJson([]),
    dispositionCounts: {
      ASSET_PROVENANCE: 0,
      DERIVED_DELIVERY_STATE: 0,
      DETERMINISTIC_ZERO_FRONTIER_STATE: 0,
      EDITORIAL_CITED_FACT: 0,
      EXTERNAL_RECORD: 0,
      METHODOLOGY_INPUT: 0,
    },
    addedRecordCount: 0,
    addedRecords: [],
    removedUnitCount: 0,
    unmappedCandidateUnitCount: 0,
    rawEvidenceCreditCount: 0,
    automaticMonetaryGuidanceEligibleAddedRecordCount: 0,
    resolvedReplicaCorrectionCount: 0,
    resolvedReplicaCorrectionHash: hashJson([]),
    resolvedReplicaCorrections: [],
    mappings: [],
  };
  return { ...base, reconciliationCanonicalHash: hashJson(base) };
}

// The anchor's evidence may not claim a longer life than the surface it came from declares.
// `expiresAt` is the one field in a receipt binding the reader checks against the *read* clock,
// so an over-long lifetime would let a single capture back a release for as long as the
// assembler felt like — a freshness gate defeated from the inside. The pilot surfaces declare
// `freshnessSlaDays: 1`, so a binding may live at most one day past its observation. This is
// the control that makes the anchor's renewal cadence follow the data rather than convenience.
function assertEvidenceLifetime(bindings, plan, generatedAt) {
  const slaBySurface = new Map(plan.surfaceSummaries.map((surface) =>
    [surface.surfaceId, surface.freshnessSlaDays]));
  const releaseAt = Date.parse(generatedAt);
  let longest = 0;
  for (const binding of bindings) {
    const slaDays = slaBySurface.get(binding.surfaceId);
    const observedAt = Date.parse(binding.observedAt);
    const expiresAt = Date.parse(binding.expiresAt);
    if (!Number.isSafeInteger(slaDays) || slaDays < 1
      || !CANONICAL_ISO.test(binding.observedAt || "")
      || !CANONICAL_ISO.test(binding.expiresAt || "")
      || !Number.isFinite(observedAt) || !Number.isFinite(expiresAt)) {
      fail("PILOT_EVIDENCE_LIFETIME_UNDECIDABLE");
    }
    if (expiresAt <= observedAt || expiresAt <= releaseAt) fail("PILOT_EVIDENCE_ALREADY_EXPIRED");
    if (observedAt > releaseAt + 5 * 60_000) fail("PILOT_EVIDENCE_OBSERVED_AFTER_RELEASE");
    if (expiresAt - observedAt > slaDays * DAY_MS) fail("PILOT_EVIDENCE_LIFETIME_EXCEEDS_SURFACE_SLA");
    longest = Math.max(longest, expiresAt - observedAt);
  }
  return longest;
}

export function assemblePilotScopedRecordRelease({
  plan,
  appSnapshotCommit,
  releaseId,
  generatedAt,
  receiptBridge,
  bindings = [],
  guidance,
  reconciliationVersion,
  hashJson,
  approvalRoles = [],
}) {
  if (!plan || !Array.isArray(plan.records) || !Array.isArray(plan.surfaceSummaries)) {
    fail("PILOT_RELEASE_PLAN_REQUIRED");
  }
  if (typeof hashJson !== "function") fail("PILOT_RELEASE_CANONICAL_HASH_REQUIRED");
  if (typeof releaseId !== "string" || releaseId.length < 3 || releaseId.length > 128) {
    fail("PILOT_RELEASE_ID_REQUIRED");
  }
  // Impersonation is judged first, and on a case- and space-normalised form, so a real FULL
  // release id — which carries an uppercase ISO stamp — reports what is actually wrong with it
  // rather than failing the shape check on its capitals.
  const normalisedId = releaseId.trim().toLowerCase();
  if (FULL_LANE_PREFIX.test(normalisedId) || FULL_LANE_VERSION.test(normalisedId)) {
    fail("PILOT_RELEASE_ID_IMPERSONATES_FULL_LANE");
  }
  if (!PILOT_RELEASE_ID_SHAPE.test(releaseId)) fail("PILOT_RELEASE_ID_SHAPE_INVALID");
  if (!COMMIT.test(appSnapshotCommit || "")) fail("PILOT_RELEASE_APP_SNAPSHOT_COMMIT_REQUIRED");
  if (!CANONICAL_ISO.test(generatedAt || "")) fail("PILOT_RELEASE_GENERATED_AT_REQUIRED");
  if (typeof reconciliationVersion !== "string" || reconciliationVersion.length < 1) {
    fail("PILOT_RELEASE_RECONCILIATION_VERSION_REQUIRED");
  }
  // The pilot scope has no derived surfaces. Supporting them would mean shipping a branch with
  // invented policy constants that no test and no cycle exercises.
  if (plan.nonExternalSurfaceCount !== 0) fail("PILOT_RELEASE_NON_EXTERNAL_SURFACES_UNSUPPORTED");
  if (!receiptBridge || receiptBridge.type !== "catalog-record-receipt-bridge"
    || receiptBridge.generatedAt !== generatedAt
    || receiptBridge.recordContractHash !== plan.recordContractHash
    || receiptBridge.bindingCount !== bindings.length
    // Count alone lets a same-length substitution through to fail three validators deep as a
    // hash difference. The bridge already publishes the set hash of the bindings it embedded —
    // compared with the bridge builder's own canonicaliser, since that is what produced it;
    // `hashJson` is the reader's and belongs only to hashes the reader recomputes.
    || receiptBridge.bindingSetHash !== sha256Canonical(bindings)
    || !HASH.test(receiptBridge.bundleCanonicalHash || "")) {
    fail("PILOT_RELEASE_RECEIPT_BRIDGE_MISMATCH");
  }

  // Bindings are keyed by the exact record identity and must be unique, sorted and present in
  // the plan; the reader demands the same, but a mismatch is clearer here than as a hash
  // difference three validators deep.
  const bindingsByKey = new Map();
  let priorKey = null;
  for (const binding of bindings) {
    const key = recordKey(binding);
    if (bindingsByKey.has(key) || (priorKey !== null && ordered(priorKey, key) >= 0)) {
      fail("PILOT_RELEASE_BINDINGS_NOT_UNIQUE_AND_SORTED");
    }
    bindingsByKey.set(key, binding);
    priorKey = key;
  }
  const planByKey = new Map(plan.records.map((record) => [recordKey(record), record]));
  if ([...bindingsByKey.keys()].some((key) => !planByKey.has(key))) {
    fail("PILOT_RELEASE_BINDING_OUTSIDE_PLAN");
  }
  // The reader refuses a VERIFIED row whose plan record is not deterministically extractable,
  // several validators deep and as a generic row-closure failure. Refused here by name instead.
  if ([...bindingsByKey.keys()].some((key) => !planByKey.get(key).deterministicExtractionEligible)) {
    fail("PILOT_RELEASE_BINDING_RECORD_NOT_DETERMINISTICALLY_EXTRACTABLE");
  }
  const evidenceLifetimeMs = assertEvidenceLifetime(bindings, plan, generatedAt);

  const evidence = pilotRecordEvidence(plan, generatedAt, bindingsByKey, hashJson);
  const census = pilotRecordCensus(plan, hashJson);
  const reconciliation = pilotDenominatorReconciliation(plan, reconciliationVersion, hashJson);
  const verified = evidence.rawEvidence.numerator;
  const denominator = plan.recordCount;
  const candidateSafeServing = {
    scope: "AUTOMATIC_MONETARY_GUIDANCE",
    candidateEnforced: true,
    numerator: denominator,
    denominator,
    percent: 100,
    receiptBacked: verified,
    controlledUnverified: denominator - verified,
    uncontrolled: 0,
    controlSurfaceCount: plan.externalSurfaceCount,
    controlSurfaceDenominator: plan.externalSurfaceCount,
    controlContractHash: guidance?.controlContractHash,
    enforcementBundleHash: guidance?.enforcementBundleHash,
    bindingErrors: [],
    surfaceSummaries: plan.surfaceSummaries.map((surface) => {
      const receiptBacked = bindings.filter((binding) => binding.surfaceId === surface.surfaceId).length;
      return {
        surfaceId: surface.surfaceId,
        controlMode: "USER_CONFIRMATION_BOUNDARY",
        active: true,
        denominator: surface.recordDenominator,
        receiptBacked,
        controlledUnverified: surface.recordDenominator - receiptBacked,
        uncontrolled: 0,
      };
    }),
  };
  if (!HASH.test(candidateSafeServing.controlContractHash || "")
    || !HASH.test(candidateSafeServing.enforcementBundleHash || "")
    || typeof guidance?.contractVersion !== "string" || guidance.contractVersion.length < 1) {
    fail("PILOT_RELEASE_GUIDANCE_CONTROL_REQUIRED");
  }
  const automaticGuidanceControl = {
    schemaVersion: 1,
    type: "catalog-automatic-guidance-control-evaluation",
    scope: "AUTOMATIC_MONETARY_GUIDANCE",
    contractVersion: guidance.contractVersion,
    controlContractHash: guidance.controlContractHash,
    enforcementBundleHash: guidance.enforcementBundleHash,
    implementationArtifacts: [],
    candidateSafeServing,
  };

  const documents = {
    "automatic-guidance-control.json": automaticGuidanceControl,
    "inaccessible-records.json": [],
    "maintenance-receipts.json": [],
    "model-replay.json": buildPilotModelReplayApplicability({
      generatedAt, recordContractHash: plan.recordContractHash,
    }),
    "public-catalog.json": {},
    "receipt-bridge.json": receiptBridge,
    "record-census.json": census,
    "record-control-cycle-receipt.json": null,
    "record-control-receipt.json": null,
    "record-currentness.json": {},
    "record-denominator-reconciliation.json": reconciliation,
    "record-evidence.json": evidence,
    "record-watch-plan.json": plan,
    "release-status.json": buildPilotReleaseStatus({
      generatedAt, releaseId, appSnapshotCommit,
      bindingCount: bindings.length, recordDenominator: denominator,
      approvalRoles, evidenceLifetimeMs,
    }),
    "source-catalog.json": {},
  };
  const encoded = Object.fromEntries(PILOT_RECORD_RELEASE_ARTIFACT_NAMES.map((name) =>
    [name, encodedJson(documents[name])]));
  const artifacts = PILOT_RECORD_RELEASE_ARTIFACT_NAMES.map((name) => ({
    name,
    canonicalHash: hashJson(documents[name]),
    bytesHash: sha256Bytes(encoded[name]),
    byteLength: encoded[name].length,
  }));
  const manifestBase = {
    schemaVersion: PILOT_RELEASE_SCHEMA_VERSION,
    type: PILOT_RELEASE_TYPE,
    releaseId,
    appSnapshotCommit,
    generatedAt,
    recordMetricVersion: plan.recordMetricVersion,
    recordContractHash: plan.recordContractHash,
    sourceCatalogCanonicalHash: hashJson(documents["source-catalog.json"]),
    publicCatalogCanonicalHash: hashJson(documents["public-catalog.json"]),
    rawEvidenceBreadth: evidence.rawEvidence,
    candidateSafeServing,
    liveSafeServing: {
      verified: false,
      numerator: 0,
      denominator,
      percent: 0,
      reasonCodes: ["LIVE_RELEASE_NOT_VERIFIED"],
    },
    // The reader only checks this is an object; it still has to agree with the evidence
    // document shipped beside it.
    maintenanceCurrentness: { ...evidence.evidenceCurrentness },
    operationalControlCoverage: {},
    operationalControlFreshness: {},
    // NOT the currentness above. In this repo `fullCurrentness` is a seven-term conjunction
    // (`catalog-record-release.mjs:282`) that also requires `liveSafeServing.verified` and both
    // operational-control targets — all of which this lane states absent a few fields up. It is
    // therefore definitionally false for a pilot release, and claiming otherwise in the artifact
    // a reviewer opens first would be the same defect as the currentness constant, inverted.
    fullCurrentness: false,
    receiptBridgeBundleCanonicalHash: receiptBridge.bundleCanonicalHash,
    watchManifestCanonicalHash: receiptBridge.watchManifestCanonicalHash,
    sourceRegistryCanonicalHash: receiptBridge.sourceRegistryCanonicalHash,
    watcherRuntimePackageRootHash: receiptBridge.watcherRuntimePackageRootHash,
    officialHostRoleTrustStoreCanonicalHash: receiptBridge.officialHostRoleTrustStoreCanonicalHash,
    watcherTransportTrustStoreCanonicalHash: receiptBridge.watcherTransportTrustStoreCanonicalHash,
    recordWatchPlanCanonicalHash: plan.planCanonicalHash,
    recordDenominatorReconciliationCanonicalHash: reconciliation.reconciliationCanonicalHash,
    automaticGuidanceControlContractHash: automaticGuidanceControl.controlContractHash,
    automaticGuidanceEnforcementBundleHash: automaticGuidanceControl.enforcementBundleHash,
    artifacts,
  };
  const manifest = { ...manifestBase, bundleCanonicalHash: hashJson(manifestBase) };
  const release = Object.freeze({ manifest, documents, encoded, evidence, candidateSafeServing, evidenceLifetimeMs });
  producerSeals.set(release, copySealData({ generatedAt, appSnapshotCommit, recordContractHash: plan.recordContractHash,
    planSha256: sha256Bytes(encodedJson(plan)), bindingsSha256: sha256Bytes(encodedJson(bindings)),
    guidanceSha256: sha256Bytes(encodedJson(guidance)), receiptBridgeSha256: sha256Bytes(encodedJson(receiptBridge)),
    judgeAcknowledgementsSha256: sha256Bytes(Buffer.from(receiptBridge.artifacts.find(artifact => artifact.name === "judge-acknowledgements.json").bytesBase64, "base64")),
    files: [...PILOT_RECORD_RELEASE_ARTIFACT_NAMES.map(name => ({ name, sha256: sha256Bytes(encoded[name]), byteLength: encoded[name].length })),
      { name: "manifest.json", sha256: sha256Bytes(encodedJson(manifest)), byteLength: encodedJson(manifest).length }],
    executionAuthority: false, ownerContinuationAllowed: false }));
  return release;
}

/** Metadata sealed by the original pure producer, not evidence learned from written targets. */
export function readPilotScopedRecordReleaseProducerSeal(release) {
  const seal = producerSeals.get(release);
  if (!seal) fail("PILOT_RELEASE_PRODUCER_SEAL_REQUIRED");
  return copySealData(seal);
}
function observedBytes(release) {
  const seal = readPilotScopedRecordReleaseProducerSeal(release), encoded = release.encoded;
  if (!encoded || types.isProxy(encoded) || Object.getPrototypeOf(encoded) !== Object.prototype)
    fail("PILOT_RELEASE_SEALED_BYTES_CHANGED");
  const descriptors = Object.getOwnPropertyDescriptors(encoded);
  if (Reflect.ownKeys(descriptors).length !== PILOT_RECORD_RELEASE_ARTIFACT_NAMES.length)
    fail("PILOT_RELEASE_SEALED_BYTES_CHANGED");
  const files = new Map();
  for (const name of PILOT_RECORD_RELEASE_ARTIFACT_NAMES) {
    const descriptor = descriptors[name], bytes = descriptor?.value;
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, "value") || types.isProxy(bytes)
      || !Buffer.isBuffer(bytes) || Object.getPrototypeOf(bytes) !== Buffer.prototype)
      fail("PILOT_RELEASE_SEALED_BYTES_CHANGED");
    const length = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Uint8Array.prototype), "byteLength").get.call(bytes);
    const copied = Buffer.alloc(length); Uint8Array.prototype.set.call(copied, bytes); files.set(name, copied);
  }
  files.set("manifest.json", encodedJson(copySealData(release.manifest)));
  for (const file of seal.files) {
    const bytes = files.get(file.name);
    if (bytes.length !== file.byteLength || sha256Bytes(bytes) !== file.sha256) fail("PILOT_RELEASE_SEALED_BYTES_CHANGED");
  }
  return files;
}
/** A successful original observed write only; callers cannot register a claimed FD identity. */
export function readPilotScopedRecordReleaseWriterReceipt(release, directory) {
  const record = observedWrites.get(release)?.get(directory);
  if (record?.status !== "COMPLETE") fail("PILOT_RELEASE_ORIGINAL_WRITER_REQUIRED");
  return copySealData({ directory, files: record.files, umask: record.umask,
    executionAuthority: false, ownerContinuationAllowed: false });
}

// Write the exact fifteen artifacts and manifest into a fresh directory. Observation is TEST-only
// and seals producer bytes; it grants no day-owner continuation or registration authority.
export function writePilotScopedRecordRelease(directory, release, observedTestOnly = false) {
  if (typeof observedTestOnly !== "boolean") fail("PILOT_RELEASE_OBSERVATION_MODE_REQUIRED");
  const target = path.resolve(directory);
  let files = null, observation = null;
  if (observedTestOnly) {
    files = observedBytes(release); // Before any mkdir; release's nested buffers are mutable.
    const umask = process.umask();
    if (![0o022, 0o027, 0o077].includes(umask)) fail("PILOT_RELEASE_OBSERVED_UMASK_REFUSED");
    let writes = observedWrites.get(release);
    if (!writes) { writes = new Map(); observedWrites.set(release, writes); }
    if (writes.has(target)) fail("PILOT_RELEASE_OBSERVED_WRITE_ALREADY_ATTEMPTED");
    observation = { status: "ATTEMPTED", umask, files: [] }; writes.set(target, observation);
  }
  fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
  try { fs.mkdirSync(target, { mode: 0o700 }); }
  catch (error) {
    if (error?.code === "EEXIST") fail("PILOT_RELEASE_DIRECTORY_EXISTS");
    throw error;
  }
  for (const name of [...PILOT_RECORD_RELEASE_ARTIFACT_NAMES, "manifest.json"]) {
    const file = path.join(target, name), bytes = files?.get(name)
      ?? (name === "manifest.json" ? encodedJson(release.manifest) : release.encoded[name]);
    const fd = fs.openSync(file, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, 0o666);
    let identity;
    try {
      let offset = 0;
      while (offset < bytes.length) {
        const written = fs.writeSync(fd, bytes, offset, bytes.length - offset);
        if (!Number.isSafeInteger(written) || written < 1) fail("PILOT_RELEASE_WRITE_NO_PROGRESS");
        offset += written;
      }
      fs.fsyncSync(fd); identity = fileIdentity(fs.fstatSync(fd, { bigint: true }));
    } finally { fs.closeSync(fd); }
    const named = fs.lstatSync(file, { bigint: true });
    if (!named.isFile() || named.uid !== BigInt(process.getuid()) || named.nlink !== 1n
      || JSON.stringify(fileIdentity(named)) !== JSON.stringify(identity)) fail("PILOT_RELEASE_WRITER_IDENTITY_CHANGED");
    observation?.files.push({ name, identity, sha256: sha256Bytes(bytes), byteLength: bytes.length });
  }
  for (const folder of [target, path.dirname(target)]) {
    const fd = fs.openSync(folder, fs.constants.O_RDONLY);
    try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  }
  if (observation) observation.status = "COMPLETE";
  return target;
}
