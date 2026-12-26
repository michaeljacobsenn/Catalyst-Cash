import crypto from "node:crypto";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";

const POLICY_PATH = fileURLToPath(new URL("./catalog-floor-retired-baseline-policy.json", import.meta.url));
export const RETIRED_BASELINE_POLICY_SHA256 = "d00695c93a5c00983309e414fd7cc2a98945ea8e1229f30394fedbf03fd9e1ab";
const BASELINE = "catalog/evidence/source-coverage-baseline.json";
const SURFACE = "CATALOG_SOURCE_COVERAGE_BASELINE";
const PREFIX = "$/sections/PUBLIC_WELCOME_BONUSES/rowIds/@value=";
// Later reviewed states of the baseline, by exact bytes. Each may only be the current state, and the
// roster and retirement rules below still apply to it in full.
export const REGISTERED_CURRENT_BASELINES = Object.freeze([
  // Registers the ROW_FRESHNESS section of the daily catalog; every row list is unchanged.
  "144b73f0befefd746e60bb0fda282fe0c163b14fc1de3634223ef94431f5d30a",
]);
const sha = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const equal = (left, right) => left != null && right != null && sha256Canonical(left) === sha256Canonical(right);

// Diagnostic predicates create no authorization. Only the historical reconciler
// may release these exact entity-only dispositions after both genuine replays.
export function validateRetiredBaselinePolicyBytes(bytes) {
  return sha(bytes) === RETIRED_BASELINE_POLICY_SHA256 ? [] : ["BASELINE_LISTING_POLICY_BYTES_MISMATCH"];
}

export function readRetiredBaselineListingsPolicy() {
  const bytes = fs.readFileSync(POLICY_PATH);
  const errors = validateRetiredBaselinePolicyBytes(bytes);
  if (errors.length) throw new Error(errors.join(" | "));
  const policy = JSON.parse(bytes.toString("utf8"));
  if (policy.listings.length !== 31 || new Set(policy.listings.map(row => row.recordId)).size !== 31
    || new Set(policy.listings.map(row => row.successorId)).size !== 31) {
    throw new Error("BASELINE_LISTING_EXACT_SET_REQUIRED");
  }
  for (const row of policy.listings) {
    const digest = crypto.createHash("sha256").update(row.entityPath).digest().subarray(0, 12).toString("base64url");
    if (row.surfaceId !== SURFACE || row.signal !== "input:" + BASELINE || row.origin !== BASELINE
      || row.entityPath !== PREFIX + row.recordId || row.digest !== digest) {
      throw new Error("BASELINE_LISTING_BINDING_MISMATCH");
    }
  }
  return policy;
}

function endpointFromUnit(surfaceId, unit) {
  return {
    surfaceId, coverageUnitId: unit.id, signal: unit.signal, origin: unit.origin,
    entityPath: unit.entityPath, role: unit.role, canonicalSignal: unit.canonicalSignal || null,
    canonicalUnitId: unit.canonicalUnitId ?? null, semanticIdentityHash: unit.semanticIdentityHash,
    valueHash: unit.valueHash,
  };
}

function endpointPresent(summary, endpoint, { identityOnly = false } = {}) {
  if (!endpoint || endpoint.role !== "CANONICAL_FACT") return false;
  const selected = summary?.surfaces?.filter(surface => surface.id === endpoint.surfaceId) || [];
  if (selected.length !== 1) return false;
  const wanted = identityOnly ? { ...endpoint, valueHash: null } : endpoint;
  return (selected[0].inventoryMetric?.coverageUnits || []).filter(unit => {
    const actual = endpointFromUnit(endpoint.surfaceId, unit);
    if (identityOnly) actual.valueHash = null;
    return equal(actual, wanted);
  }).length === 1;
}

function replacementPresent(links, summary, listing, { identityOnly = false } = {}) {
  const rows = links?.rows || [];
  const successors = rows.filter(row => row.supersedesId === listing.recordId);
  return (links?.retiredIds || []).filter(id => id === listing.recordId).length === 1
    && !rows.some(row => row.id === listing.recordId)
    && successors.length === 1 && successors[0].id === listing.successorId
    && successors[0].origin === listing.successorEndpoint.origin
    && endpointPresent(summary, listing.canonicalTarget, { identityOnly })
    && endpointPresent(summary, listing.successorEndpoint, { identityOnly });
}

