import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { JSDOM } from "jsdom";

export const PUBLISHED_FACTUAL_CLAIMS_PATH =
  "catalog/evidence/published-factual-claims.json";
export const PRODUCT_CLAIMS_SURFACE_ID =
  "PUBLISHED_PRODUCT_AND_POLICY_CLAIMS";
export const COMPETITOR_CLAIMS_SURFACE_ID =
  "COMPETITOR_REFERENCE_CLAIMS";
export const PRODUCT_CLAIMS_SIGNAL =
  `input:${PUBLISHED_FACTUAL_CLAIMS_PATH}#productClaims`;
export const COMPETITOR_CLAIMS_SIGNAL =
  `input:${PUBLISHED_FACTUAL_CLAIMS_PATH}#competitorClaims`;
export const PUBLISHED_FACTUAL_CLAIMS_SCHEMA_VERSION = 1;

export const CANDIDATE_CLASSES = Object.freeze([
  "app-store",
  "calendar-date",
  "categorical-product-claim",
  "competitor",
  "currency",
  "duration",
  "legal-financial-policy",
  "numeric",
  "percent",
  "privacy-security",
  "product-limit",
  "product-policy",
  "provider",
  "retention",
]);

export const REQUIRED_SCANNER_EXEMPTIONS = Object.freeze([
  Object.freeze({
    candidateClass: "html-attribute-number",
    disposition: "not-visible-claim-candidate",
    rationale:
      "Decorative dimensions, CSS values, data attributes, and non-SEO accessibility metadata are not visible maintained facts; title, description, Open Graph, Twitter, and JSON-LD content remain audited.",
    scope: "site/**/*.html",
  }),
  Object.freeze({
    candidateClass: "url-embedded-year",
    disposition: "not-visible-claim-candidate",
    rationale:
      "Years that occur only inside href or src URL attributes identify resources and are not visible maintained claims.",
    scope: "site/**/*.html",
  }),
]);

