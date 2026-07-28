#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  exactKeys,
  isCanonicalIso,
  isHash,
  sha256Canonical,
} from "./catalog-maintenance-adapter-contracts.mjs";
import {
  extractCatalogRecordSelectors,
  validateCatalogRecordResults,
} from "./catalog-record-census.mjs";
import { buildCatalogRecordEvidence } from "./catalog-record-evidence.mjs";
import {
  buildTypedRecordAdapterAudit,
  buildTypedRecordProofPolicy,
} from "./catalog-typed-record-adapters.mjs";

export const CATALOG_RECORD_WATCH_PLAN_SCHEMA_VERSION = 1;
export const CATALOG_RECORD_WATCH_PLAN_TYPE = "catalog-record-watch-plan";

const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PLAN_KEYS = Object.freeze([
  "schemaVersion",
  "type",
  "generatedAt",
  "recordMetricVersion",
  "registryVersion",
  "recordContractHash",
  "typedAdapterContractHash",
  "externalSurfaceCount",
  "recordCount",
  "counts",
  "surfaceSummaries",
  "records",
  "recordSetHash",
  "sourceUrlSetHash",
  "planCanonicalHash",
]);
const COUNT_KEYS = Object.freeze([
  "watchableRecordCount",
  "sourceDiscoveryDebtCount",
  "evidenceDebtRecordCount",
  "tombstoneCount",
  "requiredAssertionCount",
  "monetaryAssertionCount",
  "lifecycleAssertionCount",
  "sourceCandidateCount",
  "uniqueSourceUrlCount",
]);
const SUMMARY_KEYS = Object.freeze([
  "surfaceId",
  "sourceAuthority",
  "freshnessSlaDays",
  "recordDenominator",
  "watchableRecords",
  "sourceDiscoveryDebt",
  "evidenceDebtRecords",
  "requiredAssertionCount",
  "monetaryAssertionCount",
  "lifecycleAssertionCount",
  "sourceCandidateCount",
  "emptyActiveFrontier",
]);
const RECORD_KEYS = Object.freeze([
  "surfaceId",
  "recordId",
  "recordValueHash",
  "adapterId",
  "adapterContractHash",
  "proofTargetHash",
  "sourceAuthority",
  "minimumAuthoritativeSources",
  "additionalSourceRule",
  "freshnessSlaDays",
  "tombstone",
  "watchState",
  "transportEligible",
  "evidenceDebtReasonCodes",
  "sourceCandidates",
  "requiredAssertions",
]);
const SOURCE_KEYS = Object.freeze(["url", "hostname"]);
const ASSERTION_KEYS = Object.freeze([
  "proofUnit",
  "fieldPath",
  "fieldPattern",
  "role",
  "type",
  "value",
  "valueHash",
]);
const WATCH_STATES = new Set([
  "WATCHABLE",
  "WATCHABLE_WITH_EVIDENCE_DEBT",
  "SOURCE_DISCOVERY_REQUIRED",
]);
const ASSERTED_ROLES = new Set([
  "SOURCE_FACT",
  "SOURCE_URL",
  "LIFECYCLE_SOURCE",
  "MONETARY_FACT",
]);

function compareCodePoints(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

function serializeJson(value) {
  return JSON.stringify(value, null, 2) + "\n";
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(path.resolve(filePath), "utf8"));
}

function recordKey(surfaceId, recordId) {
  return String(surfaceId) + "\u0000" + String(recordId);
}

function resolveJsonPointer(value, pointer) {
  if (pointer === "/") return value;
  let current = value;
  for (const encoded of pointer.slice(1).split("/")) {
    const segment = encoded.replace(/~1/g, "/").replace(/~0/g, "~");
    if (current === null || typeof current !== "object"
      || !Object.prototype.hasOwnProperty.call(current, segment)) {
      throw new TypeError("record watch plan pointer is not bound: " + pointer);
    }
    current = current[segment];
  }
  return current;
}

function sourceCandidate(url) {
  const parsed = new URL(url);
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || !parsed.hostname) {
    throw new TypeError("record watch plan source candidate is not safe HTTPS");
  }
  return {
    url: parsed.href,
    hostname: parsed.hostname.toLowerCase(),
  };
}

function exactSortedUniqueStrings(values) {
  return Array.isArray(values)
    && values.every((value) => typeof value === "string" && value.length > 0)
    && new Set(values).size === values.length
    && JSON.stringify(values) === JSON.stringify([...values].sort(compareCodePoints));
}

