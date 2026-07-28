import {
  coverageUnitHash,
  isCatalogCoverageRecordRawEvidenceVerified,
  validateCatalogCoverageRecord,
} from "./catalog-coverage-export.mjs";
import {
  CATALOG_MAINTENANCE_ADAPTER_GROUPS,
  artifactByRef,
  elapsedDays,
  exactKeys,
  isCanonicalIso,
  isHash,
  isNonBlank,
  isPlainObject,
  makeCheck,
  pushExactObjectError,
  schemaCheck,
  sha256Canonical,
  sortedUniqueRecords,
  uniqueStrings,
  validateArtifact,
  validateArtifactArray,
} from "./catalog-maintenance-adapter-contracts.mjs";

const SOURCE_KEYS = [
  "factUnitCount", "factUnitHash", "factUnitIds",
  "sources", "records", "artifacts",
];
const SOURCE_ROW_KEYS = [
  "sourceId", "role", "registryId", "observationId", "primary", "official",
  "artifactRef", "contentHash", "url", "locator", "documentRoles", "coveredPaths",
  "observedAt", "fetchStatus", "httpStatus", "captureFormat", "requestedUrl", "finalUrl", "watcher",
];
const SOURCE_RECORD_KEYS = [
  "coverageUnitId", "recordId", "role", "canonicalUnitId", "semanticIdentityHash",
  "valueHash", "state", "facts", "factValueHash",
  "lifecycle", "lifecycleValueHash", "sourceIds", "assertions",
  "adapterProofRefs", "evidenceBindings", "evidenceDisposition",
  "automaticGuidanceEligible", "debt",
];
const EXPANSION_KEYS = [
  "eventId", "eventType", "reasonCode", "contractCanonicalHash",
  "contractBytesHash", "frontierHash",
  "coverageUnitCount", "coverageUnitHash", "cursorBefore", "cursorAfter",
  "enumeratedCount", "discoveredCount", "debtCount", "outcome", "checkedAt",
  "actor", "reviewer", "seedArtifacts", "debt", "receiptArtifact",
];
const EXPANSION_DEBT_KEYS = ["code", "reason", "owner", "openedAt"];
const APPROVAL_KEYS = [
  "approvalId", "version", "decision", "approvedAt", "approver",
  "approvedValueHash", "artifact",
];
const FIXTURE_KEYS = ["version", "total", "passed", "failed", "artifact"];
const TELEMETRY_KEYS = ["windowStart", "windowEnd", "sampleCount", "acceptedCount", "rejectedCount", "artifact"];
const DERIVED_KEYS = ["fixtures", "telemetry"];
const ASSET_KEYS = ["assetUnitCount", "assetUnitHash", "assetUnitIds", "assets"];
const ASSET_ROW_KEYS = [
  "coverageUnitId", "assetId", "byteHash", "decodedWidth", "decodedHeight",
  "expectedWidth",
  "expectedHeight", "canonicalIdentity", "observedIdentity", "artifact",
];
const DELIVERY_KEYS = [
  "contractCanonicalHash", "contractBytesHash", "censusCanonicalHash",
  "censusBytesHash", "coverageExportBytesHash", "appSnapshotCommit",
  "promotedManifestBytesHash", "releaseId", "verifiedAt", "targets",
];
const DELIVERY_ROW_KEYS = [
  "target", "producerHash", "consumerHash", "producerArtifact", "consumerArtifact",
];
const BILLING_KEYS = ["revenueCatProducts", "appStoreProducts", "runtimeProducts"];
const PRODUCT_KEYS = ["productId", "planId", "termsHash", "artifact"];

function artifactSubjectMatches(artifact, surfaceId) {
  return typeof artifact?.subject === "string" &&
    (artifact.subject === surfaceId || artifact.subject.startsWith(`${surfaceId}/`));
}

function validateSurfaceArtifact(artifact, field, surfaceId, errors) {
  validateArtifact(artifact, field, errors);
  if (isPlainObject(artifact) && !artifactSubjectMatches(artifact, surfaceId)) {
    errors.push(`${field}.subject:SURFACE_MISMATCH`);
  }
}

