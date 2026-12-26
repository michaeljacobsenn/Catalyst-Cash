import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  REGISTERED_CURRENT_BASELINES, readRetiredBaselineListingsPolicy, validateRetiredBaselinePolicyBytes,
  validateRetiredBaselineCanonicalReplacement, validateRetiredBaselineListingTransition,
} from "./catalog-floor-retired-baseline-listings.mjs";
import { readWelcomeBonusIdentityLinks } from "./catalog-floor-welcome-identity-links.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const policy = readRetiredBaselineListingsPolicy();
const currentLinks = readWelcomeBonusIdentityLinks(relative => fs.readFileSync(path.join(ROOT, relative)));
const artifactFor = relative => JSON.parse(fs.readFileSync(path.join(ROOT, relative), "utf8"));
const clone = value => structuredClone(value);

function endpointSummary(endpoints) {
  return { surfaces: [{
    id: "PUBLIC_WELCOME_BONUSES",
    inventoryMetric: { coverageUnits: endpoints.map(endpoint => {
      const { surfaceId: _surface, coverageUnitId, ...fields } = endpoint;
      return { id: coverageUnitId, ...fields };
    }) },
  }] };
}

function canonicalEvidence(listing = policy.listings[0]) {
  return {
    listing: clone(listing), artifact: artifactFor(listing.tombstoneArtifactPath),
    sourceSummary: endpointSummary([listing.canonicalSource]),
    targetSummary: endpointSummary([listing.canonicalTarget, listing.successorEndpoint]),
    currentSummary: endpointSummary([listing.canonicalTarget, listing.successorEndpoint]),
    targetLinks: { rows: currentLinks.rows.map(row => ({ ...row })), retiredIds: [...currentLinks.retiredIds] },
    currentLinks: { rows: currentLinks.rows.map(row => ({ ...row })), retiredIds: [...currentLinks.retiredIds] },
  };
}

function baselineSummary(ids, hash) {
  return {
    inventoryComponents: [{ path: policy.baselinePath, sha256: hash }],
    surfaces: [{ id: "CATALOG_SOURCE_COVERAGE_BASELINE", inventoryMetric: {
      signals: [{ signal: "input:" + policy.baselinePath, coverageRole: "DERIVED", origins: [{
        origin: policy.baselinePath,
        entityIds: ids.map(id => "$/sections/PUBLIC_WELCOME_BONUSES/rowIds/@value=" + id),
      }] }],
    } }],
  };
}

function listingEvidence() {
  const current = JSON.parse(fs.readFileSync(path.join(ROOT, policy.baselinePath), "utf8"))
    .sections.PUBLIC_WELCOME_BONUSES.rowIds;
  const retained = current.filter(id => !policy.listings.some(row => row.successorId === id));
  return {
    policy: clone(policy), artifact: artifactFor(policy.listingArtifactPath),
    sourceSummary: baselineSummary([...retained, ...policy.listings.map(row => row.recordId)], policy.sourceBaselineSha256),
    targetSummary: baselineSummary(current, policy.targetBaselineSha256),
    currentSummary: baselineSummary(current, policy.targetBaselineSha256),
  };
}

const originOf = summary => summary.surfaces[0].inventoryMetric.signals[0].origins[0];

describe("exact retired baseline listing policy", () => {
  it("pins separate thirty-one listing dispositions and all four canonical producer origins", () => {
    expect(policy.listings).toHaveLength(31);
    expect(new Set(policy.listings.map(row => row.successorEndpoint.origin)).size).toBe(4);
    const bytes = fs.readFileSync(path.join(ROOT, "scripts/catalog-floor-retired-baseline-policy.json"));
    expect(validateRetiredBaselinePolicyBytes(bytes)).toEqual([]);
    expect(validateRetiredBaselinePolicyBytes(Buffer.concat([bytes, Buffer.from(" ")])).length).toBeGreaterThan(0);
    const changed = clone(policy);
    changed.listings[0].recordId = "bonus:unregistered";
    expect(validateRetiredBaselinePolicyBytes(Buffer.from(JSON.stringify(changed))).length).toBeGreaterThan(0);
    changed.listings[0] = clone(changed.listings[1]);
    expect(validateRetiredBaselinePolicyBytes(Buffer.from(JSON.stringify(changed))).length).toBeGreaterThan(0);
  });
});

