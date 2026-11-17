import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { sha256Bytes } from "./catalog-maintenance-adapter-contracts.mjs";
import { classifyBuildOutput, stagedConfigFrom } from "./release-artifact-contract.mjs";
import { bundleSpecOf, computeBundleHash } from "./release-bundle.mjs";
import { computeDestinationContentSnapshot, RELEASE_DESTINATIONS } from "./release-destinations.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// C245 matched Cloudflare's authenticated script-content response byte for byte
// to the confirmed 207 deployment artifact, with the same version serving 100%
// before and after. This pins preparation to that evidence and one candidate.
export const WORKER_207_BASELINE = Object.freeze({
  versionId: "78cd8c43-c409-4dbf-b443-14c959a652fb",
  deploymentId: "2344993f-736b-487d-bd9d-d940b1dd873a",
  versionETag: "5bb6e5f6237ddc66d086f07f8fe7f66fd310df70216cfe16f5a3218baf3d84fb",
  sourceCommit: "5193b97af6ae28c0ecc8754b8397ccffdcb39ae4",
  sourceSha256: "e3b2a494770ee5d5fbd2138b82e661d4db38727c58cc1b22b5a9f0c3837b6d43",
  moduleSha256: "57b70668d20630af743d2da007ee406fc1ddd5c7ae201b484e49a5331c1ffaf3",
  archiveManifestSha256: "d8f32e9e7e8de20a68421d47cffa8cc1b62cde576e17e47340b12091d7e51d7a",
  authenticatedReceiptSha256: "518119f4e555e5b24483f65377aea4c41d95195705a8f0ebf07650d54c599bac",
  bindingNamesAndTypesSha256: "2f0d0b9370ef6276a0144762f5d7cb3b8115375fef167368c68f30240b3d7ffc",
  publicBindingMetadataSha256: "d4bced6076caa17fde811c18e3b897a67c0702cfec25b8973a5361f8fb43a6ce",
});

export const WORKER_207_SUCCESSOR = Object.freeze({
  sourceSha256: "5de4d1b4dfae3032ad1a7cf9a93c740c0d8b05adab1717580cebf1d1ee8237e2",
  bundleSha256: "f74c2ca69d4d4e83e0758c44d9a6492f067b89e3ed157e832b406ea3fddebda6",
  moduleSha256: "9c93051cfe09ec5e1facc63c6d7a5055d8c703755c428d9873751c1913e3281c",
  sourceConfigSha256: "c372e8c1605af7bdcdd208a34c0ce65cf2b277fa1b36a4d416b957ef3ca8f6a8",
  stagedConfigSha256: "8699cdd423cd6077ce6b33160c82f6738e5f0b6843ca4c93a15b8f4c41095ba8",
});

// Exact published-input comparison against the confirmed source of the module above.
// The entrypoint/config are among 226 byte-identical published inputs in C248.
export const WORKER_207_SOURCE_COMPARISON = Object.freeze({
  predecessorFiles: 242, successorFiles: 258, identical: 226, changed: 16, added: 16, removed: 0,
});

export const WORKER_207_PUBLICATION_HOLD = "WORKER_207_BASELINE_PREPARATION_ONLY";

/** Read-only check of the pinned candidate. A pass carries no release authority. */
export function inspectWorker207Preparation(root = ROOT) {
  const problems = [];
  try {
    const configPath = RELEASE_DESTINATIONS.worker.configPath;
    const source = computeDestinationContentSnapshot(root, "worker", { capture: [configPath] });
    const config = source.captured.get(configPath);
    if (source.hash !== WORKER_207_SUCCESSOR.sourceSha256) problems.push("WORKER_207_SOURCE_DRIFT");
    if (!config || sha256Bytes(config) !== WORKER_207_SUCCESSOR.sourceConfigSha256) {
      problems.push("WORKER_207_CONFIG_DRIFT");
    } else if (sha256Bytes(stagedConfigFrom(config)) !== WORKER_207_SUCCESSOR.stagedConfigSha256) {
      problems.push("WORKER_207_STAGED_CONFIG_DRIFT");
    }

    const bundleDirectory = path.join(root, bundleSpecOf("worker").outDir);
    const entries = fs.readdirSync(bundleDirectory, { withFileTypes: true });
    if (!entries.some((entry) => entry.name === "index.js")
      || entries.some((entry) => !entry.isFile() || classifyBuildOutput(entry.name) === "UNSUPPORTED")) {
      problems.push("WORKER_207_MODULE_INVENTORY_DRIFT");
    } else {
      const module = fs.readFileSync(path.join(bundleDirectory, "index.js"));
      if (sha256Bytes(module) !== WORKER_207_SUCCESSOR.moduleSha256
        || computeBundleHash(root, "worker") !== WORKER_207_SUCCESSOR.bundleSha256) {
        problems.push("WORKER_207_BUNDLE_DRIFT");
      }
    }
  } catch {
    problems.push("WORKER_207_PREPARATION_INPUT_UNAVAILABLE");
  }
  return {
    ok: problems.length === 0,
    scope: WORKER_207_PUBLICATION_HOLD,
    publicationAllowed: false,
    baseline: WORKER_207_BASELINE,
    successor: WORKER_207_SUCCESSOR,
    problems,
  };
}
