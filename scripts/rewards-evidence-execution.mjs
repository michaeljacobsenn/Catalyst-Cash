import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { REWARDS_EVIDENCE_ALGORITHM_VERSION } from "./catalog-rewards-evidence-security.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ACTIVE_ALGORITHM_VERSION = REWARDS_EVIDENCE_ALGORITHM_VERSION;
const EVALUATOR_SOURCE_PATHS = Object.freeze([
  "scripts/catalog-rewards-evidence-audit.mjs",
  "scripts/catalog-rewards-evidence-security.mjs",
  // Decides the restricted-denomination family (v6 D5).
  "shared/restrictedRewardPrograms.js",
]);

function sha256(bytes) {
  return crypto.createHash("sha256").update(bytes).digest("hex");
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, nested]) => [key, canonical(nested)]));
  }
  return value;
}

/**
 * Observes the bounded local sources that construct and evaluate the active
 * identity's claims. It is source identity only, not a complete import closure or policy
 * authority; governed semantic profiles decide replacement eligibility.
 */
export function currentRewardsParserExecution({ root = ROOT } = {}) {
  try {
    const sourceFiles = EVALUATOR_SOURCE_PATHS.map((dependencyPath) => {
      const file = path.join(root, dependencyPath);
      const stat = fs.lstatSync(file);
      if (!stat.isFile() || stat.isSymbolicLink()) throw new TypeError("invalid evaluator source");
      return { dependencyPath, dependencyHash: sha256(fs.readFileSync(file)) };
    });
    return Object.freeze({
      schemaVersion: 3,
      algorithmVersion: ACTIVE_ALGORITHM_VERSION,
      sourceFiles,
      sourceHash: sha256(JSON.stringify(canonical(sourceFiles))),
    });
  } catch {
    return null;
  }
}

export function hasCurrentRewardsParserExecution(value) {
  const current = currentRewardsParserExecution();
  return Boolean(current
    && value?.schemaVersion === current.schemaVersion
    && value?.algorithmVersion === current.algorithmVersion
    && value?.sourceHash === current.sourceHash
    && JSON.stringify(canonical(value?.sourceFiles)) === JSON.stringify(canonical(current.sourceFiles)));
}
