// The pilot's native record-watch plan, projected from the real catalog plan (L3b).
//
// The pilot state root registers a schema-2 plan over exactly the two pilot surfaces
// (`REWARDS_CATALOG`, `ROTATING_CATEGORIES`); every anchor it later assembles proves against that
// registered plan, and the environment reads it back at bind time. The only thing that produced
// such a plan was a test helper that fabricated it. This module is the production projection:
// it derives the pilot plan from `buildCatalogRecordWatchPlan` (the app's schema-1 plan over the
// whole catalog) and the pilot manifest's selected records, deterministically and without
// judgement calls hidden in code.
//
// What it preserves, and refuses to lose:
//   * **Every record of the two surfaces**, in the runtime's order. None is dropped for being
//     incompatible: a record without a pilot descriptor stays in the plan as descriptor or
//     discovery debt, which is what the scoped compiler and the reader then report.
//   * **Record identity and values**: surface, record id, value/proof-target hashes, adapter and
//     every required assertion are carried byte-for-byte. A cohort record whose catalog value no
//     longer matches the manifest refuses — the manifest's regeneration rule, enforced.
//   * **Source bindings**: the catalog's own source candidates, unchanged. Only a cohort record's
//     manifest source gains the pilot descriptor; a cohort source the catalog does not list refuses.
//   * **Unresolved debt**: the catalog's own debt codes are carried and joined with the pilot's
//     structural ones, never replaced.
//
// It does not fetch, sign, register or write. The input plan is never mutated.

export const PILOT_PLAN_SURFACES = Object.freeze(["REWARDS_CATALOG", "ROTATING_CATEGORIES"]);

/**
 * The structural identity policy the pilot plan declares for every record.
 *
 * `anchorFieldPaths` are the typed record fields whose values identify a record's scope on a
 * source page; each record uses those of them it carries. The policy is an explicit, hashed
 * input rather than a constant buried in the projection, and a different policy is a different
 * plan.
 *
 * v2 (2026-09-23, from the retained 2026-09-12 issuer pages): the card's name identifies it; its
 * rewards currency does not. `/currency` is one of our tokens (`CASH`, `AA_AADVANTAGE`) that no
 * issuer page prints, so as an anchor it made every real page unresolvable; it remains a
 * required fact, proven from the issuer's own wording. The name is read as rendered
 * (trademark signs removed) and must dominate a dedicated page, not appear on it exactly once:
 * the Costco card's own page names it 22 times.
 */
export const PILOT_IDENTITY_POLICY = Object.freeze({
  version: "catalog-record-pilot-structural-identity-v2",
  anchorFieldPaths: Object.freeze(["/cardKey", "/quarter"]),
});

/** The one capture descriptor the pilot's registered sources carry: raw HTML, structural scope. */
export const PILOT_SOURCE_DESCRIPTOR = Object.freeze({
  extractionAlgorithm: "SOURCE_VISIBLE_STRUCTURAL_SCOPE_V2",
  captureKind: "WATCHER_RAW_RESPONSE_BYTES",
  captureMediaType: "text/html",
  watcherExtractionAlgorithm: "WATCHER_SOURCE_VISIBLE_STRUCTURAL_SCOPE_V2",
});

const REQUIRED_FIELD_POLICY = "surface-contract-lifecycle-schema";
const IDENTITY_PROOF_UNIT = "identity:canonicalEntityId";
// The bootstrap release carries no receipts, so a descriptor-ready record owes one.
const RECEIPT_DEBT = "RECEIPT_MISSING";
// The catalog plan's own watch states. Anything else is a vocabulary this projection has not been
// reviewed against, and it refuses rather than guess.
const APP_WATCH_STATES = new Set(["WATCHABLE", "WATCHABLE_WITH_EVIDENCE_DEBT", "SOURCE_DISCOVERY_REQUIRED"]);
const HASH = /^[a-f0-9]{64}$/u;
// The record fields a pilot manifest pins beside the two hashes; each must still hold in the catalog.
const PINNED_RECORD_FIELDS = Object.freeze(["adapterId", "adapterContractHash", "sourceAuthority", "freshnessSlaDays", "requiredAssertions"]);
// The accepted HTML proof's limit on an identity anchor's rendered text.
const MAX_ANCHOR_TEXT_LENGTH = 2048;
const TOMBSTONE_RECEIPT_DEBT = "TOMBSTONE_LIFECYCLE_RECEIPT_REQUIRED";
const CANONICAL_ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u;