function coverageChecks(surface, evidence, asOf) {
  const coverageGroup = CATALOG_MAINTENANCE_ADAPTER_GROUPS.COVERAGE_UNIT_PROOF;
  const sourceGroup = CATALOG_MAINTENANCE_ADAPTER_GROUPS.EXTERNAL_SOURCE_LIFECYCLE;
  const snapshot = evidence.sourceSnapshot;
  const errors = [];
  if (!pushExactObjectError(snapshot, SOURCE_KEYS, "sourceSnapshot", errors)) {
    return [schemaCheck(coverageGroup, errors)];
  }
  validateArtifactArray(snapshot.artifacts, "sourceSnapshot.artifacts", errors, 1);
  const artifacts = Array.isArray(snapshot.artifacts) ? snapshot.artifacts : [];
  artifacts.forEach((artifact, index) => {
    if (!artifactSubjectMatches(artifact, surface.id)) errors.push(`sourceSnapshot.artifacts[${index}].subject:SURFACE_MISMATCH`);
  });
  const artifactsByRef = artifactByRef(artifacts);
  const sourceRows = sortedUniqueRecords(snapshot.sources, "sourceId");
  if (!Array.isArray(snapshot.sources)) errors.push("sourceSnapshot.sources:ARRAY_REQUIRED");
  if (sourceRows.duplicateKeys.length > 0) errors.push("sourceSnapshot.sources:DUPLICATE_SOURCE_ID");
  for (const [index, source] of sourceRows.records.entries()) {
    const field = `sourceSnapshot.sources[${index}]`;
    if (!pushExactObjectError(source, SOURCE_ROW_KEYS, field, errors)) continue;
    if (!isNonBlank(source.sourceId, 192) || !isNonBlank(source.registryId, 192) || !isNonBlank(source.observationId, 192)) {
      errors.push(`${field}:IDENTITY_INVALID`);
    }
    if (!["official-primary", "primary", "secondary"].includes(source.role)) errors.push(`${field}.role:INVALID`);
    if (source.primary !== (source.role !== "secondary") || source.official !== (source.role === "official-primary")) {
      errors.push(`${field}:ROLE_MISMATCH`);
    }
    if (!isHash(source.contentHash) || !isNonBlank(source.url, 512) || !source.url.startsWith("https://")) {
      errors.push(`${field}:CONTENT_OR_URL_INVALID`);
    }
    for (const [key, pattern] of [["documentRoles", /^[A-Z][A-Z0-9_]*$/], ["coveredPaths", /^(?:facts|lifecycle)\./]]) {
      const values = source[key];
      if (!Array.isArray(values) || new Set(values).size !== values.length
        || values.some((value, valueIndex) => typeof value !== "string"
          || !pattern.test(value) || value !== [...values].sort()[valueIndex])) {
        errors.push(`${field}.${key}:SORTED_UNIQUE_TYPED_ARRAY_REQUIRED`);
      }
    }
    if (!isCanonicalIso(source.observedAt)
      || !["OK", "ACCESS_RESTRICTED", "FETCH_ERROR"].includes(source.fetchStatus)
      || !Number.isInteger(source.httpStatus) || source.httpStatus < 100 || source.httpStatus > 599
      || !isNonBlank(source.captureFormat, 96)
      || !isNonBlank(source.requestedUrl, 512) || !source.requestedUrl.startsWith("https://")
      || !isNonBlank(source.finalUrl, 512) || !source.finalUrl.startsWith("https://")) {
      errors.push(`${field}:IMMUTABLE_OBSERVATION_BINDING_INVALID`);
    }
    if (!artifactsByRef.has(source.artifactRef)) errors.push(`${field}.artifactRef:UNRESOLVED`);
  }
  const expectedIds = [...(surface.factUnitIds || [])];
  if (snapshot.factUnitCount !== surface.factUnitCount
    || snapshot.factUnitHash !== surface.factUnitHash
    || JSON.stringify(snapshot.factUnitIds) !== JSON.stringify(expectedIds)) {
    errors.push("sourceSnapshot:FACT_COHORT_BINDING_MISMATCH");
  }
  try {
    if (coverageUnitHash(snapshot.factUnitIds) !== snapshot.factUnitHash) {
      errors.push("sourceSnapshot.factUnitHash:CONTENT_MISMATCH");
    }
  } catch {
    errors.push("sourceSnapshot.factUnitIds:INVALID");
  }
  const records = sortedUniqueRecords(snapshot.records, "coverageUnitId");
  if (!Array.isArray(snapshot.records)) errors.push("sourceSnapshot.records:ARRAY_REQUIRED");
  if (records.duplicateKeys.length > 0) errors.push("sourceSnapshot.records:DUPLICATE_COVERAGE_UNIT_ID");
  if (JSON.stringify(records.records.map((record) => record.coverageUnitId)) !== JSON.stringify(expectedIds)) {
    errors.push("sourceSnapshot.records:EXACT_SORTED_COVERAGE_SET_REQUIRED");
  }
  const sourcesById = new Map(sourceRows.records.map((source) => [source.sourceId, source]));
  let freshUnitCount = 0;
  let watchableUnitCount = 0;
  let partialEvidenceUnitCount = 0;
  let evidenceDebtUnitCount = 0;
  let inaccessibleUnitCount = 0;
  let safeServingUnitCount = 0;
  let rawEvidenceVerifiedUnitCount = 0;
  for (const [index, record] of records.records.entries()) {
    const field = `sourceSnapshot.records[${index}]`;
    if (!pushExactObjectError(record, SOURCE_RECORD_KEYS, field, errors)) continue;
    if (record.recordId !== record.coverageUnitId) errors.push(`${field}.recordId:COVERAGE_BINDING_MISMATCH`);
    const recordSources = (record.sourceIds || []).map((sourceId) => {
      const source = sourcesById.get(sourceId);
      if (!source) errors.push(`${field}.sourceIds:UNRESOLVED_${String(sourceId)}`);
      return source ? {
        sourceId: source.sourceId,
        role: source.role,
        registryId: source.registryId,
        url: source.url,
        documentRoles: source.documentRoles,
        coveredPaths: source.coveredPaths,
        watcher: source.watcher,
      } : null;
    }).filter(Boolean);
    const coverageRecord = {
      coverageUnitId: record.coverageUnitId,
      role: record.role,
      canonicalUnitId: record.canonicalUnitId,
      semanticIdentityHash: record.semanticIdentityHash,
      valueHash: record.valueHash,
      state: record.state,
      facts: record.facts,
      factValueHash: record.factValueHash,
      lifecycle: record.lifecycle,
      lifecycleValueHash: record.lifecycleValueHash,
      sources: recordSources,
      assertions: record.assertions,
      adapterProofRefs: record.adapterProofRefs,
      evidenceBindings: record.evidenceBindings,
      evidenceDisposition: record.evidenceDisposition,
      automaticGuidanceEligible: record.automaticGuidanceEligible,
      debt: record.debt,
    };
    for (const issue of validateCatalogCoverageRecord({ surface, record: coverageRecord, asOf })) {
      errors.push(`${field}:${issue}`);
    }
    if (record.state === "watchable") watchableUnitCount += 1;
    if (record.state === "partial-evidence") partialEvidenceUnitCount += 1;
    if (record.state === "evidence-debt") evidenceDebtUnitCount += 1;
    if (record.state === "inaccessible") inaccessibleUnitCount += 1;
    if (record.state === "watchable" || record.automaticGuidanceEligible === false) safeServingUnitCount += 1;
    if (isCatalogCoverageRecordRawEvidenceVerified({ surface, record: coverageRecord, asOf })) {
      rawEvidenceVerifiedUnitCount += 1;
    }
    const fresh = record.state === "watchable" && recordSources.length > 0 && recordSources.every((source) => {
      const row = sourcesById.get(source.sourceId);
      const artifact = artifactsByRef.get(row?.artifactRef);
      const age = elapsedDays(artifact?.observedAt, asOf);
      return age >= 0 && age <= Number(surface.freshness.tightDays || 0);
    });
    if (fresh) freshUnitCount += 1;
  }
  const exactCoverage = records.records.length === expectedIds.length
    && expectedIds.length === surface.factUnitCount;
  const allFactUnitsCurrent = watchableUnitCount === records.records.length
    && records.records.every((record) => record.debt.length === 0);
  const checks = [
    schemaCheck(coverageGroup, errors, artifacts),
    makeCheck({
      id: "exact-coverage-unit-proof",
      group: coverageGroup,
      passed: errors.length === 0 && exactCoverage,
      failureCode: "EXACT_COVERAGE_UNIT_PROOF_MISSING",
      detail: `Typed canonical-fact records: ${records.records.length}/${surface.factUnitCount}; watchable ${watchableUnitCount}, partial ${partialEvidenceUnitCount}, debt ${evidenceDebtUnitCount}, inaccessible ${inaccessibleUnitCount}.`,
      artifacts,
    }),
    makeCheck({
      id: "per-unit-fact-lifecycle-assertion-proof",
      group: coverageGroup,
      passed: errors.length === 0 && exactCoverage && allFactUnitsCurrent,
      failureCode: "PER_UNIT_TYPED_PROOF_INCOMPLETE",
      detail: `Current typed fact proofs: ${watchableUnitCount}/${records.records.length}; independently verified raw bindings: ${rawEvidenceVerifiedUnitCount}/${records.records.length}.`,
      artifacts,
    }),
    makeCheck({
      id: "fail-closed-safe-serving",
      group: coverageGroup,
      passed: errors.length === 0 && exactCoverage && safeServingUnitCount === records.records.length,
      failureCode: "UNSAFE_EVIDENCE_DEBT_SERVING",
      detail: `Fail-closed safe-serving dispositions: ${safeServingUnitCount}/${records.records.length}.`,
      artifacts,
    }),
  ];
  if (surface.classification === "external") {
    checks.push(makeCheck({
      id: "per-unit-source-policy-and-freshness",
      group: sourceGroup,
      passed: errors.length === 0 && exactCoverage && allFactUnitsCurrent
        && freshUnitCount === records.records.length,
      failureCode: "PER_UNIT_SOURCE_POLICY_OR_FRESHNESS_NOT_PROVEN",
      detail: `Fresh exact source dispositions: ${freshUnitCount}/${records.records.length}; unresolved or inaccessible records remain blocked.`,
      artifacts,
    }));
  }
  return checks;
}