describe("original canonical retirement and continued replacement", () => {
  it.each(policy.listings)("binds the genuine recorded endpoints for $recordId", listing => {
    // This is a diagnostic predicate unit control, never a historical replay or
    // usable floor authorization. Full authentic summaries are required by the caller.
    expect(validateRetiredBaselineCanonicalReplacement(canonicalEvidence(listing))).toEqual([]);
  });

  it.each(["canonicalSource", "canonicalTarget", "successorEndpoint"])("refuses substituted %s", field => {
    const evidence = canonicalEvidence();
    evidence.listing[field].valueHash = "0".repeat(64);
    expect(validateRetiredBaselineCanonicalReplacement(evidence).length).toBeGreaterThan(0);
  });

  it.each(["sourceSummary", "targetSummary", "currentSummary"])("refuses missing or duplicate canonical endpoints in %s", field => {
    const evidence = canonicalEvidence();
    const units = evidence[field].surfaces[0].inventoryMetric.coverageUnits;
    units.push({ ...units[0] });
    expect(validateRetiredBaselineCanonicalReplacement(evidence).length).toBeGreaterThan(0);
    units.splice(0);
    expect(validateRetiredBaselineCanonicalReplacement(evidence).length).toBeGreaterThan(0);
  });

  it.each(["targetLinks", "currentLinks"])("refuses absent, ambiguous, wrong-origin, unlinked or still-active %s", field => {
    const mutations = [
      (links, row) => { links.retiredIds = links.retiredIds.filter(id => id !== row.recordId); },
      (links, row) => { links.rows.push({ id: "bonus:another", supersedesId: row.recordId, origin: row.successorEndpoint.origin }); },
      (links, row) => { links.rows.find(entry => entry.id === row.successorId).origin = "src/unrelated.js"; },
      (links, row) => { links.rows.find(entry => entry.id === row.successorId).supersedesId = "bonus:another"; },
      (links, row) => { links.rows.push({ id: row.recordId, supersedesId: null, origin: row.canonicalSource.origin }); },
    ];
    for (const mutate of mutations) {
      const evidence = canonicalEvidence();
      mutate(evidence[field], evidence.listing);
      expect(validateRetiredBaselineCanonicalReplacement(evidence)).toContain("BASELINE_LISTING_HISTORICAL_AND_CURRENT_SUCCESSOR_REQUIRED");
    }
  });

  it("refuses a missing original tombstone or unadopted successor addition", () => {
    for (const field of ["identityMappings", "additions"]) {
      const evidence = canonicalEvidence();
      evidence.artifact[field] = [];
      expect(validateRetiredBaselineCanonicalReplacement(evidence)).toContain("BASELINE_LISTING_ADOPTED_CANONICAL_REPLACEMENT_REQUIRED");
    }
  });
});