function countRows(records) {
  const sourceUrls = new Set(records.flatMap((record) =>
    record.sourceCandidates.map((source) => source.url)));
  return {
    watchableRecordCount: records.filter((record) => record.transportEligible).length,
    sourceDiscoveryDebtCount: records.filter((record) =>
      record.watchState === "SOURCE_DISCOVERY_REQUIRED").length,
    evidenceDebtRecordCount: records.filter((record) =>
      record.evidenceDebtReasonCodes.length > 0).length,
    tombstoneCount: records.filter((record) => record.tombstone).length,
    requiredAssertionCount: records.reduce((sum, record) =>
      sum + record.requiredAssertions.length, 0),
    monetaryAssertionCount: records.reduce((sum, record) =>
      sum + record.requiredAssertions.filter((assertion) =>
        assertion.role === "MONETARY_FACT").length, 0),
    lifecycleAssertionCount: records.reduce((sum, record) =>
      sum + record.requiredAssertions.filter((assertion) =>
        assertion.role === "LIFECYCLE_SOURCE").length, 0),
    sourceCandidateCount: records.reduce((sum, record) =>
      sum + record.sourceCandidates.length, 0),
    uniqueSourceUrlCount: sourceUrls.size,
  };
}

function validateAssertion(assertion, field) {
  if (!exactKeys(assertion, ASSERTION_KEYS)
    || typeof assertion.proofUnit !== "string"
    || !assertion.proofUnit.startsWith("record:/")
    || typeof assertion.fieldPath !== "string"
    || !assertion.fieldPath.startsWith("/")
    || typeof assertion.fieldPattern !== "string"
    || !assertion.fieldPattern.startsWith("/")
    || !ASSERTED_ROLES.has(assertion.role)
    || !["string", "number", "boolean", "null", "array", "object"].includes(assertion.type)
    || !isHash(assertion.valueHash)
    || assertion.valueHash !== sha256Canonical(assertion.value)) {
    throw new TypeError(field + " is invalid");
  }
}

function validateRecord(record, field) {
  if (!exactKeys(record, RECORD_KEYS)
    || typeof record.surfaceId !== "string"
    || typeof record.recordId !== "string"
    || !isHash(record.recordValueHash)
    || typeof record.adapterId !== "string"
    || !isHash(record.adapterContractHash)
    || !isHash(record.proofTargetHash)
    || typeof record.sourceAuthority !== "string"
    || !Number.isSafeInteger(record.minimumAuthoritativeSources)
    || record.minimumAuthoritativeSources < 1
    || typeof record.additionalSourceRule !== "string"
    || !Number.isSafeInteger(record.freshnessSlaDays)
    || record.freshnessSlaDays < 1
    || typeof record.tombstone !== "boolean"
    || !WATCH_STATES.has(record.watchState)
    || typeof record.transportEligible !== "boolean"
    || !exactSortedUniqueStrings(record.evidenceDebtReasonCodes)
    || !Array.isArray(record.sourceCandidates)
    || !Array.isArray(record.requiredAssertions)) {
    throw new TypeError(field + " is invalid");
  }
  let priorUrl = null;
  for (const source of record.sourceCandidates) {
    if (!exactKeys(source, SOURCE_KEYS)) throw new TypeError(field + " source shape is invalid");
    const normalized = sourceCandidate(source.url);
    if (normalized.url !== source.url || normalized.hostname !== source.hostname
      || (priorUrl !== null && compareCodePoints(priorUrl, source.url) >= 0)) {
      throw new TypeError(field + " sources are invalid or unsorted");
    }
    priorUrl = source.url;
  }
  let priorProofUnit = null;
  for (const [index, assertion] of record.requiredAssertions.entries()) {
    validateAssertion(assertion, field + ".requiredAssertions[" + index + "]");
    if (priorProofUnit !== null && compareCodePoints(priorProofUnit, assertion.proofUnit) >= 0) {
      throw new TypeError(field + " assertions are not unique and sorted");
    }
    priorProofUnit = assertion.proofUnit;
  }
  const transportEligible = record.sourceCandidates.length >= record.minimumAuthoritativeSources;
  const sourceDebt = record.evidenceDebtReasonCodes.includes("SOURCE_DISCOVERY_REQUIRED")
    || record.evidenceDebtReasonCodes.includes("INSUFFICIENT_SOURCE_CANDIDATES");
  if (record.transportEligible !== transportEligible
    || (record.watchState === "SOURCE_DISCOVERY_REQUIRED") !== !transportEligible
    || sourceDebt !== !transportEligible) {
    throw new TypeError(field + " transport state is inconsistent");
  }
}

