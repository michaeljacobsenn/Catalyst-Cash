// The accepted successor baseline for live Worker version 205: exact pins, identity-only
// admission, a pinned inventory admitted only when its bytes and every component match, and the
// reviewed source delta recomputed from the checkout at every check. The rejected September 15
// record, clones, tampered inventories and unreviewed sources all refuse with exact codes.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

import {
  WORKER_205_RECOVERY_BASELINE as BASELINE,
  canonicalJson,
  computeCandidateSourceDiff,
  loadRecoveryInventory,
  validateRecoveryBaseline,
  workerBaselinePublishProblems,
} from "./worker-release-baseline-205.mjs";
import { PRODUCTION_WORKER_BASELINE, validateWorkerReleaseBinding } from "./worker-release-binding.mjs";
import { stagedConfigFrom, workerPublishArgv } from "./release-artifact-contract.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const INVENTORY_PATH = path.join(ROOT, "scripts/release-baselines/worker-205-recovery-inventory.json");
const sha256 = (value) => crypto.createHash("sha256").update(value).digest("hex");
const hashCanonical = (value) => sha256(canonicalJson(value));
const roots = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
const tempRoot = (prefix) => { const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix))); roots.push(root); return root; };

describe("the accepted successor baseline: exact pins", () => {
  it("records the accepted evidence class, preparation-only scope and its limitation, separate from deployment authority", () => {
    expect(BASELINE).toMatchObject({ schemaVersion: 3, type: "worker-release-recovery-baseline",
      acceptance: { class: "LOCAL_RECEIPT_REPRODUCED_BUILD", scope: "SUCCESSOR_PREPARATION_AND_REVIEW", deploymentApproved: false,
        decidedBy: "Michael", recordedAt: "2026-10-03T02:20:11Z",
        approvalRecordSha256: "41476b132f42a4112de88b7f73f67516babcc0f7ad9990393a8d9e51697c7a27" } });
    expect(BASELINE.acceptance.limitation).toMatch(/not independent|No independent Cloudflare source attestation/i);
    expect(workerBaselinePublishProblems()).toEqual(["WORKER_BASELINE_SCOPE_PREPARATION_ONLY"]);
  });

  it("pins the exact worker, version, deployments, etag observation, retained proof and inventories", () => {
    expect(BASELINE.worker).toEqual({ name: "catalystcash-api", accountId: "3dd82966616ac69a088bd19f7f96eb3d",
      versionId: "5734ee19-7784-4b29-b3ea-2450aca55561", versionNumber: 205,
      originalDeploymentId: "a993e761-a1b7-41c1-823b-0c9b2b8b7021", activeDeploymentId: "873fcf49-3ce5-467c-a9ac-ec83c6858759",
      etagObservation: "3f096acd81b3d9627bba57bad47b5e2d40085eb9914bbd8197a3b5f3b42a5cd6", handlers: ["fetch", "scheduled"],
      compatibilityDate: "2024-12-01" });
    expect(BASELINE.retainedProof).toEqual({ wranglerVersion: "4.114.0", appSnapshotCommit: "764b0b00475b8d644c08b888cc823a4969291d1a",
      deployReceiptBytesHash: "8d0263da7fc2fd706db6976bbe139dbe5eaa0b91359747976ab400061a4381ea",
      deploymentsListBytesHash: "5be5767fcbc516d1fa44b54394957e798967967b8893988ba5b1ada700e17707",
      deploymentBindingBytesHash: "5c9e1fc740b41c14aeaa9185e2c0e9376ec250a6429761a0e2247b5f20ad17a9",
      deploymentBindingCanonicalHash: "bca443977f83783cd028c109956041519b30a66561230afec5d65c8fa7a026f1" });
    expect(BASELINE.inventory).toMatchObject({ sourceManifestCanonicalHash: "2f46987186926379200c424bd2ba60c613e3c4aadd31ffa714572e2fbafb3ab1",
      sourceFileCount: 182, overlayManifestCanonicalHash: "a74647d08ad4a87463cdb1ddc14e25b1d01ecb1b569b61577942bff87c9276f8", overlayFileCount: 2,
      configBytesHash: "3d6bc0e09f02e40ed2ac17459acc8f8ef37e55f1ae575156edaae2d531114286",
      moduleManifestCanonicalHash: "79ef1688644e2e849f14dbfbb47c9bbc3ca7583c1af652421c6deeb58a82110e",
      module: { path: "worker-build/index.js", byteLength: 1758469, bytesHash: "b10a0023132d3288d526b3711e5f76344dbd7d42bf39e65f8777b2132a57bd3c" },
      plainValuesCanonicalHash: "88e9351d35000f5823ace0fdb555835805f8c0825b2992d8c7c4608ed43762e0", plainValueCount: 51, secretNameCount: 25 });
    expect(BASELINE.candidate).toEqual({ reviewedCommit: "8eb023a943d8b5a85ec5bd740b611060daf726a1",
      filesCanonicalHash: "86e13caa7051c06a1e6a192ffa5b0c9bf4ce42d5a8d02e8b430084d4106c2bd4", fileCount: 240,
      exactDiffCanonicalHash: "a066073ad4c34af3fa44e02e24021359419f357953c8dca9ad7036ea36e48f7e" });
  });

  it("pins the Controller predecessor's exact identities, as expired history", () => {
    expect(BASELINE.controllerPredecessor.currentness).toBe("HISTORICAL_ONLY_EXPIRED");
    expect(BASELINE.controllerPredecessor.plainValues).toMatchObject({
      CATALOG_CONTROL_RELEASE_ID: "catalog-20260802T034055Z-764b0b00",
      CATALOG_CONTROL_RELEASE_BINDING_RECEIPT_CANONICAL_HASH: "495b97532135bacb3c9e9b9e0b79c3948a836fb2abbf55bdec2f6cadcab27b7b",
      CATALOG_CONTROL_ADAPTER_STATUS: "BLOCKED",
      CATALOG_RECORD_CONTROL_BUNDLE_CANONICAL_HASH: "27c07a0971f549750491f6f948c85d358e01aa9f66c39bf11b12440c007b352f",
      CATALOG_PUBLIC_SOURCE_CANONICAL_HASH: "e18addf777bf15b96b30a554064269558ceac92bc5ae805bf4a364ef8ea122a0",
    });
  });

  it("links compatibility to the named reviews and FINAL qualification, never to counts", () => {
    expect(BASELINE.compatibilityEvidence.map((entry) => [entry.file, entry.sha256])).toEqual([
      ["review-g0-r1.md", "9a59231ad551cffda8d5e90d6c2710c96e4424ef0e6896c9e2edbba9b85b0552"],
      ["G0-PORT-NOTES.md", "b662bf311cf827b33ed4b267705164f103352db7fb8c3f7b5e5dc4d0d6be215d"],
      ["final-delta-review-b7fc9f0d.md", "e5934c9a3996f706bc60892007b9e187301eacb49fd451f5d805eef61bbf1230"],
      ["gates-8eb023a9.progress", "be151f533c2cbcfe8cc483918c53cf6621b5b4282206cb03005861fa41f709f3"],
      ["attest-8eb023a9.log", "c6fbdb8d21c4a5b9cda71ce2ae50111b4a7e47d16a27e4181f3efaff8809100a"],
    ]);
    // The rejected record's section counts and hashes are not part of the successor.
    expect(JSON.stringify(BASELINE)).not.toMatch(/sourceSectionComparison|byteIdentical|activeEntrypointSha256|activeConfigSha256/);
    expect(JSON.stringify(BASELINE)).not.toContain(PRODUCTION_WORKER_BASELINE.worker.activeEntrypointSha256);
  });

  it("is deeply frozen, so no pin can be rewritten in place", () => {
    expect(() => { BASELINE.worker.versionId = "x"; }).toThrow(TypeError);
    expect(() => { BASELINE.acceptance.deploymentApproved = true; }).toThrow(TypeError);
    expect(() => { BASELINE.compatibilityEvidence.push({}); }).toThrow(TypeError);
    expect(() => { BASELINE.inventory.module.bytesHash = "0".repeat(64); }).toThrow(TypeError);
  });
});

