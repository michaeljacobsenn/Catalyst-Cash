#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  COMPETITOR_CLAIMS_SIGNAL,
  COMPETITOR_CLAIMS_SURFACE_ID,
  PRODUCT_CLAIMS_SIGNAL,
  PRODUCT_CLAIMS_SURFACE_ID,
  PUBLISHED_FACTUAL_CLAIMS_SCHEMA_VERSION,
  REQUIRED_SCANNER_EXEMPTIONS,
  discoverCanonicalHtmlPages,
  extractVisibleClaimCandidates,
  locatorKey,
  normalizeVisibleText,
  sha256,
} from "./catalog-published-factual-claims-support.mjs";
import {
  APP_STORE_PROOF_PATH,
  PAGES_PROOF_PATH,
  expectedPublishedClaimBlockers,
} from "./catalog-published-factual-claims-proofs.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const COMPETITORS = Object.freeze([
  ["CardPointers", "https://cardpointers.com/"],
  ["Copilot", "https://copilot.money/"],
  ["MaxRewards", "https://maxrewards.com/"],
  ["Mint", "https://www.creditkarma.com/"],
  ["Monarch", "https://www.monarchmoney.com/"],
  ["Origin", "https://www.useorigin.com/"],
  ["Quicken", "https://www.quicken.com/"],
  ["Rocket Money", "https://www.rocketmoney.com/"],
  ["YNAB", "https://www.ynab.com/"],
]);
const APP_STORE_FACTS = Object.freeze([
  ["app-store:ai-provider", "OpenAI, our current production AI provider", "AI_PROVIDER_AND_PRICING_CATALOG", "provider"],
  ["app-store:annual-price", "$119.99", "PLAN_CATALOG", "currency"],
  ["app-store:lifetime-price", "$249.99", "PLAN_CATALOG", "currency"],
  ["app-store:monthly-price", "$12.99", "PLAN_CATALOG", "currency"],
  ["app-store:renewal-window", "24 hours", "PLAN_CATALOG", "duration"],
]);

