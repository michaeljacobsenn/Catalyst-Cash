import crypto from "node:crypto";
import { isIP } from "node:net";

import {
  ARTIFACT_KEYS,
  canonicalJson,
  exactKeys,
  isCanonicalIso,
  isHash,
  isNonBlank,
  isPlainObject,
  sha256Canonical,
  validateArtifact,
} from "./catalog-maintenance-adapter-contracts.mjs";
import {
  coverageUnitHash,
  validateCatalogCoverageRecord,
} from "./catalog-coverage-export.mjs";

export const CATALOG_MAINTENANCE_LEDGER_SCHEMA_VERSION = 5;
export const CATALOG_MAINTENANCE_ADAPTER_VERSION = "catalog-maintenance-adapters-v7";

const RESOLUTION_KEYS = [
  "schemaVersion", "resolutionId", "resolutionCanonicalHash", "contractVersion",
  "contractCanonicalHash", "contractBytesHash", "censusCanonicalHash", "censusBytesHash",
  "inventoryHash", "inventoryCount",
  "coverageUnitCount", "coverageUnitHash", "censusGraphHash",
  "factUnitCount", "factUnitHash", "assetUnitCount", "assetUnitHash",
  "appSnapshotCommit", "promotedManifestBytesHash", "coverageExportBytesHash",
  "releaseId", "resolvedAt", "trustedClockAt", "surfaceBindings",
  "evidenceBySurface", "currentnessBySurface", "artifacts",
];
const ARTIFACT_RECORD_KEYS = [...ARTIFACT_KEYS, "byteLength"];
const REF_ENVELOPE_KEYS = new Set([
  "sourceSnapshot", "approvalSnapshot", "derivedSnapshot", "expansionSnapshot",
  "assetSnapshot", "deliverySnapshot", "billingSnapshot",
]);
const CURRENTNESS_REF_KEYS = ["publicationArtifact", "verificationArtifact"];
const EXPANSION_RECEIPT_KEYS = [
  "schemaVersion", "type", "surfaceId", "eventId", "eventType", "reasonCode",
  "contractCanonicalHash", "contractBytesHash", "frontierHash",
  "coverageUnitCount", "coverageUnitHash",
  "cursorBefore", "cursorAfter", "enumeratedCount", "discoveredCount",
  "debtCount", "outcome", "checkedAt", "actor", "reviewer",
  "seedArtifacts", "debt",
];
const EXPANSION_DEBT_KEYS = ["code", "reason", "owner", "openedAt"];
const SOURCE_INDEX_KEYS = [
  "schemaVersion", "type", "surfaceId", "factUnitCount", "factUnitHash",
  "sources", "records",
];
const SOURCE_REF_KEYS = [
  "sourceId", "role", "registryId", "observationId",
  "registryArtifact", "observationArtifact",
];
const SOURCE_REGISTRY_KEYS = [
  "schemaVersion", "type", "surfaceId", "registryId", "sourceId", "role", "url",
  "documentRoles", "coveredPaths", "watcher",
];
const SOURCE_OBSERVATION_KEYS = [
  "schemaVersion", "type", "surfaceId", "sourceId", "registryId", "observationId",
  "requestedUrl", "finalUrl", "observedAt", "fetchStatus", "httpStatus",
  "captureFormat", "contentHash", "locator", "contentArtifact",
];
const SOURCE_RECORD_KEYS = [
  "coverageUnitId", "recordId", "role", "canonicalUnitId", "semanticIdentityHash",
  "valueHash", "state", "facts", "factValueHash",
  "lifecycle", "lifecycleValueHash", "sourceIds", "assertions",
  "adapterProofRefs", "evidenceBindings", "evidenceDisposition",
  "automaticGuidanceEligible", "debt",
];
const APPROVAL_KEYS = [
  "schemaVersion", "type", "surfaceId", "approvalId", "version",
  "decision", "approvedAt", "approver", "approvedValueHash",
];
const DERIVED_KEYS = ["schemaVersion", "type", "surfaceId", "fixtures", "telemetry"];
const FIXTURES_KEYS = ["version", "cases"];
const FIXTURE_CASE_KEYS = ["caseId", "inputHash", "expectedHash", "actualHash"];
const TELEMETRY_KEYS = ["windowStart", "windowEnd", "samples"];
const TELEMETRY_SAMPLE_KEYS = ["sampleId", "outcome"];
const ASSET_INDEX_KEYS = [
  "schemaVersion", "type", "surfaceId", "assetUnitCount", "assetUnitHash", "assets",
];
const ASSET_KEYS = [
  "coverageUnitId", "assetId", "byteArtifact", "decodedWidth", "decodedHeight",
  "expectedWidth", "expectedHeight", "canonicalIdentity", "observedIdentity",
];
const DELIVERY_INDEX_KEYS = [
  "schemaVersion", "type", "surfaceId", "contractCanonicalHash", "contractBytesHash",
  "censusCanonicalHash", "censusBytesHash", "coverageExportBytesHash",
  "appSnapshotCommit", "promotedManifestBytesHash", "releaseId",
  "verifiedAt", "targets",
];
const DELIVERY_REF_KEYS = ["target", "producerArtifact", "consumerArtifact"];
const DELIVERY_PAYLOAD_KEYS = [
  "schemaVersion", "type", "surfaceId", "target", "side", "contractCanonicalHash",
  "contractBytesHash", "censusCanonicalHash", "censusBytesHash",
  "coverageExportBytesHash", "appSnapshotCommit", "promotedManifestBytesHash",
  "releaseId", "value",
];
const BILLING_INDEX_KEYS = ["schemaVersion", "type", "surfaceId", "channels"];
const BILLING_REF_KEYS = ["channel", "artifact"];
const BILLING_PAYLOAD_KEYS = ["schemaVersion", "type", "surfaceId", "channel", "products"];
const PRODUCT_KEYS = ["productId", "planId", "terms"];
const PUBLICATION_KEYS = [
  "schemaVersion", "type", "publicationId", "surfaceId", "contractCanonicalHash",
  "contractBytesHash", "censusCanonicalHash", "censusBytesHash", "inventoryHash",
  "coverageExportBytesHash", "appSnapshotCommit",
  "promotedManifestBytesHash", "releaseId", "evidenceHash", "publishedAt",
];
const VERIFICATION_KEYS = [
  "schemaVersion", "type", "surfaceId", "publicationId", "publicationArtifactRef",
  "publicationArtifactSha256", "outcome", "verifiedAt", "verifier",
];
const SOURCE_ROLES = new Set(["official-primary", "primary", "secondary"]);
const PROMOTED_RELEASE_KEYS = [
  "appSnapshotCommit", "coverageExportBytesHash", "promotedManifestBytesHash", "releaseId",
];
const BILLING_CHANNELS = ["app-store", "revenuecat", "runtime-config"];
const RESOLVED_LEDGER_EVIDENCE = new WeakSet();

function push(errors, field, code) {
  errors.push(field + ":" + code);
}

function requireExact(value, keys, field, errors) {
  if (!isPlainObject(value)) {
    push(errors, field, "OBJECT_REQUIRED");
    return false;
  }
  if (!exactKeys(value, keys)) {
    push(errors, field, "KEYS_MUST_BE_" + [...keys].sort().join("+"));
    return false;
  }
  return true;
}

function requirePayloadHeader(payload, keys, field, surfaceId, type, errors) {
  if (!requireExact(payload, keys, field, errors)) return false;
  if (payload.schemaVersion !== 1) push(errors, field + ".schemaVersion", "EXPECTED_1");
  if (payload.type !== type) push(errors, field + ".type", "EXPECTED_" + type);
  if (payload.surfaceId !== surfaceId) push(errors, field + ".surfaceId", "MISMATCH");
  return true;
}

function toBytes(value) {
  if (typeof value === "string") return Buffer.from(value, "utf8");
  if (Buffer.isBuffer(value)) return Buffer.from(value);
  if (value instanceof Uint8Array) return Buffer.from(value);
  throw new TypeError("artifact reader must return string, Buffer, or Uint8Array");
}

function sha256Bytes(bytes) {
  return crypto.createHash("sha256").update(bytes).digest("hex");
}

function parseJson(bytes, field, errors) {
  try {
    return JSON.parse(bytes.toString("utf8"));
  } catch {
    push(errors, field, "JSON_REQUIRED");
    return null;
  }
}

function promotedJsonBinding(document, rawBytes, field, errors) {
  let bytes = null;
  let parsed = null;
  try {
    bytes = toBytes(rawBytes);
    parsed = JSON.parse(bytes.toString("utf8"));
  } catch {
    push(errors, field + "Bytes", "VALID_JSON_BYTES_REQUIRED");
  }
  if (parsed && canonicalJson(parsed) !== canonicalJson(document)) {
    push(errors, field + "Bytes", "DOCUMENT_MISMATCH");
  }
  return {
    bytes,
    canonicalHash: isPlainObject(document) ? sha256Canonical(document) : null,
    bytesHash: bytes ? sha256Bytes(bytes) : null,
  };
}

