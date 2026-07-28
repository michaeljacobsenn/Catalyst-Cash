import fs from "node:fs";
import path from "node:path";

export const SOURCE_COVERAGE_SCHEMA_VERSION = 3;
export const MAINTENANCE_CLASSES = Object.freeze([
  "external-source",
  "durable-internal-approval-or-telemetry",
  "link-health-and-semantic-audit",
  "deterministic-telemetry-and-frontier",
  "editorial-approval-and-citations",
  "methodology-and-approval",
  "derived",
  "compatibility-gated",
]);
export const SECTION_PUBLICATIONS = Object.freeze([
  "published",
  "compatibility-gated",
]);

const METADATA_KEYS = new Set([
  "version",
  "catalogVersion",
  "schemaVersion",
  "generatedAt",
  "reviewedAt",
  "catalogReviewedAt",
  "signature",
  "metadata",
]);
const DEBT_KEYS = [
  "missingSourceRowIds",
  "invalidSourceRowIds",
  "missingVerificationDateRowIds",
  "invalidVerificationDateRowIds",
];
export const TOP_LEVEL_KEYS = [
  "schemaVersion",
  "contractVersion",
  "establishedAt",
  "policy",
  "migrationDebt",
  "surfaces",
  "sections",
];
export const SURFACE_RULE_KEYS = [
  "maintenanceClass",
  "publishedSections",
  "compatibilityGatedSections",
];
export const SECTION_RULE_KEYS = [
  "surfaceId",
  "publication",
  "payloadFile",
  "rowAdapter",
  "rowIdField",
  "evidence",
  "evidenceExemptRowIds",
  "rowIds",
  "debt",
];

export function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function isNonBlankString(value) {
  return typeof value === "string" && value.trim() === value && value.length > 0;
}

export function exactKeys(value, expected, field, errors) {
  if (!isPlainObject(value)) {
    errors.push(field + " must be an object");
    return false;
  }
  const actual = Object.keys(value).sort();
  const wanted = [...expected].sort();
  if (JSON.stringify(actual) !== JSON.stringify(wanted)) {
    errors.push(field + " keys must be exactly " + wanted.join(", "));
    return false;
  }
  return true;
}

export function validateSortedUniqueStrings(value, field, errors) {
  if (!Array.isArray(value)) {
    errors.push(field + " must be a sorted array of unique strings");
    return [];
  }
  const valid = [];
  const seen = new Set();
  value.forEach((entry, index) => {
    if (!isNonBlankString(entry)) {
      errors.push(field + "[" + index + "] must be a non-blank trimmed string");
      return;
    }
    if (seen.has(entry)) errors.push(field + " contains duplicate " + entry);
    seen.add(entry);
    valid.push(entry);
  });
  const sorted = [...valid].sort((left, right) => left.localeCompare(right));
  if (JSON.stringify(valid) !== JSON.stringify(sorted)) {
    errors.push(field + " must be sorted lexicographically");
  }
  return valid;
}

export function setDifference(left, right) {
  const rightSet = new Set(right);
  return left.filter((value) => !rightSet.has(value));
}

export function compareExactIdSets(label, actual, expected, errors) {
  const actualSorted = [...new Set(actual)].sort((left, right) => left.localeCompare(right));
  const expectedSorted = [...new Set(expected)].sort((left, right) => left.localeCompare(right));
  const added = setDifference(actualSorted, expectedSorted);
  const missing = setDifference(expectedSorted, actualSorted);
  if (added.length > 0 || missing.length > 0) {
    errors.push(
      label + " drift; added=" + (added.join(",") || "none") +
      "; missing=" + (missing.join(",") || "none"),
    );
  }
}

export function emptyDebt() {
  return {
    missingSourceRowIds: [],
    invalidSourceRowIds: [],
    missingVerificationDateRowIds: [],
    invalidVerificationDateRowIds: [],
  };
}

export function validateDebt(value, field, errors) {
  if (!exactKeys(value, DEBT_KEYS, field, errors)) return emptyDebt();
  const normalized = {};
  for (const key of DEBT_KEYS) {
    normalized[key] = validateSortedUniqueStrings(value[key], field + "." + key, errors);
  }
  return normalized;
}

export function compareDebt(sectionId, actual, baseline, errors) {
  for (const key of DEBT_KEYS) {
    const added = setDifference(actual[key], baseline[key]);
    const cleared = setDifference(baseline[key], actual[key]);
    if (added.length > 0 || cleared.length > 0) {
      errors.push(
        sectionId + " " + key + " debt drift; added=" + (added.join(",") || "none") +
        "; cleared=" + (cleared.join(",") || "none"),
      );
    }
  }
}

function isValidHttpsSource(value) {
  if (!isNonBlankString(value)) return false;
  try {
    const parsed = new URL(value);
    return (
      parsed.protocol === "https:" &&
      parsed.hostname.length > 0 &&
      parsed.username.length === 0 &&
      parsed.password.length === 0
    );
  } catch {
    return false;
  }
}