const PRIMARY_VISIBLE_TAGS = [
  "p", "li", "td", "th", "summary", "h1", "h2", "h3", "h4", "h5", "h6",
  "dt", "dd", "caption", "figcaption", "a", "button",
];
const FALLBACK_VISIBLE_TAGS = ["small", "div", "span", "strong"];
const PRIMARY_VISIBLE_SELECTOR = PRIMARY_VISIBLE_TAGS.join(", ");
const FALLBACK_VISIBLE_SELECTOR = FALLBACK_VISIBLE_TAGS.join(", ");
export const AUDITED_LOCATOR_TAGS = Object.freeze(
  [...new Set([
    "title",
    "meta",
    "jsonld",
    ...PRIMARY_VISIBLE_TAGS,
    ...FALLBACK_VISIBLE_TAGS,
  ])].sort((left, right) => left.localeCompare(right))
);
const OMIT_SELECTOR = "script, style, template, noscript, svg";
const FACT_PATTERNS = Object.freeze([
  ["app-store", /\b(?:App Store|Apple subscription|in-app purchase|iOS paywall|paid plan prices)\b/gi],
  ["calendar-date", /\b(?:19|20)\d{2}(?:-\d{2}-\d{2})?\b/g],
  ["categorical-product-claim", /\b(?:ad-free|all (?:plans|features)|available|availability|bank-level encryption|cancel anytime|data sharing|delete (?:your |account |all )?data|eligible|eligibility|export(?:ed|s|ing)?|manual entry|no ads?|offline|read-only|refresh(?:es|ed|ing)?|share(?:s|d|ing)? data|sync(?:s|ed|ing)?|train(?:ed|ing)? (?:on |with )?(?:your |customer |user )?data|unlimited|works? offline)\b/gi],
  ["competitor", /\b(?:CardPointers|Copilot|MaxRewards|Mint|Monarch|Origin|Quicken|Rocket Money|YNAB)\b/gi],
  ["currency", /(?:\$\s*\d+(?:[.,]\d+)*|\b\d[\d,.]*\s+dollars?\b)/gi],
  ["duration", /\b(?:\d[\d,.]*|one|two|three|four|five|six|seven|eight|nine|ten|twelve|twenty-four|thirty)\s*(?:-| )?(?:hour|day|week|month|year)s?\b|\b(?:daily|weekly|monthly|annually|annual|yearly)\b/gi],
  ["legal-financial-policy", /(?:\beducational (?:information )?only\b|\bnot (?:tax,? |legal,? |investment,? |financial )+advice\b|\bdoes not provide (?:tax|legal|investment|financial) advice\b)/gi],
  ["percent", /(?:\b\d+(?:\.\d+)?\s*%|\bpercent(?:age)?\b)/gi],
  ["privacy-security", /\b(?:bank credentials|credentials|data (?:is|are) not (?:sold|used to train)|does not (?:sell|store)|do not (?:sell|store)|encrypted|encryption|local-first|not used to train|privacy|secure storage|sell (?:your )?(?:spending|financial|personal) data|user-controlled deletion)\b/gi],
  ["product-limit", /(?:\bup to\s+\d[\d,.]*\b|\b\d[\d,.]*\s+(?:account|audit|bank|card|categor|chat|institution|request|transaction)s?\b|\b\d[\d,.]*\s+(?:AskAI|Plaid)\b|\b\d[\d,.]*\s+(?:per|each)\s+(?:day|month|year)\b|\blast\s+\d[\d,.]*\s+(?:day|month|year)s?\b|\bfree supports?\s+\d[\d,.]*\b)/gi],
  ["product-policy", /(?:\bmanual (?:entry|records?).*?(?:complete|first-class|remain|works?)\b|\bPlaid (?:is )?optional\b|\bno (?:auto-renew|bank credentials|third-party ad(?:vertising)? tracking)\b|\bdoes not (?:store bank|use .*?tracking)\b|\bnot used to train\b)/gi],
  ["provider", /\b(?:Anthropic|Apple|Claude|GPT(?:-[A-Za-z0-9.]+)?|OpenAI|Plaid|RevenueCat)\b/gi],
  ["retention", /\b(?:purge[ds]?|retai(?:n|ned|ns)|retention|stored for|keeps? .*?(?:hour|day|month|year)|logs? .*?(?:hour|day|month|year))\b/gi],
]);
const NUMERIC_PATTERN = /(?:^|[^A-Za-z])\d+(?:[.,]\d+)*(?=$|[^A-Za-z])/g;
const NUMERIC_SUPERSEDING_CLASSES = new Set([
  "calendar-date", "currency", "duration", "percent", "product-limit",
]);