function addDays(isoDate, days) {
  const date = new Date(isoDate + "T00:00:00.000Z");
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function pageUrl(canonicalPath) {
  return "https://catalystcash.app" +
    (canonicalPath === "site/index.html" ? "/" : canonicalPath.slice("site".length));
}

function stableClaimId(prefix, coverageKey) {
  return prefix + ":" + sha256(coverageKey).slice(0, 32);
}

function firstCompetitor(text, candidateFact) {
  if (candidateFact.candidateClass === "competitor") {
    const exact = COMPETITORS.find(([name]) => name.toLowerCase() === candidateFact.value.toLowerCase());
    if (exact) return exact;
  }
  return COMPETITORS.find(([name]) =>
    new RegExp("\\b" + name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\b", "i").test(text)
  ) || null;
}

function truthSurface(candidateFact, text) {
  const normalized = text.toLowerCase();
  if (candidateFact.candidateClass === "provider") {
    return /\bplaid\b/i.test(candidateFact.value)
      ? "PLAID_COST_AND_ACCESS_POLICY"
      : "AI_PROVIDER_AND_PRICING_CATALOG";
  }
  if (/\b(?:reward|points?|cash back|card choice|best card)\b/i.test(text)) {
    return "REWARDS_CATALOG";
  }
  if (/\b(?:plaid|linked account|bank link|institution)\b/i.test(text)) {
    return "PLAID_COST_AND_ACCESS_POLICY";
  }
  if (["app-store", "currency", "product-limit"].includes(candidateFact.candidateClass) ||
    /\b(?:subscription|paywall|price|pricing|plan|trial|lifetime|monthly|annual|pro)\b/.test(normalized)) {
    return "PLAN_CATALOG";
  }
  if (candidateFact.candidateClass === "legal-financial-policy" ||
    /\b(?:advice|budget|debt|safe-to-spend|financial guidance)\b/.test(normalized)) {
    return "FINANCIAL_GUIDANCE_POLICY";
  }
  return "APP_RUNTIME_CONFIG";
}

function proofForPage(page, pagesProof) {
  const live = (pagesProof.pages || []).find((row) => row.canonicalPath === page.canonicalPath);
  return {
    mode: page.mirrorPaths.length > 0
      ? "byte-identical-canonical-mirrors"
      : "canonical-page-hash",
    pageSha256: page.sha256,
    liveProofPath: PAGES_PROOF_PATH,
    liveUrl: pageUrl(page.canonicalPath),
    liveContentSha256: live?.contentSha256 || null,
  };
}

function productClaim(page, candidate, candidateFact, pagesProof, asOf) {
  const coverageKey = page.canonicalPath + "|" + locatorKey(candidate.locator) + "|" +
    candidateFact.candidateClass + ":" + candidateFact.valueHash + ":" + candidateFact.occurrence;
  return {
    claimId: stableClaimId("product", coverageKey),
    surfaceId: PRODUCT_CLAIMS_SURFACE_ID,
    canonicalTruthSurfaceId: truthSurface(candidateFact, candidate.text),
    deliveryTarget: "pages",
    sourcePath: page.canonicalPath,
    canonicalLocator: {
      kind: "html-block",
      selector: locatorKey(candidate.locator),
      occurrence: 0,
      contextHash: candidate.locator.textHash,
    },
    canonicalExtractor: { kind: "literal-substring", argument: candidateFact.value },
    comparisonTransformId: "exact-normalized-text",
    renderedPath: page.canonicalPath,
    mirrorPaths: page.mirrorPaths,
    locator: candidate.locator,
    candidateFact,
    claimType: candidateFact.candidateClass,
    claimValue: candidateFact.value,
    canonicalValueHash: candidateFact.valueHash,
    renderedValueHash: candidateFact.valueHash,
    deliveryProof: proofForPage(page, pagesProof),
    primarySourceRefs: [{ kind: "repo", ref: page.canonicalPath, role: "primary" }],
    verifiedAt: asOf,
    effectiveFrom: asOf,
    expiresAt: addDays(asOf, 7),
    status: "current",
  };
}

function competitorClaim(page, candidate, candidateFact, competitor, pagesProof) {
  const coverageKey = page.canonicalPath + "|" + locatorKey(candidate.locator) + "|" +
    candidateFact.candidateClass + ":" + candidateFact.valueHash + ":" + candidateFact.occurrence;
  const claimId = stableClaimId("competitor", coverageKey);
  return {
    claimId,
    surfaceId: COMPETITOR_CLAIMS_SURFACE_ID,
    deliveryTarget: "pages",
    renderedPath: page.canonicalPath,
    mirrorPaths: page.mirrorPaths,
    locator: candidate.locator,
    candidateFact,
    claimType: candidateFact.candidateClass,
    claimValue: candidateFact.value,
    claimValueHash: candidateFact.valueHash,
    deliveryProof: proofForPage(page, pagesProof),
    officialSourceUrl: competitor[1],
    officialSourceLocator:
      "Atomic rendered fact pending registered watcher observation: " + coverageKey,
    watcherBinding: {
      registryId: null,
      sourceId: null,
      factId: "published:" + claimId,
      observationId: null,
      observedAt: null,
      expiresAt: null,
      status: "missing-registration",
    },
    primarySourceRefs: [{ kind: "url", ref: competitor[1], role: "primary" }],
    observedAt: null,
    effectiveFrom: null,
    expiresAt: null,
    status: "evidence-debt",
  };
}

function sourceLineLocator(source, value) {
  const matches = source.split(/\r?\n/)
    .map((line) => normalizeVisibleText(line))
    .filter((line) => line.includes(value));
  if (matches.length !== 1) {
    throw new Error("App Store source value must resolve to exactly one line: " + value);
  }
  const context = matches[0];
  const allSame = source.split(/\r?\n/)
    .map((line) => normalizeVisibleText(line))
    .filter((line) => line && sha256(line) === sha256(context));
  return {
    locator: {
      kind: "source-line",
      selector: "normalized-line",
      occurrence: allSame.indexOf(context),
      contextHash: sha256(context),
    },
    context,
  };
}

function appStoreClaims(root, asOf) {
  const sourcePath = "scripts/asc_update.js";
  const source = fs.readFileSync(path.join(root, sourcePath), "utf8");
  return APP_STORE_FACTS.map(([claimId, claimValue, canonicalTruthSurfaceId, claimType]) => {
    const resolved = sourceLineLocator(source, claimValue);
    return {
      claimId,
      surfaceId: PRODUCT_CLAIMS_SURFACE_ID,
      canonicalTruthSurfaceId,
      deliveryTarget: "app-store-connect",
      sourcePath,
      canonicalLocator: resolved.locator,
      canonicalExtractor: { kind: "literal-substring", argument: claimValue },
      comparisonTransformId: "exact-normalized-text",
      claimType,
      claimValue,
      canonicalValueHash: sha256(claimValue),
      storefrontProofPath: APP_STORE_PROOF_PATH,
      primarySourceRefs: [{ kind: "repo", ref: sourcePath, role: "primary" }],
      verifiedAt: asOf,
      effectiveFrom: asOf,
      expiresAt: addDays(asOf, 7),
      status: "current",
    };
  }).sort((left, right) => left.claimId.localeCompare(right.claimId));
}

function proofState(proof, missingStatus, staleStatus) {
  if (proof.status === missingStatus) return "missing";
  if (proof.status === staleStatus) return "stale";
  return "current";
}

function coverageRecord(ids) {
  const coverageUnitIds = [...ids].sort((left, right) => left.localeCompare(right));
  return {
    coverageUnitCount: coverageUnitIds.length,
    coverageUnitHash: sha256(JSON.stringify(coverageUnitIds)),
    coverageUnitIds,
  };
}

function shardPath(canonicalPath) {
  return "catalog/evidence/published-claim-shards/" +
    canonicalPath.slice("site/".length).replace(/\.html$/, ".json");
}

export function serializePublishedClaimArtifact(value) {
  return JSON.stringify(value, null, 2) + "\n";
}

export function buildPublishedClaimsArtifacts({ root, pagesProof, appStoreProof, asOf }) {
  const discovered = discoverCanonicalHtmlPages(root);
  if (discovered.errors.length > 0) throw new Error(discovered.errors.join("\n"));
  const productClaims = [];
  const competitorClaims = [];
  const claimsByPage = new Map(discovered.pages.map((page) => [
    page.canonicalPath,
    { productClaims: [], competitorClaims: [] },
  ]));
  const seenIds = new Set();

  for (const page of discovered.pages) {
    const html = fs.readFileSync(path.join(root, page.canonicalPath), "utf8");
    for (const candidate of extractVisibleClaimCandidates(html, page.canonicalPath)) {
      for (const candidateFact of candidate.candidateFacts) {
        const competitor = firstCompetitor(candidate.text, candidateFact);
        const row = competitor
          ? competitorClaim(page, candidate, candidateFact, competitor, pagesProof)
          : productClaim(page, candidate, candidateFact, pagesProof, asOf);
        if (seenIds.has(row.claimId)) throw new Error("Generated claim ID collision: " + row.claimId);
        seenIds.add(row.claimId);
        const key = competitor ? "competitorClaims" : "productClaims";
        claimsByPage.get(page.canonicalPath)[key].push(row);
        (competitor ? competitorClaims : productClaims).push(row);
      }
    }
  }
  for (const collection of [productClaims, competitorClaims]) {
    collection.sort((left, right) => left.claimId.localeCompare(right.claimId));
  }
  const shards = discovered.pages.map((page) => {
    const claims = claimsByPage.get(page.canonicalPath);
    claims.productClaims.sort((left, right) => left.claimId.localeCompare(right.claimId));
    claims.competitorClaims.sort((left, right) => left.claimId.localeCompare(right.claimId));
    const payload = {
      schemaVersion: 1,
      canonicalPath: page.canonicalPath,
      productClaims: claims.productClaims,
      competitorClaims: claims.competitorClaims,
    };
    const bytes = serializePublishedClaimArtifact(payload);
    return {
      canonicalPath: page.canonicalPath,
      path: shardPath(page.canonicalPath),
      sha256: sha256(bytes),
      bytes,
      payload,
    };
  });
  const storefrontClaims = appStoreClaims(root, asOf);
  const normalizedPagesProof = {
    path: PAGES_PROOF_PATH,
    state: proofState(
      pagesProof,
      "missing-production-receipt",
      "stale-production-receipt",
    ),
    pages: new Map((pagesProof.pages || []).map((row) => [row.canonicalPath, row])),
  };
  const normalizedAppStoreProof = {
    path: APP_STORE_PROOF_PATH,
    state: proofState(
      appStoreProof,
      "missing-authenticated-receipt",
      "stale-authenticated-receipt",
    ),
  };
  const blockers = expectedPublishedClaimBlockers({
    productClaims,
    competitorClaims,
    appStoreClaims: storefrontClaims,
    pagesProof: normalizedPagesProof,
    appStoreProof: normalizedAppStoreProof,
    asOf,
  });
  const manifest = {
    schemaVersion: PUBLISHED_FACTUAL_CLAIMS_SCHEMA_VERSION,
    policy: {
      coverage: "Every audited SEO, JSON-LD, visible product, policy, numeric, and competitor fact is one exact occurrence-bound coverage unit.",
      lifecycle: "Facts expire at their owning surface SLA; missing, stale, or unregistered evidence remains an explicit currentness blocker.",
      ownership: "Product facts bind to a canonical contract truth surface; competitor facts bind to official-source watcher facts.",
      parity: "Local canonical/mirror byte parity is build proof only; production Pages and authenticated storefront receipts are separate gates.",
    },
    signalIds: [COMPETITOR_CLAIMS_SIGNAL, PRODUCT_CLAIMS_SIGNAL].sort(),
    scannerExemptions: REQUIRED_SCANNER_EXEMPTIONS,
    pageInventory: discovered.pages,
    claimShards: shards.map(({ canonicalPath, path: filePath, sha256: digest }) => ({
      canonicalPath,
      path: filePath,
      sha256: digest,
    })),
    appStoreClaims: storefrontClaims,
    exemptions: [],
    blockers,
    coverageUnits: {
      [COMPETITOR_CLAIMS_SURFACE_ID]: coverageRecord(
        competitorClaims.map((row) => "claim:" + row.claimId),
      ),
      [PRODUCT_CLAIMS_SURFACE_ID]: coverageRecord([
        ...productClaims.map((row) => "claim:" + row.claimId),
        ...storefrontClaims.map((row) => "claim:" + row.claimId),
      ]),
    },
  };
  return { manifest, shards, productClaims, competitorClaims };
}

function run() {
  const pagesProof = JSON.parse(fs.readFileSync(path.join(ROOT, PAGES_PROOF_PATH), "utf8"));
  const appStoreProof = JSON.parse(fs.readFileSync(path.join(ROOT, APP_STORE_PROOF_PATH), "utf8"));
  const artifacts = buildPublishedClaimsArtifacts({
    root: ROOT,
    pagesProof,
    appStoreProof,
    asOf: "2026-07-25",
  });
  const shardFlag = process.argv.indexOf("--shard");
  if (shardFlag >= 0) {
    const canonicalPath = process.argv[shardFlag + 1];
    const shard = artifacts.shards.find((entry) => entry.canonicalPath === canonicalPath);
    if (!shard) throw new Error("Unknown canonical shard path: " + String(canonicalPath));
    process.stdout.write(shard.bytes);
    return;
  }
  process.stdout.write(serializePublishedClaimArtifact(artifacts.manifest));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) run();
