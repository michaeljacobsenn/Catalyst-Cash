import fs from "node:fs";
import { isIP } from "node:net";
import path from "node:path";

import {
  AUDITED_LOCATOR_TAGS,
  CANDIDATE_CLASSES,
  candidateFactKey,
  extractAuditedHtmlBlocks,
  exactKeys,
  isNonBlankString,
  isValidIsoDate,
  locatorKey,
  normalizeVisibleText,
  sha256,
} from "./catalog-published-factual-claims-support.mjs";
import {
  CANONICAL_EXTRACTOR_KEYS,
  CANDIDATE_FACT_KEYS,
  CANONICAL_LOCATOR_KEYS,
  COMPARISON_TRANSFORM_IDS,
  DELIVERY_PROOF_KEYS,
  LOCATOR_KEYS,
  SOURCE_REF_KEYS,
} from "./catalog-published-factual-claims-schema.mjs";

const LOCAL_HOST_SUFFIXES = [".example", ".internal", ".invalid", ".local", ".localhost", ".test"];

export function compareJson(label, actual, expected, errors) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    errors.push(`${label} drifted from the canonical generated value`);
  }
}

export function isSafeRepoPath(value) {
  return isNonBlankString(value) &&
    !path.isAbsolute(value) &&
    !value.split("/").includes("..") &&
    value.split(path.sep).join("/") === value;
}

export function isValidPublicHttpsUrl(value) {
  if (!isNonBlankString(value)) return false;
  try {
    const parsed = new URL(value);
    const hostname = parsed.hostname.toLowerCase();
    return parsed.protocol === "https:" &&
      parsed.port === "" &&
      parsed.username === "" &&
      parsed.password === "" &&
      parsed.hash === "" &&
      hostname.includes(".") &&
      isIP(hostname) === 0 &&
      hostname !== "localhost" &&
      !LOCAL_HOST_SUFFIXES.some((suffix) => hostname.endsWith(suffix));
  } catch {
    return false;
  }
}

export function validateRenderedLocator(locator, field, errors) {
  if (!exactKeys(locator, LOCATOR_KEYS, field, errors)) return false;
  if (!AUDITED_LOCATOR_TAGS.includes(locator.tag)) {
    errors.push(`${field}.tag must be one of the centrally audited locator tags`);
  }
  if (!/^[a-f0-9]{64}$/.test(locator.textHash || "")) {
    errors.push(`${field}.textHash must be a lowercase SHA-256 digest`);
  }
  if (!Number.isInteger(locator.occurrence) || locator.occurrence < 0) {
    errors.push(`${field}.occurrence must be a non-negative integer`);
  }
  return true;
}

export function validateDeliveryBinding(row, field, page, errors) {
  if (!page) {
    errors.push(`${field}.renderedPath must name a canonical page inventory entry`);
    return;
  }
  compareJson(`${field}.mirrorPaths`, row.mirrorPaths, page.mirrorPaths, errors);
  if (!exactKeys(row.deliveryProof, DELIVERY_PROOF_KEYS, `${field}.deliveryProof`, errors)) {
    return;
  }
  const expectedMode = page.mirrorPaths.length > 0
    ? "byte-identical-canonical-mirrors"
    : "canonical-page-hash";
  if (row.deliveryProof.mode !== expectedMode) {
    errors.push(`${field}.deliveryProof.mode must be ${expectedMode}`);
  }
  if (row.deliveryProof.pageSha256 !== page.sha256) {
    errors.push(`${field}.deliveryProof.pageSha256 does not match page inventory`);
  }
}

