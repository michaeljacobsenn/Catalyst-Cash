// Inactive preparation caller tests: portable refusals grant no authority; mounted proof is explicit.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { execFileSync, spawnSync } from "node:child_process";
import { afterEach, expect, it } from "vitest";
import { verifyInactiveCurrent341Preparation, requireReconciledOperationalPreparation } from "./option-b-protected-selection.mjs";
import { FROZEN_CURRENT341_PREPARATION as pins } from "./freshness-current341-preparation-consumption.mjs";
import { plistBytes } from "./option-b-installation-contract.mjs";
import { sha256Bytes } from "./catalog-maintenance-adapter-contracts.mjs";

const repository = fs.realpathSync(fileURLToPath(new URL("../", import.meta.url)));
const selector = path.join(repository, "scripts/option-b-protected-selection.mjs");
const roots = [];
const temp = () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "inactive-current341-entry-")));
  roots.push(root); return root;
};
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
const invoke = (file, extra = [], mode = "--verify-current341-preparation") =>
  spawnSync(process.execPath, [selector, mode, file, ...extra], { cwd: repository, encoding: "utf8", timeout: 90_000, maxBuffer: 64 * 1024 });
it.each(["receipt", "authority", "builder", "mode", "operationallyReady", "authorizedStarts", "hook"])(
  "refuses caller-injected preparation fields before source access: %s", field => {
    const root = temp(), input = { frozenRoot: path.join(root, "missing-source"), manifestPath: path.join(root, "missing-manifest"),
      [field]: field === "receipt" ? { type: "verified-frozen-current341-preparation" } : true };
    expect(() => verifyInactiveCurrent341Preparation(input)).toThrow("EXACT_PREPARATION_INPUT_REQUIRED");
    expect(fs.readdirSync(root)).toEqual([]);
  });
it.each([null, [], {}, { frozenRoot: "relative", manifestPath: "/absent" },
  { frozenRoot: "/absent", manifestPath: 1 }, { frozenRoot: "/absent/../absent", manifestPath: "/absent" }])(
  "refuses nonexact preparation input %j", input => {
    expect(() => verifyInactiveCurrent341Preparation(input)).toThrow("EXACT_PREPARATION_INPUT_REQUIRED");
  });
it("refuses hidden fields, symbols and inherited caller configuration", () => {
  const input = { frozenRoot: "/absent", manifestPath: "/absent" };
  Object.defineProperty(input, "receipt", { value: {} });
  expect(() => verifyInactiveCurrent341Preparation(input)).toThrow("EXACT_PREPARATION_INPUT_REQUIRED");
  expect(() => verifyInactiveCurrent341Preparation({ frozenRoot: "/absent", manifestPath: "/absent", [Symbol("hook")]: true }))
    .toThrow("EXACT_PREPARATION_INPUT_REQUIRED");
  expect(() => verifyInactiveCurrent341Preparation(Object.create({ frozenRoot: "/absent", manifestPath: "/absent" })))
    .toThrow("EXACT_PREPARATION_INPUT_REQUIRED");
});
it("portable substituted source refuses before builder execution or manifest access", async () => {
  const root = temp(), source = path.join(root, "source"), marker = path.join(root, "builder-executed");
  fs.mkdirSync(path.join(source, "scripts"), { recursive: true });
  fs.writeFileSync(path.join(source, pins.builder), 'import fs from "node:fs"; fs.writeFileSync(' + JSON.stringify(marker) + ', "executed");\n');
  const git = args => execFileSync("git", args, { cwd: source, stdio: "pipe" });
  git(["init", "--quiet"]); git(["add", "."]);
  git(["-c", "user.name=Portable fixture", "-c", "user.email=fixture@example.invalid", "commit", "--quiet", "-m", "untrusted builder"]);
  await expect(verifyInactiveCurrent341Preparation({ frozenRoot: source, manifestPath: path.join(root, "absent-manifest") }))
    .rejects.toThrow("EXACT_COMMIT_REQUIRED");
  expect(fs.existsSync(marker)).toBe(false);
  expect(fs.existsSync(path.join(root, "absent-manifest"))).toBe(false);
});
it.each(["unknown-field", "extra-argument", "unknown-mode"])("CLI refuses forged or ambiguous input without mutations: %s", fault => {
  const root = temp(), file = path.join(root, "input.json");
  const input = { frozenRoot: path.join(root, "absent-source"), manifestPath: path.join(root, "absent-manifest") };
  if (fault === "unknown-field") input.receipt = { type: "verified-frozen-current341-preparation", authorizedStarts: 0 };
  fs.writeFileSync(file, JSON.stringify(input), { mode: 0o600 });
  const before = fs.readFileSync(file);
  const result = invoke(file, fault === "extra-argument" ? ["--supervised"] : [], fault === "unknown-mode" ? "--preparation-supervised" : undefined);
  expect(result.status).toBe(78);
  expect(result.stderr).toContain(fault === "unknown-mode" ? "EXACT_MODE_REQUIRED" : "EXACT_PREPARATION_INPUT_REQUIRED");
  expect(result.stdout).toBe("");
  expect(fs.readFileSync(file)).toEqual(before);
  expect(fs.readdirSync(root)).toEqual(["input.json"]);
});

