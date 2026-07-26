import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { discoverMirroredPayloads } from "./catalog-source-audit-lib.mjs";
import {
  canonicalCatalogSourceBaselineJson,
  catalogSourceBaselineHash,
  validateCatalogSourceBaselineApproval,
} from "./catalog-source-baseline-changes.mjs";
import { buildCatalogSourceBaselinePlan } from "./catalog-source-baseline-plan.mjs";

export {
  catalogSourceBaselineHash,
  validateCatalogSourceBaselineApproval,
};

export function writeCatalogSourceBaselineAtomically(
  filePath,
  candidate,
  { expectedCurrentHash } = {},
) {
  const currentStat = fs.lstatSync(filePath);
  if (currentStat.isSymbolicLink()) {
    throw new Error("Refusing to replace a symlinked source coverage baseline");
  }
  const current = JSON.parse(fs.readFileSync(filePath, "utf8"));
  const currentHash = catalogSourceBaselineHash(current);
  if (expectedCurrentHash && currentHash !== expectedCurrentHash) {
    throw new Error("Source coverage baseline changed after the plan was built");
  }

  const directory = path.dirname(filePath);
  const temporaryPath = path.join(
    directory,
    "." + path.basename(filePath) + "." + process.pid + "." + crypto.randomUUID() + ".tmp",
  );
  const mode = currentStat.mode & 0o777;
  let descriptor = null;
  try {
    descriptor = fs.openSync(temporaryPath, "wx", mode);
    fs.writeFileSync(descriptor, canonicalCatalogSourceBaselineJson(candidate), "utf8");
    fs.fsyncSync(descriptor);
    fs.closeSync(descriptor);
    descriptor = null;
    fs.renameSync(temporaryPath, filePath);
    const directoryDescriptor = fs.openSync(directory, "r");
    try {
      fs.fsyncSync(directoryDescriptor);
    } finally {
      fs.closeSync(directoryDescriptor);
    }
  } catch (error) {
    if (descriptor !== null) fs.closeSync(descriptor);
    if (fs.existsSync(temporaryPath)) fs.unlinkSync(temporaryPath);
    throw error;
  }
  return {
    path: filePath,
    hash: catalogSourceBaselineHash(candidate),
  };
}

function readJson(root, relative, errors) {
  try {
    return JSON.parse(fs.readFileSync(path.join(root, relative), "utf8"));
  } catch (error) {
    errors.push(relative + " could not be read: " + error.message);
    return {};
  }
}

function printPlan(output, plan) {
  output.log("Baseline write plan: " + plan.planDigest);
  output.log(
    "Changes: " + plan.changes.length + "; approvals=" +
      (plan.requiredApprovals.join(",") || "none"),
  );
}

export function runCatalogSourceBaselineWrite({
  root,
  approval = {},
  output = console,
} = {}) {
  const inputErrors = [];
  const contract = readJson(root, "catalog/surface-contract.json", inputErrors);
  const previousBaseline = readJson(
    root,
    "catalog/evidence/source-coverage-baseline.json",
    inputErrors,
  );
  const mirrored = discoverMirroredPayloads(root);
  const plan = buildCatalogSourceBaselinePlan({
    contract,
    previousBaseline,
    payloads: mirrored.payloads,
    mirrorErrors: [...inputErrors, ...mirrored.errors],
  });
  if (!plan.ok) {
    output.error("Catalog source baseline plan failed:");
    for (const error of plan.errors) output.error("- " + error);
    return { ...plan, wrote: false };
  }

  printPlan(output, plan);
  if (plan.changes.length === 0) {
    output.log("Source coverage baseline already matches the current contract and payloads.");
    return { ...plan, wrote: false };
  }
  const approvalResult = validateCatalogSourceBaselineApproval(plan, approval);
  if (!approvalResult.ok) {
    output.error("Baseline write refused:");
    for (const error of approvalResult.errors) output.error("- " + error);
    output.error(
      "Re-run with --approve-plan " + plan.planDigest + " and one --approve-change " +
        "flag for each required approval.",
    );
    return {
      ...plan,
      ok: false,
      errors: approvalResult.errors,
      wrote: false,
    };
  }

  const baselinePath = path.join(root, "catalog/evidence/source-coverage-baseline.json");
  const writeResult = writeCatalogSourceBaselineAtomically(
    baselinePath,
    plan.candidate,
    { expectedCurrentHash: plan.previousBaselineHash },
  );
  output.log("Wrote canonical source coverage baseline " + writeResult.hash + ".");
  return { ...plan, ok: true, errors: [], wrote: true };
}