const fail = (code, detail) => {
  throw Object.assign(new TypeError("pilot plan projection: " + code + (detail ? ": " + detail : "")), { code });
};
const plain = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const byCodePoint = (left, right) => left < right ? -1 : left > right ? 1 : 0;
const recordKey = (row) => row.surfaceId + "\u0000" + row.recordId;
const sortedUnique = (values) => [...new Set(values)].sort(byCodePoint);
const clone = (value) => structuredClone(value);

/**
 * The runtime's watch closure, restated so the projection emits exactly the state the runtime's
 * validator recomputes (`lib/record-control.mjs` `deriveWatchClosure`). The validator is the
 * authority; this only keeps the projection from emitting a plan it would refuse.
 */
function watchClosure(record) {
  const present = record.sourceCandidates.length > 0;
  const descriptorReady = record.sourceCandidates.filter((source) =>
    source.descriptorAvailable && source.descriptorSupported && source.watcherCompatible);
  const bindingReady = descriptorReady.filter((source) =>
    source.assertionBindingSupported && source.coveredProofUnits.length > 0);
  const covered = new Set(bindingReady.flatMap((source) => source.coveredProofUnits));
  const eligible = present && bindingReady.length >= record.minimumAuthoritativeSources
    && record.requiredBindingProofUnits.every((unit) => covered.has(unit));
  const descriptorDebt = present && descriptorReady.length < record.minimumAuthoritativeSources;
  const watchState = !present ? "SOURCE_DISCOVERY_REQUIRED"
    : descriptorDebt ? "SOURCE_DESCRIPTOR_REQUIRED"
      : !eligible ? "FIELD_BINDING_REQUIRED" : "DETERMINISTIC_EXTRACTION_READY";
  return {
    eligible, watchState,
    sourcePresenceState: present ? "URL_PRESENT" : "SOURCE_DISCOVERY_REQUIRED",
    controlRoute: eligible ? "DETERMINISTIC_WATCHER" : present ? "SOURCE_CAPABILITY_QUEUE" : "SOURCE_DISCOVERY_QUEUE",
    structuralDebt: watchState === "DETERMINISTIC_EXTRACTION_READY" ? RECEIPT_DEBT : watchState,
  };
}

/** The runtime's plan counts (`recordCounts`), over the projected records. */
function recordCounts(records) {
  const count = (predicate) => records.filter(predicate).length;
  const assertions = records.flatMap((record) => record.requiredAssertions);
  const eligible = count((record) => record.deterministicExtractionEligible);
  return {
    watchableRecordCount: eligible,
    deterministicExtractionEligibleRecordCount: eligible,
    sourceCandidateRecordCount: count((record) => record.sourceCandidates.length > 0),
    sourceDiscoveryDebtCount: count((record) => record.watchState === "SOURCE_DISCOVERY_REQUIRED"),
    sourceDescriptorDebtRecordCount: count((record) => record.watchState === "SOURCE_DESCRIPTOR_REQUIRED"),
    fieldBindingDebtRecordCount: count((record) => record.watchState === "FIELD_BINDING_REQUIRED"),
    evidenceDebtRecordCount: count((record) => record.evidenceDebtReasonCodes.length > 0),
    automaticMonetaryGuidanceEligibleRecordCount: count((record) => record.automaticMonetaryGuidanceEligible),
    tombstoneCount: count((record) => record.tombstone),
    requiredAssertionCount: assertions.length,
    monetaryAssertionCount: assertions.filter((assertion) => assertion.role === "MONETARY_FACT").length,
    lifecycleAssertionCount: assertions.filter((assertion) => assertion.role === "LIFECYCLE_SOURCE").length,
    sourceCandidateCount: records.reduce((sum, record) => sum + record.sourceCandidates.length, 0),
    uniqueSourceUrlCount: new Set(records.flatMap((record) => record.sourceCandidates.map((source) => source.url))).size,
  };
}

