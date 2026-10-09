import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
import {
  DEFAULT_ARTIFACT_PATH, chainPolicyFor, preflightExactCatalogCensusSourcePolicy,
  validateCatalogCensusRoleMigration,
} from "./catalog-census-role-migration.mjs";
import { createCatalogFloorHistoryReplay } from "./catalog-floor-history-replay.mjs";
import { captureCatalogFloorCurrentCensus, verifyCatalogFloorCurrentCensus, verifyCatalogFloorInputs } from "./catalog-floor-input-snapshot.mjs";
import { readWelcomeBonusIdentityLinks, validateExactDerivedListing } from "./catalog-floor-welcome-identity-links.mjs";
import {
  readRetiredBaselineListingsPolicy, RETIRED_BASELINE_POLICY_SHA256,
  validateRetiredBaselineCanonicalReplacement, validateRetiredBaselineListingTransition,
} from "./catalog-floor-retired-baseline-listings.mjs";

const POLICY_PATH = fileURLToPath(new URL("./catalog-floor-exact-history-policy.json", import.meta.url));
const POLICY_SHA256 = "f3cf536d9e8db2c4be5223991022192266a8efd7d7cd4cb1f7cf610f52b41636";
const INITIAL_SOURCE_TREE = "09b21a41ba38b4af56baec681d0cdac80985e537";
const sha = value => crypto.createHash("sha256").update(value).digest("hex");

function readArtifact(root, relative) {
  if (!/^catalog\/census-role-migration-v[0-9]+\.[0-9]+\.json$/.test(relative)) throw new Error("HISTORY_ARTIFACT_PATH_INVALID");
  const rawBytes = fs.readFileSync(path.join(root, relative));
  return { artifact: JSON.parse(rawBytes.toString("utf8")), rawBytes };
}

function requireValid(errors, context) {
  if (errors.length) throw new Error(context + " " + errors.join(" | "));
}

function validatorInputs(root, entry) {
  const predecessor = readArtifact(root, chainPolicyFor(entry.artifact.migrationId).artifactPath);
  return {
    artifact: entry.artifact, predecessorArtifact: predecessor.artifact,
    predecessorRawBytes: predecessor.rawBytes,
    resolveChainedArtifact: relative => readArtifact(root, relative),
  };
}

