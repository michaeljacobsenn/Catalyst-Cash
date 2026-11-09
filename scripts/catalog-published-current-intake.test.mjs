import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it, vi } from "vitest";

import { checkCurrentPublishedIntake, checkPublishedIntake } from "./catalog-published-current-intake.mjs";
import { proveHistoricalPublishedIntake, historicalPublishedInputPaths } from "./catalog-published-historical-intake.mjs";
import { createPublishedIntakeReader, publishedIntakeGit, PUBLISHED_INTAKE_GIT_ENV, safePublishedIntakePath } from "./catalog-published-current-projection.mjs";
import { checkPublishedReceiptCrossHistory } from "./catalog-published-receipt-cross-history-check.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const RECEIPT = "catalog/evidence/published-current-intake-v1.json";
const SOURCE = "8e26f854e3826d37ad4be24d2ef1ce7635e60354";
const HISTORICAL = "da15f6b832c7a4c56f22af2dcf7e5c40a74a41b8";
const HASH = "a4998e120ff0b41c1e8f29f26c1c3ada027e428dbb1dc1cc8b012ed1c9793693";
const temporaryRoots = [];
function git(root, args, env = PUBLISHED_INTAKE_GIT_ENV) {
  return execFileSync("/usr/bin/git", ["-c", "core.hooksPath=/dev/null", ...args], {
    cwd: root, env, encoding: "utf8", timeout: 15000, maxBuffer: 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}
function fixture() {
  const parent = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "published-current-test-"));
  temporaryRoots.push(parent);
  const root = path.join(parent, "repository");
  git(ROOT, ["clone", "--shared", "--quiet", "--", ROOT, root]);
  git(root, ["checkout", "--detach", "--quiet", SOURCE]);
  fs.copyFileSync(path.join(ROOT, RECEIPT), path.join(root, RECEIPT));
  return root;
}
function mutate(root, relative, change) {
  const full = path.join(root, relative);
  const value = JSON.parse(fs.readFileSync(full, "utf8"));
  change(value);
  fs.writeFileSync(full, JSON.stringify(value, null, 2) + "\n");
}
afterEach(() => {
  for (const root of temporaryRoots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});
describe("additive historical and current published intake", () => {
  it("requires the complete historical checker and registered full physical current projection", () => {
    const result = checkPublishedIntake(fixture());
    expect(result.historical.contentProjectionCanonicalHash)
      .toBe("84b51660e6711457aec7c8291d1b2acc8ab47645f463c4cea1960d1a9544e1df");
    expect(result.current).toMatchObject({
      projectionCanonicalHash: HASH, sourceSnapshotCommit: SOURCE,
      pageCount: 18, mirrorCount: 15, shardCount: 18, pageClaimCount: 1065,
      appStoreClaimCount: 5, consumerActivation: "none",
      disposition: "audit-only-not-deployment-proof",
    });
    expect(result.consumerActivation).toBe("none");
    expect(result.disposition).toBe("audit-only-not-deployment-proof");
  });
  it("materializes exactly the authenticated historical checker input closure", () => {
    const root = fixture(), expected = historicalPublishedInputPaths(root);
    expect(expected).toHaveLength(40);
    expect(Object.isFrozen(expected)).toBe(true);
    const remove = fs.rmSync;
    let observed = false;
    const spy = vi.spyOn(fs, "rmSync").mockImplementation((parent, options) => {
      try {
        const snapshot = path.join(String(parent), "snapshot");
        if (fs.existsSync(snapshot)) {
          const files = [];
          const walk = relative => {
            for (const entry of fs.readdirSync(path.join(snapshot, relative), { withFileTypes: true })) {
              if (!relative && entry.name === ".git") continue;
              const child = relative ? relative + "/" + entry.name : entry.name;
              expect(entry.isSymbolicLink()).toBe(false);
              if (entry.isDirectory()) walk(child);
              else { expect(entry.isFile()).toBe(true); files.push(child); }
            }
          };
          walk("");
          expect(files.sort()).toEqual(expected);
          let bytes = 0;
          for (const relative of expected) {
            const actual = fs.readFileSync(path.join(snapshot, relative));
            const frozen = execFileSync("/usr/bin/git", ["cat-file", "blob", HISTORICAL + ":" + relative],
              { cwd: root, env: PUBLISHED_INTAKE_GIT_ENV, timeout: 15000 });
            expect(actual.equals(frozen)).toBe(true);
            bytes += actual.length;
          }
          expect(bytes).toBe(2771565);
          observed = true;
        }
      } finally { remove(parent, options); }
    });
    try {
      expect(proveHistoricalPublishedIntake(root)).toMatchObject({
        targetCommit: HISTORICAL, targetTree: "385f9616716ae67f8923bfef733a49157a8541ba",
        contentProjectionCanonicalHash: "84b51660e6711457aec7c8291d1b2acc8ab47645f463c4cea1960d1a9544e1df",
        consumerActivation: "none", disposition: "audit-only-not-deployment-proof",
      });
      expect(observed).toBe(true);
    } finally { spy.mockRestore(); }
  });
  it("reports a bounded failed Git operation without exposing stderr or a success fallback", () => {
    let refusal;
    try { publishedIntakeGit(ROOT, ["rev-parse", "0".repeat(40) + "^{tree}"]); }
    catch (error) { refusal = error; }
    expect(refusal).toBeInstanceOf(Error);
    expect(refusal.message).toMatch(/Git object or ancestry unavailable/);
    expect(refusal.gitFailure).toMatchObject({
      operation: "rev-parse", status: 128, signal: null, code: null,
      stderrCategories: ["MISSING_OBJECT"],
    });
    expect(refusal.gitFailure.elapsedMs).toBeGreaterThanOrEqual(0);
    expect(refusal.gitFailure.stderrBytes).toBeGreaterThan(0);
    expect(refusal.gitFailure).not.toHaveProperty("stderr");
    expect(refusal.message.length).toBeLessThan(400);
  });
  it("retains the immutable checker's substantive refusal of current content", () => {
    expect(() => checkPublishedReceiptCrossHistory(fixture())).toThrow(/frozen projection/);
  });
  it.each([
    ["schemaVersion", 2], ["type", "replacement"],
    ["supersedesHistoricalAttestationCanonicalHash", "0".repeat(64)],
    ["sourceSnapshotCommit", HISTORICAL], ["sourceSnapshotTree", "0".repeat(40)],
    ["projectionCanonicalHash", "0".repeat(64)], ["packageProjectionFields", ["version"]],
    ["pageCount", 17], ["mirrorCount", 14], ["shardCount", 17],
    ["pageClaimCount", 1064], ["appStoreClaimCount", 4],
    ["appVersion", "2.1.8"], ["appBuild", "84"],
    ["consumerActivation", "production"], ["disposition", "deployment-proof"],
    ["unexpected", true],
  ])("refuses receipt tampering of %s before using supplied authority", (key, value) => {
    const root = fixture();
    mutate(root, RECEIPT, receipt => { receipt[key] = value; });
    expect(() => checkCurrentPublishedIntake(root)).toThrow(/unregistered receipt bytes/);
  });
  it("refuses missing receipt", () => {
    const root = fixture();
    fs.unlinkSync(path.join(root, RECEIPT));
    expect(() => checkCurrentPublishedIntake(root)).toThrow();
  });
  it.each([
    ["site/404.html", /page hash differs/],
    ["catalog/evidence/published-claim-shards/404.json", /shard hash differs/],
    ["catalog/evidence/published-factual-claims.json", /projections differ/],
  ])("refuses physical byte drift in %s", (relative, refusal) => {
    const root = fixture();
    fs.appendFileSync(path.join(root, relative), "\n");
    expect(() => checkCurrentPublishedIntake(root)).toThrow(refusal);
  });
  it("refuses a mirror byte drift", () => {
    const root = fixture();
    const manifest = JSON.parse(fs.readFileSync(path.join(root, "catalog/evidence/published-factual-claims.json")));
    const mirror = manifest.pageInventory.flatMap(row => row.mirrorPaths)[0];
    fs.appendFileSync(path.join(root, mirror), "\n");
    expect(() => checkCurrentPublishedIntake(root)).toThrow(/mirror differs/);
  });
  it.each(["pageInventory", "claimShards", "appStoreClaims"])("refuses omitted %s inventory", field => {
    const root = fixture();
    mutate(root, "catalog/evidence/published-factual-claims.json", manifest => { manifest[field].pop(); });
    expect(() => checkCurrentPublishedIntake(root)).toThrow(/inventory changed/);
  });
  it.each(["version", "build"])("refuses %s drift", field => {
    const root = fixture();
    mutate(root, "package.json", document => {
      if (field === "version") document.version = "2.1.8";
      else document.catalyst.build = "84";
    });
    expect(() => checkCurrentPublishedIntake(root)).toThrow(/version\/build changed/);
  });
  it("explicitly permits package command changes without certifying package bytes as delivery proof", () => {
    const root = fixture();
    mutate(root, "package.json", document => { document.scripts["catalog:published-receipts:intake:check"] = "node scripts/catalog-published-current-intake.mjs"; });
    expect(checkCurrentPublishedIntake(root).projectionCanonicalHash).toBe(HASH);
  });
  it.each([
    "catalog/evidence/published-pages-delivery-proof.json",
    "catalog/evidence/app-store-connect-storefront-proof.json",
  ])("refuses invented live proof in %s", relative => {
    const root = fixture();
    mutate(root, relative, proof => { proof.capturedAt = "2026-10-09T00:00:00.000Z"; });
    expect(() => checkCurrentPublishedIntake(root)).toThrow(/proof placeholder changed/);
  });
  it("refuses historical checker drift even when the full current projection passes", () => {
    const root = fixture();
    fs.appendFileSync(path.join(root, "scripts/catalog-published-receipt-cross-history-check.mjs"), "\n");
    expect(checkCurrentPublishedIntake(root).projectionCanonicalHash).toBe(HASH);
    expect(() => checkPublishedIntake(root)).toThrow(/checker pin changed/);
  });
  it("refuses historical attestation drift", () => {
    const root = fixture();
    fs.appendFileSync(path.join(root, "scripts/catalog-published-receipt-cross-history-attestation.mjs"), "\n");
    expect(() => checkPublishedIntake(root)).toThrow(/checker pin changed/);
  });
  it("refuses current failure even when the complete historical proof passes", () => {
    const root = fixture();
    fs.appendFileSync(path.join(root, "site/404.html"), "\n");
    expect(proveHistoricalPublishedIntake(root).consumerActivation).toBe("none");
    expect(() => checkPublishedIntake(root)).toThrow(/page hash differs/);
  });
  it("refuses a source snapshot not ancestral to evaluated HEAD", () => {
    const root = fixture();
    git(root, ["checkout", "--detach", "--quiet", HISTORICAL]);
    expect(() => checkCurrentPublishedIntake(root)).toThrow(/Git object or ancestry unavailable/);
  });
  it("refuses missing historical Git objects without an archived-success fallback", () => {
    const root = fixture();
    fs.rmSync(path.join(root, ".git"), { recursive: true, force: true });
    git(root, ["init", "--quiet"]);
    expect(() => checkPublishedIntake(root)).toThrow(/Git object or ancestry unavailable/);
  });
  it("ignores replacement objects and hostile caller Git environment", () => {
    const root = fixture();
    git(root, ["replace", SOURCE, HISTORICAL]);
    const prior = {};
    const hostile = {
      GIT_DIR: path.join(root, "unavailable"), GIT_WORK_TREE: "/unavailable",
      GIT_NO_REPLACE_OBJECTS: "0", GIT_CONFIG_COUNT: "1",
      GIT_CONFIG_KEY_0: "core.hooksPath", GIT_CONFIG_VALUE_0: "/unavailable",
    };
    for (const [key, value] of Object.entries(hostile)) { prior[key] = process.env[key]; process.env[key] = value; }
    try { expect(checkPublishedIntake(root).current.projectionCanonicalHash).toBe(HASH); }
    finally {
      for (const [key, value] of Object.entries(prior)) {
        if (value === undefined) delete process.env[key]; else process.env[key] = value;
      }
    }
  });
  it.each(["../../outside", "/absolute", "site//404.html", "site/./404.html", "site/../404.html"])("refuses unsafe input path %s", relative => { expect(() => safePublishedIntakePath(relative)).toThrow(/unsafe path/); });
  it("refuses symlink roots and inputs", () => {
    const root = fixture();
    const link = root + "-link";
    fs.symlinkSync(root, link);
    expect(() => checkCurrentPublishedIntake(link)).toThrow(/noncanonical root/);
    const full = path.join(root, "site/404.html"), backing = full + ".backing";
    fs.renameSync(full, backing); fs.symlinkSync(backing, full);
    expect(() => checkCurrentPublishedIntake(root)).toThrow(/nonregular inventory input|symlink input/);
  });
  it("refuses hardlinked and oversized inputs", () => {
    const root = fixture(), full = path.join(root, "site/404.html");
    const reader = createPublishedIntakeReader(root);
    fs.linkSync(full, full + ".linked");
    expect(() => reader.read("site/404.html")).toThrow(/unowned or unbounded/);
    fs.unlinkSync(full + ".linked");
    fs.writeFileSync(full, Buffer.alloc(4 * 1024 * 1024 + 1));
    expect(() => reader.read("site/404.html")).toThrow(/unowned or unbounded/);
  });
  it("refuses observed input mutation rather than accepting a cached hash", () => {
    const root = fixture(), reader = createPublishedIntakeReader(root);
    reader.read("site/404.html");
    fs.appendFileSync(path.join(root, "site/404.html"), "\n");
    expect(() => reader.assertUnchanged()).toThrow(/input changed during projection/);
  });
  it.each([
    "site/extra.html", "site/extra/index.html", "catalog/evidence/published-claim-shards/extra.json",
  ])("refuses an unlisted physical page, mirror or shard at %s", relative => {
    const root = fixture(), full = path.join(root, relative);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, "unlisted input\n");
    expect(() => checkCurrentPublishedIntake(root)).toThrow(/physical published inventory differs/);
  });
  it.each([
    "site/404.html", "site/about/index.html", "catalog/evidence/published-claim-shards/404.json",
  ])("refuses an omitted physical page, mirror or shard at %s", relative => {
    const root = fixture();
    fs.unlinkSync(path.join(root, relative));
    expect(() => checkCurrentPublishedIntake(root)).toThrow(/physical published inventory differs/);
  });
  it("refuses an unlisted symlink directory before an inventory can omit it", () => {
    const root = fixture();
    fs.symlinkSync(path.join(root, "site/about"), path.join(root, "site/unlisted-link"));
    expect(() => checkCurrentPublishedIntake(root)).toThrow(/nonregular inventory input/);
  });
  it("refuses observed directory mutation on final recheck", () => {
    const root = fixture(), reader = createPublishedIntakeReader(root);
    reader.listInventory("site", ".html");
    fs.writeFileSync(path.join(root, "site/extra.html"), "new page\n");
    expect(() => reader.assertUnchanged()).toThrow(/inventory changed during projection/);
  });
  it("offers no CLI root or ref override", () => {
    const result = spawnSync(process.execPath, [
      path.join(ROOT, "scripts/catalog-published-current-intake.mjs"), "--root", "/tmp", "--ref", SOURCE,
    ], { cwd: ROOT, encoding: "utf8", timeout: 15000 });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(/CLI accepts no overrides/);
    expect(result.stdout).toBe("");
  });
});