/** The accepted reader's limit on how much older a release's plan may be than the release. */
export const PILOT_PLAN_MAX_AGE_MS = 7 * 86_400_000;

/**
 * Refuse a plan that a release at `instant` could not carry.
 *
 * Every day's anchor proves against the plan the pilot registered at L3b, and the accepted reader
 * refuses a release whose plan is more than seven days older than the release
 * (`record-control.mjs` `MAX_RELEASE_AGE_MS`). The plan cannot simply be re-dated per anchor: the
 * L3b preparation (discovery overlay, re-registration) is bound to the plan it registered, and a
 * plan whose identity changes outside that sequence stops the scoped run (observed at 7e018aa0).
 * So the plan is renewed only by re-running the L3b bootstrap, and this refuses before anything is
 * captured or signed once that is due (review H1).
 */
export function assertPilotPlanUsableAt(plan, instant) {
  const planAt = Date.parse(plan?.generatedAt ?? "");
  const at = instant instanceof Date ? instant.getTime() : Date.parse(instant ?? "");
  if (!Number.isFinite(planAt) || !Number.isFinite(at)) fail("PILOT_PLAN_AGE_UNKNOWN");
  if (at < planAt) fail("PILOT_PLAN_FROM_THE_FUTURE", `${plan.generatedAt} is after ${new Date(at).toISOString()}`);
  if (at - planAt > PILOT_PLAN_MAX_AGE_MS) {
    fail("PILOT_PLAN_REBOOTSTRAP_REQUIRED", `the registered plan of ${plan.generatedAt} is more than seven days older than `
      + `${new Date(at).toISOString()}; re-run the L3b bootstrap before the next renewal`);
  }
  return at - planAt;
}

/** The policy's hash: what a record's `identityPolicyHash` names. */
export function pilotIdentityPolicyHash(policy, hashJson) {
  return hashJson({ type: "catalog-record-pilot-identity-policy", version: policy.version,
    anchorFieldPaths: [...policy.anchorFieldPaths] });
}

function validatePolicy(policy) {
  if (!plain(policy) || typeof policy.version !== "string" || policy.version.length < 1
    || !Array.isArray(policy.anchorFieldPaths) || policy.anchorFieldPaths.length < 1
    || policy.anchorFieldPaths.some((field) => typeof field !== "string" || !field.startsWith("/"))
    || JSON.stringify(policy.anchorFieldPaths) !== JSON.stringify(sortedUnique(policy.anchorFieldPaths))) {
    fail("PILOT_IDENTITY_POLICY_INVALID");
  }
}

/**
 * The cohort as the pilot manifest states it: one selected record per entry, with the source it
 * is registered under. Reads only the fields the projection needs, and refuses anything that is
 * not the manifest's own shape.
 */
export function pilotCohortFromManifest(manifest) {
  if (!plain(manifest) || manifest.type !== "option-b-supervised-pilot-package" || !Array.isArray(manifest.selectedRecords)
    || manifest.selectedRecords.length < 1) fail("PILOT_MANIFEST_INVALID");
  const cohort = manifest.selectedRecords.map((row) => {
    if (!plain(row) || !PILOT_PLAN_SURFACES.includes(row.surfaceId) || typeof row.recordId !== "string"
      || !HASH.test(row.recordValueHash || "") || !HASH.test(row.proofTargetHash || "") || typeof row.sourceUrl !== "string"
      // A field the manifest does not state cannot be held to it, so its absence is refused.
      || PINNED_RECORD_FIELDS.some((field) => !(field in row))) {
      fail("PILOT_MANIFEST_INVALID", "selectedRecords");
    }
    // Everything the manifest pins about the record, so the projection can refuse any drift, not
    // only a value change (review M1): a changed SLA or authority would otherwise pass silently.
    return Object.freeze({ surfaceId: row.surfaceId, recordId: row.recordId, recordValueHash: row.recordValueHash,
      proofTargetHash: row.proofTargetHash, sourceUrl: row.sourceUrl, pinned: Object.freeze(Object.fromEntries(
        PINNED_RECORD_FIELDS.map((field) => [field, clone(row[field])]))) });
  });
  if (new Set(cohort.map(recordKey)).size !== cohort.length) fail("PILOT_MANIFEST_INVALID", "duplicate selected record");
  return Object.freeze(cohort);
}

