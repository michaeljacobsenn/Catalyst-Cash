// PR2: the compiled receipt's surfaceContractHash is the current REWARDS_CATALOG contract's, and the canonical
// artifact must name the same one; it is never copied from the artifact unchecked.
import { spawnSync, execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { getRewardsSurfaceContractHash } from "./catalog-rewards-evidence-audit.mjs";
import { loadRewardsEvidenceReceiptInputs } from "./generate-rewards-evidence-receipt.mjs";
import { compiledSurfaceContractHash } from "./rewards-native-record-consumer-compiler.mjs";
import { REWARDS_EVIDENCE_RECEIPT } from "../src/modules/rewardsEvidenceReceipt.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ARTIFACT = "catalog/evidence/rewards-evidence-observations.json";
const MISMATCH = "rewards evidence artifact surfaceContractHash does not match the current REWARDS_CATALOG contract";

describe("compiledSurfaceContractHash", () => {
  const current = getRewardsSurfaceContractHash();

  it("returns the current contract's hash when the canonical artifact names it (today's artifact does)", () => {
    const { artifact } = loadRewardsEvidenceReceiptInputs(ROOT);
    expect(compiledSurfaceContractHash(artifact)).toBe(current);
    expect(compiledSurfaceContractHash({ surfaceContractHash: "b".repeat(64) }, "b".repeat(64), "b".repeat(64))).toBe("b".repeat(64));
  });

  it("refuses an artifact that names another contract, none, or a malformed one", () => {
    const other = current.replace(/^./u, (first) => (first === "0" ? "1" : "0"));
    for (const artifact of [{ surfaceContractHash: other }, {}, { surfaceContractHash: current.toUpperCase() }, null, "x"]) {
      expect(() => compiledSurfaceContractHash(artifact)).toThrow(MISMATCH);
    }
  });

  it("refuses when the current contract hash itself is not a hash, even if the artifact and bundle repeat it", () => {
    expect(() => compiledSurfaceContractHash({ surfaceContractHash: "" }, "", "")).toThrow(MISMATCH);
    expect(() => compiledSurfaceContractHash({ surfaceContractHash: undefined }, undefined, undefined)).toThrow(MISMATCH);
  });

  it("refuses when the app's bundled receipt names another contract than the current one (the app would refuse it)", () => {
    const b = "b".repeat(64);
    expect(() => compiledSurfaceContractHash({ surfaceContractHash: b }, b, "c".repeat(64))).toThrow(MISMATCH);
    expect(REWARDS_EVIDENCE_RECEIPT.surfaceContractHash).toBe(current);
  });
});

// The production compile in a disposable clone of this checkout's working bytes. A TEST-only current341
// cohort pins PayPal to the actual current plan, anchors the authentic retained page with TEST keys,
// intakes it and compiles. No historical339 manifest or live authority is granted.
describe("the production compile refuses an artifact that names another contract", () => {
  let parent;
  let clone;
  const run = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const compilePayPal = (label) => {
    const out = path.join(parent, `${label}.json`);
    const now = new Date("2026-10-08T12:10:00.000Z");
    const request = { asOf: now.toISOString(), anchorAt: new Date(now.getTime() - 600_000).toISOString(), out,
      records: ["rewards-card:paypal-cashback-mastercard"] };
    const result = spawnSync(process.execPath, ["scripts/test-fixtures/rewards-native-contract-control.mjs", JSON.stringify(request)],
      { cwd: clone, encoding: "utf8" });
    expect(result.status, result.stderr).toBe(0);
    return JSON.parse(fs.readFileSync(out, "utf8"));
  };

  beforeAll(() => {
    parent = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pr2-contract-hash-")));
    clone = path.join(parent, "clone");
    run(parent, "clone", "-q", "--shared", "--no-checkout", ROOT, clone);
    run(clone, "checkout", "-q", "--detach", run(ROOT, "rev-parse", "HEAD").trim());
    // The bytes under test are this checkout's working bytes, not only its HEAD.
    const changed = [...run(ROOT, "diff", "--name-only", "HEAD").split("\n"),
      ...run(ROOT, "ls-files", "--others", "--exclude-standard", "--", "scripts", "src", "shared", "catalog").split("\n")]
      .filter((relative) => relative && fs.existsSync(path.join(ROOT, relative)));
    for (const relative of changed) {
      fs.mkdirSync(path.dirname(path.join(clone, relative)), { recursive: true });
      fs.copyFileSync(path.join(ROOT, relative), path.join(clone, relative));
    }
    fs.symlinkSync(path.join(ROOT, "node_modules"), path.join(clone, "node_modules"));
  }, 180_000);

  afterAll(() => {
    if (parent) fs.rmSync(parent, { recursive: true, force: true });
  });

  it("prepares PayPal when the artifact names the current contract", () => {
    const compiled = compilePayPal("unaltered");
    expect(compiled).toMatchObject({ stage: "compiled", runtimeBindingPrepared: true, reasonCodes: [],
      receiptSurfaceContractHash: getRewardsSurfaceContractHash(), recordCount: 341,
      receiptRows: ["PayPal Cashback Mastercard"] });
  }, 240_000);

  it("refuses the whole compile, before any row, when the artifact names another contract", () => {
    const file = path.join(clone, ARTIFACT);
    const artifact = JSON.parse(fs.readFileSync(file, "utf8"));
    artifact.surfaceContractHash = "0".repeat(64);
    fs.writeFileSync(file, JSON.stringify(artifact, null, 2) + "\n");
    const compiled = compilePayPal("tampered");
    expect(compiled.stage).toBe("failed-before-verdict:compile");
    expect(compiled.error).toBe(MISMATCH);
  }, 240_000);
});
