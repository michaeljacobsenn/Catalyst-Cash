#!/usr/bin/env node
/**
 * Fixture-only official-index source discovery for unbound catalog records.
 *
 * Discovery proposes candidate URLs. It supplies no verified evidence, binds
 * nothing to a record, and never reassigns a URL that already belongs to
 * another record. Every proposal is a starting point for the separate
 * record-level qualification step, which needs captures, extraction and the
 * existing evidence validator.
 *
 * `fetchIndex` is injected. The only supported production binding is the
 * runtime's admitted transport, so index retrieval and link following stay
 * under the run's request ceiling, host pacing, deadlines and redirect
 * accounting. Tests bind a controlled fixture; nothing here opens a socket.
 */
import crypto from "node:crypto";

export const DISCOVERY_SCHEMA_VERSION = 1;
export const DISCOVERY_STATUSES = Object.freeze(["AMBIGUOUS", "CANDIDATE", "UNRESOLVED"]);
export const ATTRIBUTION_BASES = Object.freeze([
  "RECORD_ID_ISSUER_IDENTITY_TOKEN",
]);

// Words that carry no product identity and would otherwise match everything.
const GENERIC_TOKENS = new Set([
  "card", "cards", "credit", "creditcard", "the", "a", "an", "and", "of", "for",
  "rewards", "reward", "visa", "mastercard", "signature", "world", "elite",
  "business", "personal", "apply", "learn", "more", "view", "details", "terms",
]);

const hash = (value) => crypto.createHash("sha256").update(value).digest("hex");

function fail(code, message, details) {
  const error = new Error(message);
  error.code = code;
  if (details) error.details = details;
  throw error;
}

export function identityTokens(text) {
  if (typeof text !== "string") return [];
  return [...new Set(
    text.toLowerCase()
      .replace(/^rewards-card:/, "")
      .split(/[^a-z0-9]+/)
      .filter((token) => token.length > 1 && !GENERIC_TOKENS.has(token)),
  )].sort();
}

function validateAllowlist(allowlist) {
  if (!allowlist || typeof allowlist !== "object" || !Array.isArray(allowlist.issuers)) {
    fail("DISCOVERY_ALLOWLIST_INVALID", "allowlist must declare an issuers array");
  }
  const seen = new Set();
  for (const issuer of allowlist.issuers) {
    if (typeof issuer.issuerId !== "string" || issuer.issuerId === "" || seen.has(issuer.issuerId)) {
      fail("DISCOVERY_ALLOWLIST_INVALID", "issuerId must be present and unique");
    }
    seen.add(issuer.issuerId);
    if (!Array.isArray(issuer.identityTokens) || issuer.identityTokens.length === 0
      || !Array.isArray(issuer.allowedHosts) || issuer.allowedHosts.length === 0
      || !Array.isArray(issuer.indexRoots) || issuer.indexRoots.length === 0) {
      fail("DISCOVERY_ALLOWLIST_INVALID", `issuer ${issuer.issuerId} is incomplete`);
    }
    for (const root of issuer.indexRoots) {
      const parsed = safeUrl(root);
      if (!parsed || !issuer.allowedHosts.includes(parsed.hostname)) {
        fail("DISCOVERY_ALLOWLIST_INVALID", `index root is outside its declared hosts: ${root}`);
      }
    }
  }
  return allowlist;
}

function safeUrl(value) {
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    return null;
  }
  // Only plain public HTTPS documents are ever followed.
  if (parsed.protocol !== "https:" || parsed.username || parsed.password
    || parsed.port !== "" || parsed.hash !== "") return null;
  return parsed;
}

/** Attributes a record to one issuer, or to none when identity is not established. */
export function attributeIssuer(recordId, allowlist) {
  const tokens = new Set(identityTokens(recordId));
  const matches = allowlist.issuers.filter((issuer) =>
    issuer.identityTokens.some((phrase) =>
      identityTokens(phrase).every((token) => tokens.has(token))));
  if (matches.length !== 1) {
    return {
      issuerId: null,
      reasonCode: matches.length === 0
        ? "ISSUER_IDENTITY_NOT_ESTABLISHED"
        : "ISSUER_IDENTITY_AMBIGUOUS",
    };
  }
  return { issuerId: matches[0].issuerId, reasonCode: null, basis: ATTRIBUTION_BASES[0] };
}

/**
 * Produces the bounded batch to execute, and the honest remainder. Records
 * whose issuer identity is not established stay in the cohort as UNRESOLVED
 * rather than being guessed into a batch.
 */