// Public preflight is diagnostic only; it creates no floor authorization.
// Only the committed byte-pinned policy can choose the accepted predecessor,
// exact interval and supplemental listing dispositions.
export function preflightCatalogFloorHistory({ root, artifact, baselineRawBytes, chainPolicy = null } = {}) {
  try {
    const policyBytes = fs.readFileSync(POLICY_PATH);
    if (sha(policyBytes) !== POLICY_SHA256) throw new Error("HISTORY_POLICY_BYTES_MISMATCH");
    const policy = JSON.parse(policyBytes.toString("utf8"));
    if (baselineRawBytes == null || sha(baselineRawBytes) !== policy.floor.rawSha256) {
      throw new Error("HISTORY_FLOOR_PREDECESSOR_MISMATCH");
    }
    const baseline = JSON.parse(baselineRawBytes.toString("utf8"));
    for (const field of ["acceptedInventoryHash", "acceptedRoleBindingHash", "acceptedCoverageUnitCount", "acceptedFactUnitCount"]) {
      if (baseline[field] !== policy.floor[field]) throw new Error("HISTORY_FLOOR_TUPLE_MISMATCH " + field);
    }
    if (artifact == null || sha256Canonical(artifact) !== sha256Canonical(readArtifact(root, DEFAULT_ARTIFACT_PATH).artifact)) {
      throw new Error("HISTORY_HEAD_NOT_COMMITTED");
    }
    const headPreflight = preflightExactCatalogCensusSourcePolicy({ artifact, chainPolicy });
    if (!headPreflight.ok || artifact.schemaVersion !== 6) throw new Error("HISTORY_HEAD_POLICY_INVALID " + (headPreflight.error || ""));
    const entries = policy.interval.map(pin => {
      const entry = readArtifact(root, pin.artifactPath);
      if (sha(entry.rawBytes) !== pin.rawSha256 || entry.artifact.artifactCanonicalHash !== pin.artifactCanonicalHash) {
        throw new Error("HISTORY_INTERVAL_ARTIFACT_PIN_MISMATCH " + pin.artifactPath);
      }
      requireValid(validateCatalogCensusRoleMigration(validatorInputs(root, entry)), pin.artifactPath);
      return { ...entry, pin };
    });
    const anchor = entries[0].artifact.targetSnapshot;
    if (anchor.inventoryHash !== baseline.acceptedInventoryHash || anchor.inventoryRoleBindingHash !== baseline.acceptedRoleBindingHash
      || anchor.coverageUnitCount !== baseline.acceptedCoverageUnitCount || anchor.factUnitCount !== baseline.acceptedFactUnitCount) {
      throw new Error("HISTORY_ANCHOR_TARGET_MISMATCH");
    }
    for (let index = 1; index < entries.length; index++) {
      const previous = entries[index - 1];
      const current = entries[index];
      const selected = chainPolicyFor(current.artifact.migrationId);
      if (selected.artifactPath !== previous.pin.artifactPath || selected.rawSha256 !== previous.pin.rawSha256
        || selected.artifactCanonicalHash !== previous.pin.artifactCanonicalHash
        || current.artifact.sourceAttestation.sourceCommit !== previous.pin.targetCommit) {
        throw new Error("HISTORY_INTERVAL_GAP_OR_ORDER_MISMATCH");
      }
    }
    // Future registered heads may extend this exact historical interval; they
    // must reach its pinned head through their existing committed policies.
    const extension = [];
    const seen = new Set(entries.map(entry => entry.artifact.migrationId));
    let cursor = readArtifact(root, DEFAULT_ARTIFACT_PATH);
    while (cursor.artifact.migrationId !== entries.at(-1).artifact.migrationId) {
      if (seen.has(cursor.artifact.migrationId)) throw new Error("HISTORY_HEAD_CYCLE_OR_UNRELATED");
      seen.add(cursor.artifact.migrationId);
      requireValid(validateCatalogCensusRoleMigration(validatorInputs(root, cursor)), "HISTORY_EXTENSION_INVALID");
      extension.push(cursor);
      const selected = chainPolicyFor(cursor.artifact.migrationId);
      cursor = readArtifact(root, selected.artifactPath);
      if (sha(cursor.rawBytes) !== selected.rawSha256 || cursor.artifact.artifactCanonicalHash !== selected.artifactCanonicalHash) {
        throw new Error("HISTORY_EXTENSION_PREDECESSOR_PIN_MISMATCH");
      }
    }
    if (sha(cursor.rawBytes) !== entries.at(-1).pin.rawSha256) throw new Error("HISTORY_PINNED_HEAD_MISMATCH");
    entries.push(...extension.reverse());
    if (new Set(policy.listings.map(listing => listing.digest)).size !== 12 || policy.listings.length !== 12) {
      throw new Error("HISTORY_EXACT_LISTING_SET_REQUIRED");
    }
    for (const listing of policy.listings) {
      const digest = crypto.createHash("sha256").update(listing.entityPath).digest().subarray(0, 12).toString("base64url");
      if (digest !== listing.digest || !entries.slice(1).some(entry => entry.pin?.artifactPath === listing.artifactPath)) {
        throw new Error("HISTORY_LISTING_BINDING_MISMATCH");
      }
    }
    const retiredBaselinePolicy = readRetiredBaselineListingsPolicy();
    if (retiredBaselinePolicy.historyPolicySha256 !== POLICY_SHA256
      || retiredBaselinePolicy.floorRawSha256 !== policy.floor.rawSha256
      || !entries.some(entry => entry.artifact.artifactCanonicalHash === retiredBaselinePolicy.listingArtifactCanonicalHash
        && entry.artifact.sourceAttestation.sourceCommit === retiredBaselinePolicy.listingSourceCommit)) {
      throw new Error("HISTORY_BASELINE_LISTING_POLICY_BINDING_MISMATCH");
    }
    for (const listing of retiredBaselinePolicy.listings) {
      if (!entries.some(entry => entry.pin?.artifactPath === listing.tombstoneArtifactPath)) {
        throw new Error("HISTORY_BASELINE_LISTING_TOMBSTONE_OUTSIDE_INTERVAL");
      }
    }
    return { ok: true, errors: [], policy, entries, retiredBaselinePolicy };
  } catch (error) {
    return { ok: false, errors: ["MIGRATION_HISTORY_INVALID " + error.message] };
  }
}