function expansionChecks(surface, evidence, asOf) {
  const group = CATALOG_MAINTENANCE_ADAPTER_GROUPS.EXPANSION_FRONTIER;
  const snapshot = evidence.expansionSnapshot;
  const errors = [];
  const artifacts = [];
  if (pushExactObjectError(snapshot, EXPANSION_KEYS, "expansionSnapshot", errors)) {
    validateSurfaceArtifact(snapshot.receiptArtifact, "expansionSnapshot.receiptArtifact", surface.id, errors);
    if (snapshot.receiptArtifact) artifacts.push(snapshot.receiptArtifact);
    validateArtifactArray(snapshot.seedArtifacts, "expansionSnapshot.seedArtifacts", errors, 1);
    for (const artifact of snapshot.seedArtifacts || []) artifacts.push(artifact);
    const expectedHash = sha256Canonical({
      surfaceId: surface.id,
      frontier: surface.expansion?.frontier,
      cadenceDays: surface.expansion?.cadenceDays,
      expansionExecutor: surface.execution?.expansionExecutor,
    });
    if (snapshot.eventType !== "EXPANSION_DUE"
      || snapshot.reasonCode !== "EXPANSION_CADENCE_DUE"
      || !isNonBlank(snapshot.eventId, 192)) errors.push("expansionSnapshot:EVENT_BINDING_INVALID");
    if (snapshot.frontierHash !== expectedHash) errors.push("expansionSnapshot.frontierHash:MISMATCH");
    if (snapshot.coverageUnitCount !== surface.coverageUnitCount
      || snapshot.coverageUnitHash !== surface.coverageUnitHash
      || snapshot.enumeratedCount < surface.coverageUnitCount) {
      errors.push("expansionSnapshot:COVERAGE_DENOMINATOR_MISMATCH");
    }
    if (!isCanonicalIso(snapshot.checkedAt)
      || elapsedDays(snapshot.checkedAt, asOf) < 0
      || elapsedDays(snapshot.checkedAt, asOf) > surface.expansion.cadenceDays) {
      errors.push("expansionSnapshot.checkedAt:STALE_OR_FUTURE");
    }
    if (!isNonBlank(snapshot.actor, 192) || !isNonBlank(snapshot.reviewer, 192) || snapshot.actor === snapshot.reviewer) {
      errors.push("expansionSnapshot:ACTOR_REVIEWER_SEPARATION_REQUIRED");
    }
    if (!Array.isArray(snapshot.debt) || snapshot.debt.length !== snapshot.debtCount) {
      errors.push("expansionSnapshot.debt:COUNT_MISMATCH");
    }
    for (const [index, debt] of (snapshot.debt || []).entries()) {
      const field = `expansionSnapshot.debt[${index}]`;
      if (!pushExactObjectError(debt, EXPANSION_DEBT_KEYS, field, errors)) continue;
      if (!/^[A-Z][A-Z0-9_]*$/.test(debt.code || "") || !isNonBlank(debt.reason, 1024) || !isNonBlank(debt.owner, 192)) {
        errors.push(`${field}:INVALID`);
      }
    }
    if ((snapshot.outcome === "COMPLETE") !== (snapshot.debtCount === 0)) {
      errors.push("expansionSnapshot:OUTCOME_DEBT_MISMATCH");
    }
  }
  return [
    schemaCheck(group, errors, artifacts),
    makeCheck({
      id: "expansion-frontier-complete",
      group,
      passed: errors.length === 0 && snapshot?.outcome === "COMPLETE" && snapshot?.debtCount === 0,
      failureCode: "EXPANSION_FRONTIER_NOT_COMPLETELY_ENUMERATED",
      detail: `Frontier outcome ${String(snapshot?.outcome)}; enumerated ${String(snapshot?.enumeratedCount)}; discovered ${String(snapshot?.discoveredCount)}; debt ${String(snapshot?.debtCount)}.`,
      artifacts,
    }),
  ];
}

