import fs from "node:fs";
import { isIP } from "node:net";
import path from "node:path";

import { auditCatalogSourceCoverage } from "./catalog-source-audit-lib.mjs";
import {
  discoverMirroredPayloads,
  enumerateRows,
  isValidVerificationDate,
  publishedSectionsFromPayloads,
} from "./catalog-source-audit-support.mjs";

import {
  canonicalJson,
  exactKeys,
  isCanonicalIso,
  isHash,
  isNonBlank,
  isPlainObject,
  sha256Bytes,
  sha256Canonical,
} from "./catalog-maintenance-adapter-contracts.mjs";

export const CATALOG_COVERAGE_EXPORT_SCHEMA_VERSION = 5;
export const COVERAGE_UNIT_ID_PATTERN = /^(?:cu:[a-f0-9]{64}|claim:(?:app-store:[a-z0-9-]{2,96}|(?:product|competitor):[a-f0-9]{32}))$/;

const ROOT_KEYS = [
  "schemaVersion", "type", "contractVersion", "contractCanonicalHash",
  "contractBytesHash", "censusSchemaVersion", "censusCanonicalHash",
  "censusBytesHash", "inventoryHash", "coverageUnitCount", "coverageUnitHash",
  "factUnitCount", "factUnitHash", "deterministicUnitCount", "deterministicUnitHash",
  "derivedUnitCount", "derivedUnitHash", "replicaUnitCount", "replicaUnitHash",
  "roleCounts", "roleBindingHash", "assetUnitCount", "assetUnitHash",
  "evidenceSummary", "appSnapshotCommit", "promotedManifestBytesHash", "releaseId",
  "generatedAt", "surfaces", "exportCanonicalHash",
];
const SURFACE_KEYS = [
  "surfaceId", "classification", "coverageUnitCount", "coverageUnitHash",
  "coverageUnitIds", "factUnitCount", "factUnitHash", "factUnitIds",
  "deterministicUnitCount", "deterministicUnitHash", "deterministicUnitIds",
  "derivedUnitCount", "derivedUnitHash", "derivedUnitIds",
  "replicaUnitCount", "replicaUnitHash", "replicaUnitIds", "roleCounts",
  "roleBindingHash", "assetUnitCount", "assetUnitHash", "assetUnitIds",
  "evidenceSummary", "execution", "factSchema", "lifecycleSchema", "units",
];
const UNIT_KEYS = [
  "coverageUnitId", "role", "canonicalUnitId", "semanticIdentityHash",
  "valueHash", "state", "facts", "factValueHash", "lifecycle",
  "lifecycleValueHash", "sources", "assertions", "adapterProofRefs",
  "evidenceBindings", "evidenceDisposition", "automaticGuidanceEligible", "debt",
];
const SOURCE_KEYS = [
  "sourceId", "role", "registryId", "url", "documentRoles", "coveredPaths", "watcher",
];
const EVIDENCE_BINDING_KEYS = [
  "bindingId", "kind", "proofRef", "sourceUrl", "observedAt", "status",
  "contentHash", "coveredPaths",
];
const EVIDENCE_SUMMARY_KEYS = [
  "factUnitCount", "watchableUnitCount", "partialEvidenceUnitCount",
  "evidenceDebtUnitCount", "inaccessibleUnitCount", "safeServingUnitCount",
  "automaticGuidanceEligibleUnitCount", "historicalSemanticallyVerifiedUnitCount",
  "rawEvidenceVerifiedUnitCount",
];
const WATCHER_KEYS = ["domainPolicy", "fetchMode", "urls", "recipe", "boundFacts"];
const RECIPE_KEYS = ["minChars", "dropPatterns"];
const BOUND_FACT_KEYS = ["factId", "surface", "tokens", "verifiedAt"];
const ASSERTION_KEYS = [
  "path", "provenance", "validationMode", "sourceId", "locator",
  "valueHash", "proofRef", "derivationId", "extractor", "transformId",
];
const EXTRACTOR_KEYS = ["argument", "kind", "occurrence"];
const DEBT_KEYS = ["code", "path", "reason", "owner", "openedAt"];
const N_A_KEYS = [
  "disposition", "reasonCode", "reason", "coverageUnitId", "fieldPath",
  "proofRef", "owner", "reviewedBy", "approvedBy", "approvedAt",
  "reviewedAt", "expiresAt",
];
const N_A_REASON_CODES = new Set([
  "JURISDICTION_NOT_APPLICABLE",
  "PRODUCT_DOES_NOT_OFFER",
  "SOURCE_EXPLICITLY_NONE",
  "SOURCE_WITHHOLDS_FIELD",
]);
const SOURCE_ROLES = new Set(["official-primary", "primary", "secondary"]);
const SOURCE_TRANSFORMS = new Set(["boolean", "canonical-json", "exact-text", "normalized-text", "number"]);
const UNIT_ROLES = new Set([
  "ASSET",
  "CANONICAL_DETERMINISTIC",
  "CANONICAL_FACT",
  "DERIVED",
  "REPLICA",
]);
const UNIT_STATES = new Set([
  "deterministic", "watchable", "partial-evidence", "evidence-debt", "inaccessible",
]);
const EVIDENCE_DISPOSITIONS = new Set([
  "not-applicable", "unverified", "partial", "semantically-verified",
]);
const EVIDENCE_BINDING_STATUSES = new Set([
  "ACCESS_RESTRICTED", "FETCH_ERROR", "REACHABLE", "SEMANTICALLY_VERIFIED", "UNVERIFIED",
]);
const N_A_TTL_DAYS_BY_RISK = Object.freeze({ critical: 7, high: 14, medium: 30, low: 90 });
const DURABLE_PROOF_REF_PATTERN = /^(?:approval|artifact|source):[A-Za-z0-9][A-Za-z0-9._/-]{1,255}#[a-f0-9]{64}$/;

function push(errors, field, code) {
  errors.push(field + ":" + code);
}

function exact(value, keys, field, errors) {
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

function sortedUniqueStrings(values) {
  if (!Array.isArray(values)) return false;
  if (values.some((value) => !isNonBlank(value, 512))) return false;
  const sorted = [...values].sort();
  return new Set(values).size === values.length
    && values.every((value, index) => value === sorted[index]);
}

function isIsoDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = Date.parse(value + "T00:00:00.000Z");
  return Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 10) === value;
}

function strictHttpsUrl(value) {
  try {
    const url = new URL(value);
    const hostname = url.hostname.toLowerCase();
    const labelsValid = hostname.split(".").every((label) =>
      /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label));
    const reserved = hostname === "localhost"
      || hostname.endsWith(".localhost")
      || hostname.endsWith(".local")
      || hostname.endsWith(".invalid")
      || hostname.endsWith(".test")
      || hostname.endsWith(".example");
    return url.protocol === "https:"
      && !url.username
      && !url.password
      && !url.hash
      && !url.port
      && hostname.includes(".")
      && isIP(hostname) === 0
      && !reserved
      && labelsValid;
  } catch {
    return false;
  }
}

export function exactHostDomainPolicyForUrl(value) {
  if (!strictHttpsUrl(value)) throw new TypeError("safe HTTPS URL required for exact host policy");
  return "exact-host:" + new URL(value).hostname.toLowerCase();
}

function domainPolicyOwnsUrl(domainPolicy, value) {
  if (typeof domainPolicy !== "string" || !domainPolicy.startsWith("exact-host:")) return false;
  const declaredHost = domainPolicy.slice("exact-host:".length);
  if (!declaredHost || declaredHost !== declaredHost.toLowerCase()) return false;
  try {
    return strictHttpsUrl(value) && new URL(value).hostname.toLowerCase() === declaredHost;
  } catch {
    return false;
  }
}

function dottedValue(value, dottedPath) {
  let current = value;
  for (const segment of String(dottedPath).split(".")) {
    if (!isPlainObject(current) || !Object.hasOwn(current, segment)) return undefined;
    current = current[segment];
  }
  return current;
}

function looksNotApplicable(value) {
  return isPlainObject(value) && value.disposition === "not-applicable";
}

function validateNotApplicable(value, definition, context, field, errors) {
  if (!exact(value, N_A_KEYS, field, errors)) return;
  if (definition.allowNotApplicable !== true) push(errors, field, "NOT_APPLICABLE_FORBIDDEN");
  if (!N_A_REASON_CODES.has(value.reasonCode)) push(errors, field + ".reasonCode", "ENUM_REQUIRED");
  if (!isNonBlank(value.reason, 1024)) push(errors, field + ".reason", "INVALID");
  if (value.coverageUnitId !== context.coverageUnitId) push(errors, field + ".coverageUnitId", "UNIT_BINDING_MISMATCH");
  if (value.fieldPath !== context.fieldPath) push(errors, field + ".fieldPath", "FIELD_BINDING_MISMATCH");
  if (!DURABLE_PROOF_REF_PATTERN.test(value.proofRef || "")) push(errors, field + ".proofRef", "DURABLE_HASHED_PROOF_REQUIRED");
  if (![value.owner, value.reviewedBy, value.approvedBy].every((role) => isNonBlank(role, 192))
    || new Set([value.owner, value.reviewedBy, value.approvedBy]).size !== 3) {
    push(errors, field, "SEPARATE_OWNER_REVIEWER_APPROVER_REQUIRED");
  }
  for (const key of ["approvedAt", "reviewedAt", "expiresAt"]) {
    if (!isIsoDate(value[key])) push(errors, field + "." + key, "ISO_DATE_REQUIRED");
  }
  const approved = Date.parse(String(value.approvedAt) + "T00:00:00.000Z");
  const reviewed = Date.parse(String(value.reviewedAt) + "T00:00:00.000Z");
  const expires = Date.parse(String(value.expiresAt) + "T00:00:00.000Z");
  const reference = Date.parse(String(context.asOf).slice(0, 10) + "T00:00:00.000Z");
  if (Number.isFinite(approved) && Number.isFinite(reviewed) && approved > reviewed) push(errors, field, "APPROVAL_AFTER_REVIEW");
  if (Number.isFinite(reviewed) && Number.isFinite(reference) && reviewed > reference) push(errors, field, "FUTURE_REVIEW");
  if (Number.isFinite(approved) && Number.isFinite(reference) && approved > reference) push(errors, field, "FUTURE_APPROVAL");
  if (Number.isFinite(expires) && Number.isFinite(reference) && expires <= reference) push(errors, field, "EXPIRED");
  const ttlDays = N_A_TTL_DAYS_BY_RISK[context.risk] || 30;
  if (Number.isFinite(approved) && Number.isFinite(expires)
    && (expires <= approved || (expires - approved) / 86_400_000 > ttlDays)) {
    push(errors, field, "TTL_EXCEEDS_" + ttlDays + "_DAYS");
  }
}

