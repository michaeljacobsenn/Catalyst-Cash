#!/usr/bin/env node
/**
 * Planning half of official-index source discovery for unbound catalog records.
 *
 * This module decides, from local data only, which records have an established
 * issuer identity and which declared official index roots a bounded batch may
 * name. It opens no connection and proposes no candidate.
 *
 * Execution lives in the watcher runtime's lib/official-index-discovery.mjs,
 * where every request, retry and redirect is reserved by the existing admission
 * controller before I/O. The batch this module emits is data the runtime
 * validates against its own copy of the allowlist and cohort; nothing here is
 * an authority the runtime takes on trust.
 */
import crypto from "node:crypto";

export const DISCOVERY_SCHEMA_VERSION = 1;
export const ATTRIBUTION_BASES = Object.freeze([
  "RECORD_ID_ISSUER_IDENTITY_TOKEN",
  "LOCAL_IDENTITY_SEED",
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
  if (!allowlist || typeof allowlist !== "object" || !Array.isArray(allowlist.issuers)
    || allowlist.issuers.length === 0) {
    fail("DISCOVERY_ALLOWLIST_INVALID", "allowlist must declare at least one issuer");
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

/**
 * Attributes a record to one issuer.
 *
 * A provenance-bound local identity seed is preferred, because it comes from
 * structured catalog data rather than the shape of the record id. An issuer the
 * seed names but this allowlist does not declare has no official index to
 * search, which is a different outcome from having no identity at all.
 */
export function attributeIssuer(recordId, allowlist, seed = null) {
  if (seed) {
    if (seed.recordId !== recordId) {
      fail("DISCOVERY_SEED_INVALID", "seed identity differs from the record it was offered for");
    }
    if (seed.status !== "ISSUER_IDENTITY_SEEDED") {
      return { issuerId: null, reasonCode: seed.status, seedReasonCodes: seed.reasonCodes };
    }
    const declared = allowlist.issuers.find((issuer) =>
      (issuer.rosterLabels || []).includes(seed.issuerLabel));
    if (!declared) {
      return {
        issuerId: null,
        reasonCode: "ISSUER_HAS_NO_DECLARED_OFFICIAL_INDEX",
        issuerLabel: seed.issuerLabel,
      };
    }
    return { issuerId: declared.issuerId, reasonCode: null, basis: ATTRIBUTION_BASES[1] };
  }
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
export function planDiscoveryBatch({ cohort, allowlist, maxIndexRequests, seeds = [] }) {
  validateAllowlist(allowlist);
  if (!cohort || !Array.isArray(cohort.records) || cohort.records.length === 0) {
    fail("DISCOVERY_COHORT_INVALID", "cohort must list records");
  }
  if (!Number.isSafeInteger(maxIndexRequests) || maxIndexRequests < 1 || maxIndexRequests > 40) {
    fail("DISCOVERY_BUDGET_INVALID", "maxIndexRequests must be within the run request ceiling");
  }
  const seedByRecord = new Map(seeds.map((seed) => [seed.recordId, seed]));
  const attributed = new Map();
  const unattributed = [];
  for (const record of cohort.records) {
    const attribution = attributeIssuer(record.recordId, allowlist, seedByRecord.get(record.recordId) || null);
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
    // A planning bound on how many roots this batch may name. It is not an HTTP
    // allowance: the admission controller owns every reservation at execution.
    maxIndexRequests,
    plannedIndexRequests: planned,
    issuers: batch,
    unresolved: [...unattributed, ...deferred].sort((left, right) =>
      left.recordId.localeCompare(right.recordId)),
    live: false,
    suppliesEvidence: false,
  };
  return { ...manifest, batchCanonicalHash: batchIntegrityHash(manifest) };
}

// The batch's integrity hash. The runtime recomputes this from the batch it
// actually receives, so this value is a convenience for the planner's own
// reproducibility checks and never an authority on the other side.
function batchIntegrityHash(manifest) {
  const { batchCanonicalHash: _claimed, ...content } = manifest;
  return hash(JSON.stringify({
    schemaVersion: content.schemaVersion,
    type: content.type,
    surfaceId: content.surfaceId,
    cohortRecordCount: content.cohortRecordCount,
    maxIndexRequests: content.maxIndexRequests,
    plannedIndexRequests: content.plannedIndexRequests,
    issuers: content.issuers,
    unresolved: content.unresolved,
    live: content.live,
    suppliesEvidence: content.suppliesEvidence,
  }));
}
