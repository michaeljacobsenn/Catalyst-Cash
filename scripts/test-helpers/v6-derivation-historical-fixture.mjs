import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { historicalV5PromotionFixture } from "./rewards-history-fixture.mjs";
import { currentRewardsParserExecution } from "../rewards-evidence-execution.mjs";

// Current committed implementation, with the authentic pinned historical input
// pair only inside an owned disposable checkout. This grants no live authority.
export function createHistoricalV6DerivationFixture(source) {
  const temporary = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cc-v6-historical-fixture-")));
  const root = path.join(temporary, "checkout");
  const gitEnv = { PATH: process.env.PATH, GIT_NO_REPLACE_OBJECTS: "1" };
  const git = (args, cwd = source) => execFileSync("git", args, {
    cwd, env: gitEnv, encoding: "utf8", timeout: 30_000, stdio: ["ignore", "pipe", "pipe"],
  }).trim();
  try {
    const implementationCommit = git(["rev-parse", "HEAD"]);
    git(["clone", "--shared", "--no-checkout", "--quiet", source, root]);
    git(["checkout", "--detach", "--quiet", implementationCommit], root);
    // Every production file is copied from the same exact commit. Refuse any
    // source edit in that implementation; unrelated dirty test/intake files are preserved.
    const productionPaths = git(["ls-files", "-z"], root).split("\0").filter(name =>
      name.startsWith("scripts/") && !name.endsWith(".test.mjs") && !name.startsWith("scripts/test-")
      || name.startsWith("shared/") || name.startsWith("src/") || name.startsWith("worker/")
      || ["package.json", "package-lock.json"].includes(name));
    const sha = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
    for (const name of productionPaths) {
      // Held research scripts are outside the derivation's import/recorded closure.
      if (name === "scripts/catalog-refresh-quarter-research.mjs") continue;
      if (sha(fs.readFileSync(path.join(source, name))) !== sha(fs.readFileSync(path.join(root, name)))) {
        throw new Error("V6_TEST_IMPLEMENTATION_DRIFT: " + name);
      }
    }
    const historical = historicalV5PromotionFixture();
    const fixtureInputs = {
      "catalog/evidence/rewards-evidence-observations.json": historical.parentBytes,
      "public/data/catalog.json": historical.catalogBytes,
    };
    for (const [name, bytes] of Object.entries(fixtureInputs)) fs.writeFileSync(path.join(root, name), bytes);
    // Keep real package directories inside the fixture: the derivation inventories
    // resolved entry paths and rejects package symlinks. Copy only the already
    // installed, validated complete parser closure; never download or patch it.
    const closure = currentRewardsParserExecution()?.dependencyClosure;
    if (!Array.isArray(closure?.packages) || closure.packages.length === 0) {
      throw new Error("V6_TEST_PARSER_DEPENDENCY_CLOSURE_REQUIRED");
    }
    for (const entry of closure.packages) {
      if (!entry.path.startsWith("node_modules/") || entry.path.split("/").includes("..")) {
        throw new Error("V6_TEST_PARSER_DEPENDENCY_PATH_INVALID");
      }
      const target = path.join(root, entry.path);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.cpSync(path.join(source, entry.path), target, { recursive: true, dereference: false });
    }
    return { root, implementationCommit,
      fixtureInputSHA256: Object.fromEntries(Object.entries(fixtureInputs).map(([name, bytes]) => [name, sha(bytes)])),
      cleanup: () => fs.rmSync(temporary, { recursive: true, force: true }) };
  } catch (error) {
    fs.rmSync(temporary, { recursive: true, force: true });
    throw error;
  }
}