export function planDiscoveryBatch({ cohort, allowlist, maxIndexRequests }) {
  validateAllowlist(allowlist);
  if (!cohort || !Array.isArray(cohort.records) || cohort.records.length === 0) {
    fail("DISCOVERY_COHORT_INVALID", "cohort must list records");
  }
  if (!Number.isSafeInteger(maxIndexRequests) || maxIndexRequests < 1 || maxIndexRequests > 40) {
    fail("DISCOVERY_BUDGET_INVALID", "maxIndexRequests must be within the run request ceiling");
  }
  const attributed = new Map();
  const unattributed = [];
  for (const record of cohort.records) {
    const attribution = attributeIssuer(record.recordId, allowlist);
    if (!attribution.issuerId) {
      unattributed.push({ recordId: record.recordId, reasonCode: attribution.reasonCode });
      continue;
    }
    if (!attributed.has(attribution.issuerId)) attributed.set(attribution.issuerId, []);
    attributed.get(attribution.issuerId).push({
      recordId: record.recordId,
      attributionBasis: attribution.basis,
      productTokens: identityTokens(record.recordId),
    });
  }
  // Largest attributed cohorts first, so the bounded budget covers the most
  // records; ties break on issuer identity for a reproducible manifest.
  const issuers = [...attributed.entries()]
    .map(([issuerId, records]) => ({
      issuerId,
      records: records.sort((left, right) => left.recordId.localeCompare(right.recordId)),
      indexRoots: allowlist.issuers.find((issuer) => issuer.issuerId === issuerId).indexRoots,
    }))
    .sort((left, right) => right.records.length - left.records.length
      || left.issuerId.localeCompare(right.issuerId));
  const batch = [];
  let planned = 0;
  for (const issuer of issuers) {
    const roots = issuer.indexRoots.slice(0, Math.max(0, maxIndexRequests - planned));
    if (roots.length === 0) break;
    planned += roots.length;
    batch.push({ ...issuer, indexRoots: roots });
  }
  const batched = new Set(batch.flatMap((issuer) => issuer.records.map((record) => record.recordId)));
  const deferred = issuers
    .flatMap((issuer) => issuer.records.map((record) => record.recordId))
    .filter((recordId) => !batched.has(recordId))
    .map((recordId) => ({ recordId, reasonCode: "OUTSIDE_BOUNDED_BATCH" }));
  const manifest = {
    schemaVersion: DISCOVERY_SCHEMA_VERSION,
    type: "official-index-discovery-batch",
    surfaceId: cohort.surfaceId,
    cohortRecordCount: cohort.records.length,
    maxIndexRequests,
    plannedIndexRequests: planned,
    issuers: batch,
    unresolved: [...unattributed, ...deferred].sort((left, right) =>
      left.recordId.localeCompare(right.recordId)),
    live: false,
    suppliesEvidence: false,
  };
  return { ...manifest, batchCanonicalHash: hash(JSON.stringify(manifest)) };
}