function validateConstraints(value, definition, field, errors) {
  const constraints = definition.constraints;
  if (!isPlainObject(constraints)) return;
  if (constraints.enum && !constraints.enum.includes(value)) push(errors, field, "ENUM_DOMAIN_MISMATCH");
  if (constraints.pattern && (typeof value !== "string" || !new RegExp(constraints.pattern).test(value))) {
    push(errors, field, "PATTERN_MISMATCH");
  }
  if (constraints.hostnamePattern && (
    typeof value !== "string"
    || !strictHttpsUrl(value)
    || !new RegExp(constraints.hostnamePattern).test(new URL(value).hostname.toLowerCase())
  )) push(errors, field, "HOSTNAME_DOMAIN_MISMATCH");
  if (definition.type === "string-array" && Array.isArray(value)) {
    if (value.length < constraints.minItems || value.length > constraints.maxItems) push(errors, field, "ARRAY_CARDINALITY_MISMATCH");
    if (value.some((item) => !new RegExp(constraints.itemPattern).test(item))) push(errors, field, "ARRAY_ITEM_PATTERN_MISMATCH");
  }
}

function validateTypedValue(value, definition, context, field, errors) {
  if (looksNotApplicable(value)) {
    validateNotApplicable(value, definition, context, field, errors);
    return;
  }
  const valid = definition.type === "string"
    ? isNonBlank(value, 4096)
    : definition.type === "number"
      ? typeof value === "number" && Number.isFinite(value)
      : definition.type === "integer"
        ? Number.isSafeInteger(value)
        : definition.type === "boolean"
          ? typeof value === "boolean"
          : definition.type === "iso-date"
            ? isIsoDate(value)
            : definition.type === "iso-datetime"
              ? isCanonicalIso(value)
              : definition.type === "iso-temporal"
                ? isIsoDate(value) || isCanonicalIso(value)
                : definition.type === "https-url"
                  ? strictHttpsUrl(value)
                  : definition.type === "string-array"
                    ? sortedUniqueStrings(value)
                    : definition.type === "object"
                      ? isPlainObject(value) && Object.keys(value).length > 0
                      : false;
  if (!valid) push(errors, field, "TYPE_" + String(definition.type).toUpperCase().replaceAll("-", "_") + "_REQUIRED");
  else validateConstraints(value, definition, field, errors);
}

function relationValues(facts, relation) {
  return relation.fields.map((path) => dottedValue(facts, path));
}

function allNotApplicable(values) {
  return values.length > 0 && values.every(looksNotApplicable);
}

function anyNotApplicable(values) {
  return values.some(looksNotApplicable);
}

function validateRelation(relation, facts, asOf, field, errors) {
  const values = relationValues(facts, relation);
  if (values.some((value) => value === undefined)) {
    push(errors, field, "FIELD_MISSING");
    return;
  }
  if (relation.operator === "amount-denomination-pair") {
    const valid = allNotApplicable(values)
      || (!anyNotApplicable(values) && typeof values[0] === "number" && Number.isFinite(values[0]) && isNonBlank(values[1], 96));
    if (!valid) push(errors, field, "AMOUNT_DENOMINATION_PAIR_INVALID");
  } else if (relation.operator === "spend-window-pair") {
    const valid = allNotApplicable(values)
      || (!anyNotApplicable(values) && typeof values[0] === "number" && values[0] >= 0 && Number.isSafeInteger(values[1]) && values[1] > 0);
    if (!valid) push(errors, field, "SPEND_WINDOW_PAIR_INVALID");
  } else if (relation.operator === "positive" || relation.operator === "nonnegative") {
    const actual = values.filter((value) => !looksNotApplicable(value));
    const invalidNumber = relation.operator === "positive"
      ? (value) => typeof value !== "number" || !Number.isFinite(value) || value <= 0
      : (value) => typeof value !== "number" || !Number.isFinite(value) || value < 0;
    if (actual.some(invalidNumber)) {
      push(errors, field, relation.operator === "positive" ? "POSITIVE_REQUIRED" : "NONNEGATIVE_REQUIRED");
    }
  } else if (relation.operator === "min-less-than-max") {
    if (!allNotApplicable(values) && (anyNotApplicable(values)
      || typeof values[0] !== "number" || typeof values[1] !== "number" || values[0] > values[1])) {
      push(errors, field, "RANGE_INVALID");
    }
  } else if (relation.operator === "ordered-if-present") {
    if (!allNotApplicable(values) && (anyNotApplicable(values) || String(values[0]) > String(values[1]))) {
      push(errors, field, "ORDER_INVALID");
    }
  } else if (relation.operator === "active-window-consistency") {
    const [start, end, status] = values;
    if (!looksNotApplicable(start) && !looksNotApplicable(end) && String(start) > String(end)) {
      push(errors, field, "WINDOW_ORDER_INVALID");
    }
    const asOfDate = String(asOf).slice(0, 10);
    if (status === "active" && !looksNotApplicable(end) && end < asOfDate) push(errors, field, "EXPIRED_CANNOT_BE_ACTIVE");
    if (status === "expired" && !looksNotApplicable(end) && end >= asOfDate) push(errors, field, "FUTURE_CANNOT_BE_EXPIRED");
  } else if (relation.operator === "public-targeting-consistency") {
    const [visibility, targeting, audience, channel] = values.map((value) => String(value).toLowerCase());
    const targeted = /target|prequal|invite|selected|cardmember-only/.test(targeting + " " + audience + " " + channel);
    if (visibility === "public" && targeted) push(errors, field, "TARGETED_CANNOT_BE_PUBLIC");
    if (visibility !== "public" && !targeted) push(errors, field, "NONPUBLIC_TARGETING_REQUIRED");
  } else if (relation.operator === "unique-array") {
    if (!allNotApplicable(values) && (!Array.isArray(values[0]) || !sortedUniqueStrings(values[0]))) {
      push(errors, field, "SORTED_UNIQUE_ARRAY_REQUIRED");
    }
  } else if (relation.operator === "percentage-range") {
    if (!allNotApplicable(values) && (typeof values[0] !== "number" || values[0] < 0 || values[0] > 100)) {
      push(errors, field, "PERCENTAGE_RANGE_INVALID");
    }
  } else if (relation.operator === "nonempty-object") {
    if (!allNotApplicable(values) && (!isPlainObject(values[0]) || Object.keys(values[0]).length < 1)) {
      push(errors, field, "NONEMPTY_OBJECT_REQUIRED");
    }
  } else if (relation.operator === "value-hash-match") {
    if (looksNotApplicable(values[0]) || values[1] !== sha256Canonical(values[0])) push(errors, field, "VALUE_HASH_MISMATCH");
  } else if (relation.operator === "canonical-truth-reference") {
    if (!isNonBlank(values[0], 96) || !COVERAGE_UNIT_ID_PATTERN.test(values[1] || "")) {
      push(errors, field, "CANONICAL_TRUTH_REFERENCE_INVALID");
    }
  } else if (relation.operator === "coverage-unit-reference") {
    if (!COVERAGE_UNIT_ID_PATTERN.test(values[0] || "")) push(errors, field, "COVERAGE_UNIT_REFERENCE_INVALID");
  }
}

function validateWatcher(watcher, sourceUrl, unitState, field, errors) {
  if (watcher === null) return;
  if (!exact(watcher, WATCHER_KEYS, field, errors)) return;
  if (!isNonBlank(watcher.domainPolicy, 253)) {
    push(errors, field + ".domainPolicy", "INVALID");
  } else if (!domainPolicyOwnsUrl(watcher.domainPolicy, sourceUrl)) {
    push(errors, field + ".domainPolicy", "SOURCE_HOST_OWNERSHIP_MISMATCH");
  }
  if (!["bytes", "http", "rendered"].includes(watcher.fetchMode)) push(errors, field + ".fetchMode", "INVALID");
  if (!sortedUniqueStrings(watcher.urls) || watcher.urls.some((url) => !strictHttpsUrl(url))) {
    push(errors, field + ".urls", "SORTED_UNIQUE_SAFE_HTTPS_REQUIRED");
  } else {
    if (!watcher.urls.includes(sourceUrl)) push(errors, field + ".urls", "SOURCE_URL_REQUIRED");
    if (watcher.urls.some((url) => !domainPolicyOwnsUrl(watcher.domainPolicy, url))) {
      push(errors, field + ".urls", "DOMAIN_POLICY_HOST_BYPASS");
    }
  }
  if (exact(watcher.recipe, RECIPE_KEYS, field + ".recipe", errors)) {
    if (!Number.isSafeInteger(watcher.recipe.minChars) || watcher.recipe.minChars < 1) {
      push(errors, field + ".recipe.minChars", "POSITIVE_INTEGER_REQUIRED");
    }
    if (!Array.isArray(watcher.recipe.dropPatterns)
      || new Set(watcher.recipe.dropPatterns).size !== watcher.recipe.dropPatterns.length
      || watcher.recipe.dropPatterns.some((pattern) => !isNonBlank(pattern, 512))) {
      push(errors, field + ".recipe.dropPatterns", "UNIQUE_STRING_ARRAY_REQUIRED");
    }
  }
  if (!Array.isArray(watcher.boundFacts) || watcher.boundFacts.length < 1) {
    push(errors, field + ".boundFacts", "NONEMPTY_ARRAY_REQUIRED");
  } else {
    const ids = new Set();
    watcher.boundFacts.forEach((row, index) => {
      const rowField = field + ".boundFacts[" + index + "]";
      if (!exact(row, BOUND_FACT_KEYS, rowField, errors)) return;
      if (!isNonBlank(row.factId, 192) || ids.has(row.factId)) push(errors, rowField + ".factId", "INVALID_OR_DUPLICATE");
      ids.add(row.factId);
      if (!isNonBlank(row.surface, 96)) push(errors, rowField + ".surface", "INVALID");
      if (!sortedUniqueStrings(row.tokens) || row.tokens.length < 1) push(errors, rowField + ".tokens", "SORTED_UNIQUE_NONEMPTY_REQUIRED");
      const dateValid = isIsoDate(row.verifiedAt);
      if (!dateValid && !(["partial-evidence", "evidence-debt", "inaccessible", "deterministic"].includes(unitState) && row.verifiedAt === null)) {
        push(errors, rowField + ".verifiedAt", "ISO_DATE_OR_OBSERVATION_NULL_REQUIRED");
      }
    });
  }
}

function expectedAssertionDefinitions(surface) {
  const facts = (surface.factSchema?.requiredFactFields || []).map((definition) => ({
    assertionPath: "facts." + definition.path,
    valuePath: definition.path,
    container: "facts",
    ...definition,
  }));
  const lifecycle = (surface.lifecycleSchema || []).map((definition) => ({
    assertionPath: "lifecycle." + definition.path,
    valuePath: definition.path,
    container: "lifecycle",
    ...definition,
  }));
  return [...facts, ...lifecycle].sort((left, right) => left.assertionPath.localeCompare(right.assertionPath));
}

function expectedEvidencePaths(surface) {
  return expectedAssertionDefinitions(surface).map((definition) => definition.assertionPath);
}