function approvalChecks(surface, evidence) {
  const group = CATALOG_MAINTENANCE_ADAPTER_GROUPS.BUSINESS_PARITY_APPROVAL;
  const approval = evidence.approvalSnapshot;
  const errors = [];
  if (pushExactObjectError(approval, APPROVAL_KEYS, "approvalSnapshot", errors)) {
    validateSurfaceArtifact(approval.artifact, "approvalSnapshot.artifact", surface.id, errors);
    if (!isNonBlank(approval.approvalId, 192)) errors.push("approvalSnapshot.approvalId:INVALID");
    if (!isNonBlank(approval.version, 96)) errors.push("approvalSnapshot.version:INVALID");
    if (approval.decision !== "approved") errors.push("approvalSnapshot.decision:APPROVED_REQUIRED");
    if (!isCanonicalIso(approval.approvedAt)) errors.push("approvalSnapshot.approvedAt:CANONICAL_ISO_REQUIRED");
    if (!isNonBlank(approval.approver, 192)) errors.push("approvalSnapshot.approver:INVALID");
    if (!isHash(approval.approvedValueHash)) errors.push("approvalSnapshot.approvedValueHash:INVALID");
    const producerHashes = uniqueStrings((evidence.deliverySnapshot?.targets || []).map((row) => row?.producerHash));
    if (producerHashes.length < 1 || producerHashes.some((hash) => hash !== approval.approvedValueHash)) {
      errors.push("approvalSnapshot.approvedValueHash:DELIVERY_MISMATCH");
    }
  }
  const artifacts = approval?.artifact ? [approval.artifact] : [];
  return [
    schemaCheck(group, errors, artifacts),
    makeCheck({
      id: "durable-business-approval",
      group,
      passed: errors.length === 0,
      failureCode: "DURABLE_APPROVAL_MISSING",
      detail: errors.length === 0
        ? `Approved by ${approval.approver} under ${approval.approvalId}.`
        : "A valid versioned approval artifact is required.",
      artifacts,
    }),
  ];
}

