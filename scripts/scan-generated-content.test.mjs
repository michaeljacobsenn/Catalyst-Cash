import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { scanGeneratedContent } from "./scan-generated-content.mjs";

afterEach(() => vi.unstubAllEnvs());

describe("generated content secret scanning", () => {
  it("scans the complete proposed file with the real scanner", () => {
    const result = scanGeneratedContent("catalog/proposed.json", '{"enabled":false}\n');
    expect(result.scannedFileCount).toBe(1);
    expect(result.totalCount).toBe(0);
  });

  it("refuses synthetic credential-shaped bytes without exposing them in errors", () => {
    const synthetic = ["sk", "proj", crypto.randomBytes(64).toString("hex")].join("-");
    let error;
    try { scanGeneratedContent("scripts/proposed.js", `const apiKey = "${synthetic}";\n`); }
    catch (caught) { error = caught; }
    expect(error).toBeInstanceOf(Error);
    expect(error.message).toBe("generated file scan failed: scripts/proposed.js");
    expect(String(error)).not.toContain(synthetic);
  });

  it.each(["PRIVATE_SCANNER_OUTPUT", JSON.stringify({ summary: { scannedFileCount: 1, totalCount: 0 }, diagnostics: "PRIVATE_SCANNER_OUTPUT" })])("redacts and refuses malformed successful scanner output %#", (output) => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "scanner-output-proof-"));
    const marker = "PRIVATE_SCANNER_OUTPUT";
    try {
      fs.writeFileSync(path.join(directory, "trestle"), `#!/bin/sh\nprintf '%s' '${output}'\n`, { mode: 0o700 });
      vi.stubEnv("PATH", directory);
      let error;
      try { scanGeneratedContent("proposed.json", "{}\n"); } catch (caught) { error = caught; }
      expect(error?.message).toBe("generated file scan failed: proposed.json");
      expect(String(error)).not.toContain(marker);
    } finally { fs.rmSync(directory, { recursive: true, force: true }); }
  });

  it("fails closed when the genuine scanner is unavailable", () => {
    vi.stubEnv("PATH", "");
    expect(() => scanGeneratedContent("proposed.json", "{}\n"))
      .toThrow("generated file scan failed: proposed.json");
  });
});
