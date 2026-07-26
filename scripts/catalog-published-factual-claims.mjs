#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  COMPETITOR_CLAIMS_SIGNAL,
  COMPETITOR_CLAIMS_SURFACE_ID,
  PRODUCT_CLAIMS_SIGNAL,
  PRODUCT_CLAIMS_SURFACE_ID,
  PUBLISHED_FACTUAL_CLAIMS_PATH,
  PUBLISHED_FACTUAL_CLAIMS_SCHEMA_VERSION,
  REQUIRED_SCANNER_EXEMPTIONS,
  discoverCanonicalHtmlPages,
  exactKeys,
  extractVisibleClaimCandidates,
  isNonBlankString,
  isValidIsoDate,
  sha256,
  validateSortedUniqueStrings,
} from "./catalog-published-factual-claims-support.mjs";
import {
  CLAIM_SHARD_KEYS,
  CLAIM_SHARD_REF_KEYS,
  COVERAGE_UNIT_RECORD_KEYS,
  PAGE_KEYS,
  POLICY_KEYS,
  TOP_LEVEL_KEYS,
} from "./catalog-published-factual-claims-schema.mjs";
import {
  candidateCoverageKey,
  compareJson,
  isSafeRepoPath,
} from "./catalog-published-factual-claims-evidence.mjs";
import {
  validateAppStoreClaims,
  validateBlockers,
  validateCompetitorClaims,
  validateExemptions,
  validateProductClaims,
} from "./catalog-published-factual-claims-rows.mjs";
import {
  APP_STORE_PROOF_PATH,
  PAGES_PROOF_PATH,
  expectedPublishedClaimBlockers,
  validateAppStoreProof,
  validatePagesProof,
} from "./catalog-published-factual-claims-proofs.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function validateHeader(contract, manifest, errors) {
  if (!exactKeys(manifest, TOP_LEVEL_KEYS, "manifest", errors)) return new Map();
  if (manifest.schemaVersion !== PUBLISHED_FACTUAL_CLAIMS_SCHEMA_VERSION) {
    errors.push(
      "manifest.schemaVersion must be " + PUBLISHED_FACTUAL_CLAIMS_SCHEMA_VERSION,
    );
  }
  if (exactKeys(manifest.policy, POLICY_KEYS, "manifest.policy", errors)) {
    for (const key of POLICY_KEYS) {
      if (!isNonBlankString(manifest.policy[key])) {
        errors.push("manifest.policy." + key + " must be a non-blank string");
      }
    }
  }
  const signalIds = validateSortedUniqueStrings(
    manifest.signalIds,
    "manifest.signalIds",
    errors,
  );
  compareJson(
    "manifest.signalIds",
    signalIds,
    [COMPETITOR_CLAIMS_SIGNAL, PRODUCT_CLAIMS_SIGNAL].sort(),
    errors,
  );
  compareJson(
    "manifest.scannerExemptions",
    manifest.scannerExemptions,
    REQUIRED_SCANNER_EXEMPTIONS,
    errors,
  );

  const surfaceById = new Map();
  for (const [index, surface] of (contract?.surfaces || []).entries()) {
    if (!isNonBlankString(surface?.id)) {
      errors.push("contract.surfaces[" + index + "].id must be non-blank");
      continue;
    }
    if (surfaceById.has(surface.id)) errors.push("contract contains duplicate " + surface.id);
    surfaceById.set(surface.id, surface);
  }
  for (const surfaceId of [PRODUCT_CLAIMS_SURFACE_ID, COMPETITOR_CLAIMS_SURFACE_ID]) {
    if (!surfaceById.has(surfaceId)) errors.push("contract is missing maintained surface " + surfaceId);
  }
  return surfaceById;
}