export function validateCatalogRecordWatchPlan(plan, {
  expectedRecordContractHash,
} = {}) {
  if (!exactKeys(plan, PLAN_KEYS)
    || plan.schemaVersion !== CATALOG_RECORD_WATCH_PLAN_SCHEMA_VERSION
    || plan.type !== CATALOG_RECORD_WATCH_PLAN_TYPE
    || !isCanonicalIso(plan.generatedAt)
    || typeof plan.recordMetricVersion !== "string"
    || typeof plan.registryVersion !== "string"
    || !isHash(plan.recordContractHash)
    || !isHash(plan.typedAdapterContractHash)
    || !Number.isSafeInteger(plan.externalSurfaceCount)
    || plan.externalSurfaceCount < 1
    || !Number.isSafeInteger(plan.recordCount)
    || plan.recordCount < 0
    || !exactKeys(plan.counts, COUNT_KEYS)
    || !Array.isArray(plan.surfaceSummaries)
    || !Array.isArray(plan.records)
    || !isHash(plan.recordSetHash)
    || !isHash(plan.sourceUrlSetHash)
    || !isHash(plan.planCanonicalHash)) {
    throw new TypeError("catalog record watch plan header is invalid");
  }
  if (expectedRecordContractHash !== undefined
    && plan.recordContractHash !== expectedRecordContractHash) {
    throw new TypeError("catalog record watch plan contract hash mismatch");
  }
  const keys = new Set();
  let priorKey = null;
  for (const [index, record] of plan.records.entries()) {
    validateRecord(record, "records[" + index + "]");
    const key = recordKey(record.surfaceId, record.recordId);
    if (keys.has(key) || (priorKey !== null && compareCodePoints(priorKey, key) >= 0)) {
      throw new TypeError("catalog record watch plan record identities are not unique and sorted");
    }
    keys.add(key);
    priorKey = key;
  }
  if (plan.recordCount !== plan.records.length
    || plan.counts.requiredAssertionCount < plan.records.length
    || JSON.stringify(plan.counts) !== JSON.stringify(countRows(plan.records))
    || plan.recordSetHash !== sha256Canonical(plan.records)
    || plan.sourceUrlSetHash !== sha256Canonical([...new Set(plan.records.flatMap((record) =>
      record.sourceCandidates.map((source) => source.url)))].sort(compareCodePoints))) {
    throw new TypeError("catalog record watch plan record closure is invalid");
  }

  const summaries = [];
  for (const [index, summary] of plan.surfaceSummaries.entries()) {
    if (!exactKeys(summary, SUMMARY_KEYS)
      || typeof summary.surfaceId !== "string"
      || typeof summary.sourceAuthority !== "string"
      || !Number.isSafeInteger(summary.freshnessSlaDays)
      || typeof summary.emptyActiveFrontier !== "boolean") {
      throw new TypeError("surfaceSummaries[" + index + "] is invalid");
    }
    const rows = plan.records.filter((record) => record.surfaceId === summary.surfaceId);
    const counts = countRows(rows);
    summaries.push({
      surfaceId: summary.surfaceId,
      sourceAuthority: summary.sourceAuthority,
      freshnessSlaDays: summary.freshnessSlaDays,
      recordDenominator: rows.length,
      watchableRecords: counts.watchableRecordCount,
      sourceDiscoveryDebt: counts.sourceDiscoveryDebtCount,
      evidenceDebtRecords: counts.evidenceDebtRecordCount,
      requiredAssertionCount: counts.requiredAssertionCount,
      monetaryAssertionCount: counts.monetaryAssertionCount,
      lifecycleAssertionCount: counts.lifecycleAssertionCount,
      sourceCandidateCount: counts.sourceCandidateCount,
      emptyActiveFrontier: rows.length === 0,
    });
  }
  const sortedSummaries = [...summaries].sort((left, right) =>
    compareCodePoints(left.surfaceId, right.surfaceId));
  if (plan.externalSurfaceCount !== plan.surfaceSummaries.length
    || JSON.stringify(sortedSummaries) !== JSON.stringify(plan.surfaceSummaries)
    || plan.surfaceSummaries.some((summary, index) =>
      JSON.stringify(summary) !== JSON.stringify(summaries[index]))
    || new Set(plan.surfaceSummaries.map((summary) => summary.surfaceId)).size
      !== plan.surfaceSummaries.length) {
    throw new TypeError("catalog record watch plan surface closure is invalid");
  }
  const { planCanonicalHash, ...base } = plan;
  if (planCanonicalHash !== sha256Canonical(base)) {
    throw new TypeError("catalog record watch plan self hash is invalid");
  }
  return structuredClone(plan);
}