export function sha256(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

export function sha256File(filePath) {
  return sha256(fs.readFileSync(filePath));
}

export function toPosix(value) {
  return value.split(path.sep).join("/");
}

export function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function isNonBlankString(value) {
  return typeof value === "string" && value.trim() === value && value.length > 0;
}

export function exactKeys(value, expected, field, errors) {
  if (!isPlainObject(value)) {
    errors.push(`${field} must be an object`);
    return false;
  }
  const actual = Object.keys(value).sort();
  const wanted = [...expected].sort();
  if (JSON.stringify(actual) !== JSON.stringify(wanted)) {
    errors.push(`${field} keys must be exactly ${wanted.join(", ")}`);
    return false;
  }
  return true;
}

export function validateSortedUniqueStrings(value, field, errors) {
  if (!Array.isArray(value)) {
    errors.push(`${field} must be a sorted array of unique strings`);
    return [];
  }
  const valid = [];
  const seen = new Set();
  value.forEach((entry, index) => {
    if (!isNonBlankString(entry)) {
      errors.push(`${field}[${index}] must be a non-blank trimmed string`);
      return;
    }
    if (seen.has(entry)) errors.push(`${field} contains duplicate ${entry}`);
    seen.add(entry);
    valid.push(entry);
  });
  const sorted = [...valid].sort((left, right) => left.localeCompare(right));
  if (JSON.stringify(valid) !== JSON.stringify(sorted)) {
    errors.push(`${field} must be sorted lexicographically`);
  }
  return valid;
}

export function isValidIsoDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || "")) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export function normalizeVisibleText(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function addPatternFacts(text, candidateClass, pattern, output) {
  pattern.lastIndex = 0;
  for (const match of text.matchAll(pattern)) {
    const value = normalizeVisibleText(match[0]);
    if (!value) continue;
    output.push({
      candidateClass,
      value,
      start: match.index,
      end: match.index + match[0].length,
    });
  }
}

export function candidateFactKey(fact) {
  return fact.candidateClass + ":" + fact.valueHash + ":" + fact.occurrence;
}

export function extractCandidateFacts(text) {
  const raw = [];
  for (const [candidateClass, pattern] of FACT_PATTERNS) {
    addPatternFacts(text, candidateClass, pattern, raw);
  }
  const superseding = raw.filter((fact) => NUMERIC_SUPERSEDING_CLASSES.has(fact.candidateClass));
  const numeric = [];
  addPatternFacts(text, "numeric", NUMERIC_PATTERN, numeric);
  raw.push(...numeric.filter((fact) =>
    !superseding.some((other) => fact.start < other.end && fact.end > other.start)
  ));
  raw.sort((left, right) =>
    left.start - right.start ||
    left.candidateClass.localeCompare(right.candidateClass) ||
    left.value.localeCompare(right.value)
  );
  const occurrences = new Map();
  const facts = raw.map(({ candidateClass, value }) => {
    const valueHash = sha256(value);
    const base = candidateClass + ":" + valueHash;
    const occurrence = occurrences.get(base) || 0;
    occurrences.set(base, occurrence + 1);
    return { candidateClass, value, valueHash, occurrence };
  });
  return facts.sort((left, right) =>
    candidateFactKey(left).localeCompare(candidateFactKey(right))
  );
}

export function classifyVisibleText(text) {
  return [...new Set(extractCandidateFacts(text).map((fact) => fact.candidateClass))]
    .sort((left, right) => left.localeCompare(right));
}

export function locatorKey(locator) {
  return `${locator.tag}:${locator.textHash}:${locator.occurrence}`;
}

function appendAuditedBlock(blocks, occurrences, tag, value, htmlPath) {
  const text = normalizeVisibleText(value);
  if (!text) return;
  const textHash = sha256(text);
  const occurrenceKey = tag + ":" + textHash;
  const occurrence = occurrences.get(occurrenceKey) || 0;
  occurrences.set(occurrenceKey, occurrence + 1);
  blocks.push({ htmlPath, locator: { tag, textHash, occurrence }, text });
}

function jsonLdTextValues(value, key = "") {
  if (Array.isArray(value)) return value.flatMap((entry) => jsonLdTextValues(entry, key));
  if (isPlainObject(value)) {
    return Object.entries(value).flatMap(([childKey, child]) =>
      jsonLdTextValues(child, childKey)
    );
  }
  if (!["string", "number"].includes(typeof value)) return [];
  const text = String(value);
  if (/^(?:https?:|data:)/i.test(text) || /^(?:url|image|sameAs|@id)$/i.test(key)) return [];
  return [text];
}

function isHiddenFromPublishedView(element) {
  for (let current = element; current; current = current.parentElement) {
    if (current.hasAttribute("hidden") || current.hasAttribute("inert") ||
      current.getAttribute("aria-hidden") === "true" ||
      /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)\s*(?:;|$)/i.test(
        current.getAttribute("style") || "",
      )) {
      return true;
    }
  }
  return false;
}

