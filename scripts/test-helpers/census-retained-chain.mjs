import fs from "node:fs";
import path from "node:path";
import {
  DEFAULT_ARTIFACT_PATH, chainPolicyFor, validateCatalogCensusRoleMigration,
} from "../catalog-census-role-migration.mjs";

// Structural retained-chain proof only. Current census/floor acceptance still
// requires the production gate's exact physical snapshot and successor.
export function retainedCensusChain(root) {
  const read = relative => {
    const rawBytes = fs.readFileSync(path.join(root, relative));
    return { artifact: JSON.parse(rawBytes), rawBytes };
  };
  const head = read(DEFAULT_ARTIFACT_PATH).artifact;
  const headPolicy = chainPolicyFor(head.migrationId);
  if (!headPolicy) throw new Error("CENSUS_TEST_HEAD_POLICY_REQUIRED");
  const previous = read(headPolicy.artifactPath);
  const errors = validateCatalogCensusRoleMigration({
    artifact: head, predecessorArtifact: previous.artifact,
    predecessorRawBytes: previous.rawBytes, resolveChainedArtifact: read,
  });
  const paths = [DEFAULT_ARTIFACT_PATH];
  let artifact = head;
  while (artifact.predecessorAttestation) {
    const policy = chainPolicyFor(artifact.migrationId);
    if (!policy || paths.includes(policy.artifactPath)) throw new Error("CENSUS_TEST_RETAINED_CHAIN_INVALID");
    paths.push(policy.artifactPath);
    artifact = read(policy.artifactPath).artifact;
  }
  return { errors, paths };
}