describe("the pinned inventory", () => {
  it("is admitted, and each component independently hashes to its pin", () => {
    const { problems, inventory } = loadRecoveryInventory();
    expect(problems).toEqual([]);
    expect(sha256(fs.readFileSync(INVENTORY_PATH))).toBe(BASELINE.inventory.bytesHash);
    const manifest = ({ canonicalHash: _claimed, ...base }) => hashCanonical(base);
    expect(manifest(inventory.sourceManifest)).toBe(BASELINE.inventory.sourceManifestCanonicalHash);
    expect(manifest(inventory.overlayManifest)).toBe(BASELINE.inventory.overlayManifestCanonicalHash);
    expect(manifest(inventory.moduleManifest)).toBe(BASELINE.inventory.moduleManifestCanonicalHash);
    expect(hashCanonical(inventory.plainValues)).toBe(BASELINE.inventory.plainValuesCanonicalHash);
    expect(inventory.bindingInventory.resources.map((resource) => resource.name)).toEqual(["CF_VERSION_METADATA", "DB", "RATE_LIMITER"]);
    // The B4 regression's live-config fixture holds the same 51 values.
    const fixture = JSON.parse(fs.readFileSync(path.join(ROOT, "scripts/test-fixtures/worker-205-retained-plain-vars.json"), "utf8"));
    expect(canonicalJson(fixture.vars)).toBe(canonicalJson(inventory.plainValues));
  });

  // A copy of the baseline module and its inventory in a temporary root, with the inventory
  // tampered. `repin` also rewrites the module's file-hash pin to the tampered bytes, as an
  // attacker who edits both would: the component pins must still refuse.
  async function tampered(mutate, { repin = true, mutateModule = (text) => text } = {}) {
    const root = tempRoot("worker-205-baseline-");
    const inventory = JSON.parse(fs.readFileSync(INVENTORY_PATH, "utf8"));
    mutate(inventory);
    const bytes = JSON.stringify(inventory, null, 2) + "\n";
    fs.mkdirSync(path.join(root, "scripts/release-baselines"), { recursive: true });
    if (mutate.missing !== true) fs.writeFileSync(path.join(root, "scripts/release-baselines/worker-205-recovery-inventory.json"), bytes);
    let source = mutateModule(fs.readFileSync(path.join(ROOT, "scripts/worker-release-baseline-205.mjs"), "utf8"));
    if (repin) source = source.replace(BASELINE.inventory.bytesHash, sha256(bytes));
    fs.writeFileSync(path.join(root, "scripts/worker-release-baseline-205.mjs"), source);
    const copy = await import(pathToFileURL(path.join(root, "scripts/worker-release-baseline-205.mjs")).href + `?t=${Date.now()}${Math.random()}`);
    return copy.validateRecoveryBaseline({ root: ROOT });
  }

  it("refuses inventory bytes that differ from the pin", async () => {
    expect(await tampered((inventory) => { inventory.provenance += " "; }, { repin: false })).toEqual(["WORKER_BASELINE_INVENTORY_BYTES_MISMATCH"]);
  });

  it("refuses a missing inventory", async () => {
    const missing = () => {};
    missing.missing = true;
    expect(await tampered(missing, { repin: false })).toEqual(["WORKER_BASELINE_INVENTORY_MISSING"]);
  });

  it.each([
    ["a changed module digest", (inv) => { inv.moduleManifest.files[0].bytesHash = "a".repeat(64); }, ["WORKER_BASELINE_MODULE_INVENTORY_MISMATCH"]],
    ["the rejected record's entrypoint hash substituted for the module", (inv) => {
      inv.moduleManifest.files[0].bytesHash = PRODUCTION_WORKER_BASELINE.worker.activeEntrypointSha256;
    }, ["WORKER_BASELINE_MODULE_INVENTORY_MISMATCH"]],
    ["a missing module", (inv) => { inv.moduleManifest.files = []; inv.moduleManifest.fileCount = 0; }, ["WORKER_BASELINE_MODULE_INVENTORY_MISMATCH"]],
    ["a missing source file", (inv) => { inv.sourceManifest.files.pop(); }, ["WORKER_BASELINE_SOURCE_INVENTORY_MISMATCH"]],
    ["a changed source file", (inv) => { inv.sourceManifest.files[3].bytesHash = "b".repeat(64); }, ["WORKER_BASELINE_SOURCE_INVENTORY_MISMATCH"]],
    ["a changed configuration", (inv) => {
      inv.overlayManifest.files.find((file) => file.path === "worker/wrangler.toml").bytesHash = "c".repeat(64);
    }, ["WORKER_BASELINE_OVERLAY_INVENTORY_MISMATCH"]],
    ["a changed plain value", (inv) => { inv.plainValues.GATING_MODE = "soft"; }, ["WORKER_BASELINE_PLAIN_VALUES_MISMATCH"]],
    ["a changed Controller predecessor value", (inv) => { inv.plainValues.CATALOG_CONTROL_RELEASE_ID = "catalog-other"; },
      ["WORKER_BASELINE_PLAIN_VALUES_MISMATCH", "WORKER_BASELINE_CONTROLLER_PREDECESSOR_MISMATCH"]],
    ["a changed binding inventory", (inv) => { inv.bindingInventory.secretNames.pop(); }, ["WORKER_BASELINE_BINDING_INVENTORY_MISMATCH"]],
    ["a changed resource binding", (inv) => { inv.bindingInventory.resources[1].database_id = "other"; }, ["WORKER_BASELINE_BINDING_INVENTORY_MISMATCH"]],
  ])("refuses %s even when the file-hash pin is rewritten to match", async (_label, mutate, expected) => {
    expect(await tampered(mutate)).toEqual(expected);
  });

  it("refuses a changed acceptance class", async () => {
    expect(await tampered(() => {}, { mutateModule: (text) => text.replace('class: "LOCAL_RECEIPT_REPRODUCED_BUILD"', 'class: "CLOUDFLARE_ATTESTED"') }))
      .toEqual(["WORKER_BASELINE_ACCEPTANCE_CLASS_INVALID"]);
  });
});

