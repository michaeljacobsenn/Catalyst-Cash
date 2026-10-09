import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { afterEach, expect, it } from "vitest";
import { stage1Preservation } from "./rewards-semantic-evidence-v6-derivation.mjs";
import { createHistoricalV6DerivationFixture } from "./test-helpers/v6-derivation-historical-fixture.mjs";

const original = process.env.CC_V6_REJECTED_PROTOTYPE;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const directories = [];
afterEach(() => {
  if (original === undefined) delete process.env.CC_V6_REJECTED_PROTOTYPE;
  else process.env.CC_V6_REJECTED_PROTOTYPE = original;
  for (const directory of directories.splice(0)) fs.rmSync(directory, { recursive: true, force: true });
});

function fixture() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "v6-preservation-refusal-"));
  directories.push(directory);
  return directory;
}

it("refuses substituted bytes at the caller's retained-input path", () => {
  const file = path.join(fixture(), "prototype.json");
  fs.writeFileSync(file, "{}\n");
  process.env.CC_V6_REJECTED_PROTOTYPE = file;
  expect(() => stage1Preservation()).toThrow("V6_REJECTED_PROTOTYPE_PRESERVATION_INVALID");
});

it("refuses a symlink before reading the retained input", () => {
  const directory = fixture();
  const file = path.join(directory, "prototype.json");
  fs.writeFileSync(file, "{}\n");
  const link = path.join(directory, "link.json");
  fs.symlinkSync(file, link);
  process.env.CC_V6_REJECTED_PROTOTYPE = link;
  expect(() => stage1Preservation()).toThrow("V6_PARENT_FILE_NOT_REGULAR");
});

it("refuses a directory as the retained input", () => {
  process.env.CC_V6_REJECTED_PROTOTYPE = fixture();
  expect(() => stage1Preservation()).toThrow("V6_PARENT_FILE_NOT_REGULAR");
});

it.skipIf(process.platform !== "darwin")("refuses a forged inherited-sandbox marker before evaluating historical bytes", () => {
  const program = 'import { buildV6CandidateFromRetainedState } from "./scripts/rewards-semantic-evidence-v6-derivation.mjs"; buildV6CandidateFromRetainedState();';
  const historical = createHistoricalV6DerivationFixture(root);
  try {
    const result = spawnSync(process.execPath, ["--input-type=module", "-e", program], {
      cwd: historical.root, encoding: "utf8", env: { PATH: process.env.PATH,
        CC_V6_REJECTED_PROTOTYPE: original || path.join(root, "scripts/fixtures/rewards-v6-historical/rejected-prototype.json"),
        V6_CLI_NETWORK_SANDBOX: "macos-sandbox-exec-deny-network" },
    });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("V6_NETWORK_SANDBOX_QUALIFICATION_REQUIRED");
  } finally {
    historical.cleanup();
  }
});