function validateEvidenceBindings(surface, unit, field, errors) {
  if (!Array.isArray(unit.evidenceBindings)) {
    push(errors, field + ".evidenceBindings", "ARRAY_REQUIRED");
    return;
  }
  const allowedPaths = new Set(expectedEvidencePaths(surface));
  const bindingIds = new Set();
  let priorBindingId = "";
  for (const [index, binding] of unit.evidenceBindings.entries()) {
    const bindingField = field + ".evidenceBindings[" + index + "]";
    if (!exact(binding, EVIDENCE_BINDING_KEYS, bindingField, errors)) continue;
    if (!isNonBlank(binding.bindingId, 192) || bindingIds.has(binding.bindingId)) {
      push(errors, bindingField + ".bindingId", "INVALID_OR_DUPLICATE");
    }
    if (binding.bindingId < priorBindingId) push(errors, field + ".evidenceBindings", "SORTED_BY_BINDING_ID_REQUIRED");
    priorBindingId = binding.bindingId;
    bindingIds.add(binding.bindingId);
    if (!/^[a-z][a-z0-9-]{1,63}$/.test(binding.kind || "")) push(errors, bindingField + ".kind", "INVALID");
    if (!DURABLE_PROOF_REF_PATTERN.test(binding.proofRef || "")) push(errors, bindingField + ".proofRef", "DURABLE_HASHED_PROOF_REQUIRED");
    if (binding.sourceUrl !== null && !strictHttpsUrl(binding.sourceUrl)) push(errors, bindingField + ".sourceUrl", "SAFE_HTTPS_OR_NULL_REQUIRED");
    if (binding.observedAt !== null && !isCanonicalIso(binding.observedAt)) push(errors, bindingField + ".observedAt", "CANONICAL_ISO_OR_NULL_REQUIRED");
    if (!EVIDENCE_BINDING_STATUSES.has(binding.status)) push(errors, bindingField + ".status", "INVALID");
    if (!isHash(binding.contentHash)) push(errors, bindingField + ".contentHash", "SHA256_REQUIRED");
    if (!sortedUniqueStrings(binding.coveredPaths)
      || binding.coveredPaths.some((path) => !allowedPaths.has(path))) {
      push(errors, bindingField + ".coveredPaths", "SORTED_DECLARED_EVIDENCE_PATHS_REQUIRED");
    }
  }
  const boundProofRefs = [...new Set(unit.evidenceBindings.map((binding) => binding?.proofRef).filter(Boolean))].sort();
  if (canonicalJson(boundProofRefs) !== canonicalJson(unit.adapterProofRefs)) {
    push(errors, field + ".adapterProofRefs", "EXACT_EVIDENCE_BINDING_PROOFS_REQUIRED");
  }
}

function validateEvidenceDebtClosure(surface, unit, field, errors) {
  const debt = Array.isArray(unit.debt) ? unit.debt : [];
  const debtPaths = new Set(debt.map((entry) => entry?.path).filter((value) => value !== null));
  for (const path of expectedEvidencePaths(surface)) {
    if (!debtPaths.has(path)) push(errors, field + ".debt", "MISSING_PATH_" + path);
  }
}

function validateSourceDocumentPolicy(surface, unit, field, errors) {
  const modeledPaths = new Set(expectedEvidencePaths(surface));
  const roleRequirements = Array.isArray(surface?.sources?.roleRequirements)
    ? surface.sources.roleRequirements
    : [];
  for (const [index, requirement] of roleRequirements.entries()) {
    const requirementField = field + ".sources.roleRequirements[" + index + "]";
    if (!isPlainObject(requirement)) {
      push(errors, requirementField, "OBJECT_REQUIRED");
      continue;
    }
    const exactRequiredPaths = Array.isArray(requirement.requiredPaths) ? requirement.requiredPaths : [];
    const exactConditionalPaths = Array.isArray(requirement.requiredWhenModeledPaths)
      ? requirement.requiredWhenModeledPaths.filter((path) => modeledPaths.has(path))
      : [];
    const roleIsRequired = (Array.isArray(requirement.requiredFor) && requirement.requiredFor.length > 0)
      || exactRequiredPaths.length > 0
      || exactConditionalPaths.length > 0;
    if (!roleIsRequired) continue;
    const roleSources = (Array.isArray(unit.sources) ? unit.sources : [])
      .filter((source) => isPlainObject(source)
        && Array.isArray(source.documentRoles)
        && source.documentRoles.includes(requirement.role));
    if (roleSources.length < 1) {
      push(errors, requirementField, "DOCUMENT_ROLE_REQUIRED");
      continue;
    }
    const covered = new Set(roleSources.flatMap((source) =>
      Array.isArray(source.coveredPaths) ? source.coveredPaths : []));
    for (const path of [...exactRequiredPaths, ...exactConditionalPaths]) {
      if (!covered.has(path)) push(errors, requirementField, "REQUIRED_PATH_UNCOVERED_" + path);
    }
  }
}

function hasCompleteTypedReceiptPaths(unit, surface) {
  const requiredPaths = expectedEvidencePaths(surface);
  if (requiredPaths.length < 1 || !Array.isArray(unit.evidenceBindings)) return false;
  const receiptPaths = new Set(unit.evidenceBindings
    .filter((binding) => isPlainObject(binding)
      && binding.status === "SEMANTICALLY_VERIFIED"
      && Array.isArray(binding.coveredPaths))
    .flatMap((binding) => binding.coveredPaths));
  return requiredPaths.every((path) => receiptPaths.has(path));
}

export function isCatalogCoverageRecordRawEvidenceVerified({ surface, record: unit, asOf }) {
  return unit.state === "watchable"
    && unit.evidenceDisposition === "semantically-verified"
    && unit.automaticGuidanceEligible === true
    && Array.isArray(unit.debt)
    && unit.debt.length === 0
    && isPlainObject(surface)
    && surface.classification === "external"
    && hasCompleteTypedReceiptPaths(unit, surface)
    && isCanonicalIso(asOf)
    && validateCatalogCoverageRecord({ surface, record: unit, asOf }).length === 0;
}

function catalogEvidenceSummary(units, { surface = null, asOf = null } = {}) {
  const facts = (Array.isArray(units) ? units : [])
    .filter((unit) => isPlainObject(unit) && unit.role === "CANONICAL_FACT");
  return {
    factUnitCount: facts.length,
    watchableUnitCount: facts.filter((unit) => unit.state === "watchable").length,
    partialEvidenceUnitCount: facts.filter((unit) => unit.state === "partial-evidence").length,
    evidenceDebtUnitCount: facts.filter((unit) => unit.state === "evidence-debt").length,
    inaccessibleUnitCount: facts.filter((unit) => unit.state === "inaccessible").length,
    safeServingUnitCount: facts.filter((unit) =>
      unit.state === "watchable" || unit.automaticGuidanceEligible === false).length,
    automaticGuidanceEligibleUnitCount: facts.filter((unit) => unit.automaticGuidanceEligible === true).length,
    historicalSemanticallyVerifiedUnitCount: facts
      .filter((unit) => unit.evidenceDisposition === "semantically-verified").length,
    rawEvidenceVerifiedUnitCount: facts
      .filter((unit) => isCatalogCoverageRecordRawEvidenceVerified({ surface, record: unit, asOf })).length,
  };
}

function combineEvidenceSummaries(summaries) {
  return Object.fromEntries(EVIDENCE_SUMMARY_KEYS.map((key) => [
    key,
    summaries.reduce((total, summary) => total + (Number.isSafeInteger(summary?.[key]) ? summary[key] : 0), 0),
  ]));
}

function validateEvidenceSummaryValue(value, expected, field, errors) {
  if (!exact(value, EVIDENCE_SUMMARY_KEYS, field, errors)) return;
  if (canonicalJson(value) !== canonicalJson(expected)) push(errors, field, "CONTENT_MISMATCH");
}

function validateEvidenceSummary(value, units, field, errors, context = {}) {
  validateEvidenceSummaryValue(value, catalogEvidenceSummary(units, context), field, errors);
}

function validateAssertions(surface, unit, sourceIds, field, errors) {
  if (!Array.isArray(unit.assertions)) {
    push(errors, field + ".assertions", "ARRAY_REQUIRED");
    return;
  }
  const expected = expectedAssertionDefinitions(surface);
  const actual = [...unit.assertions].sort((left, right) => String(left?.path || "").localeCompare(String(right?.path || "")));
  if (actual.length !== expected.length) push(errors, field + ".assertions", "EXACT_FIELD_COVERAGE_REQUIRED");
  const seen = new Set();
  actual.forEach((assertion, index) => {
    const assertionField = field + ".assertions[" + index + "]";
    if (!exact(assertion, ASSERTION_KEYS, assertionField, errors)) return;
    if (seen.has(assertion.path)) push(errors, assertionField + ".path", "DUPLICATE");
    seen.add(assertion.path);
    const definition = expected.find((candidate) => candidate.assertionPath === assertion.path);
    if (!definition) {
      push(errors, assertionField + ".path", "UNDECLARED");
      return;
    }
    if (assertion.provenance !== definition.provenance || assertion.validationMode !== definition.validationMode) {
      push(errors, assertionField, "PROVENANCE_POLICY_MISMATCH");
    }
    const container = definition.container === "facts" ? unit.facts : unit.lifecycle;
    const value = dottedValue(container, definition.valuePath);
    if (value === undefined || assertion.valueHash !== sha256Canonical(value)) push(errors, assertionField + ".valueHash", "VALUE_MISMATCH");
    if (assertion.provenance === "source-content") {
      if (!sourceIds.has(assertion.sourceId) || !isNonBlank(assertion.locator, 2048)) push(errors, assertionField, "SOURCE_LOCATOR_REQUIRED");
      if (assertion.proofRef !== null || assertion.derivationId !== null) push(errors, assertionField, "SOURCE_FIELDS_ONLY");
      if (!exact(assertion.extractor, EXTRACTOR_KEYS, assertionField + ".extractor", errors)) {
        push(errors, assertionField + ".extractor", "EXACT_EXTRACTOR_REQUIRED");
      } else {
        if (assertion.extractor.kind !== "literal") push(errors, assertionField + ".extractor.kind", "LITERAL_REQUIRED");
        if (!isNonBlank(assertion.extractor.argument, 4096)) push(errors, assertionField + ".extractor.argument", "INVALID");
        if (!Number.isSafeInteger(assertion.extractor.occurrence) || assertion.extractor.occurrence < 0) {
          push(errors, assertionField + ".extractor.occurrence", "NONNEGATIVE_INTEGER_REQUIRED");
        }
      }
      if (!SOURCE_TRANSFORMS.has(assertion.transformId)) push(errors, assertionField + ".transformId", "ENUM_REQUIRED");
    } else if (assertion.provenance === "registry-url") {
      if (!sourceIds.has(assertion.sourceId) || assertion.locator !== null) push(errors, assertionField, "REGISTRY_SOURCE_REQUIRED");
      if (assertion.proofRef !== null || assertion.derivationId !== null || assertion.extractor !== null || assertion.transformId !== null) {
        push(errors, assertionField, "REGISTRY_FIELDS_ONLY");
      }
    } else if (assertion.provenance === "evidence-metadata") {
      if (!DURABLE_PROOF_REF_PATTERN.test(assertion.proofRef || "") || assertion.locator !== null || assertion.derivationId !== null
        || assertion.extractor !== null || assertion.transformId !== null) push(errors, assertionField, "EVIDENCE_PROOF_REQUIRED");
    } else if (assertion.provenance === "deterministic-derived") {
      if (!isNonBlank(assertion.derivationId, 192) || assertion.sourceId !== null || assertion.locator !== null || assertion.proofRef !== null
        || assertion.extractor !== null || assertion.transformId !== null) {
        push(errors, assertionField, "DERIVATION_REQUIRED");
      }
    } else if (assertion.provenance === "business-approval") {
      if (!DURABLE_PROOF_REF_PATTERN.test(assertion.proofRef || "") || assertion.sourceId !== null || assertion.locator !== null || assertion.derivationId !== null
        || assertion.extractor !== null || assertion.transformId !== null) {
        push(errors, assertionField, "APPROVAL_PROOF_REQUIRED");
      }
    }
  });
}