function identityFor(record, anchorFieldPaths, policyHash) {
  const canonicalEntityId = record.surfaceId + ":" + record.recordId;
  const scopeAnchorFields = record.requiredAssertions
    .filter((assertion) => anchorFieldPaths.includes(assertion.fieldPath))
    .map(({ role: _role, ...anchor }) => clone(anchor))
    .sort((left, right) => left.proofUnit.localeCompare(right.proofUnit));
  // A record with no anchor has no structural identity the runtime can resolve; it is refused
  // rather than given one, and the policy is where that is fixed.
  if (scopeAnchorFields.length < 1) fail("PILOT_IDENTITY_ANCHOR_MISSING", `${record.surfaceId}/${record.recordId}`);
  for (const anchor of scopeAnchorFields) {
    // The HTML proof resolves an anchor by its exact text; a value it cannot render as audited
    // text would make the record permanently unresolvable. Refused here, with the field named.
    // Restates the accepted proof's `typedIdentityAnchorValueText` and anchor-shape rules (review L2).
    const textual = anchor.proofUnit === "record:" + anchor.fieldPath && (anchor.type === "string"
      ? typeof anchor.value === "string" && anchor.value.length > 0 && anchor.value.length <= MAX_ANCHOR_TEXT_LENGTH
        && anchor.value.trim() === anchor.value && anchor.value.replace(/\s+/gu, " ") === anchor.value
      : anchor.type === "number" ? typeof anchor.value === "number" && Number.isFinite(anchor.value) && !Object.is(anchor.value, -0)
        && (!Number.isInteger(anchor.value) || Number.isSafeInteger(anchor.value))
        : anchor.type === "boolean" ? typeof anchor.value === "boolean"
          : anchor.type === "null" && anchor.value === null);
    if (!textual) fail("PILOT_IDENTITY_ANCHOR_UNRENDERABLE", `${record.surfaceId}/${record.recordId}${anchor.fieldPath}`);
  }
  return {
    mode: "STRUCTURAL_SCOPE_V1", canonicalEntityId, identityProofUnit: IDENTITY_PROOF_UNIT,
    runtimeAssertion: { field: "canonicalEntityId", operator: "IDENTITY", value: canonicalEntityId, unit: null, scope: canonicalEntityId },
    scopeAnchorFields, datasetRowIdentity: null, htmlStructuralScopeRequired: true,
    deterministicDatasetRowIdentity: false, identityPolicyHash: policyHash, errors: [],
  };
}

function sourceCandidate(source, { ready, proofUnits }) {
  return ready ? {
    url: source.url, hostname: source.hostname, descriptorAvailable: true, ...PILOT_SOURCE_DESCRIPTOR,
    descriptorSupported: true, watcherCompatible: true, assertionBindingSupported: true,
    capabilityReasonCode: null, coveredProofUnits: [...proofUnits],
  } : {
    url: source.url, hostname: source.hostname, descriptorAvailable: false, extractionAlgorithm: null,
    captureKind: null, captureMediaType: null, watcherExtractionAlgorithm: null, descriptorSupported: false,
    watcherCompatible: false, assertionBindingSupported: false,
    capabilityReasonCode: "SOURCE_CAPTURE_DESCRIPTOR_REQUIRED", coveredProofUnits: [],
  };
}

/**
 * Project the pilot plan.
 *
 * `appPlan` is `buildCatalogRecordWatchPlan`'s output at the snapshot; `cohort` is
 * `pilotCohortFromManifest(manifest)`; `hashJson` is the runtime's own canonical hash (the
 * validator recomputes every hash with it). Returns `{ plan, projection }`: the plan, and an
 * accounting of every record the two surfaces hold, so nothing leaves the scope unexplained.
 */