function validatePageInventory(root, configured, discovered, errors) {
  if (!Array.isArray(configured)) {
    errors.push("manifest.pageInventory must be an array");
    return new Map();
  }
  const pages = new Map();
  let previous = "";
  configured.forEach((page, index) => {
    const field = "manifest.pageInventory[" + index + "]";
    if (!exactKeys(page, PAGE_KEYS, field, errors)) return;
    if (!isSafeRepoPath(page.canonicalPath) ||
      !page.canonicalPath.startsWith("site/") ||
      !page.canonicalPath.endsWith(".html")) {
      errors.push(field + ".canonicalPath must be a safe site HTML path");
      return;
    }
    if (page.canonicalPath <= previous) {
      errors.push("manifest.pageInventory must be sorted by canonicalPath");
    }
    previous = page.canonicalPath;
    if (pages.has(page.canonicalPath)) errors.push(field + ".canonicalPath is duplicated");
    validateSortedUniqueStrings(page.mirrorPaths, field + ".mirrorPaths", errors);
    if (!/^[a-f0-9]{64}$/.test(page.sha256 || "")) {
      errors.push(field + ".sha256 must be a lowercase SHA-256 digest");
    }
    pages.set(page.canonicalPath, page);
  });
  compareJson("manifest.pageInventory", configured, discovered.pages, errors);
  for (const page of discovered.pages) {
    if (!fs.existsSync(path.join(root, page.canonicalPath))) {
      errors.push("Canonical HTML path is missing: " + page.canonicalPath);
    }
  }
  return pages;
}

function validateClaimShards(root, refs, loadedShards, discovered, errors) {
  if (!Array.isArray(refs)) {
    errors.push("manifest.claimShards must be an array");
    return { productClaims: [], competitorClaims: [] };
  }
  const productClaims = [];
  const competitorClaims = [];
  const canonicalPaths = [];
  const configuredPaths = [];
  let previous = "";
  refs.forEach((ref, index) => {
    const field = "manifest.claimShards[" + index + "]";
    if (!exactKeys(ref, CLAIM_SHARD_REF_KEYS, field, errors)) return;
    if (!isSafeRepoPath(ref.path) ||
      !ref.path.startsWith("catalog/evidence/published-claim-shards/") ||
      !ref.path.endsWith(".json")) {
      errors.push(field + ".path must be a safe published-claim shard path");
      return;
    }
    if (ref.canonicalPath <= previous) errors.push("manifest.claimShards must be sorted by canonicalPath");
    previous = ref.canonicalPath;
    canonicalPaths.push(ref.canonicalPath);
    configuredPaths.push(ref.path);
    if (!/^[a-f0-9]{64}$/.test(ref.sha256 || "")) errors.push(field + ".sha256 must be SHA-256");
    const loaded = loadedShards.get(ref.path);
    if (!loaded) {
      errors.push(field + ".path could not be loaded");
      return;
    }
    if (sha256(loaded.bytes) !== ref.sha256) errors.push(field + ".sha256 does not match shard bytes");
    if (!exactKeys(loaded.payload, CLAIM_SHARD_KEYS, ref.path, errors)) return;
    if (loaded.payload.schemaVersion !== 1) errors.push(ref.path + ".schemaVersion must be 1");
    if (loaded.payload.canonicalPath !== ref.canonicalPath) {
      errors.push(ref.path + ".canonicalPath does not match its manifest reference");
    }
    if (!Array.isArray(loaded.payload.productClaims)) errors.push(ref.path + ".productClaims must be an array");
    else productClaims.push(...loaded.payload.productClaims);
    if (!Array.isArray(loaded.payload.competitorClaims)) errors.push(ref.path + ".competitorClaims must be an array");
    else competitorClaims.push(...loaded.payload.competitorClaims);
  });
  compareJson(
    "manifest.claimShards canonical pages",
    canonicalPaths,
    discovered.pages.map((page) => page.canonicalPath),
    errors,
  );
  compareJson(
    "loaded claim shard paths",
    [...loadedShards.keys()].sort(),
    configuredPaths.sort(),
    errors,
  );
  productClaims.sort((left, right) => String(left?.claimId).localeCompare(String(right?.claimId)));
  competitorClaims.sort((left, right) => String(left?.claimId).localeCompare(String(right?.claimId)));
  return { productClaims, competitorClaims };
}