// Each link is validated with its authentic full source and full target. The
// v38 anchor proves which baseline is accepted but grants no pre-baseline loss.
// Keep only adjacent replay summaries, avoiding a whole-chain memory cache.
export function reconcileCatalogFloorHistory({ root, artifact, baselineRawBytes, summary, chainPolicy = null, onSubprocess = null, inputSnapshot = null } = {}) {
  const preflight = preflightCatalogFloorHistory({ root, artifact, baselineRawBytes, chainPolicy });
  if (!preflight.ok) return preflight;
  if (!summary) return { ok: false, errors: ["MIGRATION_HISTORY_INVALID CURRENT_TARGET_REQUIRED"] };
  const { policy, entries, retiredBaselinePolicy } = preflight;
  // Refuse current drift before expensive historical replay. Passing this
  // coarse guard still requires the immutable validator's full endpoint proof.
  const target = artifact.targetSnapshot;
  for (const field of ["censusSchemaVersion", "contractVersion", "inventoryMetricVersion", "inventoryHash",
    "coverageUnitCount", "coverageUnitHash", "factUnitCount", "factUnitHash", "deterministicUnitCount",
    "deterministicUnitHash", "derivedUnitCount", "derivedUnitHash", "replicaUnitCount", "replicaUnitHash",
    "assetUnitCount", "assetUnitHash", "roleCounts", "inventoryRoleBindingHash"]) {
    const actual = field === "inventoryRoleBindingHash" ? summary.roleBindingHash : summary[field];
    if (actual === undefined || sha256Canonical(actual) !== sha256Canonical(target[field])) return {
      ok: false, errors: ["MIGRATION_HISTORY_INVALID HISTORY_CURRENT_TARGET_SNAPSHOT_MISMATCH " + field],
    };
  }
  let replay;
  try {
    if (inputSnapshot == null) {
      const actual = captureCatalogFloorCurrentCensus({ root });
      inputSnapshot = actual.inputSnapshot;
    }
    requireValid(verifyCatalogFloorCurrentCensus(inputSnapshot, { root, summary, baselineRawBytes }), "HISTORY_CURRENT_CENSUS_PROVENANCE_INVALID");
    const currentLinks = readWelcomeBonusIdentityLinks(relative => fs.readFileSync(path.join(root, relative)));
    replay = createCatalogFloorHistoryReplay({ root, dependencyLockSha256: policy.dependencyLockSha256, onSubprocess });
    let source = replay.read(entries[0].artifact.sourceAttestation.sourceCommit, {
      ...entries[0].artifact.sourceAttestation, tree: INITIAL_SOURCE_TREE,
    });
    const validatedArtifacts = [];
    const validatedListings = [];
    const canonicalBaselineProofs = new Set();
    let baselineListingTransitionProved = false;
    const receipt = [];
    for (const [index, entry] of entries.entries()) {
      if (source.commit !== entry.artifact.sourceAttestation.sourceCommit) throw new Error("HISTORY_SOURCE_COMMIT_MISMATCH");
      const next = entries[index + 1];
      const target = entry.pin
        ? replay.read(entry.pin.targetCommit, { ...entry.artifact.sourceAttestation, tree: entry.pin.targetTree })
        : next
          ? replay.read(next.artifact.sourceAttestation.sourceCommit, next.artifact.sourceAttestation)
          : { sourceSummary: summary, welcomeLinks: currentLinks };
      if (entry.pin && (sha(target.sourceSummaryRawBytes) !== entry.pin.targetSummarySha256
        || sha256Canonical(target.sourceSummary) !== entry.pin.targetSummaryCanonicalHash)) {
        throw new Error("HISTORY_TARGET_SUMMARY_PIN_MISMATCH " + entry.pin.artifactPath);
      }
      requireValid(validateCatalogCensusRoleMigration({
        ...validatorInputs(root, entry), summary: target.sourceSummary,
        sourceSummary: source.sourceSummary, sourceSummaryRawBytes: source.sourceSummaryRawBytes,
        sourceInputs: source.sourceInputs,
      }), "HISTORY_EXACT_LINK_INVALID " + entry.artifact.migrationId);
      if (index > 0) {
        validatedArtifacts.push(entry.artifact);
        for (const listing of policy.listings.filter(candidate => candidate.artifactPath === entry.pin?.artifactPath)) {
          requireValid(validateExactDerivedListing({
            listing, artifact: entry.artifact, sourceSummary: source.sourceSummary,
            targetSummary: target.sourceSummary, targetLinks: target.welcomeLinks,
            currentSummary: summary, currentLinks,
          }), "HISTORY_LISTING_INVALID " + listing.recordId);
          validatedListings.push(listing);
        }
      }
      for (const listing of retiredBaselinePolicy.listings.filter(row => row.tombstoneArtifactPath === entry.pin?.artifactPath)) {
        requireValid(validateRetiredBaselineCanonicalReplacement({
          listing, artifact: entry.artifact, sourceSummary: source.sourceSummary,
          targetSummary: target.sourceSummary, targetLinks: target.welcomeLinks,
          currentSummary: summary, currentLinks,
        }), "HISTORY_BASELINE_CANONICAL_REPLACEMENT_INVALID " + listing.recordId);
        canonicalBaselineProofs.add(listing.recordId);
      }
      if (entry.artifact.artifactCanonicalHash === retiredBaselinePolicy.listingArtifactCanonicalHash) {
        requireValid(validateRetiredBaselineListingTransition({
          policy: retiredBaselinePolicy, artifact: entry.artifact, sourceSummary: source.sourceSummary,
          targetSummary: target.sourceSummary, currentSummary: summary,
        }), "HISTORY_BASELINE_LISTING_TRANSITION_INVALID");
        baselineListingTransitionProved = true;
      }
      receipt.push({ migrationId: entry.artifact.migrationId, sourceCommit: source.commit, sourceTree: source.tree,
        sourceSummarySha256: sha(source.sourceSummaryRawBytes), targetCommit: target.commit || null,
        targetTree: target.tree || null, targetSummarySha256: target.sourceSummaryRawBytes ? sha(target.sourceSummaryRawBytes) : null });
      if (index === entries.length - 1) {
        // Historical acceptance never authorizes drift in the current target.
        requireValid(validateCatalogCensusRoleMigration({
          ...validatorInputs(root, entry), summary,
          sourceSummary: source.sourceSummary, sourceSummaryRawBytes: source.sourceSummaryRawBytes, sourceInputs: source.sourceInputs,
          ...(chainPolicy ? { chainPolicy } : {}),
        }), "HISTORY_CURRENT_TARGET_INVALID");
      }
      source = target;
    }
    for (const [relative, bytes] of currentLinks.files) {
      if (sha(fs.readFileSync(path.join(root, relative))) !== sha(bytes)) throw new Error("HISTORY_CURRENT_IDENTITY_INPUT_DRIFT");
    }
    requireValid(verifyCatalogFloorInputs(inputSnapshot, { root, summary }), "HISTORY_CURRENT_INPUT_DRIFT");
    const finalPreflight = preflightCatalogFloorHistory({ root, artifact, baselineRawBytes, chainPolicy });
    if (!finalPreflight.ok) return finalPreflight;
    if (!baselineListingTransitionProved || canonicalBaselineProofs.size !== 31) {
      throw new Error("HISTORY_BASELINE_LISTING_BOTH_PROOFS_REQUIRED");
    }
    // Release entity-only dispositions only after both proofs and final physical
    // input/preflight checks. Public diagnostic results never mint authority.
    validatedListings.push(...retiredBaselinePolicy.listings);
    return { ok: true, errors: [], artifacts: validatedArtifacts, listings: validatedListings, receipt, inputSnapshot,
      policySha256: POLICY_SHA256, retiredBaselinePolicySha256: RETIRED_BASELINE_POLICY_SHA256 };
  } catch (error) {
    return { ok: false, errors: ["MIGRATION_HISTORY_INVALID " + error.message] };
  } finally {
    replay?.close();
  }
}