function watcherTokens(assertion) {
  const raw = [assertion.locator, assertion.extractor?.argument]
    .filter(Boolean)
    .join(" ")
    .toLowerCase()
    .match(/[a-z0-9][a-z0-9._:/%-]{1,63}/g) || [];
  return [...new Set(raw)].sort();
}

function validateWatcherBindings(surface, unit, asOf, field, errors) {
  const assertions = Array.isArray(unit.assertions) ? unit.assertions : [];
  const sources = Array.isArray(unit.sources) ? unit.sources : [];
  for (const [sourceIndex, source] of sources.entries()) {
    if (!isPlainObject(source)) continue;
    const sourceField = field + ".sources[" + sourceIndex + "]";
    const sourceAssertions = assertions
      .filter((assertion) => isPlainObject(assertion)
        && assertion.sourceId === source.sourceId
        && ["source-content", "registry-url"].includes(assertion.provenance))
      .sort((left, right) => left.path.localeCompare(right.path));
    const sourceAssertionPaths = sourceAssertions.map((assertion) => assertion.path).sort();
    if (canonicalJson(source.coveredPaths) !== canonicalJson(sourceAssertionPaths)) {
      push(errors, sourceField + ".coveredPaths", "EXACT_SOURCE_ASSERTION_PATHS_REQUIRED");
    }
    const primary = ["official-primary", "primary"].includes(source.role);
    if (surface.classification === "external" && primary && source.watcher === null) {
      push(errors, sourceField + ".watcher", "EXTERNAL_PRIMARY_WATCHER_REQUIRED");
      continue;
    }
    if (source.watcher === null) continue;
    if (!isPlainObject(source.watcher)
      || !Array.isArray(source.watcher.urls)
      || !Array.isArray(source.watcher.boundFacts)) {
      continue;
    }
    if (!source.watcher.urls.includes(source.url)) push(errors, sourceField + ".watcher.urls", "SOURCE_URL_REQUIRED");
    const rows = source.watcher.boundFacts
      .filter(isPlainObject)
      .sort((left, right) => String(left.factId || "").localeCompare(String(right.factId || "")));
    if (rows.length !== sourceAssertions.length || rows.length < 1) {
      push(errors, sourceField + ".watcher.boundFacts", "EXACT_ASSERTION_BINDING_REQUIRED");
      continue;
    }
    rows.forEach((row, index) => {
      const assertion = sourceAssertions[index];
      const rowField = sourceField + ".watcher.boundFacts[" + index + "]";
      if (!assertion || row.factId !== assertion.path || row.surface !== surface.id) {
        push(errors, rowField, "FACT_ASSERTION_BINDING_MISMATCH");
        return;
      }
      const expectedTokens = watcherTokens(assertion);
      if (canonicalJson(row.tokens) !== canonicalJson(expectedTokens) || expectedTokens.length < 1) {
        push(errors, rowField + ".tokens", "EXACT_NONEMPTY_ASSERTION_TOKENS_REQUIRED");
      }
      const verified = Date.parse(String(row.verifiedAt) + "T00:00:00.000Z");
      const reference = Date.parse(String(asOf).slice(0, 10) + "T00:00:00.000Z");
      if (!Number.isFinite(verified) || verified > reference) push(errors, rowField + ".verifiedAt", "FUTURE_OR_INVALID");
      const maxDays = surface.freshness?.tightDays || 1;
      if (Number.isFinite(verified) && Number.isFinite(reference) && (reference - verified) / 86_400_000 > maxDays) {
        push(errors, rowField + ".verifiedAt", "STALE_FOR_SURFACE_SLA");
      }
    });
  }
}

function validateDeclaredFieldClosure(facts, definitions, field, errors) {
  const terminalObjects = new Set(definitions.filter((definition) => definition.type === "object").map((definition) => definition.path));
  const declared = new Set(definitions.map((definition) => definition.path));
  function visit(value, prefix) {
    if (terminalObjects.has(prefix) || looksNotApplicable(value)) return;
    if (!isPlainObject(value)) return;
    for (const [key, child] of Object.entries(value)) {
      const next = prefix ? prefix + "." + key : key;
      const known = declared.has(next) || [...declared].some((path) => path.startsWith(next + "."));
      if (!known) push(errors, field + "." + next, "UNDECLARED_FACT_PATH");
      else visit(child, next);
    }
  }
  visit(facts, "");
}

export function coverageUnitHash(ids) {
  if (!sortedUniqueStrings(ids) || ids.some((id) => !COVERAGE_UNIT_ID_PATTERN.test(id))) {
    throw new TypeError("coverage unit IDs must be sorted, unique cu: SHA-256 identifiers");
  }
  return sha256Canonical(ids);
}