// The original full migration is independently validated by the caller. This
// predicate additionally binds its actual canonical endpoints and literal links;
// a listing in another file never changes the canonical retirement rule.
export function validateRetiredBaselineCanonicalReplacement({
  listing, artifact, sourceSummary, targetSummary, targetLinks, currentSummary, currentLinks,
}) {
  const errors = [];
  const mappings = (artifact?.identityMappings || []).filter(mapping =>
    mapping.reasons.includes("RECORD_TOMBSTONE") && equal(mapping.source, listing.canonicalSource)
    && equal(mapping.target, listing.canonicalTarget));
  const additions = (artifact?.additions || []).filter(entry => equal(entry.target, listing.successorEndpoint));
  if (mappings.length !== 1 || additions.length !== 1
    || listing.canonicalSource.surfaceId !== "PUBLIC_WELCOME_BONUSES"
    || listing.canonicalTarget.surfaceId !== "PUBLIC_WELCOME_BONUSES"
    || listing.successorEndpoint.surfaceId !== "PUBLIC_WELCOME_BONUSES"
    || listing.canonicalSource.entityPath !== "$/@id=" + listing.recordId
    || listing.canonicalTarget.entityPath !== "$/@value=" + listing.recordId
    || listing.successorEndpoint.entityPath !== "$/@id=" + listing.successorId) {
    errors.push("BASELINE_LISTING_ADOPTED_CANONICAL_REPLACEMENT_REQUIRED");
  }
  if (!endpointPresent(sourceSummary, listing.canonicalSource)
    || !endpointPresent(targetSummary, listing.canonicalTarget)
    || !endpointPresent(targetSummary, listing.successorEndpoint)) {
    errors.push("BASELINE_LISTING_EXACT_CANONICAL_ENDPOINTS_REQUIRED");
  }
  // Later registered migrations may change a successor's value. Its exact
  // canonical identity and continued linkage still have to survive in current.
  if (!replacementPresent(targetLinks, targetSummary, listing)
    || !replacementPresent(currentLinks, currentSummary, listing, { identityOnly: true })) {
    errors.push("BASELINE_LISTING_HISTORICAL_AND_CURRENT_SUCCESSOR_REQUIRED");
  }
  return errors;
}

function listingOrigin(summary) {
  const surfaces = summary?.surfaces?.filter(surface => surface.id === SURFACE) || [];
  const signals = surfaces.length === 1
    ? surfaces[0].inventoryMetric?.signals?.filter(signal => signal.signal === "input:" + BASELINE) || [] : [];
  const origins = signals.length === 1
    ? signals[0].origins?.filter(origin => origin.origin === BASELINE) || [] : [];
  return signals.length === 1 && signals[0].coverageRole === "DERIVED" && origins.length === 1 ? origins[0] : null;
}

function baselineComponentMatches(summary, expected) {
  const components = summary?.inventoryComponents?.filter(component => component.path === BASELINE) || [];
  return components.length === 1 && components[0].sha256 === expected;
}

function roster(origin) {
  return (origin?.entityIds || []).filter(id => id.startsWith(PREFIX)).map(id => id.slice(PREFIX.length));
}

function sameSet(left, right) {
  return left.length === new Set(left).size && right.length === new Set(right).size
    && equal([...left].sort(), [...right].sort());
}

// This is the later derivative-listing transition, never the earlier canonical
// retirement. Its exact source/target baseline bytes and full roster replacement
// remain separate from the historical canonical endpoint proof above.
export function validateRetiredBaselineListingTransition({ policy, artifact, sourceSummary, targetSummary, currentSummary }) {
  const errors = [];
  if (artifact?.artifactCanonicalHash !== policy.listingArtifactCanonicalHash
    || artifact?.sourceAttestation?.sourceCommit !== policy.listingSourceCommit) {
    errors.push("BASELINE_LISTING_EXACT_V47_TRANSITION_REQUIRED");
  }
  const source = listingOrigin(sourceSummary);
  const target = listingOrigin(targetSummary);
  const current = listingOrigin(currentSummary);
  if (!source || !target || !current) errors.push("BASELINE_LISTING_DERIVED_ORIGIN_REQUIRED");
  if (!baselineComponentMatches(sourceSummary, policy.sourceBaselineSha256)
    || !baselineComponentMatches(targetSummary, policy.targetBaselineSha256)
    || ![policy.targetBaselineSha256, ...REGISTERED_CURRENT_BASELINES].some(expected => baselineComponentMatches(currentSummary, expected))) {
    errors.push("BASELINE_LISTING_COMPONENT_BYTES_MISMATCH");
  }
  const oldIds = roster(source);
  const targetIds = roster(target);
  const currentIds = roster(current);
  const removed = oldIds.filter(id => !targetIds.includes(id));
  const added = targetIds.filter(id => !oldIds.includes(id));
  if (oldIds.length !== policy.sourceRosterCount || targetIds.length !== policy.targetRosterCount
    || currentIds.length !== policy.targetRosterCount || !sameSet(targetIds, currentIds)
    || policy.listings.length !== 31
    || !sameSet(removed, policy.listings.map(row => row.recordId))
    || !sameSet(added, policy.listings.map(row => row.successorId))) {
    errors.push("BASELINE_LISTING_EXACT_ROSTER_REPLACEMENT_REQUIRED");
  }
  for (const listing of policy.listings) {
    if (!source?.entityIds?.includes(listing.entityPath)) errors.push("BASELINE_LISTING_SOURCE_ABSENT " + listing.recordId);
    if (target?.entityIds?.includes(listing.entityPath) || current?.entityIds?.includes(listing.entityPath)) {
      errors.push("BASELINE_LISTING_STILL_PRESENT " + listing.recordId);
    }
  }
  return errors;
}