describe("separate exact v47 derivative-listing transition", () => {
  it("requires the full 134-to-134 roster and exact thirty-one-for-thirty-one replacements", () => {
    expect(validateRetiredBaselineListingTransition(listingEvidence())).toEqual([]);
  });

  it("refuses an unrelated migration or source commit", () => {
    for (const field of ["artifactCanonicalHash", "sourceCommit"]) {
      const evidence = listingEvidence();
      if (field === "sourceCommit") evidence.artifact.sourceAttestation.sourceCommit = "0".repeat(40);
      else evidence.artifact[field] = "0".repeat(64);
      expect(validateRetiredBaselineListingTransition(evidence)).toContain("BASELINE_LISTING_EXACT_V47_TRANSITION_REQUIRED");
    }
  });

  it.each(["sourceSummary", "targetSummary", "currentSummary"])("refuses wrong origin, role or component bytes in %s", field => {
    const evidence = listingEvidence();
    evidence[field].surfaces[0].inventoryMetric.signals[0].coverageRole = "CANONICAL_FACT";
    expect(validateRetiredBaselineListingTransition(evidence)).toContain("BASELINE_LISTING_DERIVED_ORIGIN_REQUIRED");
    evidence[field].surfaces[0].inventoryMetric.signals[0].coverageRole = "DERIVED";
    originOf(evidence[field]).origin = "catalog/unrelated.json";
    expect(validateRetiredBaselineListingTransition(evidence)).toContain("BASELINE_LISTING_DERIVED_ORIGIN_REQUIRED");
    evidence[field] = listingEvidence()[field];
    evidence[field].inventoryComponents[0].sha256 = "0".repeat(64);
    expect(validateRetiredBaselineListingTransition(evidence)).toContain("BASELINE_LISTING_COMPONENT_BYTES_MISMATCH");
  });

  it("accepts a registered later baseline only as the current state, with every other rule in force", () => {
    const [registered] = REGISTERED_CURRENT_BASELINES;
    const bytes = fs.readFileSync(path.join(ROOT, "catalog/evidence/source-coverage-baseline.json"));
    expect(crypto.createHash("sha256").update(bytes).digest("hex")).toBe(registered);
    const current = JSON.parse(bytes);
    expect(current.sections.PUBLIC_WELCOME_BONUSES.rowIds).toHaveLength(policy.targetRosterCount);
    const evidence = listingEvidence();
    evidence.currentSummary.inventoryComponents[0].sha256 = registered;
    expect(validateRetiredBaselineListingTransition(evidence)).toEqual([]);
    originOf(evidence.currentSummary).entityIds.push(policy.listings[0].entityPath);
    expect(validateRetiredBaselineListingTransition(evidence).join()).toContain("BASELINE_LISTING_STILL_PRESENT");
    for (const field of ["sourceSummary", "targetSummary"]) {
      const substituted = listingEvidence();
      substituted[field].inventoryComponents[0].sha256 = registered;
      expect(validateRetiredBaselineListingTransition(substituted)).toContain("BASELINE_LISTING_COMPONENT_BYTES_MISMATCH");
    }
  });

  it("refuses an absent source listing and a still-present target or current listing", () => {
    const evidence = listingEvidence();
    originOf(evidence.sourceSummary).entityIds.pop();
    expect(validateRetiredBaselineListingTransition(evidence).join()).toContain("BASELINE_LISTING_SOURCE_ABSENT");
    for (const field of ["targetSummary", "currentSummary"]) {
      const changed = listingEvidence();
      originOf(changed[field]).entityIds.push(policy.listings[0].entityPath);
      expect(validateRetiredBaselineListingTransition(changed).join()).toContain("BASELINE_LISTING_STILL_PRESENT");
    }
  });

  it("refuses substituted, unknown, duplicate or missing roster dispositions", () => {
    const mutations = [
      p => { p.listings[0].successorId = "bonus:unregistered"; },
      p => { p.listings[0].recordId = "bonus:unregistered"; },
      p => { p.listings[0] = clone(p.listings[1]); },
      p => { p.listings.pop(); },
    ];
    for (const mutate of mutations) {
      const evidence = listingEvidence();
      mutate(evidence.policy);
      expect(validateRetiredBaselineListingTransition(evidence)).toContain("BASELINE_LISTING_EXACT_ROSTER_REPLACEMENT_REQUIRED");
    }
  });

  it("refuses a missing successor or unrelated current roster drift", () => {
    const evidence = listingEvidence();
    originOf(evidence.targetSummary).entityIds.pop();
    expect(validateRetiredBaselineListingTransition(evidence)).toContain("BASELINE_LISTING_EXACT_ROSTER_REPLACEMENT_REQUIRED");
    const changed = listingEvidence();
    originOf(changed.currentSummary).entityIds[0] += "-unrelated";
    expect(validateRetiredBaselineListingTransition(changed)).toContain("BASELINE_LISTING_EXACT_ROSTER_REPLACEMENT_REQUIRED");
  });
});