export function validateCatalogCoverageRecord({ surface, record, asOf }) {
  const errors = [];
  const field = String(surface?.id || "surface") + ".unit";
  if (!exact(record, UNIT_KEYS, field, errors)) return errors;
  if (!COVERAGE_UNIT_ID_PATTERN.test(record.coverageUnitId || "")) push(errors, field + ".coverageUnitId", "INVALID");
  if (!UNIT_ROLES.has(record.role)) push(errors, field + ".role", "INVALID");
  if (!isHash(record.semanticIdentityHash) || !isHash(record.valueHash)) push(errors, field, "SEMANTIC_IDENTITY_AND_VALUE_HASH_REQUIRED");
  if (record.role === "CANONICAL_FACT") {
    if (record.canonicalUnitId !== record.coverageUnitId) push(errors, field + ".canonicalUnitId", "SELF_BINDING_REQUIRED");
  } else if (record.role === "CANONICAL_DETERMINISTIC") {
    if (record.canonicalUnitId !== record.coverageUnitId) push(errors, field + ".canonicalUnitId", "SELF_BINDING_REQUIRED");
  } else if (record.role === "REPLICA") {
    if (!COVERAGE_UNIT_ID_PATTERN.test(record.canonicalUnitId || "")
      || record.canonicalUnitId === record.coverageUnitId) push(errors, field + ".canonicalUnitId", "DISTINCT_CANONICAL_TARGET_REQUIRED");
  } else if (record.canonicalUnitId !== null) {
    push(errors, field + ".canonicalUnitId", "NULL_REQUIRED");
  }
  if (!UNIT_STATES.has(record.state)) push(errors, field + ".state", "INVALID");
  const normalizedSources = Array.isArray(record.sources) ? record.sources : [];
  const normalizedAssertions = Array.isArray(record.assertions) ? record.assertions : [];
  const normalizedProofRefs = Array.isArray(record.adapterProofRefs) ? record.adapterProofRefs : [];
  const normalizedBindings = Array.isArray(record.evidenceBindings) ? record.evidenceBindings : [];
  const normalizedDebt = Array.isArray(record.debt) ? record.debt : [];
  if (!Array.isArray(record.sources)) {
    push(errors, field + ".sources", "ARRAY_REQUIRED");
  }
  const sourceIds = new Set();
  for (const [index, source] of normalizedSources.entries()) {
    const sourceField = field + ".sources[" + index + "]";
    if (!exact(source, SOURCE_KEYS, sourceField, errors)) continue;
    if (!isNonBlank(source.sourceId, 192) || sourceIds.has(source.sourceId)) push(errors, sourceField + ".sourceId", "INVALID_OR_DUPLICATE");
    sourceIds.add(source.sourceId);
    if (!SOURCE_ROLES.has(source.role)) push(errors, sourceField + ".role", "INVALID");
    if (!isNonBlank(source.registryId, 192)) push(errors, sourceField + ".registryId", "INVALID");
    if (!strictHttpsUrl(source.url)) push(errors, sourceField + ".url", "SAFE_HTTPS_REQUIRED");
    if (!sortedUniqueStrings(source.documentRoles)
      || source.documentRoles.some((role) => !/^[A-Z][A-Z0-9_]*$/.test(role))) {
      push(errors, sourceField + ".documentRoles", "SORTED_DOCUMENT_ROLE_ARRAY_REQUIRED");
    }
    const allowedEvidencePaths = new Set(expectedEvidencePaths(surface));
    if (!sortedUniqueStrings(source.coveredPaths)
      || source.coveredPaths.some((path) => !allowedEvidencePaths.has(path))) {
      push(errors, sourceField + ".coveredPaths", "SORTED_DECLARED_EVIDENCE_PATHS_REQUIRED");
    }
    validateWatcher(source.watcher, source.url, record.state, sourceField + ".watcher", errors);
  }
  if (record.facts !== null) {
    if (!isPlainObject(record.facts) || record.factValueHash !== sha256Canonical(record.facts)) push(errors, field + ".factValueHash", "CONTENT_HASH_MISMATCH");
    const factDefinitions = surface?.factSchema?.requiredFactFields || [];
    validateDeclaredFieldClosure(record.facts, factDefinitions, field + ".facts", errors);
    for (const definition of factDefinitions) {
      const value = dottedValue(record.facts, definition.path);
      if (value === undefined) push(errors, field + ".facts." + definition.path, "REQUIRED");
      else validateTypedValue(value, definition, {
        asOf,
        coverageUnitId: record.coverageUnitId,
        fieldPath: definition.path,
        risk: surface?.risk,
      }, field + ".facts." + definition.path, errors);
    }
    for (const [index, relation] of (surface?.factSchema?.relations || []).entries()) {
      validateRelation(relation, record.facts, asOf, field + ".relations[" + index + "]", errors);
    }
  } else if (record.factValueHash !== null) {
    push(errors, field + ".factValueHash", "NULL_REQUIRED");
  }
  if (record.lifecycle !== null) {
    if (!isPlainObject(record.lifecycle) || record.lifecycleValueHash !== sha256Canonical(record.lifecycle)) {
      push(errors, field + ".lifecycleValueHash", "CONTENT_HASH_MISMATCH");
    }
    for (const definition of surface?.lifecycleSchema || []) {
      const value = dottedValue(record.lifecycle, definition.path);
      if (value === undefined) push(errors, field + ".lifecycle." + definition.path, "REQUIRED");
      else {
        validateTypedValue(value, { ...definition, allowNotApplicable: false }, {
          asOf,
          coverageUnitId: record.coverageUnitId,
          fieldPath: definition.path,
          risk: surface?.risk,
        }, field + ".lifecycle." + definition.path, errors);
        if (/(?:approved|observed|reviewed|verified|storefrontVerified)At$/i.test(definition.path)
          && Date.parse(String(value)) > Date.parse(String(asOf))) {
          push(errors, field + ".lifecycle." + definition.path, "FUTURE_METADATA_FORBIDDEN");
        }
      }
    }
  } else if (record.lifecycleValueHash !== null) {
    push(errors, field + ".lifecycleValueHash", "NULL_REQUIRED");
  }
  if (!sortedUniqueStrings(record.adapterProofRefs)
    || normalizedProofRefs.some((ref) => !DURABLE_PROOF_REF_PATTERN.test(ref))) {
    push(errors, field + ".adapterProofRefs", "SORTED_UNIQUE_DURABLE_PROOF_ARRAY_REQUIRED");
  }
  if (!EVIDENCE_DISPOSITIONS.has(record.evidenceDisposition)) {
    push(errors, field + ".evidenceDisposition", "INVALID");
  }
  if (typeof record.automaticGuidanceEligible !== "boolean") {
    push(errors, field + ".automaticGuidanceEligible", "BOOLEAN_REQUIRED");
  }
  if (!Array.isArray(record.assertions)) push(errors, field + ".assertions", "ARRAY_REQUIRED");
  validateEvidenceBindings(surface, record, field, errors);
  if (!Array.isArray(record.debt)) {
    push(errors, field + ".debt", "ARRAY_REQUIRED");
  } else {
    record.debt.forEach((debt, index) => {
      const debtField = field + ".debt[" + index + "]";
      if (!exact(debt, DEBT_KEYS, debtField, errors)) return;
      if (!/^[A-Z][A-Z0-9_]*$/.test(debt.code || "")) push(errors, debtField + ".code", "INVALID");
      if (debt.path !== null && !isNonBlank(debt.path, 256)) push(errors, debtField + ".path", "INVALID");
      if (!isNonBlank(debt.reason, 1024) || !isNonBlank(debt.owner, 192)) push(errors, debtField, "REASON_AND_OWNER_REQUIRED");
      if (!isCanonicalIso(debt.openedAt)) push(errors, debtField + ".openedAt", "CANONICAL_ISO_REQUIRED");
    });
  }
  if (record.state === "deterministic") {
    if (record.role === "CANONICAL_FACT") push(errors, field + ".role", "CANONICAL_FACT_CANNOT_BYPASS_TYPED_PROOF");
    if (normalizedDebt.length > 0) push(errors, field + ".debt", "MUST_BE_EMPTY_WHEN_DETERMINISTIC");
    if (record.facts !== null || record.lifecycle !== null
      || normalizedAssertions.length > 0 || normalizedBindings.length > 0
      || normalizedProofRefs.length > 0) {
      push(errors, field, "DETERMINISTIC_UNIT_MUST_NOT_CARRY_EXTERNAL_FACT_PROOF");
    }
    if (record.evidenceDisposition !== "not-applicable") {
      push(errors, field + ".evidenceDisposition", "NOT_APPLICABLE_REQUIRED");
    }
    const deterministicGuidanceEligible = record.role === "CANONICAL_DETERMINISTIC";
    if (record.automaticGuidanceEligible !== deterministicGuidanceEligible) {
      push(errors, field + ".automaticGuidanceEligible", "DETERMINISTIC_ROLE_BINDING_MISMATCH");
    }
    if (normalizedSources.length > 0 && (
      record.role !== "CANONICAL_DETERMINISTIC"
      || normalizedSources.some((source) => !isPlainObject(source)
        || source.role !== "secondary"
        || source.watcher === null)
    )) {
      push(errors, field + ".sources", "CANONICAL_DETERMINISTIC_OBSERVATION_ONLY");
    }
  } else if (record.state === "watchable") {
    if (record.role !== "CANONICAL_FACT") push(errors, field + ".role", "WATCHABLE_REQUIRES_CANONICAL_FACT");
    if (normalizedDebt.length > 0) push(errors, field + ".debt", "MUST_BE_EMPTY_WHEN_WATCHABLE");
    if (record.facts === null || record.lifecycle === null) push(errors, field, "FACTS_AND_LIFECYCLE_REQUIRED");
    if (record.automaticGuidanceEligible !== true) push(errors, field + ".automaticGuidanceEligible", "WATCHABLE_MUST_BE_ELIGIBLE");
    if (record.evidenceDisposition !== "semantically-verified") {
      push(errors, field + ".evidenceDisposition", "SEMANTICALLY_VERIFIED_REQUIRED");
    }
    if (surface?.classification === "external") {
      const primaryDocuments = new Set(
        normalizedSources
          .filter((source) => isPlainObject(source) && ["official-primary", "primary"].includes(source.role))
          .map((source) => source.url),
      );
      if (primaryDocuments.size < (surface.sources?.minimumPrimarySources || 1)) {
        push(errors, field + ".sources", "PER_UNIT_PRIMARY_SOURCE_FLOOR_NOT_MET");
      }
      if (surface.sources?.officialOnly === true
        && normalizedSources.some((source) => isPlainObject(source)
          && ["official-primary", "primary"].includes(source.role)
          && source.role !== "official-primary")) {
        push(errors, field + ".sources", "OFFICIAL_PRIMARY_REQUIRED_PER_UNIT");
      }
    }
    validateAssertions(surface, record, sourceIds, field, errors);
    validateWatcherBindings(surface, record, asOf, field, errors);
    validateSourceDocumentPolicy(surface, record, field, errors);
  } else {
    if (record.role !== "CANONICAL_FACT") push(errors, field + ".role", "EVIDENCE_DEBT_ONLY_ALLOWED_FOR_CANONICAL_FACT");
    if (normalizedDebt.length < 1) push(errors, field + ".debt", "EVIDENCE_DEBT_REQUIRED");
    if (record.automaticGuidanceEligible !== false) push(errors, field + ".automaticGuidanceEligible", "EVIDENCE_DEBT_MUST_FAIL_CLOSED");
    if (record.facts !== null || record.lifecycle !== null || normalizedAssertions.length > 0) {
      push(errors, field, "INCOMPLETE_EVIDENCE_MUST_NOT_CARRY_UNVALIDATED_TYPED_FACTS");
    }
    validateEvidenceDebtClosure(surface, record, field, errors);
    if (record.state === "partial-evidence") {
      if (normalizedBindings.length < 1 || normalizedSources.length < 1) {
        push(errors, field, "PARTIAL_EVIDENCE_BINDING_AND_SOURCE_REQUIRED");
      }
      if (!["partial", "semantically-verified"].includes(record.evidenceDisposition)) {
        push(errors, field + ".evidenceDisposition", "PARTIAL_OR_SEMANTICALLY_VERIFIED_REQUIRED");
      }
    } else if (record.state === "evidence-debt") {
      if (record.evidenceDisposition !== "unverified") push(errors, field + ".evidenceDisposition", "UNVERIFIED_REQUIRED");
    } else if (record.state === "inaccessible") {
      if (!normalizedDebt.some((debt) => debt?.code === "SOURCE_INACCESSIBLE")) {
        push(errors, field + ".debt", "SOURCE_INACCESSIBLE_REQUIRED");
      }
      if (normalizedBindings.length < 1 || normalizedSources.length < 1) {
        push(errors, field, "INACCESSIBLE_EVIDENCE_BINDING_AND_SOURCE_REQUIRED");
      }
      if (!["unverified", "partial"].includes(record.evidenceDisposition)) {
        push(errors, field + ".evidenceDisposition", "UNVERIFIED_OR_PARTIAL_REQUIRED");
      }
    }
  }
  return [...new Set(errors)].sort();
}

function withoutExportCanonicalHash(value) {
  const copy = { ...value };
  delete copy.exportCanonicalHash;
  return copy;
}

function promotedDocumentHashes(document, bytes, field, errors) {
  const canonicalHash = sha256Canonical(document);
  const normalized = Buffer.isBuffer(bytes) || bytes instanceof Uint8Array
    ? Buffer.from(bytes)
    : typeof bytes === "string"
      ? Buffer.from(bytes, "utf8")
      : null;
  if (!normalized) {
    push(errors, field + "Bytes", "BYTES_REQUIRED");
    return { canonicalHash, bytesHash: null };
  }
  let parsed;
  try {
    parsed = JSON.parse(normalized.toString("utf8"));
  } catch {
    push(errors, field + "Bytes", "VALID_JSON_REQUIRED");
    return { canonicalHash, bytesHash: sha256Bytes(normalized) };
  }
  if (canonicalJson(parsed) !== canonicalJson(document)) {
    push(errors, field + "Bytes", "DOCUMENT_MISMATCH");
  }
  return { canonicalHash, bytesHash: sha256Bytes(normalized) };
}