function expectedCoverageUnits(rowsBySurface) {
  return Object.fromEntries(
    [...rowsBySurface.entries()]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([surfaceId, ids]) => {
        const coverageUnitIds = [...ids].sort((left, right) => left.localeCompare(right));
        return [surfaceId, {
          coverageUnitCount: coverageUnitIds.length,
          coverageUnitHash: sha256(JSON.stringify(coverageUnitIds)),
          coverageUnitIds,
        }];
      })
  );
}

function validateCoverageUnits(manifest, surfaceById, expected, errors) {
  if (!manifest.coverageUnits || typeof manifest.coverageUnits !== "object" ||
    Array.isArray(manifest.coverageUnits)) {
    errors.push("manifest.coverageUnits must be an object");
    return;
  }
  compareJson(
    "manifest.coverageUnits surface IDs",
    Object.keys(manifest.coverageUnits).sort(),
    Object.keys(expected).sort(),
    errors,
  );
  for (const [surfaceId, record] of Object.entries(expected)) {
    const field = "manifest.coverageUnits." + surfaceId;
    const configured = manifest.coverageUnits[surfaceId];
    if (!exactKeys(configured, COVERAGE_UNIT_RECORD_KEYS, field, errors)) continue;
    validateSortedUniqueStrings(configured.coverageUnitIds, field + ".coverageUnitIds", errors);
    compareJson(field, configured, record, errors);
    if (!surfaceById.has(surfaceId)) {
      errors.push("manifest.coverageUnits names an unknown contract surface " + surfaceId);
    }
  }
}

function blockerExpectationsWithDeclaredMetadata(expected, declared) {
  const declaredById = new Map((declared || []).map((row) => [row?.blockerId, row]));
  return expected.map((row) => {
    const current = declaredById.get(row.blockerId);
    if (!current) return row;
    return {
      ...row,
      owner: current.owner,
      detectedAt: current.detectedAt,
      expiresAt: current.expiresAt,
      status: current.status,
    };
  });
}