function derivedChecks(surface, evidence, requirements, asOf) {
  const group = CATALOG_MAINTENANCE_ADAPTER_GROUPS.DERIVED_TELEMETRY_FIXTURES;
  const derived = evidence.derivedSnapshot;
  const errors = [];
  const artifacts = [];
  if (pushExactObjectError(derived, DERIVED_KEYS, "derivedSnapshot", errors)) {
    const fixtures = derived.fixtures;
    if (pushExactObjectError(fixtures, FIXTURE_KEYS, "derivedSnapshot.fixtures", errors)) {
      validateSurfaceArtifact(fixtures.artifact, "derivedSnapshot.fixtures.artifact", surface.id, errors);
      if (fixtures.artifact) artifacts.push(fixtures.artifact);
      if (!isNonBlank(fixtures.version, 96)) errors.push("derivedSnapshot.fixtures.version:INVALID");
      for (const key of ["total", "passed", "failed"]) {
        if (!Number.isSafeInteger(fixtures[key]) || fixtures[key] < 0) {
          errors.push(`derivedSnapshot.fixtures.${key}:NONNEGATIVE_INTEGER_REQUIRED`);
        }
      }
    }
    if (requirements.telemetryRequired === true) {
      const telemetry = derived.telemetry;
      if (pushExactObjectError(telemetry, TELEMETRY_KEYS, "derivedSnapshot.telemetry", errors)) {
        validateSurfaceArtifact(telemetry.artifact, "derivedSnapshot.telemetry.artifact", surface.id, errors);
        if (telemetry.artifact) artifacts.push(telemetry.artifact);
        if (!isCanonicalIso(telemetry.windowStart) || !isCanonicalIso(telemetry.windowEnd)) {
          errors.push("derivedSnapshot.telemetry.window:CANONICAL_ISO_REQUIRED");
        }
        for (const key of ["sampleCount", "acceptedCount", "rejectedCount"]) {
          if (!Number.isSafeInteger(telemetry[key]) || telemetry[key] < 0) {
            errors.push(`derivedSnapshot.telemetry.${key}:NONNEGATIVE_INTEGER_REQUIRED`);
          }
        }
      }
    } else if (derived.telemetry !== null) {
      errors.push("derivedSnapshot.telemetry:MUST_BE_NULL_FOR_NON_TELEMETRY_ADAPTER");
    }
  }
  const fixtures = derived?.fixtures || {};
  const telemetry = derived?.telemetry;
  const fixturePassed = fixtures.total > 0 && fixtures.passed === fixtures.total && fixtures.failed === 0;
  const telemetryAgeDays = elapsedDays(telemetry?.windowEnd, asOf);
  const telemetryWindowDays = elapsedDays(telemetry?.windowStart, telemetry?.windowEnd);
  const telemetryPassed = requirements.telemetryRequired !== true || (
    telemetry?.sampleCount >= requirements.telemetryMinimumSamples &&
    telemetry.acceptedCount + telemetry.rejectedCount === telemetry.sampleCount &&
    telemetryWindowDays > 0 &&
    telemetryWindowDays <= requirements.telemetryMaximumWindowDays &&
    telemetryAgeDays >= 0 &&
    telemetryAgeDays <= requirements.telemetryMaximumAgeDays
  );
  return [
    schemaCheck(group, errors, artifacts),
    makeCheck({
      id: "derived-fixture-regression",
      group,
      passed: errors.length === 0 && fixturePassed,
      failureCode: "DERIVED_FIXTURE_EVIDENCE_MISSING",
      detail: `Fixture results: ${fixtures.passed || 0}/${fixtures.total || 0}, failed ${fixtures.failed || 0}.`,
      artifacts,
    }),
    ...(requirements.telemetryRequired === true ? [makeCheck({
      id: "derived-telemetry-validation",
      group,
      passed: errors.length === 0 && telemetryPassed,
      failureCode: "DERIVED_TELEMETRY_EVIDENCE_MISSING",
      detail: `Telemetry sample count: ${telemetry?.sampleCount || 0}.`,
      artifacts,
    })] : []),
  ];
}