function validateSurfaceExport(surface, expected, contractSurface, asOf, field, errors) {
  if (!exact(surface, SURFACE_KEYS, field, errors)) return;
  if (surface.surfaceId !== expected.id || surface.classification !== expected.classification) push(errors, field, "SURFACE_BINDING_MISMATCH");
  if (surface.coverageUnitCount !== expected.coverageUnitCount
    || surface.coverageUnitHash !== expected.coverageUnitHash
    || canonicalJson(surface.coverageUnitIds) !== canonicalJson(expected.coverageUnitIds)) {
    push(errors, field, "COVERAGE_SET_MISMATCH");
  }
  if (surface.factUnitCount !== expected.factUnitCount
    || surface.factUnitHash !== expected.factUnitHash
    || canonicalJson(surface.factUnitIds) !== canonicalJson(expected.factUnitIds)
    || surface.deterministicUnitCount !== expected.deterministicUnitCount
    || surface.deterministicUnitHash !== expected.deterministicUnitHash
    || canonicalJson(surface.deterministicUnitIds) !== canonicalJson(expected.deterministicUnitIds)
    || surface.derivedUnitCount !== expected.derivedUnitCount
    || surface.derivedUnitHash !== expected.derivedUnitHash
    || canonicalJson(surface.derivedUnitIds) !== canonicalJson(expected.derivedUnitIds)
    || surface.replicaUnitCount !== expected.replicaUnitCount
    || surface.replicaUnitHash !== expected.replicaUnitHash
    || canonicalJson(surface.replicaUnitIds) !== canonicalJson(expected.replicaUnitIds)
    || canonicalJson(surface.roleCounts) !== canonicalJson(expected.roleCounts)
    || surface.roleBindingHash !== expected.roleBindingHash
    || surface.assetUnitCount !== expected.assetUnitCount
    || surface.assetUnitHash !== expected.assetUnitHash
    || canonicalJson(surface.assetUnitIds) !== canonicalJson(expected.assetUnitIds)) {
    push(errors, field, "ROLE_DENOMINATOR_MISMATCH");
  }
  try {
    if (coverageUnitHash(surface.coverageUnitIds) !== surface.coverageUnitHash) push(errors, field + ".coverageUnitHash", "CONTENT_MISMATCH");
  } catch {
    push(errors, field + ".coverageUnitIds", "INVALID");
  }
  if (canonicalJson(surface.execution) !== canonicalJson(contractSurface.execution)
    || canonicalJson(surface.factSchema) !== canonicalJson(contractSurface.factSchema || null)
    || canonicalJson(surface.lifecycleSchema) !== canonicalJson(contractSurface.lifecycleSchema)) {
    push(errors, field, "CONTRACT_POLICY_MISMATCH");
  }
  if (!Array.isArray(surface.units)) {
    push(errors, field + ".units", "ARRAY_REQUIRED");
    return;
  }
  const ids = surface.units.map((unit) => unit?.coverageUnitId);
  if (canonicalJson(ids) !== canonicalJson(surface.coverageUnitIds)) push(errors, field + ".units", "EXACT_SORTED_COVERAGE_ROWS_REQUIRED");
  surface.units.forEach((unit, index) => errors.push(...validateCatalogCoverageRecord({
    surface: { ...contractSurface, coverageUnitIds: expected.coverageUnitIds },
    record: unit,
    asOf,
  }).map((error) => field + ".units[" + index + "]>" + error)));
  validateEvidenceSummary(
    surface.evidenceSummary,
    surface.units,
    field + ".evidenceSummary",
    errors,
    { surface: contractSurface, asOf },
  );
  const unitsById = new Map(surface.units.map((unit) => [unit?.coverageUnitId, unit]));
  const roleFactIds = surface.units
    .filter((unit) => unit?.role === "CANONICAL_FACT")
    .map((unit) => unit.coverageUnitId);
  const roleAssetIds = surface.units
    .filter((unit) => unit?.role === "ASSET")
    .map((unit) => unit.coverageUnitId);
  if (canonicalJson(roleFactIds) !== canonicalJson(surface.factUnitIds)
    || canonicalJson(roleAssetIds) !== canonicalJson(surface.assetUnitIds)) {
    push(errors, field + ".units", "ROLE_COHORT_MISMATCH");
  }
  for (const [index, unit] of surface.units.entries()) {
    if (unit?.role !== "REPLICA") continue;
    const canonical = unitsById.get(unit.canonicalUnitId);
    const unitField = field + ".units[" + index + "]";
    if (!canonical || canonical.role === "REPLICA") {
      push(errors, unitField + ".canonicalUnitId", "CANONICAL_TARGET_MISSING");
      continue;
    }
    if (unit.semanticIdentityHash !== canonical.semanticIdentityHash) {
      push(errors, unitField, "REPLICA_SEMANTIC_IDENTITY_MISMATCH");
    }
    if (unit.valueHash !== canonical.valueHash) {
      push(errors, unitField, "REPLICA_VALUE_MISMATCH");
    }
  }
}

function validateCanonicalTruthLinks(artifact, field, errors) {
  const surfaceRows = Array.isArray(artifact.surfaces)
    ? artifact.surfaces.filter(isPlainObject)
    : [];
  const surfaces = new Map(surfaceRows.map((surface) => [
    surface.surfaceId,
    new Map((Array.isArray(surface.units) ? surface.units : [])
      .filter(isPlainObject)
      .map((unit) => [unit.coverageUnitId, unit])),
  ]));
  for (const surface of surfaceRows) {
    for (const unit of (Array.isArray(surface.units) ? surface.units : []).filter(isPlainObject)) {
      if (unit.state !== "watchable" || !isPlainObject(unit.facts)) continue;
      let targetSurfaceId;
      let targetCoverageUnitId;
      if (["HARDCODED_APP_FACTUAL_CLAIMS", "PUBLISHED_PRODUCT_AND_POLICY_CLAIMS"].includes(surface.surfaceId)) {
        targetSurfaceId = dottedValue(unit.facts, "claim.canonicalTruthSurfaceId");
        targetCoverageUnitId = dottedValue(unit.facts, "claim.canonicalTruthCoverageUnitId");
      } else if (surface.surfaceId === "PRIVACY_SECURITY_AND_DATA_HANDLING_POLICY") {
        targetSurfaceId = "PUBLISHED_PRODUCT_AND_POLICY_CLAIMS";
        targetCoverageUnitId = dottedValue(unit.facts, "canonicalPublishedClaimCoverageUnitId");
      } else {
        continue;
      }
      const unitField = field + "." + surface.surfaceId + "." + unit.coverageUnitId;
      if (!isNonBlank(targetSurfaceId, 96) || targetSurfaceId === surface.surfaceId) {
        push(errors, unitField, "CANONICAL_TRUTH_SURFACE_UNKNOWN_OR_SELF");
        continue;
      }
      const target = surfaces.get(targetSurfaceId)?.get(targetCoverageUnitId);
      if (!target) {
        push(errors, unitField, "CANONICAL_TRUTH_UNIT_UNMAPPED");
      } else if (target.state !== "watchable"
        || !Array.isArray(target.debt)
        || target.debt.length > 0
        || target.facts === null
        || target.lifecycle === null) {
        push(errors, unitField, "CANONICAL_TRUTH_UNIT_NOT_CURRENT");
      }
    }
  }
}

function validateTrustedClock(generatedAt, trustedNow, field, errors) {
  if (!isCanonicalIso(trustedNow)) {
    push(errors, field + ".trustedNow", "CANONICAL_TRUSTED_CLOCK_REQUIRED");
    return;
  }
  const generated = Date.parse(generatedAt);
  const trusted = Date.parse(trustedNow);
  if (Number.isFinite(generated) && generated > trusted + 5 * 60_000) {
    push(errors, field + ".generatedAt", "FUTURE_BEYOND_CLOCK_SKEW");
  }
}

export function validateCatalogCoverageExport({
  contract,
  contractBytes,
  census,
  censusBytes,
  artifact,
  trustedNow,
}) {
  const errors = [];
  if (!exact(artifact, ROOT_KEYS, "export", errors)) return errors;
  if (artifact.schemaVersion !== CATALOG_COVERAGE_EXPORT_SCHEMA_VERSION || artifact.type !== "catalog-coverage-export") push(errors, "export", "HEADER_INVALID");
  if (artifact.contractVersion !== contract?.contractVersion || artifact.censusSchemaVersion !== census?.censusSchemaVersion) push(errors, "export", "VERSION_MISMATCH");
  const contractHashes = promotedDocumentHashes(contract, contractBytes, "contract", errors);
  const censusHashes = promotedDocumentHashes(census, censusBytes, "census", errors);
  if (artifact.contractCanonicalHash !== contractHashes.canonicalHash
    || artifact.contractBytesHash !== contractHashes.bytesHash
    || artifact.censusCanonicalHash !== censusHashes.canonicalHash
    || artifact.censusBytesHash !== censusHashes.bytesHash) {
    push(errors, "export", "PROMOTED_DOCUMENT_HASH_DOMAIN_MISMATCH");
  }
  if (!/^[a-f0-9]{40}$/.test(artifact.appSnapshotCommit || "")
    || !isHash(artifact.promotedManifestBytesHash)
    || !/^[A-Za-z0-9][A-Za-z0-9._:-]{2,127}$/.test(artifact.releaseId || "")) {
    push(errors, "export", "PROMOTED_RELEASE_BINDING_INVALID");
  }
  if (artifact.inventoryHash !== census?.inventoryHash
    || artifact.coverageUnitCount !== census?.coverageUnitCount
    || artifact.coverageUnitHash !== census?.coverageUnitHash
    || artifact.factUnitCount !== census?.factUnitCount
    || artifact.factUnitHash !== census?.factUnitHash
    || artifact.deterministicUnitCount !== census?.deterministicUnitCount
    || artifact.deterministicUnitHash !== census?.deterministicUnitHash
    || artifact.derivedUnitCount !== census?.derivedUnitCount
    || artifact.derivedUnitHash !== census?.derivedUnitHash
    || artifact.replicaUnitCount !== census?.replicaUnitCount
    || artifact.replicaUnitHash !== census?.replicaUnitHash
    || canonicalJson(artifact.roleCounts) !== canonicalJson(census?.roleCounts)
    || artifact.roleBindingHash !== census?.roleBindingHash
    || artifact.assetUnitCount !== census?.assetUnitCount
    || artifact.assetUnitHash !== census?.assetUnitHash) {
    push(errors, "export", "CENSUS_BINDING_MISMATCH");
  }
  if (!isCanonicalIso(artifact.generatedAt)) push(errors, "export.generatedAt", "CANONICAL_ISO_REQUIRED");
  validateTrustedClock(artifact.generatedAt, trustedNow, "export", errors);
  const expectedHash = sha256Canonical(withoutExportCanonicalHash(artifact));
  if (!isHash(artifact.exportCanonicalHash) || artifact.exportCanonicalHash !== expectedHash) {
    push(errors, "export.exportCanonicalHash", "CONTENT_HASH_MISMATCH");
  }
  if (!Array.isArray(artifact.surfaces)) {
    push(errors, "export.surfaces", "ARRAY_REQUIRED");
    return [...new Set(errors)].sort();
  }
  const expectedSurfaces = [...(census?.surfaces || [])].sort((left, right) => left.id.localeCompare(right.id));
  const contractById = new Map((contract?.surfaces || []).map((surface) => [surface.id, surface]));
  if (artifact.surfaces.length !== expectedSurfaces.length) push(errors, "export.surfaces", "EXACT_SURFACE_COUNT_REQUIRED");
  artifact.surfaces.forEach((surface, index) => {
    const expected = expectedSurfaces[index];
    if (!expected) {
      push(errors, "export.surfaces[" + index + "]", "EXTRA_SURFACE");
      return;
    }
    validateSurfaceExport(surface, expected, contractById.get(expected.id), artifact.generatedAt, "export.surfaces[" + index + "]", errors);
  });
  validateCanonicalTruthLinks(artifact, "export.canonicalTruth", errors);
  const rootEvidenceSummary = combineEvidenceSummaries(
    artifact.surfaces
      .filter(isPlainObject)
      .map((surface) => catalogEvidenceSummary(
        Array.isArray(surface.units) ? surface.units : [],
        { surface: contractById.get(surface.surfaceId), asOf: artifact.generatedAt },
      )),
  );
  validateEvidenceSummaryValue(
    artifact.evidenceSummary,
    rootEvidenceSummary,
    "export.evidenceSummary",
    errors,
  );
  return [...new Set(errors)].sort();
}