export async function buildCatalogRecordWatchPlan({
  root = DEFAULT_ROOT,
  generatedAt = new Date().toISOString(),
} = {}) {
  if (!isCanonicalIso(generatedAt)) {
    throw new TypeError("generatedAt must be a canonical ISO timestamp");
  }
  const evidence = await buildCatalogRecordEvidence({ root, asOf: generatedAt });
  if (evidence.errors.length > 0) {
    throw new TypeError("record evidence contract is invalid: " + evidence.errors.join("; "));
  }
  const extraction = await extractCatalogRecordSelectors({ root });
  const contract = readJson(path.join(root, extraction.registry.surfaceContractPath));
  const validation = validateCatalogRecordResults({
    root,
    registry: extraction.registry,
    contract,
    selectorResults: extraction.selectorResults,
  });
  const pins = readJson(path.join(root, extraction.registry.typedRecordAdapterPinsPath));
  const externalSurfaces = extraction.registry.surfaces
    .filter((surface) => surface.maintenanceClass === "EXTERNAL_RECORD")
    .sort((left, right) => compareCodePoints(left.surfaceId, right.surfaceId));
  const adapterAudit = buildTypedRecordAdapterAudit({
    records: validation.rows,
    pins,
    externalSurfaceIds: externalSurfaces.map((surface) => surface.surfaceId),
  });
  const contractById = new Map(contract.surfaces.map((surface) => [surface.id, surface]));
  const surfaceById = new Map(externalSurfaces.map((surface) => [surface.surfaceId, surface]));
  const evidenceByKey = new Map(evidence.rows.map((row) => [
    recordKey(row.surfaceId, row.recordId),
    row,
  ]));
  const contractErrors = [
    ...extraction.errors,
    ...validation.errors,
    ...adapterAudit.errors,
  ];
  if (contractErrors.length > 0
    || adapterAudit.contractHash !== evidence.typedAdapterContractHash
    || validation.rows.length !== evidence.externalRecordDenominator) {
    throw new TypeError(
      "record watch plan contract closure failed: "
      + [...new Set(contractErrors)].sort(compareCodePoints).join("; "),
    );
  }

  const records = validation.rows.map((record) => {
    const surface = surfaceById.get(record.surfaceId);
    const contractSurface = contractById.get(record.surfaceId);
    const evidenceRow = evidenceByKey.get(recordKey(record.surfaceId, record.recordId));
    if (!surface || !contractSurface || !evidenceRow) {
      throw new TypeError("record watch plan record is outside the governed surface closure");
    }
    const proof = buildTypedRecordProofPolicy(record, {
      adapterContractHash: adapterAudit.contractHash,
    });
    if (proof.errors.length > 0
      || proof.proofTargetHash !== evidenceRow.proofTargetHash
      || proof.adapterId !== evidenceRow.adapterId) {
      throw new TypeError(
        "record watch plan proof policy mismatch: " + recordKey(record.surfaceId, record.recordId),
      );
    }
    const sourceCandidates = [...new Set(proof.sourceUrlValues
      .filter((url) => typeof url === "string" && url.length > 0)
      .map((url) => sourceCandidate(url).url))]
      .sort(compareCodePoints)
      .map(sourceCandidate);
    const minimumAuthoritativeSources = surface.sourcePolicy.minimumAuthoritativeSources;
    const transportEligible = sourceCandidates.length >= minimumAuthoritativeSources;
    const reasons = [...proof.embeddedEvidenceDebt];
    if (!transportEligible) {
      reasons.push(
        sourceCandidates.length === 0
          ? "SOURCE_DISCOVERY_REQUIRED"
          : "INSUFFICIENT_SOURCE_CANDIDATES",
      );
    }
    if (record.tombstone) reasons.push("TOMBSTONE_LIFECYCLE_PROOF_REQUIRED");
    const evidenceDebtReasonCodes = [...new Set(reasons)].sort(compareCodePoints);
    const watchState = !transportEligible
      ? "SOURCE_DISCOVERY_REQUIRED"
      : evidenceDebtReasonCodes.length > 0
        ? "WATCHABLE_WITH_EVIDENCE_DEBT"
        : "WATCHABLE";
    const requiredAssertions = proof.requiredAssertions.map((assertion) => ({
      proofUnit: assertion.proofUnit,
      fieldPath: assertion.fieldPath,
      fieldPattern: assertion.fieldPattern,
      role: assertion.role,
      type: assertion.type,
      value: resolveJsonPointer(record.value, assertion.fieldPath),
      valueHash: assertion.valueHash,
    })).sort((left, right) => compareCodePoints(left.proofUnit, right.proofUnit));
    return {
      surfaceId: record.surfaceId,
      recordId: record.recordId,
      recordValueHash: evidenceRow.recordValueHash,
      adapterId: proof.adapterId,
      adapterContractHash: adapterAudit.contractHash,
      proofTargetHash: proof.proofTargetHash,
      sourceAuthority: surface.sourcePolicy.authority,
      minimumAuthoritativeSources,
      additionalSourceRule: surface.sourcePolicy.additionalSourceRule,
      freshnessSlaDays: contractSurface.freshness.tightDays,
      tombstone: record.tombstone === true,
      watchState,
      transportEligible,
      evidenceDebtReasonCodes,
      sourceCandidates,
      requiredAssertions,
    };
  }).sort((left, right) =>
    compareCodePoints(recordKey(left.surfaceId, left.recordId), recordKey(right.surfaceId, right.recordId)));

  const surfaceSummaries = externalSurfaces.map((surface) => {
    const rows = records.filter((record) => record.surfaceId === surface.surfaceId);
    const counts = countRows(rows);
    return {
      surfaceId: surface.surfaceId,
      sourceAuthority: surface.sourcePolicy.authority,
      freshnessSlaDays: contractById.get(surface.surfaceId).freshness.tightDays,
      recordDenominator: rows.length,
      watchableRecords: counts.watchableRecordCount,
      sourceDiscoveryDebt: counts.sourceDiscoveryDebtCount,
      evidenceDebtRecords: counts.evidenceDebtRecordCount,
      requiredAssertionCount: counts.requiredAssertionCount,
      monetaryAssertionCount: counts.monetaryAssertionCount,
      lifecycleAssertionCount: counts.lifecycleAssertionCount,
      sourceCandidateCount: counts.sourceCandidateCount,
      emptyActiveFrontier: rows.length === 0,
    };
  });
  const sourceUrls = [...new Set(records.flatMap((record) =>
    record.sourceCandidates.map((source) => source.url)))].sort(compareCodePoints);
  const base = {
    schemaVersion: CATALOG_RECORD_WATCH_PLAN_SCHEMA_VERSION,
    type: CATALOG_RECORD_WATCH_PLAN_TYPE,
    generatedAt,
    recordMetricVersion: evidence.recordMetricVersion,
    registryVersion: evidence.registryVersion,
    recordContractHash: evidence.recordContractHash,
    typedAdapterContractHash: evidence.typedAdapterContractHash,
    externalSurfaceCount: externalSurfaces.length,
    recordCount: records.length,
    counts: countRows(records),
    surfaceSummaries,
    records,
    recordSetHash: sha256Canonical(records),
    sourceUrlSetHash: sha256Canonical(sourceUrls),
  };
  return validateCatalogRecordWatchPlan({
    ...base,
    planCanonicalHash: sha256Canonical(base),
  });
}

function summary(plan) {
  return {
    schemaVersion: plan.schemaVersion,
    type: plan.type,
    generatedAt: plan.generatedAt,
    recordMetricVersion: plan.recordMetricVersion,
    registryVersion: plan.registryVersion,
    recordContractHash: plan.recordContractHash,
    typedAdapterContractHash: plan.typedAdapterContractHash,
    externalSurfaceCount: plan.externalSurfaceCount,
    recordCount: plan.recordCount,
    counts: plan.counts,
    recordSetHash: plan.recordSetHash,
    sourceUrlSetHash: plan.sourceUrlSetHash,
    planCanonicalHash: plan.planCanonicalHash,
    surfaceSummaries: plan.surfaceSummaries,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const full = process.argv.includes("--full");
  const plan = await buildCatalogRecordWatchPlan();
  process.stdout.write(serializeJson(full ? plan : summary(plan)));
}
