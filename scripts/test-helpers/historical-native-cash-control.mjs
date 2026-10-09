// Owned historical application/current implementation regression; no live admission or authority.
import fs from "node:fs";
import crypto from "node:crypto";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { currentRewardsParserExecution } from "../rewards-evidence-execution.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const HISTORICAL = "6607330903d6a13172f024b9c270246895705109";
const sha = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const HISTORICAL_INPUTS = {
  "public/data/catalog.json": "909f86ea519392f423adff9f5826c0ef00a6753aff1f8c863939e70ba7d026e5",
  "catalog/evidence/rewards-evidence-observations.json": "0d2f74651fe7fde260a9b40e7300284bc3ba2402f19e048a5f2e0d5394a2b909",
  "catalog/maintenance-surface-registry.json": "708be88ad214c42bf0a0752991cd2854f67b0211b809e5c97efb740c786ee68e",
  "catalog/typed-record-adapter-pins.json": "e0a8070573b5fb9c8a33776bfbb0adeaaa7ebcacf857c06eddee7d9ae12f98e7",
  "catalog/surface-contract.json": "9157af88a4b07368e34cd9763078fed32847087a5f0cca424bebb583559abc04",
  "catalog/option-b-pilot-manifest.json": "5d30e45cf448ab8bf514e9e5e603f79c0fb821b13ca86581effcd07fdbfda69a",
};
function child(root, action) {
  const result = spawnSync(process.execPath, ["scripts/test-fixtures/historical-native-cash-control.mjs", action], {
    cwd: root, encoding: "utf8", timeout: 180_000, maxBuffer: 4 * 1024 * 1024,
  });
  if (result.status !== 0) throw new Error("HISTORICAL_CASH_CONTROL_" + action + ": " + result.stderr + result.stdout);
  return JSON.parse(result.stdout.trim().split("\n").at(-1));
}
export function runHistoricalNativeCashControl() {
  const temporary = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "historical-native-cash-")));
  const root = path.join(temporary, "application660-current-implementation");
  const git = (args, cwd = ROOT) => execFileSync("git", args, { cwd, maxBuffer: 64 * 1024 * 1024 });
  try {
    git(["clone", "--quiet", "--no-hardlinks", "--no-checkout", ROOT, root]);
    git(["checkout", "--quiet", "--detach", HISTORICAL], root);
    for (const [name, digest] of Object.entries(HISTORICAL_INPUTS)) {
      if (sha(fs.readFileSync(path.join(root, name))) !== digest) throw new Error("HISTORICAL_CASH_INPUT_DRIFT:" + name);
    }
    const implementation = git(["rev-parse", "HEAD"]).toString().trim();
    const archive = git(["archive", implementation, "scripts", "shared", "package.json", "package-lock.json"]);
    execFileSync("tar", ["-xf", "-", "-C", root], { input: archive });
    const compiler = "scripts/rewards-native-record-consumer-compiler.mjs";
    if (sha(fs.readFileSync(path.join(root, compiler))) !== sha(git(["show", implementation + ":" + compiler]))) {
      throw new Error("HISTORICAL_CASH_CURRENT_COMPILER_DRIFT");
    }
    // Copy the complete validated parser package graph and TypeScript, never package symlinks.
    const execution = currentRewardsParserExecution();
    if (!execution?.dependencyClosure?.packages?.length) throw new Error("HISTORICAL_CASH_DEPENDENCIES_REQUIRED");
    const parserPaths = execution.dependencyClosure.packages.map(entry => entry.path);
    const runtimeClosure = JSON.parse(fs.readFileSync(path.join(ROOT, "scripts/runtime-patches/source-visible-html.closure.json")));
    const packagePaths = new Set([...parserPaths, ...runtimeClosure.packages.map(entry => "node_modules/" + entry.name), "node_modules/typescript"]);
    for (const relative of packagePaths) {
      if (!relative.startsWith("node_modules/") || relative.split("/").includes("..")) throw new Error("HISTORICAL_CASH_DEPENDENCY_PATH");
      const from = path.join(ROOT, relative), destination = path.join(root, relative);
      if (!fs.lstatSync(from).isDirectory()) throw new Error("HISTORICAL_CASH_DEPENDENCY_NOT_PHYSICAL");
      fs.mkdirSync(path.dirname(destination), { recursive: true });
      fs.cpSync(from, destination, { recursive: true, dereference: false });
    }
    // This uncommitted TEST child is reviewed with its parent; production bytes come from the one commit.
    const childFile = "scripts/test-fixtures/historical-native-cash-control.mjs";
    for (const name of [childFile, "scripts/test-fixtures/historical-native-cash-plan-seam.mjs",
      "scripts/test-fixtures/historical660-full-application-watch-plan.json.gz",
      "scripts/test-fixtures/historical660-full-application-watch-plan.provenance.json"]) {
      fs.copyFileSync(path.join(ROOT, name), path.join(root, name));
    }
    const prepared = child(root, "prepare");
    const compiled = child(root, "compile"); // fresh import of the newly generated real empty receipt
    return { historicalApplication: HISTORICAL, implementation, compilerDigest: sha(fs.readFileSync(path.join(root, compiler))),
      historicalInputDigests: HISTORICAL_INPUTS, prepared, compiled };
  } finally { fs.rmSync(temporary, { recursive: true, force: true }); }
}