function addDays(isoDate, days) {
  const value = new Date(`${isoDate}T00:00:00.000Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

export function validateLifecycle(
  { effectiveFrom, verifiedAt, expiresAt, status, surfaceId },
  field,
  asOf,
  surfaceById,
  errors,
  allowedStatuses = ["current"],
) {
  for (const [name, value] of Object.entries({ effectiveFrom, verifiedAt, expiresAt })) {
    if (!isValidIsoDate(value)) errors.push(`${field}.${name} must be a valid ISO date`);
  }
  if (!allowedStatuses.includes(status)) {
    errors.push(`${field}.status must be one of ${allowedStatuses.join(", ")}`);
  }
  if (isValidIsoDate(effectiveFrom) && isValidIsoDate(verifiedAt) && effectiveFrom > verifiedAt) {
    errors.push(`${field}.effectiveFrom must not follow its verification date`);
  }
  if (isValidIsoDate(verifiedAt) && verifiedAt > asOf) {
    errors.push(`${field} verification date must not be in the future`);
  }
  if (isValidIsoDate(expiresAt) && expiresAt < asOf) {
    errors.push(`${field}.expiresAt is stale and requires recertification`);
  }
  const slowDays = Number(surfaceById.get(surfaceId)?.freshness?.slowDays);
  if (!Number.isInteger(slowDays) || slowDays < 1) {
    errors.push(`${field}.surfaceId must have a positive contract freshness.slowDays`);
  } else if (isValidIsoDate(verifiedAt) && isValidIsoDate(expiresAt) &&
    expiresAt > addDays(verifiedAt, slowDays)) {
    errors.push(`${field}.expiresAt exceeds the contract review SLA of ${slowDays} days`);
  }
}

export function validateSourceRefs(value, field, root, errors) {
  if (!Array.isArray(value) || value.length === 0) {
    errors.push(`${field} must contain at least one primary source reference`);
    return [];
  }
  const refs = [];
  value.forEach((source, index) => {
    const sourceField = `${field}[${index}]`;
    if (!exactKeys(source, SOURCE_REF_KEYS, sourceField, errors)) return;
    if (!["repo", "url"].includes(source.kind)) {
      errors.push(`${sourceField}.kind must be repo or url`);
    } else if (source.kind === "repo") {
      if (!isSafeRepoPath(source.ref) || !fs.existsSync(path.join(root, source.ref))) {
        errors.push(`${sourceField}.ref must name an existing safe repo path`);
      }
    } else if (!isValidPublicHttpsUrl(source.ref)) {
      errors.push(`${sourceField}.ref must be a public credential-free standard-port HTTPS URL without a fragment`);
    }
    if (source.role !== "primary") errors.push(`${sourceField}.role must be primary`);
    refs.push(source);
  });
  return refs;
}

function normalizedLineMatches(source, contextHash) {
  return source.split(/\r?\n/)
    .map((line) => normalizeVisibleText(line))
    .filter((line) => line && sha256(line) === contextHash);
}

function decodeJsonPointerToken(value) {
  return value.replace(/~1/g, "/").replace(/~0/g, "~");
}

function resolveJsonPointer(payload, selector) {
  if (selector === "") return payload;
  if (!selector.startsWith("/")) return undefined;
  return selector.slice(1).split("/")
    .map(decodeJsonPointerToken)
    .reduce((value, token) => value?.[token], payload);
}

function stableCanonicalValue(value) {
  if (["string", "number", "boolean"].includes(typeof value) || value === null) {
    return normalizeVisibleText(String(value));
  }
  return null;
}

function canonicalContext(root, sourcePath, locator, field, errors, cache) {
  if (!exactKeys(locator, CANONICAL_LOCATOR_KEYS, `${field}.canonicalLocator`, errors)) {
    return null;
  }
  if (!isSafeRepoPath(sourcePath) || !fs.existsSync(path.join(root, sourcePath))) {
    errors.push(`${field}.sourcePath must name an existing safe repo path`);
    return null;
  }
  if (!Number.isInteger(locator.occurrence) || locator.occurrence < 0) {
    errors.push(`${field}.canonicalLocator.occurrence must be a non-negative integer`);
    return null;
  }
  if (!/^[a-f0-9]{64}$/.test(locator.contextHash || "")) {
    errors.push(`${field}.canonicalLocator.contextHash must be a lowercase SHA-256 digest`);
    return null;
  }
  const absolute = path.join(root, sourcePath);
  const sourceKey = "source:" + sourcePath;
  const source = cache.has(sourceKey)
    ? cache.get(sourceKey)
    : fs.readFileSync(absolute, "utf8");
  cache.set(sourceKey, source);

  if (locator.kind === "source-line") {
    if (locator.selector !== "normalized-line") {
      errors.push(`${field}.canonicalLocator.selector must be normalized-line`);
      return null;
    }
    return normalizedLineMatches(source, locator.contextHash)[locator.occurrence] || null;
  }
  if (locator.kind === "html-block") {
    const blocksKey = "html-blocks:" + sourcePath;
    const blocks = cache.has(blocksKey)
      ? cache.get(blocksKey)
      : extractAuditedHtmlBlocks(source, sourcePath);
    cache.set(blocksKey, blocks);
    const matches = blocks.filter((block) => locatorKey(block.locator) === locator.selector);
    const block = matches[locator.occurrence] || null;
    if (!block || block.locator.textHash !== locator.contextHash) return null;
    return block.text;
  }
  if (locator.kind === "json-pointer") {
    let value;
    try {
      value = resolveJsonPointer(JSON.parse(source), locator.selector);
    } catch {
      value = undefined;
    }
    const normalized = stableCanonicalValue(value);
    if (normalized === null || sha256(normalized) !== locator.contextHash || locator.occurrence !== 0) {
      return null;
    }
    return normalized;
  }
  errors.push(`${field}.canonicalLocator.kind is unsupported`);
  return null;
}

function extractedCanonicalValue(context, extractor, field, errors) {
  if (!exactKeys(extractor, CANONICAL_EXTRACTOR_KEYS, `${field}.canonicalExtractor`, errors)) {
    return null;
  }
  if (extractor.kind === "whole-value") {
    if (extractor.argument !== null) {
      errors.push(`${field}.canonicalExtractor.argument must be null for whole-value`);
      return null;
    }
    return context;
  }
  if (extractor.kind === "literal-substring") {
    if (!isNonBlankString(extractor.argument) || !context?.includes(extractor.argument)) {
      errors.push(`${field}.canonicalExtractor.argument must occur in resolved source context`);
      return null;
    }
    return extractor.argument;
  }
  errors.push(`${field}.canonicalExtractor.kind is unsupported`);
  return null;
}

function numericTokens(value) {
  return String(value).match(/[-+]?\$?\d[\d,.]*%?/g) || [];
}

function valuesMatch(canonical, rendered, transformId) {
  if (transformId === "exact-normalized-text") {
    return normalizeVisibleText(canonical) === normalizeVisibleText(rendered);
  }
  if (transformId === "case-insensitive-text") {
    return normalizeVisibleText(canonical).toLowerCase() === normalizeVisibleText(rendered).toLowerCase();
  }
  if (transformId === "numeric-token-equality") {
    return JSON.stringify(numericTokens(canonical)) === JSON.stringify(numericTokens(rendered));
  }
  return false;
}

export function validateCanonicalParity(row, field, root, errors, cache = new Map()) {
  const context = canonicalContext(
    root,
    row.sourcePath,
    row.canonicalLocator,
    field,
    errors,
    cache,
  );
  if (context === null) {
    errors.push(`${field}.canonicalLocator does not resolve against current source bytes`);
    return;
  }
  const canonical = extractedCanonicalValue(context, row.canonicalExtractor, field, errors);
  if (canonical === null) return;
  if (!COMPARISON_TRANSFORM_IDS.has(row.comparisonTransformId)) {
    errors.push(`${field}.comparisonTransformId is unsupported`);
  } else if (!valuesMatch(canonical, row.claimValue, row.comparisonTransformId)) {
    errors.push(`${field}.claimValue does not match the resolved canonical value`);
  }
  if (row.canonicalValueHash !== sha256(canonical)) {
    errors.push(`${field}.canonicalValueHash must hash the actually resolved canonical value`);
  }
}

export function validateCandidateFact(value, field, errors) {
  if (!exactKeys(value, CANDIDATE_FACT_KEYS, field, errors)) return null;
  if (!CANDIDATE_CLASSES.includes(value.candidateClass)) {
    errors.push(field + ".candidateClass is unsupported");
  }
  if (!isNonBlankString(value.value) || value.valueHash !== sha256(value.value)) {
    errors.push(field + ".valueHash must hash a non-blank exact matched value");
  }
  if (!Number.isInteger(value.occurrence) || value.occurrence < 0) {
    errors.push(field + ".occurrence must be a non-negative integer");
  }
  return value;
}

export function candidateCoverageKey(htmlPath, locator, fact) {
  return htmlPath + "|" + locatorKey(locator) + "|" + candidateFactKey(fact);
}