const frozenRoot = process.env.CURRENT341_FROZEN_SOURCE_ROOT;
const manifestPath = process.env.CURRENT341_PREPARATION_MANIFEST;
const mounted = Boolean(frozenRoot && manifestPath && fs.existsSync(frozenRoot) && fs.existsSync(manifestPath));
it.runIf(mounted)("mounted selector CLI returns genuine original-frozen-check receipt without operational mutation", () => {
  const root = temp(), file = path.join(root, "input.json");
  fs.writeFileSync(file, JSON.stringify({ frozenRoot, manifestPath }), { mode: 0o600 });
  const beforeManifest = fs.readFileSync(manifestPath), beforeInput = fs.readFileSync(file);
  const sourceStatus = () => execFileSync("git", ["status", "--porcelain"], { cwd: frozenRoot, encoding: "utf8" });
  expect(sourceStatus()).toBe("");
  const result = invoke(file);
  expect(result.status, result.stderr).toBe(0);
  const receipt = JSON.parse(result.stdout);
  expect(receipt).toMatchObject({ type: "verified-frozen-current341-preparation", sourceCommit: pins.commit,
    sourceTree: pins.tree, builderSha256: pins.builderSha256, manifestDigest: pins.manifestDigest,
    manifestSha256: pins.manifestSha256, authorizedStarts: 0, operationallyReady: false,
    operationalAuthorization: false, reconstruction: "ORIGINAL_FROZEN_CLI_CHECK",
    recordInventory: { recordDenominator: 341 } });
  expect(sha256Bytes(beforeManifest)).toBe(pins.manifestSha256);
  expect(fs.readFileSync(manifestPath)).toEqual(beforeManifest);
  expect(fs.readFileSync(file)).toEqual(beforeInput);
  expect(fs.readdirSync(root)).toEqual(["input.json"]);
  expect(sourceStatus()).toBe("");
  expect(receipt).not.toHaveProperty("selectionHash");
  expect(receipt).not.toHaveProperty("authority");
}, 90_000);

it.runIf(mounted)("mounted known-v2 preparation remains operationally refused for its unresolved semantic drift", () => {
  expect(() => requireReconciledOperationalPreparation(JSON.parse(fs.readFileSync(manifestPath))))
    .toThrow("UNRESOLVED_SEMANTIC_CLAIM_BINDING");
});

