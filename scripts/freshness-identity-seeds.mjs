#!/usr/bin/env node
/**
 * Local identity seeds for unbound catalog records.
 *
 * Joins the curated issuer picker roster to canonical Rewards record identities
 * through the catalog's own alias resolver, so a record's issuer comes from
 * structured local data rather than a heuristic on its id or from recall.
 *
 * A seed is a starting point for discovery. The roster is curated editorial
 * data with its own revision date: a seed is never current official evidence,
 * never an approval, and never a reduction in source debt. Ambiguity, issuer
 * transitions and the roster's own age are carried through rather than
 * resolved away.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { register } from "node:module";
import { pathToFileURL } from "node:url";

export const IDENTITY_SEED_SCHEMA_VERSION = 1;
export const SEED_BASIS = "LOCAL_IDENTITY_SEED";
export const PICKER_ROSTER_PATH = "catalog/sections/issuer-card-picker.json";
// The roster's own catch-all bucket. It declines to name an issuer, so a record
// that only lands there has no established issuer identity.
export const UNNAMED_ISSUER_LABEL = "Other";
export const SEED_STATUSES = Object.freeze([
  "ISSUER_IDENTITY_AMBIGUOUS",
  "ISSUER_IDENTITY_NOT_ESTABLISHED",
  "ISSUER_IDENTITY_SEEDED",
]);

const registeredLoaders = new Set();

function ensureExtensionLoader(root) {
  const loader = pathToFileURL(path.join(root, "scripts/node-extension-loader.mjs")).href;
  if (registeredLoaders.has(loader)) return;
  register(loader, import.meta.url);
  registeredLoaders.add(loader);
}

// The same identity normalization the record census applies to catalog keys.
export function normalizeIdentity(value) {
  return String(value ?? "")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/&/g, " and ")
    .replace(/\+/g, " plus ")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function recordIdForCatalogKey(cardKey) {
  return `rewards-card:${normalizeIdentity(cardKey)}`;
}

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  throw error;
}

/** Reads the curated roster and binds it to its exact bytes. */
export function readPickerRoster(root) {
  const rosterPath = path.join(root, PICKER_ROSTER_PATH);
  const bytes = fs.readFileSync(rosterPath);
  const roster = JSON.parse(bytes.toString("utf8"));
  if (!roster || typeof roster.issuers !== "object") {
    fail("IDENTITY_ROSTER_INVALID", "picker roster does not declare issuers");
  }
  return {
    roster,
    source: {
      path: PICKER_ROSTER_PATH,
      sha256: crypto.createHash("sha256").update(bytes).digest("hex"),
      dataVersion: roster.dataVersion ?? null,
      lastUpdated: roster.lastUpdated ?? null,
      trustClass: "CURATED_EDITORIAL_ROSTER",
    },
  };
}

function rosterAge(source, asOf) {
  const updated = Date.parse(source.lastUpdated || "");
  if (!Number.isFinite(updated) || !(asOf instanceof Date) || !Number.isFinite(asOf.getTime())) {
    return { ageDays: null, reasonCode: "ROSTER_REVISION_DATE_UNREADABLE" };
  }
  return { ageDays: Math.floor((asOf.getTime() - updated) / 86400000), reasonCode: null };
}

/**
 * Resolves every roster entry to a canonical record identity through the
 * catalog's own resolver, then keeps only the identities the cohort asked about.
 */