describe("the reviewed source delta, recomputed at check time", () => {
  it("matches the reviewed 182-baseline vs FINAL diff exactly for this checkout", () => {
    expect(validateRecoveryBaseline()).toEqual([]);
    const candidate = computeCandidateSourceDiff();
    expect(candidate.files).toHaveLength(240);
    expect(candidate.filesCanonicalHash).toBe(BASELINE.candidate.filesCanonicalHash);
    expect(candidate.diffCanonicalHash).toBe(BASELINE.candidate.exactDiffCanonicalHash);
    // Reported for a reader only; acceptance rests on the exact hash above, never on counts.
    const counts = Object.fromEntries(["CHANGED", "ADDED", "REMOVED"].map((kind) => [kind, candidate.diff.filter((entry) => entry.kind === kind).length]));
    expect(counts).toEqual({ CHANGED: 37, ADDED: 58, REMOVED: 0 });
  });

  function sourceCopy() {
    const root = tempRoot("worker-205-source-");
    for (const relative of BASELINE.inventory.roots) fs.cpSync(path.join(ROOT, relative), path.join(root, relative), { recursive: true });
    expect(validateRecoveryBaseline({ root })).toEqual([]);
    return root;
  }

  it.each([
    ["a changed byte", (root) => fs.appendFileSync(path.join(root, "shared/catalogSigningKeys.js"), " ")],
    ["an added file", (root) => fs.writeFileSync(path.join(root, "worker/src/extra.js"), "export {};\n")],
    ["a removed file", (root) => fs.rmSync(path.join(root, "worker/src/index.js"))],
    ["a renamed file", (root) => fs.renameSync(path.join(root, "shared/catalogSigningKeys.js"), path.join(root, "shared/catalogSigningKeysRenamed.js"))],
  ])("refuses %s in the Worker source", (_label, mutate) => {
    const root = sourceCopy();
    mutate(root);
    expect(validateRecoveryBaseline({ root })).toEqual(["WORKER_SOURCE_DIFF_NOT_REVIEWED", "WORKER_SOURCE_INVENTORY_NOT_REVIEWED"]);
  });

  it("refuses an unreadable file as unreadable rather than throwing", () => {
    const root = sourceCopy();
    const file = path.join(root, "worker/src/index.js");
    fs.chmodSync(file, 0o000);
    try {
      expect(validateRecoveryBaseline({ root })).toEqual(["WORKER_CANDIDATE_SOURCE_UNREADABLE"]);
      expect(computeCandidateSourceDiff({ root })).toEqual({ problems: ["WORKER_CANDIDATE_SOURCE_UNREADABLE"] });
    } finally {
      fs.chmodSync(file, 0o644);
    }
  });

  it("refuses a symbolic link and a missing root rather than following or skipping them", () => {
    const linked = sourceCopy();
    fs.symlinkSync(path.join(linked, "shared/catalogSigningKeys.js"), path.join(linked, "worker/src/link.js"));
    expect(validateRecoveryBaseline({ root: linked })).toEqual(["WORKER_CANDIDATE_SOURCE_UNSUPPORTED_ENTRY"]);
    const missing = sourceCopy();
    fs.rmSync(path.join(missing, "shared"), { recursive: true });
    expect(validateRecoveryBaseline({ root: missing })).toEqual(["WORKER_CANDIDATE_SOURCE_UNREADABLE"]);
  });
});

