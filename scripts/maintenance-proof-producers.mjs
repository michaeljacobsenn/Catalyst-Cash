import { loadProtectedStandingAuthority, requireProtectedStandingBaseline } from "./catalog-standing-release.mjs";
import { assertionAuthority } from "./catalog-maintenance-authority-modes.mjs";
// Executable proof producers for the 22 non-external maintenance surfaces.
//
// A producer either runs a real check and reports what it found, or declares
// itself blocked and names the exact input it is missing and who can supply it.
// There is deliberately no third option. A producer that emitted PASS from a
// heuristic would be a restamped timestamp with extra steps, and the whole point
// of these receipts is that they mean something.
//
// Two structural facts govern everything here and are reported, not worked
// around:
//
//  1. The proof bundle is atomic. `packageFromProofDocuments` requires exactly
//     one proof per assertion across ALL 22 surfaces, so a partial bundle is
//     refused. Producing 17 perfect proofs still yields zero valid receipts.
//  2. Delivery parity has no declared binding from a surface to the artifact
//     that carries it at each destination. Without that binding there is no
//     honest local check, and several destinations (d1, runtime-config,
//     app-store-metadata, derived-runtime) are not locally observable at all.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { bindAssetUnits, unmeasuredRasters, unresolvedBindings } from "./maintenance-asset-bindings.mjs";
import {
  buildCatalogSurfaceCensus,
  summarizeCatalogSurfaceCensus,
} from "./catalog-surface-census.mjs";
import { buildNonExternalMaintenanceContract } from "./catalog-non-external-maintenance.mjs";
import {
  buildNonExternalMaintenanceTargetSet,
  describeNonExternalMaintenanceProofRequirements,
} from "./catalog-non-external-maintenance-proof.mjs";
import { sha256Bytes, sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
import {
  deriveDeliveryBindings,
  deriveTestBindings,
  executionInputs,
  runBoundTests,
  testBindingProofSummary,
} from "./maintenance-binding-registry.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// Destinations whose contents can be inspected from this checkout. The rest
// describe deployed or store-side state that a local run cannot see, and must
// never be asserted from here.
export const LOCALLY_OBSERVABLE_DESTINATIONS = Object.freeze(["app-bundle", "pages", "worker"]);

export const PRODUCER_STATUS = Object.freeze({
  PRODUCED: "PRODUCED",
  FAILED: "FAILED",
  BLOCKED: "BLOCKED",
});

function blocked(reason, owner, missingInput) {
  return { status: PRODUCER_STATUS.BLOCKED, reason, owner, missingInput };
}

function produced(summary, verifier) {
  return { status: PRODUCER_STATUS.PRODUCED, result: "PASS", summary, verifier };
}

// `unmetInputs` is the complete machine-readable list behind the summary, which
// truncates. Triage has to work from the whole set: a caller reading the prose
// sees the first five paths and would under-report the obligation by however
// many the sentence left out.
function failed(summary, verifier, unmetInputs = null) {
  return { status: PRODUCER_STATUS.FAILED, result: "FAIL", summary, verifier, unmetInputs };
}

// Verify approved inputs against the baseline the authorized change process
// established, which is the release root commit.
//
// The first version of this was circular: `fileBindingsFor` read the current
// files, then this function re-read the same files and compared. It could only
// ever pass. An integrity check has to compare against something that did not
// come from the thing being checked, and the only local artifact that carries
// real authorization is git history: bytes at the release root went through
// review and CI to get there.
//
// This does not require a fresh human approval every cycle, which D4 explicitly
// warns against. Unchanged bytes renew cheaply. What it refuses to do is call an
// unreviewed working-tree edit "approved".
function verifyApprovedInputs(context, { verifier }) {
  const { target, baseline, baselineApproval } = context;
  if (!baseline || !baseline.ref || !baseline.commit) {
    return blocked(
      "No authorized baseline is resolvable, so current bytes cannot be compared against"
      + " anything that went through the change process.",
      "release-and-deployment-owner",
      "A resolvable release-root ref (origin/main) in this checkout.",
    );
  }
  const drifted = [];
  const unapproved = [];
  for (const binding of target.fileBindings) {
    const approvedBytes = baseline.readBlob(binding.relativePath);
    if (approvedBytes == null) {
      // Present in the working tree, absent from the approved baseline. That is
      // a new input nobody has approved yet, not an integrity pass.
      unapproved.push(binding.relativePath);
      continue;
    }
    if (sha256Bytes(approvedBytes) !== binding.bytesHash) drifted.push(binding.relativePath);
  }
  if (unapproved.length > 0) {
    return failed(
      `${unapproved.length} input file(s) are absent from the approved baseline`
      + ` ${baseline.ref} (${baseline.commit.slice(0, 12)}): ${unapproved.slice(0, 5).join(", ")}`,
      verifier,
      { kind: "ABSENT_FROM_APPROVED_BASELINE", baselineRef: baseline.ref, baselineCommit: baseline.commit, paths: [...unapproved].sort() },
    );
  }
  if (drifted.length > 0) {
    return failed(
      `${drifted.length} of ${target.fileBindings.length} input file(s) differ from the approved`
      + ` baseline ${baseline.ref} (${baseline.commit.slice(0, 12)}):`
      + ` ${drifted.slice(0, 5).join(", ")}`,
      verifier,
      { kind: "DIFFERS_FROM_APPROVED_BASELINE", baselineRef: baseline.ref, baselineCommit: baseline.commit, paths: [...drifted].sort() },
    );
  }
  // Integrity holds. That is a real result and it is reported, but it is not
  // approval: resolving a ref and reading its blobs proves neither that those
  // bytes passed review or CI, nor that this ref is the deployed baseline. With
  // remote enforcement still absent, the stronger claim is especially
  // unsupported, so approval must come from a record of its own.
  const integrityDetail = `All ${target.fileBindings.length} input files are byte-identical to`
    + ` ${baseline.ref} (${baseline.commit.slice(0, 12)}).`;
  if (!baselineApproval?.approved) {
    return blocked(
      `${integrityDetail} Canonical-input integrity holds, and approval does not follow from it`
      + `${baselineApproval?.candidatePresent ? ", even though a local candidate record names this baseline" : ""}`
      + `${baselineApproval?.reason ? ` (${baselineApproval.reason})` : ""}.`,
      "baseline-approval-authority",
      "A validated authoritative approval event or capability, scoped to this exact baseline"
      + " commit and artifact scope, with its own temporal validity. A local file is a candidate,"
      + " not provenance.",
    );
  }
  return produced(
    `${integrityDetail} Approval recorded by ${baselineApproval.approvedBy} at`
    + ` ${baselineApproval.approvedAt} for scope ${baselineApproval.scope}.`,
    verifier,
  );
}

// Approval provenance, deliberately fail-closed.
//
// A previous version read a local JSON file and believed it. In an isolated
// directory it accepted an approval whose actor was `invented-actor` and whose
// timestamp was the string `not-a-date`, and returned approved. A file anyone
// can write is a *candidate*, not provenance: no validated authoritative event
// or capability stands behind it, and an actor allowlist plus a date parser
// would not change that.
//
// So a well-formed candidate is recognised, reported, and still refused. It
// becomes approval only once a validated authoritative approval mechanism is
// supplied and wired here, which this local-only authorization does not carry.
export const APPROVAL_MECHANISM = Object.freeze({
  available: false,
  reason: "NO_VALIDATED_APPROVAL_MECHANISM_IS_WIRED",
});

export function resolveBaselineApproval(root, baseline, surfaceId) {
  if (!baseline?.commit) return { approved: false, reason: "NO_BASELINE" };
  let records = null;
  try {
    records = JSON.parse(fs.readFileSync(path.join(root, "catalog/approved-baselines.json"), "utf8"));
  } catch {
    return { approved: false, reason: "NO_APPROVAL_RECORD_FILE" };
  }
  const match = (records?.approvals || []).find((entry) =>
    entry?.baselineCommit === baseline.commit
    && (entry.scope === "ALL_MAINTENANCE_SURFACES" || entry.scope === surfaceId));
  if (!match) return { approved: false, reason: "NO_CANDIDATE_FOR_THIS_BASELINE_COMMIT" };
  // A candidate exists and binds the right baseline. It is still not approval.
  return {
    approved: false,
    candidatePresent: true,
    reason: APPROVAL_MECHANISM.available
      ? "APPROVAL_MECHANISM_DID_NOT_VALIDATE_THIS_CANDIDATE"
      : `CANDIDATE_NOT_VALIDATED: ${APPROVAL_MECHANISM.reason}`,
    candidateScope: match.scope,
  };
}

// A replica must carry the same identities, and the same values, as the
// canonical units it points at. The binding is the unit's own `canonicalUnitId`,
// resolved anywhere in the census — not a search of the canonical surface by
// identity hash, which would silently pass whenever two unrelated units happened
// to share a shape. An orphan replica, one whose canonical target does not
// resolve, is exactly the failure this exists to catch.
function verifyReplicaParity(context, { compareValues, verifier }) {
  const { surfaceUnits, censusUnitById, target } = context;
  if (target.canonicalSurfaceIds.length === 0) {
    return failed("replica surface declares no canonical surface to compare against", verifier);
  }
  const replicaUnits = surfaceUnits.filter((unit) => unit.role === "REPLICA");
  if (replicaUnits.length === 0) {
    // Not a failure of parity: parity was never expressible here. The surface is
    // policy-classified REPLICA while the census gives it no replica-role unit,
    // which is a classification question, not a maintenance one.
    return blocked(
      `${target.surfaceId} is policy-classified REPLICA but the census exposes no REPLICA-role`
      + " unit, so canonical parity has nothing to bind.",
      "catalog-contract-owner",
      "Either a census replica-role unit for this surface, or a maintenance class that matches"
      + " what the census actually reports.",
    );
  }
  const orphans = [];
  const valueDrift = [];
  for (const unit of replicaUnits) {
    const canonical = unit.canonicalUnitId ? censusUnitById.get(unit.canonicalUnitId) : null;
    if (!canonical) {
      orphans.push(unit.entityPath || unit.id);
      continue;
    }
    if (canonical.semanticIdentityHash !== unit.semanticIdentityHash) {
      orphans.push(`${unit.entityPath || unit.id}:IDENTITY_DIVERGED`);
      continue;
    }
    if (compareValues && canonical.valueHash !== unit.valueHash) {
      valueDrift.push(unit.entityPath || unit.id);
    }
  }
  if (orphans.length > 0) {
    return failed(
      `${orphans.length} of ${replicaUnits.length} replica unit(s) do not resolve a canonical`
      + ` counterpart: ${orphans.slice(0, 5).join(", ")}`,
      verifier,
    );
  }
  if (valueDrift.length > 0) {
    return failed(
      `${valueDrift.length} of ${replicaUnits.length} replica unit(s) diverge in value from`
      + ` canonical: ${valueDrift.slice(0, 5).join(", ")}`,
      verifier,
    );
  }
  return produced(
    compareValues
      ? `All ${replicaUnits.length} replica units match their canonical value hashes.`
      : `All ${replicaUnits.length} replica units resolve a canonical unit with an identical`
        + " semantic identity hash.",
    verifier,
  );
}

/**
 * Whatever stops a binding being a statement about every unit in the roster.
 *
 * Returned before any assertion is evaluated, because a partial roster makes
 * "all of them passed" a claim about an unknown denominator rather than a
 * proof.
 */
function assetBindingUnresolved(binding, missingInput) {
  if (!binding) {
    return blocked("No asset binding was derived for this surface.", "catalog-asset-integrity", missingInput);
  }
  if (binding.rosterProblems.length > 0) {
    return blocked(`The roster is not established: ${binding.rosterProblems.join("; ")}.`,
      "catalog-asset-integrity", missingInput);
  }
  return null;
}

/**
 * Every maintained asset unit resolves to exactly one readable local file.
 *
 * An empty set is a failure, not a vacuous pass: a surface whose class is ASSET
 * and whose roster holds no asset unit has not been shown to be available, it
 * has been shown to be unmeasured.
 */
function verifyAssetAvailability(context, { verifier }) {
  const binding = context.assetBinding;
  const unresolved = assetBindingUnresolved(binding, "A roster-to-file binding per asset unit.");
  if (unresolved) return unresolved;
  if (binding.empty) {
    return failed("the surface is maintained as an asset surface and its roster holds no asset unit", verifier);
  }
  const problems = unresolvedBindings(binding);
  if (problems.length > 0) {
    return failed(`${problems.length} of ${binding.assetUnitCount} asset unit(s) do not resolve to one`
      + ` readable file: ${problems.slice(0, 5).join(" | ")}`, verifier,
    { kind: "ASSET_BINDING_UNRESOLVED", paths: problems });
  }
  return produced(
    `All ${binding.assetUnitCount} asset unit(s) resolve to a readable local file`
    + ` (${binding.rasterCount} raster, ${binding.vectorCount} vector).`,
    verifier,
  );
}

/** The bytes on disk are the bytes the census recorded for that unit. */
function verifyAssetByteHash(context, { verifier }) {
  const binding = context.assetBinding;
  const unresolved = assetBindingUnresolved(binding, "A roster-to-file binding per asset unit.");
  if (unresolved) return unresolved;
  if (binding.empty) return failed("no asset unit was available to hash", verifier);
  // Hashing a set that did not fully resolve would report a pass over whatever
  // happened to be readable.
  if (!binding.fullyBound) {
    return failed(`${unresolvedBindings(binding).length} asset unit(s) did not resolve, so their bytes`
      + " were never compared", verifier, { kind: "ASSET_BINDING_UNRESOLVED", paths: unresolvedBindings(binding) });
  }
  if (binding.hashMismatches.length > 0) {
    const named = binding.hashMismatches.map((unit) => unit.origin).sort();
    return failed(`${named.length} of ${binding.assetUnitCount} asset file(s) do not hash to the value`
      + ` the census recorded: ${named.slice(0, 5).join(", ")}`, verifier,
    { kind: "ASSET_BYTES_CHANGED", paths: named });
  }
  return produced(
    `All ${binding.assetUnitCount} asset file(s) hash to the byte value their census unit records.`,
    verifier,
  );
}

/**
 * Every raster unit's pixel dimensions were measured from the file itself.
 *
 * Vectors are named and excluded rather than counted as passing, and a missing
 * decoder is unresolved: an unmeasured dimension is not a measured one.
 */
function verifyAssetDimensions(context, { verifier }) {
  const binding = context.assetBinding;
  const unresolved = assetBindingUnresolved(binding,
    "A roster-to-file binding per asset unit, plus a decoder for raster dimensions.");
  if (unresolved) return unresolved;
  if (binding.empty) return failed("no asset unit was available to measure", verifier);
  if (!binding.fullyBound) {
    return failed(`${unresolvedBindings(binding).length} asset unit(s) did not resolve, so their`
      + " dimensions were never measured", verifier,
    { kind: "ASSET_BINDING_UNRESOLVED", paths: unresolvedBindings(binding) });
  }
  if (binding.problems.length > 0) {
    return blocked(`Raster dimensions are unresolved: ${binding.problems.join("; ")}.`,
      "catalog-asset-integrity", "An installed raster decoder.");
  }
  if (binding.rasterCount === 0) {
    return blocked("The roster holds no raster unit, so there is no dimension to measure.",
      "catalog-asset-integrity", "At least one raster asset unit in this surface's roster.");
  }
  const unmeasured = unmeasuredRasters(binding);
  if (unmeasured.length > 0) {
    return failed(`${unmeasured.length} of ${binding.rasterCount} raster file(s) did not yield usable`
      + ` dimensions: ${unmeasured.slice(0, 5).join(" | ")}`, verifier,
    { kind: "ASSET_DIMENSIONS_UNMEASURED", paths: unmeasured });
  }
  return produced(
    `All ${binding.rasterCount} raster asset file(s) decoded to positive pixel dimensions with`
    + ` ${binding.decoder?.name}; ${binding.vectorCount} vector unit(s) carry no pixel dimension.`,
    verifier,
  );
}

// Every assertion the class policies can ask for. Anything absent from this map
// would be an unhandled assertion, which the coverage builder treats as a hard
// error rather than silently skipping.
function verifyStandingBaseline(context) {
  const verifier = "standing-baseline-integrity-v1";
  try {
    const target = context.target;
    for (const file of target.fileBindings) {
      if (sha256Bytes(fs.readFileSync(path.join(context.root, file.relativePath))) !== file.bytesHash) {
        return failed("Adopted input bytes changed during evaluation.", verifier);
      }
    }
    const authority = requireProtectedStandingBaseline({
      capability: context.standingAuthority, root: context.root, now: context.observedAt,
      surfaceId: target.surfaceId, maintenanceClass: target.maintenanceClass,
      maintainedValueHash: target.maintainedValueHash, gateContractHash: target.gateContractHash,
      artifactHash: target.standingArtifactHash,
    });
    return { ...produced("Exact adopted baseline remains unchanged; no new owner adoption or source verification.", verifier),
      authority };
  } catch (error) {
    return blocked(String(error.message), "standing-policy-owner",
      "A current signed owner mandate bound through protected release configuration.");
  }
}

export const ASSERTION_PRODUCERS = Object.freeze({
  ADOPTED_BASELINE_INTEGRITY: verifyStandingBaseline,
  SCHEDULED_MACHINE_EVALUATION: (context) => {
    const integrity = verifyStandingBaseline(context);
    if (integrity.status !== PRODUCER_STATUS.PRODUCED) return integrity;
    const evaluated = verifyBoundTests(context, { verifier: "scheduled-machine-evaluation-v1" });
    return { ...evaluated, ...(evaluated.status === PRODUCER_STATUS.PRODUCED
      ? { authority: integrity.authority } : {}) };
  },
  APPROVED_CONFIG_HASH: (context) =>
    assertionAuthority(context.target) === "STANDING_MANDATE" ? verifyStandingBaseline(context)
      : verifyApprovedInputs(context, { verifier: "maintenance-approved-input-hash-v1" }),
  CANONICAL_INPUT_HASH: (context) =>
    verifyApprovedInputs(context, { verifier: "maintenance-canonical-input-hash-v1" }),
  CANONICAL_RECORD_IDENTITY_PARITY: (context) =>
    verifyReplicaParity(context, { compareValues: false, verifier: "replica-identity-parity-v1" }),
  CANONICAL_RECORD_VALUE_PARITY: (context) =>
    verifyReplicaParity(context, { compareValues: true, verifier: "replica-value-parity-v1" }),

  DELIVERY_PARITY: (context) => verifyDelivery(context, { verifier: "delivery-parity-v1" }),
  ASSET_DELIVERY_PARITY: (context) => verifyDelivery(context, { verifier: "asset-delivery-parity-v1" }),

  DETERMINISTIC_TEST: (context) =>
    verifyBoundTests(context, { verifier: "deterministic-test-binding-v1" }),
  DERIVATION_TEST: (context) =>
    verifyBoundTests(context, { verifier: "derivation-test-binding-v1" }),

  ASSET_AVAILABILITY: (context) => verifyAssetAvailability(context, { verifier: "asset-availability-v1" }),
  ASSET_BYTE_HASH: (context) => verifyAssetByteHash(context, { verifier: "asset-byte-hash-v1" }),
  ASSET_DIMENSIONS_WHEN_RASTER: (context) =>
    verifyAssetDimensions(context, { verifier: "asset-raster-dimensions-v1" }),
  ASSET_IDENTITY: (context) => assertionAuthority(context.target) === "STANDING_MANDATE"
    ? verifyStandingBaseline(context) : blocked(
    "Identity is a judgement about which product an image depicts. No local check decides it.",
    "catalog-asset-approver",
    "Recorded human review of the candidate contact sheet.",
  ),
  ASSET_SOURCE_APPROVAL: (context) => assertionAuthority(context.target) === "STANDING_MANDATE"
    ? verifyStandingBaseline(context) : blocked(
    "Source approval is a human authority, not a property of the bytes.",
    "catalog-asset-approver",
    "A recorded approval naming the actor and the approved source.",
  ),

  APPROVED_ARTIFACT_HASH: () => blocked(
    "Continued integrity of an approved artifact requires knowing which artifact was approved.",
    "named-editorial-approver",
    "A recorded baseline approval naming the artifact hash that was approved and when.",
  ),
  SCHEDULED_REVIEW: () => blocked(
    "A scheduled editorial review cannot be inferred from unchanged bytes.",
    "named-editorial-approver",
    "A recorded review event with a real reviewer identity and timestamp.",
  ),
});

// Delivery is now resolved rather than assumed, but only where this checkout can
// actually see the destination. A remote destination leaves the obligation
// unresolved no matter how healthy the local tree looks, because local bundle
// parity is not deployed delivery.
function verifyDelivery(context, { verifier }) {
  const binding = context.deliveryBinding;
  if (!binding) {
    return blocked(
      "No delivery binding was derived for this surface.",
      "catalog-contract-owner",
      "A resolvable delivery target list for the surface.",
    );
  }
  if (!binding.allResolved) {
    return blocked(
      `Destinations ${binding.unresolved.join(", ")} are not observable from this checkout, so`
      + " delivery cannot be established locally even though the local destinations were checked.",
      "release-and-deployment-owner",
      `Observed delivery state for ${binding.unresolved.join(", ")}.`,
    );
  }
  if (!binding.allOk) {
    return failed(
      `Local delivery parity failed: ${binding.problems.slice(0, 5).join(", ")}`,
      verifier,
    );
  }
  const mirrors = binding.destinations.flatMap((entry) => entry.mirrorFindings || []);
  return produced(
    `All ${binding.destinations.length} destination(s) resolved locally with no parity problem`
    + `${mirrors.length > 0 ? `; ${mirrors.join("; ")}` : ""}.`
    + " Local bundle parity only; deployed delivery is a separate obligation.",
    verifier,
  );
}

// A bound test is only worth something when it runs. The result is bound to the
// hash of the exact inputs it was run against, so a later input change cannot
// keep claiming an old pass.
function verifyBoundTests(context, { verifier }) {
  const binding = context.testBinding;
  if (!binding || !binding.bound) {
    return blocked(
      `No test could be derived from ${context.target.surfaceId}'s census origins.`,
      "catalog-contract-owner",
      "A test that exercises this surface's canonical inputs, or an explicit statement that"
      + " none is required.",
    );
  }
  if (!context.testResults?.ran) {
    return blocked(
      `Bound tests were not executed: ${context.testResults?.reason || "NO_RESULTS"}.`,
      "catalog-contract-owner",
      "A successful execution of the bound test files.",
    );
  }
  const summary = testBindingProofSummary({
    binding,
    results: context.testResults,
    inputHash: context.inputSetHash,
    inputHashAfterRun: context.inputSetHashAfterRun,
    inputClosure: context.inputClosure,
  });
  return summary.ok
    ? produced(
      `${summary.detail}. Candidate mapping by co-location: the tests pass, which does not by`
      + " itself establish that they cover the surface's required derivation.",
      verifier,
    )
    : failed(summary.detail, verifier);
}

// The approved baseline is the release root: the last state that went through
// the authorized change and release process. Blobs are read from git, never
// from the working tree, which is what keeps the integrity check from comparing
// the files to themselves.
export function resolveApprovedBaseline(root, ref = "origin/main") {
  let commit = null;
  try {
    commit = execFileSync("git", ["rev-parse", "--verify", `${ref}^{commit}`], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return null;
  }
  const cache = new Map();
  return {
    ref,
    commit,
    readBlob(relativePath) {
      if (cache.has(relativePath)) return cache.get(relativePath);
      let bytes = null;
      try {
        bytes = execFileSync("git", ["cat-file", "blob", `${commit}:${relativePath}`], {
          cwd: root,
          maxBuffer: 64 * 1024 * 1024,
        });
      } catch {
        bytes = null;
      }
      cache.set(relativePath, bytes);
      return bytes;
    },
  };
}

function targetsFromInternals(root, standingAuthority) {
  const policyContract = buildNonExternalMaintenanceContract({ root });
  if (policyContract.errors.length > 0) {
    throw new Error(`non-external policy contract is invalid: ${policyContract.errors.join(", ")}`);
  }
  const policy = JSON.parse(fs.readFileSync(
    path.join(root, "catalog/non-external-maintenance-policies.json"), "utf8"));
  const contract = JSON.parse(fs.readFileSync(path.join(root, "catalog/surface-contract.json"), "utf8"));
  const targetSet = buildNonExternalMaintenanceTargetSet({ root, policyContract, policy, standingAuthority });
  const requirements = describeNonExternalMaintenanceProofRequirements(targetSet);
  return { policyContract, policy, contract, targetSet, requirements };
}

/**
 * Run every producer against real repository state and report, per assertion,
 * whether a proof can be produced today.
 */
export async function buildMaintenanceProofCoverage({
  root = ROOT,
  baselineRef = "origin/main",
  observedAt = new Date().toISOString(),
  executeBoundTests = true,
  // Injected only by tests: a decoder stand-in, and a switch to skip decoding.
  assetDecoder = null,
  measureAssetDimensions = true,
} = {}) {
  const baseline = resolveApprovedBaseline(root, baselineRef);
  let standingAuthority = null;
  try { standingAuthority = await loadProtectedStandingAuthority({ root, now: observedAt }); }
  catch { /* Missing or invalid release authority is reported by each dependent producer. */ }
  const { policy, contract, targetSet, requirements } = targetsFromInternals(root, standingAuthority);
  const censusResult = buildCatalogSurfaceCensus({ root });
  const census = summarizeCatalogSurfaceCensus(
    censusResult.contract,
    censusResult.discovery,
    censusResult.graph,
  );
  const censusById = new Map(census.surfaces.map((surface) => [surface.id, surface]));
  // Canonical targets are resolved across the whole census, because a replica
  // may point at a canonical unit that lives in its own file.
  const censusUnitById = new Map(census.surfaces
    .flatMap((surface) => surface.inventoryMetric?.coverageUnits || [])
    .map((unit) => [unit.id, unit]));
  const contractById = new Map(contract.surfaces.map((surface) => [surface.id, surface]));
  const policyById = new Map(policy.surfaces.map((row) => [row.surfaceId, row]));

  // The target set exposes only its public projection, so re-derive the file
  // bindings the same way the target did. Any drift between the two would show
  // up as a failing APPROVED_CONFIG_HASH, which is the correct outcome.
  const fileBindingsFor = (surfaceId) => {
    const row = policyById.get(surfaceId);
    const units = [
      ...(censusById.get(surfaceId)?.inventoryMetric?.coverageUnits || []),
      ...row.canonicalSurfaceIds.flatMap((canonicalId) =>
        censusById.get(canonicalId)?.inventoryMetric?.coverageUnits || []),
    ];
    // A census origin may carry a `#fragment` naming the region inside the file.
    // The byte binding is over the whole file, exactly as the target computed it.
    return [...new Set(units.map((unit) => unit.origin.split("#", 1)[0]))].sort()
      .map((relativePath) => ({
        relativePath,
        bytesHash: sha256Bytes(fs.readFileSync(path.join(root, relativePath))),
      }));
  };

  // Derive every binding first, then execute the union of bound tests in one
  // run. Per-surface vitest invocations would multiply startup cost for no
  // additional evidence.
  const originsBySurface = new Map();
  for (const row of policy.surfaces) {
    const units = [
      ...(censusById.get(row.surfaceId)?.inventoryMetric?.coverageUnits || []),
      ...row.canonicalSurfaceIds.flatMap((canonicalId) =>
        censusById.get(canonicalId)?.inventoryMetric?.coverageUnits || []),
    ];
    originsBySurface.set(row.surfaceId, [...new Set(units.map((unit) => unit.origin))].sort());
  }
  const testBindings = new Map();
  const deliveryBindings = new Map();
  const inputClosures = new Map();
  for (const row of policy.surfaces) {
    const origins = originsBySurface.get(row.surfaceId) || [];
    testBindings.set(row.surfaceId, deriveTestBindings({ root, surfaceId: row.surfaceId, origins }));
    deliveryBindings.set(row.surfaceId, deriveDeliveryBindings({
      root,
      surfaceId: row.surfaceId,
      deliveryTargets: [...(contractById.get(row.surfaceId)?.delivery || [])].sort(),
      origins,
      imports: censusResult.graph.imports || [],
    }));
    inputClosures.set(row.surfaceId, executionInputs(root, {
      origins,
      testFiles: testBindings.get(row.surfaceId).testFiles,
    }));
  }
  // Asset bindings, derived once per asset surface. Decoding every raster is the
  // expensive part, so it happens here rather than once per assertion.
  const assetBindings = new Map();
  for (const row of policy.surfaces) {
    if (row.maintenanceClass !== "ASSET") continue;
    const surface = censusById.get(row.surfaceId);
    const inventory = surface?.inventoryMetric ?? null;
    assetBindings.set(row.surfaceId, await bindAssetUnits({
      root,
      surfaceUnits: inventory?.coverageUnits || [],
      inventory: inventory ? { coverageUnitCount: inventory.coverageUnitCount, coverageUnitIds: inventory.coverageUnitIds } : null,
      decoder: assetDecoder,
      measureDimensions: measureAssetDimensions,
    }));
  }

  const inputHashesAfterRun = new Map();
  const neededTests = [...new Set([...testBindings.values()]
    .filter((binding) => binding.bound)
    .flatMap((binding) => binding.testFiles))].sort();
  const testResults = executeBoundTests
    ? runBoundTests({ root, testFiles: neededTests })
    : { ran: false, reason: "TEST_EXECUTION_DISABLED", byFile: new Map() };
  // Recomputed after the run, so a result can be rejected when the bytes it was
  // supposedly bound to changed underneath it.
  if (testResults.ran) {
    for (const row of policy.surfaces) {
      inputHashesAfterRun.set(row.surfaceId, executionInputs(root, {
        origins: originsBySurface.get(row.surfaceId) || [],
        testFiles: testBindings.get(row.surfaceId).testFiles,
      }).hash);
    }
  }

  const rows = requirements.map((requirement) => {
    const policyRow = policyById.get(requirement.surfaceId);
    const producer = ASSERTION_PRODUCERS[requirement.assertion];
    if (!producer) {
      throw new Error(`no producer registered for assertion ${requirement.assertion}`);
    }
    const surfaceUnits = censusById.get(requirement.surfaceId)?.inventoryMetric?.coverageUnits || [];
    const canonicalUnits = policyRow.canonicalSurfaceIds.flatMap((canonicalId) =>
      censusById.get(canonicalId)?.inventoryMetric?.coverageUnits || []);
    const outcome = producer({
      root, standingAuthority, observedAt,
      target: {
        ...requirement,
        canonicalSurfaceIds: policyRow.canonicalSurfaceIds,
        deliveryTargets: [...(contractById.get(requirement.surfaceId)?.delivery || [])].sort(),
        fileBindings: fileBindingsFor(requirement.surfaceId),
      },
      assetBinding: assetBindings.get(requirement.surfaceId) ?? null,
      surfaceUnits,
      canonicalUnits,
      censusUnitById,
      baseline,
      baselineApproval: resolveBaselineApproval(root, baseline, requirement.surfaceId),
      testBinding: testBindings.get(requirement.surfaceId),
      deliveryBinding: deliveryBindings.get(requirement.surfaceId),
      inputSetHash: inputClosures.get(requirement.surfaceId)?.hash,
      inputSetHashAfterRun: inputHashesAfterRun.get(requirement.surfaceId) ?? null,
      inputClosure: inputClosures.get(requirement.surfaceId) ?? null,
      testResults,
    });
    return {
      surfaceId: requirement.surfaceId,
      maintenanceClass: requirement.maintenanceClass,
      policyId: requirement.policyId,
      assertion: requirement.assertion,
      maintainedValueHash: requirement.maintainedValueHash,
      reviewerApproverRequired: requirement.reviewerApproverRequired,
      // A machine check can pass on a class whose policy demands distinct human
      // reviewer and approver on every proof, including delivery parity. The
      // check result is real, but the proof document cannot be emitted without
      // that attribution, so it is marked rather than quietly counted.
      requiresHumanAttribution: requirement.reviewerApproverRequired === true,
      ...outcome,
    };
  });

  const bySurface = [...new Set(rows.map((row) => row.surfaceId))].sort().map((surfaceId) => {
    const surfaceRows = rows.filter((row) => row.surfaceId === surfaceId);
    const producedCount = surfaceRows.filter((row) => row.status === PRODUCER_STATUS.PRODUCED).length;
    const emittableCount = surfaceRows.filter((row) =>
      row.status === PRODUCER_STATUS.PRODUCED && !row.requiresHumanAttribution).length;
    return {
      surfaceId,
      maintenanceClass: surfaceRows[0].maintenanceClass,
      assertionCount: surfaceRows.length,
      produced: producedCount,
      failed: surfaceRows.filter((row) => row.status === PRODUCER_STATUS.FAILED).length,
      blocked: surfaceRows.filter((row) => row.status === PRODUCER_STATUS.BLOCKED).length,
      emittable: emittableCount,
      // A receipt needs every assertion for the surface, and every proof must be
      // emittable without human attribution this session cannot supply.
      receiptIssuable: emittableCount === surfaceRows.length,
      blockers: [...new Set(surfaceRows
        .filter((row) => row.status !== PRODUCER_STATUS.PRODUCED)
        .map((row) => `${row.assertion}:${row.owner || "unowned"}`))].sort(),
    };
  });

  const producedAssertions = rows.filter((row) => row.status === PRODUCER_STATUS.PRODUCED).length;
  const emittableAssertions = rows.filter((row) =>
    row.status === PRODUCER_STATUS.PRODUCED && !row.requiresHumanAttribution).length;
  return {
    schemaVersion: 1,
    type: "catalog-maintenance-proof-coverage",
    observedAt,
    policyContractHash: targetSet.policyContractHash,
    targetSetHash: targetSet.targetSetHash,
    boundTestExecution: {
      requestedFiles: neededTests.length,
      ran: testResults.ran,
      reason: testResults.reason || null,
      suiteCount: testResults.suiteCount || 0,
      // Observable evidence that the post-run comparison happened, rather than
      // a check that silently never fires. `driftedSurfaces` names any surface
      // whose bound inputs moved while the suite was running; those results are
      // refused rather than attributed to either state.
      inputsRecheckedAfterRun: inputHashesAfterRun.size,
      // Proven closure is reported apart from the digest: a surface whose
      // dependency walk left an unresolved import is not bound to every byte
      // it depends on, however complete its hash looks.
      surfacesWithProvenClosure: [...inputClosures.values()].filter((c) => c.closureComplete).length,
      surfacesWithUnprovenClosure: [...inputClosures.entries()]
        .filter(([, c]) => !c.closureComplete)
        .map(([surfaceId, c]) => ({ surfaceId, unresolved: c.unresolved, truncated: c.truncated })),
      driftedSurfaces: [...inputHashesAfterRun.entries()]
        .filter(([surfaceId, after]) => inputClosures.get(surfaceId)?.hash !== after)
        .map(([surfaceId]) => surfaceId)
        .sort(),
    },
    approvedBaseline: baseline
      ? { ref: baseline.ref, commit: baseline.commit }
      : { ref: baselineRef, commit: null },
    surfaceCount: bySurface.length,
    assertionCount: rows.length,
    producedAssertions,
    emittableAssertions,
    humanAttributionRequiredAssertions: producedAssertions - emittableAssertions,
    failedAssertions: rows.filter((row) => row.status === PRODUCER_STATUS.FAILED).length,
    blockedAssertions: rows.filter((row) => row.status === PRODUCER_STATUS.BLOCKED).length,
    receiptIssuableSurfaces: bySurface.filter((surface) => surface.receiptIssuable).length,
    // The honest bottom line. The bundle is all-or-nothing, so partial producer
    // coverage delivers no receipts at all, however good the partial coverage is.
    bundleIssuable: emittableAssertions === rows.length,
    bundleAtomicityNote: "The proof bundle requires exactly one proof per assertion across all"
      + " surfaces. Until every assertion has a producer, the achieved receipt count is 0,"
      + " regardless of how many individual proofs are valid.",
    bySurface,
    assertions: rows,
  };
}

/**
 * Build the proof documents for assertions that genuinely verified.
 * Emits nothing for FAILED or BLOCKED rows: a proof document is a claim, and an
 * unverified claim is the thing this whole subsystem exists to prevent.
 */
export function buildProducedProofDocuments({ coverage, observedAt }) {
  if (coverage.assertions.some((row) => row.authority)
    && coverage.observedAt !== observedAt) {
    throw new TypeError("producer evaluation time cannot be restamped");
  }
  return coverage.assertions
    // A passing check on a human-approval class is not an emittable proof: the
    // bridge requires distinct reviewer and approver on every proof of that
    // class, and this session cannot supply either.
    .filter((row) => row.status === PRODUCER_STATUS.PRODUCED && !row.requiresHumanAttribution)
    .map((row) => {
      const bodyBase = {
        schemaVersion: 1,
        type: "catalog-non-external-maintenance-verification-result",
        surfaceId: row.surfaceId,
        policyId: row.policyId,
        assertion: row.assertion,
        maintainedValueHash: row.maintainedValueHash,
        targetSetHash: coverage.targetSetHash,
        result: "PASS",
        summary: row.summary,
        verifier: row.verifier,
        ...(row.authority || {}),
      };
      return {
        surfaceId: row.surfaceId,
        assertion: row.assertion,
        observedAt,
        body: { ...bodyBase, artifactHash: sha256Canonical(bodyBase) },
      };
    });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const coverage = await buildMaintenanceProofCoverage();
  process.stdout.write(`${JSON.stringify(coverage, null, 2)}\n`);
  if (!coverage.bundleIssuable) process.exitCode = 1;
}
