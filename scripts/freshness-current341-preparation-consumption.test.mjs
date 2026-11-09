// Disposable mutations only; the approved frozen source checkout is never written.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFileSync } from "node:child_process";
import { afterEach, it } from "vitest";
import { verifyFrozenCurrent341Preparation, FROZEN_CURRENT341_PREPARATION as pins } from "./freshness-current341-preparation-consumption.mjs";
import { sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
const frozenRoot = process.env.CURRENT341_FROZEN_SOURCE_ROOT;
const actualManifest = process.env.CURRENT341_PREPARATION_MANIFEST;
const mounted = Boolean(frozenRoot && actualManifest && fs.existsSync(frozenRoot) && fs.existsSync(actualManifest));
const mountedIt = it.runIf(mounted);
const roots = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
const temp = () => { const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "frozen-current341-consumption-"))); roots.push(root); return root; };
function manifest(root, mutate) {
  const value = JSON.parse(fs.readFileSync(actualManifest));
  mutate(value);
  const { manifestDigest: _prior, ...body } = value;
  value.manifestDigest = sha256Canonical(body);
  const file = path.join(root, "manifest.json");
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + "\n", { mode: 0o600 });
  return file;
}
mountedIt.each(["unknown-builder", "v1-builder", "TEST", "active", "grant", "ten-records", "changed-value", "different-snapshot"])(
  "refuses manifest mutation before frozen builder execution: %s", fault => {
    const root = temp();
    const file = manifest(root, value => {
      if (fault === "unknown-builder") value.preparationQualification.builder = "adjacent-custom-builder";
      if (fault === "v1-builder") value.preparationQualification.builder = "option-b-current-inventory-package/v1";
      if (fault === "TEST") value.selectedRecords[0].currentSemanticEvidence.test = true;
      if (fault === "active") value.operationallyReady = true;
      if (fault === "grant") value.accounting.grantedStarts = 1;
      if (fault === "ten-records") value.selectedRecords.push(...value.selectedRecords);
      if (fault === "changed-value") value.selectedRecords[0].recordValueHash = "0".repeat(64);
      if (fault === "different-snapshot") value.applicationSnapshotCommit = "0".repeat(40);
    });
    const before = fs.readFileSync(file);
    assert.throws(() => verifyFrozenCurrent341Preparation({ frozenRoot, manifestPath: file }),
      /PREPARATION_MANIFEST_MISMATCH|bounded pilot inventory version invalid/);
    assert.deepEqual(fs.readFileSync(file), before);
    assert.deepEqual(fs.readdirSync(root), ["manifest.json"]);
  });
mountedIt.each(["symlink", "hardlink", "public-mode"])("refuses unsafe manifest file: %s", fault => {
  const root = temp(), file = path.join(root, "manifest.json");
  if (fault === "symlink") fs.symlinkSync(actualManifest, file);
  else {
    fs.copyFileSync(actualManifest, file); fs.chmodSync(file, 0o600);
    if (fault === "hardlink") fs.linkSync(file, path.join(root, "duplicate.json"));
    else fs.chmodSync(file, 0o644);
  }
  assert.throws(() => verifyFrozenCurrent341Preparation({ frozenRoot, manifestPath: file }), /MANIFEST_(?:PATH|FILE)_UNSAFE/);
});
mountedIt("rejects dirty, omitted and different-commit source before a substituted builder can execute", () => {
  const root = temp(), clone = path.join(root, "source");
  execFileSync("git", ["clone", "--quiet", "--shared", "--no-checkout", frozenRoot, clone]);
  const git = args => execFileSync("git", args, { cwd: clone, stdio: "pipe" });
  git(["checkout", "--quiet", "--detach", pins.commit]);
  const builder = path.join(clone, pins.builder), marker = path.join(root, "untrusted-executed");
  fs.writeFileSync(builder, 'import fs from "node:fs"; fs.writeFileSync(' + JSON.stringify(marker) + ', "executed");\n');
  assert.throws(() => verifyFrozenCurrent341Preparation({ frozenRoot: clone, manifestPath: actualManifest }), /TRACKED_INPUT_DRIFT/);
  assert.equal(fs.existsSync(marker), false);
  git(["checkout", "--", pins.builder]); fs.unlinkSync(builder);
  assert.throws(() => verifyFrozenCurrent341Preparation({ frozenRoot: clone, manifestPath: actualManifest }), /TRACKED_INPUT_DRIFT/);
  git(["checkout", "--", pins.builder]);
  fs.writeFileSync(path.join(clone, "untracked-builder.mjs"), "throw new Error('untrusted');\n");
  assert.throws(() => verifyFrozenCurrent341Preparation({ frozenRoot: clone, manifestPath: actualManifest }), /UNTRACKED_INPUT/);
  fs.unlinkSync(path.join(clone, "untracked-builder.mjs"));
  git(["checkout", "--quiet", "--detach", pins.commit + "^"]);
  assert.throws(() => verifyFrozenCurrent341Preparation({ frozenRoot: clone, manifestPath: actualManifest }), /EXACT_COMMIT_REQUIRED/);
  assert.equal(fs.existsSync(marker), false);
}, 30000);