function validHttpsUrl(value) {
  try {
    const url = new URL(value);
    const hostname = url.hostname.toLowerCase();
    const labelsValid = hostname.split(".").every((label) =>
      /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label));
    const reserved = (
      hostname === "localhost"
      || hostname.endsWith(".localhost")
      || hostname.endsWith(".local")
      || hostname.endsWith(".invalid")
      || hostname.endsWith(".test")
      || hostname.endsWith(".example")
    );
    return (
      url.protocol === "https:"
      && !url.username
      && !url.password
      && !url.hash
      && !url.port
      && hostname.includes(".")
      && isIP(hostname) === 0
      && !reserved
      && labelsValid
    );
  } catch {
    return false;
  }
}

function deepFreeze(value) {
  if (!value || typeof value !== "object" || Object.isFrozen(value)) return value;
  for (const child of Object.values(value)) deepFreeze(child);
  return Object.freeze(value);
}

function withoutResolutionHash(resolution) {
  const copy = { ...resolution };
  delete copy.resolutionCanonicalHash;
  return copy;
}

function inventoryCount(census) {
  return (Array.isArray(census?.surfaces) ? census.surfaces : [])
    .reduce((total, surface) => total + Number(surface?.inventoryMetric?.entityCount || 0), 0);
}

function surfaceBindings(contract, census) {
  const censusById = new Map((census?.surfaces || []).map((surface) => [surface.id, surface]));
  return [...contract.surfaces]
    .sort((left, right) => left.id.localeCompare(right.id))
    .map((surface) => {
      const censusSurface = censusById.get(surface.id);
      return ({
      surfaceId: surface.id,
      adapter: surface.maintenanceAdapter,
      adapterVersion: CATALOG_MAINTENANCE_ADAPTER_VERSION,
      upkeepExecutor: surface.execution?.upkeepExecutor,
      expansionExecutor: surface.execution?.expansionExecutor,
      aiResearchPolicy: surface.execution?.aiResearchPolicy,
      closurePolicy: surface.execution?.closurePolicy,
      activationPolicy: surface.execution?.activationPolicy,
      coverageUnitCount: censusSurface?.coverageUnitCount,
      coverageUnitHash: censusSurface?.coverageUnitHash,
      coverageUnitIds: censusSurface?.coverageUnitIds,
      factUnitCount: censusSurface?.factUnitCount,
      factUnitHash: censusSurface?.factUnitHash,
      factUnitIds: censusSurface?.factUnitIds,
      assetUnitCount: censusSurface?.assetUnitCount,
      assetUnitHash: censusSurface?.assetUnitHash,
      assetUnitIds: censusSurface?.assetUnitIds,
    });
    });
}

function createReader(readArtifact, errors, trustedNow) {
  const seenRefs = new Set();
  const artifacts = [];
  async function read(descriptor, expectedKind, field, json = true, expectedSubject = null) {
    const local = [];
    validateArtifact(descriptor, field, local);
    errors.push(...local);
    if (isCanonicalIso(descriptor?.observedAt)
      && Date.parse(descriptor.observedAt) > Date.parse(trustedNow) + 5 * 60_000) {
      push(errors, field + ".observedAt", "FUTURE_BEYOND_TRUSTED_CLOCK");
    }
    if (!isPlainObject(descriptor) || !exactKeys(descriptor, ARTIFACT_KEYS)) return null;
    if (descriptor.kind !== expectedKind) push(errors, field + ".kind", "EXPECTED_" + expectedKind);
    if (expectedSubject && descriptor.subject !== expectedSubject) push(errors, field + ".subject", "MISMATCH");
    if (seenRefs.has(descriptor.ref)) {
      push(errors, field + ".ref", "REUSED_ARTIFACT");
      return null;
    }
    seenRefs.add(descriptor.ref);
    let bytes;
    try {
      bytes = toBytes(await readArtifact(deepFreeze({ ...descriptor })));
    } catch (error) {
      push(errors, field, "READ_FAILED_" + String(error?.message || error));
      return null;
    }
    if (bytes.length < 1) push(errors, field, "EMPTY_ARTIFACT");
    if (sha256Bytes(bytes) !== descriptor.sha256) push(errors, field + ".sha256", "BYTE_HASH_MISMATCH");
    artifacts.push({ ...descriptor, byteLength: bytes.length });
    return json ? parseJson(bytes, field, errors) : bytes;
  }
  return { read, artifacts };
}

function uniqueValue(value, seen, field, errors) {
  if (!isNonBlank(value, 192)) {
    push(errors, field, "INVALID");
    return;
  }
  if (seen.has(value)) push(errors, field, "DUPLICATE");
  seen.add(value);
}

function dottedValue(value, dottedPath) {
  let current = value;
  for (const segment of String(dottedPath).split(".")) {
    if (!isPlainObject(current) || !Object.hasOwn(current, segment)) return undefined;
    current = current[segment];
  }
  return current;
}

