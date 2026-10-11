// The pilot state root's bootstrap record release (L3b), from the real catalog inputs.
//
// Before any FULL attempt can be published into a fresh pilot state root, the runtime wants a
// record release registered there (`prepareScopedPilotStateRoot`, steps 3 and 5). That first
// release carries no evidence — the empty-closure bootstrap — but its plan is the plan every later
// anchor proves against, and its guidance values are the ones the environment descriptor must pin.
// Until now the only thing that built it was a test helper, from a fabricated plan. This is the
// production step: the catalog plan at the snapshot + the pilot manifest → the projected plan
// (`freshness-pilot-plan-projection.mjs`) → the empty receipt bridge → the production assembler.
//
// It acquires nothing, signs nothing, registers nothing. The caller hands the written directory to
// `prepareScopedPilotStateRoot`, which is where registration happens and is authenticated.
import { assertPilotInventoryContract } from "../shared/a6PilotInventory.js";
import { resolveRewardsRecordInventory } from "../shared/rewardsRecordInventory.js";
import { buildNativeRewardsBridgeCandidate } from "./rewards-native-record-consumer-compiler.mjs";
import { validateCatalogRecordWatchPlan as validateAppRecordWatchPlan } from "./catalog-record-watch-plan.mjs";
import { assemblePilotScopedRecordRelease } from "./freshness-pilot-record-release.mjs";
import { PILOT_IDENTITY_POLICY, pilotCohortFromManifest, projectPilotRecordWatchPlan } from "./freshness-pilot-plan-projection.mjs";

export const PILOT_GUIDANCE_CONTRACT_VERSION = "catalog-record-pilot-guidance-v1";
const EMPTY_BRIDGE_MANIFEST_ID = "catalog-record-pilot-empty-bridge";
const COMMIT = /^[a-f0-9]{40}$/u;

const fail = (code, detail) => {
  throw Object.assign(new TypeError("pilot bootstrap: " + code + (detail ? ": " + detail : "")), { code });
};

/**
 * The guidance values a pilot release declares, derived rather than invented.
 *
 * The pilot lane serves no automatic monetary guidance (`promotable: false`, every record's
 * `automaticMonetaryGuidanceEligible: false`), so there is no guidance contract to point at; these
 * hashes name that declaration. They depend on nothing that changes within a programme, so the
 * environment descriptor can pin exactly these, and anyone can recompute them.
 */
export function pilotGuidance(hashJson) {
  if (typeof hashJson !== "function") fail("PILOT_GUIDANCE_CANONICAL_HASH_REQUIRED");
  return Object.freeze({
    contractVersion: PILOT_GUIDANCE_CONTRACT_VERSION,
    controlContractHash: hashJson({ type: "catalog-record-pilot-guidance-control", contractVersion: PILOT_GUIDANCE_CONTRACT_VERSION,
      automaticMonetaryGuidance: "NOT_SERVED_IN_THIS_LANE", promotable: false }),
    enforcementBundleHash: hashJson({ type: "catalog-record-pilot-guidance-enforcement", contractVersion: PILOT_GUIDANCE_CONTRACT_VERSION,
      enforcement: "NO_GUIDANCE_SERVING_SURFACE" }),
  });
}

/** The bootstrap release's id: the lane, the civil date and the plan it registers. */
export function pilotBootstrapReleaseId(generatedAt, planCanonicalHash) {
  return `scoped-pilot-bootstrap-${generatedAt.slice(0, 10)}-${planCanonicalHash.slice(0, 12)}`;
}

/**
 * Build the bootstrap release in memory.
 *
 * `appPlan` is `buildCatalogRecordWatchPlan({ generatedAt })` run **in the snapshot checkout**;
 * `manifest` is the pilot manifest the stage was built from; `hashJson` and
 * `reconciliationVersion` come from the staged runtime (never duplicated here, so a runtime bump
 * fails loudly). Returns the plan, the projection accounting, the guidance to pin and the release.
 */
export function buildPilotBootstrapRecordRelease({
  appPlan, manifest, appSnapshotCommit, generatedAt, hashJson, reconciliationVersion,
  identityPolicy = PILOT_IDENTITY_POLICY,
}) {
  if (!COMMIT.test(appSnapshotCommit || "")) fail("APP_SNAPSHOT_COMMIT_REQUIRED");
  // The catalog plan must be one its own builder would accept: a hand-edited plan whose hashes no
  // longer close is refused here, before anything is projected from it (review I1).
  try { validateAppRecordWatchPlan(appPlan); }
  catch (error) { fail("PILOT_APP_PLAN_INVALID", String(error?.message || error).slice(0, 300)); }
  const cohort = pilotCohortFromManifest(manifest);
  const { plan, projection } = projectPilotRecordWatchPlan({ appPlan, cohort, hashJson, generatedAt, identityPolicy });
  const authorizedDenominator = manifest.policy?.globalRecordDenominator;
  if (!Number.isSafeInteger(authorizedDenominator) || authorizedDenominator < 1
    || plan.recordCount !== authorizedDenominator) {
    fail("PILOT_RECORD_DENOMINATOR_DRIFTED", `${plan.recordCount} records; manifest authorizes ${authorizedDenominator}`);
  }
  try { assertPilotInventoryContract(manifest, resolveRewardsRecordInventory(plan.records)); }
  catch (error) { fail("PILOT_RECORD_INVENTORY_DRIFTED", String(error.message)); }
  const guidance = pilotGuidance(hashJson);
  const receiptBridge = buildNativeRewardsBridgeCandidate({ generatedAt, recordContractHash: plan.recordContractHash,
    manifestId: EMPTY_BRIDGE_MANIFEST_ID,
    // The empty closure pins no provenance: there is no capture, host approval or judge to pin.
    provenance: { sourceRegistryCanonicalHash: null, watcherRuntimePackageRootHash: null,
      officialHostRoleTrustStoreCanonicalHash: null, watcherTransportTrustStoreCanonicalHash: null },
    collections: { "host-approvals.json": [], "host-attestations.json": [], "judge-acknowledgements.json": [],
      "official-host-approval-sets.json": [], "receipt-bindings.json": [], "transport-provenance-receipts.json": [] } });
  const releaseId = pilotBootstrapReleaseId(generatedAt, plan.planCanonicalHash);
  const release = assemblePilotScopedRecordRelease({ plan, appSnapshotCommit, releaseId, generatedAt, receiptBridge,
    bindings: [], guidance, reconciliationVersion, hashJson, approvalRoles: [] });
  return Object.freeze({
    plan, projection, guidance, release,
    receipt: Object.freeze({
      type: "scoped-pilot-bootstrap-release-receipt", schemaVersion: 1, appSnapshotCommit, generatedAt, releaseId,
      bundleCanonicalHash: release.manifest.bundleCanonicalHash, planCanonicalHash: plan.planCanonicalHash,
      projection,
      // Copy these three into pilot-environment.json `guidance`; the environment refuses others.
      guidance,
      acquisition: "NONE", signatures: "NONE",
    }),
  });
}