/** Extracts same-authority links from one index document. */
export function extractIndexLinks(html, { baseUrl, allowedHosts, rootPrefixes }) {
  if (typeof html !== "string") return [];
  const base = safeUrl(baseUrl);
  if (!base) fail("DISCOVERY_URL_UNSAFE", "index base URL is not a plain public HTTPS document");
  const found = new Map();
  for (const match of html.matchAll(/<a\b[^>]*\bhref\s*=\s*"([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi)) {
    let resolved;
    try {
      resolved = new URL(match[1], base);
    } catch {
      continue;
    }
    const candidate = safeUrl(resolved.href);
    if (!candidate || !allowedHosts.includes(candidate.hostname)) continue;
    if (!rootPrefixes.some((prefix) => candidate.href.startsWith(prefix))) continue;
    const text = match[2].replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
    // First occurrence wins, so the document order is the reproducible order.
    if (!found.has(candidate.href)) found.set(candidate.href, { url: candidate.href, text });
  }
  return [...found.values()];
}

function statusFor(matches) {
  if (matches.length === 0) return "UNRESOLVED";
  return matches.length === 1 ? "CANDIDATE" : "AMBIGUOUS";
}

/**
 * Executes one planned batch through the injected admitted fetch and proposes
 * candidates. Reserved URLs already belong to other records and are never
 * reassigned; a record whose only match is reserved stays unresolved.
 */
export async function runDiscoveryBatch({ batch, allowlist, fetchIndex, reservedUrls = [] }) {
  validateAllowlist(allowlist);
  if (typeof fetchIndex !== "function") {
    fail("DISCOVERY_TRANSPORT_REQUIRED", "runDiscoveryBatch requires an admitted fetch");
  }
  const reserved = new Set(reservedUrls);
  const proposals = [];
  const indexes = [];
  let requests = 0;
  for (const issuer of batch.issuers) {
    const declared = allowlist.issuers.find((entry) => entry.issuerId === issuer.issuerId);
    const links = new Map();
    for (const root of issuer.indexRoots) {
      if (requests >= batch.maxIndexRequests) break;
      requests += 1;
      const response = await fetchIndex(root);
      const chain = [root, ...(response?.redirectChain || [])];
      const finalUrl = safeUrl(response?.finalUrl || root);
      // Redirects count against the same ceiling and re-check authority.
      requests += (response?.redirectChain || []).length;
      const record = {
        issuerId: issuer.issuerId,
        root,
        discoveredFrom: chain,
        status: response?.status ?? 0,
        finalUrl: finalUrl ? finalUrl.href : null,
        retrievalHash: hash(`${chain.join("\n")}\n${response?.status ?? 0}`),
        contentHash: typeof response?.body === "string" ? hash(response.body) : null,
        authorityHeld: Boolean(finalUrl) && declared.allowedHosts.includes(finalUrl.hostname),
      };
      indexes.push(record);
      if (!record.authorityHeld || record.status !== 200 || typeof response.body !== "string") continue;
      for (const link of extractIndexLinks(response.body, {
        baseUrl: record.finalUrl,
        allowedHosts: declared.allowedHosts,
        rootPrefixes: declared.indexRoots,
      })) {
        if (!links.has(link.url)) {
          links.set(link.url, { ...link, discoveredFrom: [...chain, record.finalUrl], indexHash: record.contentHash });
        }
      }
    }
    for (const record of issuer.records) {
      const tokens = new Set(record.productTokens);
      const matches = [...links.values()].filter((link) => {
        const linkTokens = new Set([...identityTokens(link.text), ...identityTokens(link.url)]);
        return tokens.size > 0 && [...tokens].every((token) => linkTokens.has(token));
      });
      const usable = matches.filter((link) => !reserved.has(link.url));
      const withheld = matches.filter((link) => reserved.has(link.url));
      proposals.push({
        recordId: record.recordId,
        issuerId: issuer.issuerId,
        attributionBasis: record.attributionBasis,
        productClues: record.productTokens,
        status: statusFor(usable),
        candidateUrls: usable.map((link) => ({
          url: link.url,
          linkText: link.text,
          discoveredFrom: link.discoveredFrom,
          indexContentHash: link.indexHash,
        })),
        withheldUrls: withheld.map((link) => ({
          url: link.url,
          reasonCode: "URL_BOUND_TO_ANOTHER_RECORD",
        })),
        reasonCodes: [
          ...(usable.length === 0 && withheld.length === 0 ? ["NO_MATCHING_OFFICIAL_INDEX_ENTRY"] : []),
          ...(usable.length === 0 && withheld.length > 0 ? ["ONLY_MATCH_BELONGS_TO_ANOTHER_RECORD"] : []),
          ...(usable.length > 1 ? ["MULTIPLE_OFFICIAL_INDEX_ENTRIES"] : []),
        ],
        // Discovery proposes. Qualification is a separate step.
        evidence: null,
        verified: false,
      });
    }
  }
  for (const entry of batch.unresolved) {
    proposals.push({
      recordId: entry.recordId,
      issuerId: null,
      attributionBasis: null,
      productClues: identityTokens(entry.recordId),
      status: "UNRESOLVED",
      candidateUrls: [],
      withheldUrls: [],
      reasonCodes: [entry.reasonCode],
      evidence: null,
      verified: false,
    });
  }
  proposals.sort((left, right) => left.recordId.localeCompare(right.recordId));
  const result = {
    schemaVersion: DISCOVERY_SCHEMA_VERSION,
    type: "official-index-discovery-result",
    surfaceId: batch.surfaceId,
    batchCanonicalHash: batch.batchCanonicalHash,
    indexRequests: requests,
    maxIndexRequests: batch.maxIndexRequests,
    indexes,
    proposals,
    counts: Object.fromEntries(DISCOVERY_STATUSES.map((status) =>
      [status, proposals.filter((proposal) => proposal.status === status).length])),
    live: false,
    suppliesEvidence: false,
  };
  if (result.proposals.length !== batch.cohortRecordCount) {
    fail("DISCOVERY_COHORT_INVALID", "every cohort record must receive exactly one proposal", {
      proposals: result.proposals.length,
      cohortRecordCount: batch.cohortRecordCount,
    });
  }
  return { ...result, resultCanonicalHash: hash(JSON.stringify(result)) };
}