export function projectPilotRecordWatchPlan({ appPlan, cohort, hashJson, generatedAt, identityPolicy = PILOT_IDENTITY_POLICY }) {
  if (typeof hashJson !== "function") fail("PILOT_PLAN_CANONICAL_HASH_REQUIRED");
  if (!CANONICAL_ISO.test(generatedAt || "")) fail("PILOT_PLAN_GENERATED_AT_REQUIRED");
  if (!plain(appPlan) || appPlan.type !== "catalog-record-watch-plan" || appPlan.schemaVersion !== 1
    || !Array.isArray(appPlan.records) || !Array.isArray(appPlan.surfaceSummaries)
    || !HASH.test(appPlan.planCanonicalHash || "") || !HASH.test(appPlan.recordContractHash || "")
    || !HASH.test(appPlan.typedAdapterContractHash || "")) {
    fail("PILOT_APP_PLAN_INVALID", "expected the catalog's schema-1 record watch plan");
  }
  if (!Array.isArray(cohort) || cohort.length < 1) fail("PILOT_COHORT_REQUIRED");
  validatePolicy(identityPolicy);
  const policyHash = pilotIdentityPolicyHash(identityPolicy, hashJson);

  const summaries = new Map(appPlan.surfaceSummaries.map((surface) => [surface.surfaceId, surface]));
  for (const surfaceId of PILOT_PLAN_SURFACES) {
    if (!summaries.has(surfaceId)) fail("PILOT_SURFACE_ABSENT_FROM_APP_PLAN", surfaceId);
  }
  const scoped = appPlan.records.filter((record) => PILOT_PLAN_SURFACES.includes(record.surfaceId));
  for (const surfaceId of PILOT_PLAN_SURFACES) {
    const denominator = summaries.get(surfaceId).recordDenominator;
    const rows = scoped.filter((record) => record.surfaceId === surfaceId).length;
    if (rows !== denominator) fail("PILOT_SURFACE_DENOMINATOR_MISMATCH", `${surfaceId}: ${rows} records, summary says ${denominator}`);
  }
  if (new Set(scoped.map(recordKey)).size !== scoped.length) fail("PILOT_APP_PLAN_INVALID", "duplicate record identity");

  const cohortByKey = new Map(cohort.map((row) => [recordKey(row), row]));
  const accounting = [];
  const records = scoped.map((appRecord) => {
    const where = `${appRecord.surfaceId}/${appRecord.recordId}`;
    if (!APP_WATCH_STATES.has(appRecord.watchState)) fail("PILOT_APP_WATCH_STATE_UNKNOWN", `${where}: ${appRecord.watchState}`);
    if (!Array.isArray(appRecord.sourceCandidates) || !Array.isArray(appRecord.requiredAssertions)
      || !Array.isArray(appRecord.evidenceDebtReasonCodes)) fail("PILOT_APP_PLAN_INVALID", where);
    const selected = cohortByKey.get(recordKey(appRecord)) ?? null;
    if (selected) {
      const drifted = [["recordValueHash", appRecord.recordValueHash !== selected.recordValueHash],
        ["proofTargetHash", appRecord.proofTargetHash !== selected.proofTargetHash],
        ...Object.entries(selected.pinned ?? {}).map(([field, value]) => [field, JSON.stringify(appRecord[field]) !== JSON.stringify(value)])]
        .filter(([, changed]) => changed).map(([field]) => field);
      if (drifted.length > 0) {
        fail("PILOT_COHORT_RECORD_DRIFTED", `${where}: ${drifted.join(",")} differ from the manifest's selection; regenerate the manifest`);
      }
      if (appRecord.tombstone) fail("PILOT_COHORT_RECORD_TOMBSTONED", where);
      // A record the catalog itself marks as owing evidence is not a clean change-detection subject.
      if (appRecord.evidenceDebtReasonCodes.length > 0) {
        fail("PILOT_COHORT_RECORD_HAS_CATALOG_DEBT", `${where}: ${appRecord.evidenceDebtReasonCodes.join(",")}`);
      }
      if (!appRecord.sourceCandidates.some((source) => source.url === selected.sourceUrl)) {
        fail("PILOT_COHORT_SOURCE_NOT_IN_CATALOG", `${where}: ${selected.sourceUrl}`);
      }
    }
    const requiredBindingProofUnits = sortedUnique([...appRecord.requiredAssertions.map((assertion) => assertion.proofUnit), IDENTITY_PROOF_UNIT]);
    const sourceCandidates = [...appRecord.sourceCandidates]
      .sort((left, right) => byCodePoint(left.url, right.url))
      .map((source) => sourceCandidate(source, { ready: selected?.sourceUrl === source.url, proofUnits: requiredBindingProofUnits }));
    const projected = {
      surfaceId: appRecord.surfaceId, recordId: appRecord.recordId, recordValueHash: appRecord.recordValueHash,
      adapterId: appRecord.adapterId, adapterContractHash: appRecord.adapterContractHash, proofTargetHash: appRecord.proofTargetHash,
      sourceAuthority: appRecord.sourceAuthority, minimumAuthoritativeSources: appRecord.minimumAuthoritativeSources,
      additionalSourceRule: appRecord.additionalSourceRule, requiredFieldPolicy: REQUIRED_FIELD_POLICY,
      freshnessSlaDays: appRecord.freshnessSlaDays, tombstone: appRecord.tombstone === true,
      sourcePresenceState: null, watchState: null, controlRoute: null, transportEligible: false,
      deterministicExtractionEligible: false, automaticMonetaryGuidanceEligible: false, evidenceDebtReasonCodes: [],
      recordIdentity: identityFor(appRecord, identityPolicy.anchorFieldPaths, policyHash),
      requiredBindingProofUnits, sourceSiblingRosters: [], sourceCandidates,
      requiredAssertions: clone(appRecord.requiredAssertions),
    };
    const closure = watchClosure(projected);
    if (selected && !closure.eligible) fail("PILOT_COHORT_RECORD_NOT_EXTRACTABLE", where);
    Object.assign(projected, {
      sourcePresenceState: closure.sourcePresenceState, watchState: closure.watchState, controlRoute: closure.controlRoute,
      transportEligible: closure.eligible, deterministicExtractionEligible: closure.eligible,
      // The catalog's own debt is carried; the pilot's structural reason is added beside it.
      evidenceDebtReasonCodes: sortedUnique([...appRecord.evidenceDebtReasonCodes, closure.structuralDebt,
        // A retired record's lifecycle still needs a receipt; the bootstrap carries none (review L1).
        ...(appRecord.tombstone === true ? [TOMBSTONE_RECEIPT_DEBT] : [])]),
    });
    accounting.push({ surfaceId: appRecord.surfaceId, recordId: appRecord.recordId, appWatchState: appRecord.watchState,
      pilotWatchState: closure.watchState, cohort: Boolean(selected) });
    return projected;
  }).sort((left, right) => byCodePoint(recordKey(left), recordKey(right)));

  const missing = cohort.filter((row) => !records.some((record) => recordKey(record) === recordKey(row)));
  if (missing.length > 0) fail("PILOT_COHORT_NOT_IN_APP_PLAN", missing.map((row) => `${row.surfaceId}/${row.recordId}`).join(","));

  // Sibling rosters exactly as the runtime recomputes them: every other plan record that shares
  // the source URL, in record order.
  for (const record of records) {
    record.sourceSiblingRosters = record.sourceCandidates.map((source) => ({ url: source.url,
      siblings: records.filter((other) => other !== record && other.sourceCandidates.some((candidate) => candidate.url === source.url))
        .map((other) => ({ surfaceId: other.surfaceId, recordId: other.recordId, canonicalEntityId: other.recordIdentity.canonicalEntityId })) }));
  }

  const surfaceSummaries = PILOT_PLAN_SURFACES.map((surfaceId) => {
    const rows = records.filter((record) => record.surfaceId === surfaceId);
    if (rows.length === 0) fail("PILOT_SURFACE_EMPTY", surfaceId);
    const app = summaries.get(surfaceId);
    for (const field of ["minimumAuthoritativeSources", "additionalSourceRule", "freshnessSlaDays", "sourceAuthority"]) {
      if (new Set(rows.map((record) => record[field])).size > 1) fail("PILOT_SURFACE_POLICY_NOT_UNIFORM", `${surfaceId}.${field}`);
    }
    if ((rows[0].sourceAuthority !== app.sourceAuthority || rows[0].freshnessSlaDays !== app.freshnessSlaDays)) {
      fail("PILOT_SURFACE_POLICY_NOT_UNIFORM", `${surfaceId}: records disagree with the surface summary`);
    }
    const counts = recordCounts(rows);
    return {
      surfaceId, sourceAuthority: app.sourceAuthority, minimumAuthoritativeSources: rows[0].minimumAuthoritativeSources,
      additionalSourceRule: rows[0].additionalSourceRule, requiredFieldPolicy: REQUIRED_FIELD_POLICY,
      freshnessSlaDays: app.freshnessSlaDays, recordDenominator: rows.length,
      watchableRecords: counts.watchableRecordCount,
      deterministicExtractionEligibleRecords: counts.deterministicExtractionEligibleRecordCount,
      sourceCandidateRecords: counts.sourceCandidateRecordCount, sourceDiscoveryDebt: counts.sourceDiscoveryDebtCount,
      sourceDescriptorDebt: counts.sourceDescriptorDebtRecordCount, fieldBindingDebt: counts.fieldBindingDebtRecordCount,
      evidenceDebtRecords: counts.evidenceDebtRecordCount,
      automaticMonetaryGuidanceEligibleRecords: counts.automaticMonetaryGuidanceEligibleRecordCount,
      requiredAssertionCount: counts.requiredAssertionCount, monetaryAssertionCount: counts.monetaryAssertionCount,
      lifecycleAssertionCount: counts.lifecycleAssertionCount, sourceCandidateCount: counts.sourceCandidateCount,
      emptyActiveFrontier: rows.length === 0, weeklyExpansionRequired: false, expansionGateState: "NOT_APPLICABLE",
    };
  });

  const base = {
    schemaVersion: 2, type: "catalog-record-watch-plan", generatedAt,
    recordMetricVersion: appPlan.recordMetricVersion, registryVersion: appPlan.registryVersion,
    recordContractHash: appPlan.recordContractHash, typedAdapterContractHash: appPlan.typedAdapterContractHash,
    maintainedSurfaceCount: PILOT_PLAN_SURFACES.length, externalSurfaceCount: PILOT_PLAN_SURFACES.length,
    nonExternalSurfaceCount: 0, recordCount: records.length, counts: recordCounts(records), surfaceSummaries, records,
    recordSetHash: hashJson(records),
    sourceUrlSetHash: hashJson(sortedUnique(records.flatMap((record) => record.sourceCandidates.map((source) => source.url)))),
  };
  const plan = { ...base, planCanonicalHash: hashJson(base) };
  const transitions = {};
  for (const row of accounting) {
    const key = `${row.appWatchState} -> ${row.pilotWatchState}`;
    transitions[key] = (transitions[key] ?? 0) + 1;
  }
  return Object.freeze({
    plan,
    projection: Object.freeze({
      type: "catalog-record-pilot-plan-projection", schemaVersion: 1,
      appPlanCanonicalHash: appPlan.planCanonicalHash, appRecordCount: appPlan.records.length,
      pilotPlanCanonicalHash: plan.planCanonicalHash, pilotRecordCount: records.length,
      surfaces: surfaceSummaries.map((surface) => ({ surfaceId: surface.surfaceId, recordDenominator: surface.recordDenominator })),
      cohort: cohort.map((row) => ({ surfaceId: row.surfaceId, recordId: row.recordId, sourceUrl: row.sourceUrl })),
      identityPolicy: { version: identityPolicy.version, anchorFieldPaths: [...identityPolicy.anchorFieldPaths], hash: policyHash },
      transitions,
    }),
  });
}