export function isValidVerificationDate(value) {
  if (!isNonBlankString(value)) return false;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const parsed = new Date(value + "T00:00:00.000Z");
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
  }
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value)) return false;
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime())) return false;
  const normalized = value.includes(".")
    ? value.replace(/\.(\d{1,3})Z$/, (_, digits) => "." + digits.padEnd(3, "0") + "Z")
    : value.replace(/Z$/, ".000Z");
  return parsed.toISOString() === normalized;
}

function evidenceDisposition(value, validator) {
  if (value == null || (typeof value === "string" && value.trim().length === 0)) return "missing";
  return validator(value) ? "valid" : "invalid";
}

export function contractPayloadOwners(contract, errors) {
  const owners = new Map();
  const surfaces = Array.isArray(contract?.surfaces) ? contract.surfaces : [];
  for (const [index, surface] of surfaces.entries()) {
    if (!isNonBlankString(surface?.id)) {
      errors.push("contract.surfaces[" + index + "].id must be a non-blank string");
      continue;
    }
    for (const signal of Array.isArray(surface.signals) ? surface.signals : []) {
      if (typeof signal !== "string" || !signal.startsWith("payload:")) continue;
      const sectionId = signal.slice("payload:".length);
      if (!isNonBlankString(sectionId)) {
        errors.push("contract surface " + surface.id + " contains an invalid payload signal");
      } else if (owners.has(sectionId)) {
        errors.push(
          "contract payload " + sectionId + " is owned by both " +
          owners.get(sectionId) + " and " + surface.id,
        );
      } else {
        owners.set(sectionId, surface.id);
      }
    }
  }
  return owners;
}

export function maintenanceClassForSurface(surface) {
  const specializedClasses = {
    CANCELLATION_LINKS: "link-health-and-semantic-audit",
    MERCHANT_DATABASE: "deterministic-telemetry-and-frontier",
    NEGOTIATION_TEMPLATES: "editorial-approval-and-citations",
    VALUATIONS: "methodology-and-approval",
  };
  if (specializedClasses[surface?.id]) return specializedClasses[surface.id];
  if (surface?.classification === "future-gated") return "compatibility-gated";
  if (Number(surface?.sources?.minimumPrimarySources || 0) > 0) return "external-source";
  if (surface?.classification === "derived") return "derived";
  return "durable-internal-approval-or-telemetry";
}

function mirroredJsonFileNames(root) {
  const names = new Set();
  for (const relative of ["public/data", "site/data"]) {
    const directory = path.join(root, relative);
    if (!fs.existsSync(directory)) continue;
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (entry.isFile() && entry.name.endsWith(".json")) names.add(entry.name);
    }
  }
  return [...names].sort((left, right) => left.localeCompare(right));
}

export function discoverMirroredPayloads(root) {
  const errors = [];
  const payloads = {};
  for (const fileName of mirroredJsonFileNames(root)) {
    const publicPath = path.join(root, "public/data", fileName);
    const sitePath = path.join(root, "site/data", fileName);
    if (!fs.existsSync(publicPath) || !fs.existsSync(sitePath)) {
      errors.push(fileName + " must exist in both public/data and site/data");
      continue;
    }
    const publicBytes = fs.readFileSync(publicPath);
    const siteBytes = fs.readFileSync(sitePath);
    if (!publicBytes.equals(siteBytes)) {
      errors.push("public/data/" + fileName + " and site/data/" + fileName + " are not byte-identical");
    }
    try {
      const payload = JSON.parse(publicBytes.toString("utf8"));
      if (!isPlainObject(payload)) errors.push("public/data/" + fileName + " must contain a JSON object");
      else payloads[fileName] = payload;
    } catch (error) {
      errors.push("public/data/" + fileName + " is not valid JSON: " + error.message);
    }
  }
  if (Object.keys(payloads).length === 0) {
    errors.push("No mirrored catalog payload files were discovered");
  }
  return { errors, payloads };
}

export function publishedSectionsFromPayloads(payloads, errors) {
  const sections = new Map();
  for (const fileName of Object.keys(payloads).sort((left, right) => left.localeCompare(right))) {
    const payload = payloads[fileName];
    if (!isPlainObject(payload)) {
      errors.push("payloads." + fileName + " must be an object");
      continue;
    }
    for (const sectionId of Object.keys(payload).sort((left, right) => left.localeCompare(right))) {
      if (METADATA_KEYS.has(sectionId)) continue;
      if (sections.has(sectionId)) {
        errors.push(
          "Published section " + sectionId + " appears in both " +
          sections.get(sectionId).payloadFile + " and " + fileName,
        );
        continue;
      }
      sections.set(sectionId, { payloadFile: fileName, value: payload[sectionId] });
    }
  }
  return sections;
}

function addRow(rows, seenIds, sectionId, id, row, errors) {
  if (!isNonBlankString(id)) {
    errors.push(sectionId + " contains a row without a stable string id");
    return;
  }
  if (seenIds.has(id)) {
    errors.push(sectionId + " contains duplicate stable row id " + id);
    return;
  }
  seenIds.add(id);
  rows.push({ id, row });
}