mountedIt("rebuilds the exact preparation through frozen CLI while stripping Node execution hooks", () => {
  const root = temp(), marker = path.join(root, "preload-executed"), preload = path.join(root, "preload.cjs");
  fs.writeFileSync(preload, 'require("node:fs").writeFileSync(' + JSON.stringify(marker) + ', "executed");\n');
  const prior = { NODE_OPTIONS: process.env.NODE_OPTIONS, NODE_PATH: process.env.NODE_PATH };
  process.env.NODE_OPTIONS = "--require=" + preload;
  process.env.NODE_PATH = root;
  try {
    const verified = verifyFrozenCurrent341Preparation({ frozenRoot, manifestPath: actualManifest });
    assert.equal(verified.reconstruction, "ORIGINAL_FROZEN_CLI_CHECK");
    assert.equal(verified.sourceCommit, pins.commit);
    assert.equal(verified.manifestSha256, pins.manifestSha256);
    assert.equal(verified.recordInventory.recordDenominator, 341);
    assert.equal(verified.authorizedStarts, 0);
    assert.equal(verified.operationallyReady, false);
    assert.equal(verified.operationalAuthorization, false);
    assert.equal(fs.existsSync(marker), false);
  } finally {
    for (const [key, value] of Object.entries(prior)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
}, 90000);

it.each(["different-commit", "dirty-adjacent-builder", "omitted-builder"])(
  "portable source refusal precedes builder execution and manifest access: %s", fault => {
    const root = temp(), source = path.join(root, "source"), marker = path.join(root, "untrusted-executed");
    fs.mkdirSync(path.join(source, "scripts"), { recursive: true });
    const builder = path.join(source, pins.builder);
    fs.writeFileSync(builder, 'import fs from "node:fs"; fs.writeFileSync(' + JSON.stringify(marker) + ', "executed");\n');
    const git = args => execFileSync("git", args, { cwd: source, stdio: "pipe" });
    git(["init", "--quiet"]);
    git(["add", "."]);
    git(["-c", "user.name=Portable fixture", "-c", "user.email=fixture@example.invalid",
      "commit", "--quiet", "-m", "untrusted substitute"]);
    if (fault === "dirty-adjacent-builder") fs.appendFileSync(builder, "// dirty substitute\n");
    if (fault === "omitted-builder") fs.unlinkSync(builder);
    const missingManifest = path.join(root, "never-read-manifest.json");
    assert.throws(() => verifyFrozenCurrent341Preparation({ frozenRoot: source, manifestPath: missingManifest }),
      /EXACT_COMMIT_REQUIRED/);
    assert.equal(fs.existsSync(marker), false);
    assert.equal(fs.existsSync(missingManifest), false);
  });
it("portable missing source refuses without launching a builder or reading a manifest", () => {
  const root = temp();
  assert.throws(() => verifyFrozenCurrent341Preparation({
    frozenRoot: path.join(root, "absent-source"), manifestPath: path.join(root, "absent-manifest.json"),
  }));
  assert.deepEqual(fs.readdirSync(root), []);
});

mountedIt.each(["readonly-frozen-cli-policy.mjs", "current341-frozen-readonly-preload.mjs"])(
  "refuses changed %s before evaluation of its readonly child policy", async changed => {
    const root = temp(), clone = path.join(root, "source"), marker = path.join(root, "policy-evaluated");
    const repository = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
    execFileSync("git", ["clone", "--quiet", "--shared", "--no-checkout", repository, clone]);
    execFileSync("git", ["checkout", "--quiet", "--detach", "HEAD"], { cwd: clone });
    for (const name of ["freshness-current341-preparation-consumption.mjs", "freshness-exact-tuple.mjs",
      "readonly-frozen-cli-policy.mjs", "current341-frozen-readonly-preload.mjs"])
      fs.copyFileSync(path.join(repository, "scripts", name), path.join(clone, "scripts", name));
    fs.appendFileSync(path.join(clone, "scripts", changed), '\nfs.writeFileSync(' + JSON.stringify(marker) + ', "bad");\n');
    const { verifyFrozenCurrent341Preparation: verify } = await import(new URL("file://" + path.join(clone, "scripts/freshness-current341-preparation-consumption.mjs")));
    assert.throws(() => verify({ frozenRoot, manifestPath: actualManifest }), /READONLY_POLICY_CHANGED/);
    assert.equal(fs.existsSync(marker), false);
  });