function assetChecks(surface, evidence) {
  const group = CATALOG_MAINTENANCE_ADAPTER_GROUPS.ASSETS;
  const snapshot = evidence.assetSnapshot;
  const errors = [];
  const artifacts = [];
  let assets = [];
  if (pushExactObjectError(snapshot, ASSET_KEYS, "assetSnapshot", errors)) {
    const result = sortedUniqueRecords(snapshot.assets, "assetId");
    assets = result.records;
    if (!Array.isArray(snapshot.assets) || snapshot.assets.length === 0) {
      errors.push("assetSnapshot.assets:NON_EMPTY_ARRAY_REQUIRED");
    }
    if (result.duplicateKeys.length > 0) errors.push("assetSnapshot.assets:DUPLICATE_ASSET_ID");
    const expectedCoverageIds = [...(surface.assetUnitIds || [])];
    if (snapshot.assetUnitCount !== surface.assetUnitCount
      || snapshot.assetUnitHash !== surface.assetUnitHash
      || JSON.stringify(snapshot.assetUnitIds) !== JSON.stringify(expectedCoverageIds)) {
      errors.push("assetSnapshot:COVERAGE_BINDING_MISMATCH");
    }
    const actualCoverageIds = assets.map((asset) => asset?.coverageUnitId).sort();
    if (JSON.stringify(actualCoverageIds) !== JSON.stringify(expectedCoverageIds)) {
      errors.push("assetSnapshot.assets:EXACT_COVERAGE_SET_REQUIRED");
    }
    assets.forEach((asset, index) => {
      const field = `assetSnapshot.assets[${index}]`;
      if (!pushExactObjectError(asset, ASSET_ROW_KEYS, field, errors)) return;
      validateSurfaceArtifact(asset.artifact, `${field}.artifact`, surface.id, errors);
      if (asset.artifact) artifacts.push(asset.artifact);
      if (!isNonBlank(asset.coverageUnitId, 192) || !isNonBlank(asset.assetId, 192)) {
        errors.push(`${field}:IDENTITY_INVALID`);
      }
      if (!isHash(asset.byteHash) || asset.byteHash !== asset.artifact?.sha256) {
        errors.push(`${field}.byteHash:ARTIFACT_HASH_MISMATCH`);
      }
      for (const key of ["decodedWidth", "decodedHeight", "expectedWidth", "expectedHeight"]) {
        if (!Number.isSafeInteger(asset[key]) || asset[key] < 1) errors.push(`${field}.${key}:POSITIVE_INTEGER_REQUIRED`);
      }
      if (asset.decodedWidth !== asset.expectedWidth || asset.decodedHeight !== asset.expectedHeight) {
        errors.push(`${field}:DIMENSION_MISMATCH`);
      }
      if (!isNonBlank(asset.canonicalIdentity, 192) || asset.canonicalIdentity !== asset.observedIdentity) {
        errors.push(`${field}:IDENTITY_MISMATCH`);
      }
    });
  }
  return [
    schemaCheck(group, errors, artifacts),
    makeCheck({
      id: "asset-byte-decode-dimension-identity",
      group,
      passed: errors.length === 0 && assets.length === surface.assetUnitCount,
      failureCode: "ASSET_VALIDATION_EVIDENCE_MISSING",
      detail: `Validated exact asset coverage: ${assets.length}/${String(surface.assetUnitCount)}.`,
      artifacts,
    }),
  ];
}

