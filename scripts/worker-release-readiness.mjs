// Early, read-only Worker release-binding readiness.
//
// The release binding was enforced only at stage and consume, both of which run
// after `release-preflight reserve` has written a pending attempt and after the
// attester's lanes have run. A baseline that can never pass therefore cost a
// full attestation and stranded a reservation before anything refused.
//
// This evaluates the same validator, against the same staged configuration and
// the same publish argv the stage and consume guards use, so the attester, the
// preflight check/reserve and the deploy command can refuse first. It adds no
// authority: the baseline is the pinned production record inside
// `validateWorkerReleaseBinding` (never a caller's), and the only input is the
// repository root whose release configuration and source inventory are read and
// compared against those pins. It never touches the network. The stage and consume
// guards remain in place and are not replaced by this.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { stagedConfigFrom, workerArtifactContract, workerPublishArgv } from "./release-artifact-contract.mjs";
import { validateWorkerReleaseBinding } from "./worker-release-binding.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** The binding readiness of the Worker release at `root`. Never throws; a refusal lists its problems. */
export function workerReleaseReadiness({ root = ROOT } = {}) {
  const contract = workerArtifactContract();
  let stagedConfig;
  try {
    stagedConfig = stagedConfigFrom(fs.readFileSync(path.join(root, contract.sourceConfigPath), "utf8"), contract);
  } catch (error) {
    return { applicable: true, ok: false, problems: [`RELEASE_CONFIG_UNREADABLE: ${String(error?.message || error)}`] };
  }
  const binding = validateWorkerReleaseBinding({ configToml: stagedConfig, argv: workerPublishArgv({ mode: "publish" }), root });
  return { applicable: true, ok: binding.ok, problems: binding.problems, baselineFingerprint: binding.baselineFingerprint };
}

/** Readiness for any destination: only the Worker carries a release binding. */
export function releaseReadinessFor(destination, { root = ROOT } = {}) {
  if (destination !== "worker") return { applicable: false, ok: true, problems: [] };
  return workerReleaseReadiness({ root });
}

/** The refusal text the entry points print. */
export function renderReleaseReadinessRefusal(destination, readiness) {
  return [
    `Refusing ${destination} before any lane, bundle or reservation: the release binding is not ready.`,
    ...readiness.problems.map((problem) => `  ${problem}`),
    "This check has no override. It evaluates the same validator the stage and consume guards enforce.",
  ].join("\n");
}
