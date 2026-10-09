import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

let root;
const script = path.resolve("scripts/prepare-freshness-runtime.mjs");
beforeEach(() => { root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "runtime-build-fixture-"))); });
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });
function run(source, output) {
  return spawnSync(process.execPath, [script, "--source", source, "--output", output], { encoding: "utf8" });
}
describe("inactive runtime builder boundaries through CLI", () => {
  it("refuses reused output without replacing retained state", () => {
    const source = path.join(root, "source"); fs.mkdirSync(source);
    const output = path.join(root, "candidate"); fs.mkdirSync(output);
    fs.writeFileSync(path.join(output, "retained"), "partial prior run");
    const result = run(source, output);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("OUTPUT_MUST_BE_NEW");
    expect(fs.readFileSync(path.join(output, "retained"), "utf8")).toBe("partial prior run");
  });
  it("refuses output inside source and inside Prompts", () => {
    const source = path.join(root, "source"); fs.mkdirSync(source);
    const prompts = path.join(root, "Prompts"); fs.mkdirSync(prompts);
    for (const output of [path.join(source, "nested"), path.join(prompts, "candidate")]) {
      const result = run(source, output);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain("OUTPUT_MUST_BE_NEW");
      expect(fs.existsSync(output)).toBe(false);
    }
  });
  it("does not execute an unpinned source verifier", () => {
    const source = path.join(root, "source"); fs.mkdirSync(path.join(source, "lib"), { recursive: true });
    fs.writeFileSync(path.join(source, "lib/runtime-package-integrity.mjs"),
      "throw new Error('fixture verifier must never execute');\n");
    const output = path.join(root, "candidate");
    const result = run(source, output);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("UNTRUSTED_VERIFIER");
    expect(result.stderr).not.toContain("Error: fixture verifier must never execute");
    expect(fs.existsSync(output)).toBe(false);
  });
  it("rejects symlinked source roots", () => {
    const source = path.join(root, "source"); fs.mkdirSync(source);
    const link = path.join(root, "linked"); fs.symlinkSync(source, link);
    const result = run(link, path.join(root, "candidate"));
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("UNSAFE_DIRECTORY");
  });
});