function deliveryChecks(surface, evidence, asOf) {
  const group = CATALOG_MAINTENANCE_ADAPTER_GROUPS.DELIVERY_PARITY;
  const snapshot = evidence.deliverySnapshot;
  const errors = [];
  const artifacts = [];
  let rows = [];
  if (pushExactObjectError(snapshot, DELIVERY_KEYS, "deliverySnapshot", errors)) {
    const releaseBinding = surface.promotedRelease || {};
    for (const key of [
      "contractCanonicalHash", "contractBytesHash", "censusCanonicalHash",
      "censusBytesHash", "coverageExportBytesHash", "appSnapshotCommit",
      "promotedManifestBytesHash", "releaseId",
    ]) {
      if (snapshot[key] !== releaseBinding[key]) errors.push(`deliverySnapshot.${key}:PROMOTED_RELEASE_MISMATCH`);
    }
    const ageDays = elapsedDays(snapshot.verifiedAt, asOf);
    if (!isCanonicalIso(snapshot.verifiedAt) || ageDays < 0 || ageDays > Number(surface.freshness?.tightDays || 1)) {
      errors.push("deliverySnapshot.verifiedAt:STALE_OR_FUTURE");
    }
    const result = sortedUniqueRecords(snapshot.targets, "target");
    rows = result.records;
    if (result.duplicateKeys.length > 0) errors.push("deliverySnapshot.targets:DUPLICATE_TARGET");
    const expected = uniqueStrings(surface.delivery);
    const actual = uniqueStrings(rows.map((row) => row?.target));
    if (expected.length !== actual.length || expected.some((target, index) => target !== actual[index])) {
      errors.push("deliverySnapshot.targets:EXACT_DECLARED_TARGET_SET_REQUIRED");
    }
    rows.forEach((row, index) => {
      const field = `deliverySnapshot.targets[${index}]`;
      if (!pushExactObjectError(row, DELIVERY_ROW_KEYS, field, errors)) return;
      validateSurfaceArtifact(row.producerArtifact, `${field}.producerArtifact`, surface.id, errors);
      validateSurfaceArtifact(row.consumerArtifact, `${field}.consumerArtifact`, surface.id, errors);
      if (row.producerArtifact) artifacts.push(row.producerArtifact);
      if (row.consumerArtifact) artifacts.push(row.consumerArtifact);
      if (row.producerArtifact?.ref === row.consumerArtifact?.ref) errors.push(`${field}:DISTINCT_ARTIFACTS_REQUIRED`);
      if (!isNonBlank(row.target, 96)) errors.push(`${field}.target:INVALID`);
      if (!isHash(row.producerHash) || !isHash(row.consumerHash)) errors.push(`${field}:HASHES_REQUIRED`);
      if (row.producerHash !== row.consumerHash) errors.push(`${field}:PRODUCER_CONSUMER_HASH_MISMATCH`);
    });
  }
  return [
    schemaCheck(group, errors, artifacts),
    makeCheck({
      id: "declared-delivery-parity",
      group,
      passed: errors.length === 0 && rows.length === surface.delivery.length,
      failureCode: "DELIVERY_PARITY_NOT_PROVEN",
      detail: `Delivery snapshots matched: ${rows.length}/${surface.delivery.length}.`,
      artifacts,
    }),
  ];
}

function validateProductRows(rows, field, surfaceId, errors, artifacts) {
  const result = sortedUniqueRecords(rows, "productId");
  if (!Array.isArray(rows) || rows.length === 0) errors.push(`${field}:NON_EMPTY_ARRAY_REQUIRED`);
  if (result.duplicateKeys.length > 0) errors.push(`${field}:DUPLICATE_PRODUCT_ID`);
  result.records.forEach((row, index) => {
    const rowField = `${field}[${index}]`;
    if (!pushExactObjectError(row, PRODUCT_KEYS, rowField, errors)) return;
    validateSurfaceArtifact(row.artifact, `${rowField}.artifact`, surfaceId, errors);
    if (row.artifact) artifacts.push(row.artifact);
    if (!isNonBlank(row.productId, 192)) errors.push(`${rowField}.productId:INVALID`);
    if (!isNonBlank(row.planId, 96)) errors.push(`${rowField}.planId:INVALID`);
    if (!isHash(row.termsHash)) errors.push(`${rowField}.termsHash:INVALID`);
  });
  return result.records;
}