it.runIf(process.platform === "darwin").each([
  ["--verify", "scripts/freshness-current341-preparation-consumption.mjs"],
  ["--supervised", "scripts/freshness-current341-preparation-consumption.mjs"],
  ["--verify-current341-preparation", "scripts/freshness-current341-preparation-consumption.mjs"],
  ...["scripts/executable-runtime-inputs.mjs", "scripts/freshness-exact-tuple.mjs", "scripts/catalog-maintenance-adapter-contracts.mjs",
    "shared/a6PilotInventory.js", "shared/rewardsRecordInventoryContracts.js", "shared/a6PilotScopes.js"]
    .map(name => ["--verify-current341-preparation", name]),
])(
  "direct selector refuses changed closure before consumer evaluation: %s %s", (mode, changed) => {
    const root = temp(), source = path.join(root, "source"), stage = path.join(root, "stage"), marker = path.join(root, "consumer-evaluated");
    execFileSync("git", ["clone", "--quiet", "--shared", "--no-checkout", repository, source]);
    execFileSync("git", ["checkout", "--quiet", "--detach", "HEAD"], { cwd: source });
    for (const name of ["option-b-protected-selection.mjs", "freshness-exact-tuple.mjs", "executable-runtime-inputs.mjs"])
      fs.copyFileSync(path.join(repository, "scripts", name), path.join(source, "scripts", name));
    fs.symlinkSync(path.join(repository, "node_modules"), path.join(source, "node_modules"), "dir");
    fs.mkdirSync(stage, { mode: 0o700 });
    const names = ["scripts/executable-runtime-inputs.mjs", "scripts/option-b-protected-selection.mjs", "scripts/freshness-counted-inventory.mjs",
      "scripts/freshness-current341-preparation-consumption.mjs", "scripts/freshness-exact-tuple.mjs",
      "scripts/catalog-maintenance-adapter-contracts.mjs", "shared/a6ScopedInventoryBinding.js",
      "shared/a6PilotInventory.js", "shared/rewardsRecordInventoryContracts.js", "shared/catalogValueHash.js",
      "shared/catalogEnvelopeSignature.js"];
    const dependencies = Object.fromEntries(names.map(name => [name, sha256Bytes(fs.readFileSync(path.join(source, name)))]));
    const config = { Label: "direct-consumer-refusal", Disabled: true,
      ProgramArguments: [process.execPath, path.join(source, "scripts/option-b-protected-selection.mjs"), "--supervised", "<protected-selection-root>"],
      WorkingDirectory: source, EnvironmentVariables: {}, ProcessType: "Background", Umask: 63 };
    const body = { type: "inactive-executable-bounded-selection", mode: "SCOPED", scheduled: false, config, dependencies,
      candidate: { rootHash: "0".repeat(64) }, manifestDigest: "0".repeat(64) };
    fs.writeFileSync(path.join(stage, "selection.json"), JSON.stringify({ ...body,
      selectionHash: sha256Bytes(Buffer.from(JSON.stringify(body, null, 2) + "\n")) }));
    fs.writeFileSync(path.join(stage, "bounded-disabled.plist"), plistBytes(config));
    fs.writeFileSync(path.join(root, "current.json"), JSON.stringify({ stageDirectory: stage }));
    const input = path.join(root, "input.json");
    fs.writeFileSync(input, JSON.stringify({ frozenRoot: path.join(root, "absent"), manifestPath: path.join(root, "absent-manifest") }));
    fs.appendFileSync(path.join(source, changed), changed === "scripts/freshness-current341-preparation-consumption.mjs"
      ? '\nimport fsMarker from "node:fs"; fsMarker.writeFileSync(' + JSON.stringify(marker) + ', "evaluated"); throw new Error("UNBOUND_CONSUMER_EVALUATED");\n'
      : "\n// inert closure byte drift: existing bootstrap evaluation is outside this consumer boundary\n");
    const result = spawnSync(process.execPath, [path.join(source, "scripts/option-b-protected-selection.mjs"), mode,
      mode === "--verify" ? stage : mode === "--supervised" ? root : input], { cwd: source, encoding: "utf8", timeout: 15_000 });
    expect(result.status, result.stderr).toBe(78);
    expect(result.stderr).toContain(mode === "--verify-current341-preparation"
      ? "PREPARATION_CONSUMER_DEPENDENCY_CHANGED" : "IMPLEMENTATION_DEPENDENCY_CHANGED");
    expect(result.stderr).not.toContain("UNBOUND_CONSUMER_EVALUATED");
    expect(result.stdout).toBe("");
    expect(fs.existsSync(marker)).toBe(false);
    expect(fs.existsSync(path.join(root, "absent-manifest"))).toBe(false);
  }, 30_000);