function unitRoleFields(unit) {
  return {
    coverageUnitId: unit.id,
    role: unit.role,
    canonicalUnitId: unit.canonicalUnitId,
    semanticIdentityHash: unit.semanticIdentityHash,
    valueHash: unit.valueHash,
  };
}

function deterministicUnit(unit, sources = []) {
  return {
    ...unitRoleFields(unit),
    state: "deterministic",
    facts: null,
    factValueHash: null,
    lifecycle: null,
    lifecycleValueHash: null,
    sources: [...sources],
    assertions: [],
    adapterProofRefs: [],
    evidenceBindings: [],
    evidenceDisposition: "not-applicable",
    automaticGuidanceEligible: unit.role === "CANONICAL_DETERMINISTIC",
    debt: [],
  };
}

function evidenceDebtUnit(unit, surface, generatedAt, sources = []) {
  const paths = expectedEvidencePaths(surface);
  const debt = (paths.length > 0 ? paths : [null]).map((fieldPath) => ({
    code: "MISSING_TYPED_EVIDENCE",
    path: fieldPath,
    reason: fieldPath === null
      ? "No typed evidence policy path is available for this canonical fact unit."
      : "No current receipt-backed evidence proves " + fieldPath + " for this canonical fact unit.",
    owner: "catalog-control",
    openedAt: generatedAt,
  }));
  return {
    ...unitRoleFields(unit),
    state: "evidence-debt",
    facts: null,
    factValueHash: null,
    lifecycle: null,
    lifecycleValueHash: null,
    sources: [...sources],
    assertions: [],
    adapterProofRefs: [],
    evidenceBindings: [],
    evidenceDisposition: "unverified",
    automaticGuidanceEligible: false,
    debt,
  };
}

const INVENTORY_IDENTITY_FIELDS = [
  "id", "key", "slug", "code", "symbol", "name", "merchant", "cardName",
  "program", "issuer", "currency", "type",
];