function artifactProofRef(descriptor, prefix = "artifact") {
  if (!descriptor?.ref || !descriptor?.sha256) return "";
  return prefix + ":" + descriptor.ref.replace(/^ledger:\/\//, "") + "#" + descriptor.sha256;
}

function transformSourceAtom(raw, transformId) {
  if (transformId === "exact-text") return raw;
  if (transformId === "normalized-text") return raw.replace(/\s+/g, " ").trim();
  if (transformId === "number") {
    const value = Number(raw.replace(/[,$%\s]/g, ""));
    return Number.isFinite(value) ? value : undefined;
  }
  if (transformId === "boolean") {
    if (raw === "true") return true;
    if (raw === "false") return false;
    return undefined;
  }
  if (transformId === "canonical-json") {
    try {
      return JSON.parse(raw);
    } catch {
      return undefined;
    }
  }
  return undefined;
}

function locatorBoundAtom(content, assertion) {
  const locator = assertion?.locator;
  const argument = assertion?.extractor?.argument;
  const occurrence = assertion?.extractor?.occurrence;
  if (!isNonBlank(locator, 2048) || !isNonBlank(argument, 4096) || !Number.isSafeInteger(occurrence) || occurrence < 0) {
    return { ok: false, code: "EXTRACTOR_INVALID" };
  }
  let atomIndex = -1;
  let cursor = 0;
  for (let index = 0; index <= occurrence; index += 1) {
    atomIndex = content.indexOf(argument, cursor);
    if (atomIndex < 0) return { ok: false, code: "EXTRACTED_ATOM_NOT_FOUND" };
    cursor = atomIndex + Math.max(argument.length, 1);
  }
  const locatorIndex = content.indexOf(locator);
  if (locatorIndex < 0) return { ok: false, code: "LOCATOR_NOT_FOUND" };
  const atomEnd = atomIndex + argument.length;
  const locatorEnd = locatorIndex + locator.length;
  if (Math.max(atomIndex, locatorIndex) - Math.min(atomEnd, locatorEnd) > 4096) {
    return { ok: false, code: "LOCATOR_ATOM_WINDOW_EXCEEDED" };
  }
  const value = transformSourceAtom(argument, assertion.transformId);
  if (value === undefined) return { ok: false, code: "TRANSFORM_FAILED" };
  return { ok: true, value };
}

async function resolveSource(surface, descriptor, reader, errors, asOf) {
  const index = await reader.read(descriptor, "source-index", surface.id + ".sourceSnapshot");
  if (!requirePayloadHeader(index, SOURCE_INDEX_KEYS, surface.id + ".sourceSnapshot", surface.id, "source-index", errors)) return null;
  const sourceBearingStates = new Set(["watchable", "partial-evidence", "inaccessible"]);
  const sourceBearingRecordCount = Array.isArray(index.records)
    ? index.records.filter((record) => sourceBearingStates.has(record?.state)).length
    : 0;
  if (!Array.isArray(index.sources)) push(errors, surface.id + ".sourceSnapshot.sources", "ARRAY_REQUIRED");
  else if (sourceBearingRecordCount > 0 && index.sources.length < 1) {
    push(errors, surface.id + ".sourceSnapshot.sources", "SOURCE_BOUND_RECORDS_REQUIRE_SOURCES");
  }
  if (!Array.isArray(index.records)
    || (surface.factUnitCount > 0 && index.records.length < 1)) {
    push(errors, surface.id + ".sourceSnapshot.records", "EXACT_FACT_ARRAY_REQUIRED");
  }
  const expectedCoverageIds = [...(surface.factUnitIds || [])].sort();
  if (index.factUnitCount !== expectedCoverageIds.length
    || index.factUnitHash !== surface.factUnitHash) {
    push(errors, surface.id + ".sourceSnapshot", "DECLARED_FACT_COHORT_MISMATCH");
  }
  try {
    if (coverageUnitHash(expectedCoverageIds) !== surface.factUnitHash) {
      push(errors, surface.id + ".factUnitHash", "CENSUS_CONTENT_MISMATCH");
    }
  } catch {
    push(errors, surface.id + ".coverageUnitIds", "INVALID_CENSUS_SET");
  }

  const ids = new Set();
  const registryIds = new Set();
  const observationIds = new Set();
  const sources = [];
  const sourceEvidence = new Map();
  const artifacts = [descriptor];
  for (const [position, row] of (index.sources || []).entries()) {
    const field = surface.id + ".sourceSnapshot.sources[" + position + "]";
    if (!requireExact(row, SOURCE_REF_KEYS, field, errors)) continue;
    uniqueValue(row.sourceId, ids, field + ".sourceId", errors);
    uniqueValue(row.registryId, registryIds, field + ".registryId", errors);
    uniqueValue(row.observationId, observationIds, field + ".observationId", errors);
    if (!SOURCE_ROLES.has(row.role)) push(errors, field + ".role", "INVALID");
    if (row.registryArtifact?.ref !== "ledger://catalog/source-registry/" + row.registryId) {
      push(errors, field + ".registryArtifact.ref", "DURABLE_REGISTRY_REF_REQUIRED");
    }
    if (row.observationArtifact?.ref !== "ledger://catalog/source-observations/" + row.observationId) {
      push(errors, field + ".observationArtifact.ref", "DURABLE_OBSERVATION_REF_REQUIRED");
    }
    const registryRecord = await reader.read(
      row.registryArtifact,
      "source-registry-record",
      field + ".registryArtifact",
      true,
      surface.id + "/source-registry/" + row.registryId,
    );
    artifacts.push(row.registryArtifact);
    requirePayloadHeader(
      registryRecord,
      SOURCE_REGISTRY_KEYS,
      field + ".registry",
      surface.id,
      "source-registry-record",
      errors,
    );
    for (const key of ["sourceId", "registryId", "role"]) {
      if (registryRecord?.[key] !== row[key]) push(errors, field + ".registry." + key, "MISMATCH");
    }
    if (!validHttpsUrl(registryRecord?.url)) push(errors, field + ".registry.url", "SAFE_HTTPS_REQUIRED");
    for (const [key, pattern] of [["documentRoles", /^[A-Z][A-Z0-9_]*$/], ["coveredPaths", /^(?:facts|lifecycle)\./]]) {
      const values = registryRecord?.[key];
      if (!Array.isArray(values) || new Set(values).size !== values.length
        || values.some((value, valueIndex) => typeof value !== "string"
          || !pattern.test(value) || value !== [...values].sort()[valueIndex])) {
        push(errors, field + ".registry." + key, "SORTED_UNIQUE_TYPED_ARRAY_REQUIRED");
      }
    }
    const observation = await reader.read(
      row.observationArtifact,
      "source-observation",
      field + ".observationArtifact",
      true,
      surface.id + "/source-observation/" + row.observationId,
    );
    artifacts.push(row.observationArtifact);
    if (!requirePayloadHeader(observation, SOURCE_OBSERVATION_KEYS, field + ".observation", surface.id, "source-observation", errors)) continue;
    for (const key of ["sourceId", "registryId", "observationId"]) {
      if (observation[key] !== row[key]) push(errors, field + ".observation." + key, "MISMATCH");
    }
    if (!validHttpsUrl(observation.requestedUrl) || !validHttpsUrl(observation.finalUrl)) {
      push(errors, field + ".observation", "SAFE_REQUESTED_AND_FINAL_HTTPS_REQUIRED");
    }
    if (observation.requestedUrl !== registryRecord?.url) {
      push(errors, field + ".observation.requestedUrl", "REGISTRY_MISMATCH");
    }
    if (!isCanonicalIso(observation.observedAt)
      || observation.observedAt !== row.observationArtifact?.observedAt
      || Date.parse(observation.observedAt) > Date.parse(asOf)) {
      push(errors, field + ".observation.observedAt", "IMMUTABLE_ARTIFACT_TIME_BINDING_REQUIRED");
    }
    if (!["OK", "ACCESS_RESTRICTED", "FETCH_ERROR"].includes(observation.fetchStatus)) {
      push(errors, field + ".observation.fetchStatus", "INVALID");
    }
    if (!Number.isInteger(observation.httpStatus)
      || observation.httpStatus < 100 || observation.httpStatus > 599) {
      push(errors, field + ".observation.httpStatus", "VALID_HTTP_STATUS_REQUIRED");
    }
    if (!isNonBlank(observation.captureFormat, 96)) {
      push(errors, field + ".observation.captureFormat", "INVALID");
    }
    if (!isHash(observation.contentHash)
      || observation.contentHash !== observation.contentArtifact?.sha256) {
      push(errors, field + ".observation.contentHash", "CONTENT_ARTIFACT_BINDING_REQUIRED");
    }
    if (!isNonBlank(observation.locator, 512)) push(errors, field + ".observation.locator", "INVALID");
    if (observation.contentArtifact?.ref !== "ledger://catalog/source-content/" + row.observationId) {
      push(errors, field + ".contentArtifact.ref", "DURABLE_CONTENT_REF_REQUIRED");
    }
    const content = await reader.read(
      observation.contentArtifact,
      "source-content",
      field + ".contentArtifact",
      false,
      surface.id + "/source-content/" + row.observationId,
    );
    artifacts.push(observation.contentArtifact);
    if (observation.fetchStatus === "OK"
      && content && !content.toString("utf8").includes(observation.locator)) {
      push(errors, field + ".observation.locator", "NOT_FOUND_IN_CONTENT");
    }
    sourceEvidence.set(row.sourceId, {
      content: content?.toString("utf8") || "",
      registryUrl: registryRecord?.url,
      watcher: registryRecord?.watcher,
      artifactRefs: new Set([
        artifactProofRef(row.registryArtifact),
        artifactProofRef(row.observationArtifact),
        artifactProofRef(observation.contentArtifact),
      ]),
    });
    sources.push({
      sourceId: row.sourceId,
      role: row.role,
      registryId: row.registryId,
      observationId: row.observationId,
      primary: row.role !== "secondary",
      official: row.role === "official-primary",
      artifactRef: row.observationArtifact.ref,
      contentHash: observation.contentHash,
      url: observation.requestedUrl,
      locator: observation.locator,
      documentRoles: [...(registryRecord.documentRoles || [])],
      coveredPaths: [...(registryRecord.coveredPaths || [])],
      observedAt: observation.observedAt,
      fetchStatus: observation.fetchStatus,
      httpStatus: observation.httpStatus,
      captureFormat: observation.captureFormat,
      requestedUrl: observation.requestedUrl,
      finalUrl: observation.finalUrl,
      watcher: registryRecord.watcher,
    });
  }

  const records = [];
  const recordIds = new Set();
  const coverageIds = new Set();
  for (const [position, row] of (index.records || []).entries()) {
    const field = surface.id + ".sourceSnapshot.records[" + position + "]";
    if (!requireExact(row, SOURCE_RECORD_KEYS, field, errors)) continue;
    uniqueValue(row.recordId, recordIds, field + ".recordId", errors);
    uniqueValue(row.coverageUnitId, coverageIds, field + ".coverageUnitId", errors);
    if (row.recordId !== row.coverageUnitId) push(errors, field + ".recordId", "MUST_EQUAL_COVERAGE_UNIT_ID");
    const rowRequiresSource = sourceBearingStates.has(row.state);
    if (!Array.isArray(row.sourceIds)
      || (rowRequiresSource && row.sourceIds.length < 1)
      || new Set(row.sourceIds).size !== row.sourceIds.length
      || [...row.sourceIds].sort().some((value, index) => value !== row.sourceIds[index])) {
      push(errors, field + ".sourceIds", rowRequiresSource
        ? "SORTED_UNIQUE_NONEMPTY_REQUIRED"
        : "SORTED_UNIQUE_ARRAY_REQUIRED");
    }
    const resolvedSources = (row.sourceIds || []).map((sourceId) => {
      const source = sources.find((candidate) => candidate.sourceId === sourceId);
      if (!source) {
        push(errors, field + ".sourceIds", "UNRESOLVED_" + String(sourceId));
        return null;
      }
      return {
        sourceId: source.sourceId,
        role: source.role,
        registryId: source.registryId,
        url: source.url,
        documentRoles: source.documentRoles,
        coveredPaths: source.coveredPaths,
        watcher: sourceEvidence.get(source.sourceId)?.watcher || null,
      };
    }).filter(Boolean);
    const coverageRecord = {
      coverageUnitId: row.coverageUnitId,
      role: row.role,
      canonicalUnitId: row.canonicalUnitId,
      semanticIdentityHash: row.semanticIdentityHash,
      valueHash: row.valueHash,
      state: row.state,
      facts: row.facts,
      factValueHash: row.factValueHash,
      lifecycle: row.lifecycle,
      lifecycleValueHash: row.lifecycleValueHash,
      sources: resolvedSources,
      assertions: row.assertions,
      adapterProofRefs: row.adapterProofRefs,
      evidenceBindings: row.evidenceBindings,
      evidenceDisposition: row.evidenceDisposition,
      automaticGuidanceEligible: row.automaticGuidanceEligible,
      debt: row.debt,
    };
    for (const issue of validateCatalogCoverageRecord({
      surface,
      record: coverageRecord,
      asOf,
    })) push(errors, field, "COVERAGE_RECORD_" + issue);
    if (row.state === "watchable" && row.facts?.identity?.recordId !== row.coverageUnitId) {
      push(errors, field + ".facts.identity.recordId", "COVERAGE_UNIT_BINDING_REQUIRED");
    }
    const knownProofRefs = new Set(resolvedSources.flatMap((source) =>
      [...(sourceEvidence.get(source.sourceId)?.artifactRefs || [])]));
    const relationIds = new Set((surface.factSchema?.relations || []).map((relation) => relation.id));
    for (const [assertionIndex, assertion] of (row.assertions || []).entries()) {
      const assertionField = field + ".assertions[" + assertionIndex + "]";
      const evidence = assertion?.sourceId ? sourceEvidence.get(assertion.sourceId) : null;
      if (assertion?.provenance === "source-content") {
        const extracted = evidence ? locatorBoundAtom(evidence.content, assertion) : { ok: false, code: "SOURCE_UNRESOLVED" };
        const assertedValue = assertion.path?.startsWith("facts.")
          ? dottedValue(row.facts, assertion.path.slice(6))
          : assertion.path?.startsWith("lifecycle.")
            ? dottedValue(row.lifecycle, assertion.path.slice(10))
            : undefined;
        if (!extracted.ok) {
          push(errors, assertionField + ".extractor", extracted.code);
        } else if (sha256Canonical(extracted.value) !== assertion.valueHash
          || assertion.valueHash !== sha256Canonical(assertedValue)) {
          push(errors, assertionField + ".valueHash", "SOURCE_ATOM_VALUE_MISMATCH");
        }
      }
      if (assertion?.provenance === "registry-url"
        && (!evidence || assertion.valueHash !== sha256Canonical(evidence.registryUrl))) {
        push(errors, assertionField + ".valueHash", "REGISTRY_URL_MISMATCH");
      }
      if (assertion?.provenance === "evidence-metadata" && !knownProofRefs.has(assertion.proofRef)) {
        push(errors, assertionField + ".proofRef", "UNRESOLVED_EVIDENCE_ARTIFACT");
      }
      if (assertion?.provenance === "deterministic-derived") {
        const validDerivation = assertion.derivationId === "coverage-unit-id"
          || relationIds.has(assertion.derivationId);
        if (!validDerivation) push(errors, assertionField + ".derivationId", "UNDECLARED");
      }
    }
    records.push({ ...row });
  }
  const actualCoverageIds = records.map((row) => row.coverageUnitId);
  if (JSON.stringify(actualCoverageIds) !== JSON.stringify(expectedCoverageIds)) {
    push(errors, surface.id + ".sourceSnapshot.records", "EXACT_SORTED_COVERAGE_SET_REQUIRED");
  }
  try {
    const actualHash = coverageUnitHash(actualCoverageIds);
    if (actualHash !== index.factUnitHash || actualHash !== surface.factUnitHash) {
      push(errors, surface.id + ".sourceSnapshot.factUnitHash", "CONTENT_MISMATCH");
    }
  } catch {
    push(errors, surface.id + ".sourceSnapshot.records", "INVALID_COVERAGE_IDS");
  }
  if (index.factUnitCount !== records.length || records.length !== expectedCoverageIds.length) {
    push(errors, surface.id + ".sourceSnapshot.factUnitCount", "EXACT_COUNT_REQUIRED");
  }
  return {
    factUnitCount: expectedCoverageIds.length,
    factUnitHash: surface.factUnitHash,
    factUnitIds: expectedCoverageIds,
    sources,
    records,
    artifacts,
  };
}

async function resolveApproval(surface, descriptor, reader, errors) {
  const payload = await reader.read(descriptor, "business-approval", surface.id + ".approvalSnapshot");
  requirePayloadHeader(payload, APPROVAL_KEYS, surface.id + ".approvalSnapshot", surface.id, "business-approval", errors);
  return payload ? {
    approvalId: payload.approvalId,
    version: payload.version,
    decision: payload.decision,
    approvedAt: payload.approvedAt,
    approver: payload.approver,
    approvedValueHash: payload.approvedValueHash,
    artifact: descriptor,
  } : null;
}

async function resolveDerived(surface, descriptor, reader, errors) {
  const payload = await reader.read(descriptor, "derived-validation", surface.id + ".derivedSnapshot");
  if (!requirePayloadHeader(payload, DERIVED_KEYS, surface.id + ".derivedSnapshot", surface.id, "derived-validation", errors)) return null;
  requireExact(payload.fixtures, FIXTURES_KEYS, surface.id + ".derivedSnapshot.fixtures", errors);
  const cases = Array.isArray(payload.fixtures?.cases) ? payload.fixtures.cases : [];
  if (cases.length < 1) push(errors, surface.id + ".derivedSnapshot.fixtures.cases", "NON_EMPTY_ARRAY_REQUIRED");
  const caseIds = new Set();
  let passed = 0;
  for (const [position, row] of cases.entries()) {
    const field = surface.id + ".derivedSnapshot.fixtures.cases[" + position + "]";
    if (!requireExact(row, FIXTURE_CASE_KEYS, field, errors)) continue;
    uniqueValue(row.caseId, caseIds, field + ".caseId", errors);
    for (const key of ["inputHash", "expectedHash", "actualHash"]) if (!isHash(row[key])) push(errors, field + "." + key, "INVALID");
    if (row.expectedHash === row.actualHash) passed += 1;
  }
  let telemetry = null;
  if (payload.telemetry !== null) {
    requireExact(payload.telemetry, TELEMETRY_KEYS, surface.id + ".derivedSnapshot.telemetry", errors);
    const samples = Array.isArray(payload.telemetry?.samples) ? payload.telemetry.samples : [];
    const sampleIds = new Set();
    let accepted = 0;
    for (const [position, row] of samples.entries()) {
      const field = surface.id + ".derivedSnapshot.telemetry.samples[" + position + "]";
      if (!requireExact(row, TELEMETRY_SAMPLE_KEYS, field, errors)) continue;
      uniqueValue(row.sampleId, sampleIds, field + ".sampleId", errors);
      if (!["accepted", "rejected"].includes(row.outcome)) push(errors, field + ".outcome", "INVALID");
      if (row.outcome === "accepted") accepted += 1;
    }
    telemetry = {
      windowStart: payload.telemetry.windowStart,
      windowEnd: payload.telemetry.windowEnd,
      sampleCount: samples.length,
      acceptedCount: accepted,
      rejectedCount: samples.length - accepted,
      artifact: descriptor,
    };
  }
  return {
    fixtures: {
      version: payload.fixtures?.version,
      total: cases.length,
      passed,
      failed: cases.length - passed,
      artifact: descriptor,
    },
    telemetry,
  };
}

async function resolveAssets(surface, descriptor, reader, errors) {
  const payload = await reader.read(descriptor, "asset-index", surface.id + ".assetSnapshot");
  if (!requirePayloadHeader(payload, ASSET_INDEX_KEYS, surface.id + ".assetSnapshot", surface.id, "asset-index", errors)) return null;
  if (!Array.isArray(payload.assets) || payload.assets.length < 1) push(errors, surface.id + ".assetSnapshot.assets", "NON_EMPTY_ARRAY_REQUIRED");
  const expectedCoverageIds = [...(surface.assetUnitIds || [])].sort();
  if (payload.assetUnitCount !== expectedCoverageIds.length || payload.assetUnitHash !== surface.assetUnitHash) {
    push(errors, surface.id + ".assetSnapshot", "COVERAGE_BINDING_MISMATCH");
  }
  const ids = new Set();
  const coverageIds = new Set();
  const assets = [];
  for (const [position, row] of (payload.assets || []).entries()) {
    const field = surface.id + ".assetSnapshot.assets[" + position + "]";
    if (!requireExact(row, ASSET_KEYS, field, errors)) continue;
    uniqueValue(row.coverageUnitId, coverageIds, field + ".coverageUnitId", errors);
    uniqueValue(row.assetId, ids, field + ".assetId", errors);
    await reader.read(row.byteArtifact, "asset-bytes", field + ".byteArtifact", false);
    assets.push({
      coverageUnitId: row.coverageUnitId,
      assetId: row.assetId,
      byteHash: row.byteArtifact?.sha256,
      decodedWidth: row.decodedWidth,
      decodedHeight: row.decodedHeight,
      expectedWidth: row.expectedWidth,
      expectedHeight: row.expectedHeight,
      canonicalIdentity: row.canonicalIdentity,
      observedIdentity: row.observedIdentity,
      artifact: row.byteArtifact,
    });
  }
  const actualCoverageIds = assets.map((row) => row.coverageUnitId).sort();
  if (canonicalJson(actualCoverageIds) !== canonicalJson(expectedCoverageIds)) {
    push(errors, surface.id + ".assetSnapshot.assets", "EXACT_COVERAGE_SET_REQUIRED");
  }
  return {
    assetUnitCount: expectedCoverageIds.length,
    assetUnitHash: surface.assetUnitHash,
    assetUnitIds: expectedCoverageIds,
    assets,
  };
}

async function resolveDelivery(surface, descriptor, reader, errors, context) {
  const payload = await reader.read(descriptor, "delivery-index", surface.id + ".deliverySnapshot");
  if (!requirePayloadHeader(payload, DELIVERY_INDEX_KEYS, surface.id + ".deliverySnapshot", surface.id, "delivery-index", errors)) return null;
  const releaseBinding = {
    contractCanonicalHash: context.contractCanonicalHash,
    contractBytesHash: context.contractBytesHash,
    censusCanonicalHash: context.censusCanonicalHash,
    censusBytesHash: context.censusBytesHash,
    coverageExportBytesHash: context.promotedRelease.coverageExportBytesHash,
    appSnapshotCommit: context.promotedRelease.appSnapshotCommit,
    promotedManifestBytesHash: context.promotedRelease.promotedManifestBytesHash,
    releaseId: context.promotedRelease.releaseId,
  };
  for (const [key, expected] of Object.entries(releaseBinding)) {
    if (payload?.[key] !== expected) push(errors, surface.id + ".deliverySnapshot." + key, "PROMOTED_RELEASE_MISMATCH");
  }
  if (!isCanonicalIso(payload?.verifiedAt)
    || Date.parse(payload.verifiedAt) > Date.parse(context.resolvedAt)
    || Date.parse(payload.verifiedAt) > Date.parse(context.trustedNow) + 5 * 60_000) {
    push(errors, surface.id + ".deliverySnapshot.verifiedAt", "FUTURE_OR_INVALID");
  }
  const ageDays = (Date.parse(context.resolvedAt) - Date.parse(payload?.verifiedAt)) / 86_400_000;
  if (!Number.isFinite(ageDays) || ageDays < 0 || ageDays > Number(surface.freshness?.tightDays || 1)) {
    push(errors, surface.id + ".deliverySnapshot.verifiedAt", "STALE_FOR_SURFACE_SLA");
  }
  if (!Array.isArray(payload.targets) || payload.targets.length < 1) push(errors, surface.id + ".deliverySnapshot.targets", "NON_EMPTY_ARRAY_REQUIRED");
  const targets = [];
  const ids = new Set();
  for (const [position, row] of (payload.targets || []).entries()) {
    const field = surface.id + ".deliverySnapshot.targets[" + position + "]";
    if (!requireExact(row, DELIVERY_REF_KEYS, field, errors)) continue;
    uniqueValue(row.target, ids, field + ".target", errors);
    const producer = await reader.read(row.producerArtifact, "delivery-producer", field + ".producerArtifact");
    const consumer = await reader.read(row.consumerArtifact, "delivery-consumer", field + ".consumerArtifact");
    requirePayloadHeader(producer, DELIVERY_PAYLOAD_KEYS, field + ".producer", surface.id, "delivery-snapshot", errors);
    requirePayloadHeader(consumer, DELIVERY_PAYLOAD_KEYS, field + ".consumer", surface.id, "delivery-snapshot", errors);
    for (const [side, snapshot] of [["producer", producer], ["consumer", consumer]]) {
      if (snapshot?.target !== row.target) push(errors, field + "." + side + ".target", "MISMATCH");
      if (snapshot?.side !== side) push(errors, field + "." + side + ".side", "MISMATCH");
      for (const [key, expected] of Object.entries(releaseBinding)) {
        if (snapshot?.[key] !== expected) push(errors, field + "." + side + "." + key, "PROMOTED_RELEASE_MISMATCH");
      }
    }
    targets.push({
      target: row.target,
      producerHash: sha256Canonical(producer?.value),
      consumerHash: sha256Canonical(consumer?.value),
      producerArtifact: row.producerArtifact,
      consumerArtifact: row.consumerArtifact,
    });
  }
  return {
    ...releaseBinding,
    verifiedAt: payload?.verifiedAt,
    targets,
  };
}

async function resolveBilling(surface, descriptor, reader, errors) {
  const payload = await reader.read(descriptor, "billing-index", surface.id + ".billingSnapshot");
  if (!requirePayloadHeader(payload, BILLING_INDEX_KEYS, surface.id + ".billingSnapshot", surface.id, "billing-index", errors)) return null;
  const channels = new Map();
  for (const [position, row] of (payload.channels || []).entries()) {
    const field = surface.id + ".billingSnapshot.channels[" + position + "]";
    if (!requireExact(row, BILLING_REF_KEYS, field, errors)) continue;
    if (channels.has(row.channel)) push(errors, field + ".channel", "DUPLICATE");
    const snapshot = await reader.read(row.artifact, "billing-catalog", field + ".artifact");
    requirePayloadHeader(snapshot, BILLING_PAYLOAD_KEYS, field + ".snapshot", surface.id, "billing-catalog", errors);
    if (snapshot?.channel !== row.channel) push(errors, field + ".snapshot.channel", "MISMATCH");
    const products = [];
    const productIds = new Set();
    for (const [productIndex, product] of (snapshot?.products || []).entries()) {
      const productField = field + ".snapshot.products[" + productIndex + "]";
      if (!requireExact(product, PRODUCT_KEYS, productField, errors)) continue;
      uniqueValue(product.productId, productIds, productField + ".productId", errors);
      if (!isNonBlank(product.planId, 96)) push(errors, productField + ".planId", "INVALID");
      if (!isPlainObject(product.terms) || Object.keys(product.terms).length < 1) push(errors, productField + ".terms", "NON_EMPTY_OBJECT_REQUIRED");
      products.push({
        productId: product.productId,
        planId: product.planId,
        termsHash: sha256Canonical(product.terms),
        artifact: row.artifact,
      });
    }
    channels.set(row.channel, products);
  }
  if (JSON.stringify([...channels.keys()].sort()) !== JSON.stringify(BILLING_CHANNELS)) {
    push(errors, surface.id + ".billingSnapshot.channels", "EXACT_CHANNEL_SET_REQUIRED");
  }
  return {
    revenueCatProducts: channels.get("revenuecat") || [],
    appStoreProducts: channels.get("app-store") || [],
    runtimeProducts: channels.get("runtime-config") || [],
  };
}

function expansionFrontierHash(surface) {
  return sha256Canonical({
    surfaceId: surface.id,
    frontier: surface.expansion?.frontier,
    cadenceDays: surface.expansion?.cadenceDays,
    expansionExecutor: surface.execution?.expansionExecutor,
  });
}

async function resolveExpansion(surface, descriptor, reader, errors, context) {
  const field = surface.id + ".expansionSnapshot";
  const payload = await reader.read(descriptor, "expansion-frontier-receipt", field + ".receiptArtifact");
  if (!requirePayloadHeader(payload, EXPANSION_RECEIPT_KEYS, field, surface.id, "expansion-frontier-receipt", errors)) return null;
  if (!isNonBlank(payload.eventId, 192)) push(errors, field + ".eventId", "INVALID");
  if (payload.eventType !== "EXPANSION_DUE" || payload.reasonCode !== "EXPANSION_CADENCE_DUE") {
    push(errors, field, "EVENT_BINDING_INVALID");
  }
  if (payload.contractCanonicalHash !== context.contractCanonicalHash) push(errors, field + ".contractCanonicalHash", "MISMATCH");
  if (payload.contractBytesHash !== context.contractBytesHash) push(errors, field + ".contractBytesHash", "MISMATCH");
  if (payload.frontierHash !== expansionFrontierHash(surface)) push(errors, field + ".frontierHash", "MISMATCH");
  if (payload.coverageUnitCount !== surface.coverageUnitCount || payload.coverageUnitHash !== surface.coverageUnitHash) {
    push(errors, field, "COVERAGE_BINDING_MISMATCH");
  }
  for (const key of ["cursorBefore", "cursorAfter"]) if (!isNonBlank(payload[key], 512)) push(errors, field + "." + key, "INVALID");
  for (const key of ["enumeratedCount", "discoveredCount", "debtCount"]) {
    if (!Number.isSafeInteger(payload[key]) || payload[key] < 0) push(errors, field + "." + key, "NONNEGATIVE_INTEGER_REQUIRED");
  }
  if (payload.enumeratedCount < surface.coverageUnitCount) push(errors, field + ".enumeratedCount", "COVERAGE_DENOMINATOR_NOT_ENUMERATED");
  if (!["COMPLETE", "DEBT"].includes(payload.outcome)) push(errors, field + ".outcome", "INVALID");
  if (!isCanonicalIso(payload.checkedAt)
    || Date.parse(payload.checkedAt) > Date.parse(context.resolvedAt)
    || Date.parse(payload.checkedAt) > Date.parse(context.trustedNow) + 5 * 60_000) {
    push(errors, field + ".checkedAt", "FUTURE_OR_INVALID");
  }
  const ageDays = (Date.parse(context.resolvedAt) - Date.parse(payload.checkedAt)) / 86_400_000;
  if (!Number.isFinite(ageDays) || ageDays < 0 || ageDays > surface.expansion.cadenceDays) {
    push(errors, field + ".checkedAt", "STALE_FOR_EXPANSION_CADENCE");
  }
  if (!isNonBlank(payload.actor, 192) || !isNonBlank(payload.reviewer, 192) || payload.actor === payload.reviewer) {
    push(errors, field, "ACTOR_REVIEWER_SEPARATION_REQUIRED");
  }
  if (!Array.isArray(payload.debt) || payload.debt.length !== payload.debtCount) push(errors, field + ".debt", "COUNT_MISMATCH");
  for (const [index, debt] of (payload.debt || []).entries()) {
    const debtField = field + ".debt[" + index + "]";
    if (!requireExact(debt, EXPANSION_DEBT_KEYS, debtField, errors)) continue;
    if (!/^[A-Z][A-Z0-9_]*$/.test(debt.code || "") || !isNonBlank(debt.reason, 1024) || !isNonBlank(debt.owner, 192)) {
      push(errors, debtField, "INVALID");
    }
    if (!isCanonicalIso(debt.openedAt) || Date.parse(debt.openedAt) > Date.parse(context.trustedNow) + 5 * 60_000) {
      push(errors, debtField + ".openedAt", "FUTURE_OR_INVALID");
    }
  }
  if ((payload.outcome === "COMPLETE") !== (payload.debtCount === 0)) push(errors, field, "OUTCOME_DEBT_MISMATCH");
  if (!Array.isArray(payload.seedArtifacts) || payload.seedArtifacts.length < 1 || payload.seedArtifacts.length > 128) {
    push(errors, field + ".seedArtifacts", "BOUNDED_NONEMPTY_ARRAY_REQUIRED");
  }
  const seeds = [];
  for (const [index, seed] of (payload.seedArtifacts || []).entries()) {
    const bytes = await reader.read(seed, "expansion-frontier-seed", field + ".seedArtifacts[" + index + "]", false);
    if (bytes) seeds.push(Object.fromEntries(ARTIFACT_KEYS.map((key) => [key, seed[key]])));
  }
  return {
    eventId: payload.eventId,
    eventType: payload.eventType,
    reasonCode: payload.reasonCode,
    contractCanonicalHash: payload.contractCanonicalHash,
    contractBytesHash: payload.contractBytesHash,
    frontierHash: payload.frontierHash,
    coverageUnitCount: payload.coverageUnitCount,
    coverageUnitHash: payload.coverageUnitHash,
    cursorBefore: payload.cursorBefore,
    cursorAfter: payload.cursorAfter,
    enumeratedCount: payload.enumeratedCount,
    discoveredCount: payload.discoveredCount,
    debtCount: payload.debtCount,
    outcome: payload.outcome,
    checkedAt: payload.checkedAt,
    actor: payload.actor,
    reviewer: payload.reviewer,
    seedArtifacts: seeds,
    debt: payload.debt,
    receiptArtifact: descriptor,
  };
}

async function resolveCurrentness(surface, refs, reader, errors, context) {
  const field = surface.id + ".currentness";
  if (!requireExact(refs, CURRENTNESS_REF_KEYS, field, errors)) return null;
  const publication = await reader.read(refs.publicationArtifact, "currentness-publication", field + ".publicationArtifact");
  const verification = await reader.read(refs.verificationArtifact, "currentness-verification", field + ".verificationArtifact");
  requirePayloadHeader(publication, PUBLICATION_KEYS, field + ".publication", surface.id, "currentness-publication", errors);
  requirePayloadHeader(verification, VERIFICATION_KEYS, field + ".verification", surface.id, "currentness-verification", errors);
  if (verification?.publicationId !== publication?.publicationId) push(errors, field + ".publicationId", "MISMATCH");
  if (verification?.publicationArtifactRef !== refs.publicationArtifact?.ref) push(errors, field + ".publicationArtifactRef", "MISMATCH");
  if (verification?.publicationArtifactSha256 !== refs.publicationArtifact?.sha256) push(errors, field + ".publicationArtifactSha256", "MISMATCH");
  if (verification?.outcome !== "verified") push(errors, field + ".outcome", "VERIFIED_REQUIRED");
  if (publication?.contractCanonicalHash !== context.contractCanonicalHash
    || publication?.contractBytesHash !== context.contractBytesHash
    || publication?.censusCanonicalHash !== context.censusCanonicalHash
    || publication?.censusBytesHash !== context.censusBytesHash
    || publication?.inventoryHash !== context.inventoryHash
    || publication?.coverageExportBytesHash !== context.promotedRelease.coverageExportBytesHash
    || publication?.appSnapshotCommit !== context.promotedRelease.appSnapshotCommit
    || publication?.promotedManifestBytesHash !== context.promotedRelease.promotedManifestBytesHash
    || publication?.releaseId !== context.promotedRelease.releaseId) {
    push(errors, field, "PROMOTED_RELEASE_BINDING_MISMATCH");
  }
  if (!isCanonicalIso(publication?.publishedAt)
    || !isCanonicalIso(verification?.verifiedAt)
    || Date.parse(publication?.publishedAt) > Date.parse(verification?.verifiedAt)
    || Date.parse(verification?.verifiedAt) > Date.parse(context.resolvedAt)
    || Date.parse(verification?.verifiedAt) > Date.parse(context.trustedNow) + 5 * 60_000) {
    push(errors, field, "TEMPORAL_ORDER_INVALID");
  }
  return publication ? {
    publicationId: publication.publicationId,
    surfaceId: surface.id,
    contractCanonicalHash: publication.contractCanonicalHash,
    contractBytesHash: publication.contractBytesHash,
    censusCanonicalHash: publication.censusCanonicalHash,
    censusBytesHash: publication.censusBytesHash,
    inventoryHash: publication.inventoryHash,
    coverageExportBytesHash: publication.coverageExportBytesHash,
    appSnapshotCommit: publication.appSnapshotCommit,
    promotedManifestBytesHash: publication.promotedManifestBytesHash,
    releaseId: publication.releaseId,
    evidenceHash: publication.evidenceHash,
    publishedAt: publication.publishedAt,
    verifiedAt: verification?.verifiedAt,
    verifiedBy: verification?.verifier,
    publicationArtifact: refs.publicationArtifact,
    verificationArtifact: refs.verificationArtifact,
  } : null;
}

function validateResolutionShape(payload, contract, census, documentHashes, errors) {
  if (!requireExact(payload, RESOLUTION_KEYS, "resolution", errors)) return;
  if (payload.schemaVersion !== CATALOG_MAINTENANCE_LEDGER_SCHEMA_VERSION) push(errors, "resolution.schemaVersion", "MISMATCH");
  if (!isNonBlank(payload.resolutionId, 192)) push(errors, "resolution.resolutionId", "INVALID");
  if (!isHash(payload.resolutionCanonicalHash) || payload.resolutionCanonicalHash !== sha256Canonical(withoutResolutionHash(payload))) {
    push(errors, "resolution.resolutionCanonicalHash", "CONTENT_HASH_MISMATCH");
  }
  if (payload.contractVersion !== contract?.contractVersion) push(errors, "resolution.contractVersion", "MISMATCH");
  if (payload.contractCanonicalHash !== documentHashes.contractCanonicalHash) push(errors, "resolution.contractCanonicalHash", "MISMATCH");
  if (payload.contractBytesHash !== documentHashes.contractBytesHash) push(errors, "resolution.contractBytesHash", "MISMATCH");
  if (payload.censusCanonicalHash !== documentHashes.censusCanonicalHash) push(errors, "resolution.censusCanonicalHash", "MISMATCH");
  if (payload.censusBytesHash !== documentHashes.censusBytesHash) push(errors, "resolution.censusBytesHash", "MISMATCH");
  if (payload.inventoryHash !== census?.inventoryHash) push(errors, "resolution.inventoryHash", "MISMATCH");
  if (payload.inventoryCount !== inventoryCount(census)) push(errors, "resolution.inventoryCount", "MISMATCH");
  if (payload.coverageUnitCount !== census?.coverageUnitCount || payload.coverageUnitHash !== census?.coverageUnitHash) {
    push(errors, "resolution.coverage", "MISMATCH");
  }
  if (payload.censusGraphHash !== census?.reachabilityHash) push(errors, "resolution.censusGraphHash", "MISMATCH");
  if (!isCanonicalIso(payload.resolvedAt) || !isCanonicalIso(payload.trustedClockAt)
    || Date.parse(payload.resolvedAt) > Date.parse(payload.trustedClockAt) + 5 * 60_000) {
    push(errors, "resolution.clock", "INVALID");
  }
  if (!/^[a-f0-9]{40}$/.test(payload.appSnapshotCommit || "") || !isHash(payload.promotedManifestBytesHash)
    || !isHash(payload.coverageExportBytesHash) || !isNonBlank(payload.releaseId, 128)) {
    push(errors, "resolution.promotedRelease", "INVALID");
  }
  if (canonicalJson(payload.surfaceBindings) !== canonicalJson(surfaceBindings(contract, census))) {
    push(errors, "resolution.surfaceBindings", "CONTRACT_MISMATCH");
  }
  if (!isPlainObject(payload.evidenceBySurface)) push(errors, "resolution.evidenceBySurface", "OBJECT_REQUIRED");
  if (!isPlainObject(payload.currentnessBySurface)) push(errors, "resolution.currentnessBySurface", "OBJECT_REQUIRED");
  if (!Array.isArray(payload.artifacts)) push(errors, "resolution.artifacts", "ARRAY_REQUIRED");
  const refs = new Set();
  for (const [position, record] of (payload.artifacts || []).entries()) {
    const field = "resolution.artifacts[" + position + "]";
    if (!requireExact(record, ARTIFACT_RECORD_KEYS, field, errors)) continue;
    const descriptor = Object.fromEntries(ARTIFACT_KEYS.map((key) => [key, record[key]]));
    validateArtifact(descriptor, field, errors);
    if (!Number.isSafeInteger(record.byteLength) || record.byteLength < 1) push(errors, field + ".byteLength", "POSITIVE_INTEGER_REQUIRED");
    if (refs.has(record.ref)) push(errors, field + ".ref", "DUPLICATE");
    refs.add(record.ref);
  }
}

function brandResolution(payload) {
  const frozen = deepFreeze(payload);
  RESOLVED_LEDGER_EVIDENCE.add(frozen);
  return frozen;
}

export function isResolvedCatalogMaintenanceLedgerEvidence(value) {
  return Boolean(value) && RESOLVED_LEDGER_EVIDENCE.has(value);
}

export function serializeCatalogMaintenanceResolution(resolution) {
  if (!isResolvedCatalogMaintenanceLedgerEvidence(resolution)) {
    throw new TypeError("resolver-created catalog maintenance resolution required");
  }
  return canonicalJson(resolution) + "\n";
}

export async function verifyExpansionFrontierReceipt({
  surface,
  censusSurface,
  contractCanonicalHash,
  contractBytesHash,
  event,
  receiptArtifact,
  trustedNow,
  readArtifact,
} = {}) {
  const errors = [];
  if (!isPlainObject(surface) || !isPlainObject(censusSurface)) push(errors, "surface", "INVALID");
  if (!isHash(contractCanonicalHash)) push(errors, "contractCanonicalHash", "INVALID");
  if (!isHash(contractBytesHash)) push(errors, "contractBytesHash", "INVALID");
  if (!isPlainObject(event)
    || !exactKeys(event, ["eventId", "eventType", "reasonCode", "surfaceId"])
    || event.eventType !== "EXPANSION_DUE"
    || event.reasonCode !== "EXPANSION_CADENCE_DUE"
    || event.surfaceId !== surface?.id) {
    push(errors, "event", "INVALID_BINDING");
  }
  if (!isCanonicalIso(trustedNow)) push(errors, "trustedNow", "CANONICAL_ISO_REQUIRED");
  if (typeof readArtifact !== "function") push(errors, "readArtifact", "FUNCTION_REQUIRED");
  if (errors.length > 0) return deepFreeze({ ok: false, errors: [...new Set(errors)].sort() });
  const reader = createReader(readArtifact, errors, trustedNow);
  const receipt = await resolveExpansion(
    {
      ...surface,
      coverageUnitCount: censusSurface.coverageUnitCount,
      coverageUnitHash: censusSurface.coverageUnitHash,
      coverageUnitIds: censusSurface.coverageUnitIds,
    },
    receiptArtifact,
    reader,
    errors,
    { contractCanonicalHash, contractBytesHash, resolvedAt: trustedNow, trustedNow },
  );
  if (receipt?.eventId !== event.eventId
    || receipt?.eventType !== event.eventType
    || receipt?.reasonCode !== event.reasonCode) {
    push(errors, "receipt", "EVENT_MISMATCH");
  }
  if (receipt?.outcome !== "COMPLETE") push(errors, "receipt.outcome", "COMPLETE_REQUIRED_TO_ADVANCE_CLOCK");
  if (errors.length > 0) return deepFreeze({ ok: false, errors: [...new Set(errors)].sort() });
  return deepFreeze({
    ok: true,
    errors: [],
    receipt,
    descriptor: {
      ref: receiptArtifact.ref,
      sha256: receiptArtifact.sha256,
      eventId: receipt.eventId,
      surfaceId: surface.id,
      reasonCode: receipt.reasonCode,
      frontierHash: receipt.frontierHash,
    },
    artifacts: [...reader.artifacts],
  });
}

export async function resolveCatalogMaintenanceLedgerEvidence({
  contract,
  contractBytes,
  census,
  censusBytes,
  artifactRefsBySurface = {},
  currentnessRefsBySurface = {},
  promotedRelease,
  resolvedAt,
  trustedNow,
  readArtifact,
} = {}) {
  const errors = [];
  if (!isPlainObject(contract) || !Array.isArray(contract.surfaces)) push(errors, "contract", "INVALID");
  const contractDocument = promotedJsonBinding(contract, contractBytes, "contract", errors);
  const censusDocument = promotedJsonBinding(census, censusBytes, "census", errors);
  if (!isPlainObject(census) || !isHash(census.inventoryHash) || !isHash(census.reachabilityHash)) push(errors, "census", "INVALID");
  if (!isPlainObject(artifactRefsBySurface)) push(errors, "artifactRefsBySurface", "OBJECT_REQUIRED");
  if (!isPlainObject(currentnessRefsBySurface)) push(errors, "currentnessRefsBySurface", "OBJECT_REQUIRED");
  if (!isCanonicalIso(resolvedAt) || !isCanonicalIso(trustedNow)) push(errors, "clock", "CANONICAL_ISO_REQUIRED");
  if (isCanonicalIso(resolvedAt) && isCanonicalIso(trustedNow)
    && Date.parse(resolvedAt) > Date.parse(trustedNow) + 5 * 60_000) {
    push(errors, "resolvedAt", "FUTURE_BEYOND_TRUSTED_CLOCK");
  }
  if (!requireExact(promotedRelease, PROMOTED_RELEASE_KEYS, "promotedRelease", errors)) {
    push(errors, "promotedRelease", "EXACT_BINDING_REQUIRED");
  } else if (!/^[a-f0-9]{40}$/.test(promotedRelease.appSnapshotCommit || "")
    || !isHash(promotedRelease.coverageExportBytesHash)
    || !isHash(promotedRelease.promotedManifestBytesHash)
    || !isNonBlank(promotedRelease.releaseId, 128)) {
    push(errors, "promotedRelease", "INVALID");
  }
  if (typeof readArtifact !== "function") push(errors, "readArtifact", "FUNCTION_REQUIRED");
  if (errors.length > 0) return deepFreeze({ ok: false, errors: [...new Set(errors)].sort() });

  const contractCanonicalHash = contractDocument.canonicalHash;
  const contractBytesHash = contractDocument.bytesHash;
  const censusCanonicalHash = censusDocument.canonicalHash;
  const censusBytesHash = censusDocument.bytesHash;
  const reader = createReader(readArtifact, errors, trustedNow);
  const byId = new Map(contract.surfaces.map((surface) => [surface.id, surface]));
  for (const surface of contract.surfaces) {
    if (surface.execution?.activationPolicy === "active"
      && !isPlainObject(artifactRefsBySurface[surface.id])) {
      push(errors, "artifactRefsBySurface." + surface.id, "ACTIVE_SURFACE_ENVELOPE_REQUIRED");
    }
  }
  const censusById = new Map((census.surfaces || []).map((surface) => [surface.id, surface]));
  const evidenceBySurface = {};
  const currentnessBySurface = {};
  for (const surfaceId of Object.keys(artifactRefsBySurface).sort()) {
    const surface = byId.get(surfaceId);
    if (!surface) {
      push(errors, "artifactRefsBySurface." + surfaceId, "UNKNOWN_SURFACE");
      continue;
    }
    const refs = artifactRefsBySurface[surfaceId];
    if (!isPlainObject(refs)) {
      push(errors, surfaceId + ".refs", "OBJECT_REQUIRED");
      continue;
    }
    for (const key of Object.keys(refs)) if (!REF_ENVELOPE_KEYS.has(key)) push(errors, surfaceId + ".refs." + key, "UNKNOWN");
    const censusSurface = censusById.get(surfaceId);
    const resolvedSurface = {
      ...surface,
      coverageUnitCount: censusSurface?.coverageUnitCount,
      coverageUnitHash: censusSurface?.coverageUnitHash,
      coverageUnitIds: censusSurface?.coverageUnitIds,
      factUnitCount: censusSurface?.factUnitCount,
      factUnitHash: censusSurface?.factUnitHash,
      factUnitIds: censusSurface?.factUnitIds,
      assetUnitCount: censusSurface?.assetUnitCount,
      assetUnitHash: censusSurface?.assetUnitHash,
      assetUnitIds: censusSurface?.assetUnitIds,
    };
    const evidence = {};
    if (surface.execution?.activationPolicy === "active" && !refs.expansionSnapshot) {
      push(errors, surfaceId + ".refs.expansionSnapshot", "REQUIRED_FOR_ACTIVE_SURFACE");
    }
    if (refs.sourceSnapshot) evidence.sourceSnapshot = await resolveSource(
      resolvedSurface,
      refs.sourceSnapshot,
      reader,
      errors,
      resolvedAt,
    );
    if (refs.approvalSnapshot) evidence.approvalSnapshot = await resolveApproval(surface, refs.approvalSnapshot, reader, errors);
    if (refs.derivedSnapshot) evidence.derivedSnapshot = await resolveDerived(surface, refs.derivedSnapshot, reader, errors);
    if (refs.expansionSnapshot) evidence.expansionSnapshot = await resolveExpansion(
      resolvedSurface,
      refs.expansionSnapshot,
      reader,
      errors,
      { contractCanonicalHash, contractBytesHash, resolvedAt, trustedNow },
    );
    if (refs.assetSnapshot) evidence.assetSnapshot = await resolveAssets(resolvedSurface, refs.assetSnapshot, reader, errors);
    if (refs.deliverySnapshot) evidence.deliverySnapshot = await resolveDelivery(
      surface,
      refs.deliverySnapshot,
      reader,
      errors,
      {
        contractCanonicalHash,
        contractBytesHash,
        censusCanonicalHash,
        censusBytesHash,
        promotedRelease,
        resolvedAt,
        trustedNow,
      },
    );
    if (refs.billingSnapshot) evidence.billingSnapshot = await resolveBilling(surface, refs.billingSnapshot, reader, errors);
    evidenceBySurface[surfaceId] = evidence;
  }
  for (const surfaceId of Object.keys(currentnessRefsBySurface).sort()) {
    const surface = byId.get(surfaceId);
    if (!surface) {
      push(errors, "currentnessRefsBySurface." + surfaceId, "UNKNOWN_SURFACE");
      continue;
    }
    currentnessBySurface[surfaceId] = await resolveCurrentness(
      surface,
      currentnessRefsBySurface[surfaceId],
      reader,
      errors,
      {
        contractCanonicalHash,
        contractBytesHash,
        censusCanonicalHash,
        censusBytesHash,
        inventoryHash: census.inventoryHash,
        promotedRelease,
        resolvedAt,
        trustedNow,
      },
    );
  }
  if (errors.length > 0) return deepFreeze({ ok: false, errors: [...new Set(errors)].sort() });

  const seed = {
    contractCanonicalHash,
    contractBytesHash,
    censusCanonicalHash,
    censusBytesHash,
    inventoryHash: census.inventoryHash,
    coverageUnitHash: census.coverageUnitHash,
    promotedRelease,
    resolvedAt,
    trustedNow,
    artifactHashes: reader.artifacts.map((artifact) => artifact.sha256).sort(),
  };
  const resolution = {
    schemaVersion: CATALOG_MAINTENANCE_LEDGER_SCHEMA_VERSION,
    resolutionId: "catalog-resolution-" + sha256Canonical(seed).slice(0, 32),
    resolutionCanonicalHash: "",
    contractVersion: contract.contractVersion,
    contractCanonicalHash,
    contractBytesHash,
    censusCanonicalHash,
    censusBytesHash,
    inventoryHash: census.inventoryHash,
    inventoryCount: inventoryCount(census),
    coverageUnitCount: census.coverageUnitCount,
    coverageUnitHash: census.coverageUnitHash,
    factUnitCount: census.factUnitCount,
    factUnitHash: census.factUnitHash,
    assetUnitCount: census.assetUnitCount,
    assetUnitHash: census.assetUnitHash,
    censusGraphHash: census.reachabilityHash,
    appSnapshotCommit: promotedRelease.appSnapshotCommit,
    promotedManifestBytesHash: promotedRelease.promotedManifestBytesHash,
    coverageExportBytesHash: promotedRelease.coverageExportBytesHash,
    releaseId: promotedRelease.releaseId,
    resolvedAt,
    trustedClockAt: trustedNow,
    surfaceBindings: surfaceBindings(contract, census),
    evidenceBySurface,
    currentnessBySurface,
    artifacts: [...reader.artifacts].sort((left, right) => left.ref.localeCompare(right.ref)),
  };
  resolution.resolutionCanonicalHash = sha256Canonical(withoutResolutionHash(resolution));
  return deepFreeze({ ok: true, errors: [], resolution: brandResolution(resolution) });
}

function stripArtifactRecord(record) {
  if (!isPlainObject(record)) return null;
  return Object.fromEntries(ARTIFACT_KEYS.map((key) => [key, record[key]]));
}

function firstResolutionArtifact(payload, surfaceId, kind) {
  const found = (payload?.artifacts || []).find((artifact) =>
    artifact.kind === kind
    && (artifact.subject === surfaceId || artifact.subject.startsWith(surfaceId + "/")));
  return stripArtifactRecord(found);
}

export async function verifyCatalogMaintenanceResolutionArtifact({
  contract,
  contractBytes,
  census,
  censusBytes,
  resolutionArtifact,
  resolutionBytes,
  trustedNow,
  readArtifact,
} = {}) {
  const errors = [];
  const descriptorErrors = [];
  validateArtifact(resolutionArtifact, "resolutionArtifact", descriptorErrors);
  errors.push(...descriptorErrors);
  if (resolutionArtifact?.kind !== "maintenance-resolution") push(errors, "resolutionArtifact.kind", "EXPECTED_maintenance-resolution");
  if (!isCanonicalIso(trustedNow)) push(errors, "trustedNow", "CANONICAL_ISO_REQUIRED");
  if (typeof readArtifact !== "function") push(errors, "readArtifact", "FUNCTION_REQUIRED");
  let bytes = null;
  try {
    bytes = toBytes(resolutionBytes);
  } catch {
    push(errors, "resolutionBytes", "BYTES_REQUIRED");
  }
  const contractDocument = promotedJsonBinding(contract, contractBytes, "contract", errors);
  const censusDocument = promotedJsonBinding(census, censusBytes, "census", errors);
  if (bytes && resolutionArtifact?.sha256 !== sha256Bytes(bytes)) push(errors, "resolutionArtifact.sha256", "BYTE_HASH_MISMATCH");
  const payload = bytes ? parseJson(bytes, "resolutionBytes", errors) : null;
  const documentHashes = {
    contractCanonicalHash: contractDocument.canonicalHash,
    contractBytesHash: contractDocument.bytesHash,
    censusCanonicalHash: censusDocument.canonicalHash,
    censusBytesHash: censusDocument.bytesHash,
  };
  if (payload) validateResolutionShape(payload, contract, census, documentHashes, errors);
  if (payload && isCanonicalIso(payload.trustedClockAt)
    && Date.parse(payload.trustedClockAt) > Date.parse(trustedNow) + 5 * 60_000) {
    push(errors, "resolution.trustedClockAt", "FUTURE_BEYOND_VERIFIER_CLOCK");
  }
  if (errors.length > 0) return deepFreeze({ ok: false, errors: [...new Set(errors)].sort() });

  const artifactRefsBySurface = {};
  const currentnessRefsBySurface = {};
  for (const surface of contract.surfaces) {
    const evidence = payload.evidenceBySurface?.[surface.id] || {};
    const refs = {};
    if (evidence.sourceSnapshot) refs.sourceSnapshot = firstResolutionArtifact(payload, surface.id, "source-index");
    if (evidence.approvalSnapshot) refs.approvalSnapshot = evidence.approvalSnapshot.artifact;
    if (evidence.derivedSnapshot) refs.derivedSnapshot = evidence.derivedSnapshot.fixtures?.artifact;
    if (evidence.expansionSnapshot) refs.expansionSnapshot = evidence.expansionSnapshot.receiptArtifact;
    if (evidence.assetSnapshot) refs.assetSnapshot = firstResolutionArtifact(payload, surface.id, "asset-index");
    if (evidence.deliverySnapshot) refs.deliverySnapshot = firstResolutionArtifact(payload, surface.id, "delivery-index");
    if (evidence.billingSnapshot) refs.billingSnapshot = firstResolutionArtifact(payload, surface.id, "billing-index");
    artifactRefsBySurface[surface.id] = refs;
    const currentness = payload.currentnessBySurface?.[surface.id];
    if (currentness) {
      currentnessRefsBySurface[surface.id] = {
        publicationArtifact: currentness.publicationArtifact,
        verificationArtifact: currentness.verificationArtifact,
      };
    }
  }
  const replay = await resolveCatalogMaintenanceLedgerEvidence({
    contract,
    contractBytes: contractDocument.bytes,
    census,
    censusBytes: censusDocument.bytes,
    artifactRefsBySurface,
    currentnessRefsBySurface,
    promotedRelease: {
      appSnapshotCommit: payload.appSnapshotCommit,
      coverageExportBytesHash: payload.coverageExportBytesHash,
      promotedManifestBytesHash: payload.promotedManifestBytesHash,
      releaseId: payload.releaseId,
    },
    resolvedAt: payload.resolvedAt,
    trustedNow: payload.trustedClockAt,
    readArtifact,
  });
  if (!replay.ok) {
    return deepFreeze({
      ok: false,
      errors: replay.errors.map((error) => "REPLAY_" + error),
    });
  }
  if (canonicalJson(replay.resolution) !== canonicalJson(payload)) {
    return deepFreeze({ ok: false, errors: ["RESOLUTION_REPLAY_MISMATCH"] });
  }
  return deepFreeze({ ok: true, errors: [], resolution: replay.resolution });
}