export async function buildLocalIdentitySeeds({ root, recordIds, asOf = new Date() }) {
  if (!Array.isArray(recordIds) || recordIds.length === 0) {
    fail("IDENTITY_COHORT_INVALID", "recordIds must be a non-empty array");
  }
  const wanted = new Set(recordIds);
  if (wanted.size !== recordIds.length) {
    fail("IDENTITY_COHORT_INVALID", "recordIds must be unique");
  }
  ensureExtensionLoader(root);
  const catalog = await import(pathToFileURL(path.join(root, "src/modules/rewardsCatalog.js")).href);
  const { roster, source } = readPickerRoster(root);

  const matchesByRecord = new Map();
  let rosterEntries = 0;
  let resolvedEntries = 0;
  for (const [issuerLabel, buckets] of Object.entries(roster.issuers)) {
    for (const [bucket, names] of Object.entries(buckets)) {
      if (!Array.isArray(names)) continue;
      for (const rosterName of names) {
        rosterEntries += 1;
        // The resolver refuses to collapse distinct family variants, so a
        // business card never silently answers for its personal sibling.
        const cardKey = catalog.resolveCatalogCardKey(rosterName, { institution: issuerLabel });
        if (!cardKey) continue;
        resolvedEntries += 1;
        const recordId = recordIdForCatalogKey(cardKey);
        if (!wanted.has(recordId)) continue;
        if (!matchesByRecord.has(recordId)) matchesByRecord.set(recordId, []);
        matchesByRecord.get(recordId).push({
          issuerLabel,
          rosterBucket: bucket,
          rosterName,
          canonicalCardKey: cardKey,
          variant: bucket === "business" ? "BUSINESS" : bucket === "personal" ? "PERSONAL" : "UNSPECIFIED",
          lifecycle: bucket === "discontinued" ? "DISCONTINUED" : "LISTED",
        });
      }
    }
  }

  const seeds = [...wanted].sort().map((recordId) => {
    const matches = (matchesByRecord.get(recordId) || [])
      .sort((left, right) => left.issuerLabel.localeCompare(right.issuerLabel)
        || left.rosterBucket.localeCompare(right.rosterBucket)
        || left.rosterName.localeCompare(right.rosterName));
    const named = matches.filter((match) => match.issuerLabel !== UNNAMED_ISSUER_LABEL);
    const issuers = new Set(named.map((match) => match.issuerLabel));
    const variants = new Set(named.map((match) => match.variant));
    const base = { recordId, basis: SEED_BASIS, matches, source };
    if (matches.length === 0) {
      return { ...base, status: "ISSUER_IDENTITY_NOT_ESTABLISHED", reasonCodes: ["NO_ROSTER_ENTRY"], issuerLabel: null };
    }
    if (named.length === 0) {
      // The roster listed the product but declined to name its issuer.
      return {
        ...base,
        status: "ISSUER_IDENTITY_NOT_ESTABLISHED",
        reasonCodes: ["ROSTER_ISSUER_UNNAMED"],
        issuerLabel: null,
      };
    }
    if (issuers.size > 1) {
      // Two issuers list the same product: a real transition or a name
      // collision. Both are preserved; neither is chosen.
      return {
        ...base,
        status: "ISSUER_IDENTITY_AMBIGUOUS",
        reasonCodes: ["MULTIPLE_ROSTER_ISSUERS"],
        issuerLabel: null,
        candidateIssuerLabels: [...issuers].sort(),
      };
    }
    if (variants.size > 1) {
      return {
        ...base,
        status: "ISSUER_IDENTITY_AMBIGUOUS",
        reasonCodes: ["MULTIPLE_ROSTER_VARIANTS"],
        issuerLabel: null,
        candidateIssuerLabels: [...issuers],
      };
    }
    return {
      ...base,
      status: "ISSUER_IDENTITY_SEEDED",
      reasonCodes: [],
      issuerLabel: named[0].issuerLabel,
      canonicalCardKey: named[0].canonicalCardKey,
      variant: named[0].variant,
      lifecycle: named[0].lifecycle,
    };
  });

  const age = rosterAge(source, asOf);
  const report = {
    schemaVersion: IDENTITY_SEED_SCHEMA_VERSION,
    type: "local-identity-seed-report",
    source,
    rosterEntries,
    resolvedEntries,
    cohortRecordCount: recordIds.length,
    counts: Object.fromEntries(SEED_STATUSES.map((status) =>
      [status, seeds.filter((seed) => seed.status === status).length])),
    limitations: [
      ...(age.reasonCode ? [age.reasonCode] : []),
      "CURATED_ROSTER_IS_NOT_OFFICIAL_EVIDENCE",
      "SEED_IS_NOT_APPROVAL",
      "SEED_IS_NOT_SOURCE_DEBT_REDUCTION",
    ],
    rosterAgeDays: age.ageDays,
    seeds,
    verifiedEvidence: false,
    officialApproval: false,
  };
  return { ...report, seedReportCanonicalHash: crypto.createHash("sha256")
    .update(JSON.stringify(report)).digest("hex") };
}