function productMap(rows) {
  return rows.map((row) => `${row.productId}::${row.planId}::${row.termsHash}`).sort();
}

function billingChecks(surface, evidence) {
  const group = CATALOG_MAINTENANCE_ADAPTER_GROUPS.BUSINESS_PARITY_APPROVAL;
  const snapshot = evidence.billingSnapshot;
  const errors = [];
  const artifacts = [];
  let revenueCat = [];
  let appStore = [];
  let runtime = [];
  if (pushExactObjectError(snapshot, BILLING_KEYS, "billingSnapshot", errors)) {
    revenueCat = validateProductRows(snapshot.revenueCatProducts, "billingSnapshot.revenueCatProducts", surface.id, errors, artifacts);
    appStore = validateProductRows(snapshot.appStoreProducts, "billingSnapshot.appStoreProducts", surface.id, errors, artifacts);
    runtime = validateProductRows(snapshot.runtimeProducts, "billingSnapshot.runtimeProducts", surface.id, errors, artifacts);
  }
  const canonical = JSON.stringify(productMap(revenueCat));
  const parity = canonical === JSON.stringify(productMap(appStore)) && canonical === JSON.stringify(productMap(runtime));
  return [
    schemaCheck(group, errors, artifacts),
    makeCheck({
      id: "revenuecat-app-store-runtime-parity",
      group,
      passed: errors.length === 0 && parity && revenueCat.length > 0,
      failureCode: "BILLING_STOREFRONT_RUNTIME_PARITY_MISSING",
      detail: `RevenueCat/App Store/runtime product counts: ${revenueCat.length}/${appStore.length}/${runtime.length}.`,
      artifacts,
    }),
  ];
}

export function expectedEvidenceKeys(definition) {
  const keys = new Set(["deliverySnapshot", "expansionSnapshot", "sourceSnapshot"]);
  for (const group of definition.groups) {
    if (group === CATALOG_MAINTENANCE_ADAPTER_GROUPS.EXTERNAL_SOURCE_LIFECYCLE) keys.add("sourceSnapshot");
    if (group === CATALOG_MAINTENANCE_ADAPTER_GROUPS.BUSINESS_PARITY_APPROVAL) keys.add("approvalSnapshot");
    if (group === CATALOG_MAINTENANCE_ADAPTER_GROUPS.DERIVED_TELEMETRY_FIXTURES) keys.add("derivedSnapshot");
    if (group === CATALOG_MAINTENANCE_ADAPTER_GROUPS.ASSETS) keys.add("assetSnapshot");
  }
  if (definition.requirements.billingParity === true) keys.add("billingSnapshot");
  return [...keys].sort();
}

export function evaluateAdapterEvidence({ surface, evidence, definition, asOf }) {
  const envelope = isPlainObject(evidence) ? evidence : {};
  const envelopeErrors = [];
  const expectedKeys = expectedEvidenceKeys(definition);
  if (!exactKeys(envelope, expectedKeys)) {
    envelopeErrors.push(`evidence:KEYS_MUST_BE_${expectedKeys.join("+")}`);
  }
  if (!isCanonicalIso(asOf)) envelopeErrors.push("asOf:CANONICAL_ISO_REQUIRED");
  const checks = [
    schemaCheck("evidence-envelope", envelopeErrors),
    ...coverageChecks(surface, envelope, asOf),
    ...expansionChecks(surface, envelope, asOf),
  ];
  for (const group of definition.groups) {
    if (group === CATALOG_MAINTENANCE_ADAPTER_GROUPS.EXTERNAL_SOURCE_LIFECYCLE) {
      // Universal exact coverage checks above enforce per-unit external source lifecycle.
    } else if (group === CATALOG_MAINTENANCE_ADAPTER_GROUPS.BUSINESS_PARITY_APPROVAL) {
      checks.push(...approvalChecks(surface, envelope));
    } else if (group === CATALOG_MAINTENANCE_ADAPTER_GROUPS.DERIVED_TELEMETRY_FIXTURES) {
      checks.push(...derivedChecks(surface, envelope, definition.requirements, asOf));
    } else if (group === CATALOG_MAINTENANCE_ADAPTER_GROUPS.ASSETS) {
      checks.push(...assetChecks(surface, envelope));
    } else if (group === CATALOG_MAINTENANCE_ADAPTER_GROUPS.DELIVERY_PARITY) {
      checks.push(...deliveryChecks(surface, envelope, asOf));
    }
  }
  if (definition.requirements.billingParity === true) checks.push(...billingChecks(surface, envelope));
  return checks;
}
