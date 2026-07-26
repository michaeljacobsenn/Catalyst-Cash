import crypto from "node:crypto";

export const CATALOG_MAINTENANCE_ADAPTER_SCHEMA_VERSION = 4;
export const CATALOG_MAINTENANCE_ADAPTER_COUNT = 39;

export const CATALOG_MAINTENANCE_STATUSES = Object.freeze({
  MIGRATION_REQUIRED: "MIGRATION_REQUIRED",
  BLOCKED: "BLOCKED",
  REVIEW_READY: "REVIEW_READY",
  FULL_PASS: "FULL_PASS",
});

export const CATALOG_MAINTENANCE_ADAPTER_GROUPS = Object.freeze({
  COVERAGE_UNIT_PROOF: "coverage-unit-proof",
  EXPANSION_FRONTIER: "expansion-frontier",
  EXTERNAL_SOURCE_LIFECYCLE: "external-source-lifecycle",
  BUSINESS_PARITY_APPROVAL: "business-parity-approval",
  DERIVED_TELEMETRY_FIXTURES: "derived-telemetry-fixtures",
  ASSETS: "assets",
  DELIVERY_PARITY: "delivery-parity",
});

export const GROUP_VALUES = new Set(Object.values(CATALOG_MAINTENANCE_ADAPTER_GROUPS));
export const STATUS_VALUES = new Set(Object.values(CATALOG_MAINTENANCE_STATUSES));
export const HASH_PATTERN = /^[a-f0-9]{64}$/;
const ISO_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const KIND_PATTERN = /^[a-z][a-z0-9-]{0,63}$/;
const SUBJECT_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,191}$/;
const LEDGER_REF_PATTERN = /^ledger:\/\/[A-Za-z0-9][A-Za-z0-9_.:/-]{0,479}$/;
export const ARTIFACT_KEYS = Object.freeze(["kind", "ref", "subject", "sha256", "observedAt"]);

export function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function isNonBlank(value, maximum = 512) {
  return typeof value === "string" &&
    value.trim() === value &&
    value.length > 0 &&
    value.length <= maximum;
}

export function isHash(value) {
  return typeof value === "string" && HASH_PATTERN.test(value);
}

export function isCanonicalIso(value) {
  if (typeof value !== "string" || !ISO_PATTERN.test(value)) return false;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString() === value;
}

export function exactKeys(value, expected) {
  if (!isPlainObject(value)) return false;
  const actual = Object.keys(value).sort();
  const wanted = [...expected].sort();
  return actual.length === wanted.length && actual.every((key, index) => key === wanted[index]);
}

export function pushExactObjectError(value, expected, field, errors) {
  if (!isPlainObject(value)) {
    errors.push(`${field}:OBJECT_REQUIRED`);
    return false;
  }
  if (!exactKeys(value, expected)) {
    errors.push(`${field}:KEYS_MUST_BE_${[...expected].sort().join("+")}`);
    return false;
  }
  return true;
}

export function uniqueStrings(values) {
  return [...new Set((Array.isArray(values) ? values : []).filter((value) => isNonBlank(value)))].sort();
}

export function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) =>
      `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

export function sha256Canonical(value) {
  return crypto.createHash("sha256").update(canonicalJson(value)).digest("hex");
}

export function sha256Bytes(value) {
  const bytes = Buffer.isBuffer(value) || value instanceof Uint8Array
    ? Buffer.from(value)
    : Buffer.from(String(value), "utf8");
  return crypto.createHash("sha256").update(bytes).digest("hex");
}

export function validateArtifact(artifact, field, errors) {
  if (!pushExactObjectError(artifact, ARTIFACT_KEYS, field, errors)) return false;
  if (!KIND_PATTERN.test(artifact.kind || "")) errors.push(`${field}.kind:INVALID`);
  if (!LEDGER_REF_PATTERN.test(artifact.ref || "")) errors.push(`${field}.ref:LEDGER_REF_REQUIRED`);
  if (!SUBJECT_PATTERN.test(artifact.subject || "")) errors.push(`${field}.subject:INVALID`);
  if (!isHash(artifact.sha256)) errors.push(`${field}.sha256:INVALID`);
  if (!isCanonicalIso(artifact.observedAt)) errors.push(`${field}.observedAt:CANONICAL_ISO_REQUIRED`);
  return errors.every((error) => !error.startsWith(`${field}.`) && !error.startsWith(`${field}:`));
}

export function validateArtifactArray(artifacts, field, errors, minimum = 1) {
  if (!Array.isArray(artifacts) || artifacts.length < minimum) {
    errors.push(`${field}:MINIMUM_${minimum}_REQUIRED`);
    return false;
  }
  const refs = new Set();
  artifacts.forEach((artifact, index) => {
    validateArtifact(artifact, `${field}[${index}]`, errors);
    if (isPlainObject(artifact) && typeof artifact.ref === "string") {
      if (refs.has(artifact.ref)) errors.push(`${field}[${index}].ref:DUPLICATE`);
      refs.add(artifact.ref);
    }
  });
  return errors.every((error) => !error.startsWith(`${field}`));
}

export function artifactByRef(artifacts) {
  return new Map((Array.isArray(artifacts) ? artifacts : []).map((artifact) => [artifact.ref, artifact]));
}

export function freezeArtifacts(artifacts) {
  return Object.freeze((Array.isArray(artifacts) ? artifacts : [])
    .filter((artifact) => isPlainObject(artifact))
    .map((artifact) => Object.freeze({ ...artifact })));
}

export function makeCheck({ id, group, passed, failureCode, detail, artifacts = [], gate = "adapter" }) {
  return Object.freeze({
    id,
    group,
    gate,
    required: true,
    passed: passed === true,
    code: passed === true ? "PASS" : failureCode,
    detail,
    evidence: freezeArtifacts(artifacts),
  });
}

export function schemaCheck(group, errors, artifacts = []) {
  return makeCheck({
    id: `${group}-evidence-schema`,
    group,
    passed: errors.length === 0,
    failureCode: "EVIDENCE_SCHEMA_INVALID",
    detail: errors.length === 0 ? "Evidence schema is exact and valid." : errors.slice(0, 12).join("; "),
    artifacts,
  });
}

export function validateAdapterChecks(checks) {
  return Array.isArray(checks) && checks.length > 0 && checks.every((check) =>
    isPlainObject(check) &&
    isNonBlank(check.id, 128) &&
    isNonBlank(check.group, 128) &&
    check.required === true &&
    typeof check.passed === "boolean" &&
    isNonBlank(check.code, 128) &&
    Array.isArray(check.evidence) &&
    check.evidence.every((artifact) => exactKeys(artifact, ARTIFACT_KEYS)));
}

export function elapsedDays(fromIso, toIso) {
  if (!isCanonicalIso(fromIso) || !isCanonicalIso(toIso)) return Number.POSITIVE_INFINITY;
  return (Date.parse(toIso) - Date.parse(fromIso)) / 86_400_000;
}

export function sortedUniqueRecords(records, key) {
  if (!Array.isArray(records)) return { records: [], duplicateKeys: [] };
  const seen = new Set();
  const duplicateKeys = [];
  const normalized = [];
  for (const record of records) {
    const value = record?.[key];
    if (seen.has(value)) duplicateKeys.push(value);
    else seen.add(value);
    normalized.push(record);
  }
  normalized.sort((left, right) => String(left?.[key] || "").localeCompare(String(right?.[key] || "")));
  return { records: normalized, duplicateKeys: uniqueStrings(duplicateKeys) };
}