export function auditPublishedFactualClaims({
  root,
  contract,
  manifest,
  pagesProof,
  appStoreProof,
  claimShards = new Map(),
  asOf,
}) {
  const errors = [];
  const auditDate = asOf || new Date().toISOString().slice(0, 10);
  if (!isValidIsoDate(auditDate)) errors.push("asOf must be a valid ISO date");
  const surfaceById = validateHeader(contract, manifest, errors);

  const discovered = discoverCanonicalHtmlPages(root);
  errors.push(...discovered.errors);
  const pages = validatePageInventory(root, manifest?.pageInventory, discovered, errors);
  const shardClaims = validateClaimShards(
    root,
    manifest?.claimShards,
    claimShards,
    discovered,
    errors,
  );
  const normalizedPagesProof = validatePagesProof(
    pagesProof,
    discovered.pages,
    auditDate,
    errors,
  );
  const candidatesByPage = new Map();
  for (const page of discovered.pages) {
    const html = fs.readFileSync(path.join(root, page.canonicalPath), "utf8");
    candidatesByPage.set(
      page.canonicalPath,
      extractVisibleClaimCandidates(html, page.canonicalPath),
    );
  }

  const coverage = new Set();
  const shared = {
    root,
    contract,
    manifest: {
      ...manifest,
      productClaims: shardClaims.productClaims,
      competitorClaims: shardClaims.competitorClaims,
    },
    pages,
    candidatesByPage,
    coverage,
    canonicalCache: new Map(),
    asOf: auditDate,
    surfaceById,
    pagesProof: normalizedPagesProof,
    appStoreProofPath: APP_STORE_PROOF_PATH,
    errors,
  };
  const productClaims = validateProductClaims(shared);
  const competitorClaims = validateCompetitorClaims(shared);
  const appStoreClaims = validateAppStoreClaims(shared);
  const exemptions = validateExemptions(shared);
  const normalizedAppStoreProof = validateAppStoreProof(
    appStoreProof,
    appStoreClaims,
    auditDate,
    errors,
  );

  for (const [htmlPath, candidates] of candidatesByPage) {
    for (const candidate of candidates) {
      for (const fact of candidate.candidateFacts) {
        const key = candidateCoverageKey(htmlPath, candidate.locator, fact);
        if (!coverage.has(key)) errors.push("Unregistered published claim candidate: " + key);
      }
    }
  }

  const rowsBySurface = new Map([
    [PRODUCT_CLAIMS_SURFACE_ID, [
      ...productClaims.map((row) => "claim:" + row.claimId),
      ...appStoreClaims.map((row) => "claim:" + row.claimId),
      ...exemptions
        .filter((row) => row.surfaceId === PRODUCT_CLAIMS_SURFACE_ID)
        .map((row) => "exemption:" + row.exemptionId),
    ]],
    [COMPETITOR_CLAIMS_SURFACE_ID, [
      ...competitorClaims.map((row) => "claim:" + row.claimId),
      ...exemptions
        .filter((row) => row.surfaceId === COMPETITOR_CLAIMS_SURFACE_ID)
        .map((row) => "exemption:" + row.exemptionId),
    ]],
  ]);
  const expectedUnits = expectedCoverageUnits(rowsBySurface);
  validateCoverageUnits(manifest, surfaceById, expectedUnits, errors);

  const expectedBlockers = expectedPublishedClaimBlockers({
    productClaims,
    competitorClaims,
    appStoreClaims,
    pagesProof: normalizedPagesProof,
    appStoreProof: normalizedAppStoreProof,
    asOf: auditDate,
  });
  const blockers = validateBlockers(
    manifest,
    blockerExpectationsWithDeclaredMetadata(expectedBlockers, manifest.blockers),
    auditDate,
    errors,
  );

  const uniqueErrors = [...new Set(errors)].sort((left, right) => left.localeCompare(right));
  const candidateFactCount = [...candidatesByPage.values()]
    .reduce((sum, rows) => sum + rows.reduce(
      (inner, row) => inner + row.candidateFacts.length,
      0,
    ), 0);
  return {
    ok: uniqueErrors.length === 0,
    errors: uniqueErrors,
    runtimeCurrentnessEligible: uniqueErrors.length === 0 && blockers.length === 0,
    blockers,
    coverageUnits: expectedUnits,
    metrics: {
      appStoreClaimCount: appStoreClaims.length,
      blockerCount: blockers.length,
      candidateBlockCount: [...candidatesByPage.values()].reduce((sum, rows) => sum + rows.length, 0),
      candidateFactCount,
      canonicalPageCount: discovered.pages.length,
      competitorClaimCount: competitorClaims.length,
      exemptionCount: exemptions.length,
      mirrorPairCount: discovered.mirrorPairCount,
      productClaimCount: productClaims.length,
      signalIds: [COMPETITOR_CLAIMS_SIGNAL, PRODUCT_CLAIMS_SIGNAL].sort(),
    },
  };
}

export function runPublishedFactualClaimsAudit({ root = ROOT, asOf } = {}) {
  const contract = readJson(path.join(root, "catalog/surface-contract.json"));
  const manifest = readJson(path.join(root, PUBLISHED_FACTUAL_CLAIMS_PATH));
  const pagesProof = readJson(path.join(root, PAGES_PROOF_PATH));
  const appStoreProof = readJson(path.join(root, APP_STORE_PROOF_PATH));
  const claimShards = new Map((manifest.claimShards || []).map((ref) => {
    const bytes = fs.readFileSync(path.join(root, ref.path), "utf8");
    return [ref.path, { bytes, payload: JSON.parse(bytes) }];
  }));
  const result = auditPublishedFactualClaims({
    root,
    contract,
    manifest,
    pagesProof,
    appStoreProof,
    claimShards,
    asOf,
  });
  if (result.ok) {
    console.log("Published factual claims structural audit passed:", JSON.stringify(result.metrics));
    if (!result.runtimeCurrentnessEligible) {
      console.warn("Published factual claims runtime currentness is FORCED_FALSE by typed blockers.");
    }
  } else {
    console.error("Published factual claims audit failed with " + result.errors.length + " error(s):");
    for (const error of result.errors) console.error("- " + error);
  }
  return result;
}

function isMainModule() {
  return Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
}

if (isMainModule()) {
  const result = runPublishedFactualClaimsAudit();
  if (!result.ok) process.exitCode = 1;
}