describe("admission by identity through the shared validator", () => {
  const config = stagedConfigFrom(fs.readFileSync(path.join(ROOT, "worker/wrangler.release.toml"), "utf8"));
  const argv = workerPublishArgv({ mode: "publish" });

  it("refuses every caller-supplied baseline in the exported helpers, reading only the pinned inventory", () => {
    for (const baseline of [structuredClone(BASELINE), null, {}, { ...BASELINE, acceptance: { ...BASELINE.acceptance, deploymentApproved: true } }]) {
      expect(loadRecoveryInventory({ baseline })).toEqual({ problems: ["BASELINE_NOT_AUTHENTICATED_PRODUCTION_RECORD"], inventory: null });
      expect(workerBaselinePublishProblems(baseline)).toEqual(["BASELINE_NOT_AUTHENTICATED_PRODUCTION_RECORD"]);
    }
  });

  it("admits only the accepted successor object", () => {
    expect(validateWorkerReleaseBinding({ configToml: config, argv })).toMatchObject({ ok: true, problems: [] });
    expect(validateRecoveryBaseline({ baseline: structuredClone(BASELINE) })).toEqual(["BASELINE_NOT_AUTHENTICATED_PRODUCTION_RECORD"]);
    const clone = validateWorkerReleaseBinding({ configToml: config, argv, baseline: structuredClone(BASELINE) });
    expect(clone.ok).toBe(false);
    expect(clone.problems).toContain("BASELINE_NOT_AUTHENTICATED_PRODUCTION_RECORD");
    for (const baseline of [null, {}, { ...BASELINE }]) {
      const result = validateWorkerReleaseBinding({ configToml: config, argv, baseline });
      expect(result.ok).toBe(false);
      expect(result.problems).toContain("BASELINE_NOT_AUTHENTICATED_PRODUCTION_RECORD");
    }
  });

  it("keeps the rejected historical record refused", () => {
    expect(validateWorkerReleaseBinding({ configToml: config, argv, baseline: PRODUCTION_WORKER_BASELINE }).problems).toEqual([
      "BASELINE_HISTORICAL_REJECTED", "BASELINE_ACTIVE_SOURCE_PROVENANCE_UNRESOLVED", "BASELINE_EXACT_MODULE_INVENTORY_UNRESOLVED"]);
  });

  it("still refuses an invalid configuration or invocation with the accepted baseline", () => {
    expect(validateWorkerReleaseBinding({ configToml: `${config}\n[vars]\nX = "1"\n`, argv }).problems).toEqual(["DEPLOYMENT_CONFIG_DECLARES_VARS"]);
    expect(validateWorkerReleaseBinding({ configToml: config, argv: argv.filter((value) => value !== "--keep-vars") }).problems)
      .toEqual(["KEEP_VARS_REQUIRED_EXACTLY_ONCE"]);
  });
});