export function enumerateRows(sectionId, value, rule, errors) {
  const rows = [];
  const seenIds = new Set();
  if (rule.rowAdapter === "object-entries") {
    if (!isPlainObject(value)) {
      errors.push(sectionId + " must be a published object");
      return rows;
    }
    for (const [id, row] of Object.entries(value)) addRow(rows, seenIds, sectionId, id, row, errors);
  } else if (rule.rowAdapter === "rewards-evidence-rows") {
    if (!isPlainObject(value) || !isPlainObject(value.rows)) {
      errors.push(sectionId + " must be a published rewards evidence receipt with rows");
      return rows;
    }
    for (const [id, row] of Object.entries(value.rows)) {
      const resolvedSource = row?.resolvedRow?.source;
      if (isPlainObject(row) && row.sourceUrl !== undefined && row.sourceUrl !== resolvedSource) {
        errors.push(sectionId + " row " + id + " sourceUrl conflicts with resolvedRow.source");
      }
      const auditedRow = isPlainObject(row) && row.sourceUrl === undefined
        ? { ...row, sourceUrl: resolvedSource }
        : row;
      addRow(rows, seenIds, sectionId, id, auditedRow, errors);
    }
  } else if (rule.rowAdapter === "array-field") {
    if (!Array.isArray(value)) {
      errors.push(sectionId + " must be a published array");
      return rows;
    }
    for (const row of value) {
      addRow(rows, seenIds, sectionId, row?.[rule.rowIdField], row, errors);
    }
  } else if (rule.rowAdapter === "idle-cash-rate-policy") {
    if (!isPlainObject(value)) {
      errors.push(sectionId + " must be a published idle-cash policy object");
      return rows;
    }
    for (const [key, row] of Object.entries(value)) {
      if (key !== "depositInsurance" && key !== "benchmarkRates") {
        addRow(rows, seenIds, sectionId, "policy:" + key, { value: row }, errors);
      }
    }
    addRow(rows, seenIds, sectionId, "depositInsurance", value.depositInsurance, errors);
    if (!Array.isArray(value.benchmarkRates)) {
      errors.push(sectionId + ".benchmarkRates must be an array");
    } else {
      for (const row of value.benchmarkRates) {
        const bank = isNonBlankString(row?.bank) ? row.bank : "";
        const name = isNonBlankString(row?.name) ? row.name : "";
        addRow(
          rows,
          seenIds,
          sectionId,
          bank && name ? "benchmarkRates:" + bank + "|" + name : "",
          row,
          errors,
        );
      }
    }
  } else {
    errors.push(sectionId + " has unsupported rowAdapter " + String(rule.rowAdapter));
  }
  return rows.sort((left, right) => left.id.localeCompare(right.id));
}

export function validateEvidenceDescriptor(descriptor, field, errors) {
  if (!isPlainObject(descriptor) || !isNonBlankString(descriptor.mode)) {
    errors.push(field + " must declare an evidence mode");
    return false;
  }
  const expectedKeys = {
    "row-field": ["mode", "field"],
    "row-value": ["mode"],
    "companion-field": ["mode", "sectionId", "field"],
    absent: ["mode"],
  }[descriptor.mode];
  if (!expectedKeys) {
    errors.push(field + ".mode is unsupported: " + String(descriptor.mode));
    return false;
  }
  exactKeys(descriptor, expectedKeys, field, errors);
  if (expectedKeys.includes("field") && !isNonBlankString(descriptor.field)) {
    errors.push(field + ".field must be a non-blank string");
  }
  if (expectedKeys.includes("sectionId") && !isNonBlankString(descriptor.sectionId)) {
    errors.push(field + ".sectionId must be a non-blank string");
  }
  return true;
}

function resolveEvidenceValue(descriptor, record, publishedSections) {
  if (descriptor.mode === "absent") return undefined;
  if (descriptor.mode === "row-value") return record.row;
  if (descriptor.mode === "row-field") return record.row?.[descriptor.field];
  if (descriptor.mode === "companion-field") {
    const companion = publishedSections.get(descriptor.sectionId)?.value;
    return isPlainObject(companion) ? companion[record.id]?.[descriptor.field] : undefined;
  }
  return undefined;
}

export function actualDebtForRows(rows, evidence, publishedSections, evidenceExemptRowIds) {
  const debt = emptyDebt();
  const exempt = new Set(evidenceExemptRowIds);
  for (const record of rows) {
    if (exempt.has(record.id)) continue;
    const sourceDisposition = evidenceDisposition(
      resolveEvidenceValue(evidence.source, record, publishedSections),
      isValidHttpsSource,
    );
    const dateDisposition = evidenceDisposition(
      resolveEvidenceValue(evidence.verificationDate, record, publishedSections),
      isValidVerificationDate,
    );
    if (sourceDisposition === "missing") debt.missingSourceRowIds.push(record.id);
    else if (sourceDisposition === "invalid") debt.invalidSourceRowIds.push(record.id);
    if (dateDisposition === "missing") debt.missingVerificationDateRowIds.push(record.id);
    else if (dateDisposition === "invalid") debt.invalidVerificationDateRowIds.push(record.id);
  }
  return debt;
}
