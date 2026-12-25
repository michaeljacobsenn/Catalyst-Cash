import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { prepareRuntimeInput } from "./freshness-runtime-input.mjs";
import config from "../vitest.config.js";

let root;
beforeEach(() => { root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "runtime-input-test-"))); });
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });
function archive(entries) {
  const file = path.join(root, "input.gz");
  fs.writeFileSync(file, gzipSync(JSON.stringify(entries)));
  return file;
}
const entries = () => Array.from({ length: 697 }, (_, index) => [`files/${index}`, "eA=="]);

describe("CI runtime input boundaries", () => {
  it("applies the observed worker bound to the ordinary Vitest entry", () => {
    expect(config.test.maxWorkers).toBe(2);
    expect(config.test.testTimeout).toBe(process.platform === "linux" ? 15_000 : 10_000);
  });
  it("rejects incomplete input before output allocation", async () => {
    const output = path.join(root, "output");
    await expect(prepareRuntimeInput(output, archive([]))).rejects.toThrow("INVALID_RUNTIME_INPUT");
    expect(fs.existsSync(output)).toBe(false);
  });
  it.each(["../escape", "/absolute", "files/../escape", "files\\escape", "files/1"])(
    "rejects unsafe or duplicate entry %s before allocation", async (name) => {
      const files = entries();
      files[0][0] = name;
      const output = path.join(root, "output");
      await expect(prepareRuntimeInput(output, archive(files))).rejects.toThrow("UNSAFE_RUNTIME_ENTRY");
      expect(fs.existsSync(output)).toBe(false);
    },
  );
  it("never executes an unpinned verifier from an archive", async () => {
    const files = entries();
    files[0] = ["lib/runtime-package-integrity.mjs", Buffer.from("throw new Error('MUST_NOT_EXECUTE');").toString("base64")];
    await expect(prepareRuntimeInput(path.join(root, "output"), archive(files))).rejects.toThrow("UNTRUSTED_VERIFIER");
  });
  it("preserves a reused output directory", async () => {
    const output = path.join(root, "output");
    fs.mkdirSync(output);
    fs.writeFileSync(path.join(output, "retained"), "evidence");
    await expect(prepareRuntimeInput(output, archive(entries()))).rejects.toThrow();
    expect(fs.readdirSync(output)).toEqual(["retained"]);
    expect(fs.readFileSync(path.join(output, "retained"), "utf8")).toBe("evidence");
  });
});
