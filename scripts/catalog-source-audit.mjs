import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PUBLIC_PATH = path.join(ROOT, "public/data/catalog.json");
const SITE_PATH = path.join(ROOT, "site/data/catalog.json");
const BASELINE_PATH = path.join(ROOT, "catalog/evidence/source-coverage-baseline.json");
const GATED_SECTIONS = [
  "PUBLIC_CARD_INCENTIVES",
  "MERCHANT_IDENTITY_RULES",
  "BRAND_ASSET_REGISTRY",
  "ISSUER_CARD_PICKER",
];
const TRACKED_SECTIONS = [
  "REWARDS_CATALOG",
  "PUBLIC_OFFERS",
  "PUBLIC_WELCOME_BONUSES",
  "CARD_ART",
];

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function isPlainRecord(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function entriesForSection(section, value, rule, errors) {
  if (rule.kind === "array") {
    if (!Array.isArray(value)) {
      errors.push(section + " must be a published array");
      return [];
    }
    const seenIds = new Set();
    return value.map((row, index) => {
      const id = typeof row?.id === "string" ? row.id.trim() : "";
      if (!id) errors.push(section + " row " + index + " is missing a stable id");
      if (id && seenIds.has(id)) errors.push(section + " contains duplicate id " + id);
      if (id) seenIds.add(id);
      return [id || "#" + index, row];
    });
  }

  if (rule.kind === "object") {
    if (!isPlainRecord(value)) {
      errors.push(section + " must be a published object");
      return [];
    }
    return Object.entries(value);
  }

  errors.push(section + " baseline has unsupported kind " + String(rule.kind));
  return [];
}

function hasEvidenceValue(row, field) {
  return typeof row?.[field] === "string" && row[field].trim().length > 0;
}

function isValidHttpsSource(value) {
  if (typeof value !== "string" || value.trim() !== value || value.length === 0) return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:" && parsed.hostname.length > 0;
  } catch {
    return false;
  }
}

function isValidVerificationDate(value) {
  if (typeof value !== "string" || value.trim() !== value) return false;
  if (!/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z)?$/.test(value)) return false;
  const normalized = value.length === 10 ? value + "T00:00:00.000Z" : value;
  return Number.isFinite(Date.parse(normalized));
}

function checkRequiredEvidence(section, ids, rowsById, field, validator, label, errors) {
  if (!Array.isArray(ids)) return;
  for (const id of ids) {
    const row = rowsById.get(id);
    if (!row) {
      errors.push(section + " removed evidence-bearing row " + id);
    } else if (!validator(row[field])) {
      errors.push(section + " row " + id + " lost valid " + label);
    }
  }
}

const publicBytes = fs.readFileSync(PUBLIC_PATH);
const siteBytes = fs.readFileSync(SITE_PATH);
const catalog = JSON.parse(publicBytes.toString("utf8"));
const baseline = readJson(BASELINE_PATH);
const errors = [];
const metrics = [];

if (!publicBytes.equals(siteBytes)) {
  errors.push("public/data/catalog.json and site/data/catalog.json are not byte-identical");
}

for (const section of GATED_SECTIONS) {
  if (Object.hasOwn(catalog, section)) {
    errors.push(`${section} is compatibility-gated and must remain unpublished`);
  }
}

if (baseline.schemaVersion !== 2) {
  errors.push("source-coverage baseline schemaVersion must be 2");
}
for (const section of TRACKED_SECTIONS) {
  if (!isPlainRecord(baseline.sections?.[section])) {
    errors.push("source-coverage baseline is missing " + section);
  }
}

for (const section of TRACKED_SECTIONS) {
  const rule = baseline.sections?.[section];
  if (!isPlainRecord(rule)) continue;

  const entries = entriesForSection(section, catalog[section], rule, errors);
  const rowsById = new Map(entries);
  if (!Number.isInteger(rule.minRows) || rule.minRows < 1) {
    errors.push(section + " baseline minRows must be a positive integer");
  } else if (entries.length < rule.minRows) {
    errors.push(section + " row count " + entries.length + " is below ratchet " + rule.minRows);
  }

  const invalidSources = entries.filter(
    ([, row]) => hasEvidenceValue(row, rule.sourceField) && !isValidHttpsSource(row[rule.sourceField]),
  );
  const invalidVerificationDates = entries.filter(
    ([, row]) => hasEvidenceValue(row, rule.verificationField) && !isValidVerificationDate(row[rule.verificationField]),
  );
  for (const [id] of invalidSources) {
    errors.push(section + " row " + id + " has an invalid HTTPS " + rule.sourceField);
  }
  for (const [id] of invalidVerificationDates) {
    errors.push(section + " row " + id + " has an invalid ISO " + rule.verificationField);
  }

  const missingSource = entries.filter(
    ([, row]) => !isValidHttpsSource(row?.[rule.sourceField]),
  ).length;
  const missingVerification = entries.filter(
    ([, row]) => !isValidVerificationDate(row?.[rule.verificationField]),
  ).length;
  const sourceCoverage = entries.length
    ? (((entries.length - missingSource) / entries.length) * 100).toFixed(1)
    : "0.0";
  const verificationCoverage = entries.length
    ? (((entries.length - missingVerification) / entries.length) * 100).toFixed(1)
    : "0.0";

  metrics.push({
    section,
    count: entries.length,
    missingSource,
    missingVerification,
    sourceCoverage,
    verificationCoverage,
  });

  if (!Number.isInteger(rule.maxMissingSource) || rule.maxMissingSource < 0) {
    errors.push(section + " baseline maxMissingSource must be a non-negative integer");
  } else if (missingSource > rule.maxMissingSource) {
    errors.push(
      section + " missing " + rule.sourceField + ": " + missingSource + " exceeds ratchet " + rule.maxMissingSource,
    );
  }
  if (!Number.isInteger(rule.maxMissingVerification) || rule.maxMissingVerification < 0) {
    errors.push(section + " baseline maxMissingVerification must be a non-negative integer");
  } else if (missingVerification > rule.maxMissingVerification) {
    errors.push(
      section + " missing " + rule.verificationField + ": " + missingVerification + " exceeds ratchet " + rule.maxMissingVerification,
    );
  }

  checkRequiredEvidence(
    section,
    rule.requiredSourceIds,
    rowsById,
    rule.sourceField,
    isValidHttpsSource,
    rule.sourceField,
    errors,
  );
  checkRequiredEvidence(
    section,
    rule.requiredVerificationIds,
    rowsById,
    rule.verificationField,
    isValidVerificationDate,
    rule.verificationField,
    errors,
  );
}

for (const row of metrics) {
  console.log(
    `${row.section}: ${row.count} rows, source ${row.sourceCoverage}% (${row.missingSource} missing), verification ${row.verificationCoverage}% (${row.missingVerification} missing)`,
  );
}

if (errors.length > 0) {
  console.error("\nCatalog source audit failed:");
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log("\nCatalog shape, HTTPS/date evidence ratchets, gated-section absence, and public/site parity passed.");
