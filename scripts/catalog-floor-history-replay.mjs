import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { commitTimeMs, historicalCensusProgram } from "./catalog-census-commit-time.mjs";
import { readWelcomeBonusIdentityLinks } from "./catalog-floor-welcome-identity-links.mjs";

const sha = value => crypto.createHash("sha256").update(value).digest("hex");

// A disposable clone keeps the sole writer and its preserved working files
// untouched. Historical trees supply all project modules; only node_modules is
// linked from the qualified dependency closure. No account environment is copied.
export function createCatalogFloorHistoryReplay({ root, dependencyLockSha256, onSubprocess = null }) {
  if (sha(fs.readFileSync(path.join(root, "package-lock.json"))) !== dependencyLockSha256) {
    throw new Error("HISTORY_DEPENDENCY_LOCK_MISMATCH");
  }
  const nodeModules = path.join(root, "node_modules");
  if (!fs.existsSync(nodeModules)) throw new Error("HISTORY_NODE_MODULES_UNAVAILABLE");
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "catalog-floor-history-"));
  const checkout = path.join(directory, "checkout");
  for (const name of ["home", "temp"]) fs.mkdirSync(path.join(directory, name));
  const env = {
    PATH: path.dirname(process.execPath) + ":/usr/bin:/bin:/usr/sbin:/sbin",
    HOME: path.join(directory, "home"), TMPDIR: path.join(directory, "temp"),
    TZ: "UTC", CI: "true", NODE_ENV: "test",
  };
  const git = args => execFileSync("git", args, { cwd: checkout, env, stdio: "pipe", timeout: 30000 });
  try {
    onSubprocess?.("history clone");
    execFileSync("git", ["clone", "--shared", "--no-checkout", root, checkout], {
      env, stdio: "pipe", timeout: 30000,
    });
  } catch {
    fs.rmSync(directory, { recursive: true, force: true });
    throw new Error("HISTORY_CLONE_FAILED");
  }
  return {
    read(commit, { tree = null, surfaceCensusScriptSha256, surfaceContractSha256 }) {
      if (!/^[a-f0-9]{40}$/.test(commit)) throw new Error("HISTORY_COMMIT_INVALID");
      onSubprocess?.("history checkout " + commit);
      git(["checkout", "--detach", commit]);
      const actualTree = git(["rev-parse", "HEAD^{tree}"]).toString("utf8").trim();
      if (tree != null && tree !== actualTree) throw new Error("HISTORY_TREE_MISMATCH");
      const sourceInputs = {
        surfaceCensusScriptRawBytes: fs.readFileSync(path.join(checkout, "scripts/catalog-surface-census.mjs")),
        surfaceContractRawBytes: fs.readFileSync(path.join(checkout, "catalog/surface-contract.json")),
      };
      if (sha(sourceInputs.surfaceCensusScriptRawBytes) !== surfaceCensusScriptSha256
        || sha(sourceInputs.surfaceContractRawBytes) !== surfaceContractSha256) {
        throw new Error("HISTORY_SCRIPT_OR_CONTRACT_MISMATCH");
      }
      if (!fs.existsSync(path.join(checkout, "node_modules"))) fs.symlinkSync(nodeModules, path.join(checkout, "node_modules"), "dir");
      const welcomeLinks = readWelcomeBonusIdentityLinks(relative => fs.readFileSync(path.join(checkout, relative)));
      onSubprocess?.("history census " + commit);
      const committedMs = commitTimeMs(git(["show", "-s", "--format=%ct", commit]).toString("utf8"));
      if (committedMs === null) throw new Error("HISTORY_COMMIT_TIME_INVALID");
      const censusFile = fs.realpathSync(path.join(checkout, "scripts/catalog-surface-census.mjs"));
      const sourceSummaryRawBytes = execFileSync(process.execPath, ["--input-type=module", "--eval", historicalCensusProgram(censusFile, committedMs)], {
        cwd: checkout, env, maxBuffer: 128 * 1024 * 1024, timeout: 60000,
      });
      return {
        commit, tree: actualTree, sourceSummary: JSON.parse(sourceSummaryRawBytes.toString("utf8")),
        sourceSummaryRawBytes, sourceInputs, welcomeLinks,
      };
    },
    close() { fs.rmSync(directory, { recursive: true, force: true }); },
  };
}