function inventorySafeSegment(value) {
  const normalized = String(value).replace(/~/g, "~0").replace(/\//g, "~1");
  if (normalized.length <= 96) return normalized;
  return normalized.slice(0, 72) + "~" + sha256Bytes(normalized);
}

function resolveBaselineEvidenceValue(descriptor, row, sections) {
  if (descriptor?.mode === "absent") return undefined;
  if (descriptor?.mode === "row-value") return row.row;
  if (descriptor?.mode === "row-field") return row.row?.[descriptor.field];
  if (descriptor?.mode === "companion-field") {
    const companion = sections.get(descriptor.sectionId)?.value;
    return isPlainObject(companion) ? companion[row.id]?.[descriptor.field] : undefined;
  }
  return undefined;
}

function normalizedVerificationDate(value) {
  if (isIsoDate(value)) return value;
  if (typeof value !== "string" || !isValidVerificationDate(value)) return null;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString().slice(0, 10) : null;
}

function coverageEntityPathForRow(row, index, rule) {
  if (["object-entries", "rewards-evidence-rows"].includes(rule.rowAdapter)) {
    return "$/" + inventorySafeSegment(row.id);
  }
  if (rule.rowAdapter === "idle-cash-rate-policy") {
    const key = row.id === "depositInsurance"
      ? "depositInsurance"
      : row.id.startsWith("benchmarkRates:")
        ? "benchmarkRates"
        : row.id.startsWith("policy:")
          ? row.id.slice("policy:".length)
          : row.id;
    return "$/" + inventorySafeSegment(key);
  }
  if (rule.rowAdapter === "array-field") {
    for (const field of INVENTORY_IDENTITY_FIELDS) {
      const value = row.row?.[field];
      if (value !== undefined && value !== null && String(value).length > 0) {
        return "$/@" + field + "=" + inventorySafeSegment(value);
      }
    }
    return "$/@index=" + index;
  }
  return null;
}

function watcherTokensForMigration(rowId, url) {
  const values = (String(rowId) + " " + new URL(url).hostname)
    .toLowerCase()
    .match(/[a-z0-9][a-z0-9._-]{1,63}/g) || [];
  return [...new Set(values)].sort();
}

function migrationWatcherSource({ surfaceId, coverageUnitId, rowId, url, verifiedAt }) {
  const urlHash = sha256Bytes(url);
  return {
    sourceId: "migration-source:" + urlHash.slice(0, 32),
    role: "secondary",
    registryId: "migration-registry:" + surfaceId + ":" + urlHash.slice(0, 24),
    url,
    documentRoles: [],
    coveredPaths: [],
    watcher: {
      domainPolicy: exactHostDomainPolicyForUrl(url),
      fetchMode: "http",
      urls: [url],
      recipe: {
        minChars: 32,
        dropPatterns: [],
      },
      boundFacts: [{
        factId: "migration-source." + coverageUnitId,
        surface: surfaceId,
        tokens: watcherTokensForMigration(rowId, url),
        verifiedAt,
      }],
    },
  };
}

function mergeMigrationSources(existing, candidate) {
  const byIdentity = new Map(existing.map((source) => [
    canonicalJson([source.sourceId, source.url, source.watcher?.domainPolicy]),
    source,
  ]));
  const key = canonicalJson([candidate.sourceId, candidate.url, candidate.watcher?.domainPolicy]);
  if (!byIdentity.has(key)) byIdentity.set(key, candidate);
  return [...byIdentity.values()].sort((left, right) =>
    canonicalJson([left.sourceId, left.url]).localeCompare(canonicalJson([right.sourceId, right.url])));
}

function preferredMigrationIdentityCandidates(candidates) {
  for (const prefix of ["input:", "collection:", "table:"]) {
    const matches = candidates.filter((candidate) => candidate.signal.startsWith(prefix));
    if (matches.length > 0) return matches;
  }
  return candidates;
}

export function buildCatalogCoverageRecordsFromRepository({
  root,
  contract,
  census,
  generatedAt,
}) {
  if (!isCanonicalIso(generatedAt)) throw new TypeError("generatedAt must be a canonical ISO timestamp");
  const baselinePath = path.join(root, "catalog/evidence/source-coverage-baseline.json");
  let baseline;
  try {
    baseline = JSON.parse(fs.readFileSync(baselinePath, "utf8"));
  } catch (error) {
    throw new TypeError(
      "Catalog source baseline unreadable: " + String(error?.message || error),
      { cause: error },
    );
  }
  const mirrored = discoverMirroredPayloads(root);
  const audit = auditCatalogSourceCoverage({
    contract,
    baseline,
    payloads: mirrored.payloads,
    mirrorErrors: mirrored.errors,
  });
  if (!audit.ok) {
    throw new TypeError("Catalog source baseline audit failed: " + audit.errors.slice(0, 12).join("; "));
  }
  const sectionErrors = [];
  const sections = publishedSectionsFromPayloads(mirrored.payloads, sectionErrors);
  if (sectionErrors.length > 0) {
    throw new TypeError("Published catalog section discovery failed: " + sectionErrors.slice(0, 12).join("; "));
  }
  const censusBySurface = new Map((census?.surfaces || []).map((surface) => [surface.id, surface]));
  const contractSignalsBySurface = new Map((contract?.surfaces || []).map((surface) => [
    surface.id,
    new Set(Array.isArray(surface.signals) ? surface.signals : []),
  ]));
  const sourcesByUnit = new Map();
  let candidateDescriptorCount = 0;
  let mappedDescriptorCount = 0;
  const mappingErrors = [];

  for (const [sectionId, rule] of Object.entries(baseline.sections || {}).sort(([left], [right]) => left.localeCompare(right))) {
    const maintenanceClass = baseline.surfaces?.[rule.surfaceId]?.maintenanceClass;
    const sourceDescriptor = rule.evidence?.source
      || (maintenanceClass === "link-health-and-semantic-audit" ? { mode: "row-value" } : null);
    if (rule.publication !== "published" || !sourceDescriptor || sourceDescriptor.mode === "absent") continue;
    const section = sections.get(sectionId);
    const rowErrors = [];
    const rows = enumerateRows(sectionId, section?.value, rule, rowErrors);
    if (rowErrors.length > 0) {
      mappingErrors.push(...rowErrors.map((error) => sectionId + ":" + error));
      continue;
    }
    const surfaceUnits = censusBySurface.get(rule.surfaceId)?.inventoryMetric?.coverageUnits || [];
    const migrationPayloadSignal = "payload:" + (
      rule.rowAdapter === "rewards-evidence-rows" ? rule.surfaceId : sectionId
    );
    const units = surfaceUnits.filter((unit) => unit.signal === migrationPayloadSignal);
    rows.forEach((row, index) => {
      const rawUrl = resolveBaselineEvidenceValue(sourceDescriptor, row, sections);
      if (!strictHttpsUrl(rawUrl)) return;
      candidateDescriptorCount += 1;
      const entityPath = coverageEntityPathForRow(row, index, rule);
      const matches = units.filter((unit) => unit.entityPath === entityPath);
      if (matches.length < 1) {
        mappingErrors.push(sectionId + ":" + row.id + ":SAFE_WATCHER_COVERAGE_UNIT_UNMAPPED");
        return;
      }
      const verifiedAt = normalizedVerificationDate(
        resolveBaselineEvidenceValue(rule.evidence?.verificationDate, row, sections),
      );
      for (const unit of matches) {
        const canonicalCandidates = surfaceUnits.filter((candidate) =>
          ["CANONICAL_FACT", "CANONICAL_DETERMINISTIC"].includes(candidate.role)
          && candidate.entityPath === unit.entityPath
          && candidate.valueHash === unit.valueHash);
        const contractSignals = contractSignalsBySurface.get(rule.surfaceId) || new Set();
        const contractCanonicalCandidates = canonicalCandidates.filter((candidate) =>
          contractSignals.has(candidate.signal));
        const canonicalIdentityCandidates = surfaceUnits.filter((candidate) =>
          ["CANONICAL_FACT", "CANONICAL_DETERMINISTIC"].includes(candidate.role)
          && candidate.entityPath === unit.entityPath);
        const contractIdentityCandidates = canonicalIdentityCandidates.filter((candidate) =>
          contractSignals.has(candidate.signal));
        const eligibleCanonicalCandidates = contractCanonicalCandidates.length > 0
          ? contractCanonicalCandidates
          : canonicalCandidates.length > 0
            ? canonicalCandidates
            : preferredMigrationIdentityCandidates(
                contractIdentityCandidates.length > 0
                  ? contractIdentityCandidates
                  : canonicalIdentityCandidates,
              );
        const targetUnitId = ["CANONICAL_FACT", "CANONICAL_DETERMINISTIC"].includes(unit.role)
          ? unit.id
          : unit.role === "REPLICA"
            ? unit.canonicalUnitId
            : eligibleCanonicalCandidates.length === 1
              ? eligibleCanonicalCandidates[0].id
              : null;
        if (!targetUnitId) {
          mappingErrors.push(
            sectionId + ":" + row.id + ":CANONICAL_MIGRATION_TARGET_"
            + (eligibleCanonicalCandidates.length > 1 ? "AMBIGUOUS" : "UNMAPPED"),
          );
          continue;
        }
        const unitKey = rule.surfaceId + "::" + targetUnitId;
        const source = migrationWatcherSource({
          surfaceId: rule.surfaceId,
          coverageUnitId: targetUnitId,
          rowId: row.id,
          url: rawUrl,
          verifiedAt,
        });
        sourcesByUnit.set(unitKey, mergeMigrationSources(sourcesByUnit.get(unitKey) || [], source));
        mappedDescriptorCount += 1;
      }
    });
  }
  if (mappingErrors.length > 0 || mappedDescriptorCount < candidateDescriptorCount) {
    const details = [
      ...mappingErrors,
      ...(mappedDescriptorCount < candidateDescriptorCount
        ? ["SAFE_WATCHER_DESCRIPTOR_LOSS_" + mappedDescriptorCount + "_OF_" + candidateDescriptorCount]
        : []),
    ];
    throw new TypeError("Migration watcher descriptor mapping failed closed: " + details.slice(0, 12).join("; "));
  }
  const recordsBySurface = {};
  for (const [unitKey, sources] of [...sourcesByUnit.entries()].sort(([left], [right]) => left.localeCompare(right))) {
    const separator = unitKey.indexOf("::");
    const surfaceId = unitKey.slice(0, separator);
    const coverageUnitId = unitKey.slice(separator + 2);
    if (!recordsBySurface[surfaceId]) recordsBySurface[surfaceId] = [];
    const unit = censusBySurface.get(surfaceId)?.inventoryMetric?.coverageUnits
      ?.find((candidate) => candidate.id === coverageUnitId);
    if (!unit || !["CANONICAL_FACT", "CANONICAL_DETERMINISTIC"].includes(unit.role)) {
      throw new TypeError("Migration source descriptor did not resolve to a canonical unit " + unitKey);
    }
    recordsBySurface[surfaceId].push(
      unit.role === "CANONICAL_FACT"
        ? evidenceDebtUnit(
            unit,
            contract.surfaces.find((surface) => surface.id === surfaceId),
            generatedAt,
            sources,
          )
        : deterministicUnit(unit, sources),
    );
  }
  for (const rows of Object.values(recordsBySurface)) {
    rows.sort((left, right) => left.coverageUnitId.localeCompare(right.coverageUnitId));
  }
  return {
    recordsBySurface,
    candidateDescriptorCount,
    mappedDescriptorCount,
    coverageUnitWithDescriptorCount: sourcesByUnit.size,
  };
}

function inputRows(recordsBySurface, surfaceId) {
  if (recordsBySurface instanceof Map) return recordsBySurface.get(surfaceId) || [];
  if (isPlainObject(recordsBySurface)) return recordsBySurface[surfaceId] || [];
  return [];
}

export function buildCatalogCoverageExport({
  contract,
  contractBytes,
  census,
  censusBytes,
  recordsBySurface = {},
  generatedAt,
  trustedNow,
  releaseBinding,
}) {
  if (!isCanonicalIso(generatedAt) || !isCanonicalIso(trustedNow)) {
    throw new TypeError("generatedAt and trustedNow must be canonical ISO timestamps");
  }
  if (!exactKeys(releaseBinding, ["appSnapshotCommit", "promotedManifestBytesHash", "releaseId"])) {
    throw new TypeError("releaseBinding must contain exactly appSnapshotCommit, promotedManifestBytesHash, releaseId");
  }
  const documentErrors = [];
  const contractHashes = promotedDocumentHashes(contract, contractBytes, "contract", documentErrors);
  const censusHashes = promotedDocumentHashes(census, censusBytes, "census", documentErrors);
  if (documentErrors.length > 0) {
    throw new TypeError("Promoted document bytes invalid: " + documentErrors.join("; "));
  }
  const contractById = new Map((contract?.surfaces || []).map((surface) => [surface.id, surface]));
  const surfaces = [...(census?.surfaces || [])].sort((left, right) => left.id.localeCompare(right.id)).map((expected) => {
    const contractSurface = contractById.get(expected.id);
    if (!contractSurface) throw new TypeError("Missing contract surface " + expected.id);
    const provided = inputRows(recordsBySurface, expected.id);
    if (!Array.isArray(provided)) throw new TypeError("Coverage records must be arrays");
    const byId = new Map();
    for (const row of provided) {
      if (byId.has(row?.coverageUnitId)) throw new TypeError("Duplicate coverage record " + String(row?.coverageUnitId));
      byId.set(row?.coverageUnitId, row);
    }
    for (const id of byId.keys()) {
      if (!expected.coverageUnitIds.includes(id)) throw new TypeError("Extra coverage record " + id + " for " + expected.id);
    }
    const censusUnits = new Map((expected.inventoryMetric?.coverageUnits || []).map((unit) => [unit.id, unit]));
    const units = expected.coverageUnitIds.map((id) => {
      const censusUnit = censusUnits.get(id);
      if (!censusUnit) throw new TypeError("Missing role metadata for coverage unit " + id);
      const providedUnit = byId.get(id);
      if (providedUnit) {
        const expectedRoleFields = unitRoleFields(censusUnit);
        for (const [key, value] of Object.entries(expectedRoleFields)) {
          if (providedUnit[key] !== value) throw new TypeError("Coverage role binding mismatch for " + id + " field " + key);
        }
        return providedUnit;
      }
      return censusUnit.role === "CANONICAL_FACT"
        ? evidenceDebtUnit(censusUnit, contractSurface, generatedAt)
        : deterministicUnit(censusUnit);
    });
    return {
      surfaceId: expected.id,
      classification: expected.classification,
      coverageUnitCount: expected.coverageUnitCount,
      coverageUnitHash: expected.coverageUnitHash,
      coverageUnitIds: [...expected.coverageUnitIds],
      factUnitCount: expected.factUnitCount,
      factUnitHash: expected.factUnitHash,
      factUnitIds: [...expected.factUnitIds],
      deterministicUnitCount: expected.deterministicUnitCount,
      deterministicUnitHash: expected.deterministicUnitHash,
      deterministicUnitIds: [...expected.deterministicUnitIds],
      derivedUnitCount: expected.derivedUnitCount,
      derivedUnitHash: expected.derivedUnitHash,
      derivedUnitIds: [...expected.derivedUnitIds],
      replicaUnitCount: expected.replicaUnitCount,
      replicaUnitHash: expected.replicaUnitHash,
      replicaUnitIds: [...expected.replicaUnitIds],
      roleCounts: { ...expected.roleCounts },
      roleBindingHash: expected.roleBindingHash,
      assetUnitCount: expected.assetUnitCount,
      assetUnitHash: expected.assetUnitHash,
      assetUnitIds: [...expected.assetUnitIds],
      evidenceSummary: catalogEvidenceSummary(units, {
        surface: contractSurface,
        asOf: generatedAt,
      }),
      execution: { ...contractSurface.execution },
      factSchema: contractSurface.factSchema || null,
      lifecycleSchema: [...contractSurface.lifecycleSchema],
      units,
    };
  });
  const artifact = {
    schemaVersion: CATALOG_COVERAGE_EXPORT_SCHEMA_VERSION,
    type: "catalog-coverage-export",
    contractVersion: contract.contractVersion,
    contractCanonicalHash: contractHashes.canonicalHash,
    contractBytesHash: contractHashes.bytesHash,
    censusSchemaVersion: census.censusSchemaVersion,
    censusCanonicalHash: censusHashes.canonicalHash,
    censusBytesHash: censusHashes.bytesHash,
    inventoryHash: census.inventoryHash,
    coverageUnitCount: census.coverageUnitCount,
    coverageUnitHash: census.coverageUnitHash,
    factUnitCount: census.factUnitCount,
    factUnitHash: census.factUnitHash,
    deterministicUnitCount: census.deterministicUnitCount,
    deterministicUnitHash: census.deterministicUnitHash,
    derivedUnitCount: census.derivedUnitCount,
    derivedUnitHash: census.derivedUnitHash,
    replicaUnitCount: census.replicaUnitCount,
    replicaUnitHash: census.replicaUnitHash,
    roleCounts: { ...census.roleCounts },
    roleBindingHash: census.roleBindingHash,
    assetUnitCount: census.assetUnitCount,
    assetUnitHash: census.assetUnitHash,
    evidenceSummary: combineEvidenceSummaries(surfaces.map((surface) => surface.evidenceSummary)),
    appSnapshotCommit: releaseBinding.appSnapshotCommit,
    promotedManifestBytesHash: releaseBinding.promotedManifestBytesHash,
    releaseId: releaseBinding.releaseId,
    generatedAt,
    surfaces,
    exportCanonicalHash: "",
  };
  artifact.exportCanonicalHash = sha256Canonical(withoutExportCanonicalHash(artifact));
  const errors = validateCatalogCoverageExport({
    contract,
    contractBytes,
    census,
    censusBytes,
    artifact,
    trustedNow,
  });
  if (errors.length > 0) throw new TypeError("Catalog coverage export invalid: " + errors.slice(0, 12).join("; "));
  return artifact;
}

export function serializeCatalogCoverageExport(artifact) {
  return canonicalJson(artifact) + "\n";
}

export function bindCatalogCoverageExportBytes(options) {
  const normalized = Buffer.isBuffer(options?.bytes) || options?.bytes instanceof Uint8Array
    ? Buffer.from(options.bytes)
    : typeof options?.bytes === "string"
      ? Buffer.from(options.bytes, "utf8")
      : null;
  if (!normalized) throw new TypeError("Catalog coverage export exact bytes are required");
  const artifact = parseCatalogCoverageExport({ ...options, bytes: normalized });
  return Object.freeze({
    artifact,
    canonicalHash: artifact.exportCanonicalHash,
    bytesHash: sha256Bytes(normalized),
    byteLength: normalized.length,
  });
}

export function parseCatalogCoverageExport({
  contract,
  contractBytes,
  census,
  censusBytes,
  bytes,
  trustedNow,
}) {
  const text = Buffer.isBuffer(bytes) || bytes instanceof Uint8Array
    ? Buffer.from(bytes).toString("utf8")
    : String(bytes);
  let artifact;
  try {
    artifact = JSON.parse(text);
  } catch {
    throw new TypeError("Catalog coverage export must be JSON");
  }
  const errors = validateCatalogCoverageExport({
    contract,
    contractBytes,
    census,
    censusBytes,
    artifact,
    trustedNow,
  });
  if (errors.length > 0) throw new TypeError("Catalog coverage export invalid: " + errors.slice(0, 12).join("; "));
  return artifact;
}