export function extractAuditedHtmlBlocks(html, htmlPath) {
  const dom = new JSDOM(html);
  const { document } = dom.window;
  const blocks = [];
  const occurrences = new Map();

  appendAuditedBlock(blocks, occurrences, "title", document.title, htmlPath);
  for (const meta of document.querySelectorAll(
    'meta[name="description"], meta[property^="og:"], meta[name^="twitter:"]'
  )) {
    const content = normalizeVisibleText(meta.getAttribute("content"));
    if (/^(?:https?:|data:)/i.test(content)) continue;
    appendAuditedBlock(blocks, occurrences, "meta", content, htmlPath);
  }
  for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      const payload = JSON.parse(script.textContent || "null");
      for (const value of jsonLdTextValues(payload)) {
        const decoder = document.createElement("div");
        decoder.innerHTML = value;
        appendAuditedBlock(blocks, occurrences, "jsonld", decoder.textContent, htmlPath);
      }
    } catch {
      appendAuditedBlock(blocks, occurrences, "jsonld", script.textContent, htmlPath);
    }
  }

  for (const element of document.querySelectorAll(OMIT_SELECTOR)) element.remove();
  for (const element of document.querySelectorAll(PRIMARY_VISIBLE_SELECTOR)) {
    if (isHiddenFromPublishedView(element)) continue;
    if (element.parentElement?.closest(PRIMARY_VISIBLE_SELECTOR)) continue;
    appendAuditedBlock(
      blocks,
      occurrences,
      element.tagName.toLowerCase(),
      element.textContent,
      htmlPath,
    );
  }
  for (const element of document.querySelectorAll(FALLBACK_VISIBLE_SELECTOR)) {
    if (isHiddenFromPublishedView(element)) continue;
    if (element.parentElement?.closest(PRIMARY_VISIBLE_SELECTOR)) continue;
    if (element.children.length > 0) continue;
    appendAuditedBlock(
      blocks,
      occurrences,
      element.tagName.toLowerCase(),
      element.textContent,
      htmlPath,
    );
  }
  dom.window.close();
  return blocks;
}

export function extractVisibleClaimCandidates(html, htmlPath) {
  return extractAuditedHtmlBlocks(html, htmlPath)
    .map((block) => {
      const candidateFacts = extractCandidateFacts(block.text);
      return {
        ...block,
        candidateClasses: [...new Set(candidateFacts.map((fact) => fact.candidateClass))].sort(),
        candidateFacts,
      };
    })
    .filter((block) => block.candidateFacts.length > 0);
}

function walkHtmlFiles(directory) {
  if (!fs.existsSync(directory)) return [];
  const files = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })
    .sort((left, right) => left.name.localeCompare(right.name))) {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...walkHtmlFiles(absolute));
    else if (entry.isFile() && entry.name.endsWith(".html")) files.push(absolute);
  }
  return files;
}

function directPageForIndex(relative) {
  if (!relative.endsWith("/index.html")) return null;
  return `${relative.slice(0, -"/index.html".length)}.html`;
}

function indexMirrorForDirect(relative) {
  if (!relative.endsWith(".html") || relative === "site/index.html") return null;
  return `${relative.slice(0, -".html".length)}/index.html`;
}

export function discoverCanonicalHtmlPages(root) {
  const absoluteFiles = walkHtmlFiles(path.join(root, "site"));
  const relativeFiles = absoluteFiles
    .map((file) => toPosix(path.relative(root, file)))
    .sort((left, right) => left.localeCompare(right));
  const fileSet = new Set(relativeFiles);
  const pages = [];
  const errors = [];

  for (const relative of relativeFiles) {
    const direct = directPageForIndex(relative);
    if (direct && fileSet.has(direct)) continue;
    const mirror = indexMirrorForDirect(relative);
    const mirrorPaths = mirror && fileSet.has(mirror) ? [mirror] : [];
    const canonicalAbsolute = path.join(root, relative);
    const canonicalSha256 = sha256File(canonicalAbsolute);
    for (const mirrorPath of mirrorPaths) {
      const mirrorSha256 = sha256File(path.join(root, mirrorPath));
      if (mirrorSha256 !== canonicalSha256) {
        errors.push(`${relative} and ${mirrorPath} must be byte-identical mirrors`);
      }
    }
    pages.push({ canonicalPath: relative, mirrorPaths, sha256: canonicalSha256 });
  }

  return {
    errors,
    mirrorPairCount: pages.reduce((count, page) => count + page.mirrorPaths.length, 0),
    pages,
  };
}

export function locateCandidate(candidates, locator) {
  return candidates.find((candidate) => locatorKey(candidate.locator) === locatorKey(locator));
}
